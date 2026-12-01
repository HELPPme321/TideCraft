import { PartMaterialKind } from '../types';
import { clamp } from '../utils/math';

const PENTATONIC_HZ = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25, 783.99];

export class SoundscapeEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;

  // Continuous ambient layers
  private oceanGain: GainNode | null = null;
  private oceanFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private rainGain: GainNode | null = null;
  private fireGain: GainNode | null = null;
  private vortexGain: GainNode | null = null;
  private vortexOsc: OscillatorNode | null = null;

  private noiseBuffer: AudioBuffer | null = null;
  private pinkBuffer: AudioBuffer | null = null;

  public volume = 0.65;
  public muted = false;
  private unlocked = false;

  // Cooldowns to keep foley serene and never overwhelming
  private lastSplashTime = 0;
  private lastCreakTime = 0;
  private lastGroanTime = 0;
  private lastSizzleTime = 0;
  private fireCrackleTimer = 0;
  private noteIndex = 0;

  public setVolume(v: number): void {
    this.volume = clamp(v, 0, 1);
    this.applyMasterGain();
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    this.applyMasterGain();
  }

  private applyMasterGain(): void {
    if (!this.ctx || !this.masterGain) return;
    const target = this.muted ? 0 : this.volume * 0.65;
    this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.06);
  }

  public unlock(): void {
    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;
      this.unlocked = true;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : this.volume * 0.65;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Generate reusable 3-second white & pink noise buffers
      const len = ctx.sampleRate * 3;
      const white = ctx.createBuffer(1, len, ctx.sampleRate);
      const pink = ctx.createBuffer(1, len, ctx.sampleRate);
      const wd = white.getChannelData(0);
      const pd = pink.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        wd[i] = w;
        // Paul Kellet pink noise filter
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.96900 * b2 + w * 0.1538520;
        b3 = 0.86650 * b3 + w * 0.3104856;
        b4 = 0.55000 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.0168980;
        pd[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.055;
        b6 = w * 0.115926;
      }
      this.noiseBuffer = white;
      this.pinkBuffer = pink;

      // 1. Breathing Ocean (low-pass pink noise)
      const oceanSrc = ctx.createBufferSource();
      oceanSrc.buffer = pink;
      oceanSrc.loop = true;
      const oceanFilter = ctx.createBiquadFilter();
      oceanFilter.type = 'lowpass';
      oceanFilter.frequency.value = 320;
      oceanFilter.Q.value = 0.8;
      const oceanGain = ctx.createGain();
      oceanGain.gain.value = 0.16;
      oceanSrc.connect(oceanFilter).connect(oceanGain).connect(master);
      oceanSrc.start();
      this.oceanFilter = oceanFilter;
      this.oceanGain = oceanGain;

      // 2. Howling Wind (resonant band-pass pink noise)
      const windSrc = ctx.createBufferSource();
      windSrc.buffer = pink;
      windSrc.loop = true;
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 440;
      windFilter.Q.value = 3.2;
      const windGain = ctx.createGain();
      windGain.gain.value = 0.0;
      windSrc.connect(windFilter).connect(windGain).connect(master);
      windSrc.start();
      this.windFilter = windFilter;
      this.windGain = windGain;

      // 3. Soft Rain Hiss (high-pass white noise)
      const rainSrc = ctx.createBufferSource();
      rainSrc.buffer = white;
      rainSrc.loop = true;
      const rainFilter = ctx.createBiquadFilter();
      rainFilter.type = 'bandpass';
      rainFilter.frequency.value = 2400;
      rainFilter.Q.value = 0.7;
      const rainGain = ctx.createGain();
      rainGain.gain.value = 0.0;
      rainSrc.connect(rainFilter).connect(rainGain).connect(master);
      rainSrc.start();
      this.rainGain = rainGain;

      // 4. Ocean Fire Low Roar
      const fireSrc = ctx.createBufferSource();
      fireSrc.buffer = pink;
      fireSrc.loop = true;
      const fireFilter = ctx.createBiquadFilter();
      fireFilter.type = 'bandpass';
      fireFilter.frequency.value = 180;
      fireFilter.Q.value = 1.4;
      const fireGain = ctx.createGain();
      fireGain.gain.value = 0.0;
      fireSrc.connect(fireFilter).connect(fireGain).connect(master);
      fireSrc.start();
      this.fireGain = fireGain;

      // 5. Maelstrom Sub-bass Whirlpool Rumble
      const vortexOsc = ctx.createOscillator();
      vortexOsc.type = 'sine';
      vortexOsc.frequency.value = 48;
      const vortexGain = ctx.createGain();
      vortexGain.gain.value = 0.0;
      vortexOsc.connect(vortexGain).connect(master);
      vortexOsc.start();
      this.vortexOsc = vortexOsc;
      this.vortexGain = vortexGain;
    } catch {
      // Ignore if AudioContext cannot initialize
    }
  }

  public updateAmbience(params: {
    dt: number;
    waveEnergy: number;     // 0..1
    boatSpeed: number;      // 0..1
    windIntensity: number;  // 0..1
    rainIntensity: number;  // 0..1
    fireProximity: number;  // 0..1
    vortexProximity: number;// 0..1
    time: number;
  }): void {
    if (!this.ctx || !this.oceanGain || !this.oceanFilter) return;
    const t = this.ctx.currentTime;

    // Gentle rhythmic breathing of ocean swells
    const swellBreath = 0.8 + 0.25 * Math.sin(params.time * 0.65);
    const oceanVol = clamp((0.14 + params.waveEnergy * 0.24 + params.boatSpeed * 0.1) * swellBreath, 0.08, 0.45);
    const oceanFreq = 220 + params.waveEnergy * 520 + params.boatSpeed * 260;
    this.oceanGain.gain.setTargetAtTime(oceanVol, t, 0.12);
    this.oceanFilter.frequency.setTargetAtTime(oceanFreq, t, 0.15);

    if (this.windGain && this.windFilter) {
      const wVol = clamp(params.windIntensity * 0.24, 0, 0.28);
      const wFreq = 260 + params.windIntensity * 580 + Math.sin(params.time * 1.4) * 90;
      this.windGain.gain.setTargetAtTime(wVol, t, 0.15);
      this.windFilter.frequency.setTargetAtTime(clamp(wFreq, 180, 1200), t, 0.18);
    }

    if (this.rainGain) {
      this.rainGain.gain.setTargetAtTime(clamp(params.rainIntensity * 0.11, 0, 0.14), t, 0.2);
    }

    if (this.fireGain) {
      this.fireGain.gain.setTargetAtTime(clamp(params.fireProximity * 0.26, 0, 0.3), t, 0.14);
      if (params.fireProximity > 0.15) {
        this.fireCrackleTimer -= params.dt;
        if (this.fireCrackleTimer <= 0) {
          this.fireCrackleTimer = 0.07 + Math.random() * 0.18;
          this.playFireCrackle(params.fireProximity);
        }
      }
    }

    if (this.vortexGain && this.vortexOsc) {
      this.vortexGain.gain.setTargetAtTime(clamp(params.vortexProximity * 0.22, 0, 0.26), t, 0.15);
      this.vortexOsc.frequency.setTargetAtTime(42 + params.vortexProximity * 22, t, 0.15);
    }
  }

  private playFireCrackle(intensity: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.value = 1400 + Math.random() * 2400;
    filt.Q.value = 4;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.exponentialRampToValueAtTime(0.05 * intensity, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
    src.connect(filt).connect(g).connect(this.masterGain);
    src.start(t, Math.random() * 2, 0.06);
  }

  public playSplash(intensity: number): void {
    if (!this.ctx || !this.masterGain || !this.pinkBuffer) return;
    const now = this.ctx.currentTime;
    if (now - this.lastSplashTime < 0.09) return;
    this.lastSplashTime = now;

    const mag = clamp(intensity, 0.15, 1.2);
    const src = this.ctx.createBufferSource();
    src.buffer = this.pinkBuffer;
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(520 + mag * 650, now);
    filt.frequency.exponentialRampToValueAtTime(210, now + 0.28 + mag * 0.18);
    filt.Q.value = 1.1;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.24 * mag, now + 0.025);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.32 + mag * 0.22);

    src.connect(filt).connect(g).connect(this.masterGain);
    src.start(now, Math.random() * 1.5, 0.65);
  }

  public playCreak(stress: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    if (now - this.lastCreakTime < 0.35) return;
    this.lastCreakTime = now;

    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    const base = 95 + Math.random() * 55;
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(base * 0.62, now + 0.24);

    const filt = this.ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.value = 340;
    filt.Q.value = 5;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.11 * clamp(stress, 0.2, 1), now + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0005, now + 0.28);

    osc.connect(filt).connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.3);
  }

  public playHullGroan(intensity: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    if (now - this.lastGroanTime < 0.55) return;
    this.lastGroanTime = now;

    const mag = clamp(intensity, 0.25, 1.0);
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    const f0 = 62 + Math.random() * 24;
    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.exponentialRampToValueAtTime(f0 * 0.72, now + 0.52);

    const filt = this.ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(260, now);
    filt.Q.value = 4.5;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.14 * mag, now + 0.09);
    g.gain.exponentialRampToValueAtTime(0.0005, now + 0.56);

    osc.connect(filt).connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.6);
  }

  public playMaterialBreak(material: PartMaterialKind, chunkSize = 1): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const scale = clamp(0.75 + chunkSize * 0.16, 0.8, 1.35);

    if (material === 'wood' || material === 'cork' || material === 'rubber') {
      // Deep timber crack / snap + splinter transient
      if (this.noiseBuffer) {
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const filt = this.ctx.createBiquadFilter();
        filt.type = 'bandpass';
        filt.frequency.setValueAtTime(980, now);
        filt.frequency.exponentialRampToValueAtTime(240, now + 0.19);
        filt.Q.value = 2.2;
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(0.28 * scale, now + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0008, now + 0.24);
        src.connect(filt).connect(g).connect(this.masterGain);
        src.start(now, Math.random() * 1.2, 0.28);
      }
      const thump = this.ctx.createOscillator();
      thump.type = 'triangle';
      thump.frequency.setValueAtTime(160, now);
      thump.frequency.exponentialRampToValueAtTime(48, now + 0.18);
      const tg = this.ctx.createGain();
      tg.gain.setValueAtTime(0.22 * scale, now);
      tg.gain.exponentialRampToValueAtTime(0.0006, now + 0.22);
      thump.connect(tg).connect(this.masterGain);
      thump.start(now);
      thump.stop(now + 0.24);
    } else if (material === 'steel' || material === 'obsidian') {
      // Metallic rivet pop + resonant screech/clang
      const freqs = [310, 585, 1120];
      freqs.forEach((f, idx) => {
        if (!this.ctx || !this.masterGain) return;
        const osc = this.ctx.createOscillator();
        osc.type = idx === 0 ? 'sawtooth' : 'square';
        osc.frequency.setValueAtTime(f * (0.95 + Math.random() * 0.1), now + idx * 0.012);
        osc.frequency.exponentialRampToValueAtTime(f * 0.78, now + 0.32);
        const filt = this.ctx.createBiquadFilter();
        filt.type = 'bandpass';
        filt.frequency.value = f * 1.2;
        filt.Q.value = 6;
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.001, now + idx * 0.012);
        g.gain.linearRampToValueAtTime(0.11 * scale, now + idx * 0.012 + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0004, now + 0.36);
        osc.connect(filt).connect(g).connect(this.masterGain);
        osc.start(now + idx * 0.012);
        osc.stop(now + 0.4);
      });
    } else {
      // Shattered lantern glass tinkle
      for (let i = 0; i < 4; i++) {
        const osc = this.ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = 1850 + Math.random() * 1900;
        const g = this.ctx.createGain();
        const t = now + i * 0.025;
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.065 * scale, t + 0.005);
        g.gain.exponentialRampToValueAtTime(0.0004, t + 0.18);
        osc.connect(g).connect(this.masterGain);
        osc.start(t);
        osc.stop(t + 0.2);
      }
    }
  }

  public playSizzle(intensity: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    if (now - this.lastSizzleTime < 0.2) return;
    this.lastSizzleTime = now;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'highpass';
    filt.frequency.value = 3200;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.08 * clamp(intensity, 0.2, 1), now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0005, now + 0.34);

    src.connect(filt).connect(g).connect(this.masterGain);
    src.start(now, Math.random() * 1.5, 0.38);
  }

  public playBellChime(intensity: number, pitchScale = 1.0): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const root = PENTATONIC_HZ[Math.floor(Math.random() * 5) + 3] * pitchScale;
    const partials = [1, 2.01, 2.98];
    const gains = [0.075, 0.028, 0.014];

    for (let i = 0; i < partials.length; i++) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = root * partials[i];
      const g = this.ctx.createGain();
      const peak = gains[i] * clamp(intensity, 0.2, 1);
      g.gain.setValueAtTime(0.0005, now);
      g.gain.linearRampToValueAtTime(peak, now + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0002, now + 1.15 / (i + 1));
      osc.connect(g).connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 1.25);
    }
  }

  public playIceClink(intensity: number, shattered: boolean): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const count = shattered ? 5 : 2;
    for (let i = 0; i < count; i++) {
      const delay = i * 0.035;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = 1150 + Math.random() * 1400;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0005, now + delay);
      g.gain.linearRampToValueAtTime(0.075 * clamp(intensity, 0.25, 1), now + delay + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0003, now + delay + (shattered ? 0.38 : 0.2));
      osc.connect(g).connect(this.masterGain);
      osc.start(now + delay);
      osc.stop(now + delay + 0.42);
    }
  }

  public playMeteorImpact(intensity: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    // Deep warm sub-thud + splash roar
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(145, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.55);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.26 * intensity, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.65);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.7);

    this.playSplash(intensity * 1.15);
  }

  public playThunder(capturedByRod: boolean): void {
    if (!this.ctx || !this.masterGain || !this.pinkBuffer) return;
    const now = this.ctx.currentTime;

    if (capturedByRod) {
      // Clean shimmering capacitor charge chord!
      [523.25, 659.25, 1046.5].forEach((freq, idx) => {
        if (!this.ctx || !this.masterGain) return;
        const osc = this.ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + idx * 0.04);
        osc.frequency.exponentialRampToValueAtTime(freq * 1.12, now + 0.45);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.001, now + idx * 0.04);
        g.gain.linearRampToValueAtTime(0.08, now + idx * 0.04 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0005, now + 0.65);
        osc.connect(g).connect(this.masterGain);
        osc.start(now + idx * 0.04);
        osc.stop(now + 0.7);
      });
    }

    // Distant rolling thunder rumble
    const src = this.ctx.createBufferSource();
    src.buffer = this.pinkBuffer;
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(240, now);
    filt.frequency.exponentialRampToValueAtTime(68, now + 1.8);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.32, now + 0.08);
    g.gain.exponentialRampToValueAtTime(0.001, now + 2.1);
    src.connect(filt).connect(g).connect(this.masterGain);
    src.start(now, Math.random(), 2.2);
  }

  public playDrydockNote(remove = false): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const idx = remove ? Math.max(0, (this.noteIndex - 1 + PENTATONIC_HZ.length) % PENTATONIC_HZ.length) : this.noteIndex % PENTATONIC_HZ.length;
    this.noteIndex = (this.noteIndex + (remove ? 0 : 1)) % PENTATONIC_HZ.length;
    const freq = PENTATONIC_HZ[idx] * (remove ? 0.75 : 1.0);

    // Warm wooden marimba tone (fundamental + soft 4th harmonic)
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.14, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0004, now + 0.28);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.3);
  }

  public playCratePickup(rare: boolean): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const notes = rare ? [523.25, 659.25, 783.99, 1046.5] : [440, 587.33];
    notes.forEach((f, i) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = f;
      const g = this.ctx.createGain();
      const t = now + i * 0.065;
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.09, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0004, t + 0.42);
      osc.connect(g).connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.45);
    });
  }

  public playBoosterBurst(): void {
    if (!this.ctx || !this.masterGain || !this.pinkBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.pinkBuffer;
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(320, now);
    filt.frequency.exponentialRampToValueAtTime(920, now + 0.25);
    filt.frequency.exponentialRampToValueAtTime(280, now + 1.2);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.24, now + 0.08);
    g.gain.exponentialRampToValueAtTime(0.001, now + 1.35);
    src.connect(filt).connect(g).connect(this.masterGain);
    src.start(now, 0, 1.4);
  }

  public playSunriseChord(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    // Warm resolving Fmaj9 -> Cmaj9 ambient sunrise progression
    const chords = [
      [174.61, 220.0, 261.63, 329.63, 392.0],
      [130.81, 196.0, 246.94, 293.66, 329.63],
    ];
    chords.forEach((chord, cIdx) => {
      const start = now + cIdx * 2.1;
      chord.forEach((freq, i) => {
        if (!this.ctx || !this.masterGain) return;
        const osc = this.ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = freq;
        const g = this.ctx.createGain();
        const t = start + i * 0.14;
        g.gain.setValueAtTime(0.0005, t);
        g.gain.linearRampToValueAtTime(0.055, t + 0.75);
        g.gain.exponentialRampToValueAtTime(0.0004, t + 3.2);
        osc.connect(g).connect(this.masterGain);
        osc.start(t);
        osc.stop(t + 3.3);
      });
    });
  }
}
