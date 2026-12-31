// "Your rig" selector, shared by the project page and send/.
// Anything marked data-for="asiair:mac asiair:win nina" shows only for a matching choice
// ("asiair" alone matches any computer). Without JavaScript everything stays visible.
(() => {
  const KEY = "atp-site-pick";
  const ua = navigator.userAgent;
  const guessOs = /Windows/.test(ua) ? "win"
    : /iPad|iPhone/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? "ios"
    : /Android|Linux/.test(ua) ? "other"
    : "mac";
  let pick = { ctl: "asiair", os: guessOs };
  try { Object.assign(pick, JSON.parse(localStorage.getItem(KEY) || "{}")); } catch (e) {}

  // A link to a section of send/ chooses the rig that section is for.
  const fromHash = { direct: { ctl: "asiair", os: pick.os === "other" || pick.os === "ios" ? "mac" : pick.os },
    "asiair-app": { ctl: "asiair", os: "mac" }, "windows-app": { ctl: "asiair", os: "win" }, "ios-app": { ctl: "asiair", os: "ios" }, "mac-app": { ctl: "asiair", os: "mac" }, apps: { ctl: "asiair" }, "app-key": { ctl: "asiair" }, "by-hand": { ctl: "asiair", os: "other" },
    nina: { ctl: "nina" }, tracker: { ctl: "tracker" } };
  const useHash = () => {
    const h = location.hash.slice(1);
    const sec = h && document.getElementById(h) && document.getElementById(h).closest("[data-for]");
    const k = fromHash[h] ? h : sec && Object.keys(fromHash).find(k => document.getElementById(k) === sec);
    if (k) Object.assign(pick, fromHash[k]);
  };
  useHash();
  // Goes to the part the address names, opening any fold it's in (or, for a section, the fold that holds its steps).
  const goTo = () => {
    const t = document.getElementById(location.hash.slice(1));
    if (!t) return;
    const own = t.matches("section") && t.querySelector("details.bigfold");
    if (own) own.open = true;
    for (let n = t; n; n = n.parentElement) if (n.tagName === "DETAILS") n.open = true;
    t.scrollIntoView();
  };

  const sels = document.querySelectorAll("[data-pick]");
  const apply = () => {
    // A choice this page doesn't offer (the Star Tracker Controller isn't on the project page) falls back to the first.
    sels.forEach(s => { if (![...s.options].some(o => o.value === pick[s.dataset.pick])) pick[s.dataset.pick] = s.options[0].value; });
    sels.forEach(s => { s.value = pick[s.dataset.pick]; });
    document.querySelectorAll("[data-for]").forEach(el => {
      const ok = el.dataset.for.split(/\s+/).some(t => {
        const [c, o] = t.split(":");
        return c === pick.ctl && (!o || o === pick.os);
      });
      el.hidden = !ok;
    });
    try { localStorage.setItem(KEY, JSON.stringify(pick)); } catch (e) {}
  };
  sels.forEach(s => s.addEventListener("change", () => { pick[s.dataset.pick] = s.value; apply(); }));
  document.querySelectorAll(".picker").forEach(p => p.hidden = false);
  document.documentElement.classList.add("js");
  apply();
  window.addEventListener("hashchange", () => {
    useHash(); apply();
    goTo();
  });
  if (location.hash) setTimeout(goTo, 0);
  // The same link pressed again changes no address, so it needs its own nudge.
  document.addEventListener("click", e => { const a = e.target.closest && e.target.closest('a[href^="#"]'); if (a && a.hash && a.hash === location.hash) goTo(); });

  // The Plan Sender and plugin downloads point at the newest release (the links in the page are a fallback).
  (async () => {
    try {
      const r = await fetch("https://api.github.com/repos/dgsgc/astro-target-planner/releases?per_page=50");
      if (!r.ok) return;
      const rels = (await r.json()).filter(x => !x.draft && !x.prerelease);
      const ver = t => t.replace(/^\D+/, "").split(".").map(Number);
      const newest = pre => rels.filter(x => new RegExp("^" + pre + "\\d").test(x.tag_name))
        .sort((a, b) => { const p = ver(a.tag_name), q = ver(b.tag_name); for (let i = 0; i < 3; i++) if (p[i] !== q[i]) return q[i] - p[i]; return 0; })[0];
      const set = (rel, asset, attr, verId, text) => {
        if (!rel) return;
        const a = rel.assets.find(x => asset instanceof RegExp ? asset.test(x.name) : x.name === asset);
        if (a) document.querySelectorAll('[data-asset="' + attr + '"]').forEach(el => el.href = a.browser_download_url);
        document.querySelectorAll('[data-ver="' + attr + '"]').forEach(el => el.textContent = "Version " + ver(rel.tag_name).join(".") + ". " + text);
      };
      set(newest("sender-v"), "Astro-Plan-Sender.zip", "sender", "", "Apple Silicon, macOS 13 or later.");
      set(newest("sender-win-v"), "Astro-Plan-Sender-Setup.exe", "sender-win", "", "Windows 10 or 11.");
      set(newest("nina-v"), /^MosaicPlannerBridge-.*\.zip$/, "nina", "", "N.I.N.A. 3.2 or later.");
    } catch (e) { /* keep the links in the page */ }
  })();
})();
