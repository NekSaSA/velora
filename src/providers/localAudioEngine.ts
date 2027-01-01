import type { EqSettings } from '../../electron/services/types';

export interface LocalAudioTick {
  currentTime: number;
  duration: number;
  paused: boolean;
  buffering: boolean;
  ended: boolean;
}

const EQ_FREQS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

/**
 * Dual-deck HTML5 Audio + Web Audio DSP engine for Local FLAC/MP3/WAV/OGG/M4A,
 * Navidrome/Subsonic streams, and global Internet Radio Browser streams.
 * Supports real gapless crossfade, 10-band EQ, normalization, playback speed,
 * and live analyser spectrum bars.
 */
export class LocalAudioEngine {
  private ctx: AudioContext | null = null;
  private decks: [HTMLAudioElement, HTMLAudioElement];
  private deckGains: [GainNode, GainNode] | null = null;
  private preamp: GainNode | null = null;
  private eqFilters: BiquadFilterNode[] = [];
  private compressor: DynamicsCompressorNode | null = null;
  private analyser: AnalyserNode | null = null;
  private activeIdx: 0 | 1 = 0;
  private volume = 80;
  private playbackRate = 1;
  private crossfadeSec = 0;
  private eq: EqSettings = { enabled: false, preset: 'Flat', preampDb: 0, bands: new Array(10).fill(0) };
  private normalization = false;
  private tickTimer: number | null = null;
  private vizData: Uint8Array | null = null;
  private onTickCb?: (t: LocalAudioTick) => void;
  private onEndedCb?: () => void;
  private onVizCb?: (bars: number[]) => void;

  constructor(opts?: {
    onTick?: (t: LocalAudioTick) => void;
    onEnded?: () => void;
    onViz?: (bars: number[]) => void;
  }) {
    this.onTickCb = opts?.onTick;
    this.onEndedCb = opts?.onEnded;
    this.onVizCb = opts?.onViz;

    const a = new Audio();
    const b = new Audio();
    a.crossOrigin = 'anonymous';
    b.crossOrigin = 'anonymous';
    a.preload = 'auto';
    b.preload = 'auto';
    this.decks = [a, b];

    for (let i = 0; i < 2; i++) {
      const idx = i as 0 | 1;
      this.decks[idx].addEventListener('ended', () => {
        if (this.activeIdx === idx) {
          this.onEndedCb?.();
        }
      });
    }
  }

  private ensureGraph(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      return;
    }
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const g0 = ctx.createGain();
      const g1 = ctx.createGain();
      g0.gain.value = 1;
      g1.gain.value = 0;

      const preamp = ctx.createGain();
      const filters = EQ_FREQS.map((freq, idx) => {
        const f = ctx.createBiquadFilter();
        f.type = idx === 0 ? 'lowshelf' : idx === 9 ? 'highshelf' : 'peaking';
        f.frequency.value = freq;
        if (f.type === 'peaking') f.Q.value = 1.4;
        f.gain.value = 0;
        return f;
      });
      const comp = ctx.createDynamicsCompressor();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.78;

      const s0 = ctx.createMediaElementSource(this.decks[0]);
      const s1 = ctx.createMediaElementSource(this.decks[1]);
      s0.connect(g0);
      s1.connect(g1);
      g0.connect(preamp);
      g1.connect(preamp);
      preamp.connect(filters[0]);
      for (let i = 0; i < filters.length - 1; i++) filters[i].connect(filters[i + 1]);
      filters[filters.length - 1].connect(comp);
      comp.connect(analyser);
      analyser.connect(ctx.destination);

      this.ctx = ctx;
      this.deckGains = [g0, g1];
      this.preamp = preamp;
      this.eqFilters = filters;
      this.compressor = comp;
      this.analyser = analyser;
      this.vizData = new Uint8Array(analyser.frequencyBinCount);
      this.applyDsp();
    } catch {
      // Fallback gracefully to direct HTMLAudioElement playback
    }
  }

  private applyDsp(): void {
    const volLinear = Math.max(0, Math.min(1, this.volume / 100));
    this.decks[0].volume = this.deckGains ? 1 : volLinear;
    this.decks[1].volume = this.deckGains ? 1 : volLinear;
    this.decks[0].playbackRate = this.playbackRate;
    this.decks[1].playbackRate = this.playbackRate;

    if (!this.ctx || !this.preamp || !this.compressor) return;
    const now = this.ctx.currentTime;
    const eqPre = this.eq.enabled ? Math.pow(10, Math.max(-12, Math.min(12, this.eq.preampDb || 0)) / 20) : 1;
    this.preamp.gain.setTargetAtTime(volLinear * eqPre, now, 0.03);
    for (let i = 0; i < this.eqFilters.length; i++) {
      const db = this.eq.enabled ? Math.max(-12, Math.min(12, this.eq.bands[i] || 0)) : 0;
      this.eqFilters[i].gain.setTargetAtTime(db, now, 0.03);
    }
    if (this.normalization) {
      this.compressor.threshold.setTargetAtTime(-20, now, 0.05);
      this.compressor.ratio.setTargetAtTime(4, now, 0.05);
    } else {
      this.compressor.threshold.setTargetAtTime(0, now, 0.05);
      this.compressor.ratio.setTargetAtTime(1, now, 0.05);
    }
  }

  private startTicker(): void {
    if (this.tickTimer !== null) return;
    this.tickTimer = window.setInterval(() => {
      const d = this.decks[this.activeIdx];
      this.onTickCb?.({
        currentTime: Number.isFinite(d.currentTime) ? d.currentTime : 0,
        duration: Number.isFinite(d.duration) ? d.duration : 0,
        paused: d.paused,
        buffering: !d.paused && d.readyState < 3,
        ended: d.ended,
      });
      if (this.onVizCb && this.analyser && this.vizData && !d.paused) {
        this.analyser.getByteFrequencyData(this.vizData as Uint8Array<ArrayBuffer>);
        const bars: number[] = [];
        const step = Math.max(1, Math.floor(this.vizData.length / 24));
        for (let i = 0; i < 24; i++) {
          bars.push((this.vizData[Math.min(this.vizData.length - 1, i * step)] || 0) / 255);
        }
        this.onVizCb(bars);
      }
    }, 100);
  }

  private stopTicker(): void {
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  async loadAndPlay(url: string): Promise<void> {
    this.ensureGraph();
    const outIdx = this.activeIdx;
    const inIdx: 0 | 1 = outIdx === 0 ? 1 : 0;
    const outDeck = this.decks[outIdx];
    const inDeck = this.decks[inIdx];
    const useFade = this.crossfadeSec > 0 && !outDeck.paused && outDeck.src && this.deckGains && this.ctx;

    // Radio/Navidrome cross-origin streams may omit CORS headers; try anonymous first
    inDeck.crossOrigin = url.includes('.velora.app') ? 'anonymous' : null;
    inDeck.src = url;
    inDeck.currentTime = 0;
    inDeck.playbackRate = this.playbackRate;
    this.activeIdx = inIdx;

    if (useFade && this.deckGains && this.ctx) {
      const now = this.ctx.currentTime;
      const dur = Math.min(8, Math.max(0.5, this.crossfadeSec));
      this.deckGains[inIdx].gain.cancelScheduledValues(now);
      this.deckGains[outIdx].gain.cancelScheduledValues(now);
      this.deckGains[inIdx].gain.setValueAtTime(0.001, now);
      this.deckGains[inIdx].gain.linearRampToValueAtTime(1, now + dur);
      this.deckGains[outIdx].gain.setValueAtTime(this.deckGains[outIdx].gain.value, now);
      this.deckGains[outIdx].gain.linearRampToValueAtTime(0, now + dur);
      window.setTimeout(() => {
        if (this.activeIdx !== outIdx) {
          outDeck.pause();
          outDeck.src = '';
        }
      }, dur * 1000 + 80);
    } else {
      outDeck.pause();
      if (this.deckGains && this.ctx) {
        const now = this.ctx.currentTime;
        this.deckGains[outIdx].gain.setValueAtTime(0, now);
        this.deckGains[inIdx].gain.setValueAtTime(1, now);
      }
    }

    this.applyDsp();
    this.startTicker();
    await inDeck.play().catch(() => {});
  }

  play(): void {
    this.ensureGraph();
    this.startTicker();
    void this.decks[this.activeIdx].play().catch(() => {});
  }

  pause(): void {
    this.decks[0].pause();
    this.decks[1].pause();
  }

  stop(): void {
    this.pause();
    this.decks[0].src = '';
    this.decks[1].src = '';
    this.stopTicker();
  }

  seek(sec: number): void {
    const d = this.decks[this.activeIdx];
    if (Number.isFinite(sec) && d.duration > 0) {
      d.currentTime = Math.max(0, Math.min(d.duration, sec));
    }
  }

  setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(100, vol));
    this.applyDsp();
  }

  setEq(eq: EqSettings): void {
    this.eq = eq;
    this.applyDsp();
  }

  setNormalization(enabled: boolean): void {
    this.normalization = enabled;
    this.applyDsp();
  }

  setPlaybackRate(rate: number): void {
    this.playbackRate = Math.max(0.5, Math.min(2.5, rate));
    this.applyDsp();
  }

  setCrossfadeSec(sec: number): void {
    this.crossfadeSec = Math.max(0, Math.min(12, sec));
  }
}
