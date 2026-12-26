import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { app, setTab, toast } from '../state';
import { useStore } from '../../lib/store';
import { loom } from '../../lib/bridge';
import { Glass, Keys, Tip, Segmented, useNow, SNAPPY, HEIGHT } from '../ui';
import { Select } from '../Select';
import { Icon } from '../icons';
import { combineDue, dueStatus, extractNaturalDate, parseDue, quickDates, toLocalDay } from '../../lib/dates';
import { playSoundFile } from '../../lib/sounds';

const pad = (n) => String(n).padStart(2, '0');
const localDay = (ts = Date.now()) => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const DAY_NAMES = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const DAY_LONG = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function describeRec(rec) {
  if (!rec) return '';
  if (rec.freq === 'daily') return 'Every day';
  if (rec.freq === 'weekdays') return 'Weekdays';
  if (rec.freq === 'weekly') return 'Weekly · ' + (rec.days || []).map((d) => DAY_LONG[d]).join(', ');
  if (rec.freq === 'interval') return `Every ${rec.interval} days`;
  return '';
}

// QuickTodo (the Alt+Q tool), synced both ways: edits here land in QuickTodo, and anything
// added there shows up here the moment it saves. Recurring rules also live here.
export default function TodoTab() {
  const todo = useStore(app, (s) => s.todo);
  const recurringState = useStore(app, (s) => s.recurring);
  const hour12 = useStore(app, (s) => !!s.settings.hour12);
  const soundCfg = useStore(app, (s) => (s.settings.timer && s.settings.timer.sounds) || {});
  const keys = useStore(app, (s) => {
    const t = (s.settings.tools || []).find((x) => x.id === 'altq' || (x.action && x.action.keys === 'Alt+Q'));
    return (t && t.action && t.action.keys) || 'Alt+Q';
  });
  const now = useNow(30000);
  const panelOpen = useStore(app, (s) => s.open);
  const [pick, setPick] = useState(null);
  const [showDone, setShowDone] = useState(false);
  const [showWontDo, setShowWontDo] = useState(false);
  const [ctxMenu, setCtxMenu] = useState(null); // { key, x, y }
  const [renamingKey, setRenamingKey] = useState(null);
  const [text, setText] = useState('');
  // undefined = default to today, null = explicitly no date, string = explicit due date/time
  const [manualDue, setManualDue] = useState(undefined);
  const [dismissedAuto, setDismissedAuto] = useState(false);
  const [addPickerOpen, setAddPickerOpen] = useState(false);
  const [rowPickerKey, setRowPickerKey] = useState(null);
  const [expandedKey, setExpandedKey] = useState(null);
  const [filter, setFilter] = useState('all'); // 'all' | 'overdue' | 'today' | 'upcoming'
  const [sortByDue, setSortByDue] = useState(() => {
    try { return localStorage.getItem('loom:todo-sort-due') === '1'; } catch { return false; }
  });
  const [drag, setDrag] = useState(null); // { key, startIdx, overIdx, dy, stride }
  const [newList, setNewList] = useState(false);
  const [renamingList, setRenamingList] = useState(false);
  const [listName, setListName] = useState('');
  const [listError, setListError] = useState('');
  const [recOpen, setRecOpen] = useState(false);
  const [recForm, setRecForm] = useState(null);
  const input = useRef(null);
  const scrollRef = useRef(null);
  const listsStripRef = useRef(null);
  const draggedAtRef = useRef(0);

  const lists = (todo && todo.lists) || [];
  const rules = (recurringState && recurringState.rules) || [];

  const listSummaries = useMemo(() => lists.map((l) => {
    let n = 0;
    let hasOverdue = false;
    for (const it of l.items || []) {
      if (it.done || it.wontDo) continue;
      n++;
      if (!hasOverdue && it.due && dueStatus(it.due, now, { hour12 }).state === 'overdue') hasOverdue = true;
    }
    return { n, hasOverdue };
  }), [lists, now, hour12]);

  const selectList = (name, tabEl) => {
    if (listsStripRef.current && listsStripRef.current.dataset.dragged === '1') return;
    setPick(name);
    setFilter('all');
    setRowPickerKey(null);
    setExpandedKey(null);
    setCtxMenu(null);
    setRenamingKey(null);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    if (tabEl && tabEl.scrollIntoView) tabEl.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' });
  };

  useEffect(() => {
    if (!panelOpen) setCtxMenu(null);
  }, [panelOpen]);

  // Non-passive wheel listener + overflow edge fade state for the horizontal list strip.
  const [stripFade, setStripFade] = useState('none');
  const updateStripFade = () => {
    const el = listsStripRef.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    if (max <= 2) { setStripFade('none'); return; }
    const l = el.scrollLeft > 2;
    const r = el.scrollLeft < max - 2;
    setStripFade(l && r ? 'both' : l ? 'left' : r ? 'right' : 'none');
  };
  useEffect(() => {
    const el = listsStripRef.current;
    if (!el) return;
    updateStripFade();
    const onWheel = (e) => {
      if (el.scrollWidth <= el.clientWidth) return;
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (!delta) return;
      e.preventDefault();
      el.scrollLeft += delta;
    };
    const onScroll = () => updateStripFade();
    const ro = new ResizeObserver(updateStripFade);
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('scroll', onScroll, { passive: true });
    ro.observe(el);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('scroll', onScroll);
      ro.disconnect();
    };
  }, [lists.length, recOpen]);
  useEffect(() => { updateStripFade(); }, [todo]);

  const onListsDown = (e) => {
    const el = listsStripRef.current;
    if (e.button !== 0 || !el || el.scrollWidth <= el.clientWidth) return;
    const startX = e.clientX;
    const startLeft = el.scrollLeft;
    let moved = false;
    const onMove = (ev) => {
      const dx = ev.clientX - startX;
      if (!moved && Math.abs(dx) > 4) moved = true;
      if (moved) el.scrollLeft = startLeft - dx;
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (moved && el) {
        el.dataset.dragged = '1';
        setTimeout(() => { if (el) delete el.dataset.dragged; }, 60);
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };
  const onListsKey = (e) => {
    if (!lists.length) return;
    let nextIdx = -1;
    const cur = pick === null ? Math.max(0, Math.min(lists.length - 1, (todo && todo.current) || 0))
      : Math.max(0, lists.findIndex((l) => l.name === pick));
    if (e.key === 'ArrowRight') nextIdx = Math.min(lists.length - 1, cur + 1);
    else if (e.key === 'ArrowLeft') nextIdx = Math.max(0, cur - 1);
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = lists.length - 1;
    if (nextIdx < 0 || nextIdx === cur) return;
    e.preventDefault();
    const target = lists[nextIdx];
    const btns = listsStripRef.current && listsStripRef.current.querySelectorAll('[role="tab"]');
    const btn = btns && btns[nextIdx];
    selectList(target.name, btn);
    if (btn && btn.focus) btn.focus();
  };

  const todayStr = toLocalDay(now);
  const detected = useMemo(
    () => (manualDue !== undefined || dismissedAuto ? null : extractNaturalDate(text, now, { hour12 })),
    [text, now, hour12, manualDue, dismissedAuto],
  );
  const activeAddDue = manualDue !== undefined ? manualDue : (detected ? detected.due : todayStr);
  const activeAddStatus = useMemo(
    () => (activeAddDue ? dueStatus(activeAddDue, now, { hour12 }) : null),
    [activeAddDue, now, hour12],
  );
  // Keep the add bar quiet when using the silent default (Today); only show the preview chip
  // when a date was parsed from text, explicitly changed away from Today, or explicitly cleared.
  const showAddDueChip = Boolean(
    (detected && manualDue === undefined)
    || (manualDue !== undefined && manualDue !== todayStr),
  );

  // Reset dismissed state when input clears
  useEffect(() => { if (!text.trim()) setDismissedAuto(false); }, [text]);

  const toggleSort = () => {
    setSortByDue((prev) => {
      const next = !prev;
      try { localStorage.setItem('loom:todo-sort-due', next ? '1' : '0'); } catch { /* */ }
      return next;
    });
  };

  if (recOpen) {
    return (
      <RecurringView
        rules={rules}
        lists={lists.length ? lists.map((l, i) => ({ i, name: l.name || 'List' })) : [{ i: 0, name: 'Main' }]}
        form={recForm}
        setForm={setRecForm}
        onBack={() => { setRecOpen(false); setRecForm(null); }}
      />
    );
  }

  if (!todo.found || !todo.lists.length) {
    return (
      <div className="empty">
        <div className="empty-icon gl"><Icon name="todo" size={24} /></div>
        <h3>No QuickTodo lists yet</h3>
        <p>This section mirrors QuickTodo. If it's installed, press <Keys accel={keys} /> once and your lists show up here, synced both ways. Otherwise you can hide it in Settings.</p>
      </div>
    );
  }

  const picked = pick === null ? -1 : todo.lists.findIndex((l) => l.name === pick);
  const idx = picked >= 0 ? picked : Math.max(0, Math.min(todo.lists.length - 1, todo.current));
  const list = todo.lists[idx];
  const keyed = withKeys(list.items).map((entry) => ({
    ...entry,
    dueInfo: dueStatus(entry.it.due, now, { done: entry.it.done, wontDo: entry.it.wontDo, hour12 }),
  }));
  const allOpen = keyed.filter((x) => !x.it.done && !x.it.wontDo);
  const doneItems = keyed.filter((x) => x.it.done);
  const wontDoItems = keyed.filter((x) => !x.it.done && x.it.wontDo);
  const activeCtxEntry = ctxMenu ? keyed.find((x) => x.key === ctxMenu.key) || null : null;

  let overdueCount = 0;
  let todayCount = 0;
  let upcomingCount = 0;
  for (const x of allOpen) {
    if (x.dueInfo.state === 'overdue') overdueCount++;
    else if (x.dueInfo.state === 'today') todayCount++;
    else if (x.dueInfo.state === 'soon' || x.dueInfo.state === 'upcoming') upcomingCount++;
  }
  const hasAnyDated = overdueCount + todayCount + upcomingCount > 0;
  const effectiveFilter = (filter === 'overdue' && overdueCount === 0)
    || (filter === 'today' && todayCount === 0)
    || (filter === 'upcoming' && upcomingCount === 0)
    ? 'all' : filter;

  let openItems = allOpen;
  if (effectiveFilter === 'overdue') openItems = allOpen.filter((x) => x.dueInfo.state === 'overdue');
  else if (effectiveFilter === 'today') openItems = allOpen.filter((x) => x.dueInfo.state === 'today');
  else if (effectiveFilter === 'upcoming') openItems = allOpen.filter((x) => x.dueInfo.state === 'soon' || x.dueInfo.state === 'upcoming');

  if (sortByDue) {
    openItems = openItems.slice().sort((a, b) => (a.dueInfo.sortKey - b.dueInfo.sortKey) || (a.itemIndex - b.itemIndex));
  }

  const playCheckSound = () => {
    if (soundCfg.enabled === false) return;
    const sound = soundCfg.taskDone ?? 'check';
    if (!sound || sound === 'none') return;
    const vol = Number.isFinite(Number(soundCfg.volume)) ? Number(soundCfg.volume) : 0.8;
    playSoundFile(sound, vol);
  };
  const playSubtaskSound = () => {
    if (soundCfg.enabled === false) return;
    const sound = soundCfg.taskDone ?? 'check';
    if (!sound || sound === 'none') return;
    const vol = Number.isFinite(Number(soundCfg.volume)) ? Number(soundCfg.volume) : 0.8;
    playSoundFile('tick', vol * 0.7);
  };

  const setStatus = async (entry, status) => {
    if (status === 'done' && !entry.it.done) playCheckSound();
    setRowPickerKey((k) => (k === entry.key ? null : k));
    setExpandedKey((k) => (k === entry.key ? null : k));
    setCtxMenu(null);
    const ok = await loom.invoke('todo:edit', {
      kind: 'set-status', list: idx, listName: list.name, itemIndex: entry.itemIndex,
      text: entry.it.text, done: !!entry.it.done, wontDo: !!entry.it.wontDo, status,
    });
    if (ok && status === 'wontdo') toast("Marked as Won't Do", 'wontdo');
    return ok;
  };
  const toggleTask = (entry) => {
    const next = (entry.it.done || entry.it.wontDo) ? 'open' : 'done';
    setStatus(entry, next);
  };
  const deleteTask = (entry) => {
    setRowPickerKey((k) => (k === entry.key ? null : k));
    setExpandedKey((k) => (k === entry.key ? null : k));
    setCtxMenu(null);
    loom.send('todo:op', {
      kind: 'delete', list: idx, listName: list.name,
      text: entry.it.text, done: !!entry.it.done, wontDo: !!entry.it.wontDo,
    });
  };
  const duplicateTask = (entry) => {
    const it = entry.it;
    const subtasks = Array.isArray(it.subtasks) && it.subtasks.length
      ? it.subtasks.map((s, si) => ({ id: 'st' + Date.now().toString(36) + si + Math.random().toString(36).slice(2, 5), text: s.text, done: false }))
      : undefined;
    loom.send('todo:op', {
      kind: 'add', list: idx, listName: list.name, text: it.text,
      ...(it.due ? { due: it.due } : {}),
      ...(it.note ? { note: it.note } : {}),
      ...(subtasks ? { subtasks } : {}),
    });
    toast('Task duplicated');
  };
  const moveTask = async (entry, targetListName) => {
    setRowPickerKey((k) => (k === entry.key ? null : k));
    setExpandedKey((k) => (k === entry.key ? null : k));
    setCtxMenu(null);
    const ok = await loom.invoke('todo:edit', {
      kind: 'move', listName: list.name, targetList: targetListName, itemIndex: entry.itemIndex,
      text: entry.it.text, done: !!entry.it.done, wontDo: !!entry.it.wontDo, newText: entry.it.text,
    });
    toast(ok ? `Moved to ${targetListName}` : `Already in ${targetListName}`, ok ? 'check' : 'close');
  };
  const focusTask = async (entry) => {
    setCtxMenu(null);
    await loom.invoke('focus:select', { listName: list.name, list: idx, text: entry.it.text });
    setTab('timer');
  };
  const openMenu = (entry, x, y) => {
    setAddPickerOpen(false);
    setRowPickerKey(null);
    setCtxMenu({ key: entry.key, x, y });
  };
  const setDue = (entry, due) => loom.invoke('todo:edit', {
    kind: 'set-due', list: idx, listName: list.name, itemIndex: entry.itemIndex,
    text: entry.it.text, done: !!entry.it.done, wontDo: !!entry.it.wontDo, due: due || null,
  });
  const setDetails = (entry, patch) => loom.invoke('todo:edit', {
    kind: 'set-details', list: idx, listName: list.name, itemIndex: entry.itemIndex,
    text: entry.it.text, done: !!entry.it.done, wontDo: !!entry.it.wontDo, ...patch,
  });
  const editTask = async (entry, newText) => {
    const ok = await loom.invoke('todo:edit', {
      kind: 'edit', list: idx, listName: list.name, itemIndex: entry.itemIndex,
      text: entry.it.text, done: !!entry.it.done, wontDo: !!entry.it.wontDo, newText,
    });
    if (ok && expandedKey === entry.key) {
      const pfx = entry.it.done ? 'd:' : entry.it.wontDo ? 'w:' : 'o:';
      setExpandedKey(pfx + newText + '#0');
    }
    return ok;
  };

  const commitReorder = async (startIdx, overIdx) => {
    if (startIdx === overIdx || !openItems[startIdx] || !openItems[overIdx]) return;
    const fromEntry = openItems[startIdx];
    const toEntry = openItems[overIdx];
    if (sortByDue) {
      // Switching from deadline-sorted view into custom manual order: preserve the exact visual
      // order the user arranged, then turn off deadline sort so items stay put.
      const sortedAll = allOpen.slice().sort((a, b) => (a.dueInfo.sortKey - b.dueInfo.sortKey) || (a.itemIndex - b.itemIndex));
      const order = sortedAll.map((x) => x.itemIndex);
      const fromPos = order.indexOf(fromEntry.itemIndex);
      const toPos = order.indexOf(toEntry.itemIndex);
      if (fromPos >= 0 && toPos >= 0 && fromPos !== toPos) {
        const [moved] = order.splice(fromPos, 1);
        order.splice(toPos, 0, moved);
        setSortByDue(false);
        try { localStorage.setItem('loom:todo-sort-due', '0'); } catch { /* */ }
        await loom.invoke('todo:edit', { kind: 'set-order', list: idx, listName: list.name, order });
      }
      return;
    }
    await loom.invoke('todo:edit', {
      kind: 'reorder', list: idx, listName: list.name,
      fromIndex: fromEntry.itemIndex, toIndex: toEntry.itemIndex,
      text: fromEntry.it.text, done: false,
    });
  };

  const beginDrag = (e, startIdx, immediate) => {
    if (e.button !== 0 || openItems.length < 2) return;
    const stackEl = e.currentTarget && e.currentTarget.closest ? e.currentTarget.closest('.stack') : null;
    if (!stackEl) return;
    if (immediate) e.preventDefault();
    const startY = e.clientY;
    let active = false;
    let rects = [];
    let stride = 0;
    let minDy = 0;
    let maxDy = 0;
    let startScrollTop = 0;
    let maxScrollTop = 0;
    let lastClientY = startY;
    let overIdx = startIdx;
    let scrollRaf = 0;

    const measureAndActivate = () => {
      const scrollEl = scrollRef.current;
      if (!stackEl.isConnected || !scrollEl) return false;
      const nodeMap = new Map();
      for (const el of stackEl.querySelectorAll('[data-todo-key]')) {
        nodeMap.set(el.getAttribute('data-todo-key'), el);
      }
      const nodes = openItems.map((entry) => nodeMap.get(entry.key));
      if (nodes.some((n) => !n)) return false;
      startScrollTop = scrollEl.scrollTop;
      maxScrollTop = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
      rects = nodes.map((el) => {
        const r = el.getBoundingClientRect();
        const top = r.top + startScrollTop;
        return { top, height: r.height, mid: top + r.height / 2 };
      });
      const gap = rects.length > 1 ? Math.max(0, rects[1].top - (rects[0].top + rects[0].height)) : 0;
      stride = rects[startIdx].height + gap;
      const firstTop = rects[0].top;
      const lastBottom = rects[rects.length - 1].top + rects[rects.length - 1].height;
      minDy = (firstTop - rects[startIdx].top) - 6;
      maxDy = (lastBottom - (rects[startIdx].top + rects[startIdx].height)) + 6;
      active = true;
      setRowPickerKey(null);
      setExpandedKey(null);
      setAddPickerOpen(false);
      setCtxMenu(null);
      document.body.style.userSelect = 'none';
      return true;
    };

    const update = (clientY) => {
      const scrollEl = scrollRef.current;
      if (!scrollEl || !rects.length) return;
      const rawDy = (clientY - startY) + (scrollEl.scrollTop - startScrollTop);
      const dy = Math.max(minDy, Math.min(maxDy, rawDy));
      const draggedMid = rects[startIdx].mid + dy;
      let nextOver = startIdx;
      if (dy < 0) {
        for (let i = startIdx - 1; i >= 0; i--) {
          if (draggedMid < rects[i].mid) nextOver = i;
          else break;
        }
      } else if (dy > 0) {
        for (let i = startIdx + 1; i < rects.length; i++) {
          if (draggedMid > rects[i].mid) nextOver = i;
          else break;
        }
      }
      overIdx = nextOver;
      setDrag({ key: openItems[startIdx].key, startIdx, overIdx: nextOver, dy, stride });
    };

    const autoScroll = () => {
      if (!active) { scrollRaf = 0; return; }
      const scrollEl = scrollRef.current;
      if (scrollEl && maxScrollTop > 0) {
        const sr = scrollEl.getBoundingClientRect();
        const edge = 28;
        let step = 0;
        if (lastClientY < sr.top + edge) step = -Math.ceil(((sr.top + edge - lastClientY) / edge) * 7);
        else if (lastClientY > sr.bottom - edge) step = Math.ceil(((lastClientY - (sr.bottom - edge)) / edge) * 7);
        if (step) {
          const prev = scrollEl.scrollTop;
          const next = Math.max(0, Math.min(maxScrollTop, prev + step));
          if (next !== prev) {
            scrollEl.scrollTop = next;
            update(lastClientY);
          }
        }
      }
      scrollRaf = requestAnimationFrame(autoScroll);
    };

    const cleanup = async (commit) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKey);
      if (scrollRaf) cancelAnimationFrame(scrollRaf);
      document.body.style.userSelect = '';
      if (active) {
        draggedAtRef.current = Date.now();
        if (commit && overIdx !== startIdx) {
          try { await commitReorder(startIdx, overIdx); } catch { /* */ }
        }
        setDrag(null);
      }
    };

    const onMove = (ev) => {
      lastClientY = ev.clientY;
      if (!active) {
        if (!immediate && Math.abs(ev.clientY - startY) < 4) return;
        if (!measureAndActivate()) { cleanup(false); return; }
        scrollRaf = requestAnimationFrame(autoScroll);
      }
      update(ev.clientY);
    };
    const onUp = () => cleanup(true);
    const onCancel = () => cleanup(false);
    const onKey = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); cleanup(false); } };

    if (immediate && measureAndActivate()) {
      update(startY);
      scrollRaf = requestAnimationFrame(autoScroll);
    }
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKey);
  };
  const add = () => {
    const raw = text.trim();
    if (!raw) return;
    const useAuto = manualDue === undefined && !dismissedAuto && detected;
    const finalText = useAuto ? detected.cleanedText : raw;
    const finalDue = manualDue !== undefined ? manualDue : (useAuto ? detected.due : todayStr);
    if (!finalText) return;
    loom.send('todo:op', { kind: 'add', list: idx, listName: list.name, text: finalText, ...(finalDue ? { due: finalDue } : {}) });
    setText('');
    setManualDue(undefined);
    setDismissedAuto(false);
    setAddPickerOpen(false);
  };
  const createList = () => {
    const name = listName.trim();
    if (!name) { setListError('Enter a list name'); return; }
    if (name.length > 60 || /[\r\n]/.test(name)) { setListError('Use one line, up to 60 characters'); return; }
    if (todo.lists.some((l) => l.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      setListError('That list already exists'); return;
    }
    loom.send('todo:op', { kind: 'create-list', listName: name });
    setPick(name);
    setListName('');
    setListError('');
    setNewList(false);
  };
  const renameList = async () => {
    const name = listName.trim();
    if (!name || name.length > 60 || /[\r\n]/.test(name)) { setListError('Use one line, up to 60 characters'); return; }
    if (todo.lists.some((l) => l.name !== list.name && l.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      setListError('That list already exists'); return;
    }
    if (name !== list.name) {
      const ok = await loom.invoke('todo:edit', { kind: 'rename-list', listName: list.name, newName: name });
      if (!ok) { setListError('List changed elsewhere — try again'); return; }
      setPick(name);
    }
    setRenamingList(false);
    setListError('');
  };

  return (
    <>
      <div className="todo-head">
        <div
          className="todo-lists" role="tablist" ref={listsStripRef}
          data-fade={stripFade}
          onPointerDown={onListsDown}
          onKeyDown={onListsKey}
        >
          {todo.lists.map((l, i) => {
            const { n, hasOverdue } = listSummaries[i] || { n: 0, hasOverdue: false };
            return (
              <button
                key={l.name + i} role="tab" aria-selected={i === idx}
                className={'todo-list' + (i === idx ? ' on' : '')}
                onClick={(e) => selectList(l.name, e.currentTarget)}
                onDoubleClick={() => { setNewList(false); setRenamingList(true); setListName(l.name); setListError(''); }}
              >
                <span className="nm">{l.name}</span>
                {hasOverdue && <span className="todo-list-overdue" title="Has overdue tasks" />}
                {n > 0 && <span className="n">{n}</span>}
              </button>
            );
          })}
        </div>
        <Tip content="New Todo list">
          <Glass className="icon-btn sm" press={0.88} onClick={() => { setRenamingList(false); setNewList((v) => !v); setListName(''); setListError(''); }} aria-label="New Todo list">
            <Icon name="plus" size={14} />
          </Glass>
        </Tip>
        <Tip content="Rename selected list">
          <Glass className="icon-btn sm" press={0.88} onClick={() => { setNewList(false); setRenamingList(true); setListName(list.name); setListError(''); }} aria-label="Rename Todo list">
            <Icon name="settings" size={14} />
          </Glass>
        </Tip>
        <Tip content={<span className="tip-row">Recurring tasks{rules.length ? ` · ${rules.length}` : ''}</span>}>
          <Glass className={'icon-btn sm' + (rules.length ? ' on' : '')} press={0.88} onClick={() => { setRecForm(null); setRecOpen(true); }} aria-label="Recurring tasks">
            <Icon name="repeat" size={14} />
          </Glass>
        </Tip>
        <Tip content="Export today's log (.md)">
          <Glass
            className="icon-btn sm" press={0.88}
            onClick={async () => {
              const res = await loom.invoke('todo:exportDay');
              if (res && !res.ok && res.error) toast(res.error, 'close');
            }}
            aria-label="Export today's log as Markdown"
          >
            <Icon name="download" size={14} />
          </Glass>
        </Tip>
        <Tip content="Open Google Calendar in your browser">
          <Glass className="icon-btn sm" press={0.88} onClick={() => loom.send('open:url', 'https://calendar.google.com/')} aria-label="Open Google Calendar">
            <Icon name="globe" size={14} />
          </Glass>
        </Tip>
      </div>

      {(newList || renamingList) && (
        <div className="todo-new-list">
          <input className="field" autoFocus maxLength={60} value={listName} placeholder="List name" aria-label="List name"
            onChange={(e) => { setListName(e.target.value); setListError(''); }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); if (renamingList) renameList(); else createList(); }
              if (e.key === 'Escape') { e.stopPropagation(); setNewList(false); setRenamingList(false); setListError(''); }
            }} />
          <button className="pill-btn primary" onClick={renamingList ? renameList : createList} aria-label={renamingList ? 'Save list name' : 'Create list'}>{renamingList ? 'Save' : 'Create'}</button>
          <button className="icon-btn sm" onClick={() => { setNewList(false); setRenamingList(false); setListError(''); }} aria-label="Cancel"><Icon name="close" size={12} /></button>
          {listError && <span className="todo-list-error" role="alert">{listError}</span>}
        </div>
      )}

      <Glass as="div" className="search todo-add" press={1}>
        <Icon name="plus" size={14} />
        <input
          ref={input} value={text} placeholder={`Add to ${list.name}`} spellCheck={false}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); add(); }
            else if (e.key === 'Escape' && (text || addPickerOpen)) { e.stopPropagation(); setText(''); setAddPickerOpen(false); setManualDue(undefined); }
          }}
        />
        <button
          className={'todo-add-cal' + (showAddDueChip || addPickerOpen ? ' on' : '') + (activeAddStatus && activeAddStatus.state === 'overdue' ? ' overdue' : '')}
          onClick={() => { setRowPickerKey(null); setAddPickerOpen((v) => !v); }}
          title={activeAddStatus ? `Due: ${activeAddStatus.full}${manualDue === undefined && !detected ? ' (default)' : ''}` : 'No deadline (click to set)'}
          aria-label="Set deadline"
        >
          <Icon name="calendar" size={13} />
        </button>
        <AnimatePresence>
          {text.trim() && (
            <motion.button className="x add" onClick={add} initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.4, opacity: 0 }} transition={SNAPPY} aria-label="Add">
              <Icon name="check" size={11} />
            </motion.button>
          )}
        </AnimatePresence>
      </Glass>

      <AnimatePresence initial={false}>
        {showAddDueChip && (
          <motion.div className="todo-add-due-row" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={HEIGHT}>
            <div className="todo-add-due-inner">
              {activeAddStatus ? (
                <button className={'due-preview ' + activeAddStatus.state} onClick={() => setAddPickerOpen((v) => !v)} title={activeAddStatus.full}>
                  <Icon name={activeAddStatus.state === 'overdue' ? 'alert' : 'calendar'} size={11} />
                  <span>{activeAddStatus.label}</span>
                  {detected && manualDue === undefined && <span className="due-chip-hint">from "{detected.matched}"</span>}
                </button>
              ) : (
                <button className="due-preview none" onClick={() => setAddPickerOpen((v) => !v)} title="No deadline — click to pick a date">
                  <Icon name="calendar" size={11} />
                  <span>No date</span>
                </button>
              )}
              <button
                className="todo-add-due-x"
                title={manualDue !== undefined ? 'Reset to Today' : 'Keep text literal (ignore date)'}
                aria-label="Reset deadline"
                onClick={() => { if (manualDue !== undefined) setManualDue(undefined); else setDismissedAuto(true); }}
              >
                <Icon name="close" size={10} />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence initial={false}>
        {addPickerOpen && (
          <DuePicker
            value={activeAddDue}
            now={now}
            onChange={(nextDue) => { setManualDue(nextDue); setDismissedAuto(false); }}
            onClose={() => setAddPickerOpen(false)}
          />
        )}
      </AnimatePresence>

      {hasAnyDated && (
        <div className="todo-ctx">
          <div className="todo-filters">
            <button className={'todo-flt' + (effectiveFilter === 'all' ? ' on' : '')} onClick={() => setFilter('all')}>All</button>
            {overdueCount > 0 && (
              <button className={'todo-flt overdue' + (effectiveFilter === 'overdue' ? ' on' : '')} onClick={() => setFilter(effectiveFilter === 'overdue' ? 'all' : 'overdue')}>
                Overdue <span className="c">{overdueCount}</span>
              </button>
            )}
            {todayCount > 0 && (
              <button className={'todo-flt today' + (effectiveFilter === 'today' ? ' on' : '')} onClick={() => setFilter(effectiveFilter === 'today' ? 'all' : 'today')}>
                Today <span className="c">{todayCount}</span>
              </button>
            )}
            {upcomingCount > 0 && (
              <button className={'todo-flt' + (effectiveFilter === 'upcoming' ? ' on' : '')} onClick={() => setFilter(effectiveFilter === 'upcoming' ? 'all' : 'upcoming')}>
                Upcoming <span className="c">{upcomingCount}</span>
              </button>
            )}
          </div>
          <Tip content={sortByDue ? 'Sorted by deadline (click for list order)' : 'Sort by deadline'}>
            <button className={'todo-sort' + (sortByDue ? ' on' : '')} onClick={toggleSort} aria-label="Sort by deadline">
              <Icon name="sort" size={12} />
            </button>
          </Tip>
        </div>
      )}

      <div className="scroll" ref={scrollRef} onScroll={() => { if (ctxMenu) setCtxMenu(null); }}>
        <div key={idx} className="todo-list-body">
          {openItems.length === 0 && (
            <div className="todo-clear">
              {allOpen.length === 0 ? `All clear in ${list.name}` : `No ${effectiveFilter} tasks in ${list.name}`}
            </div>
          )}
          <div className={'stack' + (drag ? ' dragging' : '')}>
            <AnimatePresence initial={false}>
              {openItems.map((entry, visualIdx) => {
                const isDragged = drag && drag.key === entry.key;
                let shiftY = 0;
                if (drag && !isDragged) {
                  if (drag.startIdx < drag.overIdx && visualIdx > drag.startIdx && visualIdx <= drag.overIdx) shiftY = -drag.stride;
                  else if (drag.startIdx > drag.overIdx && visualIdx >= drag.overIdx && visualIdx < drag.startIdx) shiftY = drag.stride;
                }
                return (
                  <Row
                    key={entry.key}
                    rowKey={entry.key}
                    it={entry.it}
                    dueInfo={entry.dueInfo}
                    now={now}
                    canDrag={openItems.length > 1}
                    isDragged={!!isDragged}
                    dragY={isDragged ? drag.dy : shiftY}
                    anyDragging={!!drag}
                    onDragStart={(ev, immediate) => beginDrag(ev, visualIdx, immediate)}
                    suppressClick={() => Date.now() - draggedAtRef.current < 160}
                    expanded={expandedKey === entry.key}
                    onToggleExpand={() => { setAddPickerOpen(false); setExpandedKey((k) => (k === entry.key ? null : entry.key)); }}
                    pickerOpen={rowPickerKey === entry.key}
                    onTogglePicker={() => { setAddPickerOpen(false); setRowPickerKey((k) => (k === entry.key ? null : entry.key)); }}
                    onClosePicker={() => setRowPickerKey((k) => (k === entry.key ? null : k))}
                    menuOpen={!!ctxMenu && ctxMenu.key === entry.key}
                    onOpenMenu={(x, y) => openMenu(entry, x, y)}
                    forceEdit={renamingKey === entry.key}
                    onEditDone={() => setRenamingKey((k) => (k === entry.key ? null : k))}
                    onSetDue={(d) => setDue(entry, d)}
                    onSetDetails={(patch) => setDetails(entry, patch)}
                    onSubtaskCheck={playSubtaskSound}
                    onToggle={() => toggleTask(entry)}
                    onDelete={() => deleteTask(entry)}
                    onEdit={(newText) => editTask(entry, newText)}
                  />
                );
              })}
            </AnimatePresence>
          </div>
          {doneItems.length > 0 && (
            <button className="todo-done-toggle" onClick={() => setShowDone((v) => !v)}>
              <span>{doneItems.length} done</span>
              <motion.span className="chev" animate={{ rotate: showDone ? 180 : 0 }} transition={SNAPPY}><Icon name="chevDown" size={11} /></motion.span>
            </button>
          )}
          <AnimatePresence initial={false}>
            {showDone && doneItems.length > 0 && (
              <motion.div className="stack" style={{ overflow: 'hidden' }} initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={HEIGHT}>
                <AnimatePresence initial={false}>
                  {doneItems.map((entry) => (
                    <Row
                      key={entry.key}
                      rowKey={entry.key}
                      it={entry.it}
                      dueInfo={entry.dueInfo}
                      now={now}
                      expanded={expandedKey === entry.key}
                      onToggleExpand={() => { setAddPickerOpen(false); setExpandedKey((k) => (k === entry.key ? null : entry.key)); }}
                      pickerOpen={rowPickerKey === entry.key}
                      onTogglePicker={() => { setAddPickerOpen(false); setRowPickerKey((k) => (k === entry.key ? null : entry.key)); }}
                      onClosePicker={() => setRowPickerKey((k) => (k === entry.key ? null : k))}
                      menuOpen={!!ctxMenu && ctxMenu.key === entry.key}
                      onOpenMenu={(x, y) => openMenu(entry, x, y)}
                      forceEdit={renamingKey === entry.key}
                      onEditDone={() => setRenamingKey((k) => (k === entry.key ? null : k))}
                      onSetDue={(d) => setDue(entry, d)}
                      onSetDetails={(patch) => setDetails(entry, patch)}
                      onSubtaskCheck={playSubtaskSound}
                      onToggle={() => toggleTask(entry)}
                      onDelete={() => deleteTask(entry)}
                      onEdit={(newText) => editTask(entry, newText)}
                    />
                  ))}
                </AnimatePresence>
              </motion.div>
            )}
          </AnimatePresence>
          {wontDoItems.length > 0 && (
            <button className="todo-done-toggle todo-wontdo-toggle" onClick={() => setShowWontDo((v) => !v)}>
              <Icon name="wontdo" size={11} />
              <span>{wontDoItems.length} won't do</span>
              <motion.span className="chev" animate={{ rotate: showWontDo ? 180 : 0 }} transition={SNAPPY}><Icon name="chevDown" size={11} /></motion.span>
            </button>
          )}
          <AnimatePresence initial={false}>
            {showWontDo && wontDoItems.length > 0 && (
              <motion.div className="stack" style={{ overflow: 'hidden' }} initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={HEIGHT}>
                <AnimatePresence initial={false}>
                  {wontDoItems.map((entry) => (
                    <Row
                      key={entry.key}
                      rowKey={entry.key}
                      it={entry.it}
                      dueInfo={entry.dueInfo}
                      now={now}
                      expanded={expandedKey === entry.key}
                      onToggleExpand={() => { setAddPickerOpen(false); setExpandedKey((k) => (k === entry.key ? null : entry.key)); }}
                      pickerOpen={rowPickerKey === entry.key}
                      onTogglePicker={() => { setAddPickerOpen(false); setRowPickerKey((k) => (k === entry.key ? null : entry.key)); }}
                      onClosePicker={() => setRowPickerKey((k) => (k === entry.key ? null : k))}
                      menuOpen={!!ctxMenu && ctxMenu.key === entry.key}
                      onOpenMenu={(x, y) => openMenu(entry, x, y)}
                      forceEdit={renamingKey === entry.key}
                      onEditDone={() => setRenamingKey((k) => (k === entry.key ? null : k))}
                      onSetDue={(d) => setDue(entry, d)}
                      onSetDetails={(patch) => setDetails(entry, patch)}
                      onSubtaskCheck={playSubtaskSound}
                      onToggle={() => toggleTask(entry)}
                      onDelete={() => deleteTask(entry)}
                      onEdit={(newText) => editTask(entry, newText)}
                    />
                  ))}
                </AnimatePresence>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      <TaskContextMenu
        open={!!activeCtxEntry}
        anchor={ctxMenu}
        entry={activeCtxEntry}
        expanded={!!activeCtxEntry && expandedKey === activeCtxEntry.key}
        otherLists={todo.lists.filter((l) => l.name !== list.name)}
        onClose={() => setCtxMenu(null)}
        onSetStatus={(st) => activeCtxEntry && setStatus(activeCtxEntry, st)}
        onFocus={() => activeCtxEntry && focusTask(activeCtxEntry)}
        onRename={() => { if (!activeCtxEntry) return; const k = activeCtxEntry.key; setCtxMenu(null); setRenamingKey(k); }}
        onToggleDetails={() => { if (!activeCtxEntry) return; const k = activeCtxEntry.key; setCtxMenu(null); setAddPickerOpen(false); setExpandedKey((prev) => (prev === k ? null : k)); }}
        onSetDeadline={() => { if (!activeCtxEntry) return; const k = activeCtxEntry.key; setCtxMenu(null); setAddPickerOpen(false); setRowPickerKey(k); }}
        onMove={(targetName) => activeCtxEntry && moveTask(activeCtxEntry, targetName)}
        onDuplicate={() => { if (!activeCtxEntry) return; const e = activeCtxEntry; setCtxMenu(null); duplicateTask(e); }}
        onCopy={() => { if (!activeCtxEntry) return; const t = activeCtxEntry.it.text; setCtxMenu(null); loom.send('text:copy', t); }}
        onDelete={() => activeCtxEntry && deleteTask(activeCtxEntry)}
      />
    </>
  );
}

// ───────────────────────── Recurring tasks ─────────────────────────
function RecurringView({ rules, lists, form, setForm, onBack }) {
  if (form) {
    const toggleDay = (d) => setForm((f) => ({ ...f, days: f.days.includes(d) ? f.days.filter((x) => x !== d) : [...f.days, d].sort() }));
    const save = async () => {
      const text = form.text.trim();
      if (!text) return;
      const chosen = lists.find((l) => l.i === Number(form.list)) || lists[0];
      await loom.invoke('recurring:upsert', {
        id: form.id || undefined,
        text,
        list: chosen.i,
        listName: chosen.name,
        recurring: {
          freq: form.freq,
          days: form.days,
          interval: Number(form.interval) || 2,
          startDate: form.startDate || localDay(),
        },
      });
      setForm(null);
    };
    return (
      <>
        <div className="notes-head">
          <Glass className="icon-btn sm" onClick={() => setForm(null)} aria-label="Back to recurring tasks"><Icon name="back" size={14} /></Glass>
          <span className="focus-title">{form.id ? 'Edit recurring task' : 'New recurring task'}</span>
          <span style={{ flex: 1 }} />
          <motion.button className="pill-btn primary notes-new" whileTap={{ scale: 0.94 }} transition={SNAPPY} onClick={save} disabled={!form.text.trim()} style={{ opacity: form.text.trim() ? 1 : 0.45 }}>
            <Icon name="check" size={13} />Save
          </motion.button>
        </div>
        <div className="scroll focus-form">
          <div className="sgroup-label">Task name</div>
          <div className="sgroup"><div className="row col">
            <input className="field" value={form.text} placeholder="e.g. Daily review" spellCheck={false} autoFocus onChange={(e) => setForm((f) => ({ ...f, text: e.target.value }))} onKeyDown={(e) => e.key === 'Enter' && save()} />
          </div></div>
          <div className="sgroup-label">Add to list</div>
          <div className="sgroup"><div className="row col">
            <Select
              value={form.list}
              ariaLabel="Todo list"
              options={lists.map((l) => ({ value: l.i, label: l.name }))}
              onChange={(v) => { const l = lists.find((x) => x.i === Number(v)) || lists[0]; setForm((f) => ({ ...f, list: l.i, listName: l.name })); }}
            />
          </div></div>
          <div className="sgroup-label">Repeat</div>
          <div className="sgroup">
            <div className="row col">
              <Segmented small value={form.freq} onChange={(freq) => setForm((f) => ({ ...f, freq }))}
                options={[{ id: 'daily', label: 'Daily' }, { id: 'weekdays', label: 'Weekdays' }, { id: 'weekly', label: 'Weekly' }, { id: 'interval', label: 'Every N' }]} />
            </div>
            {form.freq === 'weekly' && (
              <div className="row col">
                <div className="focus-days">
                  {DAY_NAMES.map((d, i) => (
                    <button key={i} className={'focus-day' + (form.days.includes(i) ? ' on' : '')} onClick={() => toggleDay(i)} aria-label={DAY_LONG[i]}>{d}</button>
                  ))}
                </div>
              </div>
            )}
            {form.freq === 'interval' && (
              <div className="row">
                <div className="row-main"><div className="row-label">Every</div><div className="row-sub">Days between occurrences</div></div>
                <input className="field focus-num" type="number" min="1" max="365" value={form.interval} onChange={(e) => setForm((f) => ({ ...f, interval: e.target.value }))} />
              </div>
            )}
            <div className="row">
              <div className="row-main"><div className="row-label">Starts</div></div>
              <input className="field focus-date" type="date" value={form.startDate} onChange={(e) => setForm((f) => ({ ...f, startDate: e.target.value }))} />
            </div>
          </div>
          <div className="sgroup-foot">Due occurrences appear in your Todo list once a day. Unfinished occurrences roll forward without duplicates, and focus time adds up under this task.</div>
        </div>
      </>
    );
  }

  const startNew = () => setForm({
    id: null, text: '', list: lists[0].i, listName: lists[0].name, freq: 'daily',
    days: [1, 2, 3, 4, 5], interval: 2, startDate: localDay(),
  });
  const startEdit = (t) => setForm({
    id: t.id, text: t.text, list: t.list || 0, listName: t.listName || lists[0].name,
    freq: t.recurring.freq || 'daily',
    days: t.recurring.days && t.recurring.days.length ? t.recurring.days.slice() : [1, 2, 3, 4, 5],
    interval: t.recurring.interval || 2,
    startDate: t.recurring.startDate || localDay(),
  });

  return (
    <>
      <div className="notes-head">
        <Glass className="icon-btn sm" onClick={onBack} aria-label="Back to Todo"><Icon name="back" size={14} /></Glass>
        <span className="focus-title">Recurring tasks</span>
        <span style={{ flex: 1 }} />
        <motion.button className="pill-btn primary notes-new" whileTap={{ scale: 0.94 }} transition={SNAPPY} onClick={startNew}>
          <Icon name="plus" size={13} />New
        </motion.button>
      </div>
      <div className="scroll focus-picker">
        {rules.length === 0 ? (
          <div className="empty" style={{ minHeight: 150 }}>
            <div className="empty-icon gl"><Icon name="repeat" size={22} /></div>
            <h3>No recurring tasks</h3>
            <p>Create a task that repeats daily, on weekdays, weekly or every N days. Due occurrences land in your Todo list automatically.</p>
          </div>
        ) : (
          <div className="focus-list">
            {rules.map((r) => (
              <div key={r.id} className="focus-row">
                <div className="focus-row-main" style={{ cursor: 'default' }}>
                  <span className="focus-ic"><Icon name="repeat" size={13} /></span>
                  <span className="focus-row-text">
                    <span className="focus-row-name">{r.text}</span>
                    <span className="focus-row-sub">{describeRec(r.recurring)} · {r.listName}</span>
                  </span>
                </div>
                <div className="focus-row-acts" style={{ opacity: 1, pointerEvents: 'auto', position: 'static', transform: 'none', background: 'none', boxShadow: 'none', padding: 0 }}>
                  <button className="act" title="Edit" onClick={() => startEdit(r)}><Icon name="settings" size={13} /></button>
                  <button className="act danger" title="Delete" onClick={() => loom.invoke('recurring:remove', r.id)}><Icon name="trash" size={13} /></button>
                </div>
              </div>
            ))}
          </div>
        )}
        <div className="sgroup-foot">Focus time is tracked separately from the schedule — pick a recurring task in the Timer tab to log time under it, and tomorrow's occurrence stays the same task.</div>
      </div>
    </>
  );
}

// stable keys even with duplicate texts (indices shift when something is added on top)
function withKeys(items) {
  const seen = new Map();
  return items.map((it, itemIndex) => {
    const base = (it.done ? 'd:' : it.wontDo ? 'w:' : 'o:') + it.text;
    const n = seen.get(base) || 0;
    seen.set(base, n + 1);
    return { it, itemIndex, key: base + '#' + n };
  });
}

// ───────────────────────── Task Context Menu ─────────────────────────
function TaskContextMenu({
  open, anchor, entry, expanded, otherLists = [], onClose,
  onSetStatus, onFocus, onRename, onToggleDetails, onSetDeadline, onMove, onDuplicate, onCopy, onDelete,
}) {
  const menuRef = useRef(null);
  const [pos, setPos] = useState(null);
  const [moveOpen, setMoveOpen] = useState(false);

  useEffect(() => {
    if (!open) { setMoveOpen(false); setPos(null); return undefined; }
    loom.send('panel:popup', true);
    return () => loom.send('panel:popup', false);
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !anchor) return;
    const el = menuRef.current;
    if (!el) return;
    const w = el.offsetWidth || 190;
    const h = el.offsetHeight || 240;
    const pad = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = anchor.x;
    let top = anchor.y;
    const flipX = left + w > vw - pad;
    const flipY = top + h > vh - pad;
    if (flipX) left = Math.max(pad, anchor.x - w);
    if (flipY) top = Math.max(pad, anchor.y - h);
    left = Math.max(pad, Math.min(vw - w - pad, left));
    top = Math.max(pad, Math.min(vh - h - pad, top));
    setPos({ left: Math.round(left), top: Math.round(top), flipY });
  }, [open, anchor, moveOpen]);

  useEffect(() => {
    if (!open) return undefined;
    const onDocDown = (e) => {
      if (menuRef.current && menuRef.current.contains(e.target)) return;
      onClose();
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (moveOpen) setMoveOpen(false);
        else onClose();
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const items = menuRef.current ? [...menuRef.current.querySelectorAll('button.ctx-item:not(:disabled)')] : [];
        if (!items.length) return;
        e.preventDefault();
        const cur = items.indexOf(document.activeElement);
        const next = e.key === 'ArrowDown'
          ? (cur < 0 ? 0 : (cur + 1) % items.length)
          : (cur <= 0 ? items.length - 1 : cur - 1);
        items[next].focus();
      }
    };
    const onResize = () => onClose();
    document.addEventListener('pointerdown', onDocDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onDocDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open, moveOpen, onClose]);

  const stage = typeof document === 'undefined' ? null : document.querySelector('.stage');
  const themeClass = stage ? [...stage.classList].filter((c) => /^(theme|tone)-/.test(c)).join(' ') : '';
  const accentVars = {};
  if (stage) {
    for (const k of ['--accent', '--accent-rgb', '--on-accent', '--knob-on']) {
      const v = stage.style.getPropertyValue(k);
      if (v) accentVars[k] = v;
    }
  }

  const it = entry && entry.it;
  const isDone = !!(it && it.done);
  const isWontDo = !!(it && !it.done && it.wontDo);
  const isOpen = !!(it && !isDone && !isWontDo);
  const hasDue = !!(entry && entry.dueInfo && entry.dueInfo.state !== 'none');

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && it && anchor && (
        <motion.div
          ref={menuRef}
          className={'ctx-menu ' + themeClass}
          role="menu"
          aria-label="Task actions"
          style={{
            ...accentVars,
            position: 'fixed',
            left: pos ? pos.left : -9999,
            top: pos ? pos.top : -9999,
            visibility: pos ? 'visible' : 'hidden',
            zIndex: 500,
          }}
          initial={{ opacity: 0, scale: 0.95, y: pos && pos.flipY ? 4 : -4 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.09 } }}
          transition={{ type: 'spring', stiffness: 580, damping: 36 }}
          onContextMenu={(e) => e.preventDefault()}
        >
          {!isDone && (
            <button type="button" role="menuitem" className="ctx-item done" onClick={() => onSetStatus('done')}>
              <span className="ctx-ico"><Icon name="done" size={13} /></span>
              <span className="ctx-label">Done</span>
            </button>
          )}
          {!isWontDo && (
            <button type="button" role="menuitem" className="ctx-item wontdo" onClick={() => onSetStatus('wontdo')}>
              <span className="ctx-ico"><Icon name="wontdo" size={13} /></span>
              <span className="ctx-label">Won't Do</span>
            </button>
          )}
          {(isDone || isWontDo) && (
            <button type="button" role="menuitem" className="ctx-item" onClick={() => onSetStatus('open')}>
              <span className="ctx-ico"><Icon name="reopen" size={13} /></span>
              <span className="ctx-label">Reopen</span>
            </button>
          )}

          <div className="ctx-sep" role="separator" />

          {isOpen && (
            <button type="button" role="menuitem" className="ctx-item" onClick={onFocus}>
              <span className="ctx-ico"><Icon name="timer" size={13} /></span>
              <span className="ctx-label">Focus in Timer</span>
            </button>
          )}
          <button type="button" role="menuitem" className="ctx-item" onClick={onRename}>
            <span className="ctx-ico"><Icon name="edit" size={13} /></span>
            <span className="ctx-label">Rename</span>
          </button>
          <button type="button" role="menuitem" className="ctx-item" onClick={onToggleDetails}>
            <span className="ctx-ico"><Icon name="text" size={13} /></span>
            <span className="ctx-label">{expanded ? 'Hide details' : 'Notes & subtasks'}</span>
          </button>
          <button type="button" role="menuitem" className="ctx-item" onClick={onSetDeadline}>
            <span className="ctx-ico"><Icon name="calendar" size={13} /></span>
            <span className="ctx-label">{hasDue ? 'Change deadline…' : 'Set deadline…'}</span>
          </button>

          <div className="ctx-sep" role="separator" />

          {otherLists.length > 0 && (
            <>
              <button
                type="button"
                role="menuitem"
                aria-expanded={moveOpen}
                className={'ctx-item' + (moveOpen ? ' active' : '')}
                onClick={() => setMoveOpen((v) => !v)}
              >
                <span className="ctx-ico"><Icon name="move" size={13} /></span>
                <span className="ctx-label">Move to list</span>
                <motion.span className="ctx-chev" animate={{ rotate: moveOpen ? 90 : 0 }} transition={SNAPPY}>
                  <Icon name="chevRight" size={11} />
                </motion.span>
              </button>
              <AnimatePresence initial={false}>
                {moveOpen && (
                  <motion.div
                    className="ctx-sub"
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={HEIGHT}
                  >
                    {otherLists.map((l) => (
                      <button
                        type="button"
                        key={l.name}
                        role="menuitem"
                        className="ctx-item sub"
                        onClick={() => onMove(l.name)}
                      >
                        <span className="ctx-label">{l.name}</span>
                      </button>
                    ))}
                  </motion.div>
                )}
              </AnimatePresence>
            </>
          )}
          <button type="button" role="menuitem" className="ctx-item" onClick={onDuplicate}>
            <span className="ctx-ico"><Icon name="duplicate" size={13} /></span>
            <span className="ctx-label">Duplicate</span>
          </button>
          <button type="button" role="menuitem" className="ctx-item" onClick={onCopy}>
            <span className="ctx-ico"><Icon name="copy" size={13} /></span>
            <span className="ctx-label">Copy text</span>
          </button>

          <div className="ctx-sep" role="separator" />

          <button type="button" role="menuitem" className="ctx-item danger" onClick={onDelete}>
            <span className="ctx-ico"><Icon name="trash" size={13} /></span>
            <span className="ctx-label">Delete</span>
          </button>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

// ───────────────────────── Inline due date picker ─────────────────────────
function DuePicker({ value, now, onChange, onClose, compact = false }) {
  const parsed = parseDue(value);
  const dateVal = parsed ? parsed.day : '';
  const timeVal = parsed ? parsed.time : '';
  const presets = quickDates(now);

  // Keep Loom's auto-hide open while native date/time popups might be active.
  useEffect(() => {
    loom.send('panel:popup', true);
    return () => loom.send('panel:popup', false);
  }, []);

  const pickPreset = (day) => {
    onChange(combineDue(day, timeVal));
    if (compact) onClose();
  };

  return (
    <motion.div
      className={'due-picker' + (compact ? ' compact' : '')}
      initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
      transition={HEIGHT}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="due-picker-inner">
        <div className="due-presets">
          <button className={'due-pre' + (dateVal === presets.today ? ' on' : '')} onClick={() => pickPreset(presets.today)}>Today</button>
          <button className={'due-pre' + (dateVal === presets.tomorrow ? ' on' : '')} onClick={() => pickPreset(presets.tomorrow)}>Tomorrow</button>
          <button className={'due-pre' + (dateVal === presets.weekend ? ' on' : '')} onClick={() => pickPreset(presets.weekend)}>Weekend</button>
          <button className={'due-pre' + (dateVal === presets.nextWeek ? ' on' : '')} onClick={() => pickPreset(presets.nextWeek)}>Next wk</button>
        </div>
        <div className="due-inputs">
          <input
            className="field due-date-in" type="date" aria-label="Due date" value={dateVal}
            onChange={(e) => onChange(combineDue(e.target.value, timeVal))}
          />
          <input
            className="field due-time-in" type="time" aria-label="Due time (optional)" value={timeVal}
            onChange={(e) => {
              const d = dateVal || presets.today;
              onChange(combineDue(d, e.target.value));
            }}
          />
          {value && (
            <button className="due-act clear" onClick={() => { onChange(null); onClose(); }} title="Remove deadline" aria-label="Remove deadline">
              <Icon name="trash" size={11} />
            </button>
          )}
          <button className="due-act done" onClick={onClose} title="Done" aria-label="Done">
            <Icon name="check" size={11} />
          </button>
        </div>
      </div>
    </motion.div>
  );
}

// ───────────────────────── Rich note renderer ─────────────────────────
const MEETING_HOST_RE = /^https?:\/\/(?:[a-z0-9-]+\.)?(?:meet\.google\.com|zoom\.us|teams\.microsoft\.com|teams\.live\.com|discord\.gg|discord\.com\/channels)\b/i;

function shortUrl(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./i, '');
    const rest = (u.pathname === '/' ? '' : u.pathname) + (u.search ? u.search : '');
    const full = host + rest;
    return full.length > 38 ? full.slice(0, 36) + '…' : full;
  } catch {
    return url.length > 38 ? url.slice(0, 36) + '…' : url;
  }
}

function openExternalUrl(e, url) {
  e.preventDefault();
  e.stopPropagation();
  loom.send('open:url', url);
}

function renderInline(text, keyPrefix = 'i') {
  const out = [];
  const re = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>()]+)|`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*/g;
  let last = 0;
  let m;
  let k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1] && m[2]) {
      const href = m[2];
      out.push(
        <a key={`${keyPrefix}-${k++}`} className="rn-link" href={href} title={href} onClick={(e) => openExternalUrl(e, href)}>
          <span>{m[1]}</span><Icon name="external" size={10} />
        </a>,
      );
    } else if (m[3]) {
      let href = m[3];
      let trail = '';
      while (/[.,;:!?)]$/.test(href)) { trail = href.slice(-1) + trail; href = href.slice(0, -1); }
      out.push(
        <a key={`${keyPrefix}-${k++}`} className="rn-link" href={href} title={href} onClick={(e) => openExternalUrl(e, href)}>
          <span>{shortUrl(href)}</span><Icon name="external" size={10} />
        </a>,
      );
      if (trail) out.push(trail);
    } else if (m[4]) {
      out.push(<code key={`${keyPrefix}-${k++}`} className="rn-code">{m[4]}</code>);
    } else if (m[5]) {
      out.push(<strong key={`${keyPrefix}-${k++}`} className="rn-b">{m[5]}</strong>);
    } else if (m[6]) {
      out.push(<em key={`${keyPrefix}-${k++}`} className="rn-em">{m[6]}</em>);
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function RichNote({ text, onEdit }) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const raw = lines[i];
    const line = raw.trim();
    if (!line) { i++; continue; }

    // Standalone meeting link line -> prominent one-click join pill
    const mdLink = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(line);
    if (mdLink && MEETING_HOST_RE.test(mdLink[2])) {
      blocks.push({ kind: 'meet', label: mdLink[1], href: mdLink[2] });
      i++; continue;
    }
    if (/^https?:\/\/\S+$/.test(line) && MEETING_HOST_RE.test(line)) {
      const label = /meet\.google/i.test(line) ? 'Join Google Meet'
        : /zoom\.us/i.test(line) ? 'Join Zoom'
          : /teams\./i.test(line) ? 'Join Teams' : 'Join meeting';
      blocks.push({ kind: 'meet', label, href: line });
      i++; continue;
    }

    // Metadata key-value line (Location, Meeting ID, Passcode, etc.)
    const kv = /^(Location|Where|Organizer|Meeting ID|Passcode|Password|PIN):\s+(.+)$/i.exec(line);
    if (kv) {
      blocks.push({ kind: 'kv', label: kv[1], val: kv[2] });
      i++; continue;
    }

    // Bullet list
    if (/^(?:[-*•])\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^(?:[-*•])\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^(?:[-*•])\s+/, ''));
        i++;
      }
      blocks.push({ kind: 'list', items });
      continue;
    }

    // Paragraph (consecutive plain lines)
    const para = [];
    while (i < lines.length) {
      const t = lines[i].trim();
      if (!t || /^(?:[-*•])\s+/.test(t) || /^(Location|Where|Organizer|Meeting ID|Passcode|Password|PIN):\s+/i.test(t)) break;
      const m2 = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(t);
      if ((m2 && MEETING_HOST_RE.test(m2[2])) || (/^https?:\/\/\S+$/.test(t) && MEETING_HOST_RE.test(t))) break;
      para.push(t);
      i++;
    }
    if (para.length) blocks.push({ kind: 'p', lines: para });
  }

  return (
    <div className="rn" onClick={onEdit} title="Click to edit notes">
      {blocks.map((b, bi) => {
        if (b.kind === 'meet') {
          return (
            <a key={bi} className="rn-meet" href={b.href} title={b.href} onClick={(e) => openExternalUrl(e, b.href)}>
              <Icon name="video" size={12} weight="fill" />
              <span>{b.label}</span>
              <Icon name="external" size={10} />
            </a>
          );
        }
        if (b.kind === 'kv') {
          return (
            <div key={bi} className="rn-kv">
              <span className="rn-k">{b.label}</span>
              <span className="rn-v">{renderInline(b.val, `kv-${bi}`)}</span>
            </div>
          );
        }
        if (b.kind === 'list') {
          return (
            <ul key={bi} className="rn-list">
              {b.items.map((it, li) => <li key={li}>{renderInline(it, `li-${bi}-${li}`)}</li>)}
            </ul>
          );
        }
        return (
          <p key={bi} className="rn-p">
            {b.lines.map((ln, li) => (
              <span key={li}>{li > 0 && <br />}{renderInline(ln, `p-${bi}-${li}`)}</span>
            ))}
          </p>
        );
      })}
    </div>
  );
}

function SubtaskRow({ sub, onToggle, onRename, onDelete }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(sub.text);
  const cancelled = useRef(false);
  const commit = () => {
    if (cancelled.current) return;
    const next = draft.trim();
    setEditing(false);
    if (!next) { onDelete(); return; }
    if (next !== sub.text) onRename(next);
  };
  return (
    <div className={'subtask' + (sub.done ? ' done' : '')}>
      <button className="sub-toggle" onClick={onToggle} aria-label={sub.done ? 'Mark subtask not done' : 'Mark subtask done'}>
        <motion.span className="sub-ring" whileTap={{ scale: 0.78 }} transition={SNAPPY}>
          {sub.done && <Icon name="check" size={8} weight="bold" />}
        </motion.span>
      </button>
      {editing ? (
        <input
          className="sub-edit" autoFocus value={draft} spellCheck
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); commit(); }
            if (e.key === 'Escape') { e.stopPropagation(); cancelled.current = true; setEditing(false); }
          }}
          aria-label="Edit subtask"
        />
      ) : (
        <button
          className="sub-text"
          onClick={() => { cancelled.current = false; setDraft(sub.text); setEditing(true); }}
          aria-label={'Edit subtask ' + sub.text}
        >
          <span>{sub.text}</span>
        </button>
      )}
      <button className="sub-del" onClick={onDelete} aria-label="Delete subtask"><Icon name="close" size={10} /></button>
    </div>
  );
}

function Row({
  rowKey, it, dueInfo, now, canDrag = false, isDragged = false, dragY = 0, anyDragging = false,
  onDragStart, suppressClick, expanded = false, onToggleExpand, pickerOpen, onTogglePicker, onClosePicker,
  menuOpen = false, onOpenMenu, forceEdit = false, onEditDone,
  onSetDue, onSetDetails, onSubtaskCheck, onToggle, onDelete, onEdit,
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(it.text);
  const [error, setError] = useState('');
  const [noteDraft, setNoteDraft] = useState(it.note || '');
  const [editingNote, setEditingNote] = useState(false);
  const [subDraft, setSubDraft] = useState('');
  const busy = useRef(false);
  const cancelled = useRef(false);
  const noteCancelled = useRef(false);
  const noteRef = useRef(null);
  const subInputRef = useRef(null);

  useEffect(() => { setNoteDraft(it.note || ''); }, [it.note]);
  useEffect(() => { if (!expanded) setEditingNote(false); }, [expanded]);
  useEffect(() => {
    if (forceEdit) {
      cancelled.current = false;
      setDraft(it.text);
      setError('');
      setEditing(true);
      onEditDone && onEditDone();
    }
  }, [forceEdit]);
  useEffect(() => {
    const el = noteRef.current;
    if (!el || !expanded || !editingNote) return;
    el.style.height = 'auto';
    el.style.height = Math.max(28, Math.min(140, el.scrollHeight)) + 'px';
  }, [noteDraft, expanded, editingNote]);

  const startEdit = () => {
    cancelled.current = false;
    setDraft(it.text);
    setError('');
    setEditing(true);
  };

  const commit = async () => {
    if (busy.current || cancelled.current) return;
    const next = draft.trim();
    if (!next) { setError('Task cannot be empty'); return; }
    if (next === it.text) { setEditing(false); return; }
    busy.current = true;
    try {
      const ok = await onEdit(next);
      if (ok) setEditing(false);
      else setError('Task changed elsewhere — try again');
    } catch { setError('Could not save task'); }
    finally { busy.current = false; }
  };

  const subtasks = Array.isArray(it.subtasks) ? it.subtasks : [];
  const subDone = subtasks.filter((s) => s.done).length;
  const subAllDone = subtasks.length > 0 && subDone === subtasks.length;
  const hasNote = !!(it.note && it.note.trim());

  const saveNote = () => {
    setEditingNote(false);
    if (noteCancelled.current) { noteCancelled.current = false; setNoteDraft(it.note || ''); return; }
    const clean = noteDraft.replace(/\r\n?/g, '\n').trim();
    if (clean === (it.note || '').trim()) return;
    onSetDetails && onSetDetails({ note: clean });
  };
  const addSubtask = () => {
    const clean = subDraft.replace(/[\r\n]+/g, ' ').trim();
    if (!clean) return;
    const next = [...subtasks, { id: 'st' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), text: clean, done: false }];
    setSubDraft('');
    onSetDetails && onSetDetails({ subtasks: next });
    requestAnimationFrame(() => subInputRef.current && subInputRef.current.focus());
  };
  const toggleSubtask = (id) => {
    const target = subtasks.find((s) => s.id === id);
    if (target && !target.done && onSubtaskCheck) onSubtaskCheck();
    const next = subtasks.map((s) => (s.id === id ? { ...s, done: !s.done } : s));
    onSetDetails && onSetDetails({ subtasks: next });
  };
  const renameSubtask = (id, text) => {
    const next = subtasks.map((s) => (s.id === id ? { ...s, text } : s));
    onSetDetails && onSetDetails({ subtasks: next });
  };
  const deleteSubtask = (id) => {
    const next = subtasks.filter((s) => s.id !== id);
    onSetDetails && onSetDetails({ subtasks: next });
  };

  const hasDue = dueInfo && dueInfo.state !== 'none';
  const overdue = dueInfo && dueInfo.state === 'overdue';
  const plainToday = dueInfo && dueInfo.state === 'today' && !dueInfo.hasTime;
  const dragStyle = anyDragging
    ? (isDragged
      ? { transform: `translate3d(0, ${dragY}px, 0) scale(1.015)`, zIndex: 20, transition: 'none' }
      : { transform: dragY ? `translate3d(0, ${dragY}px, 0)` : 'translate3d(0, 0, 0)', transition: 'transform 0.16s cubic-bezier(0.2, 0.8, 0.2, 1)' })
    : undefined;

  const onRowPointerDown = (e) => {
    if (!canDrag || editing || !onDragStart) return;
    if (e.target.closest('.todo-toggle, .due-tag, .todo-edit, .todo-row-acts, .due-picker, .todo-grip, .todo-detail')) return;
    onDragStart(e, false);
  };

  return (
    <div
      data-todo-key={rowKey}
      className={'todo-wrap' + (isDragged ? ' dragged' : '')}
      style={dragStyle}
    >
      <motion.div
        className={'todo' + (it.done ? ' done' : '') + (it.wontDo ? ' wontdo' : '') + (overdue ? ' overdue' : '') + (pickerOpen ? ' picking' : '') + (menuOpen ? ' ctx-open' : '') + (expanded ? ' expanded' : '') + (isDragged ? ' dragged' : '')}
        initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0, pointerEvents: 'none' }}
        transition={{ height: HEIGHT, opacity: { duration: 0.16 } }}
        onContextMenu={(e) => {
          if (editing) return;
          if (e.target && e.target.closest && e.target.closest('input, textarea, [contenteditable="true"]')) return;
          e.preventDefault();
          e.stopPropagation();
          onOpenMenu && onOpenMenu(e.clientX, e.clientY);
        }}
      >
        {canDrag && !editing && (
          <button
            className="todo-grip"
            onPointerDown={(e) => { e.stopPropagation(); onDragStart && onDragStart(e, true); }}
            title="Drag to reorder"
            aria-label="Drag to reorder"
            tabIndex={-1}
          >
            <Icon name="grip" size={12} />
          </button>
        )}
        <div className="todo-hit" onPointerDown={onRowPointerDown}>
          <button
            className="todo-toggle"
            onClick={onToggle}
            title={it.done ? 'Mark as open' : it.wontDo ? "Won't Do · click to reopen" : 'Mark as done'}
            aria-label={it.done ? 'Mark as not done' : it.wontDo ? "Reopen task marked Won't Do" : 'Mark as done'}
          >
            <motion.span className="ring" whileTap={{ scale: 0.8 }} transition={SNAPPY}>
              {it.done && <Icon name="check" size={10} weight="bold" />}
              {!it.done && it.wontDo && <Icon name="minus" size={10} weight="bold" />}
            </motion.span>
          </button>
          <div className="todo-main">
            {editing ? (
              <input className="todo-edit" autoFocus value={draft} spellCheck onChange={(e) => { setDraft(e.target.value); setError(''); }}
                onBlur={commit} onKeyDown={(e) => {
                  if (e.key === 'Enter') { e.preventDefault(); commit(); }
                  if (e.key === 'Escape') { e.stopPropagation(); cancelled.current = true; setEditing(false); setError(''); }
                }} aria-label="Edit task" />
            ) : (
              <button
                className="todo-text"
                onClick={() => {
                  if (suppressClick && suppressClick()) return;
                  onToggleExpand && onToggleExpand();
                }}
                onDoubleClick={(e) => { e.stopPropagation(); startEdit(); }}
                aria-expanded={expanded}
                aria-label={(expanded ? 'Collapse ' : 'Expand ') + it.text}
              >
                <span className="tx">{it.text}</span>
              </button>
            )}
            {!editing && subtasks.length > 0 && (
              <button
                className={'sub-badge' + (subAllDone ? ' all' : '')}
                onClick={() => onToggleExpand && onToggleExpand()}
                title={`${subDone} of ${subtasks.length} subtasks done`}
              >
                <Icon name="todo" size={10} />
                <span>{subDone}/{subtasks.length}</span>
              </button>
            )}
            {!editing && hasNote && !expanded && (
              <button
                className="note-badge"
                onClick={() => onToggleExpand && onToggleExpand()}
                title={it.note}
                aria-label="Has notes"
              >
                <Icon name="text" size={10} />
              </button>
            )}
            {hasDue && !editing && (
              <button
                className={'due-tag ' + dueInfo.state + (plainToday ? ' quiet' : '')}
                onClick={onTogglePicker}
                title={`Deadline: ${dueInfo.full} (click to change)`}
              >
                {overdue && <Icon name="alert" size={10} />}
                {dueInfo.state === 'today' && dueInfo.hasTime && <Icon name="clock" size={10} />}
                <span>{dueInfo.label}</span>
              </button>
            )}
          </div>
        </div>
        {error && <span className="todo-edit-error" role="alert">{error}</span>}
        <div className="todo-row-acts">
          {expanded && !editing && (
            <button className="todo-act" onClick={startEdit} title="Rename task" aria-label="Rename task">
              <Icon name="edit" size={11} />
            </button>
          )}
          <button className={'todo-act' + (hasDue || pickerOpen ? ' on' : '')} onClick={onTogglePicker} title={hasDue ? `Change deadline (${dueInfo.full})` : 'Set deadline'} aria-label="Set deadline">
            <Icon name="calendar" size={11} />
          </button>
          <button
            className={'todo-act' + (menuOpen ? ' on' : '')}
            onClick={(e) => {
              e.stopPropagation();
              const r = e.currentTarget.getBoundingClientRect();
              onOpenMenu && onOpenMenu(r.right, r.bottom + 4);
            }}
            title="More options"
            aria-label="More options"
          >
            <Icon name="more" size={13} />
          </button>
          <button className="todo-act del" onClick={onDelete} title="Delete task" aria-label="Delete"><Icon name="close" size={11} /></button>
        </div>
        <AnimatePresence initial={false}>
          {pickerOpen && (
            <DuePicker
              compact
              value={it.due || null}
              now={now}
              onChange={(nextDue) => onSetDue(nextDue)}
              onClose={onClosePicker}
            />
          )}
        </AnimatePresence>
        <AnimatePresence initial={false}>
          {expanded && (
            <motion.div
              className="todo-detail"
              initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
              transition={HEIGHT}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="todo-detail-inner">
                {editingNote ? (
                  <textarea
                    ref={noteRef}
                    autoFocus
                    className="todo-note"
                    rows={1}
                    value={noteDraft}
                    placeholder="Add notes or links…"
                    aria-label="Task notes"
                    spellCheck
                    onChange={(e) => setNoteDraft(e.target.value)}
                    onBlur={saveNote}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') { e.stopPropagation(); noteCancelled.current = true; e.currentTarget.blur(); }
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent?.isComposing) { e.preventDefault(); e.currentTarget.blur(); }
                    }}
                  />
                ) : hasNote ? (
                  <RichNote text={it.note} onEdit={() => { noteCancelled.current = false; setNoteDraft(it.note || ''); setEditingNote(true); }} />
                ) : (
                  <button
                    className="todo-note-empty"
                    onClick={() => { noteCancelled.current = false; setNoteDraft(''); setEditingNote(true); }}
                  >
                    Add notes…
                  </button>
                )}
                {subtasks.length > 0 && (
                  <div className="sub-prog">
                    <div className="sub-prog-bar"><i style={{ width: ((subDone / subtasks.length) * 100).toFixed(1) + '%' }} /></div>
                    <span className="sub-prog-txt">{subDone}/{subtasks.length}</span>
                  </div>
                )}
                {subtasks.length > 0 && (
                  <div className="subtasks">
                    {subtasks.map((s) => (
                      <SubtaskRow
                        key={s.id}
                        sub={s}
                        onToggle={() => toggleSubtask(s.id)}
                        onRename={(tx) => renameSubtask(s.id, tx)}
                        onDelete={() => deleteSubtask(s.id)}
                      />
                    ))}
                  </div>
                )}
                <div className="sub-add">
                  <Icon name="plus" size={11} />
                  <input
                    ref={subInputRef}
                    className="sub-input"
                    value={subDraft}
                    placeholder="Add subtask…"
                    aria-label="Add subtask"
                    spellCheck={false}
                    onChange={(e) => setSubDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') { e.preventDefault(); addSubtask(); }
                      if (e.key === 'Escape') { e.stopPropagation(); if (subDraft) setSubDraft(''); else e.currentTarget.blur(); }
                    }}
                  />
                  {subDraft.trim() && (
                    <button className="sub-add-ok" onClick={addSubtask} aria-label="Add subtask"><Icon name="check" size={10} /></button>
                  )}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  );
}
