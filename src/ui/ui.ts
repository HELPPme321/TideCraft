import { DisasterId, PartCategory, PartId, VoyageSummary } from '../types';
import { CATEGORY_META, PARTS, PARTS_BY_CATEGORY } from '../data/parts';
import { CustomMixConfig, DISASTER_LIST, DISASTERS } from '../data/disasters';
import { PAINT_PALETTES } from '../data/palettes';
import { renderPartIconDataUrl } from '../render/partSprites';
import { TidecraftGame } from '../game/game';
import { writeSaveData } from '../game/storage';

type ActiveModal = 'none' | 'help' | 'disasters' | 'mixer' | 'workshop' | 'summary';
type HelpTab = 'build' | 'sail' | 'counters';

export class TidecraftUI {
  private root: HTMLElement;
  private game: TidecraftGame;
  private activeCategory: PartCategory = 'hull';
  private activeModal: ActiveModal = 'none';
  private activeHelpTab: HelpTab = 'build';
  private hoveredPartId: PartId | null = null;
  private pendingSummary: VoyageSummary | null = null;
  private iconCache = new Map<string, string>();
  private toastMessage = '';
  private toastTimer: number | null = null;
  private hudInterval = 0;

  constructor(root: HTMLElement, game: TidecraftGame) {
    this.root = root;
    this.game = game;
    this.render();
    this.hudInterval = window.setInterval(() => {
      if (
        (this.game.mode === 'sailing' || this.game.mode === 'sunrise' || this.game.mode === 'departing') &&
        !this.game.paused
      ) {
        this.updateSailingHudLive();
      }
    }, 100);
  }

  public destroy(): void {
    clearInterval(this.hudInterval);
  }

  public showToast(msg: string): void {
    this.toastMessage = msg;
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.renderToastOnly();
    this.toastTimer = window.setTimeout(() => {
      this.toastMessage = '';
      this.renderToastOnly();
    }, 3400);
  }

  public openSummary(summary: VoyageSummary): void {
    this.pendingSummary = summary;
    this.activeModal = 'summary';
    this.game.setPaused(false);
    this.render();
  }

  private openHelpModal(): void {
    this.game.audio.unlock();
    this.activeModal = 'help';
    if (this.game.mode !== 'harbor') {
      this.game.setPaused(true);
    }
    this.render();
  }

  private closeModal(): void {
    this.activeModal = 'none';
    this.game.setPaused(false);
    this.render();
  }

  private getPartIcon(partId: PartId): string {
    const pal = this.game.getPalette();
    const key = `${partId}_${pal.id}_${this.game.save.mascotType}`;
    let url = this.iconCache.get(key);
    if (!url) {
      url = renderPartIconDataUrl(partId, pal, this.game.save.mascotType);
      this.iconCache.set(key, url);
    }
    return url;
  }

  public render(): void {
    const mode = this.game.mode;
    this.game.canvas.classList.toggle('sailing-cursor', mode !== 'harbor');

    let html = '';
    if (mode === 'harbor') {
      html += this.renderHarborUI();
    } else {
      html += this.renderSailingUI();
    }

    if (this.activeModal === 'help') html += this.renderHelpModal();
    else if (this.activeModal === 'disasters') html += this.renderDisastersModal();
    else if (this.activeModal === 'mixer') html += this.renderMixerModal();
    else if (this.activeModal === 'workshop') html += this.renderWorkshopModal();
    else if (this.activeModal === 'summary' && this.pendingSummary) {
      html += this.renderSummaryModal(this.pendingSummary);
    }

    if (this.toastMessage) {
      html += `<div class="toast" id="toast-el">${escapeHtml(this.toastMessage)}</div>`;
    }

    this.root.innerHTML = html;
    this.bindEvents();
  }

  private renderToastOnly(): void {
    const existing = document.getElementById('toast-el');
    if (existing) existing.remove();
    if (this.toastMessage) {
      const div = document.createElement('div');
      div.id = 'toast-el';
      div.className = 'toast';
      div.textContent = this.toastMessage;
      this.root.appendChild(div);
    }
  }

  private renderPopoverContent(partId: PartId): string {
    const p = PARTS[partId];
    const unlocked = this.game.save.unlockedParts.includes(partId);
    const floatPct = Math.min(100, Math.round((p.buoyancy / 4.2) * 100));
    const weightPct = Math.min(100, Math.round((p.mass / 2.2) * 100));
    const toughPct = Math.min(100, Math.round((p.maxHp / 340) * 100));

    const floatWord = p.buoyancy >= 3.2 ? 'High' : p.buoyancy >= 2.0 ? 'Good' : p.buoyancy >= 0.8 ? 'Light' : 'Low';
    const weightWord = p.mass >= 1.8 ? 'Heavy' : p.mass >= 1.0 ? 'Medium' : 'Light';
    const toughWord = p.maxHp >= 220 ? 'Armored' : p.maxHp >= 145 ? 'Sturdy' : 'Light';

    return `
      <div class="popover-head">
        <span class="popover-title">${escapeHtml(p.name)}</span>
        <div class="popover-badges">
          ${p.fireproof ? '<span class="popover-trait" style="background:rgba(255,189,89,0.18);color:#ffe0a8">🔥 Fireproof</span>' : ''}
          <span class="popover-trait">${escapeHtml(p.badgeText)}</span>
        </div>
      </div>

      <div class="popover-bars">
        <div class="stat-bar-col">
          <div class="stat-bar-label"><span>Float Power</span><span>${floatWord}</span></div>
          <div class="stat-bar-track"><div class="stat-bar-fill" style="width:${floatPct}%;background:#5ee6dc"></div></div>
        </div>
        <div class="stat-bar-col">
          <div class="stat-bar-label"><span>Weight</span><span>${weightWord}</span></div>
          <div class="stat-bar-track"><div class="stat-bar-fill" style="width:${weightPct}%;background:#ffbd59"></div></div>
        </div>
        <div class="stat-bar-col">
          <div class="stat-bar-label"><span>Toughness</span><span>${toughWord}</span></div>
          <div class="stat-bar-track"><div class="stat-bar-fill" style="width:${toughPct}%;background:#5ce09e"></div></div>
        </div>
      </div>

      <div class="popover-best-for">
        <b>Best Used For:</b> ${escapeHtml(p.bestUsedFor)}
        ${!unlocked ? ` <span style="color:var(--accent-gold);font-weight:700">· Click tile to unlock (${p.unlockCost} Salvage)</span>` : ''}
      </div>
    `;
  }

  private shouldShowOnboarding(): boolean {
    const ob = this.game.save.onboarding;
    if (ob.dismissed) return false;
    return !(ob.customized && ob.testedFloat && ob.launched);
  }

  private renderHarborUI(): string {
    const g = this.game;
    const m = g.metrics;
    const upgrade = g.getNextDrydockUpgrade();
    const parts = PARTS_BY_CATEGORY[this.activeCategory];
    const selectedDisaster = DISASTERS[g.selectedDisasterId];
    const showOnboarding = this.shouldShowOnboarding();
    const ob = g.save.onboarding;

    const orientFlags: string[] = [];
    if (g.placementRotation !== 0) orientFlags.push(`${g.placementRotation}°`);
    if (g.placementFlipX) orientFlags.push('Flip H');
    if (g.placementFlipY) orientFlags.push('Flip V');
    const orientText = orientFlags.length > 0 ? orientFlags.join(' · ') : '0°';

    const readinessIcon = m.readinessStatus === 'ready' ? '✓' : m.readinessStatus === 'warn' ? '⚠' : '✕';

    return `
      <!-- Streamlined 3-Zone Harbor Top Bar -->
      <div class="panel harbor-top">
        <div class="top-left-group">
          <div class="brand-title">⚓ Tidecraft</div>
          <div class="stat-chip gold" title="Earn Salvage by sailing & catching crates; spend to unlock parts or expand shipyard">✦ ${g.save.salvage} Salvage</div>
          ${
            upgrade
              ? `<button class="btn" id="btn-upgrade-dock" title="${escapeHtml(upgrade.desc)}">Shipyard ${g.save.gridCols}×${g.save.gridRows} · Expand (${upgrade.cost}✦)</button>`
              : `<div class="stat-chip" title="Grand Shipyard unlocked (${m.partCount}/${g.save.maxParts} parts)">Shipyard ${g.save.gridCols}×${g.save.gridRows} (${m.partCount}/${g.save.maxParts})</div>`
          }
        </div>

        <div class="top-center-group">
          <button class="btn" id="btn-open-disasters" title="Choose your sea, check helpful gear, or open Custom Mixer">
            ${selectedDisaster.icon} ${escapeHtml(selectedDisaster.name)} ▾
          </button>
          <button class="btn" id="btn-workshop" title="Save/Load Blueprints & Change Mascot">📁 Blueprints</button>
          <div class="quick-swatches" title="Paint Colors">
            ${PAINT_PALETTES.map(
              (pal) => `
              <button class="mini-swatch ${g.save.selectedPaletteId === pal.id ? 'active' : ''}"
                style="background:${pal.woodPrimary}"
                data-quick-palette="${pal.id}"
                title="Paint: ${escapeHtml(pal.name)}"></button>`
            ).join('')}
          </div>
        </div>

        <div class="top-right-group">
          <button class="btn btn-help" id="btn-open-help" title="Interactive Boat Building & Survival Guide">? How to Play</button>
          <button class="btn btn-icon" id="btn-mute" title="${g.audio.muted ? 'Unmute Audio' : 'Mute Audio'}">${g.audio.muted ? '🔇' : '🔊'}</button>
          <button class="btn btn-primary" id="btn-quick-launch">Launch Boat ▶</button>
        </div>
      </div>

      <!-- Live Quick-Start Strip + Boat Readiness + Friendly Drydock Utility Bar (Unified Flex Stack — Zero Overlap!) -->
      <div class="drydock-controls-stack">
        ${
          showOnboarding
            ? `
          <div class="panel onboarding-strip" id="onboarding-strip">
            <span class="onboarding-badge">Quick Start</span>
            <div class="onboarding-steps">
              <span class="onboarding-step ${ob.customized ? 'done' : ''}">
                <span class="step-num">${ob.customized ? '✓' : '1'}</span>
                Click grid to customize
              </span>
              <span class="onboarding-step ${ob.testedFloat ? 'done' : ''}">
                <span class="step-num">${ob.testedFloat ? '✓' : '2'}</span>
                Try <b>Test Float</b>
              </span>
              <span class="onboarding-step ${ob.launched ? 'done' : ''}">
                <span class="step-num">${ob.launched ? '✓' : '3'}</span>
                Pick sea & <b>Launch Boat</b>!
              </span>
            </div>
            <button class="btn btn-icon" id="btn-dismiss-onboarding" title="Dismiss quick-start tips" style="padding:2px 7px;font-size:11px">✕</button>
          </div>`
            : ''
        }

        <div class="readiness-pill-bar ${m.readinessStatus}" id="boat-readiness-pill">
          <span>${readinessIcon} ${escapeHtml(m.readinessText)}</span>
          <span style="opacity:0.78;font-size:11.5px">(${m.partCount}/${g.save.maxParts} parts)</span>
        </div>

        <div class="panel utility-pill">
          <button class="btn" id="btn-rotate" title="Rotate 90° clockwise (hover a placed block + R to rotate in place)">
            ↻ Rotate <span class="kbd">R</span>
          </button>
          <button class="btn ${g.placementFlipX ? 'active' : ''}" id="btn-flip-x" title="Mirror part left/right">
            ⇄ Flip H <span class="kbd">X</span>
          </button>
          <button class="btn ${g.placementFlipY ? 'active' : ''}" id="btn-flip-y" title="Mirror part up/down">
            ⇅ Flip V <span class="kbd">Y</span>
          </button>
          <span class="orient-tag" title="Active part orientation">${orientText}</span>
          <span class="pill-sep"></span>
          <button class="btn" id="btn-undo" ${g.canUndo() ? '' : 'disabled'} title="Undo last edit (Ctrl+Z)">Undo</button>
          <button class="btn" id="btn-redo" ${g.canRedo() ? '' : 'disabled'} title="Redo edit (Ctrl+Y)">Redo</button>
          <button class="btn ${!g.drydockCalm ? 'active' : ''}" id="btn-float-toggle" title="Drop your boat gently into the harbor to test real-time balance">
            ${g.drydockCalm ? '🌊 Test Float' : '⚓ Stop Float'} <span class="kbd">F</span>
          </button>
          <button class="btn ${g.showEngineeringOverlay ? 'active' : ''}" id="btn-overlay-toggle" title="Show Weight Center, Float Center, and Lift Ratio on canvas">
            Balance Guide <span class="kbd">O</span>
          </button>
          <button class="btn" id="btn-starter" title="Reset to the balanced Starter Boat">Starter</button>
          <button class="btn" id="btn-clear" title="Clear all blocks (100% instant refund)">Clear</button>
        </div>
      </div>

      <!-- Beginner-Friendly Bottom Part Dock + Visual-Bar Hover Card -->
      <div class="part-dock-wrap">
        <div class="part-popover ${this.hoveredPartId ? 'visible' : ''}" id="part-popover">
          ${this.hoveredPartId ? this.renderPopoverContent(this.hoveredPartId) : ''}
        </div>

        <div class="dock-micro-hint-bar">
          Left-Click: Place &nbsp;•&nbsp; Right-Click: Remove (100% Refund) &nbsp;•&nbsp; R: Rotate &nbsp;•&nbsp; X / Y: Flip
        </div>

        <div class="panel palette-dock">
          <div class="palette-header">
            <div class="cat-tabs">
              ${(['hull', 'hydro', 'propulsion', 'survival', 'cozy'] as PartCategory[])
                .map(
                  (cat) => `
                <button class="cat-tab ${this.activeCategory === cat ? 'active' : ''}" data-cat="${cat}">
                  ${CATEGORY_META[cat].icon} ${CATEGORY_META[cat].label}
                </button>`
                )
                .join('')}
            </div>
            <div style="font-size:12px;color:var(--text-muted)">
              Hover any part for visual stats & tips · <b style="color:#ffebbd">Selected: ${escapeHtml(PARTS[g.selectedPart].name)}</b>
            </div>
          </div>

          <div class="part-strip">
            ${parts
              .map((p) => {
                const unlocked = g.save.unlockedParts.includes(p.id);
                const selected = g.selectedPart === p.id;
                const isNew = g.save.newlyUnlockedParts.includes(p.id);
                return `
                  <button class="part-tile ${selected ? 'selected' : ''} ${unlocked ? '' : 'locked'}" data-part="${p.id}">
                    ${isNew ? '<span class="new-pill">NEW</span>' : ''}
                    <img class="part-icon" src="${this.getPartIcon(p.id)}" alt="${escapeHtml(p.shortName)}" />
                    <div class="part-name">${escapeHtml(p.shortName)}</div>
                    ${
                      unlocked
                        ? `<div class="part-cost">Value ${p.cost}✦</div>`
                        : `<div class="unlock-pill">🔒 ${p.unlockCost} ✦</div>`
                    }
                  </button>
                `;
              })
              .join('')}
          </div>
        </div>
      </div>
    `;
  }

  private renderSailingUI(): string {
    const g = this.game;
    const d = g.activeDisaster;
    const hasEngine = g.hasEngineControl();
    const hasJet = g.hasPartOnBoat('water_jet');
    const hasSprinkler = g.hasPartOnBoat('deck_sprinkler');
    const hasAnchor = g.hasPartOnBoat('sea_anchor');
    const hasAnyHelm = hasEngine || hasJet || hasSprinkler || hasAnchor;

    const inSunrise = g.mode === 'sunrise';
    const progressPct = d.duration > 0 ? Math.min(100, (g.voyageTime / d.duration) * 100) : 100;
    const skyIcon =
      d.postStormSky === 'aurora' ? '🌌' : d.postStormSky === 'starry' ? '✨' : '🌅';

    return `
      <!-- Top-Left: Clear Readable Status Pills & Crates -->
      <div class="sail-left-stack">
        <div class="panel stat-chip gold" id="hud-crates">📦 Crates: ${g.entities.cratesCollectedCount} (+${g.entities.crateSalvageEarned}✦)</div>
        <div class="status-pills-row" id="hud-status-pills"></div>
      </div>

      <!-- Top-Center: Slim Storm Progress Bar morphing into Sunrise/Aurora -->
      <div class="panel sail-top-center">
        <div class="sail-top-row">
          <span id="hud-title">${inSunrise ? skyIcon : d.icon} ${escapeHtml(d.name)}</span>
          <span id="hud-time-label">${g.paused ? 'PAUSED' : inSunrise ? 'Sunrise Calm' : d.duration > 0 ? `${Math.max(0, Math.ceil(d.duration - g.voyageTime))}s to Sunrise` : `${Math.floor(g.voyageTime)}s`}</span>
        </div>
        <div class="progress-track">
          <div class="progress-fill" id="hud-progress" style="width:${progressPct}%"></div>
        </div>
      </div>

      <!-- Top-Right: How to Play (pauses!), Audio, Balance Guide, Return to Harbor -->
      <div class="sail-top-right">
        <button class="panel btn btn-help" id="btn-open-help" title="Open How to Play (pauses voyage)">? How to Play</button>
        <button class="panel btn btn-icon" id="btn-mute" title="Toggle audio">${g.audio.muted ? '🔇' : '🔊'}</button>
        <button class="panel btn ${g.showEngineeringOverlay ? 'active' : ''}" id="btn-overlay-toggle" title="Toggle Balance Guide (O)">Balance <span class="kbd">O</span></button>
        <button class="panel btn ${inSunrise ? 'btn-primary' : ''}" id="btn-return-harbor">
          ${inSunrise ? '⚓ Collect & Harbor' : d.isZenMixer ? '⚓ End & Harbor' : '⚓ Return to Harbor'}
        </button>
      </div>

      <!-- Dynamic Event Banner -->
      <div id="hud-banner-slot">
        ${g.statusBanner ? `<div class="milestone-banner">${escapeHtml(g.statusBanner)}</div>` : ''}
      </div>

      <!-- Bottom-Center: Clearly Labeled Active Controls (ONLY for gear installed on this boat!) -->
      ${
        hasAnyHelm
          ? `
        <div class="panel helm-bar">
          ${
            hasEngine
              ? `
            <div class="throttle-box">
              <button class="btn" id="btn-rev" title="Reverse Throttle (A)">◀ Rev <span class="kbd">A</span></button>
              <button class="btn" id="btn-stop" title="Stop Engine">Stop</button>
              <input type="range" id="throttle-slider" min="-1" max="1" step="0.05" value="${g.boat.throttle.toFixed(2)}" title="Engine Throttle" />
              <button class="btn" id="btn-fwd" title="Forward Throttle (D)">Fwd <span class="kbd">D</span> ▶</button>
            </div>`
              : ''
          }
          ${
            hasJet
              ? `<button class="btn boost-btn" id="btn-boost" title="Fire Water-Jet Booster (Space)">
                  <div class="boost-fill-bg" id="hud-boost-bar" style="width:${Math.round(g.boat.boosterCharge * 100)}%"></div>
                  <span>🚀 Boost <span class="kbd">Space</span> <b id="hud-boost-pct">${Math.round(g.boat.boosterCharge * 100)}%</b></span>
                </button>`
              : ''
          }
          ${
            hasSprinkler
              ? `<button class="btn ${g.boat.sprinklerEnabled ? 'active' : ''}" id="btn-sprinkler" title="Toggle Deck Sprinkler (E)">
                  💧 Sprinkler <span class="kbd">E</span> · <b>${g.boat.sprinklerEnabled ? 'ON' : 'AUTO'}</b>
                </button>`
              : ''
          }
          ${
            hasAnchor
              ? `<button class="btn ${g.boat.seaAnchorDeployed ? 'active' : ''}" id="btn-anchor" title="Deploy/Stow Sea Anchor (S)">
                  ⚓ Sea Anchor <span class="kbd">S</span> · <b>${g.boat.seaAnchorDeployed ? 'Deployed' : 'Stowed'}</b>
                </button>`
              : ''
          }
        </div>`
          : ''
      }
    `;
  }

  private updateSailingHudLive(): void {
    const g = this.game;
    const d = g.activeDisaster;
    const inSunrise = g.mode === 'sunrise';

    const progEl = document.getElementById('hud-progress');
    if (progEl) {
      const pct = d.duration > 0 ? Math.min(100, (g.voyageTime / d.duration) * 100) : 100;
      progEl.style.width = `${pct}%`;
    }

    const timeEl = document.getElementById('hud-time-label');
    if (timeEl) {
      timeEl.textContent = g.paused
        ? 'PAUSED'
        : g.mode === 'departing'
          ? 'Casting Off...'
          : inSunrise
            ? 'Sunrise Calm'
            : d.duration > 0
              ? `${Math.max(0, Math.ceil(d.duration - g.voyageTime))}s to Sunrise`
              : `${Math.floor(g.voyageTime)}s`;
    }

    const cratesEl = document.getElementById('hud-crates');
    if (cratesEl) {
      cratesEl.textContent = `📦 Crates: ${g.entities.cratesCollectedCount} (+${g.entities.crateSalvageEarned}✦)`;
    }

    const throt = document.getElementById('throttle-slider') as HTMLInputElement | null;
    if (throt && document.activeElement !== throt) {
      throt.value = g.boat.throttle.toFixed(2);
    }

    const boostPct = document.getElementById('hud-boost-pct');
    const boostBar = document.getElementById('hud-boost-bar');
    if (boostPct) boostPct.textContent = `${Math.round(g.boat.boosterCharge * 100)}%`;
    if (boostBar) boostBar.style.width = `${Math.round(g.boat.boosterCharge * 100)}%`;

    const pillsEl = document.getElementById('hud-status-pills');
    if (pillsEl) {
      const pills: string[] = [];
      const hullPct = Math.round(g.boat.hullHpRatio * 100);
      pills.push(`<div class="status-pill ${hullPct < 60 ? 'warn' : ''}">⛵ Hull ${hullPct}%</div>`);

      if (g.boat.breachedCount > 0) {
        pills.push(`<div class="status-pill warn">⚠ ${g.boat.breachedCount} Breach${g.boat.breachedCount > 1 ? 'es' : ''}</div>`);
      }
      if (g.boat.avgFlood > 0.06) {
        pills.push(`<div class="status-pill ${g.boat.avgFlood > 0.4 ? 'warn' : ''}">💧 Flooding ${Math.round(g.boat.avgFlood * 100)}%</div>`);
      }
      if (g.boat.burningCount > 0) {
        pills.push(`<div class="status-pill warn">🔥 On Fire (${g.boat.burningCount})</div>`);
      } else if (g.boat.avgHeat > 0.25) {
        pills.push(`<div class="status-pill warn">🌡 Heat ${Math.min(100, Math.round(g.boat.avgHeat * 100))}%</div>`);
      }
      if (g.boat.totalIceMass > 0.2) {
        const icePct = Math.min(100, Math.round((g.boat.totalIceMass / 6) * 100));
        pills.push(`<div class="status-pill ice">❄ Ice ${icePct}% (+${g.boat.totalIceMass.toFixed(1)}t)</div>`);
      }
      if (g.boat.capacitorSurgeTimer > 0) {
        pills.push(`<div class="status-pill surge">⚡ Power Surge ${Math.ceil(g.boat.capacitorSurgeTimer)}s</div>`);
      }
      if (g.ocean.gravityFactor < 0.78) {
        pills.push(`<div class="status-pill surge">🌕 Low Gravity (${g.ocean.gravityFactor.toFixed(2)}g)</div>`);
      }
      if (g.ocean.eyeCalmness > 0.35) {
        pills.push(`<div class="status-pill">☀ Eye of the Storm</div>`);
      }
      pillsEl.innerHTML = pills.join('');
    }

    const bannerSlot = document.getElementById('hud-banner-slot');
    if (bannerSlot) {
      const want = g.statusBanner ? `<div class="milestone-banner">${escapeHtml(g.statusBanner)}</div>` : '';
      if (bannerSlot.innerHTML !== want) bannerSlot.innerHTML = want;
    }
  }

  // === INTERACTIVE 3-TAB "? HOW TO PLAY" MODAL ===
  private renderHelpModal(): string {
    const tab = this.activeHelpTab;
    const isSailing = this.game.mode !== 'harbor';

    const hazardCounters: { title: string; tip: string; parts: PartId[] }[] = [
      {
        title: '🌊 Heavy Waves & Flooding',
        tip: 'Seal decks above your hulls and pump out water that washes over.',
        parts: ['sealed_cabin', 'bilge_pump', 'cork_pontoon'],
      },
      {
        title: '🔥 Ocean Fire & Embers',
        tip: 'Use fireproof hulls, spray flames with seawater, or skim above fire slicks.',
        parts: ['obsidian_hull', 'deck_sprinkler', 'hydrofoil'],
      },
      {
        title: '❄ Glacial Deck Frost',
        tip: 'Freezing spray adds real weight on top—melt it before your boat turns top-heavy.',
        parts: ['steam_heater', 'tea_chimney'],
      },
      {
        title: '🧊 Physical Icebergs',
        tip: 'Shatter icebergs head-on with an armored prow or bounce safely off them.',
        parts: ['icebreaker_bow', 'air_bumper', 'steel_hull'],
      },
      {
        title: '🌀 Abyssal Maelstrom & Swells',
        tip: 'Deploy a Sea Anchor to resist vortex suction and fire Boosters to break free.',
        parts: ['sea_anchor', 'water_jet', 'gyro_stabilizer'],
      },
      {
        title: '⚡ Storm Lightning',
        tip: 'Capture lightning bolts safely and turn them into clean propulsion surges.',
        parts: ['lightning_rod', 'steel_hull'],
      },
    ];

    let body = '';
    if (tab === 'build') {
      body = `
        <div class="help-grid">
          <div class="help-card">
            <h3>1. Placing & Editing (100% Free Refund)</h3>
            <ul>
              <li><b>Left-Click / Drag</b> on the harbor grid to place your selected part.</li>
              <li><b>Right-Click</b> any part to remove it immediately with a <b>100% instant refund</b>.</li>
              <li>Press <b>R</b> to Rotate 90° and <b>X / Y</b> to Flip parts horizontally or vertically—even while hovering an already-placed block!</li>
              <li>Watch the color-coded <b>Boat Readiness</b> pill above the grid to confirm your build is connected and floats high.</li>
            </ul>
          </div>

          <div class="help-card">
            <h3>2. The Golden Rule of Boat Building</h3>
            <p>Press <b>Test Float (F)</b> anytime in Harbor to see real buoyancy before setting sail:</p>
            <div class="golden-rule-diagram">
              <div class="rule-layer top"><span>TOP DECK</span><span>Cabins, Sails, Lanterns & Mascots</span></div>
              <div class="rule-layer mid"><span>WATERLINE (LOW & WIDE)</span><span>Buoyant Hulls, Bows & Side Pontoons</span></div>
              <div class="rule-layer bot"><span>VERY BOTTOM</span><span>Heavy Cast-Iron Keels (Pulls Boat Upright)</span></div>
            </div>
            <p style="font-size:11.8px;color:var(--text-muted)">Keep the cyan <b>Float Center</b> above the amber <b>Weight Center</b> for rock-steady stability.</p>
          </div>
        </div>
      `;
    } else if (tab === 'sail') {
      body = `
        <div class="help-grid">
          <div class="help-card">
            <h3>1. Driving & Activating Gear</h3>
            <ul>
              <li><b>Throttle (<span class="kbd">A</span> / <span class="kbd">D</span>)</b>: Adjust Propeller or Flettner Rotor speed forward or reverse (or use the bottom helm buttons & slider).</li>
              <li><b>Water-Jet Boost (<span class="kbd">Space</span>)</b>: Fire a burst thruster to escape Maelstroms or jump wave crests.</li>
              <li><b>Deck Sprinkler (<span class="kbd">E</span>)</b>: Spray seawater to cool hulls and extinguish Ocean Fire.</li>
              <li><b>Sea Anchor (<span class="kbd">S</span>)</b>: Drop an underwater drag parachute to steady pitch and resist whirlpools.</li>
            </ul>
          </div>

          <div class="help-card">
            <h3>2. Reaching Sunrise & Forgiving Recovery</h3>
            <ul>
              <li>Ride out the storm until the top progress bar reaches <b>Sunrise</b> (or <b>Aurora Calm</b>) for maximum Salvage rewards.</li>
              <li>Sail near floating <b>Salvage Crates</b> (or equip a <b>Drift Crane</b>) to scoop bonus Salvage mid-storm.</li>
              <li><b>Zero Punishment:</b> If your boat ever capsizes, breaks apart, or sinks, you are gently towed back to Harbor with partial Salvage and your <b>full blueprint restored free</b>!</li>
            </ul>
          </div>
        </div>
      `;
    } else {
      body = `
        <div class="hazard-guide-grid">
          ${hazardCounters
            .map(
              (h) => `
            <div class="hazard-row">
              <div class="hazard-row-title">${h.title}</div>
              <div style="font-size:12px;color:var(--text-muted)">${h.tip}</div>
              <div class="counter-chips">
                ${h.parts
                  .map(
                    (pid) => `
                  <span class="counter-chip">
                    <img src="${this.getPartIcon(pid)}" alt="${escapeHtml(PARTS[pid].shortName)}" />
                    ${escapeHtml(PARTS[pid].shortName)}
                  </span>`
                  )
                  .join('')}
              </div>
            </div>`
            )
            .join('')}
        </div>

        <div class="help-card">
          <h3>Keyboard Shortcuts</h3>
          <div class="shortcut-grid">
            <div class="shortcut-item"><span>Rotate Part</span><span class="kbd">R / Shift+R</span></div>
            <div class="shortcut-item"><span>Flip Horizontal / Vertical</span><span class="kbd">X / Y</span></div>
            <div class="shortcut-item"><span>Test Float in Harbor</span><span class="kbd">F</span></div>
            <div class="shortcut-item"><span>Balance Guide Overlay</span><span class="kbd">O</span></div>
            <div class="shortcut-item"><span>Undo / Redo</span><span class="kbd">Ctrl+Z / Y</span></div>
            <div class="shortcut-item"><span>Engine Throttle</span><span class="kbd">A / D</span></div>
            <div class="shortcut-item"><span>Water-Jet Boost</span><span class="kbd">Space</span></div>
            <div class="shortcut-item"><span>Deck Sprinkler / Anchor</span><span class="kbd">E / S</span></div>
          </div>
        </div>
      `;
    }

    return `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="modal-card">
          <div class="modal-header">
            <h2>? How to Play Tidecraft ${isSailing ? '<span style="font-size:12.5px;color:var(--accent-teal);font-weight:700">· Voyage Paused</span>' : ''}</h2>
            <button class="btn" id="btn-close-modal">${isSailing ? '▶ Resume Voyage' : '✕ Close'}</button>
          </div>

          <div class="help-tabs">
            <button class="help-tab ${tab === 'build' ? 'active' : ''}" data-help-tab="build">1. Build Your Boat</button>
            <button class="help-tab ${tab === 'sail' ? 'active' : ''}" data-help-tab="sail">2. Sail & Survive</button>
            <button class="help-tab ${tab === 'counters' ? 'active' : ''}" data-help-tab="counters">3. Icons & Hazard Counters</button>
          </div>

          ${body}

          <div style="display:flex;justify-content:space-between;align-items:center;padding-top:6px;border-top:1px solid rgba(255,255,255,0.1)">
            <button class="btn" id="btn-replay-tips">↺ Replay Quick-Start Tips</button>
            <button class="btn btn-primary" id="btn-close-modal-footer">${isSailing ? '▶ Resume Voyage' : 'Got It — Back to Shipyard'}</button>
          </div>
        </div>
      </div>
    `;
  }

  // === SELF-EXPLANATORY DISASTER SELECTOR WITH "HELPFUL GEAR ✓" CHECKS ===
  private renderDisastersModal(): string {
    const g = this.game;
    const installedParts = new Set<PartId>(g.save.currentBlocks.map((b) => b.partId));
    const standardDisasters = DISASTER_LIST.filter((d) => !d.isZenMixer);

    return `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="modal-card">
          <div class="modal-header">
            <h2>⛵ Choose Your Sea & Disaster</h2>
            <div style="display:flex;gap:8px;align-items:center">
              <span class="stat-chip">${g.save.completedDisasters.length} / 11 Seas Cleared</span>
              <button class="btn" id="btn-close-modal">✕ Close</button>
            </div>
          </div>

          <div style="font-size:12.5px;color:var(--text-muted)">
            Each sea shows <b>Helpful Gear</b> for its hazards — <span style="color:var(--accent-green);font-weight:700">green ✓</span> means your current boat already has it installed!
          </div>

          <div class="disaster-grid">
            ${standardDisasters
              .map((d) => {
                const unlocked = g.isDisasterUnlocked(d.id);
                const done = g.save.completedDisasters.includes(d.id);
                return `
                  <button class="disaster-card ${unlocked ? '' : 'locked'} ${done ? 'completed' : ''}" data-launch-disaster="${d.id}" ${unlocked ? '' : 'disabled'}>
                    <div class="disaster-head">
                      <span>${d.icon} ${escapeHtml(d.name)} ${done ? '<span style="color:var(--accent-green)">✓</span>' : ''}</span>
                      <span class="diff-tag diff-${d.difficultyTag}">${d.difficultyTag}</span>
                    </div>
                    <div class="disaster-desc">${escapeHtml(d.description)}</div>
                    <div class="gear-check-row">
                      <span class="gear-label">Helpful Gear:</span>
                      ${d.recommendedParts
                        .map((pid) => {
                          const has = installedParts.has(pid);
                          return `<span class="gear-badge ${has ? 'installed' : ''}">${has ? '✓ ' : ''}${escapeHtml(PARTS[pid].shortName)}</span>`;
                        })
                        .join('')}
                    </div>
                    <div class="disaster-foot">
                      <span>${unlocked ? `⏱ ${d.duration}s to Sunrise` : `🔒 Survive ${d.unlockRequirement} sea${d.unlockRequirement > 1 ? 's' : ''} to unlock`}</span>
                      <span style="color:var(--accent-gold)">Reward ~${d.rewardBase} ✦</span>
                    </div>
                  </button>
                `;
              })
              .join('')}
          </div>

          <!-- Highlighted Zen Free-Sail & Custom Disaster Mixer Section -->
          <div class="zen-banner-card">
            <div>
              <div style="font-size:15px;font-weight:800;color:#ffe8b8">🌅 Zen Free-Sail & Custom Disaster Mixer</div>
              <div style="font-size:12.5px;color:#d2e6f2;margin-top:3px">
                Drift endlessly across tranquil sunset swells — or mix multiple wild disasters at once (e.g., Ocean Fire + Meteors + Icebergs) to test any build!
              </div>
            </div>
            <button class="btn btn-primary" data-launch-disaster="zen_mixer">Open Zen & Custom Mixer ▶</button>
          </div>
        </div>
      </div>
    `;
  }

  private renderMixerModal(): string {
    const mix = this.game.customMix;
    const toggles: { key: keyof CustomMixConfig; label: string }[] = [
      { key: 'rain', label: '🌧 Rain Curtains' },
      { key: 'snow', label: '❄ Freezing Snow' },
      { key: 'lightning', label: '⚡ Storm Lightning' },
      { key: 'tsunami', label: '🌊 Tsunami Walls' },
      { key: 'oceanFire', label: '🔥 Ocean Fire' },
      { key: 'maelstrom', label: '🌀 Maelstrom Vortex' },
      { key: 'icebergs', label: '🧊 Physical Icebergs' },
      { key: 'meteors', label: '☄ Meteor Shower' },
      { key: 'waterspouts', label: '🌪 Waterspouts' },
      { key: 'bloodMoon', label: '🌕 Blood Moon Gravity' },
      { key: 'leviathan', label: '🐋 Abyssal Leviathan' },
    ];

    return `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="modal-card compact" style="width:min(640px,100%)">
          <div class="modal-header">
            <h2>🌅 Zen Free-Sail & Custom Disaster Mixer</h2>
            <button class="btn" id="btn-back-disasters">← Back</button>
          </div>
          <div style="font-size:12.5px;color:var(--text-muted)">
            Leave hazards unchecked for a tranquil endless sunset drift — or combine any wild disasters at once!
          </div>

          <div class="mixer-panel">
            <div class="meter-row">
              <div class="meter-label"><span>Wave Height Scale</span><strong id="mix-wave-val">${mix.waveIntensity.toFixed(1)}×</strong></div>
              <input type="range" id="mix-wave" min="0.3" max="2.0" step="0.1" value="${mix.waveIntensity}" style="width:100%;accent-color:var(--accent-gold)" />
            </div>
            <div class="meter-row">
              <div class="meter-label"><span>Wind Strength</span><strong id="mix-wind-val">${mix.windIntensity.toFixed(1)}×</strong></div>
              <input type="range" id="mix-wind" min="0" max="2.0" step="0.1" value="${mix.windIntensity}" style="width:100%;accent-color:var(--accent-gold)" />
            </div>
            <div class="mixer-toggles">
              ${toggles
                .map(
                  (t) => `
                <label class="toggle-chip">
                  <input type="checkbox" data-mix-key="${t.key}" ${mix[t.key] ? 'checked' : ''} />
                  <span>${t.label}</span>
                </label>`
                )
                .join('')}
            </div>
          </div>

          <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap">
            <button class="btn" id="btn-mix-calm">🌅 Calm Sunset</button>
            <button class="btn" id="btn-mix-chaos">🔥☄❄ Chaos Mix</button>
            <button class="btn btn-primary" id="btn-launch-mix">Launch Custom Sea ▶</button>
          </div>
        </div>
      </div>
    `;
  }

  private renderWorkshopModal(): string {
    const g = this.game;
    return `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="modal-card compact" style="width:min(580px,100%)">
          <div class="modal-header">
            <h2>📁 Blueprints & Paint Workshop</h2>
            <button class="btn" id="btn-close-modal">✕ Close</button>
          </div>

          <div>
            <div class="eng-title" style="margin-bottom:8px">Hull Paint & Trim Colors</div>
            <div class="palette-swatches">
              ${PAINT_PALETTES.map(
                (p) => `
                <button class="swatch-btn ${g.save.selectedPaletteId === p.id ? 'active' : ''}" data-palette-id="${p.id}">
                  <div class="swatch-dots">
                    <span class="swatch-dot" style="background:${p.woodPrimary}"></span>
                    <span class="swatch-dot" style="background:${p.cabinRoof}"></span>
                    <span class="swatch-dot" style="background:${p.sailStripe}"></span>
                  </div>
                  <span>${escapeHtml(p.name)}</span>
                </button>`
              ).join('')}
            </div>
          </div>

          <div style="display:flex;align-items:center;justify-content:space-between;background:rgba(255,255,255,0.05);padding:10px 12px;border-radius:11px">
            <div>
              <div style="font-weight:700;font-size:13px">Ship Mascot Companion</div>
              <div style="font-size:12px;color:var(--text-muted)">Appears on every Ship Mascot Perch</div>
            </div>
            <button class="btn active" id="btn-toggle-mascot">
              ${g.save.mascotType === 'cat' ? '🐱 Raincoat Cat' : '🐦 Sailor Seagull'}
            </button>
          </div>

          <div>
            <div class="eng-title" style="margin-bottom:8px">Saved Vessel Blueprints</div>
            <div class="input-row" style="margin-bottom:10px">
              <input class="text-input" id="bp-name-input" placeholder="Name your vessel (e.g. Sunrunner II)..." maxlength="28" />
              <button class="btn btn-primary" id="btn-save-bp">💾 Save Current</button>
            </div>
            <div style="display:flex;flex-direction:column;gap:6px;max-height:190px;overflow-y:auto">
              ${
                g.save.blueprints.length === 0
                  ? `<div style="font-size:12.5px;color:var(--text-muted);text-align:center;padding:12px">No saved blueprints yet. Build a vessel and save it here!</div>`
                  : g.save.blueprints
                      .map(
                        (bp) => `
                    <div class="blueprint-row">
                      <div>
                        <div style="font-weight:700;font-size:13px">${escapeHtml(bp.name)}</div>
                        <div style="font-size:11.5px;color:var(--text-muted)">${bp.blocks.length} parts</div>
                      </div>
                      <div style="display:flex;gap:6px">
                        <button class="btn" data-load-bp="${bp.id}">Load</button>
                        <button class="btn btn-icon" data-del-bp="${bp.id}" title="Delete blueprint">✕</button>
                      </div>
                    </div>`
                      )
                      .join('')
              }
            </div>
          </div>
        </div>
      </div>
    `;
  }

  // === CLEAR SUNRISE VICTORY / HARBOR RECOVERY SUMMARY CARD ===
  private renderSummaryModal(s: VoyageSummary): string {
    const headline = s.victory
      ? '🌅 Sunrise Reached!'
      : '⚓ Rescued Back to Harbor — Boat Restored Free';
    const note = !s.victory
      ? s.lossReason
        ? `${s.lossReason} Your full boat blueprint is restored free in drydock.`
        : 'Your full boat blueprint is restored free in drydock — tweak your parts or try another sea!'
      : 'Your vessel weathered the sea with grace! Spend your Salvage on new parts or sail right back out.';

    // Show locked parts that the player can now afford!
    const affordableParts = Object.values(PARTS)
      .filter((p) => !this.game.save.unlockedParts.includes(p.id) && p.unlockCost <= this.game.save.salvage)
      .slice(0, 3);

    return `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="modal-card compact">
          <div class="modal-header">
            <h2>${headline}</h2>
          </div>
          <div style="font-size:13px;color:var(--text-muted)">
            <b>${escapeHtml(s.disasterName)}</b> — Survived ${Math.round(s.timeSurvived)}s · Hull Integrity: ${s.intactPercent}%${s.chunksLost > 0 ? ` · ${s.chunksLost} section${s.chunksLost > 1 ? 's' : ''} snapped` : ''}
          </div>

          <div class="summary-table">
            <div class="summary-row"><span>Survival Reward</span><strong>+${s.baseSalvage} ✦</strong></div>
            ${s.intactBonus > 0 ? `<div class="summary-row"><span>Hull Integrity Bonus</span><strong>+${s.intactBonus} ✦</strong></div>` : ''}
            <div class="summary-row"><span>Crates Collected (${s.cratesCollected})</span><strong>+${s.crateSalvage} ✦</strong></div>
            ${s.cozyBonus > 0 ? `<div class="summary-row"><span>Lantern & Cozy Bonus</span><strong>+${s.cozyBonus} ✦</strong></div>` : ''}
            <div class="summary-row total"><span>Total Salvage Earned</span><span>+${s.totalSalvage} ✦</span></div>
          </div>

          ${
            s.newlyUnlockedDisasters.length > 0
              ? `<div style="background:rgba(92,224,158,0.14);border:1px solid rgba(92,224,158,0.45);padding:10px 12px;border-radius:11px;font-size:12.5px">
                  ✨ <b>Newly Unlocked Seas:</b> ${s.newlyUnlockedDisasters.map(escapeHtml).join(', ')}
                </div>`
              : ''
          }

          ${
            affordableParts.length > 0
              ? `<div style="background:rgba(246,204,116,0.1);border:1px solid var(--border-brass);padding:10px 12px;border-radius:11px;font-size:12px">
                  <div style="font-weight:700;color:#ffe8b8;margin-bottom:6px">🔓 New Parts Ready to Unlock in Harbor:</div>
                  <div class="counter-chips">
                    ${affordableParts
                      .map(
                        (p) => `
                      <span class="counter-chip" style="background:rgba(246,204,116,0.14);border-color:var(--border-brass);color:#fff0cc">
                        <img src="${this.getPartIcon(p.id)}" alt="${escapeHtml(p.shortName)}" />
                        ${escapeHtml(p.shortName)} (${p.unlockCost}✦)
                      </span>`
                      )
                      .join('')}
                  </div>
                </div>`
              : ''
          }

          <div style="font-size:12.5px;color:var(--text-muted);line-height:1.45">${escapeHtml(note)}</div>

          <div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap">
            ${s.victory && this.game.mode === 'sunrise' ? `<button class="btn" id="btn-keep-drifting">✨ Keep Drifting</button>` : ''}
            <button class="btn" id="btn-sail-again">⛵ Sail Again</button>
            <button class="btn btn-primary" id="btn-dock-harbor">🔧 Customize Boat</button>
          </div>
        </div>
      </div>
    `;
  }

  private bindEvents(): void {
    const g = this.game;

    // Help modal open
    document.getElementById('btn-open-help')?.addEventListener('click', () => this.openHelpModal());
    document.getElementById('btn-dismiss-onboarding')?.addEventListener('click', () => g.dismissOnboarding());
    document.getElementById('btn-replay-tips')?.addEventListener('click', () => {
      g.replayOnboardingTips();
      this.closeModal();
    });

    // Help tabs
    this.root.querySelectorAll<HTMLButtonElement>('[data-help-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeHelpTab = btn.dataset.helpTab as HelpTab;
        this.render();
      });
    });

    // Harbor top & utility pill buttons
    document.getElementById('btn-rotate')?.addEventListener('click', () => g.rotateActiveOrHovered(false, true));
    document.getElementById('btn-flip-x')?.addEventListener('click', () => g.flipActiveOrHovered('x', true));
    document.getElementById('btn-flip-y')?.addEventListener('click', () => g.flipActiveOrHovered('y', true));
    document.getElementById('btn-float-toggle')?.addEventListener('click', () => g.toggleDrydockFloat());
    document.getElementById('btn-overlay-toggle')?.addEventListener('click', () => g.toggleEngineeringOverlay());
    document.getElementById('btn-undo')?.addEventListener('click', () => g.undo());
    document.getElementById('btn-redo')?.addEventListener('click', () => g.redo());
    document.getElementById('btn-starter')?.addEventListener('click', () => g.loadStarterBoat());
    document.getElementById('btn-clear')?.addEventListener('click', () => g.clearBoat());
    document.getElementById('btn-upgrade-dock')?.addEventListener('click', () => g.purchaseNextDrydockUpgrade());
    document.getElementById('btn-quick-launch')?.addEventListener('click', () => {
      if (g.selectedDisasterId === 'zen_mixer') {
        this.activeModal = 'mixer';
        this.render();
      } else {
        g.launchVoyage(g.selectedDisasterId);
      }
    });
    document.getElementById('btn-open-disasters')?.addEventListener('click', () => {
      g.audio.unlock();
      this.activeModal = 'disasters';
      this.render();
    });
    document.getElementById('btn-workshop')?.addEventListener('click', () => {
      g.audio.unlock();
      this.activeModal = 'workshop';
      this.render();
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-quick-palette]').forEach((btn) => {
      btn.addEventListener('click', () => g.setPalette(btn.dataset.quickPalette!));
    });

    // Audio
    document.getElementById('btn-mute')?.addEventListener('click', () => {
      g.audio.unlock();
      g.audio.setMuted(!g.audio.muted);
      g.save.audio.muted = g.audio.muted;
      writeSaveData(g.save);
      this.render();
    });

    // Category tabs
    this.root.querySelectorAll<HTMLButtonElement>('[data-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeCategory = btn.dataset.cat as PartCategory;
        this.hoveredPartId = null;
        this.render();
      });
    });

    // Part tiles + visual-bar hover popover
    const popoverEl = document.getElementById('part-popover');
    this.root.querySelectorAll<HTMLButtonElement>('[data-part]').forEach((btn) => {
      const pid = btn.dataset.part as PartId;
      btn.addEventListener('mouseenter', () => {
        this.hoveredPartId = pid;
        if (popoverEl) {
          popoverEl.innerHTML = this.renderPopoverContent(pid);
          popoverEl.classList.add('visible');
        }
      });
      btn.addEventListener('mouseleave', () => {
        if (this.hoveredPartId === pid) {
          this.hoveredPartId = null;
          if (popoverEl) popoverEl.classList.remove('visible');
        }
      });
      btn.addEventListener('click', () => {
        if (g.save.unlockedParts.includes(pid)) {
          g.selectPart(pid);
        } else {
          g.unlockPart(pid);
        }
      });
    });

    // Sailing helm controls
    document.getElementById('throttle-slider')?.addEventListener('input', (e) => {
      g.setThrottle(parseFloat((e.target as HTMLInputElement).value));
    });
    document.getElementById('btn-rev')?.addEventListener('click', () => {
      g.setThrottle(Math.max(-1, g.boat.throttle - 0.5));
      this.updateSailingHudLive();
    });
    document.getElementById('btn-stop')?.addEventListener('click', () => {
      g.setThrottle(0);
      this.updateSailingHudLive();
    });
    document.getElementById('btn-fwd')?.addEventListener('click', () => {
      g.setThrottle(Math.min(1, g.boat.throttle + 0.5));
      this.updateSailingHudLive();
    });
    document.getElementById('btn-boost')?.addEventListener('click', () => g.triggerBooster());
    document.getElementById('btn-sprinkler')?.addEventListener('click', () => g.toggleSprinkler());
    document.getElementById('btn-anchor')?.addEventListener('click', () => g.toggleSeaAnchor());
    document.getElementById('btn-return-harbor')?.addEventListener('click', () => {
      if (g.mode === 'sunrise') {
        g.dockFromSummary();
      } else if (g.activeDisaster.isZenMixer && g.voyageTime > 6) {
        g.returnToHarbor(true);
      } else {
        g.returnToHarbor(false);
      }
    });

    // Modal close handlers
    document.getElementById('modal-backdrop')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget && this.activeModal !== 'summary') {
        this.closeModal();
      }
    });
    document.getElementById('btn-close-modal')?.addEventListener('click', () => this.closeModal());
    document.getElementById('btn-close-modal-footer')?.addEventListener('click', () => this.closeModal());

    // Disaster selector launch
    this.root.querySelectorAll<HTMLButtonElement>('[data-launch-disaster]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.launchDisaster as DisasterId;
        if (id === 'zen_mixer') {
          this.activeModal = 'mixer';
          this.render();
        } else {
          this.activeModal = 'none';
          g.launchVoyage(id);
        }
      });
    });

    // Mixer controls
    document.getElementById('btn-back-disasters')?.addEventListener('click', () => {
      this.activeModal = 'disasters';
      this.render();
    });
    document.getElementById('mix-wave')?.addEventListener('input', (e) => {
      g.customMix.waveIntensity = parseFloat((e.target as HTMLInputElement).value);
      const lbl = document.getElementById('mix-wave-val');
      if (lbl) lbl.textContent = `${g.customMix.waveIntensity.toFixed(1)}×`;
    });
    document.getElementById('mix-wind')?.addEventListener('input', (e) => {
      g.customMix.windIntensity = parseFloat((e.target as HTMLInputElement).value);
      const lbl = document.getElementById('mix-wind-val');
      if (lbl) lbl.textContent = `${g.customMix.windIntensity.toFixed(1)}×`;
    });
    this.root.querySelectorAll<HTMLInputElement>('[data-mix-key]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const key = cb.dataset.mixKey as keyof CustomMixConfig;
        (g.customMix as unknown as Record<string, boolean | number>)[key] = cb.checked;
      });
    });
    document.getElementById('btn-mix-calm')?.addEventListener('click', () => {
      g.customMix = {
        waveIntensity: 0.5,
        windIntensity: 0.3,
        rain: false,
        snow: false,
        lightning: false,
        tsunami: false,
        oceanFire: false,
        maelstrom: false,
        icebergs: false,
        meteors: false,
        waterspouts: false,
        bloodMoon: false,
        leviathan: false,
      };
      this.render();
    });
    document.getElementById('btn-mix-chaos')?.addEventListener('click', () => {
      g.customMix = {
        waveIntensity: 1.4,
        windIntensity: 1.3,
        rain: false,
        snow: true,
        lightning: true,
        tsunami: false,
        oceanFire: true,
        maelstrom: false,
        icebergs: true,
        meteors: true,
        waterspouts: false,
        bloodMoon: false,
        leviathan: true,
      };
      this.render();
    });
    document.getElementById('btn-launch-mix')?.addEventListener('click', () => {
      this.activeModal = 'none';
      g.launchVoyage('zen_mixer', g.customMix);
    });

    // Paint & Blueprints modal
    this.root.querySelectorAll<HTMLButtonElement>('[data-palette-id]').forEach((btn) => {
      btn.addEventListener('click', () => g.setPalette(btn.dataset.paletteId!));
    });
    document.getElementById('btn-toggle-mascot')?.addEventListener('click', () => g.toggleMascotType());
    document.getElementById('btn-save-bp')?.addEventListener('click', () => {
      const inp = document.getElementById('bp-name-input') as HTMLInputElement | null;
      g.saveBlueprint(inp?.value ?? '');
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-load-bp]').forEach((btn) => {
      btn.addEventListener('click', () => {
        g.loadBlueprint(btn.dataset.loadBp!);
        this.closeModal();
      });
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-del-bp]').forEach((btn) => {
      btn.addEventListener('click', () => g.deleteBlueprint(btn.dataset.delBp!));
    });

    // Summary modal buttons
    document.getElementById('btn-keep-drifting')?.addEventListener('click', () => {
      this.activeModal = 'none';
      this.render();
    });
    document.getElementById('btn-sail-again')?.addEventListener('click', () => {
      this.activeModal = 'none';
      this.pendingSummary = null;
      g.sailAgain();
    });
    document.getElementById('btn-dock-harbor')?.addEventListener('click', () => {
      this.activeModal = 'none';
      this.pendingSummary = null;
      g.dockFromSummary();
    });
  }
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
