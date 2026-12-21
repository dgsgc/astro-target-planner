// Folders of pictures (Your images → Add a folder): what the planner keeps about
// each one with the plans, so any device puts its pictures on the sky without
// solving them again. The pictures themselves stay in the folder.
//
// A folder: { id, name, device, at, removed?, pictures: { [file name, lower case]: { file, header, by, w, h } } }
//   name     the folder's own name; the same name on two devices is the same folder
//   device   where it was first added ("Mac", "iPad", "Windows PC"…), for "added on your Mac"
//   at       when it last changed (ms)
//   removed  taken off on some device: kept so the other devices forget it too
//   header   the plate solution (FITS WCS keywords) for a picture w × h pixels

export const PICTURE_TYPES = /\.(jpe?g|png|webp)$/i;
export const SOLUTIONS_FILE = 'Astro Target Planner solutions.json';

const key = (name) => String(name || '').trim().toLowerCase();

/** The folder with this name, if any (removed ones too). */
export function folderNamed(folders, name) {
  return folders.find((f) => key(f.name) === key(name)) || null;
}

/**
 * Two devices' folder lists as one: the same folder (by name) gets every
 * picture either knows; a removal wins if it's newer than the other side's
 * last change. Neither list is changed.
 */
export function mergeFolders(mine = [], theirs = []) {
  const out = mine.map((f) => ({ ...f, pictures: { ...(f.pictures || {}) } }));
  for (const t of theirs) {
    if (!t || !t.name) continue;
    const m = out.find((f) => key(f.name) === key(t.name));
    if (!m) { out.push({ ...t, pictures: { ...(t.pictures || {}) } }); continue; }
    const tAt = t.at || 0;
    const mAt = m.at || 0;
    if (t.removed || m.removed) {
      const removedAt = Math.max(t.removed ? tAt : 0, m.removed ? mAt : 0);
      const liveAt = Math.max(t.removed ? 0 : tAt, m.removed ? 0 : mAt);
      if (removedAt >= liveAt) {
        Object.assign(m, { removed: true, at: removedAt, pictures: {} });
        continue;
      }
      delete m.removed;
    }
    for (const [n, p] of Object.entries(t.pictures || {})) if (!m.pictures[n]) m.pictures[n] = p;
    m.at = Math.max(mAt, tAt);
    if (!m.device && t.device) m.device = t.device;
  }
  return out;
}

/** Adds (or updates) a folder's solved pictures; returns the new list. */
export function noteFolderPictures(folders, { name, device, pictures }) {
  const now = Date.now();
  const list = folders.map((f) => ({ ...f, pictures: { ...(f.pictures || {}) } }));
  let f = list.find((x) => key(x.name) === key(name));
  if (!f) {
    f = { id: `f${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`, name, device, at: now, pictures: {} };
    list.push(f);
  }
  if (f.removed) { delete f.removed; f.device = device; }
  for (const [n, p] of Object.entries(pictures)) f.pictures[key(n)] = p;
  f.at = now;
  return list;
}

/** Marks a folder as removed (so other devices forget it too). */
export function removeFolder(folders, name) {
  return folders.map((f) => (key(f.name) === key(name) ? { id: f.id, name: f.name, device: f.device, at: Date.now(), removed: true, pictures: {} } : f));
}

/** The pictures in a folder listing worth adding: JPEG, PNG and WebP, not macOS's ._ files. */
export function picturesIn(files) {
  return files.filter((f) => PICTURE_TYPES.test(f.name) && !/^\._/.test(f.name));
}

/** The folder's name from a picked folder's files (webkitRelativePath "Folder/sub/x.jpg"). */
export function folderNameOf(files) {
  const p = files.find((f) => f.webkitRelativePath)?.webkitRelativePath || '';
  return p.split('/')[0] || '';
}
