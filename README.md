# After-Hours Hold'em

A **No-Limit Texas Hold'em** hobby-to-pro career simulator. Start with a \$500 sideline bankroll and a 9-to-5 day job, choose your spots across a live event calendar, manage your bankroll risk against 10 distinct poker play styles, and build your roll until you can quit your job and turn pro.

**Play Online:** [https://etownson.github.io/after-hours-holdem/](https://etownson.github.io/after-hours-holdem/)

## Features

- **Strictly No-Limit Texas Hold'em Engine**: Full 7-card hand evaluation, exact main & side-pot construction, uncalled bet refunds, clockwise odd-chip split pots, heads-up button/blind rules, short all-in non-reopen betting rule, tournament antes, and optional casino cash-game rake ("no flop, no drop").
- **Three Calendar Event Formats Across Stakes & Difficulties**:
  - **Friendly Single-Seat Casual Games**: Fixed buy-in single-table games (\$20 Kitchen Table up to \$250 Private Lounge Invitational) paying out by finishing position.
  - **Multi-Seat / Multi-Table Tournaments (MTTs)**: 27- to 270-player fields (\$40 Bar League Freezeout up to \$2,500 High Roller Circuit Main Event) with real-time off-table simulation, table balancing, blind/ante escalations, money bubble ICM pressure, and Final Table merges.
  - **Sit-In Cash Games**: Flexible No-Limit ring games (\$0.25/\$0.50 Micro Home Cash up to \$10/\$25 VIP Nosebleed Room) where you pick your starting stack, top up, or cash out whenever you want.
- **10 Event-Appropriate AI Play Styles & Live HUD**: Calling Station, Table Nit, ABC Regular, TAG Grinder, LAG Crusher, Action Maniac, VIP Whale, Short-Stack Ninja, Pro Shark (ICM), and Trappy Slowplayer — plus observed per-opponent `VPIP / PFR / 3-Bet / AF` scouting reads.
- **Sideline Bankroll & Turn Pro Career**: Bi-weekly day-job paydays into personal savings, PTO days for weekday championship starts, bankroll risk indicators (`Safe`, `Shot-Take`, `High Risk`, `Aggressive`), live bankroll vs. poker profit chart, transaction ledger, and the **"Quit Day Job & Turn Pro"** milestone (\$50,000 bankroll, +\$25,000 proven poker profit, 8+ events).

## Quick Start

```bash
npm start
```

Then open [http://127.0.0.1:4173](http://127.0.0.1:4173) in your browser. (You can also run `node server.mjs` directly or serve the directory with `python3 -m http.server 4173`.)

## Running Tests

```bash
npm test
```

## Table Controls

- **`F`**: Fold
- **`C`**: Check / Call
- **`R`**: Bet / Raise (using slider, numeric input, or sizing presets)
- **`A`**: All-In
- **`Space`**: Deal next hand
- Click any opponent's seat to inspect their observed HUD stats and behavioral read.
