import { GridBlock, PaintPalette } from '../types';

export const PAINT_PALETTES: PaintPalette[] = [
  {
    id: 'harbor_cedar',
    name: 'Harbor Cedar',
    woodPrimary: '#b56e43',
    woodSecondary: '#8c4e2b',
    woodTrim: '#f0d8b2',
    steelPrimary: '#5d7285',
    steelAccent: '#9eb4c7',
    sailColor: '#f7f1e3',
    sailStripe: '#cf4a3e',
    cabinRoof: '#2e6b62',
    flagColor: '#e85d4a',
  },
  {
    id: 'nordic_fjord',
    name: 'Nordic Fjord',
    woodPrimary: '#4d6f8c',
    woodSecondary: '#314c63',
    woodTrim: '#e8eff5',
    steelPrimary: '#4b5a69',
    steelAccent: '#a8d5e5',
    sailColor: '#eef5f7',
    sailStripe: '#2e86ab',
    cabinRoof: '#a83c3c',
    flagColor: '#f2b84b',
  },
  {
    id: 'coral_lantern',
    name: 'Coral Lantern',
    woodPrimary: '#c95f4f',
    woodSecondary: '#943c32',
    woodTrim: '#ffdfba',
    steelPrimary: '#5c556e',
    steelAccent: '#f0b873',
    sailColor: '#fff4e3',
    sailStripe: '#e88d3a',
    cabinRoof: '#2c5364',
    flagColor: '#ffd166',
  },
  {
    id: 'emerald_mariner',
    name: 'Emerald Mariner',
    woodPrimary: '#3f7868',
    woodSecondary: '#275246',
    woodTrim: '#e5d4a8',
    steelPrimary: '#52635d',
    steelAccent: '#d9b56c',
    sailColor: '#f5f0e1',
    sailStripe: '#2c7a63',
    cabinRoof: '#9e4d3a',
    flagColor: '#56e39f',
  },
  {
    id: 'midnight_brass',
    name: 'Midnight Brass',
    woodPrimary: '#363d54',
    woodSecondary: '#212638',
    woodTrim: '#e0b354',
    steelPrimary: '#3d4859',
    steelAccent: '#f2c166',
    sailColor: '#e8e4f0',
    sailStripe: '#6d59a8',
    cabinRoof: '#b8763b',
    flagColor: '#ff70a6',
  },
  {
    id: 'sunlit_birch',
    name: 'Sunlit Birch',
    woodPrimary: '#d9b37c',
    woodSecondary: '#b38952',
    woodTrim: '#fff7e8',
    steelPrimary: '#6d7f8f',
    steelAccent: '#f2d388',
    sailColor: '#fffdf7',
    sailStripe: '#3a9ad9',
    cabinRoof: '#357a99',
    flagColor: '#ff8a5b',
  },
];

function blk(
  gx: number,
  gy: number,
  partId: GridBlock['partId'],
  rotation: GridBlock['rotation'] = 0,
  flipX = false,
  flipY = false
): GridBlock {
  return { gx, gy, partId, rotation, flipX, flipY };
}

export function createStarterBoat(cols: number, rows: number): GridBlock[] {
  const cx = Math.floor(cols / 2);
  const cy = Math.floor(rows / 2) + 1;
  return [
    blk(cx, cy + 1, 'iron_keel'),
    blk(cx - 2, cy, 'cork_pontoon'),
    blk(cx - 1, cy, 'steam_propeller'),
    blk(cx, cy, 'timber_hull'),
    blk(cx + 1, cy, 'timber_hull'),
    blk(cx + 2, cy, 'wave_bow'),
    blk(cx - 1, cy - 1, 'sealed_cabin'),
    blk(cx, cy - 1, 'canvas_sail'),
    blk(cx + 1, cy - 1, 'brass_lantern'),
    blk(cx, cy - 2, 'windsock'),
  ];
}
