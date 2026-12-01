import { Blueprint, GridBlock, PartRotation, SaveData } from '../types';
import { STARTER_UNLOCKED_PARTS } from '../data/parts';
import { createStarterBoat, PAINT_PALETTES } from '../data/palettes';

const STORAGE_KEY = 'tidecraft_save_v1';

function normalizeRotation(r: unknown): PartRotation {
  if (r === 90 || r === 180 || r === 270) return r;
  return 0;
}

/**
 * Automatically migrates older v1 saved blocks lacking rotation/flipX/flipY fields.
 */
export function migrateGridBlock(raw: Partial<GridBlock> & { gx: number; gy: number; partId: GridBlock['partId'] }): GridBlock {
  return {
    gx: raw.gx,
    gy: raw.gy,
    partId: raw.partId,
    rotation: normalizeRotation(raw.rotation),
    flipX: Boolean(raw.flipX),
    flipY: Boolean(raw.flipY),
    variant: raw.variant,
  };
}

export function createDefaultSave(): SaveData {
  const gridCols = 9;
  const gridRows = 6;
  return {
    salvage: 140,
    unlockedParts: [...STARTER_UNLOCKED_PARTS],
    newlyUnlockedParts: [],
    completedDisasters: [],
    gridCols,
    gridRows,
    maxParts: 20,
    selectedPaletteId: PAINT_PALETTES[0].id,
    mascotType: 'cat',
    currentBlocks: createStarterBoat(gridCols, gridRows),
    blueprints: [],
    onboarding: {
      customized: false,
      testedFloat: false,
      launched: false,
      dismissed: false,
    },
    stats: {
      voyagesCompleted: 0,
      cratesCollected: 0,
      totalDistance: 0,
      bestSurvivalTime: 0,
    },
    audio: {
      volume: 0.65,
      muted: false,
    },
  };
}

export function loadSaveData(): SaveData {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultSave();
    const parsed = JSON.parse(raw) as Partial<SaveData>;
    const def = createDefaultSave();

    const migratedCurrent: GridBlock[] =
      Array.isArray(parsed.currentBlocks) && parsed.currentBlocks.length > 0
        ? parsed.currentBlocks.map((b) => migrateGridBlock(b))
        : def.currentBlocks;

    const migratedBlueprints: Blueprint[] = Array.isArray(parsed.blueprints)
      ? parsed.blueprints.map((bp) => ({
          ...bp,
          blocks: Array.isArray(bp.blocks) ? bp.blocks.map((b) => migrateGridBlock(b)) : [],
        }))
      : [];

    return {
      ...def,
      ...parsed,
      unlockedParts: Array.isArray(parsed.unlockedParts)
        ? Array.from(new Set([...STARTER_UNLOCKED_PARTS, ...parsed.unlockedParts]))
        : def.unlockedParts,
      newlyUnlockedParts: Array.isArray(parsed.newlyUnlockedParts) ? parsed.newlyUnlockedParts : [],
      completedDisasters: Array.isArray(parsed.completedDisasters) ? parsed.completedDisasters : [],
      currentBlocks: migratedCurrent,
      blueprints: migratedBlueprints,
      onboarding: { ...def.onboarding, ...(parsed.onboarding ?? {}) },
      stats: { ...def.stats, ...(parsed.stats ?? {}) },
      audio: { ...def.audio, ...(parsed.audio ?? {}) },
    };
  } catch {
    return createDefaultSave();
  }
}

export function writeSaveData(data: SaveData): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function cloneBlocks(blocks: GridBlock[]): GridBlock[] {
  return blocks.map((b) => migrateGridBlock(b));
}

export interface DrydockUpgrade {
  id: string;
  label: string;
  desc: string;
  cost: number;
  cols: number;
  rows: number;
  maxParts: number;
}

export const DRYDOCK_UPGRADES: DrydockUpgrade[] = [
  {
    id: 'dock_tier_2',
    label: 'Expand Drydock (11×7 · 34 Parts)',
    desc: 'Wider slipway for twin-keel schooners, pontoons & survival tech.',
    cost: 160,
    cols: 11,
    rows: 7,
    maxParts: 34,
  },
  {
    id: 'dock_tier_3',
    label: 'Grand Shipyard (13×8 · 56 Parts)',
    desc: 'Full master shipwright grid for massive ocean-going vessels.',
    cost: 340,
    cols: 13,
    rows: 8,
    maxParts: 56,
  },
];
