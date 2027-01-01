import type { EqSettings } from '../../electron/services/types';

export interface LocalAudioTick {
  currentTime: number;
  duration: number;
  paused: boolean;
  buffering: boolean;
  ended: boolean;
}

const EQ_FREQS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

function isLocalVirtualHostUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && /^local\d+\.velora\.app$/i.test(u.hostname);
  } catch {
    return false;
  }
}

/**
 * Dual-mode audio engine:
 * - Local files (`https://local{i}.velora.app/...`): Dual-deck Web Audio DSP graph with
 *   real gapless crossfade, 10-band EQ, normalization, playback speed, and analyser bars.
 * - Remote streams (Internet Radio / Navidrome): Direct HTMLAudioElement so streams without
 *   CORS headers NEVER go silent through `createMediaElementSource`.
 */
export class LocalAudioEngine {
  private ctx: AudioContext | null = null;
  private graphFailed = false;
  private decks: [HTMLAudioElement, HTMLAudioElement];
  private directDeck: HTMLAudioElement;
  private deckGains: [GainNode, GainNode] | null = null;
  private preamp: GainNode | null = null;
  private eqFilters: BiquadFilterNode[] = [];
  private compressor: DynamicsCompressorNode | null = null;
  private analyser: AnalyserNode | null = null;
  private activeIdx: 0 | 1 = 0;
  private usingDirect = false;
  private volume = 80;
  private playbackRate = 1;
  private crossfadeSec = 0;
  private eq: EqSettings = { enabled: false, preset: 'Flat', preampDb: 0, bands: new Array(10).fill(0) };
  private normalization = false;
  private tickTimer: number | null = null;
  private fadeOutTimer: number | null = null;
  private loadGen = 0;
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

    const direct = new Audio();
    direct.preload = 'auto';
    this.directDeck = direct;

    for (let i = 0; i < 2; i++) {
      const idx = i as 0 | 1;
      this.decks[idx].addEventListener('ended', () => {
        if (!this.usingDirect && this.activeIdx === idx) {
          this.stopTicker();
          this.onEndedCb?.();
        }
      });
      this.decks[idx].addEventListener('pause', () => {
        if (!this.usingDirect && this.activeIdx === idx) this.emitTickOnce();
      });
    }

    this.directDeck.addEventListener('ended', () => {
      if (this.usingDirect) {
        this.stopTicker();
        this.onEndedCb?.();
      }
    });
    this.directDeck.addEventListener('pause', () => {
      if (this.usingDirect) this.emitTickOnce();
    });
  }

  private clearFadeTimer(): void {
    if (this.fadeOutTimer !== null) {
      window.clearTimeout(this.fadeOutTimer);
      this.fadeOutTimer = null;
    }
  }

  private clearDeckSrc(deck: HTMLAudioElement): void {
    deck.pause();
    deck.removeAttribute('src');
    try { deck.load(); } catch { }
  }

  private activeElement(): HTMLAudioElement {
    return this.usingDirect ? this.directDeck : this.decks[this.activeIdx];
  }

  private ensureGraph(): void {
    if (this.graphFailed) return;
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      return;
    }
    let createdCtx: AudioContext | null = null;
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) {
        this.graphFailed = true;
        return;
      }
      createdCtx = new Ctx();
      const g0 = createdCtx.createGain();
      const g1 = createdCtx.createGain();
      g0.gain.value = 1;
      g1.gain.value = 0;

      const preamp = createdCtx.createGain();
      const filters = EQ_FREQS.map((freq, idx) => {
        const f = createdCtx!.createBiquadFilter();
        f.type = idx === 0 ? 'lowshelf' : idx === 9 ? 'highshelf' : 'peaking';
        f.frequency.value = freq;
        if (f.type === 'peaking') f.Q.value = 1.4;
        f.gain.value = 0;
        return f;
      });
      const comp = createdCtx.createDynamicsCompressor();
      const analyser = createdCtx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.78;

      const s0 = createdCtx.createMediaElementSource(this.decks[0]);
      const s1 = createdCtx.createMediaElementSource(this.decks[1]);
      s0.connect(g0);
      s1.connect(g1);
      g0.connect(preamp);
      g1.connect(preamp);
      preamp.connect(filters[0]);
      for (let i = 0; i < filters.length - 1; i++) filters[i].connect(filters[i + 1]);
      filters[filters.length - 1].connect(comp);
      comp.connect(analyser);
      analyser.connect(createdCtx.destination);

      this.ctx = createdCtx;
      this.deckGains = [g0, g1];
      this.preamp = preamp;
      this.eqFilters = filters;
      this.compressor = comp;
      this.analyser = analyser;
      this.vizData = new Uint8Array(analyser.frequencyBinCount);
      this.applyDsp();
    } catch {
      this.graphFailed = true;
      if (createdCtx) {
        void createdCtx.close().catch(() => {});
      }
    }
  }

  private applyDsp(): void {
    const volLinear = Math.max(0, Math.min(1, this.volume / 100));
    this.directDeck.volume = volLinear;
    this.directDeck.playbackRate = this.playbackRate;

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

  private emitTickOnce(): void {
    const d = this.activeElement();
    const dur = Number.isFinite(d.duration) && d.duration > 0 ? d.duration : 0;
    this.onTickCb?.({
      currentTime: Number.isFinite(d.currentTime) ? d.currentTime : 0,
      duration: dur,
      paused: d.paused,
      buffering: !d.paused && d.readyState < 3,
      ended: d.ended,
    });
  }

  private startTicker(): void {
    if (this.tickTimer !== null) return;
    this.tickTimer = window.setInterval(() => {
      const d = this.activeElement();
      this.emitTickOnce();
      if (d.paused) {
        this.stopTicker();
        return;
      }
      if (!this.usingDirect && this.onVizCb && this.analyser && this.vizData) {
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
    const myGen = ++this.loadGen;
    this.clearFadeTimer();

    // Only local virtual-host files have guaranteed CORS headers for Web Audio EQ
    const useWebAudio = isLocalVirtualHostUrl(url);

    if (!useWebAudio) {
      this.usingDirect = true;
      this.clearDeckSrc(this.decks[0]);
      this.clearDeckSrc(this.decks[1]);
      if (this.deckGains && this.ctx) {
        const now = this.ctx.currentTime;
        this.deckGains[0].gain.cancelScheduledValues(now);
        this.deckGains[1].gain.cancelScheduledValues(now);
        this.deckGains[0].gain.setValueAtTime(0, now);
        this.deckGains[1].gain.setValueAtTime(0, now);
      }
      this.directDeck.src = url;
      this.applyDsp();
      this.startTicker();
      try {
        await this.directDeck.play();
      } catch {
        // ignore abort/autoplay errors on rapid switch
      }
      if (myGen !== this.loadGen) {
        this.directDeck.pause();
      }
      return;
    }

    this.usingDirect = false;
    this.clearDeckSrc(this.directDeck);
    this.ensureGraph();

    const outIdx = this.activeIdx;
    const inIdx: 0 | 1 = outIdx === 0 ? 1 : 0;
    const outDeck = this.decks[outIdx];
    const inDeck = this.decks[inIdx];
    const useFade =
      this.crossfadeSec > 0 &&
      !outDeck.paused &&
      Boolean(outDeck.getAttribute('src')) &&
      Boolean(this.deckGains && this.ctx);

    inDeck.crossOrigin = 'anonymous';
    inDeck.src = url;
    inDeck.playbackRate = this.playbackRate;
    this.activeIdx = inIdx;

    if (useFade && this.deckGains && this.ctx) {
      const now = this.ctx.currentTime;
      const dur = Math.min(8, Math.max(0.5, this.crossfadeSec));
      const inGain = this.deckGains[inIdx].gain;
      const outGain = this.deckGains[outIdx].gain;
      inGain.cancelScheduledValues(now);
      outGain.cancelScheduledValues(now);
      inGain.setValueAtTime(0.001, now);
      inGain.linearRampToValueAtTime(1, now + dur);
      outGain.setValueAtTime(Math.max(0.001, outGain.value), now);
      outGain.linearRampToValueAtTime(0, now + dur);
      this.fadeOutTimer = window.setTimeout(() => {
        this.fadeOutTimer = null;
        if (this.activeIdx !== outIdx || this.usingDirect) {
          this.clearDeckSrc(outDeck);
        }
      }, dur * 1000 + 80);
    } else {
      this.clearDeckSrc(outDeck);
      if (this.deckGains && this.ctx) {
        const now = this.ctx.currentTime;
        this.deckGains[outIdx].gain.cancelScheduledValues(now);
        this.deckGains[inIdx].gain.cancelScheduledValues(now);
        this.deckGains[outIdx].gain.setValueAtTime(0, now);
        this.deckGains[inIdx].gain.setValueAtTime(1, now);
      }
    }

    this.applyDsp();
    this.startTicker();
    try {
      await inDeck.play();
    } catch {
      // ignore abort/autoplay errors on rapid switch
    }
    if (myGen !== this.loadGen) {
      inDeck.pause();
    }
  }

  play(): void {
    if (!this.usingDirect) this.ensureGraph();
    this.startTicker();
    void this.activeElement().play().catch(() => {});
  }

  pause(): void {
    this.loadGen++;
    this.clearFadeTimer();
    this.decks[0].pause();
    this.decks[1].pause();
    this.directDeck.pause();
    this.stopTicker();
    this.emitTickOnce();
  }

  stop(): void {
    this.loadGen++;
    this.clearFadeTimer();
    this.clearDeckSrc(this.decks[0]);
    this.clearDeckSrc(this.decks[1]);
    this.clearDeckSrc(this.directDeck);
    this.stopTicker();
  }

  dispose(): void {
    this.stop();
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }

  seek(sec: number): void {
    const d = this.activeElement();
    if (Number.isFinite(sec) && Number.isFinite(d.duration) && d.duration > 0) {
      d.currentTime = Math.max(0, Math.min(d.duration, sec));
      this.emitTickOnce();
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
