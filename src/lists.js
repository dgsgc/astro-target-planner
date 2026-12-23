// Target lists. With none (no state.lists) every target is in the one list,
// as the planner always worked. Two or more lists: each target carries a
// listId, and the list in use (state.listId) is the one the sidebar, the sky
// and Send work on. A target with no known list belongs to the list in use,
// so anything newly added lands there.

export const isMulti = (s) => Array.isArray(s.lists) && s.lists.length > 1;
const known = (s, id) => s.lists.some((l) => l.id === id);
export const listIdOf = (s, t) => (!isMulti(s) ? null : known(s, t.listId) ? t.listId : s.listId);
export const inUse = (s, t) => !isMulti(s) || listIdOf(s, t) === s.listId;
export const targetsIn = (s, id) => s.targets.filter((t) => listIdOf(s, t) === id);
export const listById = (s, id) => (isMulti(s) ? s.lists.find((l) => l.id === id) ?? null : null);

/** Puts saved list data right: back to one list below two, every target in a known list. */
export function tidyLists(s) {
  if (!isMulti(s)) {
    delete s.lists;
    delete s.listId;
    for (const t of s.targets) delete t.listId;
    return s;
  }
  s.lists = s.lists.filter((l) => l && typeof l.id === 'string').map((l) => ({ id: l.id, name: String(l.name ?? '').trim() || 'List' }));
  if (!isMulti(s)) return tidyLists(s);
  if (!known(s, s.listId)) s.listId = s.lists[0].id;
  for (const t of s.targets) if (!known(s, t.listId)) t.listId = s.listId;
  return s;
}

const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
function freeName(s, name, except = null) {
  const base = name.trim() || 'New list';
  const taken = (n) => (s.lists ?? []).some((l) => l.id !== except && sameName(l.name, n));
  if (!taken(base)) return base;
  let n = 2;
  while (taken(`${base} (${n})`)) n++;
  return `${base} (${n})`;
}

/** A new, empty list. The first one also turns the targets so far into a list called "Targets". */
export function newList(s, name, makeId) {
  if (!isMulti(s)) {
    const first = { id: makeId(), name: 'Targets' };
    s.lists = [first];
    s.listId = first.id;
    for (const t of s.targets) t.listId = first.id;
  }
  const list = { id: makeId(), name: freeName(s, name) };
  s.lists.push(list);
  return list;
}

export function renameList(s, id, name) {
  const list = listById(s, id);
  if (list && name.trim()) list.name = freeName(s, name, id);
  return list;
}

/** Deletes a list; its targets move to the list beside it. Below two lists, back to one. Returns that list. */
export function deleteList(s, id) {
  if (!isMulti(s)) return null;
  const i = s.lists.findIndex((l) => l.id === id);
  if (i < 0) return null;
  const to = s.lists[i === 0 ? 1 : i - 1];
  for (const t of s.targets) if (listIdOf(s, t) === id) t.listId = to.id;
  s.lists.splice(i, 1);
  if (s.listId === id) s.listId = to.id;
  tidyLists(s);
  return to;
}

export function moveTargets(s, ids, to) {
  if (!listById(s, to)) return 0;
  let n = 0;
  for (const t of s.targets) if (ids.includes(t.id) && t.listId !== to) { t.listId = to; n++; }
  return n;
}

/** Copies into another list: a separate target with the same name and settings. */
export function copyTargets(s, ids, to, makeId) {
  if (!listById(s, to)) return [];
  const copies = s.targets.filter((t) => ids.includes(t.id)).map((t) => ({ ...structuredClone(t), id: makeId(), listId: to }));
  s.targets.push(...copies);
  return copies;
}
