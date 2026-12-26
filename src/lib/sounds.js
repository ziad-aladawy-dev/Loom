// Available reminder sounds (copied from RemindSound into src/public/sounds).
export const SOUNDS = [
  { id: 'chimes', label: 'Chimes' },
  { id: 'crystal', label: 'Crystal' },
  { id: 'beep', label: 'Beep' },
  { id: 'harp', label: 'Harp' },
  { id: 'music_box', label: 'Music box' },
  { id: 'leap', label: 'Leap' },
  { id: 'pulse', label: 'Pulse' },
  { id: 'blocks', label: 'Blocks' },
  { id: 'ladder', label: 'Ladder' },
  { id: 'lattice', label: 'Lattice' },
  { id: 'matrix', label: 'Matrix' },
  { id: 'africa', label: 'Africa' },
];

export const TASK_SOUNDS = [
  { id: 'check', label: 'Chime pop' },
  { id: 'tick', label: 'Soft tick' },
  ...SOUNDS,
];

// Web Audio playback: decodes MP3s into buffers and plays them through an AudioContext.
// Unlike HTMLAudioElement this never registers a system media session, so Windows does not
// pop up the media player overlay when a timer finishes.
let ctx = null;
let current = null;
const buffers = new Map();
const inflight = new Map();

function getCtx() {
  if (typeof window === 'undefined') return null;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  if (!ctx) ctx = new AC();
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

async function loadBuffer(file) {
  if (buffers.has(file)) return buffers.get(file);
  if (inflight.has(file)) return inflight.get(file);
  const task = (async () => {
    const c = getCtx();
    if (!c) return null;
    let data;
    const api = typeof window !== 'undefined' && window.glide;
    if (api && api.invoke) {
      data = await api.invoke('sound:data', file);
    } else {
      const res = await fetch(`./sounds/${file}.mp3`);
      if (!res.ok) throw new Error('missing sound');
      data = await res.arrayBuffer();
    }
    if (!data) return null;
    const raw = data instanceof ArrayBuffer
      ? data
      : (data.buffer ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data);
    return await new Promise((resolve, reject) => c.decodeAudioData(raw.slice(0), resolve, reject));
  })().then((buf) => {
    if (buf) buffers.set(file, buf);
    return buf;
  }).catch(() => null).finally(() => { inflight.delete(file); });
  inflight.set(file, task);
  return task;
}

export function preloadSound(file) {
  if (file && file !== 'none') loadBuffer(file).catch(() => {});
}

// Synthesized task check-off sounds: zero latency, never triggers Windows media overlay,
// and doesn't interrupt timer alarms.
function playSynthTask(kind, volume = 0.8) {
  try {
    const c = getCtx();
    if (!c) return;
    if (c.state === 'suspended') { try { c.resume(); } catch { /* */ } }
    const v = Number(volume);
    const vol = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.8;
    if (vol <= 0) return;

    const now = c.currentTime + 0.004;
    const master = c.createGain();
    master.gain.setValueAtTime(vol, now);
    master.connect(c.destination);

    // Tactile micro-pop (the physical checkmark snap)
    const popOsc = c.createOscillator();
    const popGain = c.createGain();
    popOsc.type = 'sine';
    popOsc.frequency.setValueAtTime(kind === 'tick' ? 420 : 340, now);
    popOsc.frequency.exponentialRampToValueAtTime(kind === 'tick' ? 1040 : 760, now + (kind === 'tick' ? 0.018 : 0.026));
    popGain.gain.setValueAtTime(0.0001, now);
    popGain.gain.linearRampToValueAtTime(kind === 'tick' ? 0.18 : 0.14, now + 0.004);
    popGain.gain.exponentialRampToValueAtTime(0.0001, now + (kind === 'tick' ? 0.048 : 0.044));
    popOsc.connect(popGain);
    popGain.connect(master);
    popOsc.start(now);
    popOsc.stop(now + 0.06);

    if (kind === 'tick') {
      // Tiny crisp wooden/glass overtone
      const o = c.createOscillator();
      const g = c.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(1318.5, now + 0.008);
      g.gain.setValueAtTime(0.0001, now + 0.008);
      g.gain.linearRampToValueAtTime(0.08, now + 0.013);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);
      o.connect(g);
      g.connect(master);
      o.start(now + 0.008);
      o.stop(now + 0.09);
      return;
    }

    // Warm ascending two-note chime (G5 -> C6) with gentle harmonic warmth
    const filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(3900, now);
    filter.connect(master);

    const tone = (freq, startOffset, peak, decay, overtoneMix) => {
      const t0 = now + startOffset;
      const o1 = c.createOscillator();
      const g1 = c.createGain();
      o1.type = 'sine';
      o1.frequency.setValueAtTime(freq, t0);
      g1.gain.setValueAtTime(0.0001, t0);
      g1.gain.linearRampToValueAtTime(peak, t0 + 0.0045);
      g1.gain.exponentialRampToValueAtTime(0.0001, t0 + decay);
      o1.connect(g1);
      g1.connect(filter);
      o1.start(t0);
      o1.stop(t0 + decay + 0.02);

      const o2 = c.createOscillator();
      const g2 = c.createGain();
      o2.type = 'sine';
      o2.frequency.setValueAtTime(freq * 2, t0);
      g2.gain.setValueAtTime(0.0001, t0);
      g2.gain.linearRampToValueAtTime(peak * overtoneMix, t0 + 0.003);
      g2.gain.exponentialRampToValueAtTime(0.0001, t0 + decay * 0.55);
      o2.connect(g2);
      g2.connect(filter);
      o2.start(t0);
      o2.stop(t0 + decay * 0.6 + 0.02);
    };

    tone(783.99, 0.024, 0.19, 0.145, 0.14); // G5
    tone(1046.5, 0.072, 0.23, 0.24, 0.11);  // C6
  } catch { /* ignore */ }
}

export async function playSoundFile(file, volume = 0.8) {
  if (!file || file === 'none') return;
  if (file === 'check' || file === 'tick') { playSynthTask(file, volume); return; }
  try {
    const c = getCtx();
    if (!c) return;
    const buf = await loadBuffer(file);
    if (!buf) return;
    if (ctx && ctx.state === 'suspended') { try { await ctx.resume(); } catch { /* */ } }
    const v = Number(volume);
    const gain = ctx.createGain();
    gain.gain.value = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.8;
    gain.connect(ctx.destination);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(gain);
    if (current) { try { current.stop(); } catch { /* */ } }
    current = src;
    src.onended = () => { if (current === src) current = null; };
    src.start();
  } catch { /* ignore */ }
}

export function stopSound() {
  if (current) { try { current.stop(); } catch { /* */ } current = null; }
}
