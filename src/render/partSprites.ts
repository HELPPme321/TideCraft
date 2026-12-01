import {
  BlockRuntimeState,
  MascotType,
  PaintPalette,
  PartId,
  PartRotation,
  WreckChunkBlock,
} from '../types';
import { BLOCK_SIZE, PARTS, transformPartVector } from '../data/parts';
import { clamp, rgbaStr } from '../utils/math';

export interface PartDrawContext {
  time: number;
  windX: number;
  palette: PaintPalette;
  mascotType: MascotType;
  boosterActive: boolean;
  capacitorActive: boolean;
  rotation?: PartRotation;
  flipX?: boolean;
  flipY?: boolean;
  boatAngle?: number;
  isGhost?: boolean;
}

type WearState = Pick<
  BlockRuntimeState | WreckChunkBlock,
  'hp' | 'maxHp' | 'scorch' | 'dent' | 'breached' | 'onFire' | 'floodWater' | 'submerged'
> & {
  stress?: number;
  temperature?: number;
  iceMass?: number;
  rotorAngle?: number;
  pendulumAngle?: number;
  sprinklerActive?: boolean;
  mascotDuck?: number;
  mascotLookAngle?: number;
  gx?: number;
  verlet?: BlockRuntimeState['verlet'];
};

/**
 * Draws a single ship part centered at (0, 0) within [-BLOCK_SIZE/2, +BLOCK_SIZE/2],
 * applying rotation/flip transforms, smart gravity-aligned attachments, and progressive wear.
 */
export function drawShipPart(
  ctx: CanvasRenderingContext2D,
  partId: PartId,
  state: WearState | null,
  info: PartDrawContext
): void {
  const s = BLOCK_SIZE;
  const h = s * 0.5;
  const pal = info.palette;
  const def = PARTS[partId];
  const rot: PartRotation = info.rotation ?? 0;
  const flipX = Boolean(info.flipX);
  const flipY = Boolean(info.flipY);

  ctx.save();
  if (info.isGhost) {
    ctx.globalAlpha = 0.62;
  }

  // Apply exact part orientation transform (matching transformPartVector!)
  if (rot !== 0) {
    ctx.rotate((rot * Math.PI) / 180);
  }
  if (flipX || flipY) {
    ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
  }

  switch (partId) {
    case 'timber_hull': {
      roundRect(ctx, -h + 1, -h + 1, s - 2, s - 2, 4);
      ctx.fillStyle = pal.woodPrimary;
      ctx.fill();
      ctx.strokeStyle = pal.woodSecondary;
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.strokeStyle = pal.woodSecondary;
      ctx.lineWidth = 1.2;
      for (const py of [-h + 11, 0, h - 11]) {
        ctx.beginPath();
        ctx.moveTo(-h + 2, py);
        ctx.lineTo(h - 2, py);
        ctx.stroke();
      }
      ctx.fillStyle = rgbaStr(pal.woodTrim, 0.35);
      ctx.fillRect(-h + 2, -h + 2, s - 4, 4);
      ctx.fillStyle = '#e5c17b';
      for (const nx of [-h + 5, h - 5]) {
        for (const ny of [-h + 6, h - 6]) {
          ctx.beginPath();
          ctx.arc(nx, ny, 1.3, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      break;
    }

    case 'cork_pontoon': {
      roundRect(ctx, -h + 1, -h + 3, s - 2, s - 6, 12);
      ctx.fillStyle = '#cfa26d';
      ctx.fill();
      ctx.strokeStyle = '#875f35';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = 'rgba(92,58,24,0.35)';
      ctx.fillRect(-7, -5, 3, 2);
      ctx.fillRect(4, 3, 3, 2);
      ctx.fillRect(-2, 6, 2, 2);
      ctx.fillRect(6, -6, 2, 2);

      ctx.fillStyle = pal.woodTrim;
      ctx.fillRect(-9, -h + 3, 4, s - 6);
      ctx.fillRect(5, -h + 3, 4, s - 6);
      break;
    }

    case 'steel_hull': {
      roundRect(ctx, -h + 1, -h + 1, s - 2, s - 2, 3);
      ctx.fillStyle = pal.steelPrimary;
      ctx.fill();
      ctx.strokeStyle = '#2c3945';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = rgbaStr(pal.steelAccent, 0.28);
      ctx.beginPath();
      ctx.moveTo(-h + 3, -h + 3);
      ctx.lineTo(h - 3, -h + 3);
      ctx.lineTo(-h + 3, h - 3);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = pal.steelAccent;
      for (const rx of [-h + 5, 0, h - 5]) {
        for (const ry of [-h + 5, h - 5]) {
          ctx.beginPath();
          ctx.arc(rx, ry, 1.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      break;
    }

    case 'obsidian_hull': {
      roundRect(ctx, -h + 1, -h + 1, s - 2, s - 2, 5);
      const grad = ctx.createLinearGradient(-h, -h, h, h);
      grad.addColorStop(0, '#362d47');
      grad.addColorStop(0.5, '#1d1829');
      grad.addColorStop(1, '#2b2038');
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.strokeStyle = '#ff7b3b';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255, 165, 92, 0.55)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const px = Math.cos(a) * 10;
        const py = Math.sin(a) * 10;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.stroke();
      break;
    }

    case 'air_bumper': {
      roundRect(ctx, -h + 1, -h + 2, s - 2, s - 4, 13);
      ctx.fillStyle = '#e86850';
      ctx.fill();
      ctx.strokeStyle = '#8c2d20';
      ctx.lineWidth = 2;
      ctx.stroke();

      roundRect(ctx, -h + 5, -h + 5, s - 10, 7, 4);
      ctx.fillStyle = 'rgba(255,245,235,0.45)';
      ctx.fill();

      ctx.fillStyle = '#f7f2e7';
      ctx.fillRect(-4, -h + 2, 8, s - 4);
      break;
    }

    case 'iron_keel': {
      ctx.beginPath();
      ctx.moveTo(-h + 5, -h + 1);
      ctx.lineTo(h - 5, -h + 1);
      ctx.lineTo(h - 9, h - 2);
      ctx.quadraticCurveTo(0, h + 3, -h + 9, h - 2);
      ctx.closePath();
      ctx.fillStyle = '#2f3842';
      ctx.fill();
      ctx.strokeStyle = '#181e24';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = '#5c6b7a';
      ctx.beginPath();
      ctx.ellipse(0, 6, 7, 5, 0, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'wave_bow': {
      ctx.beginPath();
      ctx.moveTo(-h + 1, -h + 1);
      ctx.lineTo(h + 2, -h + 3);
      ctx.quadraticCurveTo(h - 2, 6, -h + 1, h - 1);
      ctx.closePath();
      ctx.fillStyle = pal.woodPrimary;
      ctx.fill();
      ctx.strokeStyle = pal.woodSecondary;
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.strokeStyle = pal.woodTrim;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(-h + 2, -h + 6);
      ctx.lineTo(h - 2, -h + 7);
      ctx.stroke();
      break;
    }

    case 'icebreaker_bow': {
      ctx.beginPath();
      ctx.moveTo(-h + 1, -h + 1);
      ctx.lineTo(h + 4, -h + 4);
      ctx.lineTo(h + 1, 2);
      ctx.lineTo(-h + 1, h - 1);
      ctx.closePath();
      ctx.fillStyle = pal.steelPrimary;
      ctx.fill();
      ctx.strokeStyle = '#202b36';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.strokeStyle = '#d9f2ff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(h + 3, -h + 4);
      ctx.lineTo(h + 1, 2);
      ctx.lineTo(-h + 3, h - 2);
      ctx.stroke();
      break;
    }

    case 'hydrofoil': {
      ctx.strokeStyle = pal.steelAccent;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(-2, -h + 1);
      ctx.lineTo(0, 6);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(-h + 2, 10);
      ctx.quadraticCurveTo(0, 1, h - 1, 5);
      ctx.lineTo(h - 3, 9);
      ctx.quadraticCurveTo(0, 7, -h + 2, 12);
      ctx.closePath();
      ctx.fillStyle = '#3dc7d9';
      ctx.fill();
      ctx.strokeStyle = '#1b5d6b';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      break;
    }

    case 'sea_anchor': {
      roundRect(ctx, -h + 4, -h + 4, s - 8, s - 8, 5);
      ctx.fillStyle = '#5c4b3c';
      ctx.fill();
      ctx.strokeStyle = '#2e241b';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      ctx.strokeStyle = '#f0c66c';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(0, -8);
      ctx.lineTo(0, 7);
      ctx.moveTo(-6, -3);
      ctx.lineTo(6, -3);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 3, 7, 0.2 * Math.PI, 0.8 * Math.PI);
      ctx.stroke();
      break;
    }

    case 'canvas_sail': {
      ctx.fillStyle = '#734828';
      ctx.fillRect(-3, -h - 14, 5, s + 14);

      const windSign = flipX ? -1 : 1;
      const billow = clamp(info.windX * windSign * 0.14, -10, 18);
      const flutter = Math.sin(info.time * 8 + (state?.gx ?? 0)) * 2.2;

      ctx.beginPath();
      ctx.moveTo(2, -h - 12);
      ctx.quadraticCurveTo(14 + billow + flutter, -4, 10 + billow * 0.7, h - 4);
      ctx.lineTo(2, h - 4);
      ctx.closePath();
      ctx.fillStyle = pal.sailColor;
      ctx.fill();
      ctx.strokeStyle = '#b8a993';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      ctx.strokeStyle = pal.sailStripe;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(2, -2);
      ctx.quadraticCurveTo(10 + billow * 0.75, -2, 10 + billow * 0.65, 0);
      ctx.stroke();
      break;
    }

    case 'flettner_rotor': {
      const rotAng = state?.rotorAngle ?? info.time * 5;
      ctx.fillStyle = pal.steelPrimary;
      ctx.fillRect(-10, h - 6, 20, 6);

      const grad = ctx.createLinearGradient(-10, 0, 10, 0);
      grad.addColorStop(0, '#c8d6de');
      grad.addColorStop(0.45, '#ffffff');
      grad.addColorStop(1, '#8499a8');
      ctx.fillStyle = grad;
      roundRect(ctx, -10, -h - 12, 20, s + 8, 3);
      ctx.fill();
      ctx.strokeStyle = '#3b4e5c';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      const offset = ((rotAng * 4) % 16 + 16) % 16;
      ctx.save();
      ctx.beginPath();
      ctx.rect(-9, -h - 11, 18, s + 6);
      ctx.clip();
      ctx.strokeStyle = pal.sailStripe;
      ctx.lineWidth = 3.5;
      for (let y = -h - 24; y < h + 12; y += 16) {
        ctx.beginPath();
        ctx.moveTo(-12, y + offset);
        ctx.lineTo(12, y + offset - 8);
        ctx.stroke();
      }
      ctx.restore();

      ctx.fillStyle = pal.steelAccent;
      ctx.fillRect(-14, -h - 14, 28, 4);
      break;
    }

    case 'steam_propeller': {
      roundRect(ctx, -h + 2, -h + 2, s - 4, s - 4, 4);
      ctx.fillStyle = pal.woodSecondary;
      ctx.fill();
      ctx.strokeStyle = '#3d2514';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      // Forward directional brass exhaust cowl on left (-X), thrust pushes right (+X)
      ctx.fillStyle = '#80572c';
      ctx.fillRect(-h, -6, 5, 12);

      ctx.fillStyle = '#c98e42';
      ctx.beginPath();
      ctx.arc(1, 0, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#6e4516';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      const ang = state?.rotorAngle ?? info.time * 4;
      ctx.save();
      ctx.translate(1, 0);
      ctx.rotate(ang);
      ctx.strokeStyle = '#ffe1a1';
      ctx.lineWidth = 2.6;
      for (let i = 0; i < 4; i++) {
        ctx.rotate(Math.PI * 0.5);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(11, 0);
        ctx.stroke();
      }
      ctx.restore();

      ctx.fillStyle = '#3b2412';
      ctx.beginPath();
      ctx.arc(1, 0, 3.2, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'water_jet': {
      roundRect(ctx, -h + 4, -h + 4, s - 6, s - 8, 6);
      ctx.fillStyle = '#365873';
      ctx.fill();
      ctx.strokeStyle = '#182b3b';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(-h + 4, -7);
      ctx.lineTo(-h - 3, -10);
      ctx.lineTo(-h - 3, 10);
      ctx.lineTo(-h + 4, 7);
      ctx.closePath();
      ctx.fillStyle = '#9ec4d6';
      ctx.fill();

      ctx.fillStyle = info.boosterActive ? '#59ffff' : '#40a8c4';
      ctx.beginPath();
      ctx.arc(2, 0, 5.5, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'sealed_cabin': {
      roundRect(ctx, -h + 1, -h + 3, s - 2, s - 4, 4);
      ctx.fillStyle = pal.woodTrim;
      ctx.fill();
      ctx.strokeStyle = pal.woodSecondary;
      ctx.lineWidth = 1.8;
      ctx.stroke();

      ctx.fillStyle = pal.cabinRoof;
      roundRect(ctx, -h - 1, -h - 1, s + 2, 9, 4);
      ctx.fill();
      ctx.strokeStyle = '#1c3330';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      ctx.fillStyle = '#ffdf85';
      ctx.beginPath();
      ctx.arc(2, 2, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#b57b33';
      ctx.lineWidth = 2.4;
      ctx.stroke();

      ctx.strokeStyle = '#b57b33';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-5, 2);
      ctx.lineTo(9, 2);
      ctx.moveTo(2, -5);
      ctx.lineTo(2, 9);
      ctx.stroke();
      break;
    }

    case 'bilge_pump': {
      roundRect(ctx, -h + 2, -h + 2, s - 4, s - 4, 4);
      ctx.fillStyle = '#33616e';
      ctx.fill();
      ctx.strokeStyle = '#1a3840';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      const bob = Math.sin(info.time * 9) * 2.5;
      ctx.fillStyle = '#d9a44a';
      ctx.fillRect(-5, -8 + bob, 10, 14);
      ctx.fillStyle = '#8ef0ff';
      ctx.fillRect(-h, -4, 6, 6);
      break;
    }

    case 'deck_sprinkler': {
      ctx.fillStyle = pal.steelPrimary;
      ctx.fillRect(-10, h - 7, 20, 7);
      ctx.fillStyle = '#d69c45';
      ctx.fillRect(-4, -4, 8, 15);
      ctx.beginPath();
      ctx.arc(0, -6, 7.5, Math.PI, 0);
      ctx.fillStyle = state?.sprinklerActive ? '#70eeff' : '#e8be6b';
      ctx.fill();
      ctx.strokeStyle = '#734b19';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      break;
    }

    case 'steam_heater': {
      roundRect(ctx, -11, -7, 22, 22, 5);
      ctx.fillStyle = '#b35f34';
      ctx.fill();
      ctx.strokeStyle = '#5c2a12';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      const flicker = 0.8 + Math.sin(info.time * 13) * 0.2;
      ctx.fillStyle = `rgba(255, 195, 75, ${flicker})`;
      roundRect(ctx, -6, -1, 12, 10, 2);
      ctx.fill();

      ctx.strokeStyle = '#5c2a12';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(-2, -1);
      ctx.lineTo(-2, 9);
      ctx.moveTo(2, -1);
      ctx.lineTo(2, 9);
      ctx.stroke();

      ctx.fillStyle = '#d9884a';
      ctx.fillRect(-13, -10, 26, 4);
      break;
    }

    case 'lightning_rod': {
      ctx.fillStyle = '#475566';
      ctx.fillRect(-9, h - 7, 18, 7);

      ctx.strokeStyle = '#e89d54';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(0, h - 7);
      ctx.lineTo(0, -h - 10);
      ctx.stroke();

      const glow = info.capacitorActive ? '#80ffff' : '#6dc5e0';
      ctx.strokeStyle = glow;
      ctx.lineWidth = 2.2;
      for (const ry of [4, -3, -10]) {
        ctx.beginPath();
        ctx.moveTo(-6, ry);
        ctx.lineTo(6, ry);
        ctx.stroke();
      }

      ctx.fillStyle = info.capacitorActive ? '#ffffff' : '#ffcf6b';
      ctx.beginPath();
      ctx.arc(0, -h - 10, 3.8, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'gyro_stabilizer': {
      roundRect(ctx, -h + 2, -h + 2, s - 4, s - 4, 5);
      ctx.fillStyle = '#2a3747';
      ctx.fill();
      ctx.strokeStyle = '#7b93ab';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      ctx.strokeStyle = '#e0b354';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, 0, 11, 0, Math.PI * 2);
      ctx.stroke();

      const spin = info.time * 11;
      ctx.save();
      ctx.rotate(spin);
      ctx.strokeStyle = '#6cf0ff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(0, 0, 8, 4, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      break;
    }

    case 'salvage_net': {
      ctx.fillStyle = '#634328';
      ctx.fillRect(-10, h - 6, 20, 6);

      ctx.strokeStyle = '#c98e42';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-4, h - 6);
      ctx.lineTo(-4, -8);
      ctx.lineTo(10, -12);
      ctx.stroke();

      ctx.strokeStyle = '#d9e3eb';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(10, -12);
      ctx.lineTo(10, 2);
      ctx.arc(8, 4, 3, 0, Math.PI);
      ctx.stroke();
      break;
    }

    case 'brass_lantern': {
      // Bracket transforms with rotation/flip, while hanging lantern bulb obeys real gravity!
      const swing = state?.pendulumAngle ?? Math.sin(info.time * 2.2) * 0.14;
      ctx.strokeStyle = '#d49d46';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(-6, h - 1);
      ctx.lineTo(-6, -12);
      ctx.quadraticCurveTo(-6, -16, 4, -14);
      ctx.stroke();

      ctx.save();
      ctx.translate(4, -13);
      // Undo local flip/rot so hanging lantern always points down with gravity!
      if (flipX || flipY) ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
      if (rot !== 0) ctx.rotate((-rot * Math.PI) / 180);
      ctx.rotate(swing);
      roundRect(ctx, -5, 1, 10, 13, 4);
      ctx.fillStyle = '#ffda75';
      ctx.fill();
      ctx.strokeStyle = '#b85b28';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.fillStyle = '#fff9d6';
      ctx.beginPath();
      ctx.arc(0, 7, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      break;
    }

    case 'ships_bell': {
      const swing = state?.pendulumAngle ?? Math.sin(info.time * 2.6) * 0.18;
      ctx.strokeStyle = '#7a4f2b';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(-10, h - 1);
      ctx.lineTo(-10, -8);
      ctx.quadraticCurveTo(0, -15, 10, -8);
      ctx.lineTo(10, h - 1);
      ctx.stroke();

      ctx.save();
      ctx.translate(0, -9);
      if (flipX || flipY) ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
      if (rot !== 0) ctx.rotate((-rot * Math.PI) / 180);
      ctx.rotate(swing);
      ctx.beginPath();
      ctx.moveTo(-4, 2);
      ctx.lineTo(4, 2);
      ctx.lineTo(8, 14);
      ctx.lineTo(-8, 14);
      ctx.closePath();
      ctx.fillStyle = '#e5b857';
      ctx.fill();
      ctx.strokeStyle = '#875c18';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.fillStyle = '#5c3c0e';
      ctx.beginPath();
      ctx.arc(0, 15, 2.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      break;
    }

    case 'windsock': {
      ctx.strokeStyle = '#8c5e35';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(0, h - 1);
      ctx.lineTo(0, -h + 2);
      ctx.stroke();

      ctx.fillStyle = '#f2d06b';
      ctx.beginPath();
      ctx.arc(0, -h + 2, 2.5, 0, Math.PI * 2);
      ctx.fill();

      if (!state || !state.verlet || state.verlet.length === 0) {
        ctx.beginPath();
        ctx.moveTo(0, -h + 3);
        ctx.lineTo(14, -h + 8);
        ctx.lineTo(0, -h + 13);
        ctx.closePath();
        ctx.fillStyle = pal.flagColor;
        ctx.fill();
      }
      break;
    }

    case 'tea_chimney': {
      ctx.fillStyle = '#47424a';
      ctx.fillRect(-7, h - 7, 14, 7);
      ctx.fillStyle = '#c46a47';
      ctx.fillRect(-5, -h + 3, 10, s - 10);
      ctx.strokeStyle = '#5c2b1a';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(-5, -h + 3, 10, s - 10);
      ctx.fillStyle = '#e5b85c';
      ctx.fillRect(-8, -h + 1, 16, 4);
      break;
    }

    case 'mascot_perch': {
      ctx.fillStyle = pal.woodSecondary;
      ctx.fillRect(-12, h - 6, 24, 6);

      const duck = state?.mascotDuck ?? 0;
      const look = state?.mascotLookAngle ?? 0;
      ctx.save();
      ctx.translate(0, 4 + duck * 6);
      ctx.scale(1, 1 - duck * 0.28);

      if (info.mascotType === 'cat') {
        ctx.beginPath();
        ctx.moveTo(-8, 7);
        ctx.lineTo(-6, -5);
        ctx.lineTo(6, -5);
        ctx.lineTo(8, 7);
        ctx.closePath();
        ctx.fillStyle = '#ffd147';
        ctx.fill();
        ctx.strokeStyle = '#b37a10';
        ctx.lineWidth = 1.3;
        ctx.stroke();

        ctx.fillStyle = '#f29f58';
        ctx.beginPath();
        ctx.arc(0, -9, 6.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(-5, -13);
        ctx.lineTo(-3, -18);
        ctx.lineTo(-1, -14);
        ctx.moveTo(5, -13);
        ctx.lineTo(3, -18);
        ctx.lineTo(1, -14);
        ctx.fill();

        const ex = clamp(Math.cos(look) * 1.4, -1.5, 1.5);
        const ey = clamp(Math.sin(look) * 1.2, -1.5, 1.2);
        ctx.fillStyle = '#1f1a17';
        ctx.beginPath();
        ctx.arc(-2.3 + ex, -9.5 + ey, 1.2, 0, Math.PI * 2);
        ctx.arc(2.3 + ex, -9.5 + ey, 1.2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.ellipse(0, 0, 8.5, 6.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#9db4c7';
        ctx.beginPath();
        ctx.ellipse(-2, 1, 6, 3.5, -0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#e04f4f';
        ctx.fillRect(-5, -5, 10, 3);
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(3, -8, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ff9d2e';
        ctx.beginPath();
        ctx.moveTo(7, -9);
        ctx.lineTo(13, -7);
        ctx.lineTo(7, -6);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#1d2229';
        ctx.beginPath();
        ctx.arc(4.5, -9, 1.1, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      break;
    }
  }

  // === Progressive Physical Wear, Scorch, Dents, Splinter Cracks & Breaches ===
  if (state && !info.isGhost) {
    const hpRatio = clamp(state.hp / Math.max(state.maxHp, 1), 0, 1);

    // 1. Internal Floodwater fill
    if (state.floodWater > 0.05) {
      const fh = (s - 4) * clamp(state.floodWater, 0, 1);
      ctx.fillStyle = 'rgba(28, 125, 168, 0.48)';
      ctx.fillRect(-h + 2, h - 2 - fh, s - 4, fh);
    }

    // 2. Heat glow & char/scorch darkening
    if ((state.temperature ?? 0) > 0.25) {
      const heatAlpha = clamp(((state.temperature ?? 0) - 0.25) * 0.45, 0, 0.5);
      ctx.fillStyle = `rgba(255, 90, 20, ${heatAlpha.toFixed(2)})`;
      ctx.fillRect(-h + 1, -h + 1, s - 2, s - 2);
    }
    if (state.scorch > 0.12) {
      ctx.fillStyle = `rgba(24, 14, 10, ${clamp(state.scorch * 0.52, 0, 0.55).toFixed(2)})`;
      ctx.fillRect(-h + 1, -h + 1, s - 2, s - 2);
    }

    // 3. Stage 1 Wear (< 75% HP): subtle scuffs & chipped paint marks
    if (hpRatio < 0.78 || state.dent > 0.2) {
      ctx.strokeStyle = 'rgba(255, 245, 225, 0.28)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(-h + 5, -5);
      ctx.lineTo(-2, -9);
      ctx.moveTo(4, 6);
      ctx.lineTo(10, 2);
      ctx.stroke();
    }

    // 4. Stage 2 Wear (< 45% HP): crisp splinter cracks (wood) or dented plates (metal)
    if (hpRatio < 0.48 || (state.stress ?? 0) > 0.45) {
      const severity = clamp(1 - hpRatio + (state.stress ?? 0) * 0.3, 0.25, 0.95);
      if (def.materialKind === 'steel' || def.materialKind === 'obsidian') {
        // Metallic impact dent crease + dark weld fracture
        ctx.strokeStyle = `rgba(18, 24, 30, ${severity.toFixed(2)})`;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(-10, -8);
        ctx.lineTo(-2, 0);
        ctx.lineTo(9, -4);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(215, 235, 250, 0.35)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(-9, -6);
        ctx.lineTo(-1, 2);
        ctx.stroke();
      } else {
        // Crisp jagged wood splinter cracks
        ctx.strokeStyle = `rgba(28, 14, 6, ${severity.toFixed(2)})`;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(-11, -9);
        ctx.lineTo(-3, -2);
        ctx.lineTo(5, 3);
        ctx.lineTo(11, 9);
        ctx.moveTo(-3, -2);
        ctx.lineTo(-8, 8);
        ctx.stroke();
      }

      // Glowing ember fissures if burning/charred
      if (state.onFire) {
        ctx.strokeStyle = 'rgba(255, 165, 55, 0.85)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(-7, 2);
        ctx.lineTo(2, -4);
        ctx.lineTo(8, 5);
        ctx.stroke();
      }
    }

    // 5. Submerged breach warning seam shimmer
    if (state.breached && state.submerged > 0.25 && def.waterCapacity > 0) {
      const pulse = 0.45 + 0.4 * Math.sin(info.time * 12);
      ctx.strokeStyle = `rgba(145, 242, 255, ${pulse.toFixed(2)})`;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(0, 2, 5, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 6. Visible Frost/Ice Accretion cap
    if ((state.iceMass ?? 0) > 0.04) {
      const iceThickness = clamp((state.iceMass ?? 0) * 9.5, 2, 13);
      ctx.fillStyle = 'rgba(210, 244, 255, 0.88)';
      roundRect(ctx, -h, -h - iceThickness * 0.45, s, iceThickness, 4);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.1;
      ctx.stroke();
    }
  }

  ctx.restore();
}

/**
 * Draws a crisp glowing orientation vector arrow on the drydock ghost preview
 * showing thrust direction, wave-slicing face, hydrofoil lift, or sprinkler spray arc!
 */
export function drawPartOrientationVector(
  ctx: CanvasRenderingContext2D,
  partId: PartId,
  rotation: PartRotation,
  flipX: boolean,
  flipY: boolean
): void {
  const def = PARTS[partId];
  if (def.defaultFacing === 'none') return;

  ctx.save();
  if (partId === 'steam_propeller' || partId === 'water_jet') {
    const dir = transformPartVector(1, 0, rotation, flipX, flipY);
    drawArrow(ctx, dir.x, dir.y, 26, '#ffcb6b', 'THRUST');
  } else if (partId === 'wave_bow' || partId === 'icebreaker_bow') {
    const dir = transformPartVector(1, 0, rotation, flipX, flipY);
    drawArrow(ctx, dir.x, dir.y, 24, '#70e8ff', partId === 'icebreaker_bow' ? 'RAM' : 'SLICE');
  } else if (partId === 'hydrofoil') {
    const lift = transformPartVector(0, -1, rotation, flipX, flipY);
    drawArrow(ctx, lift.x, lift.y, 25, '#5ee6dc', 'LIFT');
  } else if (partId === 'deck_sprinkler') {
    const aim = transformPartVector(0, -1, rotation, flipX, flipY);
    const ang = Math.atan2(aim.y, aim.x);
    ctx.strokeStyle = 'rgba(120, 235, 255, 0.85)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 24, ang - 0.55, ang + 0.55);
    ctx.stroke();
    drawArrow(ctx, aim.x, aim.y, 22, '#7ce8ff');
  } else if (partId === 'canvas_sail' || partId === 'flettner_rotor' || partId === 'salvage_net') {
    const dir = transformPartVector(1, 0, rotation, flipX, flipY);
    drawArrow(ctx, dir.x, dir.y, 21, 'rgba(255, 232, 165, 0.85)');
  }
  ctx.restore();
}

function drawArrow(
  ctx: CanvasRenderingContext2D,
  dx: number,
  dy: number,
  len: number,
  color: string,
  label?: string
): void {
  const ex = dx * len;
  const ey = dy * len;
  const ang = Math.atan2(dy, dx);

  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(dx * 6, dy * 6);
  ctx.lineTo(ex, ey);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(ex, ey);
  ctx.lineTo(ex - Math.cos(ang - 0.5) * 7, ey - Math.sin(ang - 0.5) * 7);
  ctx.lineTo(ex - Math.cos(ang + 0.5) * 7, ey - Math.sin(ang + 0.5) * 7);
  ctx.closePath();
  ctx.fill();

  if (label) {
    ctx.font = '700 8.5px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(label, ex + dx * 12, ey + dy * 10 + 3);
  }
}

export function renderPartIconDataUrl(
  partId: PartId,
  palette: PaintPalette,
  mascotType: MascotType,
  rotation: PartRotation = 0,
  flipX = false,
  flipY = false
): string {
  const c = document.createElement('canvas');
  c.width = 48;
  c.height = 48;
  const ctx = c.getContext('2d');
  if (!ctx) return '';
  ctx.translate(24, 26);
  ctx.scale(0.86, 0.86);
  drawShipPart(ctx, partId, null, {
    time: 0.4,
    windX: 45,
    palette,
    mascotType,
    boosterActive: false,
    capacitorActive: false,
    rotation,
    flipX,
    flipY,
  });
  return c.toDataURL();
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}
