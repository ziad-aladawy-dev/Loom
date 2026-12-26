// Notes: small local notes stored in notes.json in the user data folder.
const { JsonFile } = require('./store');

const trimText = (v) => (typeof v === 'string' ? v : '');

function normalize(n) {
  if (!n || typeof n !== 'object') return null;
  return {
    id: String(n.id || ''),
    title: trimText(n.title),
    body: trimText(n.body),
    pinned: !!n.pinned,
    createdAt: Number(n.createdAt) || Date.now(),
    updatedAt: Number(n.updatedAt) || Number(n.createdAt) || Date.now(),
  };
}

class Notes {
  constructor({ file, onChange }) {
    this.store = new JsonFile(file, { notes: [] });
    const list = Array.isArray(this.store.data.notes) ? this.store.data.notes : [];
    this.store.data.notes = list.map(normalize).filter((n) => n && n.id);
    this.onChange = onChange || (() => {});
  }

  get list() { return this.store.data.notes; }

  emit(save = true) {
    if (save) this.store.save(220);
    this.onChange(this.list);
  }

  create(input = {}) {
    const now = Date.now();
    const note = normalize({
      id: 'n' + now.toString(36) + Math.random().toString(36).slice(2, 7),
      title: input.title,
      body: input.body,
      pinned: false,
      createdAt: now,
      updatedAt: now,
    });
    this.list.unshift(note);
    this.emit();
    return note;
  }

  update(id, patch = {}) {
    const note = this.list.find((n) => n.id === id);
    if (!note) return null;
    if (typeof patch.title === 'string') note.title = patch.title;
    if (typeof patch.body === 'string') note.body = patch.body;
    if (typeof patch.pinned === 'boolean') note.pinned = patch.pinned;
    if ('title' in patch || 'body' in patch || patch.updatedAt) note.updatedAt = Number(patch.updatedAt) || Date.now();
    this.emit();
    return note;
  }

  remove(id) {
    const i = this.list.findIndex((n) => n.id === id);
    if (i < 0) return false;
    this.list.splice(i, 1);
    this.emit();
    return true;
  }

  stop() { this.store.flush(); }
}

module.exports = { Notes };
