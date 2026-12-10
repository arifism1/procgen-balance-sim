/**
 * Audio manager: Kenney CC0 samples plus a few synthesized sounds, routed through
 * master / sfx / music gains. The AudioContext is created suspended and unlocked on the
 * first user input, as browsers require.
 */
export type Sfx =
  | 'step' | 'hit' | 'crit' | 'hurt' | 'kill' | 'pickup' | 'equip' | 'potion' | 'scroll' | 'levelup'
  | 'descend' | 'notice' | 'shot' | 'bolt' | 'blocked' | 'ui' | 'uiBack' | 'death' | 'win' | 'summon'
  | 'chest' | 'mimic' | 'stinger' | 'achievement' | 'coins';

const FILES: Record<string, string[]> = {
  step: ['footstep00', 'footstep01', 'footstep02', 'footstep03'],
  hit: ['knifeSlice', 'knifeSlice2'],
  crit: ['chop'],
  kill: ['dropLeather'],
  pickup: ['handleCoins'],
  equip: ['drawKnife1', 'drawKnife2'],
  potion: ['glass_002'],
  scroll: ['bookFlip1'],
  levelup: ['confirmation_002'],
  descend: ['doorOpen_1'],
  notice: ['bong_001'],
  blocked: ['metalClick'],
  ui: ['select_001', 'select_002'],
  uiBack: ['back_002'],
  death: ['error_004'],
  win: ['maximize_006'],
  summon: ['creak1'],
  chest: ['metalLatch'],
  coins: ['handleCoins', 'handleCoins2'],
  achievement: ['confirmation_002'],
};

const VOLUME: Partial<Record<Sfx, number>> = { step: 0.3, coins: 0.7, blocked: 0.4, ui: 0.6, uiBack: 0.6, kill: 0.8, notice: 0.5 };

export class Audio {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfx!: GainNode;
  music!: GainNode;
  private buffers = new Map<string, AudioBuffer>();
  private raw = new Map<string, ArrayBuffer>();
  muted = false;
  private vol = { master: 0.8, sfx: 0.9, music: 0.5 };

  /** Fetches every sample (decoding waits for the context). Calls onProgress(done, total). */
  async preload(base: string, onProgress: (done: number, total: number) => void): Promise<void> {
    const names = [...new Set(Object.values(FILES).flat())];
    let done = 0;
    await Promise.all(names.map(async (n) => {
      try {
        const res = await fetch(`${base}sfx/${n}.ogg`);
        if (res.ok) this.raw.set(n, await res.arrayBuffer());
      } catch { /* missing sound is not fatal */ }
      onProgress(++done, names.length);
    }));
  }

  /** Call from a user gesture. */
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.sfx = this.ctx.createGain();
      this.music = this.ctx.createGain();
      this.sfx.connect(this.master);
      this.music.connect(this.master);
      this.master.connect(this.ctx.destination);
      this.applyVolumes();
      for (const [n, buf] of this.raw) {
        this.ctx.decodeAudioData(buf.slice(0)).then((b) => this.buffers.set(n, b)).catch(() => {});
      }
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  setVolumes(v: { master: number; sfx: number; music: number }) { this.vol = v; this.applyVolumes(); }
  toggleMute() { this.muted = !this.muted; this.applyVolumes(); return this.muted; }
  private applyVolumes() {
    if (!this.ctx) return;
    this.master.gain.value = this.muted ? 0 : this.vol.master;
    this.sfx.gain.value = this.vol.sfx;
    this.music.gain.value = this.vol.music;
  }

  play(name: Sfx, opts: { vol?: number; rate?: number } = {}) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const list = FILES[name];
    const vol = (opts.vol ?? 1) * (VOLUME[name] ?? 1);
    if (list) {
      const buf = this.buffers.get(list[Math.floor(Math.random() * list.length)]);
      if (buf) {
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.playbackRate.value = (opts.rate ?? 1) * (0.94 + Math.random() * 0.12);
        const g = ctx.createGain();
        g.gain.value = vol;
        src.connect(g).connect(this.sfx);
        src.start();
        return;
      }
    }
    this.synth(name, vol);
  }

  /** Small synthesized sounds for events without a sample (and as a fallback). */
  private synth(name: Sfx, vol: number) {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const g = ctx.createGain();
    g.connect(this.sfx);
    if (name === 'hurt' || name === 'shot' || name === 'bolt') {
      const len = name === 'hurt' ? 0.18 : 0.12;
      const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * len), ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 2;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const f = ctx.createBiquadFilter();
      f.type = name === 'hurt' ? 'lowpass' : 'bandpass';
      f.frequency.setValueAtTime(name === 'hurt' ? 700 : name === 'bolt' ? 900 : 2400, t);
      if (name !== 'hurt') f.frequency.exponentialRampToValueAtTime(400, t + len);
      g.gain.setValueAtTime(0.7 * vol, t);
      src.connect(f).connect(g);
      src.start(t);
      if (name === 'hurt') this.tone(110, 0.16, 0.35 * vol, 'square', 60);
      return;
    }
    const tones: Partial<Record<Sfx, [number, number, OscillatorType, number?][]>> = {
      mimic: [[90, 0.35, 'sawtooth', 45], [70, 0.4, 'square', 40]],
      stinger: [[392, 0.14, 'triangle'], [311, 0.14, 'triangle'], [262, 0.14, 'triangle'], [196, 0.5, 'triangle', 98]],
      death: [[220, 0.25, 'sawtooth', 110], [165, 0.45, 'sawtooth', 70]],
      win: [[523, 0.12, 'triangle'], [659, 0.12, 'triangle'], [784, 0.3, 'triangle']],
      levelup: [[440, 0.08, 'square'], [660, 0.12, 'square']],
    };
    let delay = 0;
    for (const [f, d, type, to] of tones[name] ?? [[440, 0.06, 'triangle']]) {
      this.tone(f, d, 0.25 * vol, type, to, delay);
      delay += d * 0.9;
    }
  }

  private tone(freq: number, dur: number, vol: number, type: OscillatorType, to?: number, delay = 0) {
    const ctx = this.ctx!;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.sfx);
    o.start(t);
    o.stop(t + dur + 0.02);
  }
}

/**
 * Procedural music: a filtered drone, a slow minor pad and sparse plucked notes, scheduled
 * a little ahead on the audio clock. Moods crossfade (title, dungeon, boss).
 */
export type Mood = 'title' | 'dungeon' | 'deep' | 'abyss' | 'boss' | 'silent';
const SCALES: Record<Exclude<Mood, 'silent'>, { root: number; notes: number[]; tempo: number; bright: number }> = {
  title: { root: 110, notes: [0, 3, 5, 7, 10, 12, 15], tempo: 0.9, bright: 900 },
  dungeon: { root: 98, notes: [0, 2, 3, 7, 8, 12, 14], tempo: 0.75, bright: 700 },
  deep: { root: 87.3, notes: [0, 3, 5, 6, 10, 12, 15], tempo: 0.65, bright: 560 },
  abyss: { root: 73.4, notes: [0, 1, 5, 7, 8, 12, 13], tempo: 0.55, bright: 450 },
  boss: { root: 82.4, notes: [0, 1, 4, 6, 7, 12, 13], tempo: 1.4, bright: 1300 },
};

export class Music {
  private bus: GainNode | null = null;
  private timer = 0;
  private mood: Mood = 'silent';
  private nextNote = 0;
  private step = 0;
  private audio: Audio;
  constructor(audio: Audio) { this.audio = audio; }

  play(mood: Mood) {
    const ctx = this.audio.ctx;
    if (!ctx) { this.pending = mood; return; }
    if (mood === this.mood) return;
    const old = this.bus;
    if (old) {
      old.gain.setTargetAtTime(0, ctx.currentTime, 0.6);
      setTimeout(() => old.disconnect(), 3000);
    }
    clearInterval(this.timer);
    this.mood = mood;
    if (mood === 'silent') { this.bus = null; return; }
    const bus = ctx.createGain();
    bus.gain.value = 0;
    bus.gain.setTargetAtTime(0.55, ctx.currentTime, 0.8);
    bus.connect(this.audio.music);
    this.bus = bus;
    const sc = SCALES[mood];
    // Drone: two detuned saws through a slowly wobbling low-pass.
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = sc.bright * 0.5; lp.Q.value = 2;
    const lfo = ctx.createOscillator(); const lfoG = ctx.createGain();
    lfo.frequency.value = 0.07; lfoG.gain.value = sc.bright * 0.25;
    lfo.connect(lfoG).connect(lp.frequency); lfo.start();
    const dg = ctx.createGain(); dg.gain.value = 0.09;
    for (const det of [-7, 6]) {
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = sc.root / 2; o.detune.value = det;
      o.connect(lp); o.start();
      this.voices.push(o);
    }
    lp.connect(dg).connect(bus);
    this.voices.push(lfo);
    if (mood !== 'title') {
      // Ambient bed: looping filtered noise, like air moving through the halls.
      const len = ctx.sampleRate * 4;
      const nb = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = nb.getChannelData(0);
      let v = 0;
      for (let i = 0; i < len; i++) { v = v * 0.98 + (Math.random() * 2 - 1) * 0.02; data[i] = v * 6; }
      const src = ctx.createBufferSource();
      src.buffer = nb; src.loop = true;
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 380; bp.Q.value = 0.8;
      const wl = ctx.createOscillator(); const wg = ctx.createGain();
      wl.frequency.value = 0.05; wg.gain.value = 160; wl.connect(wg).connect(bp.frequency); wl.start();
      const ng = ctx.createGain(); ng.gain.value = 0.22;
      src.connect(bp).connect(ng).connect(bus);
      src.start();
      this.beds.push(src, wl);
    }
    this.nextNote = ctx.currentTime + 0.3;
    this.step = 0;
    const tick = () => {
      if (!this.bus || this.bus !== bus) return;
      while (this.nextNote < ctx.currentTime + 0.4) {
        this.note(bus, sc, this.nextNote);
        this.nextNote += (0.5 + Math.random() * 0.5) / sc.tempo;
      }
    };
    this.timer = window.setInterval(tick, 120);
    const oldVoices = this.voices.splice(0, this.voices.length - 3);
    const oldBeds = this.beds.splice(0, this.beds.length - (mood !== 'title' ? 2 : 0));
    setTimeout(() => [...oldVoices, ...oldBeds].forEach((v) => { try { v.stop(); } catch { /* already stopped */ } }), 3000);
  }

  private voices: OscillatorNode[] = [];
  private beds: AudioScheduledSourceNode[] = [];
  pending: Mood | null = null;

  /** Call after the AudioContext exists (first input) to start any mood requested earlier. */
  resume() { if (this.pending) { const m = this.pending; this.pending = null; this.mood = 'silent'; this.play(m); } }

  private note(bus: GainNode, sc: { root: number; notes: number[]; bright: number }, t: number) {
    const ctx = this.audio.ctx!;
    this.step++;
    const rest = Math.random() < 0.35;
    if (rest) return;
    const semis = sc.notes[Math.floor(Math.random() * sc.notes.length)] + (Math.random() < 0.3 ? 12 : 0);
    const f = sc.root * 2 ** (semis / 12) * 2;
    const o = ctx.createOscillator();
    o.type = this.step % 8 === 0 ? 'triangle' : 'sine';
    o.frequency.value = f;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.07, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 2.2);
    const d = ctx.createDelay(); d.delayTime.value = 0.33;
    const fb = ctx.createGain(); fb.gain.value = 0.35;
    o.connect(g);
    g.connect(bus);
    g.connect(d); d.connect(fb).connect(d); fb.connect(bus);
    o.start(t); o.stop(t + 2.3);
    if (this.step % 16 === 0) {
      // Pad swell on the root and fifth.
      for (const st of [0, 7, sc.notes[2]]) {
        const po = ctx.createOscillator(); po.type = 'triangle'; po.frequency.value = sc.root * 2 ** (st / 12);
        const pg = ctx.createGain();
        pg.gain.setValueAtTime(0, t); pg.gain.linearRampToValueAtTime(0.035, t + 1.5); pg.gain.linearRampToValueAtTime(0, t + 4.5);
        po.connect(pg).connect(bus); po.start(t); po.stop(t + 4.6);
      }
    }
  }
}
