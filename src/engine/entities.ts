import {
  BoatState,
  FloatingCrate,
  FloatingWreckChunk,
  Iceberg,
  LightningBolt,
  Meteor,
  Particle,
  PartMaterialKind,
} from '../types';
import { BLOCK_SIZE, PARTS, transformPartVector } from '../data/parts';
import { OceanEngine } from './ocean';
import { applyBlockDamage, BUOYANCY_SCALE, ParticleEmitter } from './boat';
import { clamp, randRange } from '../utils/math';

export interface WorldAudioCallbacks {
  onCrateCollected?: (rare: boolean) => void;
  onIceHit?: (intensity: number, shattered: boolean) => void;
  onMeteorSplash?: (intensity: number) => void;
  onLightning?: (captured: boolean) => void;
  onSplash?: (intensity: number) => void;
  onHullGroan?: (intensity: number) => void;
  onCameraJolt?: (intensity: number) => void;
}

export class WorldEntities implements ParticleEmitter {
  public crates: FloatingCrate[] = [];
  public icebergs: Iceberg[] = [];
  public meteors: Meteor[] = [];
  public lightningBolts: LightningBolt[] = [];
  public wreckChunks: FloatingWreckChunk[] = [];
  public particles: Particle[] = [];

  private nextId = 1;
  private crateTimer = 2.5;
  private icebergTimer = 3.0;
  private meteorTimer = 2.0;
  private lightningTimer = 5.0;

  public cratesCollectedCount = 0;
  public crateSalvageEarned = 0;
  public latestInterestPoint: { x: number; y: number; ttl: number } | null = null;

  public reset(): void {
    this.crates = [];
    this.icebergs = [];
    this.meteors = [];
    this.lightningBolts = [];
    this.wreckChunks = [];
    this.particles = [];
    this.crateTimer = 2.0;
    this.icebergTimer = 2.5;
    this.meteorTimer = 1.8;
    this.lightningTimer = 4.5;
    this.cratesCollectedCount = 0;
    this.crateSalvageEarned = 0;
    this.latestInterestPoint = null;
  }

  public spawnInitialEntities(ocean: OceanEngine, boatX: number): void {
    const d = ocean.disaster;
    if (!d) return;

    for (let i = 0; i < 3; i++) {
      this.spawnCrate(boatX + 320 + i * 380, ocean);
    }

    if (d.hasIcebergs) {
      for (let i = 0; i < 3; i++) {
        this.spawnIceberg(boatX + 420 + i * 440, ocean);
      }
    }
  }

  private spawnCrate(x: number, ocean: OceanEngine): void {
    const roll = Math.random();
    let kind: FloatingCrate['kind'] = 'standard';
    let value = 22;
    if (roll < 0.14) {
      kind = 'relic';
      value = 65;
    } else if (roll < 0.42) {
      kind = 'rare';
      value = 40;
    } else if (roll > 0.85) {
      kind = 'driftwood';
      value = 12;
    }
    const sample = ocean.sampleAt(x, 0);
    this.crates.push({
      id: this.nextId++,
      x,
      y: sample.height - 6,
      vx: sample.vx * 0.5,
      vy: 0,
      angle: randRange(-0.2, 0.2),
      omega: 0,
      kind,
      value,
      collected: false,
      beingReeled: false,
      reelProgress: 0,
      glowPhase: Math.random() * Math.PI * 2,
    });
  }

  private spawnIceberg(x: number, ocean: OceanEngine): void {
    const radius = randRange(34, 58);
    const verts: { x: number; y: number }[] = [];
    const count = 8;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const r = radius * randRange(0.75, 1.15) * (Math.sin(a) > 0 ? 1.15 : 0.88);
      verts.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
    }
    const sample = ocean.sampleAt(x, 0);
    this.icebergs.push({
      id: this.nextId++,
      x,
      y: sample.height + radius * 0.18,
      vx: randRange(-38, -12),
      vy: 0,
      angle: randRange(-0.2, 0.2),
      omega: 0,
      radius,
      hp: radius * 2.2,
      maxHp: radius * 2.2,
      vertices: verts,
      shattered: false,
    });
  }

  private spawnMeteor(boatX: number): void {
    const offset = (Math.random() < 0.5 ? -1 : 1) * randRange(120, 540);
    const targetX = boatX + offset;
    const startY = -560;
    const vx = randRange(-210, -85);
    const vy = randRange(410, 540);
    const startX = targetX - (vx / vy) * (0 - startY);
    const colors = ['#ffb35c', '#ff70c8', '#7ce8ff', '#ffe57a'];
    const m: Meteor = {
      id: this.nextId++,
      x: startX,
      y: startY,
      vx,
      vy,
      radius: randRange(11, 20),
      trail: [],
      impacted: false,
      color: colors[Math.floor(Math.random() * colors.length)],
    };
    this.meteors.push(m);
    this.latestInterestPoint = { x: targetX, y: -220, ttl: 2.2 };
  }

  private spawnLightning(boat: BoatState, ocean: OceanEngine, audio: WorldAudioCallbacks): void {
    const activeBlocks = boat.blocks.filter((b) => !b.detached);
    const rod = activeBlocks.find((b) => b.partId === 'lightning_rod');
    const captured = Boolean(rod && Math.random() < 0.78);
    // Occasional direct strike on an un-rodded exposed upper block during heavy storms!
    const directHitBlock =
      !captured && !rod && activeBlocks.length > 0 && Math.random() < 0.28
        ? activeBlocks[Math.floor(Math.random() * activeBlocks.length)]
        : null;

    const endX = captured && rod ? rod.wx : directHitBlock ? directHitBlock.wx : boat.x + randRange(-580, 580);
    const endY =
      captured && rod
        ? rod.wy - 14
        : directHitBlock
          ? directHitBlock.wy - 10
          : ocean.sampleAt(endX, 0).height;
    const startX = endX + randRange(-140, 140);
    const startY = -620;

    const pts: { x: number; y: number }[] = [];
    const steps = 11;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const jitter = i === 0 || i === steps ? 0 : randRange(-44, 44);
      pts.push({
        x: startX + (endX - startX) * t + jitter,
        y: startY + (endY - startY) * t,
      });
    }

    this.lightningBolts.push({
      points: pts,
      alpha: 1.0,
      capturedByRod: captured,
    });
    ocean.lightningAmbientFlash = captured ? 0.85 : 0.65;
    this.latestInterestPoint = { x: endX, y: endY - 120, ttl: 1.8 };

    if (captured && rod) {
      boat.capacitorCharge = 1.0;
      boat.capacitorSurgeTimer = 7.5;
      boat.lightningFlash = 1.0;
      this.spawnSpark(rod.wx, rod.wy - 12, 18);
    } else if (directHitBlock) {
      applyBlockDamage(boat, directHitBlock, 46, 'lightning', { onHullGroan: audio.onHullGroan }, this);
      directHitBlock.temperature = clamp(directHitBlock.temperature + 0.85, 0, 2);
      if (PARTS[directHitBlock.partId].flammable) directHitBlock.onFire = true;
      this.spawnSpark(directHitBlock.wx, directHitBlock.wy, 20);
      if (audio.onCameraJolt) audio.onCameraJolt(0.55);
    } else {
      ocean.injectSplash(endX, 110, 46, 0.9);
      this.spawnSplash(endX, endY, 0, -140, 10, false);
    }

    if (audio.onLightning) audio.onLightning(captured);
  }

  public step(
    dt: number,
    boat: BoatState,
    ocean: OceanEngine,
    isHarbor: boolean,
    audio: WorldAudioCallbacks
  ): void {
    if (this.latestInterestPoint) {
      this.latestInterestPoint.ttl -= dt;
      if (this.latestInterestPoint.ttl <= 0) this.latestInterestPoint = null;
    }

    const d = ocean.disaster;
    const stormAmp = isHarbor ? 0 : (1 - ocean.calmFactor) * (1 - ocean.eyeCalmness * 0.85);

    if (!isHarbor && d) {
      this.spawnWeatherParticles(dt, boat, ocean, stormAmp);

      this.crateTimer -= dt;
      if (this.crateTimer <= 0 && this.crates.length < 7) {
        this.crateTimer = randRange(3.6, 6.2);
        const side = boat.vx >= -20 ? 1 : -1;
        this.spawnCrate(boat.x + side * randRange(520, 920), ocean);
      }

      if (d.hasIcebergs && stormAmp > 0.2) {
        this.icebergTimer -= dt;
        if (this.icebergTimer <= 0 && this.icebergs.length < 5) {
          this.icebergTimer = randRange(5.2, 8.2);
          const side = boat.vx >= -15 ? 1 : -1;
          this.spawnIceberg(boat.x + side * randRange(660, 1080), ocean);
        }
      }

      if (d.hasMeteors && stormAmp > 0.2) {
        this.meteorTimer -= dt;
        if (this.meteorTimer <= 0) {
          this.meteorTimer = randRange(2.1, 4.2);
          this.spawnMeteor(boat.x);
        }
      }

      if (d.lightningRate > 0 && stormAmp > 0.2) {
        this.lightningTimer -= dt;
        if (this.lightningTimer <= 0) {
          const avgInterval = 60 / d.lightningRate;
          this.lightningTimer = randRange(avgInterval * 0.65, avgInterval * 1.45);
          this.spawnLightning(boat, ocean, audio);
        }
      }

      if (d.hasLeviathan && ocean.leviathan.active) {
        this.latestInterestPoint = { x: ocean.leviathan.x, y: ocean.leviathan.y, ttl: 0.5 };
      }
    }

    // 1. Floating Crates
    const activeBlocks = boat.blocks.filter((b) => !b.detached);
    const salvageCranes = activeBlocks.filter((b) => b.partId === 'salvage_net');
    const netRange = salvageCranes.length > 0 ? 225 + (salvageCranes.length - 1) * 55 : 0;

    for (const c of this.crates) {
      if (c.collected) continue;
      c.glowPhase += dt * 3.2;

      const sample = ocean.sampleAt(c.x, c.y);
      const sub = clamp((c.y + 13 - sample.height) / 26, 0, 1);

      const gravity = ocean.currentGravity;
      let fy = gravity;
      let fx = 0;
      if (sub > 0) {
        fy -= 2.35 * sub * gravity * sample.density;
        fx += (sample.vx - c.vx) * 2.8 * sub;
        fy += (sample.vy - c.vy) * 3.8 * sub;
        const targetAngle = Math.atan(sample.slope);
        c.omega += ((targetAngle - c.angle) * 14 - c.omega * 3.5) * dt;
        const vortex = ocean.sampleVortexForce(c.x, c.y);
        fx += vortex.fx * 0.65;
      }

      const distToBoat = Math.hypot(c.x - boat.x, c.y - boat.y);
      if (netRange > 0 && distToBoat < netRange) {
        c.beingReeled = true;
        c.reelProgress = clamp(c.reelProgress + dt * 1.4, 0, 1);
        const crane = salvageCranes[0];
        const rx = crane.wx - c.x;
        const ry = crane.wy - c.y;
        const rd = Math.hypot(rx, ry) || 1;
        fx += (rx / rd) * 620;
        fy += (ry / rd) * 620 - gravity * 0.6;
        if (rd < 42) {
          c.collected = true;
          this.cratesCollectedCount++;
          this.crateSalvageEarned += c.value;
          this.spawnSpark(c.x, c.y, 12);
          if (audio.onCrateCollected) audio.onCrateCollected(c.kind !== 'standard' && c.kind !== 'driftwood');
          continue;
        }
      } else {
        c.beingReeled = false;
        for (const b of activeBlocks) {
          if (Math.hypot(b.wx - c.x, b.wy - c.y) < 36) {
            c.collected = true;
            this.cratesCollectedCount++;
            this.crateSalvageEarned += c.value;
            this.spawnSpark(c.x, c.y, 10);
            if (audio.onCrateCollected) audio.onCrateCollected(c.kind !== 'standard' && c.kind !== 'driftwood');
            break;
          }
        }
      }

      c.vx = clamp(c.vx + fx * dt, -340, 340);
      c.vy = clamp(c.vy + fy * dt, -340, 340);
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.angle += c.omega * dt;
    }
    this.crates = this.crates.filter((c) => !c.collected && Math.abs(c.x - boat.x) < 1650);

    // 2. Physical Rigid-Body Icebergs + Directional Collision with Transformed Icebreaker Ram!
    const boatCos = Math.cos(boat.angle);
    const boatSin = Math.sin(boat.angle);

    for (const ice of this.icebergs) {
      if (ice.shattered) continue;
      const sample = ocean.sampleAt(ice.x, ice.y);
      const sub = clamp((ice.y + ice.radius * 0.85 - sample.height) / (ice.radius * 1.7), 0, 1);
      const gravity = ocean.currentGravity;
      let fx = 0;
      let fy = gravity;
      if (sub > 0) {
        fy -= 1.55 * sub * gravity * sample.density;
        fx += (sample.vx - ice.vx) * 1.15 * sub;
        fy += (sample.vy - ice.vy) * 2.4 * sub;
        const slopeAng = Math.atan(sample.slope) * 0.65;
        ice.omega += ((slopeAng - ice.angle) * 6 - ice.omega * 2.4) * dt;
      }
      ice.vx = clamp(ice.vx + fx * dt, -220, 220);
      ice.vy = clamp(ice.vy + fy * dt, -240, 240);
      ice.x += ice.vx * dt;
      ice.y += ice.vy * dt;
      ice.angle += ice.omega * dt;

      if (Math.abs(ice.vy) > 45 && Math.random() < 12 * dt) {
        ocean.injectSplash(ice.x, clamp(ice.vy * 0.25, -45, 45), ice.radius * 0.85, 0.22);
      }

      for (const b of activeBlocks) {
        const dx = b.wx - ice.x;
        const dy = b.wy - ice.y;
        const dist = Math.hypot(dx, dy);
        const minDist = ice.radius + BLOCK_SIZE * 0.45;
        if (dist < minDist && dist > 0.001) {
          const nx = dx / dist;
          const ny = dy / dist;
          const overlap = minDist - dist;

          const relVx = boat.vx - ice.vx;
          const relVy = boat.vy - ice.vy;
          const relNormal = relVx * nx + relVy * ny;

          // Check whether Icebreaker Ram's actual oriented armored wedge faces the iceberg!
          let isRamHit = false;
          if (b.partId === 'icebreaker_bow') {
            const ramLocal = transformPartVector(1, 0, b.rotation, b.flipX, b.flipY);
            const ramWx = ramLocal.x * boatCos - ramLocal.y * boatSin;
            const ramWy = ramLocal.x * boatSin + ramLocal.y * boatCos;
            // Vector from block to iceberg is (-nx, -ny)
            const alignment = ramWx * -nx + ramWy * -ny;
            isRamHit = alignment > 0.2;
          }

          const isBumper = b.partId === 'air_bumper';
          const restitution = isBumper ? 0.92 : 0.28;

          if (relNormal < 0) {
            const impactSpeed = -relNormal;
            const iceMass = ice.radius * 0.48;
            const invBoat = 1 / Math.max(boat.totalMass, 1);
            const invIce = 1 / iceMass;
            const j = (-(1 + restitution) * relNormal) / (invBoat + invIce);

            boat.vx += nx * j * invBoat;
            boat.vy += ny * j * invBoat;
            ice.vx -= nx * j * invIce * (isRamHit ? 1.85 : 1.0);
            ice.vy -= ny * j * invIce;

            const rwx = b.rx * boatCos - b.ry * boatSin;
            const rwy = b.rx * boatSin + b.ry * boatCos;
            boat.omega += ((rwx * (ny * j) - rwy * (nx * j)) / boat.inertia) * 0.7;

            boat.x += nx * overlap * 0.45;
            boat.y += ny * overlap * 0.45;
            ice.x -= nx * overlap * 0.55;

            if (isRamHit) {
              ice.hp -= 58 + impactSpeed * 0.95;
              this.spawnIceShards(ice.x + nx * ice.radius * 0.7, ice.y + ny * ice.radius * 0.7, 10);
              if (ice.hp <= 0) {
                ice.shattered = true;
                ocean.injectSplash(ice.x, 120, ice.radius * 1.1, 0.95);
                this.spawnIceShards(ice.x, ice.y, 24);
                if (audio.onIceHit) audio.onIceHit(1.0, true);
                if (audio.onCameraJolt) audio.onCameraJolt(0.35);
                break;
              } else if (audio.onIceHit) {
                audio.onIceHit(clamp(impactSpeed / 180, 0.25, 0.9), false);
              }
            } else if (impactSpeed > 38) {
              const rawDmg = (impactSpeed - 38) * 0.42;
              applyBlockDamage(boat, b, rawDmg, 'impact', { onHullGroan: audio.onHullGroan }, this);
              ice.hp -= impactSpeed * 0.15;
              this.spawnIceShards(b.wx - nx * 14, b.wy - ny * 14, 5);
              if (audio.onIceHit) audio.onIceHit(clamp(impactSpeed / 180, 0.2, 0.85), false);
              if (rawDmg > 20 && audio.onCameraJolt) audio.onCameraJolt(0.35);
            }
          }
        }
      }
    }
    this.icebergs = this.icebergs.filter((i) => !i.shattered && Math.abs(i.x - boat.x) < 1750);

    // 3. Falling Meteors -> Radial Shockwave Splashes & Structural Stress!
    for (const m of this.meteors) {
      if (m.impacted) continue;
      m.trail.push({ x: m.x, y: m.y });
      if (m.trail.length > 16) m.trail.shift();

      m.x += m.vx * dt;
      m.y += m.vy * dt;

      if (Math.random() < 0.75) {
        this.particles.push({
          x: m.x,
          y: m.y,
          vx: -m.vx * 0.15 + randRange(-30, 30),
          vy: -m.vy * 0.15 + randRange(-30, 30),
          size: randRange(2.5, 6),
          alpha: 0.9,
          life: 0,
          maxLife: randRange(0.25, 0.55),
          color: m.color,
          kind: 'ember',
          gravity: 30,
        });
      }

      const sample = ocean.sampleAt(m.x, m.y);
      if (m.y >= sample.height) {
        m.impacted = true;
        ocean.injectSplash(m.x, 360 + m.radius * 7, 72 + m.radius * 2, 1.4);
        this.spawnSplash(m.x, sample.height, 0, -320, 22, false);
        for (let i = 0; i < 10; i++) {
          this.spawnSteam(m.x + randRange(-32, 32), sample.height - 10, randRange(-55, 55), randRange(-140, -60));
        }

        const dist = Math.hypot(boat.x - m.x, boat.y - sample.height);
        if (dist < 280) {
          const factor = 1 - dist / 280;
          const dir = Math.sign(boat.x - m.x) || 1;
          boat.vx += dir * factor * 145;
          boat.vy -= factor * 160;
          if (audio.onCameraJolt) audio.onCameraJolt(clamp(factor * 0.7, 0.15, 0.7));
          // Closest exposed block feels shockwave impact!
          if (factor > 0.35 && activeBlocks.length > 0) {
            let closest = activeBlocks[0];
            let bestD = Infinity;
            for (const b of activeBlocks) {
              const bd = Math.hypot(b.wx - m.x, b.wy - sample.height);
              if (bd < bestD) {
                bestD = bd;
                closest = b;
              }
            }
            applyBlockDamage(boat, closest, factor * 52, 'impact', { onHullGroan: audio.onHullGroan }, this);
          }
        }
        if (audio.onMeteorSplash) audio.onMeteorSplash(clamp(m.radius / 18, 0.5, 1.0));
      }
    }
    this.meteors = this.meteors.filter((m) => !m.impacted);

    // 4. Lightning Fade
    for (const lb of this.lightningBolts) {
      lb.alpha -= dt * 3.2;
    }
    this.lightningBolts = this.lightningBolts.filter((lb) => lb.alpha > 0);

    // 5. Multi-Block Floating Wreck Chunks (full rigid-body wave physics!)
    this.stepWreckChunks(dt, ocean, audio);

    // 6. Particles
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      p.life += dt;
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.angle !== undefined && p.omega !== undefined) {
        p.angle += p.omega * dt;
      }
      if (p.kind === 'ring') p.size += dt * 16;
      else if (p.kind === 'steam' || p.kind === 'smoke') p.size += dt * 11;
    }
    let writeIdx = 0;
    for (let i = 0; i < this.particles.length; i++) {
      if (this.particles[i].life < this.particles[i].maxLife) {
        this.particles[writeIdx++] = this.particles[i];
      }
    }
    this.particles.length = writeIdx;
    if (this.particles.length > 560) {
      this.particles.splice(0, this.particles.length - 560);
    }
  }

  private stepWreckChunks(dt: number, ocean: OceanEngine, audio: WorldAudioCallbacks): void {
    const gravity = ocean.currentGravity;
    for (const chunk of this.wreckChunks) {
      chunk.life += dt;
      const cos = Math.cos(chunk.angle);
      const sin = Math.sin(chunk.angle);

      let fx = 0;
      let fy = 0;
      let tau = 0;
      let anySub = false;

      for (const b of chunk.blocks) {
        const rwx = b.rx * cos - b.ry * sin;
        const rwy = b.rx * sin + b.ry * cos;
        b.wx = chunk.x + rwx;
        b.wy = chunk.y + rwy;

        const bvx = chunk.vx - chunk.omega * rwy;
        const bvy = chunk.vy + chunk.omega * rwx;

        const sample = ocean.sampleAt(b.wx, b.wy);
        const prevSub = b.submerged;
        const sub = clamp((b.wy + BLOCK_SIZE * 0.5 - sample.height) / BLOCK_SIZE, 0, 1);
        b.submerged = sub;

        // Wreck blocks gradually take on water so breached chunks slowly sink dramatically
        if (sub > 0.2) {
          anySub = true;
          b.floodWater = clamp(b.floodWater + 0.045 * dt, 0, 1);
        }

        const m = b.mass + b.floodWater * 1.15;
        fy += m * gravity;

        if (sub > 0) {
          const buoy = b.buoyancy * BUOYANCY_SCALE * 0.72 * (1 - b.floodWater * 0.55) * sub * gravity * sample.density;
          fy -= buoy;
          tau += rwx * -buoy;

          const rvx = bvx - sample.vx;
          const rvy = bvy - sample.vy;
          const dfx = -rvx * 1.45 * sub * sample.density;
          const dfy = -rvy * 2.2 * sub * sample.density;
          fx += dfx;
          fy += dfy;
          tau += (rwx * dfy - rwy * dfx) * 0.75;

          const vortex = ocean.sampleVortexForce(b.wx, b.wy);
          fx += vortex.fx * 0.55 * sub;
          fy += vortex.fy * 0.45 * sub;

          // Foaming splash ring when newly snapped airborne chunk hits the sea!
          if (prevSub < 0.15 && sub >= 0.15 && rvy > 75) {
            ocean.injectSplash(b.wx, clamp(rvy * 0.55, 35, 160), 32, 0.75);
            this.spawnSplash(b.wx, sample.height, bvx * 0.25, -clamp(rvy * 0.45, 55, 165), 6, ocean.disaster?.hasLeviathan);
            if (audio.onSplash && chunk.wasAirborne) {
              audio.onSplash(clamp(rvy / 220, 0.2, 0.85));
              chunk.wasAirborne = false;
            }
          }
        }

        // Trailing fire & smoke wisps on drifting wreck chunks
        if (b.onFire && sub < 0.65 && Math.random() < dt * 9) {
          this.spawnFire(b.wx + randRange(-8, 8), b.wy - 6, ocean.windX * 0.2, -50);
        } else if (Math.random() < dt * 1.8 && sub < 0.5) {
          this.spawnSmoke(b.wx, b.wy - 6, ocean.windX * 0.2, -25);
        }
      }

      if (!anySub) chunk.wasAirborne = true;

      chunk.vx = clamp(chunk.vx + (fx / chunk.totalMass) * dt, -420, 420);
      chunk.vy = clamp(chunk.vy + (fy / chunk.totalMass) * dt, -460, 460);
      chunk.omega = clamp(chunk.omega + (tau / chunk.inertia) * dt, -4.5, 4.5);
      chunk.omega *= Math.pow(0.84, dt);

      chunk.x += chunk.vx * dt;
      chunk.y += chunk.vy * dt;
      chunk.angle += chunk.omega * dt;
    }

    this.wreckChunks = this.wreckChunks.filter((c) => c.life < c.maxLife && c.y < 680);
  }

  private spawnWeatherParticles(dt: number, boat: BoatState, ocean: OceanEngine, stormAmp: number): void {
    const d = ocean.disaster;
    if (!d) return;

    // Substep-rate-independent weather spawning (scales smoothly by dt!)
    if (d.rainIntensity * stormAmp > 0.05) {
      const expected = d.rainIntensity * stormAmp * 260 * dt;
      const count = Math.floor(expected) + (Math.random() < expected % 1 ? 1 : 0);
      for (let i = 0; i < count; i++) {
        this.particles.push({
          x: boat.x + randRange(-1350, 1350) - ocean.windX * 0.6,
          y: boat.y - 760 + randRange(-140, 260),
          vx: ocean.windX * 2.1,
          vy: randRange(660, 860),
          size: randRange(12, 22),
          alpha: 0.34,
          life: 0,
          maxLife: 1.45,
          color: '#cce8f4',
          kind: 'rain',
          gravity: 0,
        });
      }
    }

    if (d.snowIntensity * stormAmp > 0.05) {
      const expected = d.snowIntensity * stormAmp * 95 * dt;
      const count = Math.floor(expected) + (Math.random() < expected % 1 ? 1 : 0);
      for (let i = 0; i < count; i++) {
        this.particles.push({
          x: boat.x + randRange(-1350, 1350) - ocean.windX * 0.6,
          y: boat.y - 740 + randRange(-120, 480),
          vx: ocean.windX * 0.85 + randRange(-25, 25),
          vy: randRange(75, 145),
          size: randRange(2, 4.5),
          alpha: 0.78,
          life: 0,
          maxLife: 5.5,
          color: '#e8f7ff',
          kind: 'snow',
          gravity: 0,
        });
      }
    }

    if (d.hasOceanFire && stormAmp > 0.15 && Math.random() < 32 * dt) {
      const slick = ocean.fireSlicks[Math.floor(Math.random() * ocean.fireSlicks.length)];
      const ex = slick ? slick.x + randRange(-slick.width * 0.45, slick.width * 0.45) : boat.x + randRange(-550, 550);
      const ey = ocean.sampleAt(ex, 0).height;
      this.particles.push({
        x: ex,
        y: ey - 4,
        vx: ocean.windX * 0.65 + randRange(-35, 35),
        vy: randRange(-145, -55),
        size: randRange(2.5, 5.5),
        alpha: 0.95,
        life: 0,
        maxLife: randRange(1.2, 2.6),
        color: Math.random() < 0.5 ? '#ff9d3b' : '#ff4c1f',
        kind: 'ember',
        gravity: -12,
      });
    }

    if (d.hasLeviathan && ocean.leviathan.active && Math.random() < 18 * dt) {
      const seg = ocean.leviathan.segments[Math.floor(Math.random() * ocean.leviathan.segments.length)];
      if (seg) {
        this.particles.push({
          x: seg.x + randRange(-35, 35),
          y: seg.y + randRange(-20, 20),
          vx: randRange(-20, 20),
          vy: randRange(-38, -8),
          size: randRange(2, 4.5),
          alpha: 0.85,
          life: 0,
          maxLife: randRange(1.1, 2.2),
          color: '#4dfff0',
          kind: 'bio',
          gravity: -6,
        });
      }
    }
  }

  // === ParticleEmitter ===
  public spawnSplash(x: number, y: number, vx: number, vy: number, count: number, bio = false): void {
    for (let i = 0; i < count; i++) {
      this.particles.push({
        x: x + randRange(-14, 14),
        y: y + randRange(-4, 4),
        vx: vx + randRange(-85, 85),
        vy: vy * randRange(0.55, 1.25) - randRange(20, 65),
        size: randRange(2.5, 6.2),
        alpha: 0.85,
        life: 0,
        maxLife: randRange(0.45, 0.95),
        color: bio ? '#7afff4' : '#e4f7ff',
        kind: bio ? 'bio' : 'splash',
        gravity: 480,
      });
    }
  }

  public spawnFire(x: number, y: number, vx: number, vy: number): void {
    this.particles.push({
      x,
      y,
      vx: vx + randRange(-24, 24),
      vy: vy + randRange(-25, 10),
      size: randRange(5, 11),
      alpha: 0.9,
      life: 0,
      maxLife: randRange(0.32, 0.65),
      color: Math.random() < 0.45 ? '#ffd452' : '#ff5e1f',
      kind: 'fire',
      gravity: -85,
    });
  }

  public spawnSteam(x: number, y: number, vx: number, vy: number, isRing = false): void {
    this.particles.push({
      x,
      y,
      vx: vx + randRange(-12, 12),
      vy: vy + randRange(-10, 8),
      size: isRing ? 5.5 : randRange(7, 13),
      alpha: isRing ? 0.55 : 0.45,
      life: 0,
      maxLife: isRing ? randRange(1.5, 2.3) : randRange(0.7, 1.3),
      color: '#edf6fa',
      kind: isRing ? 'ring' : 'steam',
      gravity: -16,
    });
  }

  public spawnSmoke(x: number, y: number, vx: number, vy: number): void {
    this.particles.push({
      x,
      y,
      vx: vx + randRange(-14, 14),
      vy: vy + randRange(-12, 5),
      size: randRange(5, 10),
      alpha: 0.42,
      life: 0,
      maxLife: randRange(0.85, 1.5),
      color: '#4f5a66',
      kind: 'smoke',
      gravity: -20,
    });
  }

  public spawnWaterJet(x: number, y: number, vx: number, vy: number, count: number): void {
    for (let i = 0; i < count; i++) {
      this.particles.push({
        x: x + randRange(-4, 4),
        y: y + randRange(-4, 4),
        vx: vx + randRange(-28, 28),
        vy: vy + randRange(-28, 28),
        size: randRange(2.2, 4.8),
        alpha: 0.82,
        life: 0,
        maxLife: randRange(0.3, 0.62),
        color: '#b8f0ff',
        kind: 'splash',
        gravity: 420,
      });
    }
  }

  public spawnSpark(x: number, y: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = randRange(55, 195);
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 45,
        size: randRange(2, 4.2),
        alpha: 1,
        life: 0,
        maxLife: randRange(0.35, 0.75),
        color: '#ffe17a',
        kind: 'spark',
        gravity: 280,
      });
    }
  }

  public spawnMaterialBurst(x: number, y: number, material: PartMaterialKind, count = 12): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = randRange(65, 225);
      if (material === 'wood') {
        this.particles.push({
          x: x + randRange(-10, 10),
          y: y + randRange(-10, 10),
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd - 70,
          size: randRange(6, 13),
          alpha: 0.95,
          life: 0,
          maxLife: randRange(0.65, 1.35),
          color: Math.random() < 0.5 ? '#c4814d' : '#7d4623',
          kind: 'splinter',
          gravity: 450,
          angle: Math.random() * Math.PI * 2,
          omega: randRange(-9, 9),
        });
      } else if (material === 'steel' || material === 'obsidian') {
        const isSpark = i % 2 === 0;
        this.particles.push({
          x: x + randRange(-8, 8),
          y: y + randRange(-8, 8),
          vx: Math.cos(a) * spd * (isSpark ? 1.25 : 0.85),
          vy: Math.sin(a) * spd - 65,
          size: isSpark ? randRange(2, 4.2) : randRange(3, 5.5),
          alpha: 0.96,
          life: 0,
          maxLife: randRange(0.45, 0.95),
          color: isSpark ? '#ffb84d' : material === 'obsidian' ? '#523b69' : '#9eb4c7',
          kind: isSpark ? 'spark' : 'rivet',
          gravity: isSpark ? 310 : 520,
          angle: Math.random() * Math.PI * 2,
          omega: randRange(-12, 12),
        });
      } else if (material === 'cork' || material === 'rubber') {
        this.particles.push({
          x: x + randRange(-10, 10),
          y: y + randRange(-10, 10),
          vx: Math.cos(a) * spd * 0.9,
          vy: Math.sin(a) * spd - 80,
          size: randRange(4.5, 8.5),
          alpha: 0.92,
          life: 0,
          maxLife: randRange(0.6, 1.25),
          color: material === 'cork' ? '#d4a66a' : '#e86850',
          kind: 'cork',
          gravity: 390,
          angle: Math.random() * Math.PI * 2,
          omega: randRange(-7, 7),
        });
      } else {
        // Glass (brass/paper lanterns)
        this.particles.push({
          x: x + randRange(-8, 8),
          y: y + randRange(-8, 8),
          vx: Math.cos(a) * spd * 1.1,
          vy: Math.sin(a) * spd - 65,
          size: randRange(3, 6.5),
          alpha: 0.92,
          life: 0,
          maxLife: randRange(0.45, 0.95),
          color: Math.random() < 0.5 ? '#ffe79e' : '#e8faff',
          kind: 'glass',
          gravity: 440,
          angle: Math.random() * Math.PI * 2,
          omega: randRange(-14, 14),
        });
      }
    }
  }

  public spawnIceShards(x: number, y: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = randRange(60, 220);
      this.particles.push({
        x: x + randRange(-10, 10),
        y: y + randRange(-10, 10),
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 65,
        size: randRange(3.5, 8.5),
        alpha: 0.92,
        life: 0,
        maxLife: randRange(0.55, 1.15),
        color: Math.random() < 0.5 ? '#c7f1ff' : '#ffffff',
        kind: 'iceShard',
        gravity: 460,
      });
    }
  }
}
