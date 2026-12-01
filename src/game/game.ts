import {
  BoatState,
  DisasterDefinition,
  DisasterId,
  EngineeringMetrics,
  GameMode,
  GridBlock,
  PaintPalette,
  PartId,
  PartRotation,
  SaveData,
  VoyageSummary,
} from '../types';
import { BLOCK_SIZE, PARTS } from '../data/parts';
import {
  buildMixedDisaster,
  CustomMixConfig,
  DEFAULT_MIX_CONFIG,
  DISASTER_LIST,
  DISASTERS,
} from '../data/disasters';
import { createStarterBoat, PAINT_PALETTES } from '../data/palettes';
import { OceanEngine } from '../engine/ocean';
import {
  computeEngineeringMetrics,
  createBoatFromBlocks,
  settleBoatAtEquilibrium,
  stepBoatPhysics,
} from '../engine/boat';
import { WorldEntities } from '../engine/entities';
import { SoundscapeEngine } from '../engine/audio';
import { GameRenderer } from '../render/renderer';
import {
  cloneBlocks,
  DRYDOCK_UPGRADES,
  loadSaveData,
  writeSaveData,
} from './storage';
import { clamp, lerp } from '../utils/math';

const PHYSICS_SUBSTEPS = 6; // >= 6 physics substeps per 60Hz frame
const FIXED_STEP_DT = 1 / (60 * PHYSICS_SUBSTEPS); // 1/360s

export interface GameListener {
  onStateChanged: () => void;
  onVoyageSummary: (summary: VoyageSummary) => void;
  onToast: (message: string) => void;
}

export class TidecraftGame {
  public canvas: HTMLCanvasElement;
  public ctx: CanvasRenderingContext2D;

  public save: SaveData;
  public ocean = new OceanEngine();
  public entities = new WorldEntities();
  public audio = new SoundscapeEngine();
  public renderer = new GameRenderer();

  public mode: GameMode = 'harbor';
  public boat: BoatState;
  public metrics: EngineeringMetrics;

  // Drydock editing & transform state
  public selectedPart: PartId = 'timber_hull';
  public placementRotation: PartRotation = 0;
  public placementFlipX = false;
  public placementFlipY = false;
  public drydockCalm = true;
  public showEngineeringOverlay = true;
  public hoverCell: { gx: number; gy: number } | null = null;
  private isPointerDown = false;
  private pointerButton = 0;
  private lastPaintedKey = '';

  // Undo / Redo stacks
  private undoStack: GridBlock[][] = [];
  private redoStack: GridBlock[][] = [];

  // Sailing, Departure & Disaster state
  public selectedDisasterId: DisasterId = 'gentle_squall';
  public activeDisaster: DisasterDefinition = DISASTERS.gentle_squall;
  public customMix: CustomMixConfig = { ...DEFAULT_MIX_CONFIG };
  public paused = false;
  public voyageTime = 0;
  public departureElapsed = 0;
  public harborPresence = 1.0; // 1 in harbor, fades smoothly as boat sails out past breakwater
  public sunriseTriggered = false;
  public chunksLost = 0;
  public voyageSummary: VoyageSummary | null = null;
  public statusBanner = '';
  private statusBannerTimer = 0;
  // Non-spammy contextual sailing tip toasts (max 1 every 12s)
  private tipCooldown = 0;
  private shownTipsThisVoyage = new Set<string>();

  private keys = new Set<string>();
  private accumulator = 0;
  private lastFrameTime = 0;
  private rafId = 0;
  private listener: GameListener;

  constructor(canvas: HTMLCanvasElement, listener: GameListener) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;
    this.listener = listener;

    this.save = loadSaveData();
    this.audio.setVolume(this.save.audio.volume);
    this.audio.setMuted(this.save.audio.muted);

    this.ocean.resetForHarbor(0);
    this.metrics = computeEngineeringMetrics(this.save.currentBlocks);
    this.boat = this.buildHarborBoat();

    this.bindInput();
    this.handleResize();
    window.addEventListener('resize', this.handleResize);
  }

  public start(): void {
    this.lastFrameTime = performance.now();
    const loop = (now: number) => {
      const rawDt = (now - this.lastFrameTime) / 1000;
      this.lastFrameTime = now;
      const frameDt = clamp(rawDt, 0, 0.05);
      this.tick(frameDt);
      this.draw();
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  public destroy(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
  }

  public getPalette(): PaintPalette {
    return PAINT_PALETTES.find((p) => p.id === this.save.selectedPaletteId) ?? PAINT_PALETTES[0];
  }

  public getGridOrigin(): { ox: number; oy: number } {
    const gw = this.save.gridCols * BLOCK_SIZE;
    const waterlineRow = Math.floor(this.save.gridRows / 2) + 1;
    return {
      ox: -gw * 0.5,
      oy: -(waterlineRow + 0.5) * BLOCK_SIZE,
    };
  }

  private buildHarborBoat(): BoatState {
    const { ox, oy } = this.getGridOrigin();
    const blocks = this.save.currentBlocks;
    const boat = createBoatFromBlocks(blocks, 0, -10);
    boat.x = ox + boat.comLocalX;
    boat.y = oy + boat.comLocalY;
    return boat;
  }

  private handleResize = (): void => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width * dpr));
    const h = Math.max(1, Math.floor(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  };

  private bindInput(): void {
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    this.canvas.addEventListener('pointerdown', (e) => {
      this.audio.unlock();
      if (this.mode !== 'harbor') return;
      this.isPointerDown = true;
      this.pointerButton = e.button;
      this.lastPaintedKey = '';
      this.updateHoverFromEvent(e);
      if (this.hoverCell) {
        this.applyDrydockEdit(this.hoverCell.gx, this.hoverCell.gy, e.button === 2);
      }
    });

    window.addEventListener('pointermove', (e) => {
      if (this.mode !== 'harbor') return;
      this.updateHoverFromEvent(e);
      if (this.isPointerDown && this.hoverCell) {
        this.applyDrydockEdit(this.hoverCell.gx, this.hoverCell.gy, this.pointerButton === 2);
      }
    });

    window.addEventListener('pointerup', () => {
      this.isPointerDown = false;
      this.lastPaintedKey = '';
    });

    window.addEventListener('keydown', (e) => {
      this.audio.unlock();
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const code = e.code;
      this.keys.add(code);

      if (this.mode === 'harbor') {
        if ((e.ctrlKey || e.metaKey) && code === 'KeyZ') {
          e.preventDefault();
          if (e.shiftKey) this.redo();
          else this.undo();
        } else if ((e.ctrlKey || e.metaKey) && code === 'KeyY') {
          e.preventDefault();
          this.redo();
        } else if (code === 'KeyR') {
          e.preventDefault();
          this.rotateActiveOrHovered(e.shiftKey);
        } else if (code === 'KeyX') {
          e.preventDefault();
          this.flipActiveOrHovered('x');
        } else if (code === 'KeyY') {
          e.preventDefault();
          this.flipActiveOrHovered('y');
        } else if (code === 'KeyO') {
          this.toggleEngineeringOverlay();
        } else if (code === 'KeyF') {
          this.toggleDrydockFloat();
        }
      } else if (this.mode === 'sailing' || this.mode === 'sunrise' || this.mode === 'departing') {
        if (this.paused) return;
        if (code === 'Space') {
          e.preventDefault();
          this.triggerBooster();
        } else if (code === 'KeyE') {
          this.toggleSprinkler();
        } else if (code === 'KeyS' || code === 'KeyQ') {
          this.toggleSeaAnchor();
        } else if (code === 'KeyO') {
          this.toggleEngineeringOverlay();
        }
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });
  }

  private updateHoverFromEvent(e: PointerEvent): void {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = this.canvas.width / Math.max(rect.width, 1);
    const sx = (e.clientX - rect.left) * dpr;
    const sy = (e.clientY - rect.top) * dpr;
    const world = this.renderer.screenToWorld(sx, sy, this.canvas.width, this.canvas.height);
    const { ox, oy } = this.getGridOrigin();
    const gx = Math.floor((world.x - ox) / BLOCK_SIZE);
    const gy = Math.floor((world.y - oy) / BLOCK_SIZE);
    if (gx >= 0 && gx < this.save.gridCols && gy >= 0 && gy < this.save.gridRows) {
      this.hoverCell = { gx, gy };
    } else {
      this.hoverCell = null;
    }
  }

  private pushUndoSnapshot(): void {
    this.undoStack.push(cloneBlocks(this.save.currentBlocks));
    if (this.undoStack.length > 40) this.undoStack.shift();
    this.redoStack = [];
  }

  // === Part & Accessory Rotation / Flipping ===
  private nextRotation(curr: PartRotation, ccw: boolean): PartRotation {
    const steps: PartRotation[] = [0, 90, 180, 270];
    const idx = steps.indexOf(curr);
    return steps[(idx + (ccw ? 3 : 1)) % 4];
  }

  /**
   * If hovering an already-placed block on the grid, re-orients it IN PLACE!
   * Otherwise rotates the active placement brush.
   */
  public rotateActiveOrHovered(ccw = false, brushOnly = false): void {
    this.audio.unlock();
    if (!brushOnly && this.hoverCell) {
      const existing = this.save.currentBlocks.find(
        (b) => b.gx === this.hoverCell!.gx && b.gy === this.hoverCell!.gy
      );
      if (existing) {
        const def = PARTS[existing.partId];
        if (!def.canRotate) {
          this.listener.onToast(`${def.shortName} stays upright — use Flip H (X) to mirror!`);
          return;
        }
        this.pushUndoSnapshot();
        existing.rotation = this.nextRotation(existing.rotation, ccw);
        this.audio.playDrydockNote(false);
        this.onBlocksModified();
        return;
      }
    }

    const def = PARTS[this.selectedPart];
    if (!def.canRotate) {
      this.listener.onToast(`${def.shortName} stays upright — use Flip H (X) to mirror!`);
      return;
    }
    this.placementRotation = this.nextRotation(this.placementRotation, ccw);
    this.audio.playDrydockNote(false);
    this.listener.onStateChanged();
  }

  public flipActiveOrHovered(axis: 'x' | 'y', brushOnly = false): void {
    this.audio.unlock();
    if (!brushOnly && this.hoverCell) {
      const existing = this.save.currentBlocks.find(
        (b) => b.gx === this.hoverCell!.gx && b.gy === this.hoverCell!.gy
      );
      if (existing) {
        const def = PARTS[existing.partId];
        if (axis === 'x' && !def.canFlipX) return;
        if (axis === 'y' && !def.canFlipY) {
          this.listener.onToast(`${def.shortName} cannot flip upside-down.`);
          return;
        }
        this.pushUndoSnapshot();
        if (axis === 'x') existing.flipX = !existing.flipX;
        else existing.flipY = !existing.flipY;
        this.audio.playDrydockNote(false);
        this.onBlocksModified();
        return;
      }
    }

    const def = PARTS[this.selectedPart];
    if (axis === 'x') {
      if (!def.canFlipX) return;
      this.placementFlipX = !this.placementFlipX;
    } else {
      if (!def.canFlipY) {
        this.listener.onToast(`${def.shortName} cannot flip upside-down.`);
        return;
      }
      this.placementFlipY = !this.placementFlipY;
    }
    this.audio.playDrydockNote(false);
    this.listener.onStateChanged();
  }

  private applyDrydockEdit(gx: number, gy: number, isRemove: boolean): void {
    const key = `${gx},${gy},${isRemove ? 'r' : this.selectedPart},${this.placementRotation},${this.placementFlipX},${this.placementFlipY}`;
    if (key === this.lastPaintedKey) return;
    this.lastPaintedKey = key;

    const existingIdx = this.save.currentBlocks.findIndex((b) => b.gx === gx && b.gy === gy);

    if (isRemove) {
      if (existingIdx === -1) return;
      this.pushUndoSnapshot();
      this.save.currentBlocks.splice(existingIdx, 1);
      this.audio.playDrydockNote(true);
      this.onBlocksModified();
      return;
    }

    if (!this.save.unlockedParts.includes(this.selectedPart)) {
      this.listener.onToast('Unlock this part first in the dock!');
      return;
    }

    const def = PARTS[this.selectedPart];
    const rot: PartRotation = def.canRotate ? this.placementRotation : 0;
    const fx = def.canFlipX ? this.placementFlipX : false;
    const fy = def.canFlipY ? this.placementFlipY : false;

    if (existingIdx !== -1) {
      const curr = this.save.currentBlocks[existingIdx];
      if (curr.partId === this.selectedPart && curr.rotation === rot && curr.flipX === fx && curr.flipY === fy) {
        return;
      }
    }

    if (existingIdx === -1 && this.save.currentBlocks.length >= this.save.maxParts) {
      this.listener.onToast(`Part limit (${this.save.maxParts}) reached! Expand Drydock to build bigger.`);
      return;
    }

    this.pushUndoSnapshot();
    if (existingIdx !== -1) {
      this.save.currentBlocks[existingIdx] = { gx, gy, partId: this.selectedPart, rotation: rot, flipX: fx, flipY: fy };
    } else {
      this.save.currentBlocks.push({ gx, gy, partId: this.selectedPart, rotation: rot, flipX: fx, flipY: fy });
    }
    this.audio.playDrydockNote(false);
    this.onBlocksModified();
  }

  private onBlocksModified(markCustomized = true): void {
    if (markCustomized && !this.save.onboarding.customized) {
      this.save.onboarding.customized = true;
    }
    this.metrics = computeEngineeringMetrics(this.save.currentBlocks);
    this.boat = this.buildHarborBoat();
    writeSaveData(this.save);
    this.listener.onStateChanged();
  }

  public setPaused(p: boolean): void {
    this.paused = p;
  }

  public dismissOnboarding(): void {
    this.save.onboarding.dismissed = true;
    writeSaveData(this.save);
    this.listener.onStateChanged();
  }

  public replayOnboardingTips(): void {
    this.save.onboarding = {
      customized: false,
      testedFloat: false,
      launched: false,
      dismissed: false,
    };
    writeSaveData(this.save);
    this.listener.onToast('Quick-Start Tips re-enabled in Harbor!');
    this.listener.onStateChanged();
  }

  // === Public Drydock Actions ===
  public selectPart(partId: PartId): void {
    this.audio.unlock();
    this.selectedPart = partId;
    if (this.save.newlyUnlockedParts.includes(partId)) {
      this.save.newlyUnlockedParts = this.save.newlyUnlockedParts.filter((id) => id !== partId);
      writeSaveData(this.save);
    }
    const def = PARTS[partId];
    if (!def.canRotate) this.placementRotation = 0;
    if (!def.canFlipY) this.placementFlipY = false;
    this.listener.onStateChanged();
  }

  public unlockPart(partId: PartId): boolean {
    this.audio.unlock();
    const def = PARTS[partId];
    if (this.save.unlockedParts.includes(partId)) return true;
    if (this.save.salvage < def.unlockCost) {
      this.listener.onToast(`Need ${def.unlockCost} Salvage to unlock ${def.name}.`);
      return false;
    }
    this.save.salvage -= def.unlockCost;
    this.save.unlockedParts.push(partId);
    if (!this.save.newlyUnlockedParts.includes(partId)) {
      this.save.newlyUnlockedParts.push(partId);
    }
    this.selectedPart = partId;
    this.audio.playCratePickup(true);
    writeSaveData(this.save);
    this.listener.onToast(`Unlocked ${def.name}! Click the grid to place it.`);
    this.listener.onStateChanged();
    return true;
  }

  public purchaseNextDrydockUpgrade(): boolean {
    const next = this.getNextDrydockUpgrade();
    if (!next) return false;
    if (this.save.salvage < next.cost) {
      this.listener.onToast(`Need ${next.cost} Salvage to expand drydock.`);
      return false;
    }
    this.save.salvage -= next.cost;
    const dx = Math.floor((next.cols - this.save.gridCols) / 2);
    const dy = Math.floor((next.rows - this.save.gridRows) / 2);
    this.save.gridCols = next.cols;
    this.save.gridRows = next.rows;
    this.save.maxParts = next.maxParts;
    for (const b of this.save.currentBlocks) {
      b.gx += dx;
      b.gy += dy;
    }
    this.audio.playSunriseChord();
    this.onBlocksModified();
    this.listener.onToast(`Upgraded to ${next.cols}×${next.rows} Drydock (${next.maxParts} Parts)!`);
    return true;
  }

  public getNextDrydockUpgrade() {
    return DRYDOCK_UPGRADES.find((u) => u.cols > this.save.gridCols) ?? null;
  }

  public undo(): void {
    if (this.undoStack.length === 0) return;
    this.redoStack.push(cloneBlocks(this.save.currentBlocks));
    this.save.currentBlocks = this.undoStack.pop()!;
    this.audio.playDrydockNote(true);
    this.onBlocksModified();
  }

  public redo(): void {
    if (this.redoStack.length === 0) return;
    this.undoStack.push(cloneBlocks(this.save.currentBlocks));
    this.save.currentBlocks = this.redoStack.pop()!;
    this.audio.playDrydockNote(false);
    this.onBlocksModified();
  }

  public canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  public canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  public clearBoat(): void {
    if (this.save.currentBlocks.length === 0) return;
    this.pushUndoSnapshot();
    this.save.currentBlocks = [];
    this.audio.playDrydockNote(true);
    this.onBlocksModified();
  }

  public loadStarterBoat(): void {
    this.pushUndoSnapshot();
    this.save.currentBlocks = createStarterBoat(this.save.gridCols, this.save.gridRows);
    this.audio.playDrydockNote(false);
    this.onBlocksModified();
  }

  public setPalette(paletteId: string): void {
    this.save.selectedPaletteId = paletteId;
    writeSaveData(this.save);
    this.listener.onStateChanged();
  }

  public toggleMascotType(): void {
    this.save.mascotType = this.save.mascotType === 'cat' ? 'seagull' : 'cat';
    writeSaveData(this.save);
    this.listener.onStateChanged();
  }

  public toggleDrydockFloat(): void {
    this.drydockCalm = !this.drydockCalm;
    if (this.drydockCalm) {
      this.boat = this.buildHarborBoat();
    } else {
      if (!this.save.onboarding.testedFloat) {
        this.save.onboarding.testedFloat = true;
        writeSaveData(this.save);
      }
      settleBoatAtEquilibrium(this.boat, this.ocean);
    }
    this.listener.onStateChanged();
  }

  public toggleEngineeringOverlay(): void {
    this.showEngineeringOverlay = !this.showEngineeringOverlay;
    this.listener.onStateChanged();
  }

  public saveBlueprint(name: string): void {
    const trimmed = name.trim() || `Vessel ${this.save.blueprints.length + 1}`;
    this.save.blueprints.unshift({
      id: `bp_${Date.now()}`,
      name: trimmed,
      paletteId: this.save.selectedPaletteId,
      blocks: cloneBlocks(this.save.currentBlocks),
      createdAt: Date.now(),
    });
    if (this.save.blueprints.length > 16) this.save.blueprints.pop();
    writeSaveData(this.save);
    this.listener.onToast(`Saved blueprint "${trimmed}"`);
    this.listener.onStateChanged();
  }

  public loadBlueprint(id: string): void {
    const bp = this.save.blueprints.find((b) => b.id === id);
    if (!bp) return;
    this.pushUndoSnapshot();
    this.save.currentBlocks = cloneBlocks(bp.blocks).filter(
      (b) => b.gx >= 0 && b.gx < this.save.gridCols && b.gy >= 0 && b.gy < this.save.gridRows
    );
    this.save.selectedPaletteId = bp.paletteId;
    this.onBlocksModified();
    this.listener.onToast(`Loaded "${bp.name}"`);
  }

  public deleteBlueprint(id: string): void {
    this.save.blueprints = this.save.blueprints.filter((b) => b.id !== id);
    writeSaveData(this.save);
    this.listener.onStateChanged();
  }

  // === Disaster Unlock & Cinematic Launch ===
  public isDisasterUnlocked(id: DisasterId): boolean {
    const def = DISASTERS[id];
    if (def.unlockRequirement <= 0) return true;
    return this.save.completedDisasters.length >= def.unlockRequirement;
  }

  public setSelectedDisaster(id: DisasterId): void {
    this.selectedDisasterId = id;
    this.listener.onStateChanged();
  }

  public launchVoyage(disasterId: DisasterId = this.selectedDisasterId, customMix?: CustomMixConfig): void {
    this.audio.unlock();
    if (this.save.currentBlocks.length === 0) {
      this.listener.onToast('Place at least one hull part before setting sail!');
      return;
    }

    this.selectedDisasterId = disasterId;
    if (disasterId === 'zen_mixer' && customMix) {
      this.customMix = { ...customMix };
      this.activeDisaster = buildMixedDisaster(customMix);
    } else if (disasterId === 'zen_mixer') {
      this.activeDisaster = buildMixedDisaster(this.customMix);
    } else {
      this.activeDisaster = DISASTERS[disasterId];
    }

    if (!this.save.onboarding.launched) {
      this.save.onboarding.launched = true;
      writeSaveData(this.save);
    }
    this.paused = false;
    this.tipCooldown = 5.0;
    this.shownTipsThisVoyage.clear();

    // Begin cinematic harbor cast-off (gulls take flight, glide past breakwater & lighthouse!)
    this.mode = 'departing';
    this.departureElapsed = 0;
    this.harborPresence = 1.0;
    this.voyageTime = 0;
    this.chunksLost = 0;
    this.sunriseTriggered = false;
    this.voyageSummary = null;
    this.renderer.triggerLaunchSeagulls();
    this.audio.playSplash(0.45);
    this.showStatusBanner(`⚓ Casting off for ${this.activeDisaster.name}...`, 2.6);

    this.boat = createBoatFromBlocks(this.save.currentBlocks, 0, 0);
    this.ocean.startDisaster(this.activeDisaster, this.boat.x);
    this.ocean.calmFactor = 0.94; // smooth transition from sheltered cove into storm swells!
    // Place boat gently at exact equilibrium waterline with zero vertical/angular slam!
    settleBoatAtEquilibrium(this.boat, this.ocean);
    this.boat.vx = 110;
    this.boat.throttle = 0.45;
    this.boat.launchGraceTimer = 2.5;
    this.entities.reset();
    this.entities.spawnInitialEntities(this.ocean, this.boat.x + 380);
    this.listener.onStateChanged();
  }

  public returnToHarbor(awardPartial = false): void {
    if (awardPartial && (this.mode === 'sailing' || this.mode === 'sunrise')) {
      const summary = this.finalizeVoyage(Boolean(this.mode === 'sunrise' || this.activeDisaster.isZenMixer));
      this.voyageSummary = summary;
      this.listener.onVoyageSummary(summary);
    }
    this.mode = 'harbor';
    this.drydockCalm = true;
    this.harborPresence = 1.0;
    this.departureElapsed = 0;
    this.voyageTime = 0;
    this.chunksLost = 0;
    this.sunriseTriggered = false;
    this.entities.reset();
    this.ocean.resetForHarbor(0);
    this.renderer.resetHarborGulls();
    this.boat = this.buildHarborBoat();
    this.listener.onStateChanged();
  }

  public dockFromSummary(): void {
    this.voyageSummary = null;
    this.returnToHarbor(false);
  }

  public sailAgain(): void {
    this.voyageSummary = null;
    this.launchVoyage(this.selectedDisasterId, this.selectedDisasterId === 'zen_mixer' ? this.customMix : undefined);
  }

  // === Active Sailing Controls ===
  public setThrottle(val: number): void {
    this.boat.throttle = clamp(val, -1, 1);
  }

  public triggerBooster(): void {
    if (!this.hasPartOnBoat('water_jet')) return;
    if (this.boat.boosterCharge < 0.35 || this.boat.boosterActiveTimer > 0) return;
    this.boat.boosterActiveTimer = 1.5;
    this.audio.playBoosterBurst();
  }

  public toggleSprinkler(): void {
    if (!this.hasPartOnBoat('deck_sprinkler')) return;
    this.boat.sprinklerEnabled = !this.boat.sprinklerEnabled;
    this.listener.onStateChanged();
  }

  public toggleSeaAnchor(): void {
    if (!this.hasPartOnBoat('sea_anchor')) return;
    this.boat.seaAnchorDeployed = !this.boat.seaAnchorDeployed;
    this.audio.playSplash(0.35);
    this.listener.onStateChanged();
  }

  public hasPartOnBoat(partId: PartId): boolean {
    return this.boat.blocks.some((b) => !b.detached && b.partId === partId);
  }

  public hasEngineControl(): boolean {
    return this.hasPartOnBoat('steam_propeller') || this.hasPartOnBoat('flettner_rotor');
  }

  private checkContextualSailingTips(): void {
    const emit = (key: string, msg: string) => {
      if (this.shownTipsThisVoyage.has(key)) return false;
      this.shownTipsThisVoyage.add(key);
      this.tipCooldown = 12.0;
      this.listener.onToast(msg);
      return true;
    };

    if (this.boat.burningCount > 0) {
      const msg = this.hasPartOnBoat('deck_sprinkler')
        ? 'Hull on fire! Press [E] for Sprinkler or dip into clean water.'
        : 'Hull on fire! Dip into clean water, or add a Deck Sprinkler in Harbor.';
      if (emit('fire', msg)) return;
    }
    if (this.boat.totalIceMass > 0.65 && !this.hasPartOnBoat('steam_heater')) {
      if (emit('ice', 'Deck is icing up! Add a Steam Heater in Harbor to melt frost.')) return;
    }
    if (this.boat.avgFlood > 0.25 && !this.hasPartOnBoat('bilge_pump')) {
      if (emit('flood', 'Taking on water! A Sealed Cabin & Bilge Pump keep hulls dry.')) return;
    }
    if (this.boat.breachedCount > 0) {
      if (emit('breach', 'Hull breached! Reinforced Steel hulls and Air-Bumpers absorb heavy hits.')) return;
    }
  }

  private showStatusBanner(msg: string, seconds = 3.5): void {
    this.statusBanner = msg;
    this.statusBannerTimer = seconds;
  }

  // === Main Fixed-Timestep Simulation ===
  private tick(frameDt: number): void {
    if (this.paused) return;

    if (this.mode === 'sailing' || this.mode === 'sunrise' || this.mode === 'departing') {
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) {
        this.boat.throttle = clamp(this.boat.throttle + frameDt * 1.15, -1, 1);
      } else if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) {
        this.boat.throttle = clamp(this.boat.throttle - frameDt * 1.15, -1, 1);
      }
    }

    if (this.statusBannerTimer > 0) {
      this.statusBannerTimer = Math.max(0, this.statusBannerTimer - frameDt);
      if (this.statusBannerTimer === 0) this.statusBanner = '';
    }

    // Gentle non-spammy contextual hazard tips (max 1 every 12 seconds)
    if (this.mode === 'sailing') {
      this.tipCooldown = Math.max(0, this.tipCooldown - frameDt);
      if (this.tipCooldown <= 0) {
        this.checkContextualSailingTips();
      }
    }

    this.accumulator = Math.min(this.accumulator + frameDt, 0.05);
    while (this.accumulator >= FIXED_STEP_DT) {
      this.stepFixed(FIXED_STEP_DT);
      this.accumulator -= FIXED_STEP_DT;
    }

    this.renderer.updateCamera(frameDt, this.boat, this.ocean, this.mode, this.canvas.width);

    const stormAmp =
      this.mode === 'harbor'
        ? 0
        : (1 - this.ocean.calmFactor) * (1 - this.ocean.eyeCalmness * 0.85);
    const waveEnergy =
      this.mode === 'harbor' ? 0.12 : clamp(stormAmp * 0.85 + Math.abs(this.boat.vy) / 380, 0.12, 1);
    const boatSpeed = clamp(Math.hypot(this.boat.vx, this.boat.vy) / 280, 0, 1);
    const windIntensity = clamp(Math.abs(this.ocean.windX) / 180, 0, 1);
    const rainIntensity = this.ocean.disaster ? this.ocean.disaster.rainIntensity * stormAmp : 0;
    const fireProximity =
      this.ocean.getFireIntensityAt(this.boat.x) + (this.boat.burningCount > 0 ? 0.5 : 0);
    let vortexProx = 0;
    for (const m of this.ocean.maelstroms) {
      vortexProx = Math.max(
        vortexProx,
        clamp(1 - Math.abs(this.boat.x - m.x) / (m.radius * 1.9), 0, 1)
      );
    }

    this.audio.updateAmbience({
      dt: frameDt,
      waveEnergy,
      boatSpeed,
      windIntensity,
      rainIntensity,
      fireProximity: clamp(fireProximity, 0, 1),
      vortexProximity: vortexProx * stormAmp,
      time: this.ocean.time,
    });
  }

  private stepFixed(dt: number): void {
    const isHarbor = this.mode === 'harbor';
    const isDeparting = this.mode === 'departing';
    const inSunrise = this.mode === 'sunrise';

    // Handle smooth cinematic departure past harbor breakwater & lighthouse
    if (isDeparting) {
      this.departureElapsed += dt;
      this.boat.launchGraceTimer = 2.5; // keep full 2.5s open-ocean settle grace once clear of cove
      this.boat.vx = lerp(this.boat.vx, 165, clamp(dt * 1.6, 0, 1));
      this.harborPresence = clamp(1 - this.departureElapsed / 2.6, 0, 1);
      if (this.departureElapsed >= 2.2) {
        this.mode = 'sailing';
        this.showStatusBanner(
          `${this.activeDisaster.icon} ${this.activeDisaster.name} — ${this.activeDisaster.subtitle}`,
          4.2
        );
        this.listener.onStateChanged();
      }
    } else if (!isHarbor) {
      this.harborPresence = Math.max(0, this.harborPresence - dt * 0.9);
    } else {
      this.harborPresence = 1.0;
    }

    let progress = 0;
    if (this.mode === 'sailing') {
      this.voyageTime += dt;
      if (this.activeDisaster.duration > 0) {
        progress = clamp(this.voyageTime / this.activeDisaster.duration, 0, 1);
        if (this.activeDisaster.hasEyeOfStorm) {
          if (Math.abs(progress - 0.38) < dt * 0.04) {
            this.showStatusBanner('☀ Entering the Glassy Eye of the Typhoon...', 4.0);
          } else if (Math.abs(progress - 0.57) < dt * 0.04) {
            this.showStatusBanner('🌀 Back Eyewall Approaching — Hold Fast!', 3.8);
          }
        }
        if (progress >= 1 && !this.sunriseTriggered) {
          this.sunriseTriggered = true;
          this.mode = 'sunrise';
          this.audio.playSunriseChord();
          const skyLabel =
            this.activeDisaster.postStormSky === 'aurora'
              ? 'Aurora Calm'
              : this.activeDisaster.postStormSky === 'starry'
                ? 'Starry Calm'
                : 'Golden Sunrise';
          this.showStatusBanner(`✦ Storm Cleared — Drifting into ${skyLabel}`, 6.0);
          const summary = this.finalizeVoyage(true);
          this.voyageSummary = summary;
          this.listener.onVoyageSummary(summary);
          this.listener.onStateChanged();
        }
      }
    }

    this.ocean.step(dt, this.boat.x, progress, inSunrise || isDeparting);

    const lostNow = stepBoatPhysics(
      this.boat,
      this.ocean,
      dt,
      isHarbor && this.drydockCalm,
      isHarbor || isDeparting,
      this.entities.wreckChunks,
      this.entities,
      {
        onSplash: (intensity) => this.audio.playSplash(intensity),
        onCreak: (stress) => this.audio.playCreak(stress),
        onHullGroan: (intensity) => this.audio.playHullGroan(intensity),
        onSizzle: (intensity) => this.audio.playSizzle(intensity),
        onChime: (intensity, pitch) => this.audio.playBellChime(intensity, pitch),
        onBreak: (mat, size) => this.audio.playMaterialBreak(mat, size),
        onCameraJolt: (intensity) => this.renderer.triggerCameraJolt(intensity),
      },
      this.entities.latestInterestPoint,
      this.getGridOrigin()
    );
    if (lostNow > 0) this.chunksLost += lostNow;

    this.entities.step(dt, this.boat, this.ocean, isHarbor || isDeparting, {
      onCrateCollected: (rare) => this.audio.playCratePickup(rare),
      onIceHit: (intensity, shattered) => this.audio.playIceClink(intensity, shattered),
      onMeteorSplash: (intensity) => this.audio.playMeteorImpact(intensity),
      onLightning: (captured) => this.audio.playThunder(captured),
      onSplash: (intensity) => this.audio.playSplash(intensity),
      onHullGroan: (intensity) => this.audio.playHullGroan(intensity),
      onCameraJolt: (intensity) => this.renderer.triggerCameraJolt(intensity),
    });

    // Forgiving Capsize / Sink / Total Hull Breakup Recovery
    if (this.mode === 'sailing') {
      let lossReason = '';
      if (this.boat.noBuoyancyTimer >= 2.5) lossReason = 'Buoyant hull sections broke apart in the storm.';
      else if (this.boat.sunkTimer >= 4.0) lossReason = 'Your vessel took on too much water and slipped beneath the waves.';
      else if (this.boat.capsizeTimer >= 5.0) lossReason = 'Your vessel capsized in the heavy swells.';

      if (lossReason) {
        this.mode = 'capsize';
        const summary = this.finalizeVoyage(false, lossReason);
        this.voyageSummary = summary;
        this.listener.onVoyageSummary(summary);
        this.listener.onStateChanged();
      }
    }
  }

  private finalizeVoyage(victory: boolean, lossReason?: string): VoyageSummary {
    const d = this.activeDisaster;
    const survivalFraction =
      d.duration > 0 ? clamp(this.voyageTime / d.duration, 0, 1) : clamp(this.voyageTime / 45, 0.15, 2.0);
    const baseSalvage = Math.round(
      victory
        ? d.rewardBase * (d.duration > 0 ? 1 : clamp(survivalFraction, 0.4, 2.0))
        : d.rewardBase * survivalFraction * 0.55
    );
    const intactPercent = Math.round(this.boat.hullHpRatio * 100);
    const intactBonus = victory ? Math.round(baseSalvage * 0.25 * this.boat.hullHpRatio) : 0;
    const crateSalvage = this.entities.crateSalvageEarned;
    const subtotal = baseSalvage + intactBonus + crateSalvage;
    const cozyBonus = Math.round(subtotal * this.metrics.salvageBonus);
    const totalSalvage = Math.max(15, subtotal + cozyBonus);

    const prevUnlocked = new Set(DISASTER_LIST.filter((x) => this.isDisasterUnlocked(x.id)).map((x) => x.id));
    if (victory && !d.isZenMixer && !this.save.completedDisasters.includes(d.id)) {
      this.save.completedDisasters.push(d.id);
    }
    const newlyUnlockedDisasters = DISASTER_LIST.filter(
      (x) => !prevUnlocked.has(x.id) && this.isDisasterUnlocked(x.id)
    ).map((x) => `${x.icon} ${x.name}`);

    this.save.salvage += totalSalvage;
    if (victory) this.save.stats.voyagesCompleted += 1;
    this.save.stats.cratesCollected += this.entities.cratesCollectedCount;
    this.save.stats.totalDistance += Math.round(this.boat.distanceTraveled / 10);
    this.save.stats.bestSurvivalTime = Math.max(this.save.stats.bestSurvivalTime, Math.round(this.voyageTime));
    writeSaveData(this.save);

    return {
      victory,
      lossReason,
      disasterName: d.name,
      timeSurvived: this.voyageTime,
      duration: d.duration,
      cratesCollected: this.entities.cratesCollectedCount,
      crateSalvage,
      baseSalvage,
      intactBonus,
      cozyBonus,
      totalSalvage,
      intactPercent,
      chunksLost: this.chunksLost,
      newlyUnlockedDisasters,
    };
  }

  private draw(): void {
    const { ox, oy } = this.getGridOrigin();
    this.renderer.render(
      this.ctx,
      this.canvas.width,
      this.canvas.height,
      this.ocean,
      this.boat,
      this.entities,
      {
        mode: this.mode,
        palette: this.getPalette(),
        mascotType: this.save.mascotType,
        showEngineeringOverlay: this.showEngineeringOverlay,
        drydockCols: this.save.gridCols,
        drydockRows: this.save.gridRows,
        drydockCalm: this.drydockCalm,
        hoverCell: this.mode === 'harbor' ? this.hoverCell : null,
        selectedPart: this.selectedPart,
        placementRotation: this.placementRotation,
        placementFlipX: this.placementFlipX,
        placementFlipY: this.placementFlipY,
        gridOriginWorldX: ox,
        gridOriginWorldY: oy,
        harborPresence: this.harborPresence,
        departureElapsed: this.departureElapsed,
      }
    );
  }
}
