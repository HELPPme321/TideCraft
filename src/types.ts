export type PartCategory =
  | 'hull'
  | 'hydro'
  | 'propulsion'
  | 'survival'
  | 'cozy';

export type PartId =
  | 'timber_hull'
  | 'cork_pontoon'
  | 'steel_hull'
  | 'obsidian_hull'
  | 'air_bumper'
  | 'iron_keel'
  | 'wave_bow'
  | 'icebreaker_bow'
  | 'hydrofoil'
  | 'sea_anchor'
  | 'canvas_sail'
  | 'flettner_rotor'
  | 'steam_propeller'
  | 'water_jet'
  | 'sealed_cabin'
  | 'bilge_pump'
  | 'deck_sprinkler'
  | 'steam_heater'
  | 'lightning_rod'
  | 'gyro_stabilizer'
  | 'salvage_net'
  | 'brass_lantern'
  | 'ships_bell'
  | 'windsock'
  | 'tea_chimney'
  | 'mascot_perch';

export type DisasterId =
  | 'gentle_squall'
  | 'monsoon_gale'
  | 'super_typhoon'
  | 'tsunami_surge'
  | 'ocean_fire'
  | 'abyssal_maelstrom'
  | 'glacial_drift'
  | 'starfall_sea'
  | 'waterspout_corridor'
  | 'blood_moon_tide'
  | 'leviathan_wake'
  | 'zen_mixer';

export type GameMode = 'harbor' | 'departing' | 'sailing' | 'sunrise' | 'capsize';

export type MascotType = 'cat' | 'seagull';

export type PartRotation = 0 | 90 | 180 | 270;

export type PartMaterialKind = 'wood' | 'steel' | 'obsidian' | 'cork' | 'rubber' | 'glass';

export type PartFacingHint = 'right' | 'up' | 'down' | 'none';

export interface PartTransform {
  rotation: PartRotation;
  flipX: boolean;
  flipY: boolean;
}

export interface PartDefinition {
  id: PartId;
  name: string;
  shortName: string;
  category: PartCategory;
  description: string;
  cost: number;
  unlockCost: number; // 0 = unlocked from start
  unlockTier: number;
  mass: number;
  buoyancy: number;
  dragX: number;
  dragY: number;
  maxHp: number;
  weldStrength: number; // 0.3..1.0 structural weld durability between adjacent blocks
  materialKind: PartMaterialKind;
  canRotate: boolean;
  canFlipX: boolean;
  canFlipY: boolean;
  defaultFacing: PartFacingHint;
  fireproof: boolean;
  flammable: boolean;
  fireResistance: number;
  impactResistance: number;
  bounciness: number;
  iceResistance: number;
  sealsBelow: boolean;
  waterCapacity: number;
  windArea: number;
  thrust: number;
  hydrofoilLift: number;
  gyroDamping: number;
  bilgeRate: number;
  sprinklerRadius: number;
  heaterRadius: number;
  salvageBonus: number;
  lightRadius: number;
  badgeText: string;
  bestUsedFor: string;
}

export interface GridBlock {
  gx: number;
  gy: number;
  partId: PartId;
  rotation: PartRotation;
  flipX: boolean;
  flipY: boolean;
  variant?: number;
}

export interface VerletNode {
  x: number;
  y: number;
  ox: number;
  oy: number;
  pinned?: boolean;
}

export interface BlockRuntimeState {
  gx: number;
  gy: number;
  partId: PartId;
  rotation: PartRotation;
  flipX: boolean;
  flipY: boolean;
  variant: number;
  hp: number;
  maxHp: number;
  stress: number;        // 0..1 structural load & creak audio
  scorch: number;        // 0..1 heat/char visual wear
  dent: number;          // 0..1 impact deformation wear
  breached: boolean;     // damaged below waterline sprays leaks & accelerates flooding
  temperature: number;   // 0 = ambient, >1.0 = ignites if flammable
  onFire: boolean;
  fireIntensity: number; // 0..1
  iceMass: number;       // 0..1.5 added mass on top-exposed blocks
  floodWater: number;    // 0..1 internal flood fraction
  submerged: number;     // 0..1 current submerged fraction
  impactCooldown: number; // seconds until next slam damage can trigger
  detached: boolean;
  // Secondary animation/physics state
  rotorAngle: number;
  pendulumAngle: number;
  pendulumVel: number;
  chimeCooldown: number;
  sprinklerActive: boolean;
  mascotDuck: number;
  mascotLookAngle: number;
  verlet: VerletNode[];
  // World-space cached center
  wx: number;
  wy: number;
  // Local offset from CoM
  rx: number;
  ry: number;
}

export interface WreckChunkBlock {
  rx: number; // offset from chunk CoM
  ry: number;
  partId: PartId;
  rotation: PartRotation;
  flipX: boolean;
  flipY: boolean;
  hp: number;
  maxHp: number;
  scorch: number;
  dent: number;
  breached: boolean;
  onFire: boolean;
  mass: number;
  buoyancy: number;
  floodWater: number;
  wx: number;
  wy: number;
  submerged: number;
}

export interface FloatingWreckChunk {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  omega: number;
  totalMass: number;
  inertia: number;
  blocks: WreckChunkBlock[];
  life: number;
  maxLife: number;
  wasAirborne: boolean;
}

export interface BoatState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  omega: number;
  totalMass: number;
  inertia: number;
  comLocalX: number;
  comLocalY: number;
  cobWorldX: number;
  cobWorldY: number;
  totalBuoyancyForce: number;
  blocks: BlockRuntimeState[];
  throttle: number;
  boosterCharge: number;
  boosterActiveTimer: number;
  sprinklerEnabled: boolean;
  seaAnchorDeployed: boolean;
  capacitorCharge: number;
  capacitorSurgeTimer: number;
  anchorRope: VerletNode[];
  avgFlood: number;
  avgHeat: number;
  totalIceMass: number;
  intactRatio: number;
  hullHpRatio: number;
  burningCount: number;
  breachedCount: number;
  capsizeTimer: number;
  sunkTimer: number;
  noBuoyancyTimer: number;
  launchGraceTimer: number; // 2.5s soft grace period on launch/departure
  buoyancyRatio: number;    // live total reserve lift / total mass
  distanceTraveled: number;
  maxWaveHeightSeen: number;
  airTime: number;
  lightningFlash: number;
}

export interface WaveComponent {
  amplitude: number;
  wavelength: number;
  speed: number;
  phase: number;
  steepness: number;
}

export type PostStormSky = 'sunrise' | 'starry' | 'aurora';

export interface DisasterPalette {
  skyTop: string;
  skyMid: string;
  skyHorizon: string;
  cloudColor: string;
  cloudHighlight: string;
  waterSurface: string;
  waterMid: string;
  waterDeep: string;
  foamColor: string;
  fogColor: string;
  fogAlpha: number;
  sunOrMoonColor: string;
  accentGlow: string;
  ambientLight: number;
  starsAlpha: number;
  auroraAlpha: number;
}

export type DifficultyTag = 'Calm' | 'Moderate' | 'Hard' | 'Wild' | 'Mythic';

export interface DisasterDefinition {
  id: DisasterId;
  name: string;
  subtitle: string;
  description: string;
  difficulty: number;
  difficultyTag: DifficultyTag;
  recommendedParts: PartId[];
  duration: number;
  rewardBase: number;
  unlockRequirement: number;
  icon: string;
  postStormSky: PostStormSky;
  palette: DisasterPalette;
  waves: WaveComponent[];
  windBase: number;
  windGust: number;
  rainIntensity: number;
  snowIntensity: number;
  lightningRate: number;
  hasEyeOfStorm?: boolean;
  hasTsunami?: boolean;
  hasOceanFire?: boolean;
  hasMaelstrom?: boolean;
  hasIcebergs?: boolean;
  hasFreezingSpray?: boolean;
  hasMeteors?: boolean;
  hasWaterspouts?: boolean;
  hasBloodMoonGravity?: boolean;
  hasLeviathan?: boolean;
  isZenMixer?: boolean;
}

export interface PaintPalette {
  id: string;
  name: string;
  woodPrimary: string;
  woodSecondary: string;
  woodTrim: string;
  steelPrimary: string;
  steelAccent: string;
  sailColor: string;
  sailStripe: string;
  cabinRoof: string;
  flagColor: string;
}

export interface Blueprint {
  id: string;
  name: string;
  paletteId: string;
  blocks: GridBlock[];
  createdAt: number;
}

export interface OnboardingState {
  customized: boolean;
  testedFloat: boolean;
  launched: boolean;
  dismissed: boolean;
}

export interface SaveData {
  salvage: number;
  unlockedParts: PartId[];
  newlyUnlockedParts: PartId[];
  completedDisasters: DisasterId[];
  gridCols: number;
  gridRows: number;
  maxParts: number;
  selectedPaletteId: string;
  mascotType: MascotType;
  currentBlocks: GridBlock[];
  blueprints: Blueprint[];
  onboarding: OnboardingState;
  stats: {
    voyagesCompleted: number;
    cratesCollected: number;
    totalDistance: number;
    bestSurvivalTime: number;
  };
  audio: {
    volume: number;
    muted: boolean;
  };
}

export interface FloatingCrate {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  omega: number;
  kind: 'standard' | 'rare' | 'relic' | 'driftwood';
  value: number;
  collected: boolean;
  beingReeled: boolean;
  reelProgress: number;
  glowPhase: number;
}

export interface Iceberg {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  omega: number;
  radius: number;
  hp: number;
  maxHp: number;
  vertices: { x: number; y: number }[];
  shattered: boolean;
}

export interface FireSlick {
  x: number;
  width: number;
  intensity: number;
  age: number;
  maxAge: number;
  seed: number;
}

export interface BubblePlume {
  x: number;
  width: number;
  strength: number;
  phase: number;
  life: number;
  maxLife: number;
}

export interface MaelstromField {
  x: number;
  radius: number;
  depth: number;
  swirlStrength: number;
  vx: number;
  phase: number;
}

export interface Waterspout {
  x: number;
  radius: number;
  liftStrength: number;
  vx: number;
  phase: number;
  height: number;
}

export interface Meteor {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  trail: { x: number; y: number }[];
  impacted: boolean;
  color: string;
}

export interface LightningBolt {
  points: { x: number; y: number }[];
  alpha: number;
  capturedByRod: boolean;
}

export interface LeviathanState {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  phase: number;
  segments: { x: number; y: number; r: number }[];
  breachTimer: number;
  glowIntensity: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  life: number;
  maxLife: number;
  color: string;
  kind:
    | 'splash'
    | 'foam'
    | 'fire'
    | 'ember'
    | 'steam'
    | 'smoke'
    | 'rain'
    | 'snow'
    | 'spark'
    | 'ring'
    | 'iceShard'
    | 'bio'
    | 'splinter'
    | 'rivet'
    | 'cork'
    | 'glass';
  gravity: number;
  angle?: number;
  omega?: number;
}

export interface EngineeringMetrics {
  totalMass: number;
  totalBuoyancy: number;
  buoyancyRatio: number;
  comX: number;
  comY: number;
  cobX: number;
  cobY: number;
  stabilityScore: number;
  stabilityLabel: string;
  readinessStatus: 'ready' | 'warn' | 'danger';
  readinessText: string;
  isConnected: boolean;
  hasPropulsion: boolean;
  fireReadiness: number;
  iceReadiness: number;
  windReadiness: number;
  salvageBonus: number;
  partCount: number;
  totalCost: number;
}

export interface VoyageSummary {
  victory: boolean;
  lossReason?: string;
  disasterName: string;
  timeSurvived: number;
  duration: number;
  cratesCollected: number;
  crateSalvage: number;
  baseSalvage: number;
  intactBonus: number;
  cozyBonus: number;
  totalSalvage: number;
  intactPercent: number;
  chunksLost: number;
  newlyUnlockedDisasters: string[];
}
