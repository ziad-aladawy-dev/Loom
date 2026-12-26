// Pomodoro + stopwatch, authoritative in the main process so it keeps running while the
// sidebar is closed. State is timestamp-based and persisted, so a running timer survives restarts.
const { JsonFile } = require('./store');

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function defaultState() {
  return {
    mode: 'pomodoro', phase: 'focus', running: false, elapsed: 0, startedAt: null, rounds: 0, laps: [],
    finished: false, flashUntil: 0, doneAt: 0, taskId: null, focusStartedAt: null, chimeCount: 0,
  };
}

function normalize(s) {
  const d = defaultState();
  if (!s || typeof s !== 'object') return d;
  const running = !!s.running;
  return {
    mode: s.mode === 'stopwatch' ? 'stopwatch' : 'pomodoro',
    phase: ['focus', 'short', 'long'].includes(s.phase) ? s.phase : 'focus',
    running,
    elapsed: Math.max(0, Number(s.elapsed) || 0),
    startedAt: running && Number(s.startedAt) ? Number(s.startedAt) : null,
    rounds: Math.max(0, Math.floor(Number(s.rounds) || 0)),
    laps: Array.isArray(s.laps) ? s.laps.map((x) => Math.max(0, Number(x) || 0)).slice(0, 60) : [],
    finished: !!s.finished,
    flashUntil: Math.max(0, Number(s.flashUntil) || 0),
    doneAt: Math.max(0, Number(s.doneAt) || 0),
    taskId: s.taskId ? String(s.taskId) : null,
    focusStartedAt: running && s.focusStartedAt && Number(s.focusStartedAt) ? Number(s.focusStartedAt) : null,
    chimeCount: Math.max(0, Math.floor(Number(s.chimeCount) || 0)),
  };
}

class Timer {
  constructor({ file, getSettings, onChange, onComplete, onSound, onFocus }) {
    this.store = new JsonFile(file, defaultState());
    this.store.data = normalize(this.store.data);
    this.state = this.store.data;
    this.getSettings = getSettings;
    this.onChange = onChange || (() => {});
    this.onComplete = onComplete || (() => {});
    this.onSound = onSound || (() => {});
    this.onFocus = onFocus || (() => {});
    this.interval = null;
  }

  settings() {
    const t = (this.getSettings() && this.getSettings().timer) || {};
    const mins = (v, fb, lo, hi) => clamp(Number.isFinite(Number(v)) ? Number(v) : fb, lo, hi) * 60000;
    return {
      focus: mins(t.focus, 25, 1, 600),
      short: mins(t.shortBreak, 5, 1, 600),
      long: mins(t.longBreak, 15, 1, 600),
      longEvery: clamp(Math.round(Number(t.longEvery) || 4), 1, 12),
      autoStart: !!t.autoStart,
      chimeMin: clamp(Number(t.chimeMin) || 0, 0, 180),
    };
  }

  phaseMs(phase, cfg = this.settings()) {
    return phase === 'focus' ? cfg.focus : phase === 'short' ? cfg.short : cfg.long;
  }

  elapsedAt(now = Date.now()) {
    return this.state.elapsed + (this.state.running && this.state.startedAt ? Math.max(0, now - this.state.startedAt) : 0);
  }

  countsFocus() {
    const s = this.state;
    return s.mode === 'stopwatch' || (s.mode === 'pomodoro' && s.phase === 'focus');
  }

  flushFocus(now, completed, restart = false) {
    const s = this.state;
    if (s.taskId && s.focusStartedAt) {
      const start = s.focusStartedAt;
      const end = Math.max(start, now);
      if (end > start) {
        try {
          this.onFocus({ taskId: s.taskId, mode: s.mode, phase: s.phase, startedAt: start, endedAt: end, completed: !!completed });
        } catch { /* keep timing */ }
      }
    }
    s.focusStartedAt = restart && s.running && s.taskId && this.countsFocus() ? now : null;
  }

  snapshot(now = Date.now()) {
    const s = this.state;
    const elapsed = this.elapsedAt(now);
    const flashing = !!(s.running && s.flashUntil && now < s.flashUntil);
    const status = flashing ? 'finished' : s.running ? 'running' : s.finished ? 'finished' : 'stopped';
    if (s.mode === 'pomodoro') {
      const cfg = this.settings();
      const duration = this.phaseMs(s.phase, cfg);
      const clamped = Math.min(elapsed, duration);
      return {
        mode: 'pomodoro', phase: s.phase, running: s.running, status, finished: s.finished || flashing, doneAt: s.doneAt, taskId: s.taskId,
        elapsed: clamped, duration, remaining: Math.max(0, duration - clamped),
        progress: flashing ? 1 : duration ? clamped / duration : 0,
        rounds: s.rounds, longEvery: cfg.longEvery, chimeMin: cfg.chimeMin, laps: [],
      };
    }
    return {
      mode: 'stopwatch', phase: null, running: s.running, status, finished: s.finished, doneAt: s.doneAt, taskId: s.taskId,
      elapsed, duration: 0, remaining: 0,
      // no end time for a stopwatch: sweep once per minute on the edge handle
      progress: (elapsed % 60000) / 60000,
      rounds: 0, longEvery: 4, chimeMin: this.settings().chimeMin, laps: s.laps.slice(),
    };
  }

  emit(save = false) {
    if (save) this.store.save(140);
    this.onChange(this.snapshot());
  }

  advance(now, completed) {
    const s = this.state;
    const cfg = this.settings();
    let overflow = 0;
    const prev = s.phase;
    if (s.mode === 'pomodoro') {
      const elapsed = this.elapsedAt(now);
      const dur = this.phaseMs(prev, cfg);
      if (prev === 'focus') {
        overflow = Math.max(0, elapsed - dur);
        if (s.focusStartedAt) this.flushFocus(now - overflow, completed, false);
        if (completed) s.rounds += 1;
        s.phase = completed && s.rounds % cfg.longEvery === 0 ? 'long' : 'short';
      } else {
        s.phase = 'focus';
      }
      s.elapsed = 0;
      s.finished = completed;
      s.doneAt = completed ? now : 0;
      if (cfg.autoStart && s.running) {
        s.running = true;
        s.startedAt = now - overflow;
        s.flashUntil = completed ? now + 1100 : 0;
      } else {
        s.running = false;
        s.startedAt = null;
        s.flashUntil = 0;
      }
      s.focusStartedAt = s.running && s.taskId && s.phase === 'focus' ? s.startedAt : null;
      return prev;
    }
    s.elapsed = 0;
    s.startedAt = s.running ? now : null;
    return null;
  }

  tick(now = Date.now()) {
    if (!this.state.running) return false;
    if (this.state.mode === 'stopwatch') {
      const s = this.state;
      const min = this.settings().chimeMin;
      if (min > 0) {
        const count = Math.floor(this.elapsedAt(now) / (min * 60000));
        let changed = false;
        while (s.chimeCount < count && s.chimeCount < 100000) {
          s.chimeCount++;
          changed = true;
          try { this.onSound('stopwatchChime'); } catch { /* */ }
        }
        if (changed) this.store.save(120);
        return changed;
      }
      return false;
    }
    let changed = false;
    for (let guard = 0; guard < 100; guard++) {
      if (!this.state.running || this.state.mode !== 'pomodoro') break;
      const cfg = this.settings();
      const dur = this.phaseMs(this.state.phase, cfg);
      if (this.elapsedAt(now) < dur) break;
      const from = this.state.phase;
      this.advance(now, true);
      const to = this.state.phase;
      changed = true;
      try {
        if (from === 'focus') this.onSound('focusDone');
        else this.onSound('breakDone');
      } catch { /* */ }
      this.onComplete(this.snapshot(now), from, to);
    }
    if (changed) this.store.save(120);
    return changed;
  }

  start(now = Date.now()) {
    if (this.state.running) return;
    this.tick(now);
    const s = this.state;
    s.running = true;
    s.startedAt = now;
    s.finished = false;
    s.flashUntil = 0;
    s.doneAt = 0;
    if (s.taskId && this.countsFocus()) s.focusStartedAt = now;
  }

  pause(now = Date.now()) {
    if (!this.state.running) return;
    this.tick(now);
    const s = this.state;
    if (s.running) {
      s.elapsed = this.elapsedAt(now);
      s.running = false;
      s.startedAt = null;
      s.finished = false;
      s.flashUntil = 0;
      this.flushFocus(now, false, false);
    }
  }

  command(cmd, payload) {
    const now = Date.now();
    const s = this.state;
    this.tick(now);
    if (cmd === 'start') this.start(now);
    else if (cmd === 'pause') this.pause(now);
    else if (cmd === 'toggle') { if (s.running) this.pause(now); else this.start(now); }
    else if (cmd === 'reset') {
      if (s.running) this.flushFocus(now, false, false);
      s.running = false; s.startedAt = null; s.elapsed = 0; s.finished = false; s.flashUntil = 0; s.doneAt = 0; s.focusStartedAt = null;
      if (s.mode === 'stopwatch') { s.laps = []; s.chimeCount = 0; }
    } else if (cmd === 'skip') {
      if (s.mode === 'pomodoro') {
        const wasRunning = s.running;
        if (wasRunning) this.flushFocus(now, false, false);
        s.focusStartedAt = null;
        this.advance(now, false);
        s.elapsed = 0;
        s.running = wasRunning;
        s.startedAt = wasRunning ? now : null;
        s.finished = false;
        s.flashUntil = 0;
        s.doneAt = 0;
        s.focusStartedAt = wasRunning && s.phase === 'focus' && s.taskId ? now : null;
      }
    } else if (cmd === 'rounds') {
      if (s.mode === 'pomodoro') {
        const n = Math.max(0, Math.min(999, Math.floor(Number(payload && payload.rounds) || 0)));
        s.rounds = n;
      }
    } else if (cmd === 'resetCycle') {
      if (s.mode === 'pomodoro') {
        if (s.running) this.flushFocus(now, false, false);
        s.running = false; s.startedAt = null; s.elapsed = 0; s.finished = false; s.flashUntil = 0; s.doneAt = 0; s.focusStartedAt = null;
        s.phase = 'focus'; s.rounds = 0;
      }
    } else if (cmd === 'finish') {
      if (s.mode === 'stopwatch') {
        const elapsed = this.elapsedAt(now);
        if (s.running) this.flushFocus(now, true, false);
        s.elapsed = elapsed;
        s.running = false; s.startedAt = null; s.focusStartedAt = null;
        s.finished = elapsed > 0;
        s.flashUntil = 0;
        s.doneAt = s.finished ? now : 0;
        if (s.finished) { try { this.onSound('stopwatchDone'); } catch { /* */ } }
      }
    } else if (cmd === 'lap') {
      if (s.mode === 'stopwatch') {
        const elapsed = this.elapsedAt(now);
        if (!s.laps.length || elapsed > s.laps[s.laps.length - 1]) s.laps.push(elapsed);
        if (s.laps.length > 60) s.laps.shift();
      }
    } else if (cmd === 'mode') {
      const mode = payload && payload.mode === 'stopwatch' ? 'stopwatch' : 'pomodoro';
      if (mode !== s.mode) {
        if (s.running) this.flushFocus(now, false, false);
        s.mode = mode; s.running = false; s.startedAt = null; s.elapsed = 0;
        s.phase = 'focus'; s.rounds = 0; s.laps = []; s.finished = false; s.flashUntil = 0; s.doneAt = 0; s.focusStartedAt = null; s.chimeCount = 0;
      }
    } else if (cmd === 'task') {
      const next = payload && payload.taskId ? String(payload.taskId) : null;
      if (next !== s.taskId) {
        if (s.running) this.flushFocus(now, false, false);
        s.taskId = next;
        s.focusStartedAt = s.running && next && this.countsFocus() ? now : null;
      }
    }
    this.emit(true);
    return this.snapshot();
  }

  refresh() {
    this.tick();
    this.emit(true);
  }

  startTicking() {
    if (this.interval) return;
    this.interval = setInterval(() => {
      if (!this.state.running) return;
      this.tick();
      this.emit();
    }, 100);
  }

  stop() {
    // Preserve a running timer across restarts without double-counting the elapsed stretch.
    if (this.state.running) {
      const now = Date.now();
      this.state.elapsed = this.elapsedAt(now);
      this.state.startedAt = now;
    }
    this.store.flush();
    if (this.interval) { clearInterval(this.interval); this.interval = null; }
  }
}

module.exports = { Timer };
