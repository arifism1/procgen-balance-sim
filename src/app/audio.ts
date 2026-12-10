/**
 * Audio manager: Kenney CC0 samples plus a few synthesized sounds, routed through
 * master / sfx / music gains. The AudioContext is created suspended and unlocked on the
 * first user input, as browsers require.
 */
export type Sfx =
  | 'step' | 'hit' | 'crit' | 'hurt' | 'kill' | 'pickup' | 'equip' | 'potion' | 'scroll' | 'levelup'
  | 'descend' | 'notice' | 'shot' | 'bolt' | 'blocked' | 'ui' | 'uiBack' | 'death' | 'win' | 'summon';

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
};

const VOLUME: Partial<Record<Sfx, number>> = { step: 0.35, blocked: 0.4, ui: 0.6, uiBack: 0.6, kill: 0.8, notice: 0.5 };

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
