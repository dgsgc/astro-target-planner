// The Target lists pop-up: lists down the side, the chosen list's targets on
// the right. New, rename, delete, use; tick targets to move, copy or remove
// them, or drag one onto another list. The sidebar shows just the lists once
// there are two or more (app.js); everything else happens here.
import { isMulti, listById, targetsIn, newList, renameList, deleteList, moveTargets, copyTargets } from './lists.js';

const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) n.append(k);
  return n;
};
const n = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`;

let h = null;          // hooks from app.js
let dialog = null;
let side = null;
let main = null;
let viewing = null;    // the list shown on the right
let ticked = new Set();
let naming = false;    // the "+ New list" row is a text field

export function setupLists(hooks) {
  h = hooks;
  side = el('nav', { class: 'lists-side', 'aria-label': 'Lists' });
  main = el('section', { class: 'lists-main' });
  const close = el('button', { type: 'button', class: 'ghost small', 'aria-label': 'Close', title: 'Close', onclick: () => dialog.close() }, '✕');
  dialog = el('dialog', { class: 'dialog lists-dialog', 'aria-labelledby': 'lists-title' },
    el('div', { class: 'dialog-head' }, el('h2', { id: 'lists-title' }, 'Target lists'), close),
    el('div', { class: 'lists-body' }, side, main));
  dialog.addEventListener('close', () => { naming = false; h.changed(); });
  document.body.append(dialog);
}

/** Opens on a list (default: the one in use). With one list, starts by naming a new one. */
export function openLists(id) {
  const s = h.state();
  ticked = new Set();
  naming = !isMulti(s);
  viewing = listById(s, id)?.id ?? s.listId ?? null;
  render();
  dialog.showModal();
  if (naming) side.querySelector('input')?.focus();
}

function render() {
  const s = h.state();
  if (isMulti(s) && !listById(s, viewing)) viewing = s.listId;
  renderSide(s);
  renderMain(s);
}

function renderSide(s) {
  const rows = (isMulti(s) ? s.lists : [{ id: null, name: 'Targets' }]).map((l) => {
    const count = l.id ? targetsIn(s, l.id).length : s.targets.length;
    const b = el('button', {
      type: 'button',
      class: `lists-item${l.id === viewing ? ' on' : ''}`,
      'aria-current': l.id === viewing ? 'true' : null,
      onclick: () => { if (!l.id) return; viewing = l.id; ticked = new Set(); render(); },
    }, el('span', { class: 'lists-item-name' }, l.name, l.id && l.id === s.listId ? el('span', { class: 'lists-inuse', title: 'The list in use' }, ' ●') : ''), el('span', { class: 'lists-count' }, String(count)));
    // Drop a dragged target on a list to move it there.
    if (l.id) {
      b.addEventListener('dragover', (e) => { if (l.id !== viewing) { e.preventDefault(); b.classList.add('drop'); } });
      b.addEventListener('dragleave', () => b.classList.remove('drop'));
      b.addEventListener('drop', (e) => {
        e.preventDefault();
        b.classList.remove('drop');
        const id = e.dataTransfer.getData('text/x-target');
        const ids = ticked.has(id) ? [...ticked] : [id];
        if (moveTargets(s, ids, l.id)) { ticked = new Set(); h.save(); render(); }
      });
    }
    return b;
  });
  let add;
  if (naming) {
    const input = el('input', { type: 'text', class: 'lists-new-input', placeholder: 'Name, e.g. Moon up', 'aria-label': 'Name of the new list', maxlength: '40' });
    const make = () => {
      const name = input.value.trim();
      if (!name) { naming = isMulti(s) ? false : naming; render(); return; }
      const list = newList(s, name, h.uid);
      naming = false;
      viewing = list.id;
      ticked = new Set();
      h.save();
      render();
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); make(); }
      if (e.key === 'Escape' && isMulti(s)) { e.preventDefault(); e.stopPropagation(); naming = false; render(); }
    });
    add = el('form', { class: 'lists-new', onsubmit: (e) => { e.preventDefault(); make(); } }, input, el('button', { type: 'submit', class: 'small' }, 'Add'));
  } else {
    add = el('button', { type: 'button', class: 'lists-add', onclick: () => { naming = true; render(); side.querySelector('input')?.focus(); } }, '+ New list');
  }
  side.replaceChildren(...rows, add);
}

function renderMain(s) {
  if (!isMulti(s)) {
    main.replaceChildren(
      el('h3', { class: 'lists-title' }, 'Make a second list'),
      el('p', { class: 'hint' }, 'Keep targets apart, for example Moon up and Moon down, or Active and Saved for later. Your targets so far become a list called Targets, which you can rename.'),
      el('p', { class: 'hint' }, 'The list in use is the one shown on the sky and sent to your rigs. Find, Suggest and Add this target add to it.'),
    );
    return;
  }
  const list = listById(s, viewing);
  const mine = targetsIn(s, list.id);
  for (const id of [...ticked]) if (!mine.some((t) => t.id === id)) ticked.delete(id);
  const others = s.lists.filter((l) => l.id !== list.id);

  const name = el('input', { type: 'text', class: 'lists-name', value: list.name, 'aria-label': 'List name', maxlength: '40' });
  name.addEventListener('change', () => { renameList(s, list.id, name.value); h.save(); render(); });
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); name.blur(); } });
  const inUse = list.id === s.listId;
  const use = el('button', {
    type: 'button', class: inUse ? 'ghost small' : 'small', disabled: inUse,
    title: 'Show this list on the sky and send it to your rigs',
    onclick: () => { h.useList(list.id); dialog.close(); },
  }, inUse ? 'In use' : 'Use this list');
  const del = el('button', {
    type: 'button', class: 'ghost small danger-text', title: 'Delete this list',
    onclick: async () => {
      const to = s.lists[s.lists.indexOf(list) === 0 ? 1 : s.lists.indexOf(list) - 1];
      const text = mine.length
        ? `Its ${n(mine.length, 'target')} move to ${to.name}.${s.lists.length === 2 ? ' That leaves one list, so the sidebar goes back to showing the targets.' : ''}`
        : (s.lists.length === 2 ? 'That leaves one list, so the sidebar goes back to showing the targets.' : 'It has no targets.');
      if (!(await h.confirm({ title: `Delete ${list.name}?`, text, ok: 'Delete list', danger: true }))) return;
      deleteList(s, list.id);
      h.save();
      if (!isMulti(s)) { dialog.close(); return; }
      viewing = to.id;
      ticked = new Set();
      render();
    },
  }, 'Delete list');

  const pick = (label, act) => {
    const sel = el('select', { 'aria-label': label, disabled: !ticked.size },
      el('option', { value: '' }, `${label}…`), ...others.map((l) => el('option', { value: l.id }, l.name)));
    sel.addEventListener('change', () => { if (sel.value) act(sel.value); });
    return sel;
  };
  const bulk = el('div', { class: 'lists-bulk' },
    el('span', {}, ticked.size ? `${ticked.size} ticked` : 'Tick targets to move, copy or remove them'),
    pick('Move to', (to) => { moveTargets(s, [...ticked], to); ticked = new Set(); h.save(); render(); }),
    pick('Copy to', (to) => { copyTargets(s, [...ticked], to, h.uid); ticked = new Set(); h.save(); render(); }),
    el('button', {
      type: 'button', class: 'ghost small', disabled: !ticked.size,
      onclick: async () => {
        const k = ticked.size;
        if (!(await h.confirm({ title: `Remove ${n(k, 'target')}?`, text: `${k === 1 ? 'It is' : 'They are'} deleted from ${list.name}. Copies in other lists stay.`, ok: 'Remove', danger: true }))) return;
        h.removeTargets([...ticked]);
        ticked = new Set();
        render();
      },
    }, 'Remove'));

  const rows = mine.length ? mine.map((t) => {
    const box = el('input', { type: 'checkbox', 'aria-label': `Tick ${t.name}` });
    box.checked = ticked.has(t.id);
    box.addEventListener('change', () => { if (box.checked) ticked.add(t.id); else ticked.delete(t.id); render(); });
    const li = el('li', { class: `lists-target${ticked.has(t.id) ? ' on' : ''}`, draggable: 'true' },
      box,
      el('span', { class: 'dot', style: `background:${h.colour(t)}` }),
      el('button', {
        type: 'button', class: 'lists-target-name', title: 'Show it on the sky',
        onclick: () => { h.showTarget(t); dialog.close(); },
      }, el('span', {}, t.name), el('span', { class: 'meta' }, h.meta(t))));
    li.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-target', t.id); e.dataTransfer.effectAllowed = 'move'; li.classList.add('drag'); });
    li.addEventListener('dragend', () => li.classList.remove('drag'));
    return li;
  }) : [el('li', { class: 'empty' }, inUse
    ? 'No targets yet. Find an object or use Suggest a target in the sidebar, and it’s added here.'
    : 'No targets yet. Tick targets in another list and move or copy them here, or press Use this list, then add targets from the sidebar.')];

  main.replaceChildren(
    el('div', { class: 'lists-main-head' }, name, use, del),
    el('div', { class: 'lists-tools' },
      el('button', { type: 'button', class: 'ghost small', title: 'Import into this list', onclick: () => { h.useList(list.id); dialog.close(); h.openImport(); } }, '⬇ Import into this list')),
    mine.length ? bulk : '',
    el('ul', { class: 'list lists-targets' }, ...rows),
    mine.length > 1 ? el('p', { class: 'hint lists-drag-hint' }, 'You can also drag a target onto a list at the side to move it.') : '',
  );
}
