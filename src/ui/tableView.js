import { ARCHETYPES, maybePickQuip, pickOpponentName, sampleArchetype } from '../ai/archetypes.js';
import {
  ANALYST_PRESETS,
  ANALYST_SYSTEM_PROMPT,
  buildAnalystContext,
  buildChatRequestPayload,
  formatContextBriefing,
  generateOfflineAnalysis,
  loadAnalystSettings,
  parseStreamingContent,
  resolveMaxTokens,
  saveAnalystSettings,
} from '../ai/analyst.js';
import { decideAIAction } from '../ai/decision.js';
import { TableHUD } from '../ai/hud.js';
import { analyzePostflopHand } from '../engine/equity.js';
import { evaluateHand } from '../engine/evaluator.js';
import { PokerTable } from '../engine/table.js';
import { FORMAT_META } from '../career/events.js';
import { pokerAudio } from '../career/audio.js';
import { TournamentManager } from '../career/mtt.js';
import {
  clearActiveSession,
  formatMoney,
  formatTableAmount,
  recordEventResult,
  saveActiveSession,
  saveCareerState,
} from '../career/state.js';
import {
  closeModal,
  downloadSaveFile,
  escapeHTML,
  renderCardHTML,
  showModal,
  showToast,
} from './components.js';

/**
 * Compute seat coordinates (% left, % top) around an oval table so Hero (seat 0)
 * is anchored cleanly at bottom-center and opponents wrap clockwise.
 */
function getSeatGeometry(seatIndex, maxSeats) {
  // Angle in radians: Math.PI/2 is bottom-center (Hero)
  // Clockwise on screen (y grows downward) means INCREASING angle!
  const angle = Math.PI / 2 + (seatIndex / maxSeats) * Math.PI * 2;
  const rx = 44.5;
  const ry = 41.0;
  const x = 50 + Math.cos(angle) * rx;
  const y = 49 + Math.sin(angle) * ry;

  // Chip bet placement tucked neatly inside the rail toward center
  const betX = 50 + Math.cos(angle) * 28.0;
  const betY = 49 + Math.sin(angle) * 23.5;

  return { x, y, betX, betY };
}

const SPEED_DELAYS = {
  normal: { ai: 620, runout: 800 },
  fast: { ai: 280, runout: 420 },
  turbo: { ai: 110, runout: 220 },
};

/**
 * Live No-Limit Texas Hold'em Table Controller & Renderer.
 * Handles Cash Sit-In Games, Friendly Single-Table SNGs, and Multi-Table MTTs.
 */
export class TableView {
  constructor(rootEl, { event, initialBuyIn, restoredSession = null, getState, onExitToDashboard }) {
    this.rootEl = rootEl;
    this.event = restoredSession ? restoredSession.event : event;
    this.getState = getState;
    this.onExitToDashboard = onExitToDashboard;
    this.isRestored = Boolean(restoredSession);

    this.isCash = this.event.format === 'cash';
    this.isTournament = !this.isCash;
    this.chipUnit = this.isCash ? this.event.chipUnit || 100 : 1;

    // Session accounting
    this.totalBuyInCents = restoredSession ? restoredSession.totalBuyInCents : initialBuyIn;
    this.sessionHands = restoredSession ? restoredSession.sessionHands || 0 : 0;
    this.sessionVpip = restoredSession ? restoredSession.sessionVpip || 0 : 0;
    this.sessionPfr = restoredSession ? restoredSession.sessionPfr || 0 : 0;
    this.sessionNetBB = restoredSession ? restoredSession.sessionNetBB || 0 : 0;
    this.leaveAfterHand = restoredSession ? Boolean(restoredSession.leaveAfterHand) : false;
    this.sessionEnded = false;

    this.hud = restoredSession?.hud ? TableHUD.deserialize(restoredSession.hud) : new TableHUD();
    this.usedCashNames = new Set(restoredSession?.usedCashNames || ['You']);
    this.nextCashSeq = restoredSession?.nextCashSeq || 1;
    this.drawerTab = restoredSession?.drawerTab || 'log'; // log | info | reads | coach
    this.drawerCollapsed = Boolean(restoredSession?.drawerCollapsed);
    this.analystSettings = loadAnalystSettings();
    this.serverAnalystConfig = null;
    this.hasServerProxy = false;
    this.coachMessages = [];
    this.coachLoading = false;
    this.coachAbortController = null;
    this.coachDraft = '';
    this.activeQuips = new Map(); // playerId -> { text, expiresAt }
    this.handNotices = [...(restoredSession?.handNotices || [])];
    this.pendingRaiseValue = null;
    this.aiTimer = null;
    this.destroyed = false;

    const state = this.getState();
    pokerAudio.setEnabled(state.settings.soundEnabled);

    const amountFormatter = this.isCash
      ? (amt) => formatMoney(amt)
      : (amt) => Math.round(amt).toLocaleString('en-US');

    if (restoredSession) {
      this.tm = restoredSession.tm ? TournamentManager.deserialize(restoredSession.tm) : null;
      this.table = PokerTable.deserialize(restoredSession.table, {
        formatAmount: amountFormatter,
      });
    } else if (this.isTournament) {
      this.tm = new TournamentManager(this.event);
      const blinds = this.tm.getCurrentBlinds();
      this.table = new PokerTable({
        maxSeats: this.event.seatsPerTable,
        smallBlind: blinds.sb,
        bigBlind: blinds.bb,
        ante: blinds.ante,
        chipUnit: 1,
        formatAmount: amountFormatter,
      });
      const roster = this.tm.initializeField(state.playerName || 'You');
      roster.forEach((p, idx) => this.table.seatPlayer(p, idx));
    } else {
      this.tm = null;
      this.table = new PokerTable({
        maxSeats: this.event.seatsPerTable,
        smallBlind: this.event.smallBlind,
        bigBlind: this.event.bigBlind,
        ante: 0,
        chipUnit: this.chipUnit,
        rakePercent: this.event.rakePercent || 0,
        rakeCap: this.event.rakeCap || 0,
        formatAmount: amountFormatter,
      });
      this.table.seatPlayer(
        {
          id: 'hero',
          name: state.playerName || 'You',
          isHuman: true,
          stack: initialBuyIn,
          avatar: 'YOU',
        },
        0
      );
      for (let seatIdx = 1; seatIdx < this.event.seatsPerTable; seatIdx++) {
        this.table.seatPlayer(this.createCashOpponent(), seatIdx);
      }
    }

    this.keyHandler = (e) => this.handleKeydown(e);
    document.addEventListener('keydown', this.keyHandler);
    this.loadServerAnalystConfig();
  }

  serializeSession() {
    return {
      version: 1,
      savedAt: new Date().toISOString(),
      event: structuredClone(this.event),
      totalBuyInCents: this.totalBuyInCents,
      sessionHands: this.sessionHands,
      sessionVpip: this.sessionVpip,
      sessionPfr: this.sessionPfr,
      sessionNetBB: this.sessionNetBB,
      leaveAfterHand: this.leaveAfterHand,
      usedCashNames: [...this.usedCashNames],
      nextCashSeq: this.nextCashSeq,
      drawerTab: this.drawerTab,
      drawerCollapsed: this.drawerCollapsed,
      handNotices: [...this.handNotices],
      table: this.table.serialize(),
      tm: this.tm ? this.tm.serialize() : null,
      hud: this.hud.serialize(),
    };
  }

  persistSession() {
    if (this.destroyed || this.sessionEnded) return;
    saveActiveSession(this.serializeSession());
  }

  handleExportSave() {
    const state = this.getState();
    saveCareerState(state);
    const activeSession = !this.sessionEnded && !this.destroyed ? this.serializeSession() : null;
    if (activeSession) {
      saveActiveSession(activeSession);
    }
    downloadSaveFile(state, activeSession);
  }

  createCashOpponent() {
    const archId = sampleArchetype(this.event.archetypeWeights);
    const name = pickOpponentName(this.event.nameTier || 'cardroom', this.usedCashNames);
    const min = this.event.minBuyIn;
    const max = this.event.maxBuyIn;
    // Whales & Sharks buy in deeper; short-stackers buy in lighter
    let frac = 0.45 + Math.random() * 0.55;
    if (archId === 'vip_whale' || archId === 'icm_shark') frac = 0.75 + Math.random() * 0.25;
    const rawStack = min + (max - min) * frac;
    const stack = Math.max(min, Math.round(rawStack / this.chipUnit) * this.chipUnit);
    return {
      id: `cash_ai_${this.nextCashSeq++}`,
      name,
      isHuman: false,
      archetypeId: archId,
      stack,
    };
  }

  start() {
    if (this.isRestored) {
      if (this.table.inHand) {
        this.initDefaultRaiseInput();
        this.render();
        this.scheduleTurnIfAI();
      } else {
        this.render();
        const hero = this.table.getPlayer('hero');
        if (this.isCash && hero && hero.stack <= 0) {
          this.openCashRebuyOrLeaveModal();
        }
      }
      return;
    }
    this.startNextHand();
  }

  destroy() {
    this.destroyed = true;
    if (this.aiTimer) clearTimeout(this.aiTimer);
    if (this.coachAbortController) {
      this.coachAbortController.abort();
      this.coachAbortController = null;
    }
    document.removeEventListener('keydown', this.keyHandler);
  }

  clearAITimer() {
    if (this.aiTimer) {
      clearTimeout(this.aiTimer);
      this.aiTimer = null;
    }
  }

  startNextHand() {
    if (this.destroyed || this.sessionEnded) return;
    this.clearAITimer();
    this.handNotices = [];
    this.pendingRaiseValue = null;

    // In cash games, refill busted AI seats or seat fresh opponents before dealing
    if (this.isCash) {
      this.maintainCashTableSeats();
      const hero = this.table.getPlayer('hero');
      if (!hero || hero.stack <= 0) {
        this.openCashRebuyOrLeaveModal();
        return;
      }
    }

    const eligible = this.table.getEligibleForNextHand();
    if (eligible.length < 2) {
      this.render();
      return;
    }

    this.table.startHand();
    pokerAudio.playCard();
    this.persistSession();
    this.render();
    this.scheduleTurnIfAI();
  }

  maintainCashTableSeats() {
    for (let i = 1; i < this.table.maxSeats; i++) {
      const p = this.table.seats[i];
      if (!p) {
        this.table.seatPlayer(this.createCashOpponent(), i);
      } else if (p.stack < this.event.bigBlind * 5) {
        // Busted/super-short AI either reloads or leaves for a fresh face
        const rebuyProb =
          p.archetypeId === 'vip_whale' || p.archetypeId === 'maniac' ? 0.65 : 0.45;
        if (Math.random() < rebuyProb) {
          const reloadAmt =
            Math.round(
              (this.event.minBuyIn + Math.random() * (this.event.maxBuyIn - this.event.minBuyIn)) /
                this.chipUnit
            ) * this.chipUnit;
          p.stack = reloadAmt;
          p.tilt = Math.min(1, (p.tilt || 0) + 0.2);
          this.handNotices.push(`${p.name} reloaded to ${formatMoney(reloadAmt)}.`);
        } else {
          this.table.removePlayer(p.id);
          const newcomer = this.createCashOpponent();
          this.table.seatPlayer(newcomer, i);
          this.handNotices.push(`${p.name} left the table; ${newcomer.name} sat in.`);
        }
      }
    }
  }

  scheduleTurnIfAI() {
    if (this.destroyed || this.sessionEnded) return;
    this.clearAITimer();

    if (!this.table.inHand) {
      this.onHandFinished();
      return;
    }

    const actor = this.table.seats[this.table.actionSeat];
    if (!actor || actor.isHuman) {
      this.initDefaultRaiseInput();
      this.render();
      return;
    }

    const speed = this.getState().settings.speed || 'normal';
    const delay = (SPEED_DELAYS[speed] || SPEED_DELAYS.normal).ai;

    this.aiTimer = setTimeout(() => {
      if (this.destroyed || !this.table.inHand) return;
      const snap = this.table.getSnapshot();
      const tState = this.tm ? this.tm.getTelemetry(this.table) : null;
      const decision = decideAIAction(snap, actor.id, {
        tournamentState: tState,
        chipUnit: this.chipUnit,
      });

      this.playSoundForAction(decision.type);
      this.table.act(actor.id, decision);

      // Occasional personality quip on big calls or raises/all-ins
      if (decision.type === 'allin' || (decision.type === 'raise' && Math.random() < 0.25)) {
        const q = maybePickQuip(actor.archetypeId, 'bigPot', 0.32);
        if (q) this.setQuip(actor.id, q);
      } else if (decision.type === 'call' && Math.random() < 0.14) {
        const q = maybePickQuip(actor.archetypeId, 'call', 0.35);
        if (q) this.setQuip(actor.id, q);
      }

      this.persistSession();
      this.render();
      this.scheduleTurnIfAI();
    }, delay);
  }

  performHeroAction(action) {
    if (this.destroyed || !this.table.inHand) return;
    const actor = this.table.seats[this.table.actionSeat];
    if (!actor || !actor.isHuman) return;

    try {
      this.playSoundForAction(action.type);
      this.table.act('hero', action);
      this.pendingRaiseValue = null;
      this.persistSession();
      this.render();
      this.scheduleTurnIfAI();
    } catch (err) {
      showToast(err.message || 'Illegal action', 'danger');
    }
  }

  playSoundForAction(type) {
    if (type === 'fold') pokerAudio.playFold();
    else if (type === 'check') pokerAudio.playCheck();
    else if (type === 'allin') pokerAudio.playAllIn();
    else pokerAudio.playChip();
  }

  setQuip(playerId, text) {
    this.activeQuips.set(playerId, { text, expiresAt: Date.now() + 3200 });
  }

  onHandFinished() {
    const snap = this.table.getSnapshot();
    this.hud.recordHand(snap);

    const hero = this.table.getPlayer('hero');
    if (hero && hero.inCurrentHand) {
      this.sessionHands++;
      if (hero.vpipThisHand) this.sessionVpip++;
      if (hero.pfrThisHand) this.sessionPfr++;

      if (this.isCash) {
        const start = this.table.startingStacksThisHand.get('hero') || hero.stack;
        this.sessionNetBB += (hero.stack - start) / this.event.bigBlind;
      }
    }

    const summary = snap.handSummary;
    if (summary) {
      if (summary.winnerIds.includes('hero')) {
        pokerAudio.playWin();
      } else {
        // Winner AI occasional quip
        const winId = summary.winnerIds[0];
        const winPlayer = this.table.getPlayer(winId);
        if (winPlayer && !winPlayer.isHuman) {
          const q = maybePickQuip(winPlayer.archetypeId, 'win', 0.25);
          if (q) this.setQuip(winPlayer.id, q);
        }
      }
    }

    // Tournament progression
    if (this.tm) {
      const outcome = this.tm.onHandComplete(this.table);
      this.handNotices.push(...outcome.notices);
      if (outcome.levelUp) {
        showToast(outcome.notices[outcome.notices.length - 1], 'gold', 4200);
      }
      if (outcome.finished) {
        this.render();
        setTimeout(() => {
          if (!this.destroyed) {
            this.concludeTournament(outcome);
          }
        }, 1100);
        return;
      }
    }

    // Cash game leave-after-hand check
    if (this.isCash && this.leaveAfterHand) {
      this.render();
      setTimeout(() => {
        if (!this.destroyed) this.concludeCashSession();
      }, 650);
      return;
    }

    // Cash game Hero busted check
    if (this.isCash && hero && hero.stack <= 0) {
      this.persistSession();
      this.render();
      setTimeout(() => {
        if (!this.destroyed) this.openCashRebuyOrLeaveModal();
      }, 950);
      return;
    }

    this.persistSession();
    this.render();
  }

  concludeTournament(outcome) {
    if (this.sessionEnded) return;
    this.clearAITimer();
    this.sessionEnded = true;
    clearActiveSession();
    const state = this.getState();

    recordEventResult(state, {
      event: this.event,
      totalBuyIn: this.totalBuyInCents,
      cashOut: outcome.payout,
      handsPlayed: this.sessionHands,
      vpipHands: this.sessionVpip,
      pfrHands: this.sessionPfr,
      place: outcome.place,
      totalEntrants: this.tm.totalEntrants,
      isFinalTable: this.tm.isFinalTable || outcome.place <= this.event.seatsPerTable,
    });
    saveCareerState(state);

    const net = outcome.payout - this.totalBuyInCents;
    const title = outcome.heroWon
      ? `🏆 Champion — ${escapeHTML(this.event.name)}!`
      : outcome.payout > 0
        ? `In The Money — #${outcome.place} of ${this.tm.totalEntrants}!`
        : `Eliminated — #${outcome.place} of ${this.tm.totalEntrants}`;

    showModal({
      title,
      subtitle: `${escapeHTML(this.event.venue)} • ${FORMAT_META[this.event.format].label}`,
      gold: outcome.payout > 0,
      dismissible: false,
      bodyHTML: `
        <div style="display:flex;flex-direction:column;gap:14px;">
          <div class="event-specs">
            <div class="spec-cell"><span class="spec-k">Buy-In</span><span class="spec-v mono">${formatMoney(this.totalBuyInCents)}</span></div>
            <div class="spec-cell"><span class="spec-k">Payout</span><span class="spec-v mono text-gold">${formatMoney(outcome.payout)}</span></div>
            <div class="spec-cell"><span class="spec-k">Net Result</span><span class="spec-v mono ${net >= 0 ? 'text-green' : 'text-red'}">${formatMoney(net, { showSign: true })}</span></div>
          </div>
          <div style="display:flex;justify-content:space-between;font-size:13px;padding:10px 12px;border-radius:8px;background:rgba(255,255,255,0.03);">
            <span class="text-muted">Updated Poker Bankroll</span>
            <strong class="mono text-gold">${formatMoney(state.bankroll)}</strong>
          </div>
          <div class="text-muted" style="font-size:12px;">
            Played ${this.sessionHands} hands • Finished #${outcome.place} out of ${this.tm.totalEntrants} players (Top ${this.tm.paidPlaces} paid).
          </div>
        </div>
      `,
      footerHTML: `<button class="btn btn-gold" id="btn-back-hq">Return to Career HQ</button>`,
      onMount: () => {
        document.getElementById('btn-back-hq')?.addEventListener('click', () => {
          closeModal();
          this.exitToDashboard();
        });
      },
    });
  }

  concludeCashSession() {
    if (this.sessionEnded) return;
    this.clearAITimer();
    this.sessionEnded = true;
    clearActiveSession();
    const state = this.getState();
    const hero = this.table.getPlayer('hero');
    const cashOut = hero ? hero.stack : 0;

    recordEventResult(state, {
      event: this.event,
      totalBuyIn: this.totalBuyInCents,
      cashOut,
      handsPlayed: this.sessionHands,
      vpipHands: this.sessionVpip,
      pfrHands: this.sessionPfr,
      netBB: this.sessionNetBB,
    });
    saveCareerState(state);

    const net = cashOut - this.totalBuyInCents;
    showModal({
      title: `Cashed Out — ${escapeHTML(this.event.name)}`,
      subtitle: `${this.sessionHands} hands played (${this.sessionNetBB >= 0 ? '+' : ''}${this.sessionNetBB.toFixed(1)} BB)`,
      gold: net > 0,
      dismissible: false,
      bodyHTML: `
        <div style="display:flex;flex-direction:column;gap:14px;">
          <div class="event-specs">
            <div class="spec-cell"><span class="spec-k">Total Buy-In</span><span class="spec-v mono">${formatMoney(this.totalBuyInCents)}</span></div>
            <div class="spec-cell"><span class="spec-k">Cashed Out</span><span class="spec-v mono text-gold">${formatMoney(cashOut)}</span></div>
            <div class="spec-cell"><span class="spec-k">Session P&L</span><span class="spec-v mono ${net >= 0 ? 'text-green' : 'text-red'}">${formatMoney(net, { showSign: true })}</span></div>
          </div>
          <div style="display:flex;justify-content:space-between;font-size:13px;padding:10px 12px;border-radius:8px;background:rgba(255,255,255,0.03);">
            <span class="text-muted">Updated Poker Bankroll</span>
            <strong class="mono text-gold">${formatMoney(state.bankroll)}</strong>
          </div>
        </div>
      `,
      footerHTML: `<button class="btn btn-primary" id="btn-back-hq">Return to Career HQ</button>`,
      onMount: () => {
        document.getElementById('btn-back-hq')?.addEventListener('click', () => {
          closeModal();
          this.exitToDashboard();
        });
      },
    });
  }

  openCashTopUpModal() {
    const state = this.getState();
    const hero = this.table.getPlayer('hero');
    if (!hero) return;
    const roomToMax = Math.max(0, this.event.maxBuyIn - hero.stack);
    const maxAdd = Math.min(roomToMax, state.bankroll);
    if (maxAdd < this.chipUnit) {
      showToast(roomToMax <= 0 ? 'Already at table max stack.' : 'Insufficient bankroll to top up.', 'info');
      return;
    }

    const defaultAdd = maxAdd;
    showModal({
      title: 'Top Up Cash Stack',
      subtitle: `Current Stack: ${formatMoney(hero.stack)} • Table Max: ${formatMoney(this.event.maxBuyIn)} • Bankroll: ${formatMoney(state.bankroll)}`,
      bodyHTML: `
        <div style="display:flex;flex-direction:column;gap:10px;">
          <div style="display:flex;justify-content:space-between;">
            <span class="text-muted">Add Chips from Bankroll</span>
            <strong class="mono text-gold" id="topup-val">${formatMoney(defaultAdd)}</strong>
          </div>
          <input type="range" id="topup-slider" min="${this.chipUnit}" max="${maxAdd}" step="${this.chipUnit}" value="${defaultAdd}" style="width:100%;" />
        </div>
      `,
      footerHTML: `
        <button class="btn" id="cancel-topup">Cancel</button>
        <button class="btn btn-primary" id="confirm-topup">Add Chips</button>
      `,
      onMount: () => {
        const slider = document.getElementById('topup-slider');
        const val = document.getElementById('topup-val');
        slider?.addEventListener('input', () => {
          val.textContent = formatMoney(Number(slider.value));
        });
        document.getElementById('cancel-topup')?.addEventListener('click', closeModal);
        document.getElementById('confirm-topup')?.addEventListener('click', () => {
          const add = Number(slider.value);
          state.bankroll -= add;
          hero.stack += add;
          this.totalBuyInCents += add;
          saveCareerState(state);
          this.persistSession();
          closeModal();
          showToast(`Added ${formatMoney(add)} to your stack.`, 'success');
          this.render();
        });
      },
    });
  }

  openCashRebuyOrLeaveModal() {
    const state = this.getState();
    const canRebuy = state.bankroll >= this.event.minBuyIn;
    const maxRebuy = Math.min(this.event.maxBuyIn, state.bankroll);
    const defaultRebuy = Math.max(this.event.minBuyIn, Math.min(maxRebuy, this.event.defaultBuyIn));

    showModal({
      title: 'You Stacked Off!',
      subtitle: `Remaining Bankroll: ${formatMoney(state.bankroll)}`,
      dismissible: false,
      bodyHTML: canRebuy
        ? `
          <div style="display:flex;flex-direction:column;gap:12px;">
            <p class="text-muted" style="margin:0;">Rebuy from your bankroll to keep playing, or call it a night and protect your bankroll.</p>
            <div style="display:flex;justify-content:space-between;">
              <span>Rebuy Amount</span>
              <strong class="mono text-gold" id="rebuy-val">${formatMoney(defaultRebuy)}</strong>
            </div>
            <input type="range" id="rebuy-slider" min="${this.event.minBuyIn}" max="${maxRebuy}" step="${Math.max(this.event.bigBlind, 100)}" value="${defaultRebuy}" style="width:100%;" />
          </div>`
        : `<p class="text-muted" style="margin:0;">Your bankroll (${formatMoney(state.bankroll)}) is below the ${formatMoney(this.event.minBuyIn)} minimum buy-in for this table.</p>`,
      footerHTML: `
        <button class="btn" id="btn-leave-busted">Leave Table</button>
        ${canRebuy ? `<button class="btn btn-primary" id="btn-confirm-rebuy">Rebuy & Keep Playing</button>` : ''}
      `,
      onMount: () => {
        const slider = document.getElementById('rebuy-slider');
        const val = document.getElementById('rebuy-val');
        slider?.addEventListener('input', () => {
          val.textContent = formatMoney(Number(slider.value));
        });
        document.getElementById('btn-leave-busted')?.addEventListener('click', () => {
          closeModal();
          this.concludeCashSession();
        });
        document.getElementById('btn-confirm-rebuy')?.addEventListener('click', () => {
          const amt = Number(slider.value);
          const hero = this.table.getPlayer('hero');
          state.bankroll -= amt;
          hero.stack = amt;
          this.totalBuyInCents += amt;
          saveCareerState(state);
          closeModal();
          showToast(`Rebought for ${formatMoney(amt)}. Good luck!`, 'info');
          this.startNextHand();
        });
      },
    });
  }

  openOpponentScoutModal(player) {
    const read = this.hud.getPlayerRead(player.id);
    const arch = ARCHETYPES[player.archetypeId];
    const showHint = this.getState().settings.showArchetypeHints || read.hands >= 15;
    const isBB = this.getState().settings.showBB;

    showModal({
      title: escapeHTML(player.name),
      subtitle: `Seat #${player.seatIndex + 1} • Stack: ${formatTableAmount(player.stack, { isCash: this.isCash, showBB: isBB, bigBlind: this.table.bigBlind })}`,
      bodyHTML: `
        <div style="display:flex;flex-direction:column;gap:12px;">
          <div class="event-specs" style="grid-template-columns:repeat(4,1fr);">
            <div class="spec-cell"><span class="spec-k">Hands</span><span class="spec-v mono">${read.hands}</span></div>
            <div class="spec-cell"><span class="spec-k">VPIP</span><span class="spec-v mono">${read.hands ? `${read.vpip}%` : '—'}</span></div>
            <div class="spec-cell"><span class="spec-k">PFR</span><span class="spec-v mono">${read.hands ? `${read.pfr}%` : '—'}</span></div>
            <div class="spec-cell"><span class="spec-k">Agg (AF)</span><span class="spec-v mono">${read.hands ? read.af : '—'}</span></div>
          </div>

          <div class="read-card">
            <div class="text-muted" style="font-size:11px;text-transform:uppercase;">Observed Table Read</div>
            <strong style="color:${read.readColor};font-size:15px;">${escapeHTML(read.readLabel)}</strong>
            <div class="text-muted" style="font-size:12px;">
              ${read.hands < 5 ? 'Play at least 5 hands with this opponent to form a reliable statistical read.' : `3-Bet: ${read.threeBet}% • Confidence: ${read.confidence}`}
            </div>
          </div>

          ${
            arch && showHint
              ? `
            <div class="read-card" style="border-color:${arch.color}55;">
              <div class="text-muted" style="font-size:11px;text-transform:uppercase;">Confirmed Player Profile</div>
              <strong style="color:${arch.color}">${escapeHTML(arch.name)} (${escapeHTML(arch.category)})</strong>
              <div style="font-size:12px;color:#cbd5e1;">${escapeHTML(arch.description)}</div>
              <div style="font-size:12px;color:var(--gold);">Exploit: ${escapeHTML(arch.exploitTip)}</div>
            </div>`
              : `<div class="text-muted" style="font-size:12px;">Play ${Math.max(1, 15 - read.hands)} more hands (or toggle "Style Hints" in the top bar) to unlock full profile scouting.</div>`
          }
        </div>
      `,
      footerHTML: `<button class="btn btn-primary" id="close-scout">Close</button>`,
      onMount: () => {
        document.getElementById('close-scout')?.addEventListener('click', closeModal);
      },
    });
  }

  initDefaultRaiseInput() {
    const legal = this.table.getLegalActions('hero');
    if (!legal || (!legal.canBet && !legal.canRaise)) {
      this.pendingRaiseValue = null;
      return;
    }
    const defaultTarget =
      legal.street === 'preflop' && legal.currentBet === this.table.bigBlind
        ? Math.min(legal.maxRaiseTo, Math.max(legal.minRaiseTo, Math.round((this.table.bigBlind * 2.5) / this.chipUnit) * this.chipUnit))
        : legal.minRaiseTo;
    this.pendingRaiseValue = Math.max(legal.minRaiseTo, Math.min(legal.maxRaiseTo, defaultTarget));
  }

  fmt(amount) {
    const st = this.getState();
    return formatTableAmount(amount, {
      isCash: this.isCash,
      showBB: st.settings.showBB,
      bigBlind: this.table.bigBlind,
    });
  }

  fmtRaw(amount) {
    return this.isCash ? formatMoney(amount) : Math.round(amount).toLocaleString('en-US');
  }

  render() {
    if (this.destroyed) return;
    const activeEl = document.activeElement;
    const restoreCoachFocus =
      activeEl && activeEl.id === 'coach-input'
        ? { start: activeEl.selectionStart ?? this.coachDraft.length, end: activeEl.selectionEnd ?? this.coachDraft.length }
        : null;
    const state = this.getState();
    const snap = this.table.getSnapshot();
    const hero = this.table.getPlayer('hero');
    const heroLegal = snap.inHand ? this.table.getLegalActions('hero') : null;
    const tInfo = this.tm ? this.tm.getTelemetry(this.table) : null;
    const now = Date.now();

    // Sync 4-color deck class on body
    document.body.classList.toggle('four-color-deck', Boolean(state.settings.fourColorDeck));

    // Hero live hand description
    let heroHandDesc = '';
    if (hero && hero.holeCards.length === 2 && !hero.folded) {
      if (snap.board.length >= 3) {
        const post = analyzePostflopHand(hero.holeCards, snap.board);
        const drawTags = [];
        if (post.draws.comboDraw) drawTags.push('Combo Draw');
        else {
          if (post.draws.nutFlushDraw) drawTags.push('Nut Flush Draw');
          else if (post.draws.flushDraw) drawTags.push('Flush Draw');
          if (post.draws.oesd) drawTags.push('Open-Ended Straight Draw');
          else if (post.draws.gutshot) drawTags.push('Gutshot');
        }
        heroHandDesc = post.evaluated.label + (drawTags.length ? ` • ${drawTags.join(', ')}` : '');
      } else {
        heroHandDesc = evaluateHand(hero.holeCards).label;
      }
    }

    // Telemetry header pills
    let telemetryHTML = '';
    if (tInfo) {
      const b = tInfo.blinds;
      telemetryHTML = `
        <span class="tele-pill">
          Lvl <strong>${b.level}</strong> • <span class="mono">${b.sb}/${b.bb}${b.ante ? ` (${b.ante})` : ''}</span>
          <span class="text-muted">• ${b.handsUntilNext}h</span>
        </span>
        <span class="tele-pill">
          Players <strong class="mono">${tInfo.remaining}/${tInfo.totalEntrants}</strong>
        </span>
        <span class="tele-pill">
          Rank <strong class="mono text-gold">#${tInfo.heroRank}</strong> • Avg <span class="mono">${this.fmt(tInfo.averageStack)}</span>
        </span>
        ${
          tInfo.isFinalTable && tInfo.isMTT
            ? `<span class="tele-pill tele-ft">★ FINAL TABLE</span>`
            : tInfo.inTheMoney
              ? `<span class="tele-pill tele-itm">IN THE MONEY (Top ${tInfo.paidPlaces})</span>`
              : tInfo.nearBubble
                ? `<span class="tele-pill tele-bubble">MONEY BUBBLE (${tInfo.remaining - tInfo.paidPlaces} off)</span>`
                : `<span class="tele-pill">Pays Top <strong>${tInfo.paidPlaces}</strong></span>`
        }
      `;
    } else {
      const sessionNet = (hero ? hero.stack : 0) - this.totalBuyInCents;
      telemetryHTML = `
        <span class="tele-pill">
          Stakes <strong class="mono">${formatMoney(this.event.smallBlind)}/${formatMoney(this.event.bigBlind)} NL</strong>
        </span>
        <span class="tele-pill">
          Session <strong class="mono ${sessionNet >= 0 ? 'text-green' : 'text-red'}">${formatMoney(sessionNet, { showSign: true })}</strong>
        </span>
        <span class="tele-pill">
          Bankroll <strong class="mono text-gold">${formatMoney(state.bankroll)}</strong>
        </span>
      `;
    }

    // Central Pots
    const potsToDisplay =
      snap.livePots && snap.livePots.length > 0
        ? snap.livePots
        : snap.totalPot > 0
          ? [{ name: 'Pot', amount: snap.totalPot }]
          : [];
    const potsHTML = potsToDisplay
      .map(
        (p) => `
        <div class="pot-pill">
          <span class="pot-chip-icon"></span>
          <span>${potsToDisplay.length > 1 ? `${escapeHTML(p.name)}: ` : 'Pot '}</span>
          <span class="mono">${this.fmt(p.amount)}</span>
        </div>`
      )
      .join('');

    // Winning card highlight set at showdown
    const winSet = new Set(snap.handSummary?.winningCards || []);
    const isShowdown = Boolean(snap.handSummary?.showdown);

    // Community board cards
    const boardSlots = [];
    for (let i = 0; i < 5; i++) {
      const card = snap.board[i];
      if (card) {
        boardSlots.push(
          renderCardHTML(card, {
            size: 'md',
            winning: isShowdown && winSet.has(card),
            dimmed: isShowdown && winSet.size > 0 && !winSet.has(card),
          })
        );
      } else {
        boardSlots.push('<div class="board-placeholder"></div>');
      }
    }

    // Hand result banner
    let bannerHTML = '';
    if (!snap.inHand && snap.handSummary) {
      const msgs = [];
      for (const pb of snap.handSummary.potBreakdowns) {
        for (const w of pb.winners) {
          const wp = this.table.getPlayer(w.id);
          const name = wp ? wp.name : w.id;
          msgs.push(
            `${name} ${name === 'You' ? 'win' : 'wins'} ${this.fmtRaw(w.amount)}${snap.handSummary.showdown ? ` (${w.handLabel})` : ''}`
          );
        }
      }
      if (msgs.length) {
        bannerHTML = `<div class="hand-banner">${escapeHTML(msgs.join(' • '))}</div>`;
      }
    }

    // Seat Pods + Detached Street Bet Chips
    const seatsHTML = [];
    const betChipsHTML = [];
    for (let i = 0; i < snap.maxSeats; i++) {
      const p = snap.seats[i];
      if (!p) continue;
      const geo = getSeatGeometry(i, snap.maxSeats);
      const isActive = snap.inHand && snap.actionSeat === i;
      const isWinner = !snap.inHand && snap.handSummary?.winnerIds.includes(p.id);
      const isRevealed = Boolean(snap.handSummary?.revealedCards?.[p.id]);
      const showFace = p.isHuman || isRevealed;

      const cardsHTML = p.holeCards
        .map((c) =>
          renderCardHTML(c, {
            size: p.isHuman ? 'lg' : 'sm',
            faceDown: !showFace,
            winning: isShowdown && showFace && winSet.has(c),
            dimmed: isShowdown && showFace && winSet.size > 0 && !winSet.has(c),
          })
        )
        .join('');

      const roles = [];
      if (snap.dealerSeat === i) roles.push('<span class="seat-role-chip role-btn">BTN</span>');
      if (snap.sbSeat === i && snap.dealerSeat !== i) roles.push('<span class="seat-role-chip role-sb">SB</span>');
      if (snap.bbSeat === i) roles.push('<span class="seat-role-chip role-bb">BB</span>');

      // Compact HUD tag
      let hudTagHTML = '';
      if (p.isHuman) {
        hudTagHTML = `<span class="seat-hud-pill text-gold">Hero</span>`;
      } else {
        const read = this.hud.getPlayerRead(p.id);
        const arch = ARCHETYPES[p.archetypeId];
        if (state.settings.showArchetypeHints && arch) {
          hudTagHTML = `<span class="seat-hud-pill" style="color:${arch.color};">${escapeHTML(arch.shortTag)} • ${read.hands ? `${read.vpip}/${read.pfr}` : 'new'}</span>`;
        } else {
          hudTagHTML = `<span class="seat-hud-pill">${read.hands ? `${read.vpip}/${read.pfr} (${read.hands}h)` : 'Click to scout'}</span>`;
        }
      }

      // Action pill badge
      let actionBadgeHTML = '';
      if (p.lastAction) {
        const la = p.lastAction;
        const label =
          la.type === 'fold'
            ? 'Fold'
            : la.type === 'check'
              ? 'Check'
              : la.type === 'allin'
                ? 'ALL-IN'
                : la.type === 'sb'
                  ? 'SB'
                  : la.type === 'bb'
                    ? 'BB'
                    : `${la.type === 'bet' ? 'Bet' : la.type === 'raise' ? 'Raise' : 'Call'} ${this.fmt(la.totalBet || la.amount)}`;
        actionBadgeHTML = `<span class="seat-action-badge act-${la.type}">${escapeHTML(label)}</span>`;
      }

      // Floating speech quip
      const quipObj = this.activeQuips.get(p.id);
      const quipHTML =
        quipObj && quipObj.expiresAt > now
          ? `<div class="seat-quip">“${escapeHTML(quipObj.text)}”</div>`
          : '';

      const showdownEval = snap.handSummary?.revealedCards?.[p.id]?.evaluation;
      const showdownLabelHTML = showdownEval
        ? `<div class="seat-showdown-label">${escapeHTML(showdownEval.shortLabel)}</div>`
        : '';

      const podClasses = [
        'seat-pod',
        p.isHuman ? 'seat-hero' : '',
        p.folded ? 'seat-folded' : '',
        isActive ? 'seat-active' : '',
        isWinner ? 'seat-winner' : '',
      ]
        .filter(Boolean)
        .join(' ');

      seatsHTML.push(`
        <div class="${podClasses}" style="left:${geo.x.toFixed(1)}%;top:${geo.y.toFixed(1)}%;">
          ${quipHTML}
          <div class="seat-cards-row">${cardsHTML}</div>
          <div class="seat-plate" data-scout-id="${p.isHuman ? '' : p.id}">
            ${actionBadgeHTML}
            <div class="seat-head-row">
              <span class="seat-name">${escapeHTML(p.name)}</span>
              <span class="seat-stack mono">${this.fmt(p.stack)}</span>
            </div>
            <div class="seat-sub-row">
              ${hudTagHTML}
              <div style="display:flex;gap:3px;">${roles.join('')}</div>
            </div>
            ${showdownLabelHTML}
          </div>
        </div>
      `);

      if (p.streetBet > 0 && snap.inHand) {
        betChipsHTML.push(`
          <div class="seat-bet-chip mono" style="left:${geo.betX.toFixed(1)}%;top:${geo.betY.toFixed(1)}%;">
            <span class="pot-chip-icon" style="width:10px;height:10px;"></span>
            ${this.fmt(p.streetBet)}
          </div>
        `);
      }
    }

    this.rootEl.innerHTML = `
      <div class="table-shell felt-${this.event.feltTheme || 'emerald'}">
        <header class="table-topbar">
          <div class="table-event-info">
            <span class="badge badge-${this.event.format}">${FORMAT_META[this.event.format].shortLabel}</span>
            <span class="table-event-name">${escapeHTML(this.event.name)}</span>
            <div class="table-telemetry-pills">${telemetryHTML}</div>
          </div>

          <div class="table-controls-right">
            <button class="btn btn-sm btn-toggle ${state.settings.showBB ? 'active' : ''}" id="tog-bb" title="Display stacks in Big Blinds">BB</button>
            <button class="btn btn-sm btn-toggle ${state.settings.fourColorDeck ? 'active' : ''}" id="tog-4color" title="4-Color Pro Deck">4-Clr</button>
            <button class="btn btn-sm btn-toggle ${state.settings.showArchetypeHints ? 'active' : ''}" id="tog-hints" title="Reveal opponent style archetypes">Hints</button>
            <button class="btn btn-sm" id="tog-speed" title="Cycle AI speed">Speed: ${state.settings.speed.toUpperCase()}</button>
            <button class="btn btn-sm btn-toggle ${state.settings.soundEnabled ? 'active' : ''}" id="tog-sfx" title="Toggle table audio">${state.settings.soundEnabled ? 'SFX On' : 'SFX Off'}</button>
            <button class="btn btn-sm btn-toggle ${!this.drawerCollapsed ? 'active' : ''}" id="tog-drawer">Info</button>
            <button class="btn btn-sm" id="btn-table-export" title="Export career & live table save as JSON">Export</button>
            ${
              this.isCash
                ? `
                  <button class="btn btn-sm" id="btn-cash-topup" ${snap.inHand ? 'disabled title="Wait until hand finishes to top up"' : ''}>Top Up</button>
                  <button class="btn btn-sm ${this.leaveAfterHand ? 'btn-gold' : 'btn-danger'}" id="btn-cash-leave">
                    ${snap.inHand ? (this.leaveAfterHand ? 'Leaving After Hand' : 'Leave After Hand') : 'Cash Out & Leave'}
                  </button>`
                : `<button class="btn btn-sm btn-ghost" id="btn-tourney-forfeit">Forfeit</button>`
            }
          </div>
        </header>

        <div class="table-body">
          <div class="table-arena-col">
            <div class="table-stage">
              <div class="poker-felt-wrapper">
                <div class="poker-table-oval">
                  <div class="poker-table-felt">
                    <div class="felt-watermark">${escapeHTML(this.event.venue)} • No-Limit Hold'em</div>
                    <div class="pot-cluster">${potsHTML}</div>
                    <div class="board-row">${boardSlots.join('')}</div>
                    ${bannerHTML}
                  </div>
                </div>
                ${betChipsHTML.join('')}
                ${seatsHTML.join('')}
              </div>
            </div>

            ${this.renderActionConsole(snap, heroLegal, heroHandDesc)}
          </div>

          <aside class="table-drawer ${this.drawerCollapsed ? 'collapsed' : ''} ${this.drawerTab === 'coach' ? 'drawer-coach' : ''}">
            <div class="drawer-tabs">
              <button class="drawer-tab ${this.drawerTab === 'log' ? 'active' : ''}" data-dtab="log">Log</button>
              <button class="drawer-tab ${this.drawerTab === 'info' ? 'active' : ''}" data-dtab="info">${this.isTournament ? 'Payouts' : 'Table'}</button>
              <button class="drawer-tab ${this.drawerTab === 'reads' ? 'active' : ''}" data-dtab="reads">Reads</button>
              <button class="drawer-tab ${this.drawerTab === 'coach' ? 'active' : ''}" data-dtab="coach">Coach</button>
            </div>
            <div class="drawer-content ${this.drawerTab === 'coach' ? 'drawer-content-coach' : ''}" id="drawer-scroll-body">
              ${this.renderDrawerContent(snap, tInfo)}
            </div>
          </aside>
        </div>
      </div>
    `;

    this.bindTableEvents(heroLegal);
    const scrollEl = document.getElementById('drawer-scroll-body');
    if (scrollEl && this.drawerTab === 'log') {
      scrollEl.scrollTop = scrollEl.scrollHeight;
    }
    const coachScroll = document.getElementById('coach-messages');
    if (coachScroll && this.drawerTab === 'coach') {
      coachScroll.scrollTop = coachScroll.scrollHeight;
    }
    if (restoreCoachFocus) {
      const inputEl = document.getElementById('coach-input');
      if (inputEl) {
        inputEl.focus();
        inputEl.setSelectionRange(restoreCoachFocus.start, restoreCoachFocus.end);
      }
    }
  }

  renderActionConsole(snap, legal, heroHandDesc) {
    // Between hands -> Next Hand CTA
    if (!snap.inHand) {
      return `
        <div class="action-console">
          <div class="console-status-row">
            <div>
              ${heroHandDesc ? `<span class="hero-hand-pill">${escapeHTML(heroHandDesc)}</span>` : '<span class="text-muted">Hand Complete</span>'}
            </div>
            <div class="text-muted">Hand #${snap.handNumber} complete • Press <kbd>Space</kbd> for next hand</div>
          </div>
          <div class="console-controls" style="justify-content:center;">
            <button class="btn btn-gold btn-lg" id="btn-next-hand" ${this.sessionEnded ? 'disabled' : ''}>
              Deal Next Hand <span class="kbd-hint">Space</span>
            </button>
          </div>
        </div>
      `;
    }

    // Waiting on an AI opponent
    if (!legal) {
      const actingPlayer = snap.seats[snap.actionSeat];
      return `
        <div class="action-console">
          <div class="console-status-row">
            <div>${heroHandDesc ? `<span class="hero-hand-pill">${escapeHTML(heroHandDesc)}</span>` : ''}</div>
            <div class="text-gold">
              ${actingPlayer ? `${escapeHTML(actingPlayer.name)} is thinking…` : 'Dealing…'}
            </div>
          </div>
          <div class="console-controls" style="opacity:0.45;pointer-events:none;">
            <div class="action-btn-group">
              <button class="btn btn-act btn-fold" disabled>Fold</button>
              <button class="btn btn-act btn-call" disabled>Check / Call</button>
              <button class="btn btn-act btn-raise" disabled>Bet / Raise</button>
            </div>
          </div>
        </div>
      `;
    }

    // Hero's turn!
    const potOddsPct =
      legal.callAmount > 0
        ? ((legal.callAmount / (legal.pot + legal.callAmount)) * 100).toFixed(1)
        : null;

    const canRaiseOrBet = legal.canBet || legal.canRaise;
    const raiseVal =
      this.pendingRaiseValue !== null
        ? Math.max(legal.minRaiseTo, Math.min(legal.maxRaiseTo, this.pendingRaiseValue))
        : legal.minRaiseTo;

    const presets = [];
    if (canRaiseOrBet) {
      if (legal.street === 'preflop' && legal.currentBet <= this.table.bigBlind) {
        presets.push(
          { label: 'Min', val: legal.minRaiseTo },
          { label: '2.5x', val: Math.round((this.table.bigBlind * 2.5) / this.chipUnit) * this.chipUnit },
          { label: '3x', val: Math.round((this.table.bigBlind * 3) / this.chipUnit) * this.chipUnit },
          { label: '4x', val: Math.round((this.table.bigBlind * 4) / this.chipUnit) * this.chipUnit },
          { label: 'Pot', val: legal.pot + legal.toCall + legal.playerStreetBet }
        );
      } else {
        const potRaiseBase = legal.pot + legal.toCall;
        presets.push(
          { label: 'Min', val: legal.minRaiseTo },
          { label: '33%', val: legal.currentBet + Math.round((potRaiseBase * 0.33) / this.chipUnit) * this.chipUnit },
          { label: '50%', val: legal.currentBet + Math.round((potRaiseBase * 0.5) / this.chipUnit) * this.chipUnit },
          { label: '75%', val: legal.currentBet + Math.round((potRaiseBase * 0.75) / this.chipUnit) * this.chipUnit },
          { label: 'Pot', val: legal.currentBet + Math.round(potRaiseBase / this.chipUnit) * this.chipUnit }
        );
      }
    }

    const inputDisplayVal = this.isCash ? (raiseVal / 100).toFixed(2).replace(/\.00$/, '') : raiseVal;

    return `
      <div class="action-console">
        <div class="console-status-row">
          <div>
            ${heroHandDesc ? `<span class="hero-hand-pill">${escapeHTML(heroHandDesc)}</span>` : ''}
          </div>
          <div class="pot-odds-pill mono">
            ${
              potOddsPct
                ? `To Call ${this.fmtRaw(legal.callAmount)} to win ${this.fmtRaw(legal.pot + legal.callAmount)} • Pot Odds <strong>${potOddsPct}%</strong>`
                : `Your turn — Check or Bet (No-Limit up to ${this.fmtRaw(legal.maxRaiseTo)})`
            }
          </div>
        </div>

        <div class="console-controls">
          <div class="action-btn-group">
            ${
              legal.canFold
                ? `<button class="btn btn-act btn-fold" id="act-fold">Fold <span class="kbd-hint">F</span></button>`
                : ''
            }
            ${
              legal.canCheck
                ? `<button class="btn btn-act btn-call" id="act-check">Check <span class="kbd-hint">C</span></button>`
                : `<button class="btn btn-act btn-call" id="act-call">Call ${this.fmt(legal.callAmount)} <span class="kbd-hint">C</span></button>`
            }
            ${
              canRaiseOrBet
                ? `
                  <button class="btn btn-act btn-raise" id="act-raise">
                    ${legal.canBet ? 'Bet' : 'Raise'} <span id="raise-btn-amt" class="mono">${this.fmt(raiseVal)}</span> <span class="kbd-hint">R</span>
                  </button>
                  <button class="btn btn-act btn-danger" id="act-allin">
                    All-In <span class="mono">${this.fmt(legal.maxRaiseTo)}</span> <span class="kbd-hint">A</span>
                  </button>`
                : ''
            }
          </div>

          ${
            canRaiseOrBet
              ? `
            <div class="sizing-dock">
              <div class="preset-row">
                ${presets
                  .map((pr) => {
                    const clamped = Math.max(legal.minRaiseTo, Math.min(legal.maxRaiseTo, pr.val));
                    return `<button class="btn-preset" data-preset="${clamped}">${pr.label}</button>`;
                  })
                  .join('')}
              </div>
              <input
                type="range"
                class="bet-slider"
                id="bet-slider"
                min="${legal.minRaiseTo}"
                max="${legal.maxRaiseTo}"
                step="${this.chipUnit}"
                value="${raiseVal}"
              />
              <input
                type="number"
                class="bet-number-input"
                id="bet-input"
                step="${this.isCash ? (this.chipUnit / 100) : 1}"
                value="${inputDisplayVal}"
                aria-label="Exact No-Limit bet amount"
              />
            </div>`
              : ''
          }
        </div>
      </div>
    `;
  }

  renderDrawerContent(snap, tInfo) {
    if (this.drawerTab === 'coach') {
      return this.renderCoachTab(snap, tInfo);
    }

    if (this.drawerTab === 'log') {
      const items = (snap.actionLog || []).map((ev) => {
        const cls =
          ev.kind === 'street' ? 'log-street' : ev.kind === 'win' ? 'log-win' : '';
        return `<div class="log-entry ${cls}">${escapeHTML(ev.text)}</div>`;
      });
      const noticeItems = this.handNotices.map(
        (n) => `<div class="log-entry log-notice">★ ${escapeHTML(n)}</div>`
      );
      return [...items, ...noticeItems].join('') || '<div class="text-muted">Hand starting…</div>';
    }

    if (this.drawerTab === 'info') {
      if (tInfo) {
        const payoutsHTML = tInfo.payouts
          .map(
            (amt, idx) => `
            <div class="payout-row ${idx + 1 === tInfo.heroRank ? 'is-highlight' : ''}">
              <span>#${idx + 1} Place</span>
              <strong class="mono ${idx === 0 ? 'text-gold' : ''}">${formatMoney(amt)}</strong>
            </div>`
          )
          .join('');

        const leadersHTML = tInfo.topStacks
          .map(
            (s, i) => `
            <div class="payout-row ${s.id === 'hero' ? 'is-highlight' : ''}">
              <span>${i + 1}. ${escapeHTML(s.name)}</span>
              <strong class="mono">${this.fmt(s.stack)}</strong>
            </div>`
          )
          .join('');

        return `
          <div class="text-muted" style="font-size:11px;text-transform:uppercase;">Chip Leaders</div>
          ${leadersHTML}
          <div class="text-muted" style="font-size:11px;text-transform:uppercase;margin-top:8px;">
            Payout Ladder (${formatMoney(tInfo.totalPrizePool)} Pool)
          </div>
          ${payoutsHTML}
        `;
      }

      // Cash game table info
      return `
        <div class="read-card">
          <strong>${escapeHTML(this.event.name)}</strong>
          <div class="text-muted" style="font-size:12px;">${escapeHTML(this.event.venue)}</div>
          <div style="font-size:12px;">Blinds: <strong class="mono">${formatMoney(this.event.smallBlind)} / ${formatMoney(this.event.bigBlind)}</strong></div>
          <div style="font-size:12px;">Buy-In Range: <strong class="mono">${formatMoney(this.event.minBuyIn)} – ${formatMoney(this.event.maxBuyIn)}</strong></div>
          <div style="font-size:12px;">Rake: <strong>${this.event.rakePercent > 0 ? `${Math.round(this.event.rakePercent * 100)}% (cap ${formatMoney(this.event.rakeCap)})` : '0% (Friendly)'}</strong></div>
        </div>
        <div class="read-card">
          <div class="text-muted" style="font-size:11px;text-transform:uppercase;">Your Session</div>
          <div style="font-size:12px;">Hands Played: <strong class="mono">${this.sessionHands}</strong></div>
          <div style="font-size:12px;">Total Buy-In: <strong class="mono">${formatMoney(this.totalBuyInCents)}</strong></div>
          <div style="font-size:12px;">Winrate: <strong class="mono">${this.sessionNetBB >= 0 ? '+' : ''}${this.sessionNetBB.toFixed(1)} BB</strong></div>
        </div>
      `;
    }

    // Reads tab: live observed HUD for all seated opponents
    const opponents = snap.seats.filter((s) => s && !s.isHuman);
    const showHints = this.getState().settings.showArchetypeHints;
    return opponents
      .map((p) => {
        const r = this.hud.getPlayerRead(p.id);
        const arch = ARCHETYPES[p.archetypeId];
        return `
          <div class="read-card">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <strong>${escapeHTML(p.name)}</strong>
              <span class="mono text-gold" style="font-size:12px;">${this.fmt(p.stack)}</span>
            </div>
            <div style="display:flex;justify-content:space-between;font-size:11px;" class="mono text-muted">
              <span>${r.hands}h</span>
              <span>VPIP ${r.hands ? r.vpip : '—'}%</span>
              <span>PFR ${r.hands ? r.pfr : '—'}%</span>
              <span>AF ${r.hands ? r.af : '—'}</span>
            </div>
            <div style="font-size:11px;color:${r.readColor};font-weight:700;">
              ${escapeHTML(r.readLabel)}
              ${showHints && arch ? `<span style="color:${arch.color};"> • [${escapeHTML(arch.name)}]</span>` : ''}
            </div>
          </div>
        `;
      })
      .join('');
  }

  normalizeDirectBaseUrl(rawUrl) {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed) return null;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
      return trimmed
        .replace(/\/+$/, '')
        .replace(/\/chat\/completions$/i, '')
        .replace(/\/models$/i, '');
    } catch {
      return null;
    }
  }

  async loadServerAnalystConfig() {
    const hasSaved = typeof localStorage !== 'undefined' && localStorage.getItem('after_hours_holdem_analyst_v1');
    const isStaticHost =
      typeof window !== 'undefined' &&
      (window.location.protocol === 'file:' || window.location.hostname.endsWith('.github.io'));

    if (isStaticHost) {
      this.hasServerProxy = false;
      if (!hasSaved) {
        this.analystSettings.mode = 'offline';
        if (this.drawerTab === 'coach' && !this.destroyed) {
          this.render();
        }
      }
      return;
    }

    try {
      const res = await fetch('/api/analyst/config');
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (!res.ok || !contentType.includes('application/json')) {
        throw new Error('No local analyst proxy');
      }
      const cfg = await res.json();
      this.hasServerProxy = true;
      this.serverAnalystConfig = cfg;
      // If user has no saved settings and server env vars are configured, adopt them
      if (!hasSaved && cfg.defaultBaseUrl) {
        this.analystSettings.baseUrl = cfg.defaultBaseUrl;
        if (cfg.defaultModel) this.analystSettings.model = cfg.defaultModel;
      }
      if (this.drawerTab === 'coach' && !this.destroyed) {
        this.render();
      }
    } catch {
      // Running without API server (e.g. static file host): default unsaved users to Offline Coach
      this.hasServerProxy = false;
      if (!hasSaved) {
        this.analystSettings.mode = 'offline';
        if (this.drawerTab === 'coach' && !this.destroyed) {
          this.render();
        }
      }
    }
  }

  getCoachConnectionBadge() {
    const s = this.analystSettings;
    if (s.mode === 'offline' || !String(s.baseUrl || '').trim()) {
      return { label: 'Offline Coach', tone: 'offline' };
    }
    let host = s.baseUrl;
    try {
      const u = new URL(s.baseUrl);
      host = u.host;
    } catch {
      // Keep raw string
    }
    const modelShort = (s.model || 'no model').split('/').pop();
    return { label: `${host} · ${modelShort}`, tone: 'online' };
  }

  renderCoachMarkdown(text) {
    const escaped = escapeHTML(text || '');
    const lines = escaped.split('\n');
    const htmlParts = [];
    let inList = false;

    const formatInline = (str) =>
      str
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/\*([^*]+)\*/g, '<em>$1</em>');

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) {
        if (inList) {
          htmlParts.push('</ul>');
          inList = false;
        }
        continue;
      }
      if (/^#{1,3}\s+/.test(line)) {
        if (inList) {
          htmlParts.push('</ul>');
          inList = false;
        }
        htmlParts.push(`<div class="coach-md-heading">${formatInline(line.replace(/^#{1,3}\s+/, ''))}</div>`);
      } else if (/^[-*•]\s+/.test(line)) {
        if (!inList) {
          htmlParts.push('<ul class="coach-md-list">');
          inList = true;
        }
        htmlParts.push(`<li>${formatInline(line.replace(/^[-*•]\s+/, ''))}</li>`);
      } else {
        if (inList) {
          htmlParts.push('</ul>');
          inList = false;
        }
        htmlParts.push(`<p class="coach-md-p">${formatInline(line)}</p>`);
      }
    }
    if (inList) htmlParts.push('</ul>');
    return htmlParts.join('');
  }

  buildCurrentAnalystContext(snap = null, tInfo = null) {
    const currentSnap = snap || this.table.getSnapshot();
    const currentTInfo = tInfo !== null ? tInfo : this.tm ? this.tm.getTelemetry(this.table) : null;
    const heroLegal = currentSnap.inHand ? this.table.getLegalActions('hero') : null;
    return buildAnalystContext({
      snapshot: currentSnap,
      hud: this.hud,
      event: this.event,
      tournamentInfo: currentTInfo,
      legalActions: heroLegal,
      isCash: this.isCash,
      showArchetypeHints: Boolean(this.getState().settings.showArchetypeHints),
      formatAmount: (amt) => this.fmt(amt),
    });
  }

  renderCoachTab(snap, tInfo) {
    const ctx = this.buildCurrentAnalystContext(snap, tInfo);
    const badge = this.getCoachConnectionBadge();

    const heroCardsStr = ctx.hero?.cards?.length ? ctx.hero.cards.join(' ') : 'No cards';
    const posTag = ctx.hero?.postflopPosition?.status || '';
    const ctxSummary = ctx.inHand
      ? `Hand #${ctx.handNumber} · ${ctx.street.toUpperCase()} · ${heroCardsStr}${posTag && posTag !== 'unknown' ? ` · ${posTag}` : ''}`
      : `Hand #${ctx.handNumber} Complete · ${heroCardsStr}`;

    const quickPrompts = ctx.inHand
      ? [
          { label: 'Analyze spot', prompt: 'Analyze this spot and recommend the best play.' },
          { label: 'My position', prompt: 'Explain my position (IP vs OOP) in this hand.' },
          { label: 'Pot odds', prompt: 'Break down the pot odds and implied odds here.' },
        ]
      : [
          { label: 'Review hand', prompt: 'Review how this hand played out and what I could improve.' },
          { label: 'My position', prompt: 'Explain how position affected this hand.' },
        ];

    const messagesHTML =
      this.coachMessages.length === 0
        ? `
          <div class="coach-empty">
            <div class="coach-empty-title">AI Poker Coach</div>
            <p class="text-muted">Ask about this spot, pot odds, position, or villain reads — or tap a quick prompt above.</p>
            <p class="text-muted" style="font-size:11px;">Works with localhost (Ollama / LM Studio), a LAN server, OpenRouter, OpenAI, or Offline mode via <strong>⚙ Setup</strong>.</p>
          </div>`
        : this.coachMessages
            .map((m) => {
              if (m.role === 'user') {
                return `<div class="coach-msg coach-msg-user">${escapeHTML(m.text)}</div>`;
              }
              if (m.role === 'error') {
                return `<div class="coach-msg coach-msg-error">${escapeHTML(m.text)}</div>`;
              }
              if (m.streaming) {
                const bodyHTML = m.text
                  ? this.renderCoachMarkdown(m.text)
                  : `<span class="coach-msg-loading">${m.isThinking ? 'Thinking…' : 'Coach is analyzing…'}</span>`;
                return `
                  <div class="coach-msg coach-msg-assistant coach-msg-streaming">
                    ${m.meta ? `<div class="coach-msg-meta" id="coach-streaming-meta">${escapeHTML(m.meta)}</div>` : ''}
                    <div id="coach-streaming-body">${bodyHTML}</div>
                  </div>`;
              }
              return `
                <div class="coach-msg coach-msg-assistant">
                  ${m.meta ? `<div class="coach-msg-meta">${escapeHTML(m.meta)}</div>` : ''}
                  ${this.renderCoachMarkdown(m.text)}
                </div>`;
            })
            .join('');

    return `
      <div class="coach-shell">
        <div class="coach-header">
          <span class="coach-status-pill coach-status-${badge.tone}" title="${escapeHTML(badge.label)}">
            <span class="coach-status-dot"></span>
            <span class="coach-status-text">${escapeHTML(badge.label)}</span>
          </span>
          <div class="coach-header-actions">
            <button class="btn btn-sm coach-icon-btn" id="btn-coach-settings" title="Configure OpenAI / Localhost / OpenRouter endpoint">⚙ Setup</button>
            <button class="btn btn-sm coach-icon-btn" id="btn-coach-clear" title="Clear chat history" ${this.coachMessages.length === 0 || this.coachLoading ? 'disabled' : ''}>Clear</button>
          </div>
        </div>

        <div class="coach-context-strip mono">${escapeHTML(ctxSummary)}</div>

        <div class="coach-quick-row">
          ${quickPrompts
            .map(
              (qp) =>
                `<button class="coach-chip" data-coach-prompt="${escapeHTML(qp.prompt)}" ${this.coachLoading ? 'disabled' : ''}>${escapeHTML(qp.label)}</button>`
            )
            .join('')}
        </div>

        <div class="coach-messages" id="coach-messages">
          ${messagesHTML}
        </div>

        <div class="coach-composer">
          <textarea
            id="coach-input"
            class="coach-textarea"
            rows="2"
            placeholder="Ask about this hand… (Enter to send)"
            ${this.coachLoading ? 'disabled' : ''}
          >${escapeHTML(this.coachDraft)}</textarea>
          ${
            this.coachLoading
              ? `<button class="btn btn-danger btn-sm coach-send-btn" id="btn-coach-stop">Stop</button>`
              : `<button class="btn btn-gold btn-sm coach-send-btn" id="btn-coach-send">Send</button>`
          }
        </div>
      </div>
    `;
  }

  async sendCoachPrompt(rawText) {
    const text = String(rawText || '').trim();
    if (!text || this.coachLoading) return;

    const ctx = this.buildCurrentAnalystContext();
    this.coachDraft = '';
    this.coachMessages.push({
      role: 'user',
      text,
      handNumber: ctx.handNumber,
      street: ctx.street,
    });
    this.coachLoading = true;
    this.render();

    const s = this.analystSettings;
    const useOffline = s.mode === 'offline' || !String(s.baseUrl || '').trim();

    if (useOffline) {
      const reply = generateOfflineAnalysis(ctx, text);
      this.coachMessages.push({
        role: 'assistant',
        text: reply,
        handNumber: ctx.handNumber,
        street: ctx.street,
        meta: `Offline Coach · Hand #${ctx.handNumber}`,
      });
      this.coachLoading = false;
      this.render();
      return;
    }

    const streamingMsg = {
      role: 'assistant',
      text: '',
      rawText: '',
      isThinking: false,
      streaming: true,
      handNumber: ctx.handNumber,
      street: ctx.street,
      meta: `${(s.model || 'AI').split('/').pop()} · Hand #${ctx.handNumber}`,
    };
    this.coachMessages.push(streamingMsg);
    this.coachAbortController = new AbortController();
    this.render();

    const updateStreamingDOM = () => {
      const bodyEl = document.getElementById('coach-streaming-body');
      const metaEl = document.getElementById('coach-streaming-meta');
      if (metaEl && streamingMsg.meta) {
        metaEl.textContent = streamingMsg.meta;
      }
      if (bodyEl) {
        bodyEl.innerHTML = streamingMsg.text
          ? this.renderCoachMarkdown(streamingMsg.text)
          : `<span class="coach-msg-loading">${streamingMsg.isThinking ? 'Thinking…' : 'Coach is analyzing…'}</span>`;
      }
      const scrollEl = document.getElementById('coach-messages');
      if (scrollEl) {
        scrollEl.scrollTop = scrollEl.scrollHeight;
      }
    };

    try {
      const briefing = formatContextBriefing(ctx);
      // Include recent completed turns from the current hand so follow-up Q&A stays coherent
      const recentHistory = this.coachMessages
        .filter((m) => !m.streaming && (m.role === 'user' || m.role === 'assistant') && m.handNumber === ctx.handNumber)
        .slice(-10)
        .map((m) => ({ role: m.role, content: m.text }));

      const apiMessages = [
        { role: 'system', content: `${ANALYST_SYSTEM_PROMPT}\n\n---\nCURRENT TABLE STATE:\n${briefing}` },
        ...recentHistory,
      ];

      const maxTokens = resolveMaxTokens(s.maxTokens);
      let finishReason = null;
      let res;
      if (this.hasServerProxy) {
        res = await fetch('/api/analyst/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: this.coachAbortController.signal,
          body: JSON.stringify({
            baseUrl: s.baseUrl,
            model: s.model,
            apiKey: s.apiKey,
            messages: apiMessages,
            temperature: 0.35,
            maxTokens,
            stream: true,
          }),
        });
      } else {
        const cleanBase = this.normalizeDirectBaseUrl(s.baseUrl);
        if (!cleanBase) {
          throw new Error('Invalid Base URL. Configure an OpenAI-compatible URL in ⚙ Setup or use Offline Coach.');
        }
        const headers = { 'Content-Type': 'application/json' };
        if (String(s.apiKey || '').trim()) {
          headers.Authorization = `Bearer ${String(s.apiKey).trim()}`;
        }
        res = await fetch(`${cleanBase}/chat/completions`, {
          method: 'POST',
          headers,
          signal: this.coachAbortController.signal,
          body: JSON.stringify(
            buildChatRequestPayload({
              model: s.model,
              messages: apiMessages,
              temperature: 0.35,
              maxTokens,
              stream: true,
            })
          ),
        });
      }

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error?.message || data.error || `HTTP ${res.status}`);
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/event-stream') && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line.startsWith('data:')) continue;
            const payloadStr = line.slice(5).trim();
            if (!payloadStr || payloadStr === '[DONE]') continue;

            let chunk;
            try {
              chunk = JSON.parse(payloadStr);
            } catch {
              continue;
            }
            if (chunk.model) {
              streamingMsg.meta = `${chunk.model.split('/').pop()} · Hand #${ctx.handNumber}`;
            }
            const choice = chunk.choices?.[0];
            if (choice?.finish_reason) {
              finishReason = choice.finish_reason;
            }
            const delta = choice?.delta;
            if (!delta) continue;

            if (delta.reasoning_content || delta.reasoning) {
              if (!streamingMsg.isThinking) {
                streamingMsg.isThinking = true;
                updateStreamingDOM();
              }
            }
            if (typeof delta.content === 'string' && delta.content.length > 0) {
              streamingMsg.rawText += delta.content;
              const parsed = parseStreamingContent(streamingMsg.rawText);
              streamingMsg.text = parsed.visible;
              streamingMsg.isThinking = parsed.isThinking;
              updateStreamingDOM();
            }
          }
        }
      } else {
        const data = await res.json().catch(() => ({}));
        finishReason = data.choices?.[0]?.finish_reason || null;
        streamingMsg.rawText = data.reply || data.choices?.[0]?.message?.content || '';
        streamingMsg.text = parseStreamingContent(streamingMsg.rawText).visible;
        if (data.model) {
          streamingMsg.meta = `${data.model.split('/').pop()} · Hand #${ctx.handNumber}`;
        }
      }

      streamingMsg.streaming = false;
      streamingMsg.isThinking = false;
      if (!streamingMsg.text.trim()) {
        // Remove empty placeholder and show clear message
        this.coachMessages = this.coachMessages.filter((m) => m !== streamingMsg);
        const emptyMsg =
          maxTokens === 0 && finishReason === 'length'
            ? 'Model hit your local server’s max token limit during thinking (even with Response Length set to Unlimited). Increase the server’s max output tokens or disable thinking mode on your local server.'
            : maxTokens > 0 && finishReason === 'length'
              ? `Model hit the ${maxTokens}-token Response Length limit during thinking. Set Response Length to Unlimited in ⚙ Setup or disable thinking mode on your local server.`
              : 'Model finished without emitting visible text (it may have hit max tokens during thinking). Try setting Response Length to Unlimited in ⚙ Setup or disabling thinking mode on your local server.';
        this.coachMessages.push({
          role: 'error',
          text: emptyMsg,
          handNumber: ctx.handNumber,
          street: ctx.street,
        });
      }
    } catch (err) {
      streamingMsg.streaming = false;
      streamingMsg.isThinking = false;
      if (err?.name === 'AbortError') {
        if (!streamingMsg.text.trim()) {
          this.coachMessages = this.coachMessages.filter((m) => m !== streamingMsg);
        } else {
          streamingMsg.text += '\n\n*(stopped)*';
        }
      } else {
        this.coachMessages = this.coachMessages.filter((m) => m !== streamingMsg);
        this.coachMessages.push({
          role: 'error',
          text: `${err.message || 'Request failed'} — Open ⚙ Setup to check your Base URL / Model / API Key, or switch to Offline Coach.`,
          handNumber: ctx.handNumber,
          street: ctx.street,
        });
      }
    } finally {
      this.coachAbortController = null;
      this.coachLoading = false;
      if (!this.destroyed) this.render();
    }
  }

  openCoachSettingsModal() {
    const s = { ...this.analystSettings };
    const currentMaxTokens = resolveMaxTokens(s.maxTokens);
    const hasServerKey = Boolean(this.serverAnalystConfig?.hasServerApiKey);

    const presetsHTML = ANALYST_PRESETS.map(
      (p) => `<button type="button" class="btn btn-sm coach-preset-btn" data-preset-id="${p.id}">${escapeHTML(p.label)}</button>`
    ).join('');

    showModal({
      title: 'AI Poker Coach Setup',
      subtitle: 'Connect any OpenAI-compatible server (localhost, LAN, OpenRouter, OpenAI) or use Offline mode.',
      bodyHTML: `
        <div class="coach-settings-form">
          <div class="coach-field">
            <label class="coach-label">Quick Presets</label>
            <div class="coach-preset-grid">${presetsHTML}</div>
          </div>

          <div class="coach-field">
            <label class="coach-label" for="cs-mode">Mode</label>
            <select id="cs-mode" class="coach-input-field">
              <option value="openai" ${s.mode !== 'offline' ? 'selected' : ''}>OpenAI-Compatible API (Localhost / LAN / Cloud)</option>
              <option value="offline" ${s.mode === 'offline' ? 'selected' : ''}>Offline Rule-Based Coach (No API needed)</option>
            </select>
          </div>

          <div id="cs-api-fields" style="${s.mode === 'offline' ? 'display:none;' : ''}">
            <div class="coach-field">
              <label class="coach-label" for="cs-baseurl">Base URL</label>
              <input id="cs-baseurl" class="coach-input-field mono" type="url" value="${escapeHTML(s.baseUrl)}" placeholder="http://localhost:11434/v1 or https://openrouter.ai/api/v1" />
              <div class="coach-hint">Supports localhost (Ollama/LM Studio), LAN IPs (e.g. <code>http://192.168.1.50:11434/v1</code>), or cloud providers.</div>
            </div>

            <div class="coach-field">
              <label class="coach-label" for="cs-model">Model</label>
              <div style="display:flex;gap:6px;">
                <input id="cs-model" class="coach-input-field mono" type="text" value="${escapeHTML(s.model)}" placeholder="llama3.1:8b or google/gemini-2.5-flash" style="flex:1;" />
                <button type="button" class="btn btn-sm" id="cs-fetch-models">Fetch Models</button>
              </div>
              <select id="cs-model-select" class="coach-input-field mono" style="display:none;margin-top:6px;"></select>
              <div id="cs-fetch-status" class="coach-hint"></div>
            </div>

            <div class="coach-field">
              <label class="coach-label" for="cs-maxtokens">Response Length</label>
              <select id="cs-maxtokens" class="coach-input-field">
                <option value="320" ${currentMaxTokens === 320 ? 'selected' : ''}>Fast &amp; Concise (320 tokens — best for non-reasoning local models)</option>
                <option value="450" ${currentMaxTokens === 450 ? 'selected' : ''}>Balanced (450 tokens — default)</option>
                <option value="900" ${currentMaxTokens === 900 ? 'selected' : ''}>Detailed (900 tokens — longer replies)</option>
                <option value="0" ${currentMaxTokens === 0 ? 'selected' : ''}>Unlimited (provider default — best for reasoning models)</option>
              </select>
            </div>

            <div class="coach-field">
              <label class="coach-label" for="cs-apikey">API Key <span class="text-muted">(Optional)</span></label>
              <input id="cs-apikey" class="coach-input-field mono" type="password" value="${escapeHTML(s.apiKey)}" placeholder="${hasServerKey ? 'Using server env key (leave blank to keep)' : 'Leave blank for localhost / LAN; required for OpenRouter'}" autocomplete="off" />
              <div class="coach-hint">${hasServerKey ? 'A server environment key is detected; entering one here overrides it.' : 'Not needed for Ollama / LM Studio / local LAN servers. Stored locally in your browser.'}</div>
            </div>
          </div>
        </div>
      `,
      footerHTML: `
        <button class="btn" id="cs-cancel">Cancel</button>
        <button class="btn btn-gold" id="cs-save">Save Settings</button>
      `,
      onMount: () => {
        const modeEl = document.getElementById('cs-mode');
        const apiFieldsEl = document.getElementById('cs-api-fields');
        const baseUrlEl = document.getElementById('cs-baseurl');
        const modelEl = document.getElementById('cs-model');
        const maxTokensEl = document.getElementById('cs-maxtokens');
        const apiKeyEl = document.getElementById('cs-apikey');
        const fetchBtn = document.getElementById('cs-fetch-models');
        const modelSelectEl = document.getElementById('cs-model-select');
        const fetchStatusEl = document.getElementById('cs-fetch-status');

        const syncModeUI = () => {
          apiFieldsEl.style.display = modeEl.value === 'offline' ? 'none' : '';
        };
        modeEl.addEventListener('change', syncModeUI);

        document.querySelectorAll('[data-preset-id]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const preset = ANALYST_PRESETS.find((p) => p.id === btn.dataset.presetId);
            if (!preset) return;
            if (preset.id === 'offline') {
              modeEl.value = 'offline';
            } else {
              modeEl.value = 'openai';
              baseUrlEl.value = preset.baseUrl;
              modelEl.value = preset.model;
            }
            syncModeUI();
            if (fetchStatusEl) fetchStatusEl.textContent = '';
            if (modelSelectEl) modelSelectEl.style.display = 'none';
          });
        });

        fetchBtn?.addEventListener('click', async () => {
          const baseUrl = baseUrlEl.value.trim();
          const apiKey = apiKeyEl.value.trim();
          if (!baseUrl) {
            fetchStatusEl.textContent = 'Enter a Base URL first.';
            return;
          }
          fetchBtn.disabled = true;
          fetchBtn.textContent = 'Fetching…';
          fetchStatusEl.textContent = '';
          try {
            let models = [];
            if (this.hasServerProxy) {
              const res = await fetch('/api/analyst/models', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ baseUrl, apiKey }),
              });
              const data = await res.json().catch(() => ({}));
              if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
              models = data.models || [];
            } else {
              const cleanBase = this.normalizeDirectBaseUrl(baseUrl);
              if (!cleanBase) throw new Error('Invalid Base URL.');
              const headers = {};
              if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
              const res = await fetch(`${cleanBase}/models`, { method: 'GET', headers });
              const data = await res.json().catch(() => ({}));
              if (!res.ok) throw new Error(data.error?.message || data.error || `HTTP ${res.status}`);
              models = Array.isArray(data?.data)
                ? data.data.map((m) => m.id).filter(Boolean).sort((a, b) => a.localeCompare(b))
                : Array.isArray(data?.models)
                  ? data.models.map((m) => (typeof m === 'string' ? m : m.id || m.name)).filter(Boolean).sort((a, b) => a.localeCompare(b))
                  : [];
            }
            if (models.length === 0) {
              fetchStatusEl.textContent = 'Connected, but no models were listed. Type the model name manually.';
              modelSelectEl.style.display = 'none';
            } else {
              fetchStatusEl.textContent = `Found ${models.length} model${models.length === 1 ? '' : 's'}. Pick one below:`;
              modelSelectEl.innerHTML = models
                .map((m) => `<option value="${escapeHTML(m)}" ${m === modelEl.value.trim() ? 'selected' : ''}>${escapeHTML(m)}</option>`)
                .join('');
              modelSelectEl.style.display = '';
              if (!modelEl.value.trim() || !models.includes(modelEl.value.trim())) {
                modelEl.value = models[0];
              }
            }
          } catch (err) {
            fetchStatusEl.textContent = err.message || 'Could not fetch models.';
            modelSelectEl.style.display = 'none';
          } finally {
            fetchBtn.disabled = false;
            fetchBtn.textContent = 'Fetch Models';
          }
        });

        modelSelectEl?.addEventListener('change', () => {
          if (modelSelectEl.value) modelEl.value = modelSelectEl.value;
        });

        document.getElementById('cs-cancel')?.addEventListener('click', closeModal);
        document.getElementById('cs-save')?.addEventListener('click', () => {
          this.analystSettings = {
            mode: modeEl.value === 'offline' ? 'offline' : 'openai',
            baseUrl: baseUrlEl.value.trim(),
            model: modelEl.value.trim(),
            apiKey: apiKeyEl.value.trim(),
            maxTokens: resolveMaxTokens(maxTokensEl?.value),
          };
          saveAnalystSettings(this.analystSettings);
          closeModal();
          showToast('AI Coach settings saved.', 'success');
          this.render();
        });
      },
    });
  }

  bindTableEvents(heroLegal) {
    const state = this.getState();

    // Settings toggles
    document.getElementById('tog-bb')?.addEventListener('click', () => {
      state.settings.showBB = !state.settings.showBB;
      saveCareerState(state);
      this.render();
    });
    document.getElementById('tog-4color')?.addEventListener('click', () => {
      state.settings.fourColorDeck = !state.settings.fourColorDeck;
      saveCareerState(state);
      this.render();
    });
    document.getElementById('tog-hints')?.addEventListener('click', () => {
      state.settings.showArchetypeHints = !state.settings.showArchetypeHints;
      saveCareerState(state);
      this.render();
    });
    document.getElementById('tog-speed')?.addEventListener('click', () => {
      const order = ['normal', 'fast', 'turbo'];
      const next = order[(order.indexOf(state.settings.speed) + 1) % order.length];
      state.settings.speed = next;
      saveCareerState(state);
      this.render();
    });
    document.getElementById('tog-sfx')?.addEventListener('click', () => {
      state.settings.soundEnabled = !state.settings.soundEnabled;
      pokerAudio.setEnabled(state.settings.soundEnabled);
      saveCareerState(state);
      this.render();
    });
    document.getElementById('tog-drawer')?.addEventListener('click', () => {
      this.drawerCollapsed = !this.drawerCollapsed;
      this.render();
    });
    document.getElementById('btn-table-export')?.addEventListener('click', () => {
      this.handleExportSave();
    });

    // Drawer tabs
    this.rootEl.querySelectorAll('[data-dtab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.drawerTab = btn.dataset.dtab;
        this.render();
      });
    });

    // AI Coach tab events
    if (this.drawerTab === 'coach') {
      document.getElementById('btn-coach-settings')?.addEventListener('click', () => {
        this.openCoachSettingsModal();
      });
      document.getElementById('btn-coach-clear')?.addEventListener('click', () => {
        this.coachMessages = [];
        this.render();
      });
      this.rootEl.querySelectorAll('[data-coach-prompt]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.sendCoachPrompt(btn.dataset.coachPrompt);
        });
      });
      const coachInput = document.getElementById('coach-input');
      coachInput?.addEventListener('input', () => {
        this.coachDraft = coachInput.value;
      });
      coachInput?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          this.sendCoachPrompt(coachInput.value);
        }
      });
      document.getElementById('btn-coach-send')?.addEventListener('click', () => {
        this.sendCoachPrompt(coachInput ? coachInput.value : this.coachDraft);
      });
      document.getElementById('btn-coach-stop')?.addEventListener('click', () => {
        this.coachAbortController?.abort();
      });
    }

    // Opponent scout clicks
    this.rootEl.querySelectorAll('[data-scout-id]').forEach((el) => {
      const id = el.dataset.scoutId;
      if (!id) return;
      el.addEventListener('click', () => {
        const p = this.table.getPlayer(id);
        if (p) this.openOpponentScoutModal(p);
      });
    });

    // Cash Top-Up & Leave
    document.getElementById('btn-cash-topup')?.addEventListener('click', () => {
      this.openCashTopUpModal();
    });
    document.getElementById('btn-cash-leave')?.addEventListener('click', () => {
      if (this.table.inHand) {
        this.leaveAfterHand = !this.leaveAfterHand;
        this.persistSession();
        showToast(
          this.leaveAfterHand
            ? 'You will automatically cash out once this hand finishes.'
            : 'Cancelled auto-leave.',
          'info'
        );
        this.render();
      } else {
        this.concludeCashSession();
      }
    });

    // Tournament Forfeit
    document.getElementById('btn-tourney-forfeit')?.addEventListener('click', () => {
      showModal({
        title: 'Forfeit Tournament?',
        subtitle: `You are currently ranked #${this.tm.getTelemetry(this.table).heroRank} of ${this.tm.getRemainingCount(this.table)}.`,
        bodyHTML: `<p class="text-muted">Leaving now forfeits your chip stack and registers an elimination at your current remaining field position (no prize unless already in the money).</p>`,
        footerHTML: `
          <button class="btn" id="cancel-forfeit">Keep Playing</button>
          <button class="btn btn-danger" id="confirm-forfeit">Forfeit & Leave</button>
        `,
        onMount: () => {
          document.getElementById('cancel-forfeit')?.addEventListener('click', closeModal);
          document.getElementById('confirm-forfeit')?.addEventListener('click', () => {
            closeModal();
            const place = this.tm.getRemainingCount(this.table);
            const payout = this.tm.getPayoutForPlace(place);
            this.concludeTournament({
              heroWon: false,
              heroBusted: true,
              place,
              payout,
              finished: true,
            });
          });
        },
      });
    });

    // Next Hand button
    document.getElementById('btn-next-hand')?.addEventListener('click', () => {
      this.startNextHand();
    });

    // Hero Betting Actions
    if (heroLegal) {
      document.getElementById('act-fold')?.addEventListener('click', () => {
        this.performHeroAction({ type: 'fold' });
      });
      document.getElementById('act-check')?.addEventListener('click', () => {
        this.performHeroAction({ type: 'check' });
      });
      document.getElementById('act-call')?.addEventListener('click', () => {
        this.performHeroAction({ type: 'call' });
      });
      document.getElementById('act-allin')?.addEventListener('click', () => {
        this.performHeroAction({ type: 'allin' });
      });

      const slider = document.getElementById('bet-slider');
      const numInput = document.getElementById('bet-input');
      const raiseAmtLabel = document.getElementById('raise-btn-amt');

      const syncAmount = (rawChips) => {
        const clamped = Math.max(
          heroLegal.minRaiseTo,
          Math.min(heroLegal.maxRaiseTo, Math.round(rawChips))
        );
        this.pendingRaiseValue = clamped;
        if (slider) slider.value = String(clamped);
        if (numInput && document.activeElement !== numInput) {
          numInput.value = this.isCash
            ? (clamped / 100).toFixed(2).replace(/\.00$/, '')
            : String(clamped);
        }
        if (raiseAmtLabel) raiseAmtLabel.textContent = this.fmt(clamped);
      };

      slider?.addEventListener('input', () => {
        syncAmount(Number(slider.value));
      });

      numInput?.addEventListener('input', () => {
        const parsed = Number(numInput.value);
        if (Number.isNaN(parsed)) return;
        const asUnits = this.isCash ? Math.round(parsed * 100) : Math.round(parsed);
        const clamped = Math.max(heroLegal.minRaiseTo, Math.min(heroLegal.maxRaiseTo, asUnits));
        this.pendingRaiseValue = clamped;
        if (slider) slider.value = String(clamped);
        if (raiseAmtLabel) raiseAmtLabel.textContent = this.fmt(clamped);
      });

      this.rootEl.querySelectorAll('[data-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          syncAmount(Number(btn.dataset.preset));
        });
      });

      document.getElementById('act-raise')?.addEventListener('click', () => {
        const amt = this.pendingRaiseValue ?? heroLegal.minRaiseTo;
        if (amt >= heroLegal.maxRaiseTo) {
          this.performHeroAction({ type: 'allin' });
        } else {
          this.performHeroAction({
            type: heroLegal.canBet ? 'bet' : 'raise',
            amount: amt,
          });
        }
      });
    }
  }

  handleKeydown(e) {
    if (this.destroyed || this.sessionEnded) return;
    if (document.getElementById('active-modal-backdrop')) return;
    if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;

    const k = e.key.toLowerCase();
    if (!this.table.inHand && (k === ' ' || k === 'enter')) {
      e.preventDefault();
      this.startNextHand();
      return;
    }

    const legal = this.table.getLegalActions('hero');
    if (!legal) return;

    if (k === 'f' && legal.canFold) {
      e.preventDefault();
      this.performHeroAction({ type: 'fold' });
    } else if (k === 'c') {
      e.preventDefault();
      this.performHeroAction({ type: legal.canCheck ? 'check' : 'call' });
    } else if (k === 'r' && (legal.canBet || legal.canRaise)) {
      e.preventDefault();
      const amt = this.pendingRaiseValue ?? legal.minRaiseTo;
      if (amt >= legal.maxRaiseTo) this.performHeroAction({ type: 'allin' });
      else this.performHeroAction({ type: legal.canBet ? 'bet' : 'raise', amount: amt });
    } else if (k === 'a' && (legal.canBet || legal.canRaise)) {
      e.preventDefault();
      this.performHeroAction({ type: 'allin' });
    }
  }

  exitToDashboard() {
    this.destroy();
    this.onExitToDashboard();
  }
}
