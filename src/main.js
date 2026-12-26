import {
  clearActiveSession,
  loadActiveSession,
  loadCareerState,
  resetCareerState,
  saveActiveSession,
  saveCareerState,
} from './career/state.js';
import { DashboardView } from './ui/dashboardView.js';
import { TableView } from './ui/tableView.js';
import { showToast } from './ui/components.js';

/**
 * Application entry point & view router.
 */
class AfterHoursHoldemApp {
  constructor() {
    this.rootEl = document.getElementById('app');
    this.state = loadCareerState();
    this.activeTableView = null;

    document.body.classList.toggle('four-color-deck', Boolean(this.state.settings.fourColorDeck));

    this.dashboardView = new DashboardView(this.rootEl, {
      getState: () => this.state,
      onStartEvent: (event, buyInCents) => this.enterTable(event, buyInCents),
      onImportSave: ({ careerState, activeSession }) => this.applyImportedSave(careerState, activeSession),
      onResetCareer: () => {
        this.state = resetCareerState();
        this.dashboardView.syncToToday();
        this.dashboardView.render();
        showToast('Started a fresh career with $500 bankroll!', 'info');
      },
    });

    const savedSession = loadActiveSession();
    if (savedSession) {
      this.resumeTable(savedSession);
      showToast(`Resumed in-progress session: ${savedSession.event.name}`, 'info', 4000);
    } else {
      this.showDashboard();
    }
  }

  applyImportedSave(careerState, activeSession) {
    this.state = careerState;
    saveCareerState(this.state);
    document.body.classList.toggle('four-color-deck', Boolean(this.state.settings.fourColorDeck));

    if (activeSession) {
      saveActiveSession(activeSession);
      this.resumeTable(activeSession);
      showToast(`Loaded save & resumed ${activeSession.event.name}!`, 'success', 4000);
    } else {
      clearActiveSession();
      this.showDashboard();
      showToast('Career save imported successfully!', 'success');
    }
  }

  showDashboard() {
    if (this.activeTableView) {
      this.activeTableView.destroy();
      this.activeTableView = null;
    }
    this.dashboardView.syncToToday();
    this.dashboardView.render();
  }

  enterTable(event, buyInCents) {
    if (this.activeTableView) {
      this.activeTableView.destroy();
    }
    this.activeTableView = new TableView(this.rootEl, {
      event,
      initialBuyIn: buyInCents,
      getState: () => this.state,
      onExitToDashboard: () => {
        saveCareerState(this.state);
        this.showDashboard();
      },
    });
    this.activeTableView.start();
  }

  resumeTable(restoredSession) {
    if (this.activeTableView) {
      this.activeTableView.destroy();
    }
    this.activeTableView = new TableView(this.rootEl, {
      event: restoredSession.event,
      initialBuyIn: restoredSession.totalBuyInCents,
      restoredSession,
      getState: () => this.state,
      onExitToDashboard: () => {
        saveCareerState(this.state);
        this.showDashboard();
      },
    });
    this.activeTableView.start();
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.__holdemApp = new AfterHoursHoldemApp();
});
