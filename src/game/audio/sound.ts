/**
 * Procedural Web Audio synthesizer for Project-Rouge.
 * Zero external audio licensing risk — 100% original commercial-safe SFX & ambient drone.
 */

class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  private ambientGain: GainNode | null = null;
  private ambientStarted = false;

  public setMuted(m: boolean) {
    this.muted = m;
    if (this.ambientGain && this.ctx) {
      this.ambientGain.gain.setTargetAtTime(m ? 0 : 0.045, this.ctx.currentTime, 0.2);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  private ensureCtx(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public startAmbient(): void {
    if (this.ambientStarted) return;
    const ctx = this.ensureCtx();
    if (!ctx) return;
    this.ambientStarted = true;

    const gain = ctx.createGain();
    gain.gain.value = this.muted ? 0 : 0.045;
    gain.connect(ctx.destination);
    this.ambientGain = gain;

    // Low cavern fifth drone (D2 + A2)
    [73.42, 110.0].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? "triangle" : "sine";
      osc.frequency.value = freq;
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 180;
      osc.connect(filter);
      filter.connect(gain);
      osc.start();
    });
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType = "triangle",
    volume = 0.14
  ): void {
    if (this.muted) return;
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  public playNoise(duration = 0.14, cutoff = 900, volume = 0.12): void {
    if (this.muted) return;
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const bufferSize = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = cutoff;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    noise.start();
  }

  public step(): void {
    this.playNoise(0.055, 520, 0.06);
  }

  public hit(isCrit = false): void {
    this.playNoise(isCrit ? 0.22 : 0.12, isCrit ? 1900 : 1200, isCrit ? 0.2 : 0.13);
    this.playTone(isCrit ? 260 : 170, 52, isCrit ? 0.24 : 0.14, "sawtooth", isCrit ? 0.16 : 0.1);
  }

  public miss(): void {
    this.playTone(320, 140, 0.12, "sine", 0.06);
  }

  public spell(): void {
    this.playTone(540, 160, 0.28, "triangle", 0.12);
    this.playNoise(0.24, 1400, 0.1);
  }

  public heal(): void {
    this.playTone(392, 587.33, 0.22, "sine", 0.1);
    setTimeout(() => this.playTone(523.25, 783.99, 0.28, "sine", 0.09), 90);
  }

  public boonChime(): void {
    this.playTone(440, 554.37, 0.24, "triangle", 0.1);
    setTimeout(() => this.playTone(554.37, 659.25, 0.28, "triangle", 0.1), 100);
    setTimeout(() => this.playTone(659.25, 880, 0.42, "sine", 0.11), 210);
  }

  public uiClick(): void {
    this.playTone(480, 310, 0.05, "triangle", 0.05);
  }

  public bossGong(): void {
    this.playTone(110, 68, 1.1, "sawtooth", 0.12);
    this.playNoise(0.45, 420, 0.12);
  }
}

export const sound = new SoundEngine();
