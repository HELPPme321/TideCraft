import './style.css';
import { TidecraftGame } from './game/game';
import { TidecraftUI } from './ui/ui';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const uiRoot = document.getElementById('ui-root') as HTMLElement;

let ui: TidecraftUI | null = null;

const game = new TidecraftGame(canvas, {
  onStateChanged: () => {
    ui?.render();
  },
  onVoyageSummary: (summary) => {
    ui?.openSummary(summary);
  },
  onToast: (message) => {
    ui?.showToast(message);
  },
});

ui = new TidecraftUI(uiRoot, game);
game.start();
