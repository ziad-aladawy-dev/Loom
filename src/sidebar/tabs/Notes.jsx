import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { app } from '../state';
import { useStore } from '../../lib/store';
import { glide } from '../../lib/bridge';
import { ago } from '../../lib/format';
import { Glass, SNAPPY } from '../ui';
import { Icon } from '../icons';
const MarkdownEditor = lazy(() => import('../MarkdownEditor'));

// Local notes: list, search, pin, copy and a quiet autosaving markdown editor.
export default function NotesTab() {
  const notes = useStore(app, (s) => s.notes);
  const [selectedId, setSelectedId] = useState(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (selectedId && !notes.some((n) => n.id === selectedId)) setSelectedId(null);
  }, [notes, selectedId]);

  const create = async () => {
    const n = await glide.invoke('notes:create', { title: '', body: '' });
    if (!n) return;
    app.set((s) => (s.notes.some((x) => x.id === n.id) ? s : { notes: [n, ...s.notes] }));
    setSelectedId(n.id);
  };

  const selected = selectedId ? notes.find((n) => n.id === selectedId) : null;
  if (selected) return <NoteEditor key={selected.id} note={selected} onBack={() => setSelectedId(null)} />;

  const q = query.trim().toLowerCase();
  const sorted = [...notes].sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.updatedAt - a.updatedAt);
  const list = q ? sorted.filter((n) => `${n.title}\n${n.body}`.toLowerCase().includes(q)) : sorted;

  const togglePin = (n) => glide.invoke('notes:update', n.id, { pinned: !n.pinned });
  const copy = (n) => glide.send('text:copy', [n.title, n.body].filter((x) => x && x.trim()).join('\n\n'));
  const remove = (n) => glide.invoke('notes:delete', n.id);

  return (
    <>
      <div className="notes-head">
        <Glass as="div" className="search notes-search" press={1}>
          <Icon name="search" size={14} />
          <input value={query} placeholder="Search notes" spellCheck={false} onChange={(e) => setQuery(e.target.value)} />
          <AnimatePresence>
            {query && (
              <motion.button className="x" onClick={() => setQuery('')} initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.4, opacity: 0 }} transition={SNAPPY} aria-label="Clear search">
                <Icon name="close" size={10} />
              </motion.button>
            )}
          </AnimatePresence>
        </Glass>
        <motion.button className="pill-btn primary notes-new" whileTap={{ scale: 0.94 }} transition={SNAPPY} onClick={create}>
          <Icon name="plus" size={13} />New
        </motion.button>
      </div>

      <div className="scroll">
        {!notes.length ? (
          <div className="empty" style={{ minHeight: 190 }}>
            <div className="empty-icon gl"><Icon name="notebook" size={24} /></div>
            <h3>No notes yet</h3>
            <p>Capture a thought, a list or a snippet. Notes save automatically and stay private on this PC.</p>
            <motion.button className="pill-btn primary" whileTap={{ scale: 0.94 }} transition={SNAPPY} onClick={create} style={{ marginTop: 6 }}>
              <Icon name="plus" size={13} />New note
            </motion.button>
          </div>
        ) : !list.length ? (
          <div className="empty" style={{ minHeight: 170 }}>
            <div className="empty-icon gl"><Icon name="search" size={22} /></div>
            <h3>No matches</h3>
            <p>Nothing in your notes matches “{query.trim()}”.</p>
          </div>
        ) : (
          <div className="stack">
            <AnimatePresence initial={false}>
              {list.map((n) => (
                <motion.div
                  key={n.id} layout="position" className="item note-item"
                  initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.12 } }}
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  onClick={() => setSelectedId(n.id)}
                >
                  <span className="lead bare"><Icon name="notebook" size={17} /></span>
                  <div className="body">
                    <div className="title one strong">{noteTitle(n)}</div>
                    <div className="note-preview">{preview(n)}</div>
                    <div className="meta">
                      {n.pinned && <span className="pin"><Icon name="pin" size={10} weight="fill" /></span>}
                      <span>{ago(n.updatedAt)}</span>
                    </div>
                  </div>
                  <div className="acts" onClick={(e) => e.stopPropagation()}>
                    <button className={'act' + (n.pinned ? ' on' : '')} title={n.pinned ? 'Unpin' : 'Pin'} onClick={() => togglePin(n)}><Icon name={n.pinned ? 'unpin' : 'pin'} size={13} weight={n.pinned ? 'fill' : 'bold'} /></button>
                    <button className="act" title="Copy" onClick={() => copy(n)}><Icon name="copy" size={13} /></button>
                    <button className="act danger" title="Delete" onClick={() => remove(n)}><Icon name="trash" size={13} /></button>
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        )}
      </div>
    </>
  );
}

// A continuous, single-pane Markdown document. CM6 owns the editable DOM and
// React only tracks the title and save status, so keystrokes never steal the caret.
function NoteEditor({ note, onBack }) {
  const [title, setTitle] = useState(note.title);
  const [status, setStatus] = useState('saved');
  const latest = useRef({ title: note.title, body: note.body });
  const timer = useRef(null);
  const dirty = useRef(false);
  const alive = useRef(true);

  const save = () => {
    clearTimeout(timer.current);
    timer.current = null;
    if (!dirty.current) return;
    dirty.current = false;
    const patch = { ...latest.current, updatedAt: Date.now() };
    if (alive.current) setStatus('saving');
    glide.invoke('notes:update', note.id, patch).then(() => {
      if (alive.current && !dirty.current) setStatus('saved');
    }).catch(() => { if (alive.current) { dirty.current = true; setStatus('dirty'); } });
  };
  const schedule = () => {
    dirty.current = true;
    setStatus('dirty');
    clearTimeout(timer.current);
    timer.current = setTimeout(save, 320);
  };
  const changeTitle = (v) => { latest.current.title = v; setTitle(v); schedule(); };
  const changeBody = (v) => { latest.current.body = v; schedule(); };

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      clearTimeout(timer.current);
      if (dirty.current) glide.invoke('notes:update', note.id, { ...latest.current, updatedAt: Date.now() });
    };
  }, [note.id]);

  const back = () => { save(); onBack(); };
  const copy = () => glide.send('text:copy', [latest.current.title, latest.current.body].filter((x) => x && x.trim()).join('\n\n'));
  const togglePin = () => glide.invoke('notes:update', note.id, { pinned: !note.pinned });
  const remove = async () => {
    clearTimeout(timer.current);
    dirty.current = false;
    await glide.invoke('notes:delete', note.id);
    onBack();
  };

  return (
    <div className="note-editor">
      <div className="notes-head">
        <Glass className="icon-btn sm" onClick={back} aria-label="Back to notes"><Icon name="back" size={14} /></Glass>
        <span className="note-status">{status === 'saving' ? 'Saving…' : status === 'dirty' ? 'Writing…' : 'Saved'}</span>
        <span style={{ flex: 1 }} />
        <Glass className="icon-btn sm" on={note.pinned} onClick={togglePin} aria-label={note.pinned ? 'Unpin note' : 'Pin note'}>
          <Icon name={note.pinned ? 'unpin' : 'pin'} size={13} weight={note.pinned ? 'fill' : 'bold'} />
        </Glass>
        <Glass className="icon-btn sm" onClick={copy} aria-label="Copy note"><Icon name="copy" size={13} /></Glass>
        <Glass className="icon-btn sm" onClick={remove} aria-label="Delete note" style={{ color: 'var(--text-3)' }}><Icon name="trash" size={13} /></Glass>
      </div>
      <input className="note-title" value={title} placeholder="Untitled note" spellCheck={false} onChange={(e) => changeTitle(e.target.value)} />
      <Suspense fallback={<div className="note-cm note-cm-loading">Opening editor…</div>}>
        <MarkdownEditor initial={note.body} onChange={changeBody} />
      </Suspense>
    </div>
  );
}

function plainText(s) {
  return String(s || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/gm, '')
    .replace(/[#>*_`~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function noteTitle(n) {
  const t = (n.title || '').trim();
  if (t) return t;
  const first = (n.body || '').split(/\r?\n/).find((l) => l.trim());
  const plain = first ? plainText(first) : '';
  return plain ? plain.slice(0, 80) : 'Untitled note';
}

function preview(n) {
  const t = (n.title || '').trim();
  const text = plainText(n.body);
  if (!text) return t ? 'No additional text' : 'Empty note';
  return text.slice(0, 110);
}
