// Mopao sound library. Preferred: recorded files dropped into src/assets/sounds (mp3/wav/ogg); every file
// becomes a button, named after the file. The synthesized set below is only a fallback while that folder is empty.
// Buy, Sell, Dex Paid and New Listing each pick their own sound.
export type SoundId = string;
export type SoundEvent = 'buy' | 'sell' | 'error' | 'dexPaid' | 'listing';
type SynthId = 'drop' | 'tap' | 'chime' | 'ping' | 'pop' | 'radar' | 'bell' | 'sonar' | 'tracker' | 'chirp' | 'faah' | 'gun' | 'cash' | 'arcade' | 'sniper1' | 'sniper2';

const FILES: Record<string, string> = import.meta.glob('../assets/sounds/*.{mp3,wav,ogg,m4a}', { eager: true, query: '?url', import: 'default' });
const pretty = (name: string) => name.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/(^|\s)\w/g, c => c.toUpperCase());
const FILE_SOUNDS = Object.entries(FILES)
  .map(([path, url]) => { const name = path.split('/').pop()!.replace(/\.[^.]+$/, ''); return { id: 'file:' + name, label: pretty(name), url }; })
  .sort((a, b) => a.label.localeCompare(b.label));
const SYNTH_SOUNDS: { id: SynthId; label: string }[] = [
  { id: 'drop', label: 'Drop' }, { id: 'tap', label: 'Tap' }, { id: 'chime', label: 'Chime' }, { id: 'ping', label: 'Ping' },
  { id: 'pop', label: 'Pop' }, { id: 'radar', label: 'Radar' }, { id: 'bell', label: 'Bell' }, { id: 'sonar', label: 'Sonar' },
  { id: 'tracker', label: 'Tracker' }, { id: 'chirp', label: 'Chirp' }, { id: 'faah', label: 'Faah' }, { id: 'gun', label: 'Gun' },
  { id: 'cash', label: 'Cash' }, { id: 'arcade', label: 'Arcade' }, { id: 'sniper1', label: 'Sniper 1' }, { id: 'sniper2', label: 'Sniper 2' },
];
/** Recorded sounds win; the synthesized set appears only when no files were added. */
export const SOUND_LIBRARY: { id: SoundId; label: string; file?: boolean }[] = FILE_SOUNDS.length ? FILE_SOUNDS.map(({ id, label }) => ({ id, label, file: true })) : SYNTH_SOUNDS;
const fileUrl = (id: string) => FILE_SOUNDS.find(f => f.id === id)?.url;

const ON_KEY = 'mopao.trade-sound', SOUND_KEY = 'mopao.trade-sound-id', VOLUME_KEY = 'mopao.trade-sound-volume';
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } };
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(l => l());
export const subscribeSound = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export function soundEnabled() { return read(ON_KEY) !== 'off'; }
export function setSoundEnabled(on: boolean) { write(ON_KEY, on ? 'on' : 'off'); notify(); }
/** Each event has its own sound. Error reuses the Sell sound, played lower. */
export type SoundSlot = 'buy' | 'sell' | 'dexPaid' | 'listing';
export const SOUND_SLOTS: { id: SoundSlot; label: string }[] = [
  { id: 'buy', label: 'Buy' }, { id: 'sell', label: 'Sell' }, { id: 'dexPaid', label: 'Dex Paid' }, { id: 'listing', label: 'New Listing' },
];
const SLOT_DEFAULTS: Record<SoundSlot, string[]> = {
  buy: ['file:cha-ching', 'file:money'], sell: ['file:reload', 'file:punch'], dexPaid: ['file:bing-bing-bing', 'file:ding'], listing: ['file:spaceline', 'file:discord'],
};
const known = (id: string | null): id is SoundId => Boolean(id && SOUND_LIBRARY.some(s => s.id === id));
export function soundFor(slot: SoundSlot): SoundId {
  const v = read(SOUND_KEY + '.' + slot);
  if (known(v)) return v;
  const preset = SLOT_DEFAULTS[slot].find(known);
  if (preset) return preset;
  const shared = read(SOUND_KEY); // earlier single-sound picker
  if (known(shared)) return shared;
  return SOUND_LIBRARY[0]?.id ?? 'bell';
}
export function setSoundFor(slot: SoundSlot, id: SoundId) { write(SOUND_KEY + '.' + slot, id); notify(); }
export const slotOf = (event: SoundEvent): SoundSlot => event === 'error' ? 'sell' : event;
export function soundVolume() { const v = Number(read(VOLUME_KEY)); return Number.isFinite(v) && v >= 0 && v <= 100 && read(VOLUME_KEY) !== null ? v : 80; }
export function setSoundVolume(v: number) { write(VOLUME_KEY, String(Math.round(Math.max(0, Math.min(100, v))))); notify(); }

let audio: AudioContext | undefined;
function ctx() { audio ??= new AudioContext(); void audio.resume(); return audio; }
/** Browsers start audio suspended; call on the first user gesture. */
export function unlockAudio() { try { ctx(); } catch { /* no audio */ } }
type Out = { a: AudioContext; out: AudioNode; t: number; p: number };

function tone({ a, out, t, p }: Out, type: OscillatorType, path: [number, number][], dur: number, level: number, at = 0, cutoff = 8000) {
  const o = a.createOscillator(), f = a.createBiquadFilter(), g = a.createGain(), s = t + at;
  o.type = type; f.type = 'lowpass'; f.frequency.value = cutoff;
  o.frequency.setValueAtTime(path[0][1] * p, s + path[0][0]);
  for (const [time, freq] of path.slice(1)) o.frequency.exponentialRampToValueAtTime(freq * p, s + time);
  g.gain.setValueAtTime(.0001, s); g.gain.exponentialRampToValueAtTime(level, s + .006); g.gain.exponentialRampToValueAtTime(.0001, s + dur);
  o.connect(f).connect(g).connect(out); o.start(s); o.stop(s + dur + .05);
}
function noise({ a, out, t, p }: Out, dur: number, level: number, filter: BiquadFilterType, freq: number, at = 0, attack = .002) {
  const len = Math.max(1, Math.floor(a.sampleRate * dur)), buf = a.createBuffer(1, len, a.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  const n = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain(), s = t + at;
  n.buffer = buf; f.type = filter; f.frequency.value = freq * p;
  g.gain.setValueAtTime(.0001, s); g.gain.exponentialRampToValueAtTime(level, s + attack); g.gain.exponentialRampToValueAtTime(.0001, s + dur);
  n.connect(f).connect(g).connect(out); n.start(s);
}
function bell(o: Out, freq: number, level: number, decay: number, at = 0) {
  for (const [ratio, amp] of [[1, 1], [2.76, .42], [5.4, .2], [8.93, .08]] as const) tone(o, 'sine', [[0, freq * ratio]], decay / Math.sqrt(ratio), level * amp, at);
  noise(o, .018, level * .4, 'highpass', 6000, at);
}
function echo(o: Out, delay: number, feedback: number) {
  const d = o.a.createDelay(1), fb = o.a.createGain(); d.delayTime.value = delay; fb.gain.value = feedback;
  d.connect(fb).connect(d); d.connect(o.out); return { ...o, out: d } as Out;
}
/** "Faah": breathy f-onset, then a gliding "aah" vowel built from two formant band-passes on a buzzy source. */
function faah(o: Out) {
  noise(o, .16, .09, 'highpass', 2800, 0, .03);
  const { a, out, t, p } = o, src = a.createOscillator(), g = a.createGain();
  src.type = 'sawtooth'; src.frequency.setValueAtTime(205 * p, t + .1); src.frequency.exponentialRampToValueAtTime(150 * p, t + .85);
  g.gain.setValueAtTime(.0001, t + .1); g.gain.exponentialRampToValueAtTime(.32, t + .16); g.gain.setValueAtTime(.3, t + .6); g.gain.exponentialRampToValueAtTime(.0001, t + .95);
  for (const [freq, q, lvl] of [[820, 7, 1], [1250, 9, .55], [2600, 12, .18]] as const) {
    const f = a.createBiquadFilter(), fg = a.createGain(); f.type = 'bandpass'; f.frequency.value = freq * Math.sqrt(p); f.Q.value = q; fg.gain.value = lvl;
    src.connect(f).connect(fg).connect(g);
  }
  g.connect(out); src.start(t + .1); src.stop(t + 1);
}

const RECIPES: Record<SynthId, (o: Out) => void> = {
  drop: o => tone(o, 'sine', [[0, 1100], [.18, 240]], .24, .32),
  tap: o => { noise(o, .03, .25, 'bandpass', 2200); tone(o, 'sine', [[0, 1300]], .05, .14); },
  chime: o => [1047, 1319, 1568].forEach((f, i) => bell(o, f, .16, .7, i * .07)),
  ping: o => bell(o, 2637, .16, .6),
  pop: o => { tone(o, 'sine', [[0, 380], [.05, 980]], .08, .34); noise(o, .015, .12, 'highpass', 3000); },
  radar: o => { const e = echo(o, .16, .35); tone(e, 'sine', [[0, 1000]], .09, .24); tone(e, 'sine', [[0, 1000]], .09, .18, .32); },
  bell: o => { bell(o, 1319, .22, .55); bell(o, 1976, .2, .9, .075); },
  sonar: o => tone(echo(o, .28, .45), 'sine', [[0, 760], [.6, 700]], .7, .26),
  tracker: o => [0, .1, .2].forEach(at => tone(o, 'square', [[0, 1500]], .06, .1, at, 3500)),
  chirp: o => { tone(o, 'sine', [[0, 1500], [.08, 3600]], .09, .2); tone(o, 'sine', [[0, 1700], [.08, 4000]], .09, .18, .12); },
  faah,
  gun: o => { noise(o, .32, .5, 'lowpass', 1800); tone(o, 'sine', [[0, 130], [.2, 45]], .26, .45); },
  cash: o => { tone(o, 'sawtooth', [[0, 220], [.22, 880]], .24, .1, 0, 1800); bell(o, 1568, .24, .5, .22); bell(o, 2093, .22, .9, .3); noise(o, .12, .07, 'bandpass', 5000, .24); },
  arcade: o => [523, 659, 784, 1047].forEach((f, i) => tone(o, 'square', [[0, f]], .08, .11, i * .065, 4200)),
  sniper1: o => { noise(o, .05, .55, 'highpass', 1800); noise(o, .9, .16, 'lowpass', 700, .03, .02); tone(o, 'sine', [[0, 90], [.4, 40]], .45, .3); },
  sniper2: o => { tone(o, 'sine', [[0, 2600], [.35, 650]], .38, .14); noise(o, .05, .55, 'highpass', 1800, .36); noise(o, .8, .14, 'lowpass', 650, .39, .02); },
};
const PITCH: Record<SoundEvent, number> = { buy: 1, sell: 1, dexPaid: 1, listing: 1, error: 1 };
const buffers = new Map<string, Promise<AudioBuffer>>();
function loadBuffer(a: AudioContext, url: string) {
  let b = buffers.get(url);
  if (!b) { b = fetch(url).then(r => r.arrayBuffer()).then(data => a.decodeAudioData(data)); b.catch(() => buffers.delete(url)); buffers.set(url, b); }
  return b;
}

/** Play a sound now; volume 0-100. */
export function playSound(id: SoundId, event: SoundEvent = 'buy', volume = soundVolume()) {
  if (volume <= 0) return;
  try {
    const a = ctx(), master = a.createGain(), comp = a.createDynamicsCompressor();
    master.gain.value = (volume / 100) * 1.1; comp.threshold.value = -10; master.connect(comp).connect(a.destination);
    const url = fileUrl(id);
    if (url) {
      void loadBuffer(a, url).then(buf => {
        const src = a.createBufferSource(); src.buffer = buf;
        src.playbackRate.value = event === 'error' ? .7 : PITCH[event];
        src.connect(master); src.start(); src.stop(a.currentTime + 3); // long clips are cut so alerts stay short
      }).catch(() => { /* file could not be decoded */ });
      return;
    }
    const synth = (RECIPES as Record<string, (o: Out) => void>)[id] ?? RECIPES.bell;
    const o: Out = { a, out: master, t: a.currentTime + .01, p: PITCH[event] };
    if (event === 'error') tone(o, 'square', [[0, 150], [.35, 95]], .42, .14, 0, 700);
    else synth(o);
  } catch { /* audio unavailable */ }
}
