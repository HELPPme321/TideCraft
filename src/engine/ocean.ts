import {
  BubblePlume,
  DisasterDefinition,
  DisasterPalette,
  FireSlick,
  LeviathanState,
  MaelstromField,
  WaveComponent,
  Waterspout,
} from '../types';
import { HARBOR_PALETTE, POST_STORM_PALETTES } from '../data/disasters';
import { clamp, lerp, lerpPalette, randRange, smoothstep } from '../utils/math';

export interface TsunamiWave {
  x: number;
  speed: number;
  height: number;
  width: number;
  drawdown: number;
  active: boolean;
}

export interface OceanSample {
  height: number;      // world Y of surface (negative = higher wave crest, positive = deeper trough)
  slope: number;       // dy/dx
  vx: number;          // orbital + current horizontal velocity
  vy: number;          // orbital vertical velocity
  density: number;     // 0.5..1.0 (lower over volcanic bubble plumes)
  fireIntensity: number; // 0..1 surface flame intensity
  foamIntensity: number; // 0..1 crest/wake foam
}

const SPRING_NODES = 240;
const SPRING_DX = 16; // 3840px wide interactive heightfield window

export class OceanEngine {
  public time = 0;
  public calmFactor = 1.0; // 1 = peaceful harbor/sunrise, 0 = full disaster
  public isHarbor = true;
  public disaster: DisasterDefinition | null = null;
  public stormProgress = 0; // 0..1
  public eyeCalmness = 0;   // 0..1 inside Typhoon Eye

  // Gravity (world px/s^2, positive downward)
  public baseGravity = 560;
  public currentGravity = 560;
  public gravityFactor = 1.0; // modulated during Blood Moon Tide

  // Wind
  public windX = 18;
  public windGustPhase = 0;

  // 1D Interactive Spring-Mass Heightfield (world-anchored sliding window)
  public originIndex = -Math.floor(SPRING_NODES / 2); // world x = (originIndex + i) * SPRING_DX
  public springH = new Float32Array(SPRING_NODES);
  public springV = new Float32Array(SPRING_NODES);
  public springFoam = new Float32Array(SPRING_NODES);

  // Active wave spectrum
  private activeWaves: WaveComponent[] = [
    { amplitude: 6, wavelength: 380, speed: 45, phase: 0, steepness: 0.1 },
    { amplitude: 3, wavelength: 190, speed: 65, phase: 1.2, steepness: 0.08 },
  ];

  // Environmental hazard fields
  public tsunamis: TsunamiWave[] = [];
  public fireSlicks: FireSlick[] = [];
  public bubblePlumes: BubblePlume[] = [];
  public maelstroms: MaelstromField[] = [];
  public waterspouts: Waterspout[] = [];
  public leviathan: LeviathanState = {
    active: false,
    x: 0,
    y: 220,
    vx: 110,
    vy: 0,
    phase: 0,
    segments: [],
    breachTimer: 6,
    glowIntensity: 0,
  };

  // Timers for spawning dynamic wave events
  private tsunamiTimer = 4;
  private slickTimer = 1.5;
  private plumeTimer = 2.0;

  // Current interpolated visual palette
  public currentPalette: DisasterPalette = { ...HARBOR_PALETTE };
  public lightningAmbientFlash = 0;

  public resetForHarbor(centerX = 0): void {
    this.isHarbor = true;
    this.disaster = null;
    this.calmFactor = 1.0;
    this.stormProgress = 0;
    this.eyeCalmness = 0;
    this.gravityFactor = 1.0;
    this.currentGravity = this.baseGravity;
    this.tsunamis = [];
    this.fireSlicks = [];
    this.bubblePlumes = [];
    this.maelstroms = [];
    this.waterspouts = [];
    this.leviathan.active = false;
    this.springH.fill(0);
    this.springV.fill(0);
    this.springFoam.fill(0);
    this.recenterSpringGrid(centerX);
    this.activeWaves = [
      { amplitude: 5.5, wavelength: 360, speed: 42, phase: 0, steepness: 0.1 },
      { amplitude: 2.5, wavelength: 180, speed: 60, phase: 1.4, steepness: 0.08 },
    ];
    this.currentPalette = { ...HARBOR_PALETTE };
  }

  public startDisaster(disaster: DisasterDefinition, boatX: number): void {
    this.isHarbor = false;
    this.disaster = disaster;
    this.calmFactor = 0.0;
    this.stormProgress = 0;
    this.eyeCalmness = 0;
    this.gravityFactor = 1.0;
    this.currentGravity = this.baseGravity;
    this.tsunamis = [];
    this.fireSlicks = [];
    this.bubblePlumes = [];
    this.maelstroms = [];
    this.waterspouts = [];
    this.springH.fill(0);
    this.springV.fill(0);
    this.springFoam.fill(0);
    this.recenterSpringGrid(boatX);

    this.activeWaves = disaster.waves.map((w) => ({ ...w }));
    this.tsunamiTimer = 5.5;
    this.slickTimer = 0.8;
    this.plumeTimer = 1.4;

    // Initialize hazard entities immediately so the ocean feels alive right away
    if (disaster.hasOceanFire) {
      for (let i = 0; i < 4; i++) {
        this.fireSlicks.push({
          x: boatX + 260 + i * 320 + randRange(-80, 80),
          width: randRange(95, 175),
          intensity: randRange(0.75, 1.0),
          age: 0,
          maxAge: randRange(18, 28),
          seed: Math.random() * 100,
        });
      }
      for (let i = 0; i < 2; i++) {
        this.bubblePlumes.push({
          x: boatX + 350 + i * 480,
          width: randRange(130, 190),
          strength: randRange(0.36, 0.48),
          phase: Math.random() * Math.PI * 2,
          life: 0,
          maxLife: randRange(14, 22),
        });
      }
    }

    if (disaster.hasMaelstrom) {
      this.maelstroms.push({
        x: boatX + 440,
        radius: 265,
        depth: 138,
        swirlStrength: 270,
        vx: -26,
        phase: 0,
      });
    }

    if (disaster.hasWaterspouts) {
      this.waterspouts.push(
        {
          x: boatX + 390,
          radius: 98,
          liftStrength: 680,
          vx: -32,
          phase: 0,
          height: 540,
        },
        {
          x: boatX - 420,
          radius: 86,
          liftStrength: 620,
          vx: 38,
          phase: 2.4,
          height: 510,
        }
      );
    }

    if (disaster.hasLeviathan) {
      this.leviathan = {
        active: true,
        x: boatX - 520,
        y: 195,
        vx: 148,
        vy: 0,
        phase: 0,
        segments: Array.from({ length: 18 }, (_, i) => ({
          x: boatX - 520 - i * 36,
          y: 195,
          r: Math.max(8, 34 * Math.sin(((i + 1) / 19) * Math.PI) * (i < 3 ? 0.92 : 1.0)),
        })),
        breachTimer: 4.5,
        glowIntensity: 1.0,
      };
    } else {
      this.leviathan.active = false;
    }

    this.currentPalette = { ...disaster.palette };
  }

  public recenterSpringGrid(centerWorldX: number): void {
    const desiredOrigin = Math.floor(centerWorldX / SPRING_DX) - Math.floor(SPRING_NODES / 2);
    const shift = desiredOrigin - this.originIndex;
    if (shift === 0) return;

    if (Math.abs(shift) >= SPRING_NODES) {
      this.springH.fill(0);
      this.springV.fill(0);
      this.springFoam.fill(0);
    } else if (shift > 0) {
      // Shift left in array
      this.springH.copyWithin(0, shift);
      this.springV.copyWithin(0, shift);
      this.springFoam.copyWithin(0, shift);
      this.springH.fill(0, SPRING_NODES - shift);
      this.springV.fill(0, SPRING_NODES - shift);
      this.springFoam.fill(0, SPRING_NODES - shift);
    } else {
      const s = -shift;
      this.springH.copyWithin(s, 0, SPRING_NODES - s);
      this.springV.copyWithin(s, 0, SPRING_NODES - s);
      this.springFoam.copyWithin(s, 0, SPRING_NODES - s);
      this.springH.fill(0, 0, s);
      this.springV.fill(0, 0, s);
      this.springFoam.fill(0, 0, s);
    }
    this.originIndex = desiredOrigin;
  }

  public injectSplash(worldX: number, impulseVelY: number, radiusPx = 38, foamAmount = 0.65): void {
    const centerIdx = worldX / SPRING_DX - this.originIndex;
    const radIdx = Math.max(1, Math.ceil(radiusPx / SPRING_DX));
    const iMin = Math.max(1, Math.floor(centerIdx - radIdx));
    const iMax = Math.min(SPRING_NODES - 2, Math.ceil(centerIdx + radIdx));
    for (let i = iMin; i <= iMax; i++) {
      const dist = Math.abs(i - centerIdx) / radIdx;
      const w = Math.cos(clamp(dist, 0, 1) * Math.PI * 0.5);
      const w2 = w * w;
      this.springV[i] = clamp(this.springV[i] + impulseVelY * w2, -520, 520);
      this.springFoam[i] = clamp(this.springFoam[i] + foamAmount * w2, 0, 1.5);
    }
  }

  public step(dt: number, boatX: number, stormProgress: number, inSunrise: boolean): void {
    this.time += dt;
    this.stormProgress = stormProgress;
    this.lightningAmbientFlash = Math.max(0, this.lightningAmbientFlash - dt * 3.8);

    // Smoothly transition calmFactor
    const targetCalm = this.isHarbor ? 1.0 : inSunrise ? 1.0 : 0.0;
    this.calmFactor = lerp(this.calmFactor, targetCalm, clamp(dt * (inSunrise ? 0.45 : 1.2), 0, 1));

    // Super Typhoon Eye of the Storm (midway glassy calm)
    if (this.disaster?.hasEyeOfStorm && !inSunrise && !this.isHarbor) {
      const eyeIn = smoothstep(0.36, 0.44, stormProgress);
      const eyeOut = 1.0 - smoothstep(0.55, 0.64, stormProgress);
      this.eyeCalmness = eyeIn * eyeOut;
    } else {
      this.eyeCalmness = lerp(this.eyeCalmness, 0, clamp(dt * 2, 0, 1));
    }

    // Effective storm intensity (0 in harbor/sunrise, drops to 0.14 in Typhoon Eye)
    const stormAmp = (1 - this.calmFactor) * (1 - this.eyeCalmness * 0.86);

    // Blood Moon Gravity modulation
    if (this.disaster?.hasBloodMoonGravity && !inSunrise && !this.isHarbor) {
      // Periodic surreal low-gravity pulse (down to 0.36g for dreamy hang-time!)
      const pulse = 0.5 + 0.5 * Math.sin(this.time * 0.65 - Math.PI * 0.5);
      const targetG = lerp(1.02, 0.36, Math.pow(pulse, 1.4) * stormAmp);
      this.gravityFactor = lerp(this.gravityFactor, targetG, clamp(dt * 3, 0, 1));
    } else {
      this.gravityFactor = lerp(this.gravityFactor, 1.0, clamp(dt * 2.5, 0, 1));
    }
    this.currentGravity = this.baseGravity * this.gravityFactor;

    // Wind calculation with organic gusts
    this.windGustPhase += dt * 0.85;
    if (this.isHarbor || !this.disaster) {
      this.windX = 18 + Math.sin(this.windGustPhase) * 8;
    } else {
      const gust =
        Math.sin(this.windGustPhase * 1.1) * 0.55 +
        Math.sin(this.windGustPhase * 2.7 + 1.3) * 0.3 +
        Math.cos(this.windGustPhase * 0.43) * 0.15;
      const base = this.disaster.windBase * stormAmp;
      const gustAmt = this.disaster.windGust * gust * stormAmp;
      this.windX = lerp(base + gustAmt, 16, this.calmFactor);
    }

    // Update Palette interpolation
    if (this.isHarbor || !this.disaster) {
      this.currentPalette = lerpPalette(this.currentPalette, HARBOR_PALETTE, clamp(dt * 2.5, 0, 1));
    } else {
      const postPal = POST_STORM_PALETTES[this.disaster.postStormSky];
      let targetPal = this.disaster.palette;
      if (this.eyeCalmness > 0.05) {
        targetPal = lerpPalette(targetPal, POST_STORM_PALETTES.sunrise, this.eyeCalmness * 0.65);
      }
      targetPal = lerpPalette(targetPal, postPal, this.calmFactor);
      this.currentPalette = lerpPalette(this.currentPalette, targetPal, clamp(dt * 2.2, 0, 1));
    }

    // Keep spring heightfield centered on boat
    this.recenterSpringGrid(boatX);

    // Step 1D Spring-Mass Wave Equation (stable explicit Euler with clamped Courant)
    // Substep twice inside ocean step for rock-solid crisp ripples
    const springSub = 2;
    const sdt = dt / springSub;
    const stiffness = 26.0;
    const spread = 240.0; // wave propagation speed squared / dx^2 scaled
    const damping = 1.65;

    for (let s = 0; s < springSub; s++) {
      for (let i = 1; i < SPRING_NODES - 1; i++) {
        const h = this.springH[i];
        const laplacian = this.springH[i - 1] + this.springH[i + 1] - 2 * h;
        const accel = -stiffness * h + spread * laplacian - damping * this.springV[i];
        this.springV[i] += accel * sdt;
      }
      // Open absorbing boundaries
      this.springH[0] *= 0.9;
      this.springH[SPRING_NODES - 1] *= 0.9;
      this.springV[0] *= 0.9;
      this.springV[SPRING_NODES - 1] *= 0.9;

      for (let i = 1; i < SPRING_NODES - 1; i++) {
        this.springH[i] = clamp(this.springH[i] + this.springV[i] * sdt, -165, 165);
        this.springFoam[i] = Math.max(0, this.springFoam[i] - sdt * 0.34);
      }
    }

    // Update Disaster-Specific Dynamic Fields
    if (!this.isHarbor && this.disaster) {
      this.updateTsunamis(dt, boatX, stormAmp);
      this.updateOceanFire(dt, boatX, stormAmp);
      this.updateMaelstroms(dt, boatX, stormAmp);
      this.updateWaterspouts(dt, boatX, stormAmp);
      this.updateLeviathan(dt, boatX, stormAmp);
    }
  }

  private updateTsunamis(dt: number, boatX: number, stormAmp: number): void {
    if (!this.disaster?.hasTsunami) return;
    if (stormAmp > 0.25) {
      this.tsunamiTimer -= dt;
      if (this.tsunamiTimer <= 0) {
        this.tsunamiTimer = randRange(12.5, 17.5);
        const fromRight = Math.random() < 0.78;
        this.tsunamis.push({
          x: boatX + (fromRight ? 1350 : -1350),
          speed: fromRight ? -205 : 195,
          height: randRange(145, 205),
          width: randRange(230, 300),
          drawdown: randRange(52, 74),
          active: true,
        });
      }
    }
    for (const t of this.tsunamis) {
      t.x += t.speed * dt;
      // Fade amplitude smoothly if storm is ending
      t.height *= 1 - (1 - stormAmp) * dt * 0.9;
      if (Math.abs(t.x - boatX) > 2200 || t.height < 12) {
        t.active = false;
      }
    }
    this.tsunamis = this.tsunamis.filter((t) => t.active);
  }

  private updateOceanFire(dt: number, boatX: number, stormAmp: number): void {
    if (!this.disaster?.hasOceanFire) return;
    // Advect slicks with local surface horizontal wave velocity + wind drift
    for (const slick of this.fireSlicks) {
      slick.age += dt;
      const sample = this.sampleBaseWave(slick.x);
      slick.x += (sample.vx * 0.45 + this.windX * 0.22) * dt;
      const lifeRatio = slick.age / slick.maxAge;
      const fade = lifeRatio < 0.12 ? lifeRatio / 0.12 : lifeRatio > 0.8 ? (1 - lifeRatio) / 0.2 : 1;
      slick.intensity = clamp(fade * stormAmp, 0, 1);
    }
    this.fireSlicks = this.fireSlicks.filter(
      (s) => s.age < s.maxAge && Math.abs(s.x - boatX) < 1650 && s.intensity > 0.01
    );

    if (stormAmp > 0.2) {
      this.slickTimer -= dt;
      if (this.slickTimer <= 0 && this.fireSlicks.length < 7) {
        this.slickTimer = randRange(2.4, 4.4);
        const side = Math.random() < 0.72 ? 1 : -1;
        this.fireSlicks.push({
          x: boatX + side * randRange(420, 960),
          width: randRange(90, 185),
          intensity: 0.1,
          age: 0,
          maxAge: randRange(16, 26),
          seed: Math.random() * 100,
        });
      }
    }

    // Boiling bubble plumes (lower local water density!)
    for (const p of this.bubblePlumes) {
      p.life += dt;
      p.phase += dt * 4.2;
      p.x += this.windX * 0.06 * dt;
    }
    this.bubblePlumes = this.bubblePlumes.filter(
      (p) => p.life < p.maxLife && Math.abs(p.x - boatX) < 1600
    );

    if (stormAmp > 0.2) {
      this.plumeTimer -= dt;
      if (this.plumeTimer <= 0 && this.bubblePlumes.length < 4) {
        this.plumeTimer = randRange(3.5, 6.0);
        this.bubblePlumes.push({
          x: boatX + randRange(-380, 720),
          width: randRange(125, 195),
          strength: randRange(0.38, 0.48),
          phase: Math.random() * Math.PI * 2,
          life: 0,
          maxLife: randRange(11, 18),
        });
      }
    }
  }

  private updateMaelstroms(dt: number, boatX: number, stormAmp: number): void {
    if (!this.disaster?.hasMaelstrom) return;
    for (const m of this.maelstroms) {
      m.phase += dt * 3.8;
      // Gently patrol across the boat's neighborhood so the player continually navigates around/through its rim
      const dx = boatX - m.x;
      const desiredVx = clamp(dx * 0.16 + Math.sin(this.time * 0.35) * 65, -78, 78);
      m.vx = lerp(m.vx, desiredVx, dt * 0.65);
      m.x += m.vx * dt;
      m.depth = lerp(0, 142, stormAmp);
      m.swirlStrength = lerp(0, 290, stormAmp);
    }
  }

  private updateWaterspouts(dt: number, boatX: number, stormAmp: number): void {
    if (!this.disaster?.hasWaterspouts) return;
    for (let i = 0; i < this.waterspouts.length; i++) {
      const w = this.waterspouts[i];
      w.phase += dt * 5.2;
      // Dance across the corridor relative to boat
      const targetOffset = Math.sin(this.time * 0.42 + i * Math.PI) * 520 + (i === 0 ? 110 : -110);
      const targetX = boatX + targetOffset;
      w.vx = lerp(w.vx, clamp((targetX - w.x) * 0.55, -135, 135), dt * 1.4);
      w.x += w.vx * dt;
      w.liftStrength = lerp(0, 700, stormAmp);
      // Churn the ocean right under the spout (dt-scaled for substep independence!)
      if (stormAmp > 0.2) {
        this.injectSplash(w.x, -Math.sin(w.phase) * 24 * stormAmp * dt * 60, w.radius * 0.65, 0.25 * dt * 10);
      }
    }
  }

  private updateLeviathan(dt: number, boatX: number, stormAmp: number): void {
    const lev = this.leviathan;
    if (!lev.active) return;

    lev.phase += dt * 2.1;
    lev.glowIntensity = lerp(0.3, 1.0, Math.max(0.25, stormAmp));

    // Patrol dramatically beneath and past the boat
    const dx = boatX - lev.x;
    if (dx > 1050) lev.vx = Math.abs(lev.vx);
    if (dx < -1050) lev.vx = -Math.abs(lev.vx);

    lev.breachTimer -= dt;
    let targetY = 205 + Math.sin(lev.phase * 0.7) * 55;
    if (lev.breachTimer <= 0 && stormAmp > 0.2) {
      // Periodic graceful shallow pass right below the hull, creating a glorious bioluminescent surge!
      const surgePhase = -lev.breachTimer;
      if (surgePhase < 4.2) {
        targetY = 68 - Math.sin((surgePhase / 4.2) * Math.PI) * 48;
      } else {
        lev.breachTimer = randRange(5.5, 9.0);
      }
    }
    if (stormAmp < 0.15) targetY = 290;

    lev.vy = lerp(lev.vy, (targetY - lev.y) * 1.6, dt * 2.2);
    lev.x += lev.vx * dt;
    lev.y += lev.vy * dt;

    // Follow-the-leader sinuous spine segments (graceful horizontal sea-dragon undulation!)
    if (lev.segments.length > 0) {
      lev.segments[0].x = lev.x;
      lev.segments[0].y = lev.y;
      const segDist = 34;
      const dir = Math.sign(lev.vx) || 1;
      for (let i = 1; i < lev.segments.length; i++) {
        const prev = lev.segments[i - 1];
        const curr = lev.segments[i];
        // Pull gently behind head along swim direction + clean sinusoidal body wave
        const targetX = prev.x - dir * segDist;
        const targetY = prev.y + Math.sin(lev.phase * 2.2 - i * 0.55) * 10;
        const sdx = lerp(curr.x, targetX, clamp(dt * 8, 0, 1)) - prev.x;
        const sdy = lerp(curr.y, targetY, clamp(dt * 8, 0, 1)) - prev.y;
        const d = Math.hypot(sdx, sdy) || 1;
        curr.x = prev.x + (sdx / d) * segDist;
        curr.y = prev.y + (sdy / d) * segDist;
      }
    }

    // When Leviathan glides near the surface, physically displace the 1D wave heightfield!
    const surfaceY = this.sampleBaseWave(lev.x).height;
    const clearance = lev.y - surfaceY;
    if (clearance < 135 && stormAmp > 0.15) {
      const proximity = clamp(1 - clearance / 135, 0, 1);
      // Upward crest ahead of its head, trailing wake behind
      this.injectSplash(lev.x + Math.sign(lev.vx) * 28, -92 * proximity * dt * 14, 78, 0.85 * proximity);
      if (lev.segments.length > 8) {
        const tail = lev.segments[10];
        this.injectSplash(tail.x, 48 * proximity * dt * 12, 62, 0.6 * proximity);
      }
    }
  }

  private sampleBaseWave(x: number): { height: number; slope: number; vx: number; vy: number } {
    const stormScale = lerp(1.0, 0.16, this.calmFactor) * (1 - this.eyeCalmness * 0.84);
    const harborBoost = this.isHarbor ? 1.0 : stormScale;

    let h = 0;
    let slope = 0;
    let vx = 0;
    let vy = 0;

    for (let i = 0; i < this.activeWaves.length; i++) {
      const w = this.activeWaves[i];
      const amp = w.amplitude * (this.isHarbor ? 1.0 : Math.max(0.14, harborBoost));
      const k = (Math.PI * 2) / w.wavelength;
      const omega = w.speed * k;
      const theta = k * x - omega * this.time + w.phase;
      const s = Math.sin(theta);
      const c = Math.cos(theta);

      // Sharpened Gerstner-like wave profile: steeper crests, broader troughs
      // Note: negative Y is UP!
      const steep = w.steepness;
      const crest = -amp * (s + 0.22 * steep * Math.cos(2 * theta));
      const dCrestDx = -amp * k * (c - 0.44 * steep * Math.sin(2 * theta));

      h += crest;
      slope += dCrestDx;
      // Orbital water velocity at surface
      vx += amp * omega * s * 0.55;
      vy += amp * omega * c * 0.55;
    }

    // Add Traveling Tsunami Waves (solitary crest with uncanny leading drawdown!)
    for (let i = 0; i < this.tsunamis.length; i++) {
      const t = this.tsunamis[i];
      const dir = Math.sign(t.speed);
      const dx = (x - t.x) * dir; // positive ahead of wave
      const u = dx / t.width;
      // Main tall wall centered at u = 0
      const crestEnv = Math.exp(-u * u * 1.15);
      // Leading drawdown trough ahead of the crest at u = +1.35
      const uDraw = (dx - t.width * 1.35) / (t.width * 0.9);
      const drawEnv = Math.exp(-uDraw * uDraw);

      const tH = -t.height * crestEnv + t.drawdown * drawEnv;
      const dCrest = (-t.height * crestEnv * (-2.3 * u) / t.width) * dir;
      const dDraw = (t.drawdown * drawEnv * (-2.0 * uDraw) / (t.width * 0.9)) * dir;

      h += tH;
      slope += dCrest + dDraw;
      vx += t.speed * crestEnv * 0.48;
      vy += dCrest * (-t.speed) * 0.25;
    }

    // Add Maelstrom funnel surface depression
    for (let i = 0; i < this.maelstroms.length; i++) {
      const m = this.maelstroms[i];
      const dx = x - m.x;
      const r2 = (dx * dx) / (m.radius * m.radius);
      if (r2 < 6.5) {
        const env = Math.exp(-r2 * 1.35);
        // Positive Y is deeper depression
        h += m.depth * env;
        slope += m.depth * env * (-2.7 * dx) / (m.radius * m.radius);
        // Radial inward surface pull
        const pull = -Math.sign(dx) * m.swirlStrength * Math.min(1, Math.abs(dx) / (m.radius * 0.35)) * env;
        vx += pull;
      }
    }

    return { height: h, slope, vx, vy };
  }

  public sampleSpringHeight(x: number): { h: number; v: number; slope: number; foam: number } {
    const fIdx = x / SPRING_DX - this.originIndex;
    if (fIdx <= 1 || fIdx >= SPRING_NODES - 2) {
      return { h: 0, v: 0, slope: 0, foam: 0 };
    }
    const i0 = Math.floor(fIdx);
    const frac = fIdx - i0;
    const h0 = this.springH[i0];
    const h1 = this.springH[i0 + 1];
    const v0 = this.springV[i0];
    const v1 = this.springV[i0 + 1];
    const f0 = this.springFoam[i0];
    const f1 = this.springFoam[i0 + 1];
    return {
      h: lerp(h0, h1, frac),
      v: lerp(v0, v1, frac),
      slope: (h1 - h0) / SPRING_DX,
      foam: lerp(f0, f1, frac),
    };
  }

  public getFireIntensityAt(x: number): number {
    let maxFire = 0;
    for (let i = 0; i < this.fireSlicks.length; i++) {
      const s = this.fireSlicks[i];
      const dist = Math.abs(x - s.x);
      if (dist < s.width * 0.55) {
        const edge = 1 - smoothstep(s.width * 0.3, s.width * 0.55, dist);
        maxFire = Math.max(maxFire, edge * s.intensity);
      }
    }
    return maxFire;
  }

  public getDensityAt(x: number, y: number): number {
    let density = 1.0;
    for (let i = 0; i < this.bubblePlumes.length; i++) {
      const p = this.bubblePlumes[i];
      const dist = Math.abs(x - p.x);
      if (dist < p.width * 0.65) {
        const env = 1 - smoothstep(p.width * 0.25, p.width * 0.65, dist);
        const fade = p.life < 1 ? p.life : p.life > p.maxLife - 2 ? Math.max(0, (p.maxLife - p.life) / 2) : 1;
        // Aerated water sits from seabed up to surface
        if (y > -90) {
          density -= p.strength * env * fade;
        }
      }
    }
    return clamp(density, 0.48, 1.0);
  }

  public getWaveHeight(x: number): number {
    return this.sampleBaseWave(x).height + this.sampleSpringHeight(x).h;
  }

  public sampleAt(x: number, yForDepth = 0): OceanSample {
    const base = this.sampleBaseWave(x);
    const sp = this.sampleSpringHeight(x);
    const height = base.height + sp.h;
    const slope = base.slope + sp.slope;

    // Orbital velocity decays smoothly with depth beneath the surface
    const depth = Math.max(0, yForDepth - height);
    const depthDecay = Math.exp(-depth / 180);

    // Subtle wind-driven surface drift
    const windDrift = this.windX * 0.14 * depthDecay;

    const vx = base.vx * depthDecay + windDrift;
    const vy = base.vy * depthDecay + sp.v * 0.45 * depthDecay;
    const density = this.getDensityAt(x, yForDepth);
    const fireIntensity = this.getFireIntensityAt(x);

    // Steep wave crests and spring splashes generate foam
    const crestFoam = clamp(Math.abs(slope) * 1.15 - 0.18, 0, 0.85);
    const foamIntensity = clamp(sp.foam + crestFoam, 0, 1);

    return {
      height,
      slope,
      vx,
      vy,
      density,
      fireIntensity,
      foamIntensity,
    };
  }

  /**
   * Aerodynamic force from Waterspouts & thermal updrafts on an above-water block.
   */
  public sampleAirForce(x: number, y: number): { fx: number; fy: number; swirl: number } {
    let fx = 0;
    let fy = 0;
    let swirl = 0;

    // Waterspout funnels: strong upward lift + lateral shear + swirl!
    for (let i = 0; i < this.waterspouts.length; i++) {
      const w = this.waterspouts[i];
      const dx = x - w.x;
      const dist = Math.abs(dx);
      if (dist < w.radius * 1.7 && y > -w.height && y < 120) {
        const t = 1 - clamp(dist / (w.radius * 1.7), 0, 1);
        const env = t * t;
        // Pull toward funnel core + lift upward (-Y)
        fx += -Math.sign(dx) * w.liftStrength * 0.42 * env + Math.sin(w.phase + y * 0.02) * 140 * env;
        fy -= w.liftStrength * env * 1.25;
        swirl += env;
      }
    }

    // Volcanic thermal updrafts over Ocean Fire slicks
    if (this.fireSlicks.length > 0 && y < 20 && y > -260) {
      const fire = this.getFireIntensityAt(x);
      if (fire > 0.1) {
        fy -= fire * 135;
      }
    }

    return { fx, fy, swirl };
  }

  /**
   * Additional vortex suction + swirl force on submerged bodies inside a Maelstrom.
   */
  public sampleVortexForce(x: number, y: number): { fx: number; fy: number } {
    let fx = 0;
    let fy = 0;
    for (let i = 0; i < this.maelstroms.length; i++) {
      const m = this.maelstroms[i];
      const dx = m.x - x;
      const dist = Math.abs(dx);
      if (dist < m.radius * 1.9) {
        const t = 1 - clamp(dist / (m.radius * 1.9), 0, 1);
        const env = t * t;
        fx += Math.sign(dx) * m.swirlStrength * 1.15 * env;
        // Downward pull strongest right in the vortex throat
        const core = Math.exp(-(dx * dx) / (m.radius * m.radius * 0.35));
        fy += m.swirlStrength * 0.55 * core;
      }
    }
    return { fx, fy };
  }
}
