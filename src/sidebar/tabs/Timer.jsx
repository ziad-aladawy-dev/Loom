import { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { app, updateSettings } from '../state';
import { useStore } from '../../lib/store';
import { loom } from '../../lib/bridge';
import { Glass, Segmented, Tip, SNAPPY, BOUNCE } from '../ui';
import { Icon } from '../icons';
import { dueStatus } from '../../lib/dates';

const pad = (n) => String(n).padStart(2, '0');
const PHASE_LABEL = { focus: 'Focus', short: 'Short break', long: 'Long break' };
const DAY_NAMES = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

function localDay(ts = Date.now()) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function fmtDuration(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}
function timeParts(ms, showCentis) {
  const total = Math.max(0, Math.floor(ms));
  const cs = Math.floor(total / 10) % 100;
  const s = Math.floor(total / 1000);
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return {
    main: hh ? `${hh}:${pad(mm)}:${pad(ss)}` : `${pad(mm)}:${pad(ss)}`,
    cs: showCentis ? pad(cs) : null,
  };
}

export default function TimerTab() {
  const timer = useStore(app, (s) => s.timer);
  const settings = useStore(app, (s) => s.settings);
  const focus = useStore(app, (s) => s.focus);
  const todo = useStore(app, (s) => s.todo);
  const recurring = useStore(app, (s) => s.recurring);
  const rules = (recurring && recurring.rules) || [];
  const ruleMap = useMemo(() => new Map(rules.map((r) => [r.id, r])), [rules]);
  const [view, setView] = useState('timer');
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(null);
  const [done, setDone] = useState(null);
  const seenDoneAt = useRef(timer.doneAt || 0);
  useEffect(() => {
    const at = timer.doneAt || 0;
    if (at <= seenDoneAt.current) return;
    seenDoneAt.current = at;
    if (Date.now() - at > 4000) return; // stale (e.g. panel reopened long after)
    const sw = timer.mode === 'stopwatch';
    const focusDone = !sw && timer.phase !== 'focus';
    setDone({
      key: at,
      title: sw ? 'Stopwatch stopped' : focusDone ? 'Focus complete' : 'Break over',
      sub: sw ? fmtDuration(timer.elapsed / 1000) : focusDone ? `${PHASE_LABEL[timer.phase]} up next` : 'Back to focus',
    });
    const t = setTimeout(() => setDone(null), 2600);
    return () => clearTimeout(t);
  }, [timer.doneAt]);

  const centis = settings.timer ? settings.timer.centis !== false : true;
  const timerPinned = !!(settings.timer && settings.timer.pinned);
  const toggleTimerPin = () => updateSettings({ timer: { ...(settings.timer || {}), pinned: !timerPinned } });
  const cmd = (c, p) => loom.invoke('timer:cmd', c, p || {});
  const stopwatch = timer.mode === 'stopwatch';
  const tasks = focus.tasks || [];
  const sessions = focus.sessions || [];
  const activeTask = timer.taskId ? tasks.find((t) => t.id === timer.taskId) : null;
  const today = localDay();
  const todaySeconds = useMemo(
    () => sessions.filter((s) => s.taskId === timer.taskId && s.day === today).reduce((a, s) => a + (Number(s.seconds) || 0), 0),
    [sessions, timer.taskId, today],
  );

  const openItems = useMemo(() => {
    const out = [];
    (todo.lists || []).forEach((l, li) => {
      (l.items || []).forEach((it) => {
        if (!it.done && !it.wontDo) out.push({ listName: l.name, list: li, text: it.text, due: it.due || null });
      });
    });
    return out;
  }, [todo]);

  if (view === 'picker') {
    return (
      <FocusPicker
        focus={focus} todo={todo} openItems={openItems} query={query} setQuery={setQuery} rules={rules}
        onBack={() => { setQuery(''); setView('timer'); }}
        onSelectTodo={async (c) => { await loom.invoke('focus:select', { listName: c.listName, list: c.list, text: c.text }); setView('timer'); }}
        onSelectTask={async (t) => { await loom.invoke('focus:select', { id: t.id }); setView('timer'); }}
        onClear={async () => { await loom.invoke('focus:clear'); setView('timer'); }}
        activeTaskId={timer.taskId}
        onRefreshFocus={() => loom.invoke('focus:state')}
      />
    );
  }

  if (view === 'report') {
    return <FocusReport focus={focus} ruleMap={ruleMap} expanded={expanded} setExpanded={setExpanded} onBack={() => setView('timer')} />;
  }

  const displayMs = stopwatch ? timer.elapsed : timer.remaining;
  const parts = timeParts(displayMs, stopwatch && centis);
  const progress = Math.max(0, Math.min(1, Number(timer.progress) || 0));
  const longEvery = Math.max(1, timer.longEvery || 4);
  const doneInSet = timer.phase === 'long' ? longEvery : (timer.rounds || 0) % longEvery;
  const finished = timer.status === 'finished';
  const paused = timer.status === 'stopped' && timer.elapsed > 0;
  const statusText = timer.running
    ? (stopwatch ? 'Running' : timer.phase === 'focus' ? 'Stay on it' : 'Take a breather')
    : finished
      ? (stopwatch ? 'Finished' : timer.phase === 'break' || timer.phase === 'short' || timer.phase === 'long' ? 'Time is up' : 'Phase complete')
      : paused ? 'Paused' : stopwatch ? 'Ready when you are' : 'Ready to focus';
  const primaryLabel = timer.running ? 'Pause' : finished ? (stopwatch ? 'New' : 'Start') : paused ? 'Resume' : 'Start';

  return (
    <>
      <div className="timer-head">
        <Segmented
          small className="timer-seg" value={stopwatch ? 'stopwatch' : 'pomodoro'}
          onChange={(v) => cmd('mode', { mode: v })}
          options={[{ id: 'pomodoro', label: 'Pomodoro' }, { id: 'stopwatch', label: 'Stopwatch' }]}
        />
        <Tip content={timerPinned ? 'Unpin counter from edge' : 'Pin counter to edge'}>
          <Glass className="icon-btn sm timer-tool" on={timerPinned} onClick={toggleTimerPin} aria-label="Pin timer to edge">
            <motion.span style={{ display: 'grid' }} animate={{ rotate: timerPinned ? -40 : 0 }} transition={BOUNCE}>
              <Icon name="pin" size={13} weight={timerPinned ? 'fill' : 'bold'} />
            </motion.span>
          </Glass>
        </Tip>
        <Tip content="Focus report">
          <Glass className="icon-btn sm timer-tool" onClick={() => setView('report')} aria-label="Focus report"><Icon name="chart" size={14} /></Glass>
        </Tip>
      </div>

      <button className={'focus-bar' + (activeTask ? ' on' : '')} onClick={() => setView('picker')}>
        <span className="focus-ic"><Icon name={activeTask ? (activeTask.recurringId ? 'repeat' : 'notebook') : 'plus'} size={13} /></span>
        <span className="focus-name">{activeTask ? activeTask.text : 'Focus on a task'}</span>
        {activeTask && todaySeconds > 0 && <span className="focus-today">{fmtDuration(todaySeconds)} today</span>}
        <Icon name="chevRight" size={12} />
      </button>

      <Glass as="div" className={'timer-card status-' + (timer.status || 'stopped') + (timer.running ? ' running' : '')} press={1}>
        <div className="timer-top">
          <span className="timer-phase">{stopwatch ? 'Stopwatch' : PHASE_LABEL[timer.phase] || 'Focus'}</span>
          {!stopwatch ? (
            <span className="timer-dots" title={`${timer.rounds || 0} focus sessions completed · click a dot to set`}>
              {Array.from({ length: longEvery }).map((_, i) => (
                <i
                  key={i} className={i < doneInSet ? 'on' : ''} style={{ cursor: 'pointer' }}
                  onClick={() => {
                    const base = (timer.rounds || 0) - doneInSet;
                    const target = i + 1 === doneInSet ? i : i + 1;
                    cmd('rounds', { rounds: Math.max(0, base + target) });
                  }}
                />
              ))}
            </span>
          ) : <span className={'timer-state ' + (timer.status || 'stopped')}>{finished ? 'Finished' : timer.running ? 'Running' : paused ? 'Paused' : 'Stopped'}</span>}
        </div>
        <div className="timer-clock">
          <span>{parts.main}</span>
          {parts.cs != null && <span className="timer-cs">.{parts.cs}</span>}
        </div>
        <div className="timer-bar"><motion.i animate={{ width: (progress * 100).toFixed(2) + '%' }} transition={{ duration: 0.12, ease: 'linear' }} /></div>
        <div className="timer-sub">{statusText}</div>
        <AnimatePresence>{done && <CompletionMark key={done.key} {...done} reduced={!!settings.reduceMotion} />}</AnimatePresence>
      </Glass>

      <div className="timer-ctl">
        <motion.button className="pill-btn primary timer-main" whileTap={{ scale: 0.94 }} transition={SNAPPY} onClick={() => cmd(timer.running ? 'pause' : 'start')}>
          <Icon name={timer.running ? 'pause' : 'play'} size={14} weight="fill" />{primaryLabel}
        </motion.button>
        {stopwatch ? (
          <>
            <motion.button className="pill-btn timer-btn" whileTap={{ scale: 0.94 }} transition={SNAPPY} onClick={() => cmd('finish')} disabled={!timer.elapsed || finished} aria-label="Finish stopwatch">
              <Icon name="done" size={14} />Finish
            </motion.button>
            <motion.button className="pill-btn timer-btn" whileTap={{ scale: 0.94 }} transition={SNAPPY} onClick={() => cmd('lap')} disabled={!timer.elapsed || finished} aria-label="Add lap">
              <Icon name="plus" size={14} />Lap
            </motion.button>
          </>
        ) : (
          <motion.button className="pill-btn timer-btn" whileTap={{ scale: 0.94 }} transition={SNAPPY} onClick={() => cmd('skip')} aria-label="Skip phase">
            <Icon name="next" size={14} weight="fill" />Skip
          </motion.button>
        )}
        <motion.button className="pill-btn timer-btn" whileTap={{ scale: 0.94 }} transition={SNAPPY} onClick={() => cmd('reset')} aria-label="Reset timer">
          <Icon name="restart" size={14} />Reset
        </motion.button>
      </div>

      {!stopwatch && (
        <div className="timer-rounds">
          <span className="timer-rounds-label">Rounds <b>{timer.rounds || 0}</b></span>
          <button className="icon-btn sm" onClick={() => cmd('rounds', { rounds: (timer.rounds || 0) - 1 })} disabled={!timer.rounds} aria-label="Remove a round">−</button>
          <button className="icon-btn sm" onClick={() => cmd('rounds', { rounds: (timer.rounds || 0) + 1 })} aria-label="Add a round">+</button>
          <span style={{ flex: 1 }} />
          <button className="pill-btn timer-btn sm" onClick={() => cmd('resetCycle')} disabled={!timer.rounds && timer.phase === 'focus' && !timer.elapsed} title="Reset rounds and go back to the first focus phase">
            <Icon name="restart" size={12} />Reset cycle
          </button>
        </div>
      )}

      {stopwatch && timer.laps && timer.laps.length > 0 && (
        <div className="scroll timer-laps-wrap">
          <div className="timer-laps">
            {timer.laps.slice().reverse().map((at, ri) => {
              const i = timer.laps.length - 1 - ri;
              const split = at - (i > 0 ? timer.laps[i - 1] : 0);
              const p = timeParts(split, centis);
              return (
                <div className="timer-lap" key={i}>
                  <span>Lap {i + 1}</span>
                  <span className="timer-lap-time">{p.main}{p.cs != null ? '.' + p.cs : ''}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}

// ───────────────────────── Completion moment ─────────────────────────
// Modeled on system "done" glyphs (Apple Pay / watchOS timer): a ring closes, the check draws
// itself in one stroke, the mark settles with a little overshoot, then everything gets out of the
// way. One colour, no particles, no glow.
function CompletionMark({ title, sub, reduced }) {
  const ease = [0.65, 0, 0.35, 1];
  const t = (d, delay) => (reduced ? { duration: 0.01, delay: 0 } : { duration: d, delay, ease });
  return (
    <motion.div
      className="timer-done"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.35 } }}
      transition={{ duration: 0.18 }}
    >
      <motion.svg
        width="46" height="46" viewBox="0 0 46 46" fill="none"
        initial={{ scale: reduced ? 1 : 0.86 }} animate={{ scale: 1 }}
        transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 380, damping: 14, delay: 0.5 }}
      >
        <circle cx="23" cy="23" r="21" stroke="currentColor" strokeOpacity="0.16" strokeWidth="2.5" />
        <motion.circle
          cx="23" cy="23" r="21" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"
          style={{ rotate: -90, transformOrigin: '50% 50%' }}
          initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={t(0.5, 0.02)}
        />
        <motion.path
          d="M14.5 23.5 L20.5 29.5 L32 17" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"
          initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={t(0.32, 0.42)}
        />
      </motion.svg>
      <motion.div
        className="timer-done-text"
        initial={{ opacity: 0, y: reduced ? 0 : 4 }} animate={{ opacity: 1, y: 0 }}
        transition={reduced ? { duration: 0.01 } : { duration: 0.35, delay: 0.55, ease: [0.2, 0.8, 0.2, 1] }}
      >
        <strong>{title}</strong>
        <span>{sub}</span>
      </motion.div>
    </motion.div>
  );
}

// ───────────────────────── Focus task picker ─────────────────────────
function FocusPicker({ focus, openItems, query, setQuery, rules, onBack, onSelectTodo, onSelectTask, onClear, activeTaskId }) {
  const tasks = focus.tasks || [];
  const ruleMap = new Map((rules || []).map((r) => [r.id, r]));
  const recurring = tasks.filter((t) => t.recurringId);
  const q = query.trim().toLowerCase();
  const filtered = q ? openItems.filter((c) => `${c.text}
${c.listName}`.toLowerCase().includes(q)) : openItems;

  return (
    <>
      <div className="notes-head">
        <Glass className="icon-btn sm" onClick={onBack} aria-label="Back to timer"><Icon name="back" size={14} /></Glass>
        <span className="focus-title">Focus task</span>
        <span style={{ flex: 1 }} />
      </div>
      <Glass as="div" className="search" press={1}>
        <Icon name="search" size={14} />
        <input value={query} placeholder="Search tasks" spellCheck={false} onChange={(e) => setQuery(e.target.value)} />
        {query && <button className="x" onClick={() => setQuery('')} aria-label="Clear"><Icon name="close" size={10} /></button>}
      </Glass>
      <div className="scroll focus-picker">
        {recurring.length > 0 && (
          <>
            <div className="sgroup-label" style={{ marginTop: 2 }}>Recurring</div>
            <div className="focus-list">
              {recurring.map((t) => {
                const rule = ruleMap.get(t.recurringId);
                return (
                  <div key={t.id} className={'focus-row' + (activeTaskId === t.id ? ' sel' : '')}>
                    <button className="focus-row-main" onClick={() => onSelectTask(t)}>
                      <span className="focus-ic"><Icon name="repeat" size={13} /></span>
                      <span className="focus-row-text">
                        <span className="focus-row-name">{t.text}</span>
                        <span className="focus-row-sub">{rule ? describeRec(rule.recurring) + ' · ' : ''}{t.listName}</span>
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          </>
        )}
        <div className="sgroup-label">{recurring.length ? 'Todo tasks' : 'Pick a task'}</div>
        {activeTaskId && (
          <button className="focus-clear" onClick={onClear}><Icon name="close" size={11} />Stop focusing on current task</button>
        )}
        {!filtered.length ? (
          <div className="empty" style={{ minHeight: 130 }}>
            <div className="empty-icon gl"><Icon name="notebook" size={22} /></div>
            <h3>{openItems.length ? 'No matching tasks' : 'No open Todo tasks'}</h3>
            <p>{openItems.length ? 'Try another search.' : 'Add a task in Todo, or create a recurring task from the Todo tab.'}</p>
          </div>
        ) : (
          <div className="focus-list">
            {filtered.map((c) => {
              const ds = c.due ? dueStatus(c.due) : null;
              return (
                <button key={c.listName + '|' + c.text} className="focus-row focus-row-main" onClick={() => onSelectTodo(c)}>
                  <span className="focus-ic"><Icon name="notebook" size={13} /></span>
                  <span className="focus-row-text">
                    <span className="focus-row-name">{c.text}</span>
                    <span className="focus-row-sub">
                      {c.listName}
                      {ds && ds.state !== 'none' && <span className={'focus-due ' + ds.state}> · {ds.label}</span>}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}

function describeRec(rec) {
  if (!rec) return '';
  if (rec.freq === 'daily') return 'Every day';
  if (rec.freq === 'weekdays') return 'Weekdays';
  if (rec.freq === 'weekly') return 'Weekly · ' + (rec.days || []).map((d) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d]).join(', ');
  if (rec.freq === 'interval') return `Every ${rec.interval} days`;
  return '';
}

// ───────────────────────── Focus report ─────────────────────────
function ConfirmButton({ label, confirmLabel = 'Confirm?', onConfirm, className = '' }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return undefined;
    const t = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <button
      className={'report-clear ' + className + (armed ? ' armed' : '')}
      onClick={(e) => { e.stopPropagation(); if (armed) { setArmed(false); onConfirm(); } else setArmed(true); }}
    >
      <Icon name="trash" size={11} />{armed ? confirmLabel : label}
    </button>
  );
}

function FocusReport({ focus, ruleMap, expanded, setExpanded, onBack }) {
  const clearStats = (taskId) => loom.invoke('focus:clearStats', taskId || null);
  const tasks = focus.tasks || [];
  const sessions = focus.sessions || [];
  const today = localDay();
  const weekStart = Date.now() - 6 * 86400000;
  const weekStartDay = localDay(weekStart);

  const rows = tasks.map((t) => {
    const ss = sessions.filter((s) => s.taskId === t.id);
    const byDay = new Map();
    let total = 0; let todayTotal = 0; let weekTotal = 0; let count = 0;
    for (const s of ss) {
      const sec = Number(s.seconds) || 0;
      total += sec; count++;
      if (s.day === today) todayTotal += sec;
      if (s.day >= weekStartDay) weekTotal += sec;
      byDay.set(s.day, (byDay.get(s.day) || 0) + sec);
    }
    const days = [...byDay.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1));
    return { task: t, total, today: todayTotal, week: weekTotal, count, days };
  }).filter((r) => r.total > 0 || r.task.recurringId)
    .sort((a, b) => b.total - a.total || a.task.text.localeCompare(b.task.text));

  const allTotal = rows.reduce((a, r) => a + r.total, 0);
  const todayTotal = rows.reduce((a, r) => a + r.today, 0);
  const weekTotal = rows.reduce((a, r) => a + r.week, 0);

  return (
    <>
      <div className="notes-head">
        <Glass className="icon-btn sm" onClick={onBack} aria-label="Back to timer"><Icon name="back" size={14} /></Glass>
        <span className="focus-title">Focus report</span>
        <span style={{ flex: 1 }} />
        <span className="focus-title-sub">{rows.length} task{rows.length === 1 ? '' : 's'}</span>
        {allTotal > 0 && <ConfirmButton label="Clear all" confirmLabel="Clear all?" onConfirm={() => clearStats(null)} />}
      </div>
      <div className="scroll focus-report">
        <div className="report-sum">
          <div><span>Today</span><strong>{fmtDuration(todayTotal)}</strong></div>
          <div><span>7 days</span><strong>{fmtDuration(weekTotal)}</strong></div>
          <div><span>All time</span><strong>{fmtDuration(allTotal)}</strong></div>
        </div>
        {!rows.length ? (
          <div className="empty" style={{ minHeight: 150 }}>
            <div className="empty-icon gl"><Icon name="chart" size={22} /></div>
            <h3>No focus sessions yet</h3>
            <p>Pick a task in the Timer tab and start a Pomodoro or stopwatch. Time spent is saved per task and per day.</p>
          </div>
        ) : (
          <div className="report-list">
            {rows.map((r) => {
              const open = expanded === r.task.id;
              const maxDay = r.days.reduce((m, [, v]) => Math.max(m, v), 0) || 1;
              return (
                <div key={r.task.id} className={'report-card' + (open ? ' open' : '')}>
                  <button className="report-head" onClick={() => setExpanded(open ? null : r.task.id)}>
                    <span className="focus-ic"><Icon name={r.task.recurringId ? 'repeat' : 'notebook'} size={13} /></span>
                    <span className="focus-row-text">
                      <span className="focus-row-name">{r.task.text}</span>
                      <span className="focus-row-sub">{r.task.listName}{r.task.recurringId && ruleMap.get(r.task.recurringId) ? ' · ' + describeRec(ruleMap.get(r.task.recurringId).recurring) : ''}</span>
                    </span>
                    <span className="report-total">{fmtDuration(r.total)}</span>
                    <motion.span className="report-chev" animate={{ rotate: open ? 90 : 0 }} transition={SNAPPY}><Icon name="chevRight" size={12} /></motion.span>
                  </button>
                  {open && (
                    <div className="report-detail">
                      <div className="report-mini">
                        <span>Today <b>{fmtDuration(r.today)}</b></span>
                        <span>7 days <b>{fmtDuration(r.week)}</b></span>
                        <span>Sessions <b>{r.count}</b></span>
                        {r.total > 0 && <ConfirmButton label="Clear" onConfirm={() => clearStats(r.task.id)} />}
                      </div>
                      {r.days.length === 0 ? <div className="report-empty">No sessions logged yet.</div> : r.days.map(([day, sec]) => (
                        <div className="report-day" key={day}>
                          <span className="report-date">{day === today ? 'Today' : day}</span>
                          <span className="report-track"><i style={{ width: Math.max(4, (sec / maxDay) * 100) + '%' }} /></span>
                          <span className="report-val">{fmtDuration(sec)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}
