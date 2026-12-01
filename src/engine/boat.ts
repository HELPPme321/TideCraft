import {
  BlockRuntimeState,
  BoatState,
  EngineeringMetrics,
  FloatingWreckChunk,
  GridBlock,
  PartMaterialKind,
  VerletNode,
  WreckChunkBlock,
} from '../types';
import { BLOCK_SIZE, PARTS, transformPartVector } from '../data/parts';
import { OceanEngine } from './ocean';
import { clamp, lerp } from '../utils/math';

export interface BoatAudioEvents {
  onSplash?: (intensity: number, worldX: number, worldY: number) => void;
  onCreak?: (stress: number) => void;
  onHullGroan?: (intensity: number) => void;
  onSizzle?: (intensity: number) => void;
  onChime?: (intensity: number, pitchScale: number) => void;
  onBreak?: (material: PartMaterialKind, chunkBlocks: number) => void;
  onCameraJolt?: (intensity: number) => void;
}

export interface ParticleEmitter {
  spawnSplash: (x: number, y: number, vx: number, vy: number, count: number, bio?: boolean) => void;
  spawnFire: (x: number, y: number, vx: number, vy: number) => void;
  spawnSteam: (x: number, y: number, vx: number, vy: number, isRing?: boolean) => void;
  spawnSmoke: (x: number, y: number, vx: number, vy: number) => void;
  spawnWaterJet: (x: number, y: number, vx: number, vy: number, count: number) => void;
  spawnSpark: (x: number, y: number, count: number) => void;
  spawnMaterialBurst: (x: number, y: number, material: PartMaterialKind, count?: number) => void;
}

// 1.0 => part.buoyancy directly equals the mass-equivalents supported when 100% submerged!
export const BUOYANCY_SCALE = 1.0;
const CAPSIZE_ANGLE_RAD = (115 * Math.PI) / 180; // ~2.007 rad
let nextWreckId = 1;

/**
 * Computes capped floodwater mass on a block (never exceeds 45% of its own buoyancy capacity).
 */
function getBlockFloodMass(b: BlockRuntimeState): number {
  const def = PARTS[b.partId];
  if (def.waterCapacity <= 0 || b.floodWater <= 0) return 0;
  const maxFloodMass = Math.min(def.waterCapacity * 1.05, def.buoyancy * 0.45);
  return b.floodWater * maxFloodMass;
}

export function computeEngineeringMetrics(blocks: GridBlock[]): EngineeringMetrics {
  if (blocks.length === 0) {
    return {
      totalMass: 0,
      totalBuoyancy: 0,
      buoyancyRatio: 0,
      comX: 0,
      comY: 0,
      cobX: 0,
      cobY: 0,
      stabilityScore: 0,
      stabilityLabel: 'Empty',
      readinessStatus: 'danger',
      readinessText: 'Empty Grid — Click below to place your first Hull block',
      isConnected: true,
      hasPropulsion: false,
      fireReadiness: 0,
      iceReadiness: 0,
      windReadiness: 0,
      salvageBonus: 0,
      partCount: 0,
      totalCost: 0,
    };
  }

  // 4-neighbor BFS connectivity check so disconnected blocks warn the player clearly
  const coordMap = new Map<string, GridBlock>();
  for (const b of blocks) coordMap.set(`${b.gx},${b.gy}`, b);
  const visited = new Set<GridBlock>();
  const queue: GridBlock[] = [blocks[0]];
  visited.add(blocks[0]);
  while (queue.length > 0) {
    const curr = queue.shift()!;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nb = coordMap.get(`${curr.gx + dx},${curr.gy + dy}`);
      if (nb && !visited.has(nb)) {
        visited.add(nb);
        queue.push(nb);
      }
    }
  }
  const isConnected = visited.size === blocks.length;

  let totalMass = 0;
  let totalBuoyancy = 0;
  let sumMX = 0;
  let sumMY = 0;
  let sumBX = 0;
  let sumBY = 0;
  let totalCost = 0;
  let salvageBonus = 0;
  let fireproofWeight = 0;
  let sprinklers = 0;
  let heaters = 0;
  let iceRams = 0;
  let gyros = 0;
  let keels = 0;
  let cabins = 0;
  let pumps = 0;
  let engines = 0;
  let sails = 0;
  let minGx = Infinity;
  let maxGx = -Infinity;

  for (const b of blocks) {
    const def = PARTS[b.partId];
    const lx = (b.gx + 0.5) * BLOCK_SIZE;
    const ly = (b.gy + 0.5) * BLOCK_SIZE;
    totalMass += def.mass;
    totalBuoyancy += def.buoyancy * BUOYANCY_SCALE;
    sumMX += lx * def.mass;
    sumMY += ly * def.mass;
    sumBX += lx * def.buoyancy;
    sumBY += ly * def.buoyancy;
    totalCost += def.cost;
    salvageBonus += def.salvageBonus;
    if (def.fireproof) fireproofWeight += 1;
    if (b.partId === 'deck_sprinkler') sprinklers++;
    if (b.partId === 'steam_heater') heaters++;
    if (b.partId === 'icebreaker_bow') iceRams++;
    if (b.partId === 'gyro_stabilizer') gyros++;
    if (b.partId === 'iron_keel') keels++;
    if (b.partId === 'sealed_cabin') cabins++;
    if (b.partId === 'bilge_pump') pumps++;
    if (def.thrust > 0) engines++;
    if (b.partId === 'canvas_sail' || b.partId === 'flettner_rotor') sails++;
    if (b.gx < minGx) minGx = b.gx;
    if (b.gx > maxGx) maxGx = b.gx;
  }

  const hasPropulsion = engines > 0 || sails > 0;
  const comX = totalMass > 0 ? sumMX / totalMass : 0;
  const comY = totalMass > 0 ? sumMY / totalMass : 0;
  const cobX = totalBuoyancy > 0 ? sumBX / (totalBuoyancy / BUOYANCY_SCALE) : comX;
  const cobY = totalBuoyancy > 0 ? sumBY / (totalBuoyancy / BUOYANCY_SCALE) : comY;
  const buoyancyRatio = totalMass > 0 ? totalBuoyancy / totalMass : 0;

  // Note: +Y is down! So (comY - cobY) > 0 means Weight Center is BELOW Float Center (stable!)
  const metacentricHeight = (comY - cobY) / BLOCK_SIZE;
  const beamWidth = maxGx - minGx + 1;
  const rawStability =
    50 +
    metacentricHeight * 36 +
    Math.min(26, beamWidth * 4.5) +
    keels * 10 +
    gyros * 18 -
    (buoyancyRatio < 1.2 ? (1.2 - buoyancyRatio) * 65 : 0);

  const stabilityScore = clamp(Math.round(rawStability), 0, 100);

  let stabilityLabel = 'Balanced';
  if (buoyancyRatio < 1.1) stabilityLabel = 'Heavy Draft';
  else if (metacentricHeight < -0.35 && gyros === 0) stabilityLabel = 'Top-Heavy';
  else if (stabilityScore >= 80) stabilityLabel = 'Rock-Steady';
  else if (stabilityScore >= 60) stabilityLabel = 'Balanced';
  else stabilityLabel = 'Tippy';

  // Live plain-English Boat Readiness diagnosis
  let readinessStatus: 'ready' | 'warn' | 'danger' = 'ready';
  let readinessText = 'Ready to Sail — Floats High & Balanced';

  if (!isConnected) {
    readinessStatus = 'danger';
    readinessText = 'Disconnected Parts — Connect all blocks together';
  } else if (buoyancyRatio < 1.15) {
    readinessStatus = 'danger';
    readinessText = 'Too Heavy to Float — Add more Hulls or remove heavy parts';
  } else if (metacentricHeight < -0.35 && gyros === 0) {
    readinessStatus = 'warn';
    readinessText = 'Top-Heavy — Add a Keel below or Pontoons on the sides';
  } else if (!hasPropulsion) {
    readinessStatus = 'warn';
    readinessText = 'No Engine/Sail — Will drift with waves';
  } else if (buoyancyRatio < 1.45) {
    readinessStatus = 'ready';
    readinessText = 'Ready to Sail — Balanced Draft';
  }

  const fireRatio = fireproofWeight / blocks.length;
  const fireReadiness = clamp(fireRatio * 68 + sprinklers * 34, 0, 100);
  const iceReadiness = clamp(heaters * 42 + iceRams * 32 + fireRatio * 18, 0, 100);
  const windReadiness = clamp(
    22 + cabins * 18 + pumps * 24 + engines * 16 + gyros * 20 + keels * 10,
    0,
    100
  );

  return {
    totalMass,
    totalBuoyancy,
    buoyancyRatio,
    comX,
    comY,
    cobX,
    cobY,
    stabilityScore,
    stabilityLabel,
    readinessStatus,
    readinessText,
    isConnected,
    hasPropulsion,
    fireReadiness: Math.round(fireReadiness),
    iceReadiness: Math.round(iceReadiness),
    windReadiness: Math.round(windReadiness),
    salvageBonus,
    partCount: blocks.length,
    totalCost,
  };
}

export function createBoatFromBlocks(
  gridBlocks: GridBlock[],
  startX = 0,
  startY = -12
): BoatState {
  const blocks: BlockRuntimeState[] = gridBlocks.map((gb) => {
    const def = PARTS[gb.partId];
    const verlet: VerletNode[] = [];
    if (gb.partId === 'windsock') {
      for (let i = 0; i < 6; i++) {
        verlet.push({ x: startX - i * 8, y: startY, ox: startX - i * 8, oy: startY, pinned: i === 0 });
      }
    } else if (gb.partId === 'canvas_sail') {
      for (let i = 0; i < 5; i++) {
        verlet.push({ x: startX, y: startY + i * 7, ox: startX, oy: startY + i * 7, pinned: i === 0 });
      }
    } else if (gb.partId === 'brass_lantern') {
      for (let i = 0; i < 4; i++) {
        verlet.push({ x: startX + i * 6, y: startY, ox: startX + i * 6, oy: startY, pinned: i === 0 });
      }
    }

    return {
      gx: gb.gx,
      gy: gb.gy,
      partId: gb.partId,
      rotation: gb.rotation ?? 0,
      flipX: Boolean(gb.flipX),
      flipY: Boolean(gb.flipY),
      variant: gb.variant ?? 0,
      hp: def.maxHp,
      maxHp: def.maxHp,
      stress: 0,
      scorch: 0,
      dent: 0,
      breached: false,
      temperature: 0,
      onFire: false,
      fireIntensity: 0,
      iceMass: 0,
      floodWater: 0,
      submerged: 0,
      impactCooldown: 0,
      detached: false,
      rotorAngle: Math.random() * Math.PI * 2,
      pendulumAngle: 0,
      pendulumVel: 0,
      chimeCooldown: 0,
      sprinklerActive: false,
      mascotDuck: 0,
      mascotLookAngle: 0,
      verlet,
      wx: startX,
      wy: startY,
      rx: 0,
      ry: 0,
    };
  });

  const anchorRope: VerletNode[] = Array.from({ length: 8 }, (_, i) => ({
    x: startX - i * 16,
    y: startY + i * 10,
    ox: startX - i * 16,
    oy: startY + i * 10,
    pinned: i === 0,
  }));

  const boat: BoatState = {
    x: startX,
    y: startY,
    vx: 0,
    vy: 0,
    angle: 0,
    omega: 0,
    totalMass: 1,
    inertia: 1000,
    comLocalX: 0,
    comLocalY: 0,
    cobWorldX: startX,
    cobWorldY: startY,
    totalBuoyancyForce: 0,
    blocks,
    throttle: 0.25,
    boosterCharge: 1.0,
    boosterActiveTimer: 0,
    sprinklerEnabled: false,
    seaAnchorDeployed: false,
    capacitorCharge: 0,
    capacitorSurgeTimer: 0,
    anchorRope,
    avgFlood: 0,
    avgHeat: 0,
    totalIceMass: 0,
    intactRatio: 1,
    hullHpRatio: 1,
    burningCount: 0,
    breachedCount: 0,
    capsizeTimer: 0,
    sunkTimer: 0,
    noBuoyancyTimer: 0,
    launchGraceTimer: 0,
    buoyancyRatio: 1,
    distanceTraveled: 0,
    maxWaveHeightSeen: 0,
    airTime: 0,
    lightningFlash: 0,
  };

  recomputeMassProperties(boat, false);
  updateBlockWorldPositions(boat);
  snapVerletsToBoat(boat);
  return boat;
}

function snapVerletsToBoat(boat: BoatState): void {
  for (const b of boat.blocks) {
    for (let i = 0; i < b.verlet.length; i++) {
      b.verlet[i].x = b.wx - i * 6;
      b.verlet[i].y = b.wy;
      b.verlet[i].ox = b.verlet[i].x;
      b.verlet[i].oy = b.verlet[i].y;
    }
  }
}

/**
 * Places the boat gently at its exact hydrostatic equilibrium waterline (Archimedes lift == weight)
 * with zero vertical/angular velocity so Float Test and Launches never slam or spawn submerged!
 */
export function settleBoatAtEquilibrium(boat: BoatState, ocean: OceanEngine): void {
  recomputeMassProperties(boat, false);
  const active = boat.blocks.filter((b) => !b.detached);
  if (active.length === 0) return;

  boat.angle = 0;
  boat.vy = 0;
  boat.omega = 0;

  const surfaceY = ocean.getWaveHeight(boat.x);
  // Binary search boat.y (CoM world Y) where upward buoyancy == totalMass
  let lo = surfaceY - 220; // high in the air (0 buoyancy)
  let hi = surfaceY + 220; // deeply submerged (max buoyancy)

  for (let iter = 0; iter < 18; iter++) {
    const mid = (lo + hi) * 0.5;
    let liftMass = 0;
    for (const b of active) {
      const def = PARTS[b.partId];
      const wy = mid + b.ry;
      const localSurface = ocean.getWaveHeight(boat.x + b.rx);
      const sub = clamp((wy + BLOCK_SIZE * 0.5 - localSurface) / BLOCK_SIZE, 0, 1);
      liftMass += def.buoyancy * BUOYANCY_SCALE * sub;
    }
    if (liftMass < boat.totalMass) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  boat.y = (lo + hi) * 0.5;
  updateBlockWorldPositions(boat);
  // Initialize submerged state cleanly so first physics step never mistakes spawn for a slam!
  for (const b of active) {
    const localSurface = ocean.getWaveHeight(b.wx);
    b.submerged = clamp((b.wy + BLOCK_SIZE * 0.5 - localSurface) / BLOCK_SIZE, 0, 1);
    b.impactCooldown = 0.35;
  }
  snapVerletsToBoat(boat);
}

export function recomputeMassProperties(boat: BoatState, preserveWorldPos = true): void {
  const active = boat.blocks.filter((b) => !b.detached);
  if (active.length === 0) {
    boat.totalMass = 1;
    boat.inertia = 1200;
    boat.buoyancyRatio = 0;
    return;
  }

  let totalMass = 0;
  let totalReserveBuoyancy = 0;
  let sumMX = 0;
  let sumMY = 0;

  for (const b of active) {
    const def = PARTS[b.partId];
    const m = def.mass + getBlockFloodMass(b) + b.iceMass * 0.95;
    const lx = (b.gx + 0.5) * BLOCK_SIZE;
    const ly = (b.gy + 0.5) * BLOCK_SIZE;
    totalMass += m;
    totalReserveBuoyancy += def.buoyancy * BUOYANCY_SCALE * (b.breached ? 0.88 : 1.0);
    sumMX += lx * m;
    sumMY += ly * m;
  }

  const newComX = sumMX / totalMass;
  const newComY = sumMY / totalMass;

  if (
    preserveWorldPos &&
    (Math.abs(newComX - boat.comLocalX) > 0.001 || Math.abs(newComY - boat.comLocalY) > 0.001)
  ) {
    const dcx = newComX - boat.comLocalX;
    const dcy = newComY - boat.comLocalY;
    const cos = Math.cos(boat.angle);
    const sin = Math.sin(boat.angle);
    boat.x += dcx * cos - dcy * sin;
    boat.y += dcx * sin + dcy * cos;
  }

  boat.comLocalX = newComX;
  boat.comLocalY = newComY;
  boat.totalMass = totalMass;
  boat.buoyancyRatio = totalMass > 0 ? totalReserveBuoyancy / totalMass : 0;

  let inertia = 0;
  const blockI = (BLOCK_SIZE * BLOCK_SIZE) / 6;
  for (const b of active) {
    const def = PARTS[b.partId];
    const m = def.mass + getBlockFloodMass(b) + b.iceMass * 0.95;
    const lx = (b.gx + 0.5) * BLOCK_SIZE - newComX;
    const ly = (b.gy + 0.5) * BLOCK_SIZE - newComY;
    b.rx = lx;
    b.ry = ly;
    inertia += m * (lx * lx + ly * ly + blockI);
  }

  boat.inertia = Math.max(inertia, totalMass * BLOCK_SIZE * BLOCK_SIZE * 1.25);
}

export function updateBlockWorldPositions(boat: BoatState): void {
  const cos = Math.cos(boat.angle);
  const sin = Math.sin(boat.angle);
  for (const b of boat.blocks) {
    if (b.detached) continue;
    b.wx = boat.x + b.rx * cos - b.ry * sin;
    b.wy = boat.y + b.rx * sin + b.ry * cos;
  }
}

export function applyBlockDamage(
  boat: BoatState,
  target: BlockRuntimeState,
  rawDamage: number,
  kind: 'impact' | 'thermal' | 'lightning',
  audio: BoatAudioEvents,
  particles?: ParticleEmitter
): void {
  if (target.detached || rawDamage <= 0 || boat.launchGraceTimer > 0) return;
  const def = PARTS[target.partId];
  const mitigation =
    kind === 'impact' ? 1 - def.impactResistance : kind === 'thermal' ? 1 - def.fireResistance : 0.7;
  const dmg = rawDamage * clamp(mitigation, 0.06, 1);
  if (dmg <= 0.1) return;

  target.hp = Math.max(0, target.hp - dmg);
  target.stress = clamp(target.stress + dmg / Math.max(target.maxHp * 0.55, 1), 0, 1);

  if (kind === 'impact') {
    target.dent = clamp(target.dent + (dmg / target.maxHp) * 1.3, 0, 1);
  } else {
    target.scorch = clamp(target.scorch + (dmg / target.maxHp) * 1.5, 0, 1);
  }

  if (target.hp < target.maxHp * 0.45) {
    target.breached = true;
  }

  if (dmg > 8) {
    let groanStrength = 0;
    for (const n of boat.blocks) {
      if (n.detached || n === target) continue;
      if (Math.abs(n.gx - target.gx) + Math.abs(n.gy - target.gy) === 1) {
        const nDef = PARTS[n.partId];
        const avgWeld = (def.weldStrength + nDef.weldStrength) * 0.5;
        const shockFactor = (1.15 - avgWeld) * 0.3;
        const shockDmg = dmg * shockFactor * (1 - nDef.impactResistance * 0.5);
        n.stress = clamp(n.stress + shockFactor * (dmg / 40), 0, 1);
        if (shockDmg > 1.5) {
          n.hp = Math.max(0, n.hp - shockDmg);
          if (n.hp < n.maxHp * 0.45) n.breached = true;
          groanStrength = Math.max(groanStrength, n.stress);
        }
      }
    }
    if (groanStrength > 0.35 && audio.onHullGroan) {
      audio.onHullGroan(clamp(groanStrength, 0.3, 1));
    }
    if (particles && dmg > 15) {
      particles.spawnMaterialBurst(target.wx, target.wy, def.materialKind, 5);
    }
  }
}

export function resolveStructuralBreakup(
  boat: BoatState,
  wreckOut: FloatingWreckChunk[],
  particles: ParticleEmitter,
  audio: BoatAudioEvents
): number {
  const broken = boat.blocks.filter((b) => !b.detached && b.hp <= 0);
  if (broken.length === 0) return 0;

  for (const b of broken) {
    b.detached = true;
    const def = PARTS[b.partId];
    particles.spawnMaterialBurst(b.wx, b.wy, def.materialKind, 14);
    if (audio.onBreak) audio.onBreak(def.materialKind, 1);
    spawnWreckChunkFromBlocks(boat, [b], wreckOut, 1.15);
  }

  if (audio.onCameraJolt) {
    audio.onCameraJolt(clamp(0.45 + broken.length * 0.25, 0.45, 1.0));
  }

  const remaining = boat.blocks.filter((b) => !b.detached);
  if (remaining.length === 0) {
    recomputeMassProperties(boat, true);
    return broken.length;
  }

  const byCoord = new Map<string, BlockRuntimeState>();
  for (const b of remaining) {
    byCoord.set(`${b.gx},${b.gy}`, b);
  }

  const visited = new Set<BlockRuntimeState>();
  const components: BlockRuntimeState[][] = [];
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];

  for (const start of remaining) {
    if (visited.has(start)) continue;
    const comp: BlockRuntimeState[] = [];
    const queue: BlockRuntimeState[] = [start];
    visited.add(start);
    while (queue.length > 0) {
      const curr = queue.shift()!;
      comp.push(curr);
      for (const [dx, dy] of dirs) {
        const nb = byCoord.get(`${curr.gx + dx},${curr.gy + dy}`);
        if (nb && !visited.has(nb)) {
          visited.add(nb);
          queue.push(nb);
        }
      }
    }
    components.push(comp);
  }

  let severedChunksCount = broken.length;

  if (components.length > 1) {
    let bestIdx = 0;
    let bestScore = -1;
    for (let i = 0; i < components.length; i++) {
      const comp = components[i];
      let hasCabin = false;
      let massSum = 0;
      let buoyantCount = 0;
      for (const b of comp) {
        const def = PARTS[b.partId];
        if (b.partId === 'sealed_cabin') hasCabin = true;
        massSum += def.mass;
        if (def.buoyancy >= 1.5) buoyantCount++;
      }
      const score = (hasCabin ? 1000 : 0) + buoyantCount * 45 + massSum * 20 + comp.length * 10;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }

    for (let i = 0; i < components.length; i++) {
      if (i === bestIdx) continue;
      const severed = components[i];
      for (const b of severed) {
        b.detached = true;
      }
      spawnWreckChunkFromBlocks(boat, severed, wreckOut, 0.85);
      severedChunksCount++;

      const anchor = severed[0];
      const mat = PARTS[anchor.partId].materialKind;
      particles.spawnMaterialBurst(anchor.wx, anchor.wy, mat, Math.min(24, 10 + severed.length * 4));
      if (audio.onBreak) audio.onBreak(mat, severed.length);
      if (audio.onCameraJolt) audio.onCameraJolt(clamp(0.55 + severed.length * 0.14, 0.6, 1.0));
    }
  }

  recomputeMassProperties(boat, true);
  updateBlockWorldPositions(boat);
  return severedChunksCount;
}

function spawnWreckChunkFromBlocks(
  boat: BoatState,
  blocks: BlockRuntimeState[],
  wreckOut: FloatingWreckChunk[],
  kickScale: number
): void {
  if (blocks.length === 0) return;

  let totalMass = 0;
  let sumWX = 0;
  let sumWY = 0;
  for (const b of blocks) {
    const def = PARTS[b.partId];
    const m = Math.max(0.25, def.mass + getBlockFloodMass(b));
    totalMass += m;
    sumWX += b.wx * m;
    sumWY += b.wy * m;
  }

  const cx = sumWX / totalMass;
  const cy = sumWY / totalMass;

  const relX = cx - boat.x;
  const relY = cy - boat.y;
  const inheritVx = boat.vx - boat.omega * relY;
  const inheritVy = boat.vy + boat.omega * relX;
  const outDist = Math.hypot(relX, relY) || 1;

  const cos = Math.cos(-boat.angle);
  const sin = Math.sin(-boat.angle);

  let inertia = 0;
  const blockI = (BLOCK_SIZE * BLOCK_SIZE) / 6;
  const chunkBlocks: WreckChunkBlock[] = blocks.map((b) => {
    const def = PARTS[b.partId];
    const dx = b.wx - cx;
    const dy = b.wy - cy;
    const rx = dx * cos - dy * sin;
    const ry = dx * sin + dy * cos;
    const m = Math.max(0.25, def.mass);
    inertia += m * (rx * rx + ry * ry + blockI);
    return {
      rx,
      ry,
      partId: b.partId,
      rotation: b.rotation,
      flipX: b.flipX,
      flipY: b.flipY,
      hp: Math.max(0, b.hp),
      maxHp: b.maxHp,
      scorch: b.scorch,
      dent: Math.max(b.dent, 0.45),
      breached: true,
      onFire: b.onFire,
      mass: m,
      buoyancy: def.buoyancy,
      floodWater: clamp(b.floodWater + 0.15, 0, 1),
      wx: b.wx,
      wy: b.wy,
      submerged: b.submerged,
    };
  });

  wreckOut.push({
    id: nextWreckId++,
    x: cx,
    y: cy,
    vx: inheritVx + (relX / outDist) * 55 * kickScale + (Math.random() - 0.5) * 35,
    vy: inheritVy - 45 * kickScale + (Math.random() - 0.5) * 25,
    angle: boat.angle,
    omega: boat.omega + ((Math.random() - 0.5) * 2.2) * kickScale,
    totalMass,
    inertia: Math.max(inertia, totalMass * BLOCK_SIZE * BLOCK_SIZE * 0.9),
    blocks: chunkBlocks,
    life: 0,
    maxLife: 24,
    wasAirborne: blocks.every((b) => b.submerged < 0.15),
  });
}

export function stepBoatPhysics(
  boat: BoatState,
  ocean: OceanEngine,
  dt: number,
  isDrydockCalm: boolean,
  isHarbor: boolean,
  wreckOut: FloatingWreckChunk[],
  particles: ParticleEmitter,
  audio: BoatAudioEvents,
  lookTarget: { x: number; y: number } | null,
  calmGridOrigin?: { ox: number; oy: number }
): number {
  const activeBlocks = boat.blocks.filter((b) => !b.detached);
  if (activeBlocks.length === 0) {
    boat.intactRatio = 0;
    boat.hullHpRatio = 0;
    boat.noBuoyancyTimer += dt;
    return 0;
  }

  // Calm Dock mode: hold vessel pixel-aligned with drydock grid
  if (isDrydockCalm) {
    recomputeMassProperties(boat, false);
    const targetX = calmGridOrigin ? calmGridOrigin.ox + boat.comLocalX : 0;
    const targetY = calmGridOrigin ? calmGridOrigin.oy + boat.comLocalY : 0;
    boat.vx = 0;
    boat.vy = 0;
    boat.omega = 0;
    boat.angle = lerp(boat.angle, 0, clamp(dt * 12, 0, 1));
    boat.x = lerp(boat.x, targetX, clamp(dt * 14, 0, 1));
    boat.y = lerp(boat.y, targetY, clamp(dt * 14, 0, 1));
    updateBlockWorldPositions(boat);
    let bx = 0,
      by = 0,
      bw = 0;
    for (const b of activeBlocks) {
      const w = PARTS[b.partId].buoyancy;
      bx += b.wx * w;
      by += b.wy * w;
      bw += w;
    }
    if (bw > 0) {
      boat.cobWorldX = bx / bw;
      boat.cobWorldY = by / bw;
      boat.totalBuoyancyForce = bw;
    }
    stepSecondaryDecor(boat, ocean, dt, particles, audio, lookTarget, true);
    return 0;
  }

  recomputeMassProperties(boat, true);

  const cos = Math.cos(boat.angle);
  const sin = Math.sin(boat.angle);
  const gravity = ocean.currentGravity;

  boat.launchGraceTimer = Math.max(0, boat.launchGraceTimer - dt);
  boat.lightningFlash = Math.max(0, boat.lightningFlash - dt * 3.0);
  if (boat.capacitorSurgeTimer > 0) {
    boat.capacitorSurgeTimer = Math.max(0, boat.capacitorSurgeTimer - dt);
    boat.capacitorCharge = boat.capacitorSurgeTimer / 7.5;
  }
  const surgeMult = boat.capacitorSurgeTimer > 0 ? 1.48 : 1.0;

  if (boat.boosterActiveTimer > 0) {
    boat.boosterActiveTimer = Math.max(0, boat.boosterActiveTimer - dt);
    boat.boosterCharge = clamp(boat.boosterActiveTimer / 1.5, 0, 1);
  } else {
    boat.boosterCharge = clamp(boat.boosterCharge + dt * 0.22 * surgeMult, 0, 1);
  }

  const occupied = new Set<string>();
  const sealedCols = new Map<number, number>();
  let minGx = Infinity;
  let maxGx = -Infinity;
  for (const b of activeBlocks) {
    occupied.add(`${b.gx},${b.gy}`);
    if (b.gx < minGx) minGx = b.gx;
    if (b.gx > maxGx) maxGx = b.gx;
    if (PARTS[b.partId].sealsBelow) {
      const prev = sealedCols.get(b.gx);
      if (prev === undefined || b.gy < prev) sealedCols.set(b.gx, b.gy);
    }
  }
  const hullBeamBlocks = Math.max(1, maxGx - minGx + 1);

  let fxTotal = 0;
  let fyTotal = 0;
  let torqueTotal = 0;
  let cobSumX = 0;
  let cobSumY = 0;
  let cobWeight = 0;
  let totalGyroDamping = 0;
  let totalBilgeRate = 0;
  let submergedSum = 0;
  let anySubmerged = false;
  let hasWaterNearBoat = false;
  let creakAccumulator = 0;

  const anyHotOrFire = activeBlocks.some((b) => b.onFire || b.temperature > 0.65);
  const disaster = ocean.disaster;
  const stormAmp = isHarbor ? 0 : (1 - ocean.calmFactor) * (1 - ocean.eyeCalmness * 0.85);
  const rainRate = disaster ? disaster.rainIntensity * stormAmp : 0;
  const freezingSpray = disaster?.hasFreezingSpray ? stormAmp : 0;

  for (const b of activeBlocks) {
    const def = PARTS[b.partId];
    b.impactCooldown = Math.max(0, b.impactCooldown - dt);

    const rwx = b.rx * cos - b.ry * sin;
    const rwy = b.rx * sin + b.ry * cos;
    b.wx = boat.x + rwx;
    b.wy = boat.y + rwy;

    const bvx = boat.vx - boat.omega * rwy;
    const bvy = boat.vy + boat.omega * rwx;

    const sample = ocean.sampleAt(b.wx, b.wy);
    const prevSubmerged = b.submerged;
    const blockBottom = b.wy + BLOCK_SIZE * 0.5;
    const subDepth = blockBottom - sample.height;
    const submerged = clamp(subDepth / BLOCK_SIZE, 0, 1);
    b.submerged = submerged;
    submergedSum += submerged;

    if (submerged > 0.05) {
      anySubmerged = true;
      hasWaterNearBoat = true;
    } else if (sample.height - blockBottom < 55) {
      hasWaterNearBoat = true;
    }

    const crestMag = Math.abs(sample.height);
    if (crestMag > boat.maxWaveHeightSeen) boat.maxWaveHeightSeen = crestMag;

    const blockMass = def.mass + getBlockFloodMass(b) + b.iceMass * 0.95;
    // 1. Gravity
    fyTotal += blockMass * gravity;

    const localFwd = transformPartVector(1, 0, b.rotation, b.flipX, b.flipY);
    const worldFwdX = localFwd.x * cos - localFwd.y * sin;
    const worldFwdY = localFwd.x * sin + localFwd.y * cos;

    const localUp = transformPartVector(0, -1, b.rotation, b.flipX, b.flipY);
    const worldUpX = localUp.x * cos - localUp.y * sin;
    const worldUpY = localUp.x * sin + localUp.y * cos;

    // 2. Archimedes Buoyancy & Smooth Critically-Damped Hydrodynamics
    if (submerged > 0) {
      const breachLoss = b.breached ? 0.88 : 1.0;
      const buoyForce = def.buoyancy * BUOYANCY_SCALE * breachLoss * submerged * gravity * sample.density;
      fyTotal -= buoyForce;
      torqueTotal += rwx * -buoyForce;

      cobSumX += b.wx * buoyForce;
      cobSumY += b.wy * buoyForce;
      cobWeight += buoyForce;

      const rvx = bvx - sample.vx;
      const rvy = bvy - sample.vy;

      const flowAlongFwd = rvx * worldFwdX + rvy * worldFwdY;
      const flowAlongUp = rvx * worldUpX + rvy * worldUpY;

      const isBow = b.partId === 'wave_bow' || b.partId === 'icebreaker_bow';
      const fwdDragCoeff = isBow && flowAlongFwd > 0 ? def.dragX : isBow ? def.dragX * 1.65 : def.dragX;

      // Sleek horizontal glide + strong, weighty vertical water damping (zero bounce/jitter!)
      const fDragFwd =
        (-flowAlongFwd * fwdDragCoeff * 2.35 - flowAlongFwd * Math.abs(flowAlongFwd) * fwdDragCoeff * 0.0045) *
        submerged *
        sample.density;
      const fDragUp =
        (-flowAlongUp * def.dragY * 11.5 - flowAlongUp * Math.abs(flowAlongUp) * def.dragY * 0.018) *
        submerged *
        sample.density;

      let dfx = fDragFwd * worldFwdX + fDragUp * worldUpX;
      let dfy = fDragFwd * worldFwdY + fDragUp * worldUpY;

      // Oriented Hydrofoil Lift
      if (def.hydrofoilLift > 0) {
        const chordSpeed = Math.abs(flowAlongFwd);
        const liftMag = clamp(
          chordSpeed * chordSpeed * 0.036 * def.hydrofoilLift * submerged * sample.density,
          0,
          1650
        );
        dfx += worldUpX * liftMag;
        dfy += worldUpY * liftMag;
      }

      fxTotal += dfx;
      fyTotal += dfy;
      torqueTotal += (rwx * dfy - rwy * dfx) * 0.82;

      const vortex = ocean.sampleVortexForce(b.wx, b.wy);
      if (vortex.fx !== 0 || vortex.fy !== 0) {
        const vScale = submerged * 0.45;
        fxTotal += vortex.fx * vScale;
        fyTotal += vortex.fy * vScale;
        torqueTotal += (rwx * vortex.fy - rwy * vortex.fx) * vScale * 0.3;
      }

      // Hull Slam Detection (with impact velocity threshold, 0.28s cooldown & Launch Grace!)
      const slamSpeed = rvy;
      if (prevSubmerged < 0.22 && submerged >= 0.22 && slamSpeed > 115) {
        const slamMag = clamp((slamSpeed - 115) / 260, 0, 1.4);
        ocean.injectSplash(b.wx, clamp(slamSpeed * 0.45, 25, 175), 32, clamp(slamMag * 0.75, 0.18, 0.9));
        particles.spawnSplash(
          b.wx,
          sample.height,
          bvx * 0.28,
          -clamp(slamSpeed * 0.48, 55, 200),
          Math.ceil(2 + slamMag * 5),
          disaster?.hasLeviathan
        );
        if (slamMag > 0.25 && audio.onSplash) {
          audio.onSplash(slamMag, b.wx, sample.height);
        }

        if (def.bounciness > 0.5) {
          fyTotal += -slamSpeed * def.bounciness * 0.7 * blockMass * 2.5;
        }

        // Gentle swells & normal riding deal ZERO damage; only violent high-speed slams (>285 px/s) stress hull!
        if (!isHarbor && boat.launchGraceTimer <= 0 && b.impactCooldown <= 0 && slamSpeed > 285) {
          b.impactCooldown = 0.28;
          const rawDmg = (slamSpeed - 285) * 0.14;
          applyBlockDamage(boat, b, rawDmg, 'impact', audio, particles);
          creakAccumulator += rawDmg / 55;
        }
      } else if (Math.abs(rvx) > 85 && Math.random() < 7.5 * dt) {
        ocean.injectSplash(b.wx, clamp(rvy * 0.1 + 10, -25, 30), 22, 0.14);
      }

      // Submerged Breach Leak Jets (gentle enough to react & pump out!)
      if (!isHarbor && boat.launchGraceTimer <= 0 && b.breached && submerged > 0.35 && def.waterCapacity > 0) {
        b.floodWater = clamp(b.floodWater + 0.036 * dt, 0, 1);
        if (Math.random() < 16 * dt) {
          particles.spawnWaterJet(
            b.wx + (Math.random() - 0.5) * 12,
            b.wy,
            boat.vx * 0.3 + (Math.random() - 0.5) * 35,
            -95 - Math.random() * 55,
            1
          );
        }
      }

      // Clean water extinguishes fire
      if (sample.fireIntensity < 0.15 && submerged > 0.35) {
        if ((b.onFire || b.temperature > 0.5) && Math.random() < 18 * dt) {
          particles.spawnSteam(b.wx, sample.height - 6, ocean.windX * 0.25, -45);
          if (b.onFire && audio.onSizzle) audio.onSizzle(0.6);
        }
        b.temperature = Math.max(0, b.temperature - dt * 1.55);
        if (b.temperature < 0.35) {
          b.onFire = false;
          b.fireIntensity = 0;
        }
      }
    }

    // 3. Air drag, Wind, Oriented Sails, Flettner Rotors & Waterspouts
    const aboveFrac = 1 - submerged;
    if (aboveFrac > 0.05) {
      const air = ocean.sampleAirForce(b.wx, b.wy);
      if (air.fx !== 0 || air.fy !== 0) {
        const liftScale = aboveFrac * 0.9;
        fxTotal += air.fx * liftScale;
        fyTotal += air.fy * liftScale;
        torqueTotal += (rwx * air.fy - rwy * air.fx) * liftScale * 0.32;
      }

      const relAirX = bvx - ocean.windX;
      fxTotal += -relAirX * (0.04 + def.windArea * 0.32) * aboveFrac;
      fyTotal += -bvy * 0.04 * aboveFrac;

      if (b.partId === 'canvas_sail' && !b.onFire) {
        const effWind = ocean.windX - bvx * 0.35;
        const reefFactor = Math.abs(ocean.windX) > 125 ? clamp(125 / Math.abs(ocean.windX), 0.45, 1) : 1;
        const sailForce = clamp(effWind * 9.5 * reefFactor, -520, 960) * aboveFrac;
        fxTotal += sailForce * worldFwdX;
        fyTotal += sailForce * worldFwdY * 0.3;
        torqueTotal += (rwx * (sailForce * worldFwdY * 0.3) - rwy * (sailForce * worldFwdX)) * 0.08;
      }

      if (b.partId === 'flettner_rotor') {
        const dir = boat.throttle >= -0.05 ? 1 : -1;
        b.rotorAngle += dt * (7 + Math.abs(ocean.windX) * 0.08) * dir;
        const windBoost = clamp(Math.abs(ocean.windX) / 70, 0.45, 1.8);
        const magnusThrust = def.thrust * windBoost * dir * surgeMult * aboveFrac;
        fxTotal += magnusThrust * worldFwdX;
        fyTotal += magnusThrust * worldFwdY * 0.4;
      }
    }

    // 4. Oriented Engine & Water-Jet Propulsion (responsive & weighty!)
    if (b.partId === 'steam_propeller') {
      const propSub = clamp(submerged + 0.45, 0.45, 1);
      const tForce = def.thrust * boat.throttle * propSub * surgeMult;
      b.rotorAngle += dt * boat.throttle * 14 * surgeMult;
      const tfx = tForce * worldFwdX;
      const tfy = tForce * worldFwdY;
      fxTotal += tfx;
      fyTotal += tfy;
      torqueTotal += (rwx * tfy - rwy * tfx) * 0.14;
      if (Math.abs(boat.throttle) > 0.15 && submerged > 0.2 && Math.random() < 20 * dt) {
        particles.spawnSplash(
          b.wx - worldFwdX * 16,
          b.wy - worldFwdY * 16,
          -worldFwdX * boat.throttle * 110,
          -worldFwdY * boat.throttle * 110 - 15,
          1,
          disaster?.hasLeviathan
        );
      }
    }

    if (b.partId === 'water_jet' && boat.boosterActiveTimer > 0) {
      const jetForce = def.thrust * surgeMult;
      const jfx = jetForce * worldFwdX;
      const jfy = jetForce * worldFwdY;
      fxTotal += jfx;
      fyTotal += jfy;
      torqueTotal += (rwx * jfy - rwy * jfx) * 0.14;
      if (Math.random() < 90 * dt) {
        particles.spawnWaterJet(
          b.wx - worldFwdX * 18,
          b.wy - worldFwdY * 18,
          -worldFwdX * 370 + boat.vx * 0.2,
          -worldFwdY * 370 + boat.vy * 0.2,
          2
        );
      }
      if (submerged > 0.1 && Math.random() < 30 * dt) {
        ocean.injectSplash(b.wx - worldFwdX * 20, 42, 28, 0.45);
      }
    }

    totalGyroDamping += def.gyroDamping * surgeMult;
    totalBilgeRate += def.bilgeRate * surgeMult;

    // 6. Tamed Flooding + Natural Passive Scupper Drainage!
    if (!isHarbor && def.waterCapacity > 0) {
      const sealY = sealedCols.get(b.gx);
      const isSealedAbove = sealY !== undefined && sealY <= b.gy;

      if (boat.launchGraceTimer <= 0) {
        // Only meaningfully submerged open blocks take on wave wash (never light spray!)
        const overtop = submerged > 0.78 ? (submerged - 0.78) / 0.22 : 0;
        if (!isSealedAbove) {
          const floodIn = (rainRate * 0.008 + overtop * 0.018 * stormAmp) * dt;
          b.floodWater = clamp(b.floodWater + floodIn, 0, 1);
        } else if (overtop > 0.5 && Math.abs(boat.angle) > 1.35) {
          b.floodWater = clamp(b.floodWater + 0.01 * dt, 0, 1);
        }
      }

      // Passive natural drainage when riding above waterline between swells
      if (submerged < 0.55 && !b.breached && b.floodWater > 0) {
        b.floodWater = Math.max(0, b.floodWater - 0.032 * dt);
      }
    } else if (isHarbor) {
      b.floodWater = Math.max(0, b.floodWater - dt * 0.8);
    }

    // 7. Thermal & Fire Physics
    if (!isHarbor) {
      const distToSurface = Math.abs(b.wy - sample.height);
      if (sample.fireIntensity > 0.08 && distToSurface < 74 && boat.launchGraceTimer <= 0) {
        const prox = 1 - distToSurface / 74;
        const heatIn = sample.fireIntensity * prox * (1 - def.fireResistance) * 0.85 * dt;
        b.temperature = clamp(b.temperature + heatIn, 0, 2.0);
        b.scorch = clamp(b.scorch + heatIn * 0.25, 0, 1);
      } else {
        const coolRate = 0.1 + rainRate * 0.45 + freezingSpray * 0.35;
        b.temperature = Math.max(0, b.temperature - coolRate * dt);
      }

      if (def.flammable && b.temperature >= 1.0) {
        b.onFire = true;
      }

      if (b.onFire) {
        b.fireIntensity = clamp(b.fireIntensity + dt * 0.7, 0.35, 1.0);
        b.scorch = clamp(b.scorch + 0.12 * dt, 0, 1);
        b.hp = Math.max(0, b.hp - 10.5 * b.fireIntensity * dt);
        if (b.hp < b.maxHp * 0.45) b.breached = true;
        b.stress = clamp(b.stress + 0.08 * dt, 0, 1);
        if (Math.random() < 22 * dt) {
          particles.spawnFire(b.wx + (Math.random() - 0.5) * 20, b.wy - 8, ocean.windX * 0.2, -58);
        }
        if (rainRate > 0.35) {
          b.temperature -= rainRate * 0.55 * dt;
          if (b.temperature < 0.45) {
            b.onFire = false;
            b.fireIntensity = 0;
          }
        }
      } else {
        b.fireIntensity = 0;
      }

      if (b.hp < b.maxHp * 0.42 && Math.random() < dt * 2.6) {
        if (def.materialKind === 'steel' || def.materialKind === 'obsidian') {
          particles.spawnSpark(b.wx, b.wy, 2);
        } else {
          particles.spawnSmoke(b.wx, b.wy - 6, ocean.windX * 0.25, -28);
        }
      }
    } else {
      b.temperature = 0;
      b.onFire = false;
      b.fireIntensity = 0;
    }

    // 8. Ice Accretion
    const isTopExposed = !occupied.has(`${b.gx},${b.gy - 1}`);
    if (!isHarbor && boat.launchGraceTimer <= 0 && freezingSpray > 0.12 && isTopExposed && !b.onFire) {
      const buildRate = freezingSpray * (1 - def.iceResistance) * 0.035 * dt;
      b.iceMass = clamp(b.iceMass + buildRate, 0, 1.25);
    } else if (isHarbor || ocean.calmFactor > 0.4) {
      b.iceMass = Math.max(0, b.iceMass - dt * 0.25);
    }

    b.stress = Math.max(0, b.stress - dt * 0.14);
  }

  // Secondary interactions: Fire spread, Oriented Deck Sprinkler, Steam Heaters, Bilge Pumps
  for (const b of activeBlocks) {
    const def = PARTS[b.partId];

    if (b.onFire) {
      for (const other of activeBlocks) {
        if (other === b) continue;
        const d = Math.abs(other.gx - b.gx) + Math.abs(other.gy - b.gy);
        if (d === 1) {
          const oDef = PARTS[other.partId];
          other.temperature = clamp(other.temperature + 0.18 * (1 - oDef.fireResistance) * dt, 0, 2);
        }
      }
    }

    if (b.partId === 'deck_sprinkler') {
      const shouldSpray = (boat.sprinklerEnabled || anyHotOrFire) && hasWaterNearBoat;
      b.sprinklerActive = shouldSpray;
      if (shouldSpray) {
        const nozzleLocal = transformPartVector(0, -1, b.rotation, b.flipX, b.flipY);
        const nwx = nozzleLocal.x * cos - nozzleLocal.y * sin;
        const nwy = nozzleLocal.x * sin + nozzleLocal.y * cos;
        const baseAng = Math.atan2(nwy, nwx);

        if (Math.random() < 36 * dt) {
          const sprayAng = baseAng + (Math.random() - 0.5) * 1.15;
          particles.spawnWaterJet(
            b.wx + nwx * 10,
            b.wy + nwy * 10,
            Math.cos(sprayAng) * 155 + boat.vx * 0.3,
            Math.sin(sprayAng) * 155,
            2
          );
        }
        for (const other of activeBlocks) {
          const dist = Math.hypot(other.wx - b.wx, other.wy - b.wy);
          if (dist <= def.sprinklerRadius) {
            if (other.onFire && Math.random() < 15 * dt) {
              particles.spawnSteam(other.wx, other.wy - 8, ocean.windX * 0.2, -55);
              if (audio.onSizzle) audio.onSizzle(0.45);
            }
            other.temperature = Math.max(0, other.temperature - dt * 1.35);
            if (other.temperature < 0.5) {
              other.onFire = false;
              other.fireIntensity = 0;
            }
          }
        }
      }
    }

    if (def.heaterRadius > 0) {
      for (const other of activeBlocks) {
        const dist = Math.hypot(other.wx - b.wx, other.wy - b.wy);
        if (dist <= def.heaterRadius && other.iceMass > 0) {
          const meltRate = b.partId === 'steam_heater' ? 0.38 : 0.14;
          other.iceMass = Math.max(0, other.iceMass - meltRate * dt);
          if (Math.random() < 5 * dt) {
            particles.spawnSteam(other.wx, other.wy - 12, ocean.windX * 0.15, -35);
          }
        }
      }
    }

    if (b.partId === 'bilge_pump' && boat.avgFlood > 0.02 && Math.random() < 26 * dt) {
      const sideLocal = transformPartVector(-1, 0, b.rotation, b.flipX, b.flipY);
      const swx = sideLocal.x * cos - sideLocal.y * sin;
      const swy = sideLocal.x * sin + sideLocal.y * cos;
      particles.spawnWaterJet(b.wx + swx * 14, b.wy + swy * 14, swx * 115 + boat.vx * 0.2, swy * 80 - 55, 1);
    }
  }

  if (totalBilgeRate > 0) {
    let remainingPump = totalBilgeRate * dt;
    for (const b of activeBlocks) {
      if (b.floodWater > 0 && remainingPump > 0) {
        const pumped = Math.min(b.floodWater, remainingPump);
        b.floodWater -= pumped;
        remainingPump -= pumped;
      }
    }
  }

  const anchorBlock = activeBlocks.find((b) => b.partId === 'sea_anchor');
  if (anchorBlock && boat.seaAnchorDeployed) {
    stepSeaAnchor(boat, anchorBlock, ocean, dt, (dfx, dfy, dTau) => {
      fxTotal += dfx;
      fyTotal += dfy;
      torqueTotal += dTau;
    });
  } else if (anchorBlock) {
    for (const n of boat.anchorRope) {
      n.x = anchorBlock.wx;
      n.y = anchorBlock.wy;
      n.ox = anchorBlock.wx;
      n.oy = anchorBlock.wy;
    }
  }

  // Smooth Water Angular Damping + Natural Hydrostatic Beam Righting Stability!
  const submergedFrac = clamp(submergedSum / Math.max(activeBlocks.length, 1), 0, 1);
  const waterRotDamp = -boat.omega * boat.inertia * (3.2 * submergedFrac + 0.35 + totalGyroDamping * 1.45);
  // Natural upright righting proportional to hull beam width (only while not fully inverted!)
  const uprightFactor = Math.abs(boat.angle) < 1.9 ? 1.0 : 0.18;
  const beamRighting =
    -Math.sin(boat.angle) *
    boat.inertia *
    clamp(0.65 + hullBeamBlocks * 0.32, 0.9, 2.8) *
    submergedFrac *
    uprightFactor;
  const gyroRighting = -Math.sin(boat.angle) * boat.inertia * totalGyroDamping * 1.4;
  torqueTotal += waterRotDamp + beamRighting + gyroRighting;

  // Harbor gentle centering leash during Live Float Test
  if (isHarbor) {
    fxTotal += -boat.x * 22 - boat.vx * 5.0;
  }

  const ax = fxTotal / boat.totalMass;
  const ay = fyTotal / boat.totalMass;
  const alpha = torqueTotal / boat.inertia;

  boat.vx = clamp(boat.vx + ax * dt, -480, 480);
  boat.vy = clamp(boat.vy + ay * dt, -500, 500);
  boat.omega = clamp(boat.omega + alpha * dt, -3.4, 3.4);

  const prevX = boat.x;
  boat.x += boat.vx * dt;
  boat.y += boat.vy * dt;
  boat.angle += boat.omega * dt;

  if (boat.angle > Math.PI) boat.angle -= Math.PI * 2;
  if (boat.angle < -Math.PI) boat.angle += Math.PI * 2;

  if (!isHarbor) {
    boat.distanceTraveled += Math.abs(boat.x - prevX);
  }

  if (cobWeight > 0) {
    boat.cobWorldX = cobSumX / cobWeight;
    boat.cobWorldY = cobSumY / cobWeight;
  } else {
    boat.cobWorldX = boat.x;
    boat.cobWorldY = boat.y;
  }
  boat.totalBuoyancyForce = cobWeight;

  // Resolve structural breakup & BFS multi-chunk splitting!
  let chunksLostThisStep = 0;
  if (!isHarbor && boat.launchGraceTimer <= 0) {
    chunksLostThisStep = resolveStructuralBreakup(boat, wreckOut, particles, audio);
  }

  if (creakAccumulator > 0.14 && audio.onCreak) {
    audio.onCreak(clamp(creakAccumulator, 0.15, 1));
  }

  // Telemetry & Accurate Sink / Capsize Detection
  let floodSum = 0;
  let floodCapCount = 0;
  let heatSum = 0;
  let iceSum = 0;
  let burning = 0;
  let breached = 0;
  let intactCount = 0;
  let hpSum = 0;
  let maxHpSum = 0;
  let buoyantHullsLeft = 0;

  for (const b of boat.blocks) {
    maxHpSum += b.maxHp;
    if (b.detached) continue;
    intactCount++;
    hpSum += b.hp;
    const def = PARTS[b.partId];
    if (def.waterCapacity > 0) {
      floodSum += b.floodWater;
      floodCapCount++;
    }
    if (def.buoyancy >= 1.4) buoyantHullsLeft++;
    heatSum += b.temperature;
    iceSum += b.iceMass;
    if (b.onFire) burning++;
    if (b.breached) breached++;
  }

  boat.avgFlood = floodCapCount > 0 ? floodSum / floodCapCount : 0;
  boat.avgHeat = intactCount > 0 ? heatSum / intactCount : 0;
  boat.totalIceMass = iceSum;
  boat.burningCount = burning;
  boat.breachedCount = breached;
  boat.intactRatio = boat.blocks.length > 0 ? intactCount / boat.blocks.length : 0;
  boat.hullHpRatio = maxHpSum > 0 ? hpSum / maxHpSum : 0;

  if (!anySubmerged) boat.airTime += dt;
  else boat.airTime = 0;

  if (!isHarbor && boat.launchGraceTimer <= 0 && ocean.calmFactor < 0.7) {
    // Capsized: inverted beyond 115 degrees continuously for 5+ seconds
    if (Math.abs(boat.angle) > CAPSIZE_ANGLE_RAD && anySubmerged) {
      boat.capsizeTimer += dt;
    } else {
      boat.capsizeTimer = Math.max(0, boat.capsizeTimer - dt * 2.2);
    }

    // Sunk: CoM deeply submerged > 2.5 block heights below LOCAL wave surface continuously for 4+ seconds!
    const localWaveY = ocean.getWaveHeight(boat.x);
    if (boat.y > localWaveY + BLOCK_SIZE * 2.5) {
      boat.sunkTimer += dt;
    } else {
      boat.sunkTimer = Math.max(0, boat.sunkTimer - dt * 2.5);
    }

    // Destroyed: zero buoyant hull blocks remaining
    if (buoyantHullsLeft === 0) {
      boat.noBuoyancyTimer += dt;
    } else {
      boat.noBuoyancyTimer = Math.max(0, boat.noBuoyancyTimer - dt * 2.0);
    }
  } else {
    boat.capsizeTimer = 0;
    boat.sunkTimer = 0;
    boat.noBuoyancyTimer = 0;
  }

  updateBlockWorldPositions(boat);
  stepSecondaryDecor(boat, ocean, dt, particles, audio, lookTarget, false);
  return chunksLostThisStep;
}

function stepSeaAnchor(
  boat: BoatState,
  anchorBlock: BlockRuntimeState,
  ocean: OceanEngine,
  dt: number,
  addForce: (fx: number, fy: number, tau: number) => void
): void {
  const rope = boat.anchorRope;
  const segLen = 17;
  rope[0].x = anchorBlock.wx;
  rope[0].y = anchorBlock.wy;

  for (let i = 1; i < rope.length; i++) {
    const n = rope[i];
    const vx = (n.x - n.ox) * 0.92;
    const vy = (n.y - n.oy) * 0.92;
    n.ox = n.x;
    n.oy = n.y;
    const sample = ocean.sampleAt(n.x, n.y);
    const inWater = n.y > sample.height;
    const sinkForce = inWater ? 95 : 420;
    n.x += vx + (inWater ? (sample.vx - vx / Math.max(dt, 0.001)) * 0.02 : 0);
    n.y += vy + sinkForce * dt * dt;
  }

  for (let iter = 0; iter < 4; iter++) {
    rope[0].x = anchorBlock.wx;
    rope[0].y = anchorBlock.wy;
    for (let i = 1; i < rope.length; i++) {
      const a = rope[i - 1];
      const b = rope[i];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy) || 0.001;
      const diff = (d - segLen) / d;
      if (i === 1) {
        b.x -= dx * diff;
        b.y -= dy * diff;
      } else {
        a.x += dx * diff * 0.5;
        a.y += dy * diff * 0.5;
        b.x -= dx * diff * 0.5;
        b.y -= dy * diff * 0.5;
      }
    }
  }

  const tip = rope[rope.length - 1];
  const tipSample = ocean.sampleAt(tip.x, tip.y);
  if (tip.y > tipSample.height - 10) {
    const dx = tip.x - anchorBlock.wx;
    const dy = tip.y - anchorBlock.wy;
    const dist = Math.hypot(dx, dy) || 1;
    const maxLen = segLen * (rope.length - 1);
    const tension = clamp((dist - maxLen * 0.72) / (maxLen * 0.28), 0, 1.4);

    const relVx = boat.vx - tipSample.vx;
    const dragFx = -relVx * 6.5 + (dx / dist) * tension * 280;
    const dragFy = (dy / dist) * tension * 120;
    const cos = Math.cos(boat.angle);
    const sin = Math.sin(boat.angle);
    const rwx = anchorBlock.rx * cos - anchorBlock.ry * sin;
    const rwy = anchorBlock.rx * sin + anchorBlock.ry * cos;
    const tau = (rwx * dragFy - rwy * dragFx) * 0.35 - boat.omega * 3600;
    addForce(dragFx, dragFy, tau);
  }
}

function stepSecondaryDecor(
  boat: BoatState,
  ocean: OceanEngine,
  dt: number,
  particles: ParticleEmitter,
  audio: BoatAudioEvents,
  lookTarget: { x: number; y: number } | null,
  calmDock: boolean
): void {
  const cos = Math.cos(boat.angle);
  const sin = Math.sin(boat.angle);

  for (const b of boat.blocks) {
    if (b.detached) continue;

    if (b.partId === 'ships_bell') {
      b.chimeCooldown = Math.max(0, b.chimeCooldown - dt);
      const targetAngle = -boat.angle;
      const prevRel = b.pendulumAngle;
      const accel = (targetAngle - b.pendulumAngle) * 26 - boat.omega * 3.8 - b.pendulumVel * 2.1;
      b.pendulumVel += accel * dt;
      b.pendulumAngle = clamp(b.pendulumAngle + b.pendulumVel * dt, -1.2, 1.2);
      if (
        !calmDock &&
        b.chimeCooldown <= 0 &&
        Math.abs(b.pendulumVel) > 0.75 &&
        Math.sign(prevRel) !== Math.sign(b.pendulumAngle)
      ) {
        b.chimeCooldown = 0.55 + Math.random() * 0.4;
        if (audio.onChime) {
          audio.onChime(clamp(Math.abs(b.pendulumVel) * 0.35, 0.15, 0.9), 0.9 + (b.gx % 4) * 0.12);
        }
      }
    }

    if (b.partId === 'brass_lantern') {
      const accel = (-boat.angle - b.pendulumAngle) * 18 - boat.omega * 2.5 - b.pendulumVel * 2.6;
      b.pendulumVel += accel * dt;
      b.pendulumAngle = clamp(b.pendulumAngle + b.pendulumVel * dt, -1.0, 1.0);
    }

    if (b.partId === 'windsock' && b.verlet.length > 0) {
      const tipLocal = transformPartVector(0, -14, b.rotation, b.flipX, b.flipY);
      const mastTopX = b.wx + tipLocal.x * cos - tipLocal.y * sin;
      const mastTopY = b.wy + tipLocal.x * sin + tipLocal.y * cos;
      const seg = 8.5;
      b.verlet[0].x = mastTopX;
      b.verlet[0].y = mastTopY;
      const air = ocean.sampleAirForce(mastTopX, mastTopY);
      const flutter = Math.sin(ocean.time * 14 + b.gx) * (25 + Math.abs(ocean.windX) * 0.5);
      for (let i = 1; i < b.verlet.length; i++) {
        const n = b.verlet[i];
        const vx = (n.x - n.ox) * 0.85;
        const vy = (n.y - n.oy) * 0.85;
        n.ox = n.x;
        n.oy = n.y;
        const wxForce = (ocean.windX - boat.vx * 0.45) * 14 + air.fx * 1.4;
        const wyForce = 65 + flutter + air.fy * 0.8;
        n.x += vx + wxForce * dt * dt;
        n.y += vy + wyForce * dt * dt;
      }
      for (let iter = 0; iter < 3; iter++) {
        b.verlet[0].x = mastTopX;
        b.verlet[0].y = mastTopY;
        for (let i = 1; i < b.verlet.length; i++) {
          const prev = b.verlet[i - 1];
          const curr = b.verlet[i];
          const dx = curr.x - prev.x;
          const dy = curr.y - prev.y;
          const d = Math.hypot(dx, dy) || 0.001;
          const diff = (d - seg) / d;
          curr.x -= dx * diff;
          curr.y -= dy * diff;
        }
      }
    }

    if (b.partId === 'tea_chimney') {
      if (Math.random() < dt * 2.4) {
        const spoutLocal = transformPartVector(0, -15, b.rotation, b.flipX, b.flipY);
        const topX = b.wx + spoutLocal.x * cos - spoutLocal.y * sin;
        const topY = b.wy + spoutLocal.x * sin + spoutLocal.y * cos;
        particles.spawnSteam(topX, topY, ocean.windX * 0.45 + boat.vx * 0.2, -40, true);
      }
    }

    if (b.partId === 'mascot_perch') {
      const sample = ocean.sampleAt(b.wx, b.wy);
      const waveClose = b.wy > sample.height - 26 || b.submerged > 0.05;
      b.mascotDuck = lerp(b.mascotDuck, waveClose ? 1 : 0, clamp(dt * 8, 0, 1));
      if (lookTarget) {
        const ang = Math.atan2(lookTarget.y - b.wy, lookTarget.x - b.wx);
        b.mascotLookAngle = lerp(b.mascotLookAngle, clamp(ang, -1.2, 1.2), clamp(dt * 5, 0, 1));
      } else {
        b.mascotLookAngle = lerp(b.mascotLookAngle, Math.sin(ocean.time * 0.9) * 0.25, clamp(dt * 3, 0, 1));
      }
    }
  }
}
