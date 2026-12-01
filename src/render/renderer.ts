import {
  BoatState,
  GameMode,
  MascotType,
  PaintPalette,
  PartId,
  PartRotation,
} from '../types';
import { BLOCK_SIZE, PARTS } from '../data/parts';
import { OceanEngine } from '../engine/ocean';
import { WorldEntities } from '../engine/entities';
import { drawPartOrientationVector, drawShipPart } from './partSprites';
import { clamp, lerp, rgbaStr } from '../utils/math';

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
  targetX: number;
  targetY: number;
  targetZoom: number;
  joltX: number;
  joltY: number;
  joltMag: number;
}

export interface RenderOptions {
  mode: GameMode;
  palette: PaintPalette;
  mascotType: MascotType;
  showEngineeringOverlay: boolean;
  drydockCols: number;
  drydockRows: number;
  drydockCalm: boolean;
  hoverCell: { gx: number; gy: number } | null;
  selectedPart: PartId;
  placementRotation: PartRotation;
  placementFlipX: boolean;
  placementFlipY: boolean;
  gridOriginWorldX: number;
  gridOriginWorldY: number;
  harborPresence: number; // 1 in harbor, smoothly fades 1->0 as boat departs out to sea
  departureElapsed: number;
}

interface CloudItem {
  x: number;
  y: number;
  scale: number;
  speed: number;
  layer: number;
}

interface StarItem {
  nx: number;
  ny: number;
  size: number;
  twinkle: number;
}

interface AmbientGull {
  x: number;
  y: number;
  vx: number;
  vy: number;
  phase: number;
  scale: number;
  perched: boolean;
  perchX: number;
  perchY: number;
}

export class GameRenderer {
  public camera: CameraState = {
    x: 0,
    y: -30,
    zoom: 1.0,
    targetX: 0,
    targetY: -30,
    targetZoom: 1.0,
    joltX: 0,
    joltY: 0,
    joltMag: 0,
  };

  private clouds: CloudItem[] = [];
  private stars: StarItem[] = [];
  private gulls: AmbientGull[] = [];

  constructor() {
    for (let i = 0; i < 16; i++) {
      this.clouds.push({
        x: (i / 16) * 2600 - 1300,
        y: -260 - Math.random() * 260,
        scale: 0.7 + Math.random() * 1.15,
        speed: 8 + Math.random() * 14,
        layer: i % 2,
      });
    }
    for (let i = 0; i < 95; i++) {
      this.stars.push({
        nx: Math.random(),
        ny: Math.random() * 0.56,
        size: 0.8 + Math.random() * 1.9,
        twinkle: Math.random() * Math.PI * 2,
      });
    }
    this.resetHarborGulls();
  }

  public resetHarborGulls(): void {
    this.gulls = [
      // Gliding sky gulls
      { x: -240, y: -235, vx: 34, vy: 0, phase: 0.2, scale: 0.9, perched: false, perchX: 0, perchY: 0 },
      { x: 180, y: -285, vx: -28, vy: 0, phase: 2.1, scale: 0.75, perched: false, perchX: 0, perchY: 0 },
      { x: 460, y: -195, vx: 26, vy: 0, phase: 4.0, scale: 0.82, perched: false, perchX: 0, perchY: 0 },
      // Perched dock piling gulls (take flight when launching!)
      { x: -348, y: -56, vx: 0, vy: 0, phase: 0.5, scale: 0.85, perched: true, perchX: -348, perchY: -56 },
      { x: -292, y: -56, vx: 0, vy: 0, phase: 1.7, scale: 0.8, perched: true, perchX: -292, perchY: -56 },
    ];
  }

  public triggerLaunchSeagulls(): void {
    for (const g of this.gulls) {
      if (g.perched) {
        g.perched = false;
        g.vx = 55 + Math.random() * 55;
        g.vy = -85 - Math.random() * 45;
      }
    }
  }

  public triggerCameraJolt(intensity: number): void {
    this.camera.joltMag = Math.min(1.0, Math.max(this.camera.joltMag, intensity));
  }

  public updateCamera(dt: number, boat: BoatState, ocean: OceanEngine, mode: GameMode, viewW: number): void {
    const baseZoom = clamp(viewW / 1220, 0.68, 1.16);
    if (mode === 'harbor') {
      this.camera.targetX = 0;
      this.camera.targetY = -36;
      this.camera.targetZoom = baseZoom * 1.12;
    } else if (mode === 'departing') {
      this.camera.targetX = boat.x + 125;
      this.camera.targetY = -32;
      this.camera.targetZoom = baseZoom * 1.0;
    } else {
      const leadX = clamp(boat.vx * 0.42, -160, 210);
      const leadY = clamp(boat.vy * 0.16, -90, 80);
      this.camera.targetX = boat.x + leadX;
      this.camera.targetY = clamp(boat.y * 0.65 - 38 + leadY, -260, 95);

      const waveScale = clamp(Math.abs(boat.y) / 240, 0, 0.25);
      const bigDisasterZoom =
        ocean.disaster?.hasTsunami || ocean.disaster?.hasWaterspouts || ocean.disaster?.hasBloodMoonGravity
          ? 0.14
          : ocean.disaster?.hasLeviathan
            ? 0.12
            : 0;
      this.camera.targetZoom = baseZoom * clamp(0.95 - waveScale - bigDisasterZoom, 0.58, 1.05);
    }

    const k = clamp(dt * 4.2, 0, 1);
    this.camera.x = lerp(this.camera.x, this.camera.targetX, k);
    this.camera.y = lerp(this.camera.y, this.camera.targetY, k);
    this.camera.zoom = lerp(this.camera.zoom, this.camera.targetZoom, clamp(dt * 2.5, 0, 1));

    // Brief damped spring jolt on major structural snaps
    if (this.camera.joltMag > 0.005) {
      const amp = this.camera.joltMag * 11;
      this.camera.joltX = (Math.random() - 0.5) * 2 * amp;
      this.camera.joltY = (Math.random() - 0.5) * 2 * amp;
      this.camera.joltMag = Math.max(0, this.camera.joltMag - dt * 3.4);
    } else {
      this.camera.joltX = 0;
      this.camera.joltY = 0;
      this.camera.joltMag = 0;
    }

    // Step ambient harbor seagulls
    for (const g of this.gulls) {
      g.phase += dt * (g.perched ? 1.5 : 5.5);
      if (g.perched) {
        g.x = g.perchX;
        g.y = g.perchY;
      } else {
        g.x += g.vx * dt;
        g.y += (g.vy + Math.sin(g.phase * 0.6) * 14) * dt;
        g.vy = lerp(g.vy, 0, clamp(dt * 1.4, 0, 1));
        if (mode === 'harbor') {
          if (g.x > 780) g.x = -780;
          if (g.x < -780) g.x = 780;
        }
      }
    }
  }

  public screenToWorld(sx: number, sy: number, canvasW: number, canvasH: number): { x: number; y: number } {
    const cx = canvasW * 0.5;
    const cy = canvasH * 0.56;
    return {
      x: (sx - cx) / this.camera.zoom + this.camera.x,
      y: (sy - cy) / this.camera.zoom + this.camera.y,
    };
  }

  public render(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    ocean: OceanEngine,
    boat: BoatState,
    entities: WorldEntities,
    opts: RenderOptions
  ): void {
    const pal = ocean.currentPalette;
    const cam = this.camera;
    const horizonScreenY = h * 0.56 - cam.y * cam.zoom;

    // 1. Multi-stop animated Sky Gradient
    const skyGrad = ctx.createLinearGradient(0, 0, 0, Math.max(h * 0.65, horizonScreenY + 120));
    skyGrad.addColorStop(0, pal.skyTop);
    skyGrad.addColorStop(0.58, pal.skyMid);
    skyGrad.addColorStop(1, pal.skyHorizon);
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, w, h);

    // 2. Stars & Aurora Borealis
    if (pal.starsAlpha > 0.02) this.drawStars(ctx, w, h, ocean.time, pal.starsAlpha);
    if (pal.auroraAlpha > 0.02) this.drawAurora(ctx, w, h, ocean.time, pal.auroraAlpha);

    // 3. Sun / Moon / Blood Moon + Volumetric Light Shafts
    this.drawCelestialBody(ctx, w, h, horizonScreenY, ocean, opts.mode);

    // 4. Parallax Cloud Decks
    this.drawClouds(ctx, w, h, ocean, cam.x);

    // 5. Far Horizon Coastal Mountains, Fishing Village, Clock Spire & Windmill!
    const coastAlpha = Math.max(opts.harborPresence, opts.mode === 'sunrise' ? ocean.calmFactor * 0.85 : 0);
    if (coastAlpha > 0.02) {
      this.drawCoastalVillageHorizon(ctx, w, horizonScreenY, cam.x, ocean.time, coastAlpha);
    }

    // 6. Lightning Ambient Sky Flash
    if (ocean.lightningAmbientFlash > 0.01) {
      ctx.fillStyle = `rgba(215, 240, 255, ${(ocean.lightningAmbientFlash * 0.35).toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
    }

    // === WORLD SPACE TRANSFORM ===
    ctx.save();
    ctx.translate(w * 0.5 + cam.joltX, h * 0.56 + cam.joltY);
    ctx.scale(cam.zoom, cam.zoom);
    ctx.translate(-cam.x, -cam.y);

    const viewHalfW = (w * 0.5) / cam.zoom + 180;
    const minWorldX = cam.x - viewHalfW;
    const maxWorldX = cam.x + viewHalfW;
    const bottomWorldY = cam.y + (h * 0.65) / cam.zoom + 180;

    // 7. Distant Back Ocean Swell Layer
    this.drawBackWaveLayer(ctx, ocean, minWorldX, maxWorldX, bottomWorldY);

    // 8. Living Harbor Midground (Boathouses, Moored Skiffs, Stone Breakwater & Rotating Lighthouse!)
    if (opts.harborPresence > 0.02 && minWorldX < 1300) {
      this.drawHarborMidground(ctx, ocean, opts.harborPresence);
    }

    // 9. Waterspout Funnels
    this.drawWaterspouts(ctx, ocean);

    // 10. Lightning Bolts & Meteors
    this.drawLightning(ctx, entities);
    this.drawMeteors(ctx, entities);

    // 11. Foreground Harbor Wharf, Shipyard Gantry Crane, Festoon String Lights & Channel Buoy!
    if (opts.harborPresence > 0.02 && minWorldX < 1200) {
      this.drawHarborForegroundWharf(ctx, ocean, opts);
    }

    // 12. Sea Anchor Underwater Verlet Rope & Salvage Cables
    this.drawSeaAnchor(ctx, boat);
    this.drawSalvageCables(ctx, boat, entities);

    // 13. Icebergs, Floating Crates & Multi-Block Floating Wreck Chunks!
    this.drawIcebergs(ctx, entities);
    this.drawCrates(ctx, entities, ocean.time);
    this.drawWreckChunks(ctx, entities, opts, ocean);

    // 14. Drydock Blueprint Grid + Ghost Orientation Preview (Harbor only)
    if (opts.mode === 'harbor') {
      this.drawDrydockGrid(ctx, opts);
    }

    // 15. THE BOAT!
    this.drawBoat(ctx, boat, ocean, opts);

    // 16. Ambient Harbor Seagulls (gliding & perched / taking flight on launch!)
    if (opts.harborPresence > 0.02) {
      this.drawHarborGulls(ctx, opts.harborPresence);
    }

    // 17. Translucent Main Foreground Ocean Body + Magma/Leviathan + Smooth Crest Foam + Reflections
    this.drawForegroundOcean(ctx, ocean, boat, minWorldX, maxWorldX, bottomWorldY, opts.harborPresence);

    // 18. Floating Ocean Fire Slicks riding exact wave crests
    this.drawFireSlicks(ctx, ocean, minWorldX, maxWorldX);

    // 19. Particles (splashes, splinters, rivets, cork, glass, fire, smoke, steam, rain, snow)
    this.drawParticles(ctx, entities);

    // 20. Dynamic Warm Lantern, Brazier & Harbor Festoon Additive Lighting Halos
    this.drawDynamicLights(ctx, boat, ocean, pal.ambientLight, opts.harborPresence, opts.drydockCols);

    // 21. Engineering Overlays (CoM, CoB)
    if (opts.showEngineeringOverlay) {
      this.drawEngineeringOverlay(ctx, boat, opts.mode === 'harbor' && opts.drydockCalm);
    }

    ctx.restore();

    // 22. Subtle Atmospheric Storm Fog
    if (pal.fogAlpha > 0.02) {
      const fogGrad = ctx.createLinearGradient(0, h * 0.25, 0, h);
      fogGrad.addColorStop(0, rgbaStr(pal.fogColor, 0));
      fogGrad.addColorStop(0.55, rgbaStr(pal.fogColor, pal.fogAlpha * 0.55));
      fogGrad.addColorStop(1, rgbaStr(pal.fogColor, pal.fogAlpha * 0.25));
      ctx.fillStyle = fogGrad;
      ctx.fillRect(0, 0, w, h);
    }
  }

  private drawCoastalVillageHorizon(
    ctx: CanvasRenderingContext2D,
    w: number,
    horizonY: number,
    camX: number,
    time: number,
    alpha: number
  ): void {
    ctx.save();
    ctx.globalAlpha = clamp(alpha, 0, 1);
    const baseY = horizonY + 14;
    const pFar = -camX * 0.04;
    const pMid = -camX * 0.09;

    // Far hazy mountain ridge (atmospheric perspective)
    ctx.fillStyle = 'rgba(66, 98, 122, 0.55)';
    ctx.beginPath();
    ctx.moveTo(-20, baseY + 80);
    for (let x = -20; x <= w + 60; x += 50) {
      const mh =
        Math.sin((x - pFar) * 0.0032 + 0.5) * 58 +
        Math.cos((x - pFar) * 0.0078) * 28 +
        82;
      ctx.lineTo(x, baseY - mh);
    }
    ctx.lineTo(w + 60, baseY + 80);
    ctx.closePath();
    ctx.fill();

    // Mid coastal cliffs & terraced headland
    ctx.fillStyle = '#2d475c';
    ctx.beginPath();
    ctx.moveTo(-20, baseY + 80);
    for (let x = -20; x <= w + 60; x += 40) {
      const mh =
        Math.sin((x - pMid) * 0.0046) * 34 +
        Math.cos((x - pMid) * 0.011 + 1.4) * 18 +
        42;
      ctx.lineTo(x, baseY - mh);
    }
    ctx.lineTo(w + 60, baseY + 80);
    ctx.closePath();
    ctx.fill();

    // Silhouetted harbor pines along the hillside
    ctx.fillStyle = '#213647';
    for (let i = 0; i < 16; i++) {
      const tx = w * (0.04 + i * 0.062) + pMid * 0.7;
      const hillY =
        baseY -
        (Math.sin((tx - pMid) * 0.0046) * 34 + Math.cos((tx - pMid) * 0.011 + 1.4) * 18 + 38);
      const th = 14 + (i % 3) * 5;
      ctx.beginPath();
      ctx.moveTo(tx, hillY - th);
      ctx.lineTo(tx - 5, hillY + 2);
      ctx.lineTo(tx + 5, hillY + 2);
      ctx.closePath();
      ctx.fill();
    }

    // Hillside Fishing Village silhouettes (left-center headland) with flickering warm amber windows!
    const villageBaseX = w * 0.16 + pMid * 0.85;
    const cottages = [
      { dx: -68, dy: 0, cw: 20, ch: 15, roof: 8 },
      { dx: -44, dy: -6, cw: 24, ch: 18, roof: 10 },
      { dx: -16, dy: -12, cw: 22, ch: 16, roof: 9 },
      { dx: 12, dy: -4, cw: 26, ch: 19, roof: 10 },
      { dx: 42, dy: 2, cw: 18, ch: 14, roof: 8 },
    ];
    for (let i = 0; i < cottages.length; i++) {
      const c = cottages[i];
      const cx = villageBaseX + c.dx;
      const cy = baseY - 36 + c.dy;
      ctx.fillStyle = '#1f3345';
      ctx.fillRect(cx, cy - c.ch, c.cw, c.ch + 16);
      // Slanted cottage roof
      ctx.fillStyle = '#2c3d4f';
      ctx.beginPath();
      ctx.moveTo(cx - 3, cy - c.ch);
      ctx.lineTo(cx + c.cw * 0.5, cy - c.ch - c.roof);
      ctx.lineTo(cx + c.cw + 3, cy - c.ch);
      ctx.closePath();
      ctx.fill();
      // Gently flickering warm amber windows
      const flick = 0.72 + 0.25 * Math.sin(time * 2.3 + i * 1.9);
      ctx.fillStyle = `rgba(255, 212, 122, ${flick.toFixed(2)})`;
      ctx.fillRect(cx + 4, cy - c.ch + 4, 3.5, 4);
      ctx.fillRect(cx + c.cw - 8, cy - c.ch + 5, 3.5, 4);
    }

    // Cozy village church / clock spire
    const spireX = villageBaseX - 6;
    const spireY = baseY - 58;
    ctx.fillStyle = '#1b2d3d';
    ctx.fillRect(spireX - 5, spireY - 12, 10, 26);
    ctx.beginPath();
    ctx.moveTo(spireX - 6, spireY - 12);
    ctx.lineTo(spireX, spireY - 30);
    ctx.lineTo(spireX + 6, spireY - 12);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ffe599';
    ctx.beginPath();
    ctx.arc(spireX, spireY - 5, 2.3, 0, Math.PI * 2);
    ctx.fill();

    // Distant turning coastal windmill on the right headland!
    const wmX = w * 0.84 + pMid * 0.8;
    const wmY = baseY - 46;
    ctx.fillStyle = '#223647';
    ctx.beginPath();
    ctx.moveTo(wmX - 7, wmY + 18);
    ctx.lineTo(wmX - 4, wmY - 14);
    ctx.lineTo(wmX + 4, wmY - 14);
    ctx.lineTo(wmX + 7, wmY + 18);
    ctx.closePath();
    ctx.fill();
    ctx.save();
    ctx.translate(wmX, wmY - 12);
    ctx.rotate(time * 0.55);
    ctx.strokeStyle = '#334d63';
    ctx.lineWidth = 2;
    for (let b = 0; b < 4; b++) {
      ctx.rotate(Math.PI * 0.5);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(18, 0);
      ctx.stroke();
      ctx.fillStyle = 'rgba(225, 215, 195, 0.45)';
      ctx.fillRect(5, 1, 12, 4);
    }
    ctx.restore();

    ctx.restore();
  }

  private drawHarborMidground(ctx: CanvasRenderingContext2D, ocean: OceanEngine, alpha: number): void {
    ctx.save();
    ctx.globalAlpha = clamp(alpha, 0, 1);

    // 1. Cozy Wooden Boathouses & Sailmaker Sheds along left quay (world x: -640..-360)
    const sheds = [
      { x: -610, w: 92, h: 66, roof: '#7a3b34', wall: '#664a38', chimney: true },
      { x: -512, w: 78, h: 56, roof: '#345e5b', wall: '#785a44', chimney: false },
      { x: -430, w: 68, h: 50, roof: '#8c5332', wall: '#5e4535', chimney: true },
    ];
    for (let i = 0; i < sheds.length; i++) {
      const sh = sheds[i];
      const baseY = -36;
      // Timber stilts
      ctx.fillStyle = '#3b281a';
      ctx.fillRect(sh.x + 8, baseY, 7, 52);
      ctx.fillRect(sh.x + sh.w - 15, baseY, 7, 52);
      // Shed walls
      ctx.fillStyle = sh.wall;
      ctx.fillRect(sh.x, baseY - sh.h, sh.w, sh.h);
      ctx.strokeStyle = '#332217';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(sh.x, baseY - sh.h, sh.w, sh.h);
      // Pitched roof
      ctx.fillStyle = sh.roof;
      ctx.beginPath();
      ctx.moveTo(sh.x - 7, baseY - sh.h);
      ctx.lineTo(sh.x + sh.w * 0.5, baseY - sh.h - 24);
      ctx.lineTo(sh.x + sh.w + 7, baseY - sh.h);
      ctx.closePath();
      ctx.fill();
      // Warm glowing windows
      ctx.fillStyle = '#ffdf8c';
      ctx.fillRect(sh.x + 14, baseY - sh.h + 16, 12, 14);
      ctx.fillRect(sh.x + sh.w - 28, baseY - sh.h + 16, 12, 14);
      // Gently curling chimney smoke
      if (sh.chimney) {
        const cx = sh.x + sh.w * 0.72;
        const cy = baseY - sh.h - 22;
        ctx.fillStyle = '#3d3330';
        ctx.fillRect(cx - 4, cy, 8, 16);
        for (let p = 0; p < 5; p++) {
          const age = ((ocean.time * 0.45 + p * 0.2 + i * 0.37) % 1);
          const sx = cx + age * (28 + ocean.windX * 0.65) + Math.sin(ocean.time * 2 + p) * 5;
          const sy = cy - age * 52;
          ctx.fillStyle = `rgba(232, 238, 245, ${((1 - age) * 0.24).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(sx, sy, 5 + age * 12, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // 2. Background Moored Skiffs & Sailboats gently bobbing out of phase!
    const skiffs = [
      { x: -245, scale: 0.72, phase: 0.4, hasSail: true },
      { x: 345, scale: 0.64, phase: 2.3, hasSail: false },
      { x: 465, scale: 0.58, phase: 4.1, hasSail: true },
    ];
    for (const sk of skiffs) {
      const sample = ocean.sampleAt(sk.x, 0);
      const bob = Math.sin(ocean.time * 1.8 + sk.phase) * 3;
      const tilt = Math.atan(sample.slope) * 0.7 + Math.sin(ocean.time * 1.4 + sk.phase) * 0.05;
      ctx.save();
      ctx.translate(sk.x, sample.height - 6 + bob);
      ctx.rotate(tilt);
      ctx.scale(sk.scale, sk.scale);
      // Skiff hull
      ctx.fillStyle = '#4e5d6c';
      ctx.beginPath();
      ctx.moveTo(-26, -4);
      ctx.lineTo(28, -4);
      ctx.quadraticCurveTo(20, 12, -18, 12);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#d9c5a0';
      ctx.fillRect(-24, -4, 50, 3);
      if (sk.hasSail) {
        ctx.strokeStyle = '#6e4e32';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(2, -4);
        ctx.lineTo(2, -48);
        ctx.stroke();
        // Furled / gently fluttering sail
        ctx.fillStyle = 'rgba(245, 236, 220, 0.85)';
        ctx.beginPath();
        ctx.moveTo(3, -44);
        ctx.quadraticCurveTo(18, -26, 15, -8);
        ctx.lineTo(3, -8);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    // 3. Textured Stone Breakwater Jetty leading to the Harbor Lighthouse (world x: 540..980)
    const jettyLeft = 560;
    const jettyRight = 980;
    const jettyY = -18;
    ctx.fillStyle = '#4d5c69';
    ctx.beginPath();
    ctx.moveTo(jettyLeft, 120);
    ctx.lineTo(jettyLeft + 24, jettyY);
    ctx.lineTo(jettyRight, jettyY);
    ctx.lineTo(jettyRight + 28, 120);
    ctx.closePath();
    ctx.fill();
    // Stone masonry blocks along breakwater
    ctx.strokeStyle = 'rgba(24, 34, 44, 0.55)';
    ctx.lineWidth = 1.4;
    for (let sx = jettyLeft + 30; sx < jettyRight - 10; sx += 26) {
      ctx.fillStyle = (sx / 26) % 2 === 0 ? '#5c6c7a' : '#455360';
      ctx.fillRect(sx, jettyY, 24, 14);
      ctx.strokeRect(sx, jettyY, 24, 14);
    }

    // 4. Striped Harbor Lighthouse + Soft Volumetric Rotating Light Cone!
    const lhX = 765;
    const lhBaseY = jettyY;
    const lhH = 148;
    // Tower body
    ctx.fillStyle = '#f2eadc';
    ctx.beginPath();
    ctx.moveTo(lhX - 20, lhBaseY);
    ctx.lineTo(lhX - 12, lhBaseY - lhH);
    ctx.lineTo(lhX + 12, lhBaseY - lhH);
    ctx.lineTo(lhX + 20, lhBaseY);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#33404d';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Red nautical stripes
    ctx.fillStyle = '#c94c3e';
    for (const band of [
      { y0: 0.18, y1: 0.34 },
      { y0: 0.54, y1: 0.7 },
    ]) {
      const topY = lhBaseY - lhH * band.y1;
      const botY = lhBaseY - lhH * band.y0;
      const wTop = lerp(20, 12, band.y1);
      const wBot = lerp(20, 12, band.y0);
      ctx.beginPath();
      ctx.moveTo(lhX - wBot, botY);
      ctx.lineTo(lhX - wTop, topY);
      ctx.lineTo(lhX + wTop, topY);
      ctx.lineTo(lhX + wBot, botY);
      ctx.closePath();
      ctx.fill();
    }

    // Gallery railing deck
    ctx.fillStyle = '#2a3742';
    ctx.fillRect(lhX - 17, lhBaseY - lhH - 4, 34, 5);
    // Glass lantern room
    const lampY = lhBaseY - lhH - 16;
    ctx.fillStyle = '#ffe99e';
    ctx.fillRect(lhX - 9, lampY - 8, 18, 20);
    ctx.strokeStyle = '#2a3742';
    ctx.lineWidth = 1.6;
    ctx.strokeRect(lhX - 9, lampY - 8, 18, 20);
    // Cupola dome roof
    ctx.fillStyle = '#b84235';
    ctx.beginPath();
    ctx.arc(lhX, lampY - 8, 11, Math.PI, 0);
    ctx.closePath();
    ctx.fill();

    // Soft Volumetric Rotating Lighthouse Beam sweeping smoothly across the mist!
    const sweepAngle = Math.sin(ocean.time * 0.72) * 0.42; // gentle horizon sweep
    const beamDir = Math.cos(ocean.time * 0.72); // fades smoothly as beam rotates away/toward viewer
    const beamAlpha = 0.12 + 0.16 * Math.abs(beamDir);
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.translate(lhX, lampY);
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.rotate(sweepAngle * side * 0.35);
      const bLen = 460;
      const grad = ctx.createLinearGradient(0, 0, side * bLen, 0);
      grad.addColorStop(0, `rgba(255, 236, 165, ${(beamAlpha * 1.4).toFixed(3)})`);
      grad.addColorStop(0.55, `rgba(255, 224, 140, ${(beamAlpha * 0.55).toFixed(3)})`);
      grad.addColorStop(1, 'rgba(255, 224, 140, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(0, -6);
      ctx.lineTo(side * bLen, -72);
      ctx.lineTo(side * bLen, 72);
      ctx.lineTo(0, 6);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    // Bright lamp core halo
    const lhGlow = ctx.createRadialGradient(0, 0, 2, 0, 0, 48);
    lhGlow.addColorStop(0, 'rgba(255, 248, 205, 0.92)');
    lhGlow.addColorStop(1, 'rgba(255, 220, 120, 0)');
    ctx.fillStyle = lhGlow;
    ctx.beginPath();
    ctx.arc(0, 0, 48, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.restore();
  }

  private drawHarborForegroundWharf(
    ctx: CanvasRenderingContext2D,
    ocean: OceanEngine,
    opts: RenderOptions
  ): void {
    const gridW = opts.drydockCols * BLOCK_SIZE;
    const gantryHalf = gridW * 0.5 + 48;
    const gantryTopY = -opts.drydockRows * BLOCK_SIZE * 0.72 - 58;
    const pierRight = -gantryHalf - 8;
    const pierLeft = pierRight - 270;

    ctx.save();
    ctx.globalAlpha = clamp(opts.harborPresence, 0, 1);

    // 1. Timber Dock Pilings descending into water with darker wet tide-lines!
    for (let x = pierLeft + 24; x <= pierRight - 14; x += 56) {
      // Dry upper piling
      ctx.fillStyle = '#6b472b';
      ctx.fillRect(x - 7, -42, 14, 42);
      // Darker wet tide-line near waterline
      ctx.fillStyle = '#332013';
      ctx.fillRect(x - 7, -4, 14, 125);
      // Piling wood highlight
      ctx.fillStyle = 'rgba(255, 228, 190, 0.14)';
      ctx.fillRect(x - 5, -42, 3, 50);
    }

    // Main Wharf Deck Planks & Crossbeam
    ctx.fillStyle = '#8f5d36';
    ctx.fillRect(pierLeft, -48, pierRight - pierLeft + 14, 13);
    ctx.fillStyle = '#5c381e';
    ctx.fillRect(pierLeft, -35, pierRight - pierLeft + 14, 5);

    // Coiled Rope Bollards & Draped Anchor Chains
    for (const bx of [pierRight - 18, pierRight - 125]) {
      ctx.fillStyle = '#2e3842';
      ctx.fillRect(bx - 5, -60, 10, 12);
      ctx.fillRect(bx - 8, -62, 16, 4);
      // Coiled hemp rope around bollard
      ctx.strokeStyle = '#d9bc86';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.ellipse(bx, -51, 8, 3, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    // Hanging catenary anchor chain
    ctx.strokeStyle = '#2d3740';
    ctx.lineWidth = 2.6;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(pierRight - 125, -54);
    ctx.quadraticCurveTo(pierRight - 72, -32, pierRight - 18, -54);
    ctx.stroke();
    ctx.setLineDash([]);

    // Stacked Wooden Supply Crates on the pier
    const drawPierCrate = (cx: number, cy: number, sz: number) => {
      ctx.fillStyle = '#ad7240';
      ctx.fillRect(cx, cy - sz, sz, sz);
      ctx.strokeStyle = '#5e3b1d';
      ctx.lineWidth = 1.6;
      ctx.strokeRect(cx, cy - sz, sz, sz);
      ctx.beginPath();
      ctx.moveTo(cx, cy - sz);
      ctx.lineTo(cx + sz, cy);
      ctx.stroke();
    };
    drawPierCrate(pierRight - 96, -48, 22);
    drawPierCrate(pierRight - 72, -48, 20);
    drawPierCrate(pierRight - 86, -70, 17);

    // 2. Arching Shipyard Timber & Iron Gantry Crane framing the Drydock!
    const drawGantryTower = (tx: number) => {
      ctx.strokeStyle = '#5c3c24';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(tx - 16, 95);
      ctx.lineTo(tx - 5, gantryTopY);
      ctx.moveTo(tx + 16, 95);
      ctx.lineTo(tx + 5, gantryTopY);
      ctx.stroke();

      // Cross-bracing lattice
      ctx.strokeStyle = '#402918';
      ctx.lineWidth = 2.4;
      for (let y = -20; y > gantryTopY + 18; y -= 34) {
        ctx.beginPath();
        ctx.moveTo(tx - 10, y);
        ctx.lineTo(tx + 10, y - 28);
        ctx.moveTo(tx + 10, y);
        ctx.lineTo(tx - 10, y - 28);
        ctx.stroke();
      }
    };
    drawGantryTower(-gantryHalf);
    drawGantryTower(gantryHalf);

    // Overhead Iron Truss Beam spanning across drydock
    ctx.fillStyle = '#3a4b59';
    ctx.fillRect(-gantryHalf - 16, gantryTopY - 12, (gantryHalf + 16) * 2, 13);
    ctx.strokeStyle = '#202c36';
    ctx.lineWidth = 1.8;
    ctx.strokeRect(-gantryHalf - 16, gantryTopY - 12, (gantryHalf + 16) * 2, 13);
    // Truss zigzag inside beam
    ctx.strokeStyle = '#6c8294';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    for (let x = -gantryHalf - 10; x < gantryHalf + 10; x += 22) {
      ctx.moveTo(x, gantryTopY - 1);
      ctx.lineTo(x + 11, gantryTopY - 11);
      ctx.lineTo(x + 22, gantryTopY - 1);
    }
    ctx.stroke();

    // Suspended Pulley Tackle gently swaying from gantry beam
    const pulleyX = Math.sin(ocean.time * 0.4) * 32;
    ctx.fillStyle = '#25313b';
    ctx.fillRect(pulleyX - 10, gantryTopY, 20, 8);
    ctx.strokeStyle = '#c9b38b';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(pulleyX - 4, gantryTopY + 8);
    ctx.lineTo(pulleyX - 4, gantryTopY + 34);
    ctx.moveTo(pulleyX + 4, gantryTopY + 8);
    ctx.lineTo(pulleyX + 4, gantryTopY + 34);
    ctx.stroke();
    ctx.fillStyle = '#d99e42';
    ctx.beginPath();
    ctx.arc(pulleyX, gantryTopY + 36, 5, 0, Math.PI * 2);
    ctx.fill();

    // 3. Overhead Warm Festoon String Lights swaying subtly in the harbor breeze!
    const sway = Math.sin(ocean.time * 1.9) * 4;
    ctx.strokeStyle = 'rgba(30, 35, 42, 0.72)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-gantryHalf, gantryTopY + 2);
    ctx.quadraticCurveTo(0, gantryTopY + 30 + sway, gantryHalf, gantryTopY + 2);
    ctx.stroke();

    const bulbs = 9;
    for (let i = 1; i < bulbs; i++) {
      const t = i / bulbs;
      const bx = lerp(-gantryHalf, gantryHalf, t);
      const sag = 4 * t * (1 - t) * (28 + sway);
      const by = gantryTopY + 2 + sag;
      ctx.fillStyle = '#ffe28f';
      ctx.beginPath();
      ctx.arc(bx, by + 3, 3.3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Fluttering Triangular Harbor Pennants on the left crane top
    const flagWave = Math.sin(ocean.time * 5.2) * 4;
    ctx.fillStyle = '#e85d4a';
    ctx.beginPath();
    ctx.moveTo(-gantryHalf, gantryTopY - 12);
    ctx.lineTo(-gantryHalf, gantryTopY - 36);
    ctx.lineTo(-gantryHalf + 26, gantryTopY - 28 + flagWave);
    ctx.lineTo(-gantryHalf, gantryTopY - 20);
    ctx.closePath();
    ctx.fill();

    // 4. Bobbing Red/White Harbor Channel Buoy at starboard cove exit!
    const buoyX = gantryHalf + 145;
    const bSample = ocean.sampleAt(buoyX, 0);
    const bTilt = Math.atan(bSample.slope) * 0.8 + Math.sin(ocean.time * 2.4) * 0.08;
    ctx.save();
    ctx.translate(buoyX, bSample.height - 2);
    ctx.rotate(bTilt);
    // Buoy base
    ctx.fillStyle = '#cf473a';
    ctx.beginPath();
    ctx.arc(0, 2, 13, Math.PI, 0);
    ctx.lineTo(13, 8);
    ctx.lineTo(-13, 8);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#f5f0e6';
    ctx.fillRect(-11, 2, 22, 4);
    // Lattice cage
    ctx.strokeStyle = '#cf473a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-7, -9);
    ctx.lineTo(-3, -26);
    ctx.lineTo(3, -26);
    ctx.lineTo(7, -9);
    ctx.stroke();
    // Softly blinking navigation light
    const blink = Math.sin(ocean.time * 3.1) > -0.15 ? 1 : 0.25;
    ctx.fillStyle = `rgba(115, 255, 195, ${blink})`;
    ctx.beginPath();
    ctx.arc(0, -29, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.restore();
  }

  private drawHarborGulls(ctx: CanvasRenderingContext2D, alpha: number): void {
    ctx.save();
    ctx.globalAlpha = clamp(alpha, 0, 1);
    for (const g of this.gulls) {
      ctx.save();
      ctx.translate(g.x, g.y);
      ctx.scale(g.scale * (g.vx < 0 ? -1 : 1), g.scale);
      if (g.perched) {
        // Cute resting dock seagull
        ctx.fillStyle = '#f5f8fa';
        ctx.beginPath();
        ctx.ellipse(0, 0, 7, 5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#9ab0c2';
        ctx.beginPath();
        ctx.ellipse(-1, 1, 5, 2.8, -0.15, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(4, -5, 3.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ff9d2e';
        ctx.beginPath();
        ctx.moveTo(7, -6);
        ctx.lineTo(12, -4.5);
        ctx.lineTo(7, -3.5);
        ctx.closePath();
        ctx.fill();
      } else {
        // Gliding curved wings
        const flap = Math.sin(g.phase) * 5;
        ctx.strokeStyle = '#f2f7fa';
        ctx.lineWidth = 2.2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-11, flap);
        ctx.quadraticCurveTo(-5, -5 - flap * 0.4, 0, 0);
        ctx.quadraticCurveTo(5, -5 - flap * 0.4, 11, flap);
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.restore();
  }

  private drawStars(ctx: CanvasRenderingContext2D, w: number, h: number, time: number, alpha: number): void {
    ctx.save();
    for (const st of this.stars) {
      const tw = 0.55 + 0.45 * Math.sin(time * 2.2 + st.twinkle);
      ctx.fillStyle = `rgba(240, 248, 255, ${(alpha * tw).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(st.nx * w, st.ny * h, st.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawAurora(ctx: CanvasRenderingContext2D, w: number, h: number, time: number, alpha: number): void {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    for (let band = 0; band < 3; band++) {
      const baseY = h * (0.14 + band * 0.08);
      const grad = ctx.createLinearGradient(0, baseY - 65, 0, baseY + 85);
      const hue = band === 0 ? '60, 255, 195' : band === 1 ? '90, 210, 255' : '180, 120, 255';
      grad.addColorStop(0, `rgba(${hue}, 0)`);
      grad.addColorStop(0.45, `rgba(${hue}, ${(alpha * 0.28).toFixed(3)})`);
      grad.addColorStop(1, `rgba(${hue}, 0)`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(0, baseY + 85);
      for (let x = 0; x <= w; x += 48) {
        const wave = Math.sin(x * 0.0045 + time * (0.35 + band * 0.12) + band * 2) * 34;
        ctx.lineTo(x, baseY + wave - 50);
      }
      ctx.lineTo(w, baseY + 85);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  private drawCelestialBody(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    horizonY: number,
    ocean: OceanEngine,
    mode: GameMode
  ): void {
    const pal = ocean.currentPalette;
    const isBloodMoon = ocean.disaster?.hasBloodMoonGravity && ocean.calmFactor < 0.7;
    const isSunrise = mode === 'sunrise' || mode === 'harbor' || mode === 'departing' || ocean.eyeCalmness > 0.25;

    const cx = w * (isBloodMoon ? 0.52 : 0.76);
    const cy = Math.min(horizonY - 40, h * (isBloodMoon ? 0.24 : 0.34));
    const radius = isBloodMoon ? 68 : 42;

    ctx.save();
    const halo = ctx.createRadialGradient(cx, cy, radius * 0.2, cx, cy, radius * 4.5);
    halo.addColorStop(0, rgbaStr(pal.sunOrMoonColor, isBloodMoon ? 0.58 : 0.42));
    halo.addColorStop(0.35, rgbaStr(pal.accentGlow, 0.16));
    halo.addColorStop(1, rgbaStr(pal.accentGlow, 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 4.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = pal.sunOrMoonColor;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();

    if (isBloodMoon) {
      ctx.fillStyle = 'rgba(120, 18, 36, 0.25)';
      ctx.beginPath();
      ctx.arc(cx - 18, cy - 12, 16, 0, Math.PI * 2);
      ctx.arc(cx + 22, cy + 14, 12, 0, Math.PI * 2);
      ctx.arc(cx + 8, cy - 24, 9, 0, Math.PI * 2);
      ctx.fill();

      const lowG = clamp((1 - ocean.gravityFactor) / 0.64, 0, 1);
      if (lowG > 0.1) {
        ctx.strokeStyle = `rgba(255, 130, 150, ${(lowG * 0.45).toFixed(3)})`;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(cx, cy, radius + 16 + lowG * 34, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    if (isSunrise) {
      const shaftAlpha =
        mode === 'harbor' || mode === 'departing'
          ? 0.08
          : Math.max(ocean.calmFactor * 0.14, ocean.eyeCalmness * 0.22);
      ctx.globalCompositeOperation = 'screen';
      for (let i = -2; i <= 2; i++) {
        ctx.beginPath();
        ctx.moveTo(cx + i * 24, cy);
        ctx.lineTo(cx + i * 165 - 120, h * 0.8);
        ctx.lineTo(cx + i * 165 + 45, h * 0.8);
        ctx.closePath();
        const g = ctx.createLinearGradient(cx, cy, cx + i * 90, h * 0.78);
        g.addColorStop(0, rgbaStr(pal.sunOrMoonColor, shaftAlpha));
        g.addColorStop(1, rgbaStr(pal.sunOrMoonColor, 0));
        ctx.fillStyle = g;
        ctx.fill();
      }
    }
    ctx.restore();
  }

  private drawClouds(ctx: CanvasRenderingContext2D, w: number, h: number, ocean: OceanEngine, camX: number): void {
    const pal = ocean.currentPalette;
    ctx.save();
    for (const c of this.clouds) {
      const parallax = c.layer === 0 ? 0.08 : 0.16;
      const drift = ocean.time * (c.speed + ocean.windX * 0.12);
      const sx = (((c.x + drift - camX * parallax) % (w + 520)) + (w + 520)) % (w + 520) - 260;
      const sy = h * 0.14 + (c.y + 520) * 0.42;
      const r = 46 * c.scale;

      ctx.fillStyle = rgbaStr(pal.cloudColor, c.layer === 0 ? 0.48 : 0.65);
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.arc(sx + r * 0.8, sy + 6, r * 0.78, 0, Math.PI * 2);
      ctx.arc(sx - r * 0.78, sy + 9, r * 0.72, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = rgbaStr(pal.cloudHighlight, 0.22);
      ctx.beginPath();
      ctx.arc(sx + 5, sy - 6, r * 0.72, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawBackWaveLayer(
    ctx: CanvasRenderingContext2D,
    ocean: OceanEngine,
    minX: number,
    maxX: number,
    bottomY: number
  ): void {
    const pal = ocean.currentPalette;
    ctx.save();
    ctx.beginPath();
    const step = 28;
    for (let x = minX; x <= maxX; x += step) {
      const s = ocean.sampleAt(x * 0.72 + 180, 0);
      const y = s.height * 0.65 - 16;
      if (x === minX) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.lineTo(maxX, bottomY);
    ctx.lineTo(minX, bottomY);
    ctx.closePath();
    ctx.fillStyle = rgbaStr(pal.waterMid, 0.62);
    ctx.fill();
    ctx.restore();
  }

  private drawForegroundOcean(
    ctx: CanvasRenderingContext2D,
    ocean: OceanEngine,
    boat: BoatState,
    minX: number,
    maxX: number,
    bottomY: number,
    harborPresence: number
  ): void {
    const pal = ocean.currentPalette;
    const step = 12;
    const surfacePts: { x: number; y: number; foam: number }[] = [];
    for (let x = minX; x <= maxX + step; x += step) {
      const s = ocean.sampleAt(x, 0);
      surfacePts.push({ x, y: s.height, foam: s.foamIntensity });
    }

    ctx.save();

    ctx.beginPath();
    for (let i = 0; i < surfacePts.length; i++) {
      const p = surfacePts[i];
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.lineTo(maxX + step, bottomY);
    ctx.lineTo(minX, bottomY);
    ctx.closePath();

    const waterGrad = ctx.createLinearGradient(0, -100, 0, bottomY);
    waterGrad.addColorStop(0, rgbaStr(pal.waterSurface, 0.76));
    waterGrad.addColorStop(0.28, rgbaStr(pal.waterMid, 0.88));
    waterGrad.addColorStop(1, rgbaStr(pal.waterDeep, 0.97));
    ctx.fillStyle = waterGrad;
    ctx.fill();

    ctx.save();
    ctx.clip();

    // Soft Harbor festoon & lighthouse shimmer reflections on harbor water!
    if (harborPresence > 0.05) {
      ctx.globalCompositeOperation = 'screen';
      for (let i = -3; i <= 3; i++) {
        const rx = i * 52 + Math.sin(ocean.time * 2.2 + i) * 6;
        ctx.fillStyle = `rgba(255, 220, 130, ${(0.14 * harborPresence).toFixed(3)})`;
        ctx.beginPath();
        ctx.ellipse(rx, 24 + (i % 2) * 14, 24, 3.5, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalCompositeOperation = 'source-over';
    }

    // Volcanic Magma Seabed Glow + Aerated Bubble Plumes
    if (ocean.disaster?.hasOceanFire) {
      const magmaGrad = ctx.createLinearGradient(0, 110, 0, bottomY);
      magmaGrad.addColorStop(0, 'rgba(255, 70, 20, 0)');
      magmaGrad.addColorStop(1, `rgba(255, 85, 25, ${(0.55 * (1 - ocean.calmFactor)).toFixed(3)})`);
      ctx.fillStyle = magmaGrad;
      ctx.fillRect(minX, 110, maxX - minX, bottomY - 110);

      for (const p of ocean.bubblePlumes) {
        const fade = p.life < 1 ? p.life : p.life > p.maxLife - 2 ? Math.max(0, (p.maxLife - p.life) / 2) : 1;
        const pg = ctx.createLinearGradient(p.x - p.width * 0.5, 0, p.x + p.width * 0.5, 0);
        pg.addColorStop(0, 'rgba(255, 190, 120, 0)');
        pg.addColorStop(0.5, `rgba(255, 200, 140, ${(0.24 * fade).toFixed(3)})`);
        pg.addColorStop(1, 'rgba(255, 190, 120, 0)');
        ctx.fillStyle = pg;
        ctx.fillRect(p.x - p.width * 0.5, -80, p.width, bottomY + 100);

        ctx.fillStyle = `rgba(255, 230, 180, ${(0.55 * fade).toFixed(3)})`;
        for (let b = 0; b < 14; b++) {
          const bx = p.x + Math.sin(p.phase + b * 2.1) * p.width * 0.38;
          const by = 280 - (((p.phase * 48 + b * 43) % 340) + 340) % 340;
          ctx.beginPath();
          ctx.arc(bx, by, 2.5 + (b % 3) * 1.4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Maelstrom Swirling Vortex Currents
    for (const m of ocean.maelstroms) {
      if (m.depth < 6) continue;
      ctx.strokeStyle = 'rgba(130, 245, 240, 0.35)';
      ctx.lineWidth = 2.5;
      for (let ring = 0; ring < 5; ring++) {
        const ry = m.depth * 0.55 + ring * 38;
        const rx = m.radius * (0.65 - ring * 0.09);
        const shift = Math.sin(m.phase + ring * 1.3) * 18;
        ctx.beginPath();
        ctx.ellipse(m.x + shift, ry, Math.max(20, rx), 10 + ring * 2, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // Bioluminescent Leviathan
    if (ocean.leviathan.active && ocean.leviathan.segments.length > 0) {
      this.drawLeviathan(ctx, ocean);
    }

    ctx.restore();

    // Smooth Glowing Surface Crest & Foam Ribbon
    ctx.beginPath();
    for (let i = 0; i < surfacePts.length; i++) {
      const p = surfacePts[i];
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.strokeStyle = rgbaStr(pal.foamColor, 0.78);
    ctx.lineWidth = 3.6;
    ctx.lineJoin = 'round';
    ctx.stroke();

    ctx.beginPath();
    for (let i = 0; i < surfacePts.length; i++) {
      const p = surfacePts[i];
      if (i === 0) ctx.moveTo(p.x, p.y + 7);
      else ctx.lineTo(p.x, p.y + 7);
    }
    ctx.strokeStyle = rgbaStr(pal.foamColor, 0.22);
    ctx.lineWidth = 7;
    ctx.stroke();

    for (let i = 1; i < surfacePts.length - 1; i += 2) {
      const p = surfacePts[i];
      if (p.foam > 0.35) {
        const slopeAng = Math.atan2(
          surfacePts[i + 1].y - surfacePts[i - 1].y,
          surfacePts[i + 1].x - surfacePts[i - 1].x
        );
        ctx.save();
        ctx.translate(p.x, p.y + 3);
        ctx.rotate(slopeAng);
        ctx.fillStyle = rgbaStr(pal.foamColor, clamp((p.foam - 0.25) * 0.65, 0, 0.7));
        ctx.beginPath();
        ctx.ellipse(0, 0, 10 + p.foam * 10, 2.2 + p.foam * 2.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    // Lantern shimmer reflections on wave crests near boat
    let totalLight = 0;
    for (const b of boat.blocks) {
      if (!b.detached) totalLight += PARTS[b.partId].lightRadius;
    }
    if (totalLight > 20) {
      ctx.globalCompositeOperation = 'screen';
      for (let i = 0; i < surfacePts.length; i += 2) {
        const p = surfacePts[i];
        const dist = Math.abs(p.x - boat.x);
        if (dist < 240) {
          const att = (1 - dist / 240) * clamp(totalLight / 220, 0.25, 1);
          ctx.fillStyle = `rgba(255, 205, 115, ${(att * 0.42).toFixed(3)})`;
          ctx.beginPath();
          ctx.ellipse(p.x, p.y + 6, 14, 3.5, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    ctx.restore();
  }

  private drawLeviathan(ctx: CanvasRenderingContext2D, ocean: OceanEngine): void {
    const lev = ocean.leviathan;
    const segs = lev.segments;
    const g = lev.glowIntensity;
    ctx.save();

    ctx.globalCompositeOperation = 'screen';
    const head = segs[0];
    const aura = ctx.createRadialGradient(head.x, head.y, 12, head.x, head.y, 180);
    aura.addColorStop(0, `rgba(60, 255, 240, ${(0.42 * g).toFixed(3)})`);
    aura.addColorStop(1, 'rgba(20, 140, 180, 0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(head.x, head.y, 180, 0, Math.PI * 2);
    ctx.fill();

    ctx.globalCompositeOperation = 'source-over';
    for (let i = segs.length - 1; i >= 0; i--) {
      const s = segs[i];
      ctx.fillStyle = '#092438';
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = `rgba(105, 255, 245, ${(0.78 * g).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y - s.r * 0.25, Math.max(2.5, s.r * 0.22), 0, Math.PI * 2);
      ctx.fill();
    }

    const finSeg = segs[3];
    if (finSeg) {
      const dir = Math.sign(lev.vx) || 1;
      ctx.fillStyle = 'rgba(20, 85, 115, 0.85)';
      ctx.beginPath();
      ctx.moveTo(finSeg.x, finSeg.y + 8);
      ctx.quadraticCurveTo(finSeg.x - dir * 48, finSeg.y + 52, finSeg.x - dir * 82, finSeg.y + 28);
      ctx.lineTo(finSeg.x - dir * 24, finSeg.y + 12);
      ctx.closePath();
      ctx.fill();
    }

    ctx.fillStyle = '#d4fffb';
    ctx.beginPath();
    ctx.arc(head.x + Math.sign(lev.vx) * 14, head.y - 5, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawFireSlicks(ctx: CanvasRenderingContext2D, ocean: OceanEngine, minX: number, maxX: number): void {
    if (ocean.fireSlicks.length === 0) return;
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    for (const slick of ocean.fireSlicks) {
      if (slick.x + slick.width < minX || slick.x - slick.width > maxX) continue;
      const tongues = Math.max(6, Math.floor(slick.width / 16));
      for (let i = 0; i <= tongues; i++) {
        const u = i / tongues - 0.5;
        const fx = slick.x + u * slick.width;
        const env = 1 - Math.abs(u) * 1.9;
        if (env <= 0) continue;
        const sample = ocean.sampleAt(fx, 0);
        const normalAngle = Math.atan(sample.slope);
        const hFlame = (22 + Math.sin(ocean.time * 11 + i * 1.7 + slick.seed) * 10) * env * slick.intensity;

        ctx.save();
        ctx.translate(fx, sample.height + 2);
        ctx.rotate(normalAngle * 0.55 + clamp(ocean.windX * 0.0025, -0.35, 0.35));

        const fg = ctx.createRadialGradient(0, -hFlame * 0.35, 2, 0, -hFlame * 0.4, hFlame * 1.15);
        fg.addColorStop(0, `rgba(255, 245, 175, ${(0.9 * slick.intensity).toFixed(3)})`);
        fg.addColorStop(0.45, `rgba(255, 115, 28, ${(0.75 * slick.intensity).toFixed(3)})`);
        fg.addColorStop(1, 'rgba(200, 25, 0, 0)');
        ctx.fillStyle = fg;
        ctx.beginPath();
        ctx.ellipse(0, -hFlame * 0.4, 11 + env * 7, hFlame, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
    ctx.restore();
  }

  private drawWaterspouts(ctx: CanvasRenderingContext2D, ocean: OceanEngine): void {
    if (ocean.waterspouts.length === 0) return;
    ctx.save();
    for (const ws of ocean.waterspouts) {
      if (ws.liftStrength < 30) continue;
      const alpha = clamp(ws.liftStrength / 700, 0, 1);
      const baseSample = ocean.sampleAt(ws.x, 0);
      const steps = 16;
      for (let i = 0; i < steps; i++) {
        const t = i / steps;
        const y = baseSample.height - t * ws.height;
        const sway = Math.sin(ws.phase * 0.7 + t * 5.2) * (18 + t * 28);
        const radius = lerp(24, ws.radius * 1.28, Math.pow(t, 1.35));
        ctx.fillStyle = `rgba(185, 232, 238, ${(alpha * (0.28 - t * 0.12)).toFixed(3)})`;
        ctx.beginPath();
        ctx.ellipse(ws.x + sway, y, radius, 12 + t * 14, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = `rgba(230, 250, 255, ${(alpha * 0.32).toFixed(3)})`;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(ws.x + sway, y, radius * 0.85, ws.phase + i, ws.phase + i + Math.PI * 1.2);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private drawLightning(ctx: CanvasRenderingContext2D, entities: WorldEntities): void {
    if (entities.lightningBolts.length === 0) return;
    ctx.save();
    for (const lb of entities.lightningBolts) {
      ctx.strokeStyle = lb.capturedByRod
        ? `rgba(120, 255, 255, ${lb.alpha.toFixed(3)})`
        : `rgba(225, 244, 255, ${lb.alpha.toFixed(3)})`;
      ctx.lineWidth = lb.capturedByRod ? 5.5 : 3.5;
      ctx.shadowColor = lb.capturedByRod ? '#54ffff' : '#a8d8ff';
      ctx.shadowBlur = 18;
      ctx.beginPath();
      lb.points.forEach((pt, idx) => {
        if (idx === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      });
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawMeteors(ctx: CanvasRenderingContext2D, entities: WorldEntities): void {
    if (entities.meteors.length === 0) return;
    ctx.save();
    for (const m of entities.meteors) {
      for (let i = 1; i < m.trail.length; i++) {
        const t = i / m.trail.length;
        ctx.strokeStyle = rgbaStr(m.color, t * 0.72);
        ctx.lineWidth = m.radius * t * 1.3;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(m.trail[i - 1].x, m.trail[i - 1].y);
        ctx.lineTo(m.trail[i].x, m.trail[i].y);
        ctx.stroke();
      }
      ctx.fillStyle = '#fff9e6';
      ctx.shadowColor = m.color;
      ctx.shadowBlur = 22;
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawIcebergs(ctx: CanvasRenderingContext2D, entities: WorldEntities): void {
    for (const ice of entities.icebergs) {
      ctx.save();
      ctx.translate(ice.x, ice.y);
      ctx.rotate(ice.angle);

      ctx.beginPath();
      ice.vertices.forEach((v, idx) => {
        if (idx === 0) ctx.moveTo(v.x, v.y);
        else ctx.lineTo(v.x, v.y);
      });
      ctx.closePath();

      const grad = ctx.createLinearGradient(0, -ice.radius, 0, ice.radius);
      grad.addColorStop(0, '#eefaff');
      grad.addColorStop(0.45, '#a8e1f5');
      grad.addColorStop(1, '#4c9ec4');
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(0, -ice.radius * 0.7);
      ctx.lineTo(-ice.radius * 0.25, 0);
      ctx.lineTo(ice.radius * 0.35, ice.radius * 0.45);
      ctx.stroke();

      ctx.restore();
    }
  }

  private drawCrates(ctx: CanvasRenderingContext2D, entities: WorldEntities, time: number): void {
    for (const c of entities.crates) {
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.rotate(c.angle);

      const glowColor = c.kind === 'relic' ? '#70ffe8' : c.kind === 'rare' ? '#ffda6b' : '#f5c37a';
      const pulse = 0.65 + 0.35 * Math.sin(c.glowPhase + time);
      const rad = ctx.createRadialGradient(0, 0, 4, 0, 0, c.kind === 'relic' ? 38 : 26);
      rad.addColorStop(0, rgbaStr(glowColor, 0.45 * pulse));
      rad.addColorStop(1, rgbaStr(glowColor, 0));
      ctx.fillStyle = rad;
      ctx.beginPath();
      ctx.arc(0, 0, c.kind === 'relic' ? 38 : 26, 0, Math.PI * 2);
      ctx.fill();

      if (c.kind === 'driftwood') {
        ctx.fillStyle = '#996c45';
        ctx.fillRect(-14, -5, 28, 10);
        ctx.strokeStyle = '#5c3c20';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(-14, -5, 28, 10);
      } else {
        const s = c.kind === 'relic' ? 24 : 20;
        const h = s * 0.5;
        ctx.fillStyle = c.kind === 'relic' ? '#2c7d87' : c.kind === 'rare' ? '#c98838' : '#b87a42';
        ctx.fillRect(-h, -h, s, s);
        ctx.strokeStyle = c.kind === 'relic' ? '#91fff0' : '#f7d894';
        ctx.lineWidth = 2;
        ctx.strokeRect(-h, -h, s, s);
        ctx.beginPath();
        ctx.moveTo(-h, -h);
        ctx.lineTo(h, h);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private drawSalvageCables(ctx: CanvasRenderingContext2D, boat: BoatState, entities: WorldEntities): void {
    const crane = boat.blocks.find((b) => !b.detached && b.partId === 'salvage_net');
    if (!crane) return;
    ctx.save();
    ctx.strokeStyle = '#f2d085';
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    for (const c of entities.crates) {
      if (c.beingReeled) {
        ctx.beginPath();
        ctx.moveTo(crane.wx, crane.wy - 8);
        ctx.lineTo(c.x, c.y);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private drawSeaAnchor(ctx: CanvasRenderingContext2D, boat: BoatState): void {
    if (!boat.seaAnchorDeployed || boat.anchorRope.length < 2) return;
    ctx.save();
    ctx.strokeStyle = '#d9c298';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    boat.anchorRope.forEach((n, idx) => {
      if (idx === 0) ctx.moveTo(n.x, n.y);
      else ctx.lineTo(n.x, n.y);
    });
    ctx.stroke();

    const tip = boat.anchorRope[boat.anchorRope.length - 1];
    const prev = boat.anchorRope[boat.anchorRope.length - 2];
    const ang = Math.atan2(tip.y - prev.y, tip.x - prev.x);
    ctx.translate(tip.x, tip.y);
    ctx.rotate(ang);
    ctx.fillStyle = '#e88b4f';
    ctx.beginPath();
    ctx.arc(0, 0, 16, -Math.PI * 0.55, Math.PI * 0.55);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#fff0d1';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();
  }

  /**
   * Renders multi-block Floating Wreck Chunks with full per-block transforms & damage wear!
   */
  private drawWreckChunks(
    ctx: CanvasRenderingContext2D,
    entities: WorldEntities,
    opts: RenderOptions,
    ocean: OceanEngine
  ): void {
    for (const chunk of entities.wreckChunks) {
      const fade = chunk.life > chunk.maxLife - 3 ? clamp((chunk.maxLife - chunk.life) / 3, 0, 1) : 1;
      ctx.save();
      ctx.globalAlpha = fade;
      for (const b of chunk.blocks) {
        ctx.save();
        ctx.translate(b.wx, b.wy);
        ctx.rotate(chunk.angle);
        drawShipPart(ctx, b.partId, b, {
          time: ocean.time,
          windX: ocean.windX,
          palette: opts.palette,
          mascotType: opts.mascotType,
          boosterActive: false,
          capacitorActive: false,
          rotation: b.rotation,
          flipX: b.flipX,
          flipY: b.flipY,
          boatAngle: chunk.angle,
        });
        ctx.restore();
      }
      ctx.restore();
    }
  }

  private drawDrydockGrid(ctx: CanvasRenderingContext2D, opts: RenderOptions): void {
    const cols = opts.drydockCols;
    const rows = opts.drydockRows;
    const ox = opts.gridOriginWorldX;
    const oy = opts.gridOriginWorldY;
    const gw = cols * BLOCK_SIZE;
    const gh = rows * BLOCK_SIZE;

    ctx.save();
    ctx.fillStyle = 'rgba(12, 27, 40, 0.28)';
    ctx.fillRect(ox, oy, gw, gh);

    ctx.strokeStyle = 'rgba(225, 244, 255, 0.2)';
    ctx.lineWidth = 1;
    for (let c = 0; c <= cols; c++) {
      ctx.beginPath();
      ctx.moveTo(ox + c * BLOCK_SIZE, oy);
      ctx.lineTo(ox + c * BLOCK_SIZE, oy + gh);
      ctx.stroke();
    }
    for (let r = 0; r <= rows; r++) {
      ctx.beginPath();
      ctx.moveTo(ox, oy + r * BLOCK_SIZE);
      ctx.lineTo(ox + gw, oy + r * BLOCK_SIZE);
      ctx.stroke();
    }

    // Crisp outer drafting frame
    ctx.strokeStyle = 'rgba(245, 206, 130, 0.42)';
    ctx.lineWidth = 1.6;
    ctx.strokeRect(ox, oy, gw, gh);

    // Waterline guide inside grid
    ctx.strokeStyle = 'rgba(125, 232, 255, 0.55)';
    ctx.setLineDash([6, 6]);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(ox - 16, 0);
    ctx.lineTo(ox + gw + 16, 0);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = 'rgba(255, 240, 198, 0.72)';
    ctx.font = '600 10.5px system-ui, sans-serif';
    ctx.fillText('BOW ➔', ox + gw - 42, oy - 8);

    // Hover cell highlight + translucent Ghost Preview + Orientation Vector Arrow!
    if (opts.hoverCell) {
      const { gx, gy } = opts.hoverCell;
      if (gx >= 0 && gx < cols && gy >= 0 && gy < rows) {
        const cx = ox + (gx + 0.5) * BLOCK_SIZE;
        const cy = oy + (gy + 0.5) * BLOCK_SIZE;
        ctx.fillStyle = 'rgba(255, 224, 140, 0.18)';
        ctx.fillRect(ox + gx * BLOCK_SIZE, oy + gy * BLOCK_SIZE, BLOCK_SIZE, BLOCK_SIZE);
        ctx.strokeStyle = '#ffda78';
        ctx.lineWidth = 1.8;
        ctx.strokeRect(ox + gx * BLOCK_SIZE + 1, oy + gy * BLOCK_SIZE + 1, BLOCK_SIZE - 2, BLOCK_SIZE - 2);

        ctx.save();
        ctx.translate(cx, cy);
        drawShipPart(ctx, opts.selectedPart, null, {
          time: performance.now() * 0.001,
          windX: 30,
          palette: opts.palette,
          mascotType: opts.mascotType,
          boosterActive: false,
          capacitorActive: false,
          rotation: opts.placementRotation,
          flipX: opts.placementFlipX,
          flipY: opts.placementFlipY,
          isGhost: true,
        });
        drawPartOrientationVector(
          ctx,
          opts.selectedPart,
          opts.placementRotation,
          opts.placementFlipX,
          opts.placementFlipY
        );
        ctx.restore();
      }
    }

    ctx.restore();
  }

  private drawBoat(
    ctx: CanvasRenderingContext2D,
    boat: BoatState,
    ocean: OceanEngine,
    opts: RenderOptions
  ): void {
    for (const b of boat.blocks) {
      if (b.detached) continue;
      ctx.save();
      ctx.translate(b.wx, b.wy);
      ctx.rotate(boat.angle);
      drawShipPart(ctx, b.partId, b, {
        time: ocean.time,
        windX: ocean.windX,
        palette: opts.palette,
        mascotType: opts.mascotType,
        boosterActive: boat.boosterActiveTimer > 0,
        capacitorActive: boat.capacitorSurgeTimer > 0,
        rotation: b.rotation,
        flipX: b.flipX,
        flipY: b.flipY,
        boatAngle: boat.angle,
      });
      ctx.restore();
    }

    // Verlet Pennant Ribbons in world space
    for (const b of boat.blocks) {
      if (b.detached || b.partId !== 'windsock' || b.verlet.length < 2) continue;
      ctx.save();
      ctx.beginPath();
      const first = b.verlet[0];
      ctx.moveTo(first.x, first.y - 5);
      for (let i = 1; i < b.verlet.length; i++) {
        const w = 5 * (1 - i / b.verlet.length);
        ctx.lineTo(b.verlet[i].x, b.verlet[i].y - w);
      }
      for (let i = b.verlet.length - 1; i >= 0; i--) {
        const w = 5 * (1 - i / b.verlet.length);
        ctx.lineTo(b.verlet[i].x, b.verlet[i].y + w);
      }
      ctx.closePath();
      ctx.fillStyle = opts.palette.flagColor;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }

    if (boat.capacitorSurgeTimer > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      const pulse = 0.4 + 0.3 * Math.sin(ocean.time * 12);
      const g = ctx.createRadialGradient(boat.x, boat.y, 10, boat.x, boat.y, 115);
      g.addColorStop(0, `rgba(110, 245, 255, ${(0.24 * pulse).toFixed(3)})`);
      g.addColorStop(1, 'rgba(110, 245, 255, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(boat.x, boat.y, 115, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawDynamicLights(
    ctx: CanvasRenderingContext2D,
    boat: BoatState,
    ocean: OceanEngine,
    ambientLight: number,
    harborPresence: number,
    drydockCols: number
  ): void {
    const darkness = clamp(1.18 - ambientLight, 0.2, 0.95);
    ctx.save();
    ctx.globalCompositeOperation = 'screen';

    // Boat lantern, cabin & brazier glows
    for (const b of boat.blocks) {
      if (b.detached) continue;
      const def = PARTS[b.partId];
      if (def.lightRadius <= 0) continue;
      const flick = 0.92 + 0.08 * Math.sin(ocean.time * 7 + b.gx * 2.1);
      const r = def.lightRadius * flick;
      const color =
        b.partId === 'lightning_rod'
          ? '120, 238, 255'
          : b.partId === 'gyro_stabilizer'
            ? '110, 225, 255'
            : b.partId === 'obsidian_hull'
              ? '255, 110, 50'
              : '255, 198, 105';
      const grad = ctx.createRadialGradient(b.wx, b.wy, 4, b.wx, b.wy, r);
      grad.addColorStop(0, `rgba(${color}, ${(0.48 * darkness).toFixed(3)})`);
      grad.addColorStop(0.45, `rgba(${color}, ${(0.18 * darkness).toFixed(3)})`);
      grad.addColorStop(1, `rgba(${color}, 0)`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(b.wx, b.wy, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Warm overhead Harbor festoon string light halos!
    if (harborPresence > 0.05) {
      const gantryHalf = drydockCols * BLOCK_SIZE * 0.5 + 48;
      const topY = -205;
      for (let i = 1; i < 9; i += 2) {
        const t = i / 9;
        const bx = lerp(-gantryHalf, gantryHalf, t);
        const by = topY + 4 * t * (1 - t) * 28;
        const g = ctx.createRadialGradient(bx, by, 2, bx, by, 54);
        g.addColorStop(0, `rgba(255, 222, 130, ${(0.28 * harborPresence).toFixed(3)})`);
        g.addColorStop(1, 'rgba(255, 200, 100, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(bx, by, 54, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  private drawParticles(ctx: CanvasRenderingContext2D, entities: WorldEntities): void {
    ctx.save();
    for (let i = 0; i < entities.particles.length; i++) {
      const p = entities.particles[i];
      const t = 1 - p.life / p.maxLife;
      const alpha = p.alpha * t;
      if (alpha <= 0.01) continue;

      if (p.kind === 'rain') {
        ctx.strokeStyle = rgbaStr(p.color, alpha);
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.025, p.y - p.vy * 0.025);
        ctx.stroke();
      } else if (p.kind === 'ring') {
        ctx.strokeStyle = rgbaStr(p.color, alpha);
        ctx.lineWidth = 2.2 * t;
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, p.size, p.size * 0.55, 0, 0, Math.PI * 2);
        ctx.stroke();
      } else if (p.kind === 'splinter') {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.angle ?? 0);
        ctx.fillStyle = rgbaStr(p.color, alpha);
        ctx.fillRect(-p.size * 0.5, -1.6, p.size, 3.2);
        ctx.restore();
      } else if (p.kind === 'rivet' || p.kind === 'cork') {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.angle ?? 0);
        ctx.fillStyle = rgbaStr(p.color, alpha);
        ctx.fillRect(-p.size * 0.5, -p.size * 0.5, p.size, p.size);
        ctx.restore();
      } else if (p.kind === 'glass' || p.kind === 'iceShard') {
        ctx.fillStyle = rgbaStr(p.color, alpha);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y - p.size);
        ctx.lineTo(p.x + p.size * 0.6, p.y);
        ctx.lineTo(p.x, p.y + p.size * 0.75);
        ctx.lineTo(p.x - p.size * 0.6, p.y);
        ctx.closePath();
        ctx.fill();
      } else if (p.kind === 'fire' || p.kind === 'ember' || p.kind === 'bio' || p.kind === 'spark') {
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        ctx.fillStyle = rgbaStr(p.color, alpha);
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (0.4 + 0.6 * t), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else {
        ctx.fillStyle = rgbaStr(p.color, alpha);
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  private drawEngineeringOverlay(ctx: CanvasRenderingContext2D, boat: BoatState, calmDock: boolean): void {
    ctx.save();

    // Weight Center (amber crosshair)
    ctx.strokeStyle = '#ffbf47';
    ctx.fillStyle = '#ffbf47';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(boat.x, boat.y, 8.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(boat.x - 12, boat.y);
    ctx.lineTo(boat.x + 12, boat.y);
    ctx.moveTo(boat.x, boat.y - 12);
    ctx.lineTo(boat.x, boat.y + 12);
    ctx.stroke();
    drawCanvasPillLabel(ctx, 'Weight Center', boat.x + 14, boat.y + 12, '#ffbf47', 'left');

    // Float Center (cyan diamond)
    if (!calmDock || boat.totalBuoyancyForce > 0) {
      const bx = boat.cobWorldX;
      const by = boat.cobWorldY;
      ctx.strokeStyle = '#5ee6dc';
      ctx.fillStyle = '#5ee6dc';
      ctx.beginPath();
      ctx.moveTo(bx, by - 8.5);
      ctx.lineTo(bx + 8.5, by);
      ctx.lineTo(bx, by + 8.5);
      ctx.lineTo(bx - 8.5, by);
      ctx.closePath();
      ctx.stroke();
      drawCanvasPillLabel(ctx, 'Float Center', bx - 14, by - 14, '#5ee6dc', 'right');

      ctx.strokeStyle = 'rgba(255,255,255,0.48)';
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(boat.x, boat.y);
      ctx.lineTo(bx, by);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Compact live Lift Ratio + 1-line stability hint in Drydock!
    const liftPct = Math.round(boat.buoyancyRatio * 100);
    const label = calmDock
      ? `Lift ${liftPct}% of Weight · Keep Float above Weight for stability`
      : `Lift ${liftPct}% of Weight`;
    const color = liftPct >= 150 ? '#5ee6dc' : liftPct >= 115 ? '#ffcf6b' : '#ff7a66';
    drawCanvasPillLabel(ctx, label, boat.x, boat.y - 88, color, 'center');

    ctx.restore();
  }
}

function drawCanvasPillLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
  align: 'left' | 'right' | 'center'
): void {
  ctx.save();
  ctx.font = '700 11px system-ui, sans-serif';
  const tw = ctx.measureText(text).width;
  const pw = tw + 14;
  const ph = 19;
  const rx = align === 'center' ? x - pw * 0.5 : align === 'left' ? x : x - pw;
  const ry = y - ph * 0.5;
  ctx.fillStyle = 'rgba(9, 20, 31, 0.82)';
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.roundRect(rx, ry, pw, ph, 9.5);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, rx + pw * 0.5, ry + ph * 0.5 + 0.5);
  ctx.restore();
}
