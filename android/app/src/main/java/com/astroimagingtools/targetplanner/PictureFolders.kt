// Folders of pictures for Your images → Add a folder: Android's folder picker, the folder
// remembered (a lasting permission), its pictures listed and read for the page. The counterpart
// of apple/App/PictureFolders.swift. The page keeps the plate solutions with the plans.

package com.astroimagingtools.targetplanner

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject

class PictureFolders(private val context: Context) {
    private val prefs = context.getSharedPreferences("picture-folders", Context.MODE_PRIVATE)
    private val types = setOf("jpg", "jpeg", "png", "webp", "wcs", "json")

    /** After the folder picker: keep the permission and the folder, and list it. */
    fun picked(tree: Uri): JSONObject {
        context.contentResolver.takePersistableUriPermission(tree,
            Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        val name = nameOf(tree)
        prefs.edit().putString(name.lowercase(), tree.toString()).apply()
        return listing(tree, name)
    }

    /** A folder picked before on this phone. */
    fun reopen(name: String): JSONObject {
        val saved = prefs.getString(name.lowercase(), null) ?: return JSONObject().put("error", "not picked on this device")
        val tree = Uri.parse(saved)
        if (context.contentResolver.persistedUriPermissions.none { it.uri == tree && it.isReadPermission }) {
            return JSONObject().put("error", "can’t be reached")
        }
        return listing(tree, name)
    }

    /** One file from the folder, as base64. */
    fun read(name: String, path: String): JSONObject {
        val tree = tree(name) ?: return JSONObject().put("error", "The folder isn’t open")
        val doc = find(tree, path) ?: return JSONObject().put("error", "Not found")
        val bytes = context.contentResolver.openInputStream(doc)?.use { it.readBytes() }
            ?: return JSONObject().put("error", "Couldn’t be read")
        return JSONObject().put("data", Base64.encodeToString(bytes, Base64.NO_WRAP))
    }

    /** One file from the folder as a stream, for the page to fetch without copies (null: not found). */
    fun stream(name: String, path: String): java.io.InputStream? {
        val tree = tree(name) ?: return null
        val doc = find(tree, path) ?: return null
        return context.contentResolver.openInputStream(doc)
    }

    /** The solutions file, written into the folder's top level. */
    fun write(name: String, file: String, text: String): JSONObject {
        val tree = tree(name)
        if (tree == null || file.contains('/')) return JSONObject().put("ok", false)
        return try {
            val doc = find(tree, file) ?: DocumentsContract.createDocument(context.contentResolver,
                DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree)), "application/json", file)
            context.contentResolver.openOutputStream(doc!!, "wt")?.use { it.write(text.toByteArray()) }
            JSONObject().put("ok", true)
        } catch (e: Exception) {
            JSONObject().put("ok", false) // a read-only share: the plans keep the solutions anyway
        }
    }

    private fun tree(name: String) = prefs.getString(name.lowercase(), null)?.let(Uri::parse)

    private fun nameOf(tree: Uri): String {
        val doc = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
        context.contentResolver.query(doc, arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME), null, null, null)?.use {
            if (it.moveToFirst()) return it.getString(0)
        }
        return DocumentsContract.getTreeDocumentId(tree).substringAfterLast(':').substringAfterLast('/').ifBlank { "Pictures" }
    }

    private data class Entry(val id: String, val name: String, val mime: String, val size: Long)

    private fun children(tree: Uri, parentId: String): List<Entry> {
        val out = mutableListOf<Entry>()
        val uri = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parentId)
        val cols = arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE, DocumentsContract.Document.COLUMN_SIZE)
        context.contentResolver.query(uri, cols, null, null, null)?.use {
            while (it.moveToNext()) out.add(Entry(it.getString(0), it.getString(1) ?: "", it.getString(2) ?: "", if (it.isNull(3)) 0 else it.getLong(3)))
        }
        return out
    }

    private fun listing(tree: Uri, name: String): JSONObject {
        val files = JSONArray()
        fun walk(id: String, prefix: String, depth: Int) {
            for (e in children(tree, id)) {
                if (e.name.startsWith('.')) continue
                if (e.mime == DocumentsContract.Document.MIME_TYPE_DIR) {
                    if (depth < 8) walk(e.id, "$prefix${e.name}/", depth + 1)
                } else if (e.name.substringAfterLast('.', "").lowercase() in types && files.length() < 20000) {
                    files.put(JSONObject().put("name", e.name).put("path", prefix + e.name).put("size", e.size))
                }
            }
        }
        walk(DocumentsContract.getTreeDocumentId(tree), "", 0)
        return JSONObject().put("name", name).put("files", files)
    }

    /** A file by its path inside the folder. */
    private fun find(tree: Uri, path: String): Uri? {
        var id = DocumentsContract.getTreeDocumentId(tree)
        for (part in path.split('/').filter { it.isNotEmpty() }) {
            if (part == "..") return null
            id = children(tree, id).firstOrNull { it.name == part }?.id ?: return null
        }
        return DocumentsContract.buildDocumentUriUsingTree(tree, id)
    }
}
