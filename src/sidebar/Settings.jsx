import { memo, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { app, ACCENTS, TAB_LABELS, updateSettings } from './state';
import { useStore } from '../lib/store';
import { glide } from '../lib/bridge';
import { Switch, Slider, Segmented, Recorder, Keys, Glass, SNAPPY, BOUNCE } from './ui';
import { Icon, ToolIcon, TOOL_ICONS } from './icons';
import { Select } from './Select';
import CalendarSettings from './CalendarSettings';
import { SOUNDS, TASK_SOUNDS, playSoundFile } from '../lib/sounds';

const PAGES = [
  { id: 'general', label: 'General' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'timer', label: 'Timer' },
  { id: 'todo', label: 'Todo' },
  { id: 'focus', label: 'Focus' },
  { id: 'calendar', label: 'Calendar' },
  { id: 'tools', label: 'Tools' },
  { id: 'clipboard', label: 'Clipboard' },
  { id: 'captures', label: 'Captures' },
];

export default memo(function Settings() {
  const s = useStore(app, (x) => x.settings);
  const hotkeys = useStore(app, (x) => x.hotkeys);
  const focus = useStore(app, (x) => x.focus);
  const calendar = useStore(app, (x) => x.calendar);
  const todo = useStore(app, (x) => x.todo);
  const version = useStore(app, (x) => x.version);
  const packaged = useStore(app, (x) => x.packaged);
  const set = (patch) => updateSettings(patch);
  const hover = s.openOn === 'hover';
  const tm = s.timer || {};
  const [confirmClear, setConfirmClear] = useState(false);
  const [page, setPage] = useState('general');
  const prevPage = useRef(page);

  // Keep the active page chip visible in the horizontal strip.
  const stripRef = useRef(null);
  useEffect(() => {
    const el = stripRef.current && stripRef.current.querySelector('.spage.on');
    if (el && el.scrollIntoView) el.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  }, [page]);

  useEffect(() => {
    const el = stripRef.current;
    if (!el) return;
    // Native non-passive listener so the wheel scrolls the strip horizontally without moving the page.
    const onWheel = (e) => {
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (!d) return;
      el.scrollLeft += d;
      e.preventDefault();
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);
  // Drag-to-scroll on the strip (mouse only; buttons still click normally).
  const drag = useRef(null);
  const onStripDown = (e) => {
    if (e.button !== 0) return;
    drag.current = { x: e.clientX, left: stripRef.current.scrollLeft, moved: false };
  };
  const onStripMove = (e) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    if (Math.abs(dx) > 4) d.moved = true;
    stripRef.current.scrollLeft = d.left - dx;
  };
  const onStripUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d && d.moved) {
      // Swallow the click that follows a drag.
      setTimeout(() => { drag.current = null; }, 0);
      stripRef.current.dataset.dragged = '1';
      setTimeout(() => { if (stripRef.current) delete stripRef.current.dataset.dragged; }, 60);
    }
  };
  const pickPage = (id) => { if (stripRef.current && stripRef.current.dataset.dragged === '1') return; setPage(id); };
  const onStripKey = (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const i = PAGES.findIndex((p) => p.id === page);
    const next = PAGES[Math.max(0, Math.min(PAGES.length - 1, i + (e.key === 'ArrowRight' ? 1 : -1)))];
    setPage(next.id);
  };
  const scrollStrip = (dir) => { if (stripRef.current) stripRef.current.scrollBy({ left: dir * 140, behavior: 'smooth' }); };
  prevPage.current = page;

  return (
    <>
      <div className="nav">
        <motion.button className="back" whileTap={{ scale: 0.94 }} transition={SNAPPY} onClick={() => app.set({ view: 'home' })}>
          <Icon name="back" size={15} />Back
        </motion.button>
        <div className="nav-title">Settings</div>
        <span style={{ width: 62 }} />
      </div>

      <div className="settings-pages" role="tablist" aria-label="Settings pages">
        <button className="spage-nav left" onClick={() => scrollStrip(-1)} aria-label="Scroll pages left"><Icon name="chevLeft" size={11} /></button>
        <div
          className="spage-strip" ref={stripRef} tabIndex={0}
          onPointerDown={onStripDown} onPointerMove={onStripMove} onPointerUp={onStripUp} onPointerLeave={onStripUp}
          onKeyDown={onStripKey}
        >
          {PAGES.map((p) => (
            <button key={p.id} role="tab" aria-selected={page === p.id} className={'spage' + (page === p.id ? ' on' : '')} onClick={() => pickPage(p.id)}>
              {page === p.id && <motion.span layoutId="spage-pill" className="spage-pill" transition={{ type: 'spring', stiffness: 480, damping: 34 }} />}
              <span className="spage-t">{p.label}</span>
            </button>
          ))}
        </div>
        <button className="spage-nav right" onClick={() => scrollStrip(1)} aria-label="Scroll pages right"><Icon name="chevRight" size={11} /></button>
      </div>

      <div className="scroll settings-scroll">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={page}
            initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -8 }}
            transition={{ duration: 0.14, ease: 'easeOut' }}
          >
            {page === 'general' && (
              <>
                <Label first>Sidebar</Label>
                <Group>
                  <Row label="Screen edge">
                    <Segmented small value={s.edge} onChange={(v) => set({ edge: v })} options={[{ id: 'left', label: 'Left' }, { id: 'right', label: 'Right' }]} />
                  </Row>
                  <Row col label="Width" value={`${s.width} pt`}>
                    <Slider value={s.width} min={280} max={420} step={4} onCommit={(v) => set({ width: v })} />
                  </Row>
                  <Row label="Open with" sub={hover ? 'Resting at the edge opens Glide' : 'Click the pill at the edge'}>
                    <Segmented small value={hover ? 'hover' : 'click'} onChange={(v) => set({ openOn: v })} options={[{ id: 'click', label: 'Click' }, { id: 'hover', label: 'Hover' }]} />
                  </Row>
                  {hover && (
                    <>
                      <Row col label="Reveal delay" value={s.hoverDelay ? `${s.hoverDelay} ms` : 'Instant'}>
                        <Slider value={s.hoverDelay} min={0} max={500} step={10} onCommit={(v) => set({ hoverDelay: v })} />
                      </Row>
                      <Row label="Trigger area" sub="Middle avoids scrollbar corners">
                        <Segmented small value={s.triggerZone} onChange={(v) => set({ triggerZone: v })} options={[{ id: 'full', label: 'Whole edge' }, { id: 'middle', label: 'Middle' }]} />
                      </Row>
                      <Row label="Edge handle" sub="A soft pill marks the spot"><Switch on={s.showHandle} onChange={(v) => set({ showHandle: v })} /></Row>
                    </>
                  )}
                  <Row label="Open while dragging files" sub={hover ? 'Drag to the edge to drop on the Shelf' : 'Drag onto the pill to drop on the Shelf'}><Switch on={s.dragOpens} onChange={(v) => set({ dragOpens: v })} /></Row>
                  <Row label="Pause in fullscreen apps" sub="Games, videos and presentations"><Switch on={s.pauseInFullscreen} onChange={(v) => set({ pauseInFullscreen: v })} /></Row>
                </Group>

                <Label>System</Label>
                <Group>
                  <Row label="Launch at login" sub={packaged ? 'Glide starts quietly with Windows' : 'Available in the installed app'}><Switch on={s.launchAtLogin} onChange={(v) => set({ launchAtLogin: v })} /></Row>
                  <Row label="Hide from screen captures" sub="Keeps Glide out of screenshots and recordings"><Switch on={s.hideFromCapture} onChange={(v) => set({ hideFromCapture: v })} /></Row>
                  <Row label="Restart Glide" click onClick={() => glide.send('app:relaunch')}><Icon name="restart" size={16} className="chev" /></Row>
                  <Row label="Quit Glide" click onClick={() => glide.send('app:quit')}><Icon name="power" size={16} style={{ color: '#ff6b5e' }} /></Row>
                </Group>

                <div className="sgroup" style={{ marginTop: 22 }}>
                  <div className="about">
                    <img className="app-mark" src="./icon.png" alt="" />
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 15, letterSpacing: '-0.015em' }}>Glide</div>
                      <div style={{ color: 'var(--text-3)', fontSize: 11, marginTop: 3 }}>Version {version}</div>
                    </div>
                  </div>
                </div>
              </>
            )}

            {page === 'appearance' && (
              <>
                <Label first>Appearance</Label>
                <Group>
                  <Row label="Theme">
                    <Segmented small value={s.theme} onChange={(v) => set({ theme: v })} options={[{ id: 'dark', label: 'Dark' }, { id: 'light', label: 'Light' }, { id: 'auto', label: 'Auto' }]} />
                  </Row>
                  {s.theme !== 'light' && (
                    <Row label="Tone" sub={(s.tone || 'midnight') === 'midnight' ? 'Neutral graphite that floats over any app' : 'Lighter, see-through grey glass'}>
                      <Segmented small value={s.tone || 'midnight'} onChange={(v) => set({ tone: v })} options={[{ id: 'midnight', label: 'Graphite' }, { id: 'smoke', label: 'Smoke' }]} />
                    </Row>
                  )}
                  <Row col label="Accent">
                    <div className="swatches">
                      {Object.entries(ACCENTS).map(([k, c]) => (
                        <motion.button
                          key={k} className={'sw' + ((s.accent || 'mono') === k ? ' on' : '')}
                          style={{ background: k === 'mono' ? 'linear-gradient(135deg, #f2f2f4 50%, #1c1c1e 50%)' : c }}
                          whileHover={{ scale: 1.15 }} whileTap={{ scale: 0.9 }} transition={BOUNCE}
                          onClick={() => set({ accent: k })} aria-label={k === 'mono' ? 'Monochrome' : k} title={k === 'mono' ? 'Monochrome' : k}
                        />
                      ))}
                    </div>
                  </Row>
                  <Row label="Material" sub={s.glass === 'live' ? 'Frosted glass that follows what’s behind it' : s.glass === 'frozen' ? 'Glass captured once each time it opens' : 'Opaque, lightest on resources'}>
                    <Segmented small value={s.glass} onChange={(v) => set({ glass: v })} options={[{ id: 'live', label: 'Live' }, { id: 'frozen', label: 'Frozen' }, { id: 'solid', label: 'Solid' }]} />
                  </Row>
                  {s.glass !== 'solid' && (
                    <Row col label="Glass density" value={`${Math.round(s.glassTint * 100)}%`}>
                      <Slider value={s.glassTint} min={0.15} max={0.85} step={0.01} onChange={(v) => app.set((x) => ({ settings: { ...x.settings, glassTint: v } }))} onCommit={(v) => set({ glassTint: v })} />
                    </Row>
                  )}
                  <Row label="24-hour clock"><Switch on={!s.hour12} onChange={(v) => set({ hour12: !v })} /></Row>
                  <Row label="Show seconds"><Switch on={s.clockSeconds} onChange={(v) => set({ clockSeconds: v })} /></Row>
                  <Row label="Reduce motion" sub="Simple fades instead of springs"><Switch on={s.reduceMotion} onChange={(v) => set({ reduceMotion: v })} /></Row>
                </Group>

                <Label>Sections</Label>
                <Group>
                  {s.tabs.map((t, i) => (
                    <Row key={t.id} label={TAB_LABELS[t.id]}>
                      <div style={{ display: 'flex', gap: 2 }}>
                        <button className="act" disabled={i === 0} style={{ opacity: i === 0 ? 0.3 : 1 }} onClick={() => set({ tabs: move(s.tabs, i, -1) })} aria-label="Move up"><Icon name="chevUp" size={14} /></button>
                        <button className="act" disabled={i === s.tabs.length - 1} style={{ opacity: i === s.tabs.length - 1 ? 0.3 : 1 }} onClick={() => set({ tabs: move(s.tabs, i, 1) })} aria-label="Move down"><Icon name="chevDown" size={14} /></button>
                      </div>
                      <Switch on={t.on} onChange={(v) => set({ tabs: s.tabs.map((x) => (x.id === t.id ? { ...x, on: v } : x)) })} />
                    </Row>
                  ))}
                  <Row label="Now Playing" sub="Whatever’s playing — Spotify, browser, anything"><Switch on={s.showMedia} onChange={(v) => set({ showMedia: v })} /></Row>
                </Group>
              </>
            )}

            {page === 'timer' && (
              <TimerSettings tm={tm} set={set} />
            )}

            {page === 'todo' && (
              <DailyExportSettings s={s} set={set} />
            )}

            {page === 'focus' && (
              <FocusSettings focus={focus} />
            )}

            {page === 'calendar' && (
              <CalendarSettings cal={calendar} todo={todo} />
            )}

            {page === 'tools' && (
              <>
                <Label first>Tools</Label>
                <ToolsEditor tools={s.tools} set={set} />
                <Foot>Each tool presses a shortcut (like a screenshot tool's hotkey), opens an app or file, or opens a website.</Foot>

                <Label>Shortcuts</Label>
                <Group>
                  <HotkeyRow label="Show or hide Glide" k="toggle" s={s} status={hotkeys.toggle} set={set} />
                  <HotkeyRow label="Search clipboard" k="clipboard" s={s} status={hotkeys.clipboard} set={set} />
                  <HotkeyRow label="Open Todo" k="todo" s={s} status={hotkeys.todo} set={set} />
                </Group>
                <Foot>Click a shortcut, then press the new keys. Backspace clears it.</Foot>
              </>
            )}

            {page === 'clipboard' && (
              <>
                <Label first>Clipboard</Label>
                <Group>
                  <Row label="Keep clipboard history"><Switch on={s.clipboard.enabled} onChange={(v) => set({ clipboard: { ...s.clipboard, enabled: v } })} /></Row>
                  <Row label="Click pastes into your app" sub="Shift-click always just copies"><Switch on={s.clipboard.pasteOnClick} onChange={(v) => set({ clipboard: { ...s.clipboard, pasteOnClick: v } })} /></Row>
                  <Row label="Skip passwords" sub="Ignore copies marked private by password managers"><Switch on={s.clipboard.skipSensitive} onChange={(v) => set({ clipboard: { ...s.clipboard, skipSensitive: v } })} /></Row>
                  <Row label="Remember">
                    <Segmented small value={String(s.clipboard.limit)} onChange={(v) => set({ clipboard: { ...s.clipboard, limit: Number(v) } })} options={[{ id: '100', label: '100' }, { id: '300', label: '300' }, { id: '1000', label: '1000' }]} />
                  </Row>
                  <Row label="Keep for" sub="Older items delete themselves. Pinned items stay">
                    <Segmented small value={String(s.clipboard.days ?? 3)} onChange={(v) => set({ clipboard: { ...s.clipboard, days: Number(v) } })} options={[{ id: '1', label: '1d' }, { id: '3', label: '3d' }, { id: '7', label: '7d' }, { id: '0', label: 'All' }]} />
                  </Row>
                  <Row label="Clear history" sub="Pinned items stay">
                    <AnimatePresence mode="popLayout" initial={false}>
                      {confirmClear ? (
                        <motion.div key="c" style={{ display: 'flex' }} initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }} transition={SNAPPY}>
                          <button className="pill-btn" onClick={() => setConfirmClear(false)}>Cancel</button>
                          <button className="pill-btn danger" style={{ color: '#ff6b5e' }} onClick={() => { glide.send('clip:clear'); setConfirmClear(false); }}>Clear</button>
                        </motion.div>
                      ) : (
                        <motion.button key="b" className="pill-btn danger" initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }} transition={SNAPPY} onClick={() => setConfirmClear(true)}>Clear…</motion.button>
                      )}
                    </AnimatePresence>
                  </Row>
                </Group>
                <Foot>Clipboard history is stored locally on this PC and never leaves it.</Foot>
              </>
            )}

            {page === 'captures' && (
              <>
                <Label first>Captures</Label>
                <Group>
                  <Row label="Source">
                    <Segmented small value={s.captures.source} onChange={(v) => set({ captures: { ...s.captures, source: v } })} options={[{ id: 'sharpshot', label: 'SharpShot' }, { id: 'folder', label: 'Folder' }]} />
                  </Row>
                  {s.captures.source === 'folder' && (
                    <Row col label="Folder"><PathField value={s.captures.folder} placeholder="Choose a folder" pick="pick:folder" onChange={(v) => set({ captures: { ...s.captures, folder: v } })} /></Row>
                  )}
                  <Row col label="SharpShot Studio app">
                    <PathField value={s.captures.sharpshotExe} placeholder="Path to SharpShot Studio.exe" pick="pick:file" onChange={(v) => set({ captures: { ...s.captures, sharpshotExe: v } })} />
                  </Row>
                </Group>
              </>
            )}
          </motion.div>
        </AnimatePresence>
      </div>
    </>
  );
});

// ───────────────────────── Timer settings + sounds ─────────────────────────
// Type any number of minutes (1–600); the slider below is just a quick shortcut.
function MinutesField({ value, onCommit, min = 1, max = 600 }) {
  const [text, setText] = useState(String(value));
  useEffect(() => { setText(String(value)); }, [value]);
  const commit = () => {
    const n = Math.round(Number(text));
    if (!Number.isFinite(n) || n < min) { setText(String(value)); return; }
    const v = Math.min(max, n);
    setText(String(v));
    if (v !== value) onCommit(v);
  };
  return (
    <span className="min-field" onClick={(e) => e.stopPropagation()}>
      <input
        type="text" inputMode="numeric" value={text} aria-label="Minutes"
        onChange={(e) => setText(e.target.value.replace(/[^0-9]/g, '').slice(0, 3))}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setText(String(value)); e.currentTarget.blur(); } }}
      />
      min
    </span>
  );
}
function TimerSettings({ tm, set }) {
  const snd = tm.sounds || {};
  const patchTimer = (patch) => set({ timer: { ...tm, ...patch } });
  const patchSounds = (patch) => patchTimer({ sounds: { ...snd, ...patch } });
  const volume = Number.isFinite(Number(snd.volume)) ? Number(snd.volume) : 0.8;
  const enabled = snd.enabled !== false;
  const preview = (file) => playSoundFile(file, volume);

  return (
    <>
      <Label first>Durations</Label>
      <Group>
        <Row col label="Focus length" value={<MinutesField value={tm.focus ?? 25} onCommit={(v) => patchTimer({ focus: v })} />}>
          <Slider value={Math.min(180, tm.focus ?? 25)} min={5} max={180} step={5} onCommit={(v) => patchTimer({ focus: v })} />
        </Row>
        <Row col label="Short break" value={<MinutesField value={tm.shortBreak ?? 5} onCommit={(v) => patchTimer({ shortBreak: v })} />}>
          <Slider value={Math.min(60, tm.shortBreak ?? 5)} min={1} max={60} step={1} onCommit={(v) => patchTimer({ shortBreak: v })} />
        </Row>
        <Row col label="Long break" value={<MinutesField value={tm.longBreak ?? 15} onCommit={(v) => patchTimer({ longBreak: v })} />}>
          <Slider value={Math.min(120, tm.longBreak ?? 15)} min={5} max={120} step={5} onCommit={(v) => patchTimer({ longBreak: v })} />
        </Row>
        <Row col label="Long break every" value={`${tm.longEvery ?? 4} focus`}>
          <Slider value={tm.longEvery ?? 4} min={2} max={8} step={1} onCommit={(v) => patchTimer({ longEvery: v })} />
        </Row>
        <Row label="Auto-start next phase" sub="Breaks and focus run one after another">
          <Switch on={!!tm.autoStart} onChange={(v) => patchTimer({ autoStart: v })} />
        </Row>
        <Row label="Stopwatch hundredths" sub="Show centiseconds on the stopwatch">
          <Switch on={tm.centis !== false} onChange={(v) => patchTimer({ centis: v })} />
        </Row>
      </Group>

      <Label>Sounds</Label>
      <Group>
        <Row label="Play sounds" sub="Chimes and alerts when timers finish">
          <Switch on={enabled} onChange={(v) => patchSounds({ enabled: v })} />
        </Row>
        <Row col label="Volume" value={`${Math.round(volume * 100)}%`}>
          <Slider value={volume} min={0} max={1} step={0.05} onCommit={(v) => patchSounds({ volume: v })} />
        </Row>
      </Group>
      <div className={enabled ? '' : 'sounds-off'}>
        <Group>
          <SoundRow label="Focus complete" sub="When a Pomodoro focus phase ends" value={snd.focusDone ?? 'chimes'} onChange={(v) => patchSounds({ focusDone: v })} onPreview={preview} volume={volume} />
          <SoundRow label="Break over" sub="When a short or long break ends" value={snd.breakDone ?? 'crystal'} onChange={(v) => patchSounds({ breakDone: v })} onPreview={preview} volume={volume} />
          <SoundRow label="Stopwatch finished" sub="When you press Finish on the stopwatch" value={snd.stopwatchDone ?? 'beep'} onChange={(v) => patchSounds({ stopwatchDone: v })} onPreview={preview} volume={volume} />
          <SoundRow label="Task completed" sub="When you check a task off your Todo list" value={snd.taskDone ?? 'check'} options={TASK_SOUNDS} onChange={(v) => patchSounds({ taskDone: v })} onPreview={preview} volume={volume} />
        </Group>
        <Label>Stopwatch chime</Label>
        <Group>
          <Row label="Repeat chime every" sub="A gentle reminder while the stopwatch runs">
            <Select
              className="sound-select" ariaLabel="Stopwatch chime interval"
              value={String(tm.chimeMin ?? 0)}
              options={[{ value: '0', label: 'Off' }, { value: '5', label: '5 min' }, { value: '10', label: '10 min' }, { value: '15', label: '15 min' }, { value: '30', label: '30 min' }, { value: '60', label: '60 min' }]}
              onChange={(v) => patchTimer({ chimeMin: Number(v) })}
            />
          </Row>
          {(tm.chimeMin ?? 0) > 0 && (
            <SoundRow label="Chime sound" sub={`Plays every ${tm.chimeMin} minutes while running`} value={snd.chimeSound ?? 'beep'} onChange={(v) => patchSounds({ chimeSound: v })} onPreview={preview} volume={volume} />
          )}
        </Group>
      </div>
      <Foot>Sounds play even when the sidebar is closed. The edge pill shows neutral when stopped, your accent while running, and green when finished.</Foot>
    </>
  );
}

function SoundRow({ label, sub, value, onChange, onPreview, volume, options = SOUNDS }) {
  return (
    <Row label={label} sub={sub}>
      <div className="sound-ctl">
        <Select
          className="sound-select" ariaLabel={label}
          value={value}
          options={[...options.map((x) => ({ value: x.id, label: x.label })), { value: 'none', label: 'None' }]}
          onChange={(v) => { onChange(v); if (v !== 'none') onPreview(v); }}
        />
        <button className="act sound-play" title="Preview" aria-label={`Preview ${label}`} disabled={value === 'none'} onClick={() => onPreview(value)}>
          <Icon name="play" size={13} weight="fill" />
        </button>
      </div>
    </Row>
  );
}

// ───────────────────────── Todo / Daily Markdown export ─────────────────────────
function DailyExportSettings({ s, set }) {
  const cfg = s.dailyExport || { folder: '', auto: false, time: '23:00' };
  const [info, setInfo] = useState(null);
  const [busy, setBusy] = useState(false);

  const refreshInfo = () => { glide.invoke('todo:exportInfo').then((r) => r && setInfo(r)).catch(() => {}); };
  useEffect(() => { refreshInfo(); }, [cfg.folder]);

  const patch = (p) => set({ dailyExport: { ...cfg, ...p } });
  const chooseFolder = async () => {
    const f = await glide.invoke('pick:folder');
    if (f) patch({ folder: f });
  };
  const runNow = async () => {
    setBusy(true);
    try {
      await glide.invoke('todo:exportDay');
      refreshInfo();
    } finally { setBusy(false); }
  };

  const effectiveFolder = cfg.folder || (info && info.defaultFolder) || 'Documents\\Glide Daily Logs';
  const last = info && info.lastExport;

  return (
    <>
      <Label first>Daily Markdown export</Label>
      <Group>
        <Row col label="Target folder">
          <div className="daily-folder-row">
            <span className="daily-folder-path" title={effectiveFolder}>
              {effectiveFolder}{!cfg.folder ? ' (default)' : ''}
            </span>
          </div>
          <div className="daily-folder-acts">
            <button className="pill-btn primary" onClick={chooseFolder}><Icon name="folder" size={12} />Choose…</button>
            <button className="pill-btn" onClick={() => glide.send('open:path', effectiveFolder)}><Icon name="open" size={12} />Open</button>
            {cfg.folder && <button className="pill-btn" onClick={() => patch({ folder: '' })}>Reset</button>}
          </div>
        </Row>
        <Row label="Automatic daily export" sub="Write today's Markdown log once per day">
          <Switch on={!!cfg.auto} onChange={(v) => patch({ auto: v })} />
        </Row>
        <Row label="Export time" sub={cfg.auto ? 'Runs automatically at this local time' : 'Enable automatic export above to schedule'}>
          <input
            className="field daily-time"
            type="time"
            aria-label="Daily export time"
            value={cfg.time || '23:00'}
            style={{ opacity: cfg.auto ? 1 : 0.5 }}
            onChange={(e) => e.target.value && patch({ time: e.target.value })}
          />
        </Row>
        <Row
          label="Export today now"
          sub={last ? `Last saved ${last.day}.md · ${new Date(last.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'Creates or updates today’s YYYY-MM-DD.md'}
        >
          <button className="pill-btn primary" disabled={busy} onClick={runNow} style={{ opacity: busy ? 0.5 : 1 }}>
            <Icon name="download" size={12} />{busy ? 'Saving…' : 'Export'}
          </button>
        </Row>
      </Group>
      <Foot>Saves a structured YYYY-MM-DD.md file with YAML frontmatter plus completed, overdue, open, and deleted tasks — including notes, subtasks, and focus time — ready for AI journaling and productivity analysis.</Foot>
    </>
  );
}

// ───────────────────────── Focus settings ─────────────────────────
function FocusSettings({ focus }) {
  const tasks = (focus && focus.tasks) || [];
  const sessions = (focus && focus.sessions) || [];
  const totalFor = (id) => sessions.filter((x) => x.taskId === id).reduce((a, x) => a + (Number(x.seconds) || 0), 0);
  const fmt = (sec) => {
    const m = Math.round(sec / 60);
    if (m < 60) return `${m}m`;
    return `${Math.floor(m / 60)}h ${m % 60}m`;
  };
  const allSeconds = sessions.reduce((a, x) => a + (Number(x.seconds) || 0), 0);
  const active = focus && focus.activeTaskId ? tasks.find((t) => t.id === focus.activeTaskId) : null;
  const tracked = tasks.filter((t) => totalFor(t.id) > 0).sort((a, b) => totalFor(b.id) - totalFor(a.id)).slice(0, 5);

  return (
    <>
      <Label first>Focus tracking</Label>
      <Group>
        <Row label="Active task" sub={active ? active.text : 'None selected — pick one from the Timer tab'}>
          <span className="row-val">{tasks.length} task{tasks.length === 1 ? '' : 's'}</span>
        </Row>
        <Row label="Time tracked" sub="All focus phases and stopwatch time across tasks">
          <span className="row-val">{fmt(allSeconds)}</span>
        </Row>
        {tracked.map((t) => (
          <Row key={t.id} label={t.text} sub={t.listName + (t.recurringId ? ' · Recurring' : '')}>
            <span className="row-val">{fmt(totalFor(t.id))}</span>
          </Row>
        ))}
      </Group>
      <Foot>Pick the task you are working on from the Timer tab. Focus phases and running stopwatch time are saved to that task by day; breaks are never counted. Time spent across midnight is split between the two days.</Foot>

      <Label>Recurring tasks</Label>
      <Group>
        <Row label="Manage schedules in Todo" sub="Open the Todo tab and press the repeat button to add, edit or remove recurring tasks">
          <button className="pill-btn primary" onClick={() => { app.set({ view: 'home', tab: 'notes' }); glide.send('panel:tab', 'notes'); }}>Open Todo</button>
        </Row>
      </Group>
      <Foot>Recurring occurrences appear in your Todo list once per due day. Focus time adds up under the same task across days, and the selected focus task stays remembered when tomorrow's occurrence arrives.</Foot>
    </>
  );
}

function move(arr, i, d) {
  const a = arr.slice(); const j = i + d;
  if (j < 0 || j >= a.length) return a;
  [a[i], a[j]] = [a[j], a[i]];
  return a;
}

const Label = ({ children, first }) => <div className="sgroup-label" style={first ? { marginTop: 8 } : undefined}>{children}</div>;
const Group = ({ children }) => <div className="sgroup">{children}</div>;
const Foot = ({ children }) => <div className="sgroup-foot">{children}</div>;

function Row({ label, sub, value, children, col, click, onClick }) {
  if (col) {
    return (
      <div className="row col">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <div className="row-label">{label}</div>
          {value && <div className="row-val">{value}</div>}
        </div>
        {children}
      </div>
    );
  }
  const Tag = click ? 'button' : 'div';
  return (
    <Tag className={'row' + (click ? ' click' : '')} onClick={onClick}>
      <div className="row-main">
        <div className="row-label">{label}</div>
        {sub && <div className="row-sub">{sub}</div>}
      </div>
      {children}
    </Tag>
  );
}

function HotkeyRow({ label, k, s, status, set }) {
  const sub = status === 'taken' ? <span className="status taken"><i />In use by another app</span> : status === 'ok' ? <span className="status ok"><i />Active</span> : status === 'off' ? 'Off' : null;
  return <Row label={label} sub={sub}><Recorder value={s.hotkeys[k]} onChange={(v) => set({ hotkeys: { ...s.hotkeys, [k]: v } })} /></Row>;
}

function PathField({ value, placeholder, pick, onChange }) {
  const [v, setV] = useState(value || '');
  return (
    <div style={{ display: 'flex', gap: 6 }}>
      <input className="field" value={v} placeholder={placeholder} spellCheck={false} onChange={(e) => setV(e.target.value)} onBlur={() => v !== value && onChange(v)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
      <Glass className="pill-btn" style={{ height: 34, flex: 'none', borderRadius: 10 }} onClick={async () => { const p = await glide.invoke(pick); if (p) { setV(p); onChange(p); } }}>Choose…</Glass>
    </div>
  );
}

// ───────────────────────── Tools editor ─────────────────────────
const ICON_CHOICES = ['todo', 'scan', 'selection', 'crop', 'camera', 'record', 'video', 'clapper', 'monitor', 'mic', 'sparkles', 'wand', 'bot', 'brain', 'message', 'terminal', 'code', 'globe', 'folder', 'app', 'zap', 'rocket', 'music', 'palette', 'timer', 'search', 'languages', 'calculator', 'image', 'command', 'star', 'heart', 'gamepad'];

function ToolsEditor({ tools, set }) {
  const [open, setOpen] = useState(null);
  const update = (id, patch) => set({ tools: tools.map((t) => (t.id === id ? { ...t, ...patch } : t)) });
  const add = () => {
    const id = 't' + Math.random().toString(36).slice(2, 8);
    set({ tools: [...tools, { id, name: 'New tool', icon: 'zap', action: { type: 'keys', keys: '' } }] });
    setOpen(id);
  };
  return (
    <div className="sgroup">
      {tools.map((t, i) => {
        const isOpen = open === t.id;
        return (
          <div key={t.id} className="row col" style={{ padding: 0, gap: 0 }}>
            <button className="row click" onClick={() => setOpen(isOpen ? null : t.id)}>
              <span className="lead gl" style={{ borderRadius: '50%', color: 'var(--text)' }}><ToolIcon name={t.icon} size={17} /></span>
              <div className="row-main">
                <div className="row-label">{t.name}</div>
                <div className="row-sub">{describe(t.action)}</div>
              </div>
              <motion.span className="chev" style={{ display: 'grid' }} animate={{ rotate: isOpen ? 90 : 0 }} transition={BOUNCE}><Icon name="chevRight" size={14} /></motion.span>
            </button>
            <AnimatePresence initial={false}>
              {isOpen && (
                <motion.div style={{ overflow: 'hidden' }} initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ type: 'spring', stiffness: 380, damping: 34 }}>
                  <ToolForm t={t} i={i} count={tools.length} update={(p) => update(t.id, p)} moveBy={(d) => set({ tools: move(tools, i, d) })} remove={() => { set({ tools: tools.filter((x) => x.id !== t.id) }); setOpen(null); }} />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        );
      })}
      {tools.length < 8 && (
        <button className="row click" onClick={add} style={{ color: 'var(--accent)' }}>
          <span className="lead" style={{ borderRadius: '50%', color: 'var(--accent)', background: 'rgba(var(--accent-rgb), .14)', boxShadow: 'none' }}><Icon name="plus" size={16} /></span>
          <div className="row-main"><div className="row-label">Add tool</div></div>
        </button>
      )}
    </div>
  );
}

function describe(a = {}) {
  if (a.type === 'keys') return a.keys ? `Presses ${a.keys.replace(/\+/g, ' + ')}` : 'No shortcut yet';
  if (a.type === 'open') return a.target ? `Opens ${a.target.split(/[\\/]/).pop()}` : 'Nothing to open yet';
  if (a.type === 'url') return a.target ? `Opens ${a.target.replace(/^https?:\/\//, '')}` : 'No website yet';
  return '';
}

function ToolForm({ t, i, count, update, moveBy, remove }) {
  const a = t.action || { type: 'keys' };
  const [name, setName] = useState(t.name);
  const [keys, setKeys] = useState(a.keys || '');
  const [target, setTarget] = useState(a.target || '');
  return (
    <div style={{ padding: '2px 14px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <input className="field" value={name} maxLength={18} placeholder="Name" onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== t.name && update({ name: name.trim() })} />
      <Segmented small value={a.type} onChange={(type) => update({ action: { ...a, type } })} options={[{ id: 'keys', label: 'Shortcut' }, { id: 'open', label: 'App or file' }, { id: 'url', label: 'Website' }]} />
      {a.type === 'keys' && (
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input className="field" value={keys} placeholder="e.g. Win+Shift+D" spellCheck={false} onChange={(e) => setKeys(e.target.value)} onBlur={() => keys !== a.keys && update({ action: { ...a, keys: keys.trim() } })} />
          <Recorder forSend value="" placeholder="Record" allowClear={false} onChange={(v) => { setKeys(v); update({ action: { ...a, keys: v } }); }} />
        </div>
      )}
      {a.type === 'open' && <PathField value={a.target} placeholder="C:\\Path\\To\\App.exe" pick="pick:file" onChange={(v) => update({ action: { ...a, target: v } })} />}
      {a.type === 'url' && <input className="field" value={target} placeholder="https://…" spellCheck={false} onChange={(e) => setTarget(e.target.value)} onBlur={() => target !== a.target && update({ action: { ...a, target: target.trim() } })} />}
      <div className="icon-grid">
        {ICON_CHOICES.filter((k) => TOOL_ICONS[k]).map((k) => (
          <button key={k} className={t.icon === k ? 'on' : ''} onClick={() => update({ icon: k })} aria-label={k}><ToolIcon name={k} size={17} /></button>
        ))}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex' }}>
          <button className="pill-btn" disabled={i === 0} style={{ opacity: i === 0 ? 0.35 : 1 }} onClick={() => moveBy(-1)}><Icon name="chevUp" size={13} /> Up</button>
          <button className="pill-btn" disabled={i === count - 1} style={{ opacity: i === count - 1 ? 0.35 : 1 }} onClick={() => moveBy(1)}><Icon name="chevDown" size={13} /> Down</button>
        </div>
        <button className="pill-btn danger" onClick={remove}><Icon name="trash" size={13} /> Remove</button>
      </div>
    </div>
  );
}
