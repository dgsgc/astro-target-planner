// The live planner in a web view, and the bridge between the page and the app: the Android
// counterpart of apple/App/PlannerWebView.swift.
//
// The page talks to the app as it does to the iPhone app, through
// `window.webkit.messageHandlers.plannerApp.postMessage(msg)` → a promise of the reply. Here that
// name is made at the start of each page (DOCUMENT_START_SCRIPT) on top of a web message listener
// that only the planner's own site can reach. Messages:
//   {op: 'info'}                 → {platform: 'android', version, place: 'device'}
//   {op: 'read'}                 → {text: the backup file or null, place}
//   {op: 'backup', text}         → {ok, place}
//   {op: 'camera'}               → {hfov, vfov} of the back camera in degrees (sensor held sideways), or null
//   {op: 'night', on}            → {ok}: black edges and dark status bar icons in Night view
//   {op: 'share', name, data}    → files the page offers as downloads (a data: URL), to the share sheet
//   {op: 'folderPick'}           → Android's folder picker: {name, files: [{name, path, size}]} or {cancelled}
//   {op: 'folderOpen', name}     → a folder picked before: its listing, or {error}
//   {op: 'folderRead', name, path} → {data: base64}
//   {op: 'folderWrite', name, file, text} → {ok}
// The app calls `window.plannerAppActive()` when it comes back to the front.
//
// The backup file is the app's own planner-backup.json; Android's backup copies it to the person's
// Google account and brings it back on a new phone (res/xml/*backup*).

package com.astroimagingtools.targetplanner

import android.Manifest
import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.net.Uri
import android.os.Bundle
import android.util.Base64
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceResponse
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.ServiceWorkerClientCompat
import androidx.webkit.ServiceWorkerControllerCompat
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors
import kotlin.math.atan

class MainActivity : ComponentActivity() {

    private lateinit var web: WebView
    private lateinit var offline: View
    private lateinit var root: FrameLayout
    private var triedCache = false
    private var rendererGone = false
    private val work = Executors.newSingleThreadExecutor()

    private val plannerUri: Uri = Uri.parse(BuildConfig.PLANNER_URL)
    private val plannerOrigin: String =
        "${plannerUri.scheme}://${plannerUri.host}${if (plannerUri.port > 0) ":${plannerUri.port}" else ""}"

    // Waiting for the person to answer Android's own permission questions.
    private var onPermissions: ((Boolean) -> Unit)? = null
    private val askPermissions = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { got ->
        onPermissions?.invoke(got.values.any { it })
        onPermissions = null
    }
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private val pickFiles = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val data = result.data
        val uris = when {
            result.resultCode != RESULT_OK || data == null -> null
            data.clipData != null -> Array(data.clipData!!.itemCount) { data.clipData!!.getItemAt(it).uri }
            data.data != null -> arrayOf(data.data!!)
            else -> null
        }
        val callback = fileCallback
        fileCallback = null
        if (uris == null) { callback?.onReceiveValue(null); return@registerForActivityResult }
        // Copied into the app's own storage first: the page reads a picture a moment later and in pieces,
        // and some pickers' links (Google Photos) stop working by then ("could not be read").
        copying.execute {
            val copies = keepCopies(uris)
            runOnUiThread { callback?.onReceiveValue(copies) }
        }
    }
    private val copying = Executors.newSingleThreadExecutor()

    /** The picked files as copies the page can always read, under their own names; a file that can't be copied is passed on as it is. */
    private fun keepCopies(uris: Array<Uri>): Array<Uri> {
        // Each pick in its own folder, so a batch still being solved keeps its copies; older picks go.
        val root = File(cacheDir, "picked")
        root.listFiles()?.filter { System.currentTimeMillis() - it.lastModified() > 6 * 3600_000L }?.forEach { it.deleteRecursively() }
        val folder = File(root, System.currentTimeMillis().toString()).apply { mkdirs() }
        return Array(uris.size) { i ->
            val uri = uris[i]
            try {
                val name = (contentResolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
                    if (it.moveToFirst()) it.getString(0) else null
                } ?: uri.lastPathSegment ?: "picture").replace(Regex("[\\\\/:*?\"<>|]"), "_")
                val dir = File(folder, i.toString()).apply { mkdirs() }   // two files with the same name stay apart
                val file = File(dir, name.ifBlank { "picture" })
                val input = contentResolver.openInputStream(uri) ?: return@Array uri
                input.use { inp -> file.outputStream().use { inp.copyTo(it, 1 shl 16) } }
                FileProvider.getUriForFile(this, "$packageName.files", file)
            } catch (e: Throwable) {
                uri
            }
        }
    }

    // Your images → Add a folder.
    private val folders by lazy { PictureFolders(this) }
    private var folderWait: java.util.concurrent.CompletableFuture<Uri?>? = null
    private val pickFolder = registerForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
        folderWait?.complete(uri)
        folderWait = null
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)

        web = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#0f1216"))
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.setGeolocationEnabled(true)
            settings.mediaPlaybackRequiresUserGesture = false   // the camera picture behind tracing
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.setSupportMultipleWindows(false)
            settings.userAgentString = "${settings.userAgentString} AstroTargetPlanner/${BuildConfig.VERSION_NAME}"
            if (BuildConfig.DEBUG) settings.cacheMode = WebSettings.LOAD_NO_CACHE
            webViewClient = Client()
            webChromeClient = Chrome()
        }
        offline = offlineView()
        root = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#0f1216"))
            addView(web, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            addView(offline, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        }
        // Keep the page clear of the status bar, the navigation bar, a camera cut-out and the keyboard.
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
            )
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        setContentView(root)
        addBridge()
        // Folder pictures are fetched by the page from /__atp-folder (see folderResponse); pages run by
        // the planner's service worker fetch through it, so it gets the same answer.
        if (WebViewFeature.isFeatureSupported(WebViewFeature.SERVICE_WORKER_BASIC_USAGE) &&
            WebViewFeature.isFeatureSupported(WebViewFeature.SERVICE_WORKER_SHOULD_INTERCEPT_REQUEST)
        ) {
            ServiceWorkerControllerCompat.getInstance().setServiceWorkerClient(object : ServiceWorkerClientCompat() {
                override fun shouldInterceptRequest(request: WebResourceRequest) = folderResponse(request)
            })
        }
        onBackPressedDispatcher.addCallback(this, object : androidx.activity.OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (web.canGoBack()) web.goBack() else { isEnabled = false; onBackPressedDispatcher.onBackPressed() }
            }
        })
        if (savedInstanceState == null || web.restoreState(savedInstanceState) == null) load()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (!rendererGone) web.saveState(outState)
    }

    /** A picture from a picked folder, streamed to the page: no copy of it is held here. */
    private fun folderResponse(request: WebResourceRequest): WebResourceResponse? {
        val url = request.url
        if (url.host != plannerUri.host || url.path != "/__atp-folder") return null
        val stream = try {
            folders.stream(url.getQueryParameter("name") ?: "", url.getQueryParameter("path") ?: "")
        } catch (e: Exception) { null }
        val headers = mapOf("Cache-Control" to "no-store")
        return if (stream != null) WebResourceResponse("application/octet-stream", null, 200, "OK", headers, stream)
        else WebResourceResponse("text/plain", "utf-8", 404, "Not found", headers, java.io.ByteArrayInputStream(ByteArray(0)))
    }

    override fun onResume() {
        super.onResume()
        web.onResume()
        web.evaluateJavascript("window.plannerAppActive && window.plannerAppActive()", null)
    }

    override fun onPause() {
        if (!rendererGone) web.onPause()
        super.onPause()
    }

    private fun load() {
        triedCache = false
        offline.visibility = View.GONE
        if (!BuildConfig.DEBUG) web.settings.cacheMode = WebSettings.LOAD_DEFAULT
        web.loadUrl(BuildConfig.PLANNER_URL)
    }

    // ---- the bridge ---------------------------------------------------------------------------

    private fun addBridge() {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) ||
            !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
        ) return   // an old Android System WebView: the planner still works, as it does in a browser
        val origins = setOf(plannerOrigin)
        WebViewCompat.addWebMessageListener(web, "plannerAndroid", origins) { _, message, origin, isMainFrame, reply ->
            if (!isMainFrame || origin.toString().trimEnd('/') != plannerOrigin) return@addWebMessageListener
            val text = message.data ?: return@addWebMessageListener
            work.execute { answer(text, reply) }
        }
        WebViewCompat.addDocumentStartJavaScript(web, SHIM, origins)
    }

    private fun answer(text: String, reply: JavaScriptReplyProxy) {
        val out = JSONObject()
        try {
            val m = JSONObject(text)
            out.put("id", m.getInt("id"))
            val msg = m.getJSONObject("msg")
            when (val op = msg.optString("op")) {
                "info" -> out.put("reply", JSONObject()
                    .put("platform", "android")
                    .put("version", BuildConfig.VERSION_NAME)
                    .put("place", "device")
                    .put("folders", true)
                    .put("folderStream", true))
                "read" -> {
                    val f = backupFile()
                    out.put("reply", JSONObject()
                        .put("text", if (f.exists()) f.readText() else JSONObject.NULL)
                        .put("place", "device"))
                }
                "backup" -> {
                    val body = msg.optString("text", "")
                    if (body.isEmpty()) throw IllegalArgumentException("No text")
                    val tmp = File(filesDir, "planner-backup.json.new")
                    tmp.writeText(body)
                    if (!tmp.renameTo(backupFile())) { backupFile().writeText(body); tmp.delete() }
                    android.app.backup.BackupManager(this).dataChanged()
                    out.put("reply", JSONObject().put("ok", true).put("place", "device"))
                }
                "camera" -> out.put("reply", cameraView() ?: JSONObject.NULL)
                "night" -> {
                    val on = msg.optBoolean("on")
                    runOnUiThread { showNight(on) }
                    out.put("reply", JSONObject().put("ok", true))
                }
                "share" -> {
                    share(msg.optString("name", "planner-file"), msg.optString("data", ""))
                    out.put("reply", JSONObject().put("ok", true))
                }
                "folderPick" -> {
                    val wait = java.util.concurrent.CompletableFuture<Uri?>()
                    runOnUiThread { folderWait = wait; pickFolder.launch(null) }
                    val tree = try { wait.get(15, java.util.concurrent.TimeUnit.MINUTES) } catch (e: Exception) { null }
                    out.put("reply", if (tree == null) JSONObject().put("cancelled", true) else folders.picked(tree))
                }
                "folderOpen" -> out.put("reply", folders.reopen(msg.optString("name")))
                "folderRead" -> out.put("reply", folders.read(msg.optString("name"), msg.optString("path")))
                "folderWrite" -> out.put("reply", folders.write(msg.optString("name"), msg.optString("file"), msg.optString("text")))
                else -> out.put("error", "Unknown op $op")
            }
        } catch (e: Throwable) {
            // Out of memory included: an answer the page can show, never the app closing.
            out.put("error", if (e is OutOfMemoryError) "too big to read on this device" else e.message ?: e.toString())
        }
        runOnUiThread { reply.postMessage(out.toString()) }
    }

    /**
     * Night view: nothing bright around the red page. The bars go black with dark icons rather than away:
     * Android covers a full-screen app with a bright white notice the first time.
     */
    @Suppress("DEPRECATION")   // the bar colours, for Android 14 and earlier
    private fun showNight(on: Boolean) {
        val edge = if (on) Color.BLACK else Color.parseColor("#0f1216")
        root.setBackgroundColor(edge)
        window.statusBarColor = edge
        window.navigationBarColor = edge
        WindowInsetsControllerCompat(window, root).run {
            isAppearanceLightStatusBars = on
            isAppearanceLightNavigationBars = on
        }
    }

    private fun backupFile() = File(filesDir, "planner-backup.json")

    /** The back camera's field of view, from its focal length and sensor size (sideways, as the sensor sits). */
    private fun cameraView(): JSONObject? {
        val cameras = getSystemService(CameraManager::class.java) ?: return null
        for (id in cameras.cameraIdList) {
            val c = cameras.getCameraCharacteristics(id)
            if (c.get(CameraCharacteristics.LENS_FACING) != CameraCharacteristics.LENS_FACING_BACK) continue
            val focal = c.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS)?.minOrNull() ?: continue
            val size = c.get(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE) ?: continue
            // The part of the sensor in use: the active array, as a share of all its pixels.
            val all = c.get(CameraCharacteristics.SENSOR_INFO_PIXEL_ARRAY_SIZE)
            val used = c.get(CameraCharacteristics.SENSOR_INFO_ACTIVE_ARRAY_SIZE)
            val w = size.width * (if (all != null && used != null && all.width > 0) used.width().toFloat() / all.width else 1f)
            val h = size.height * (if (all != null && used != null && all.height > 0) used.height().toFloat() / all.height else 1f)
            val deg = { s: Float -> Math.toDegrees(2 * atan((s / (2 * focal)).toDouble())) }
            return JSONObject().put("hfov", deg(w)).put("vfov", deg(h)).put("focal_mm", focal.toDouble())
                .put("orientation", c.get(CameraCharacteristics.SENSOR_ORIENTATION) ?: 90)
        }
        return null
    }

    /** A file the page made (a data: URL), to the share sheet: Save to Drive, Files, Gmail… */
    private fun share(name: String, data: String) {
        val comma = data.indexOf(',')
        if (!data.startsWith("data:") || comma < 0) throw IllegalArgumentException("No file")
        val head = data.substring(5, comma)
        val type = head.substringBefore(';').ifEmpty { "application/octet-stream" }
        val bytes = if (head.endsWith(";base64")) Base64.decode(data.substring(comma + 1), Base64.DEFAULT)
        else Uri.decode(data.substring(comma + 1)).toByteArray()
        val folder = File(cacheDir, "shared").apply { deleteRecursively(); mkdirs() }
        val safe = name.replace(Regex("[\\\\/:*?\"<>|]"), "_").ifBlank { "planner-file" }
        val file = File(folder, safe).apply { writeBytes(bytes) }
        val uri = FileProvider.getUriForFile(this, "$packageName.files", file)
        val send = Intent(Intent.ACTION_SEND).apply {
            this.type = type
            putExtra(Intent.EXTRA_STREAM, uri)
            putExtra(Intent.EXTRA_TITLE, safe)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        runOnUiThread { startActivity(Intent.createChooser(send, safe)) }
    }

    // ---- permissions -------------------------------------------------------------------------

    private fun have(vararg names: String) =
        names.any { ContextCompat.checkSelfPermission(this, it) == PackageManager.PERMISSION_GRANTED }

    private fun ensure(vararg names: String, then: (Boolean) -> Unit) {
        if (have(*names)) { then(true); return }
        if (onPermissions != null) { then(false); return }
        onPermissions = then
        askPermissions.launch(arrayOf(*names))
    }

    private fun ours(uri: Uri?) = uri != null && "${uri.scheme}://${uri.host}${if (uri.port > 0) ":${uri.port}" else ""}" == plannerOrigin

    private inner class Chrome : WebChromeClient() {
        override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) {
            if (!ours(Uri.parse(origin))) { callback.invoke(origin, false, false); return }
            ensure(Manifest.permission.ACCESS_COARSE_LOCATION) { ok ->
                callback.invoke(origin, ok, false)
            }
        }

        override fun onPermissionRequest(request: PermissionRequest) {
            runOnUiThread {
                if (!ours(request.origin) || PermissionRequest.RESOURCE_VIDEO_CAPTURE !in request.resources) {
                    request.deny(); return@runOnUiThread
                }
                ensure(Manifest.permission.CAMERA) { ok ->
                    if (ok) request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) else request.deny()
                }
            }
        }

        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            fileCallback?.onReceiveValue(null)
            fileCallback = callback
            // Android's own file picker, not the photo picker: Google Photos offers pictures that are only in
            // the cloud and then can't hand them over ("1 photo unavailable"), and it hides FITS files.
            val pick = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = "*/*"
                if (params.mode == FileChooserParams.MODE_OPEN_MULTIPLE) putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            }
            return try { pickFiles.launch(pick); true } catch (e: ActivityNotFoundException) { fileCallback = null; false }
        }
    }

    // ---- loading and links --------------------------------------------------------------------

    private inner class Client : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val url = request.url
            val scheme = url.scheme?.lowercase() ?: return false
            if (scheme in setOf("about", "blob", "data", "javascript")) return false
            // The planner's own pages stay here; everything else (other sites, asiairplan:, mail…) goes outside.
            if ((scheme == "http" || scheme == "https") && ours(url)) return false
            try { startActivity(Intent(Intent.ACTION_VIEW, url)) } catch (_: ActivityNotFoundException) { }
            return true
        }

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest) = folderResponse(request)

        // The page's renderer stopped (out of memory on a big picture, or Android reclaiming it): start
        // the page again instead of the whole app closing.
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            rendererGone = true
            (view.parent as? ViewGroup)?.removeView(view)
            view.destroy()
            recreate()
            return true
        }

        override fun onPageFinished(view: WebView, url: String?) {
            if (offline.visibility != View.VISIBLE) view.visibility = View.VISIBLE
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (!request.isForMainFrame) return
            // Offline: try the copy the web view kept from last time.
            if (!triedCache) {
                triedCache = true
                view.settings.cacheMode = WebSettings.LOAD_CACHE_ELSE_NETWORK
                view.loadUrl(BuildConfig.PLANNER_URL)
                return
            }
            offline.visibility = View.VISIBLE
        }
    }

    private fun offlineView(): View {
        val message = TextView(this).apply {
            text = "Can’t reach the planner\n\nCheck your internet connection and try again. The sky pictures need it too."
            setTextColor(Color.parseColor("#e6e9ee"))
            textSize = 16f
            gravity = Gravity.CENTER
        }
        val again = Button(this).apply { text = "Try again"; setOnClickListener { load() } }
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(48, 48, 48, 48)
            setBackgroundColor(Color.parseColor("#0f1216"))
            addView(message)
            addView(again, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                gravity = Gravity.CENTER_HORIZONTAL; topMargin = 32
            })
            visibility = View.GONE
        }
    }

    companion object {
        /** Gives the page the same app interface as the iPhone app, and sends downloads to the share sheet. */
        private val SHIM = """
            (() => {
              const port = window.plannerAndroid;
              if (!port || (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.plannerApp)) return;
              const waiting = new Map();
              let n = 0;
              port.onmessage = (e) => {
                let m; try { m = JSON.parse(e.data); } catch (_) { return; }
                const w = waiting.get(m.id); if (!w) return;
                waiting.delete(m.id);
                if (m.error) w.reject(new Error(m.error)); else w.resolve(m.reply);
              };
              const app = { postMessage: (msg) => new Promise((resolve, reject) => {
                const id = ++n; waiting.set(id, { resolve, reject });
                port.postMessage(JSON.stringify({ id, msg }));
              }) };
              window.webkit = window.webkit || {};
              window.webkit.messageHandlers = window.webkit.messageHandlers || {};
              window.webkit.messageHandlers.plannerApp = app;
              // Files the page offers as downloads go to the share sheet.
              document.addEventListener('click', (e) => {
                const a = e.target && e.target.closest && e.target.closest('a[download]');
                if (!a || !/^(blob|data):/.test(a.href)) return;
                e.preventDefault();
                const name = a.getAttribute('download') || 'planner-file';
                fetch(a.href).then((r) => r.blob()).then((b) => new Promise((ok, no) => {
                  const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = no; f.readAsDataURL(b);
                })).then((data) => app.postMessage({ op: 'share', name, data })).catch(() => {});
              }, true);
            })();
        """.trimIndent()
    }
}
