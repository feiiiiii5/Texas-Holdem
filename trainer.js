/* ============================================================
 * trainer.js — Training & analytics module
 *
 * Spec section 9.
 *   9.1 Live HUD with sample gating
 *   9.2 Decision EV-loss grading (2000 sims, bb/100 normalization)
 *   9.3 Preflop range-deviation feedback
 *   9.4 Decision log / hand replayer
 *   9.5 Session dashboard
 *
 * Consumes the shared equity engine from ai.js via
 * `global.TexasHoldemEquity` (spec section 5: one engine, two callers).
 * Pure module — no DOM. UI reads these aggregates and renders.
 * ============================================================ */

(function (global) {
  'use strict';

  const EquityEngine = global.TexasHoldemEquity;
  if (!EquityEngine) throw new Error('ai.js must load before trainer.js (TexasHoldemEquity missing)');

  const AI = global.TexasHoldemAI;
  if (!AI) throw new Error('ai.js must load before trainer.js (TexasHoldemAI missing)');

  const EV_GRADE_SIMS = 2000;

  // Sample-size gates (spec section 9.1)
  const GATE_VPIP_PFR_HANDS = 20;
  const GATE_3BET_OPP = 15;
  const GATE_CBET_OPP = 10;

  // Range-deviation threshold (spec section 9.3)
  const RANGE_DEVIATION_PP = 10;

  // ============================================================
  // 9.1 — Live HUD aggregate
  // ============================================================
  // hudEntry: { hands, vpipCount, pfrCount, threeBet:{opportunities,count},
  //             foldTo3Bet:{opportunities,count}, cbet:{opportunities,count},
  //             foldToCbet:{opportunities,count}, aggressiveActions,
  //             callActions, checkActions }
  function formatPercent(x) {
    if (x === null || x === undefined) return '—';
    return Math.round(x * 100) + '%';
  }

  function computeHudStats(hudEntry) {
    if (!hudEntry) return null;
    const hands = hudEntry.hands || 0;
    const vpip = hands >= GATE_VPIP_PFR_HANDS
      ? hudEntry.vpipCount / Math.max(1, hands) : null;
    const pfr = hands >= GATE_VPIP_PFR_HANDS
      ? hudEntry.pfrCount / Math.max(1, hands) : null;
    const threeBet = hudEntry.threeBet.opportunities >= GATE_3BET_OPP
      ? hudEntry.threeBet.count / Math.max(1, hudEntry.threeBet.opportunities) : null;
    const foldTo3Bet = hudEntry.foldTo3Bet.opportunities >= GATE_3BET_OPP
      ? hudEntry.foldTo3Bet.count / Math.max(1, hudEntry.foldTo3Bet.opportunities) : null;
    const cbet = hudEntry.cbet.opportunities >= GATE_CBET_OPP
      ? hudEntry.cbet.count / Math.max(1, hudEntry.cbet.opportunities) : null;
    const foldToCbet = hudEntry.foldToCbet.opportunities >= GATE_CBET_OPP
      ? hudEntry.foldToCbet.count / Math.max(1, hudEntry.foldToCbet.opportunities) : null;
    const afqDenom = hudEntry.aggressiveActions + hudEntry.callActions + hudEntry.checkActions;
    const afq = afqDenom > 0
      ? hudEntry.aggressiveActions / afqDenom : null;
    return {
      hands,
      vpip,
      pfr,
      threeBet,
      foldTo3Bet,
      cbet,
      foldToCbet,
      afq,
      gates: {
        vpipPfrMet: hands >= GATE_VPIP_PFR_HANDS,
        threeBetMet: hudEntry.threeBet.opportunities >= GATE_3BET_OPP,
        cbetMet: hudEntry.cbet.opportunities >= GATE_CBET_OPP
      },
      raw: hudEntry
    };
  }

  function formatHudLine(hudEntry) {
    const s = computeHudStats(hudEntry);
    if (!s) return { hands: 0, line: '', gates: {} };
    const parts = [];
    parts.push('VPIP ' + formatPercent(s.vpip));
    parts.push('PFR ' + formatPercent(s.pfr));
    parts.push('3B ' + formatPercent(s.threeBet));
    parts.push('F3B ' + formatPercent(s.foldTo3Bet));
    parts.push('CB ' + formatPercent(s.cbet));
    parts.push('FCB ' + formatPercent(s.foldToCbet));
    parts.push('AFq ' + formatPercent(s.afq));
    return { hands: s.hands, line: parts.join(' · '), gates: s.gates };
  }

  // ============================================================
  // 9.2 — Decision EV-loss grading
  // ============================================================
  // args: { heroCards, communityCards, pot, toCall, action, amount,
  //         activeOpponentCount, opponents:[{archetype, folded, ...}],
  //         street, isAggressorPreflop, bigBlind }
  //
  // EV formulas (spec section 9.2):
  //   fold:            EV = 0
  //   check/call:      EV = equity * (pot + toCall) - toCall
  //   bet/raise(size): EV = foldEq * pot + (1 - foldEq) * (equity*(pot + 2*size) - size)
  //                     foldEq = avg of active opps' archetype foldToCbet / foldTo3Bet
  // evLoss = max(0, bestEV - EV(actionTaken))
  function gradeDecision(args) {
    const equity = EquityEngine.estimateEquity(
      args.heroCards,
      args.communityCards,
      Math.max(1, args.activeOpponentCount || 1),
      EV_GRADE_SIMS
    );

    const pot = args.pot;
    const toCall = args.toCall;
    const street = args.street;
    const bigBlind = args.bigBlind || 20;

    // Estimate fold-equity across active opponents for raise/bet lines.
    const foldEq = estimateFoldEquity(args.opponents || [], street, args.isAggressorPreflop);

    // Build candidate EVs for all legal actions.
    const evs = { fold: 0 };
    if (toCall === 0) {
      evs.check = equity * pot;
    } else {
      evs.call = equity * (pot + toCall) - toCall;
    }

    // Candidate bet/raise sizings (pot fractions matching ai.js tiers).
    const sizes = candidateBetSizes(pot, toCall, bigBlind);
    for (const s of sizes) {
      const ev = foldEq * pot + (1 - foldEq) * (equity * (pot + 2 * s) - s);
      evs['raise_' + s] = ev;
    }

    // Best achievable EV across all legal actions.
    let bestAction = 'fold';
    let bestEV = 0;
    for (const k in evs) {
      if (evs[k] > bestEV) { bestEV = evs[k]; bestAction = k; }
    }

    // EV of the action actually taken.
    let takenKey = normalizeActionKey(args.action, args.amount, toCall, sizes);
    const takenEV = evs[takenKey] !== undefined ? evs[takenKey] : 0;
    const evLoss = Math.max(0, bestEV - takenEV);

    // bb/100 normalization: evLoss in chips → big blinds; per-decision value × 100.
    const evLossBB = evLoss / bigBlind;
    const bb100 = evLossBB * 100;

    return {
      equity,
      evLoss,
      evLossBB,
      bb100,
      bestAction,
      takenAction: takenKey,
      bestEV,
      takenEV,
      foldEq,
      candidates: evs,
      sims: EV_GRADE_SIMS,
      // Label per spec: never claim "GTO accuracy."
      label: 'EV-loss vs. heuristic baseline'
    };
  }

  function estimateFoldEquity(opponents, street, isAggressorPreflop) {
    // Heuristic proxy (spec section 9.2): average active opps' foldToCbet (postflop)
    // or foldTo3Bet (preflop). Returns 0 if no eligible opponents.
    const active = opponents.filter(o => !o.folded && !o.allIn);
    if (active.length === 0) return 0;
    let sum = 0;
    let n = 0;
    for (const o of active) {
      const arch = AI.ARCHETYPES[o.archetype];
      if (!arch) continue;
      if (street === 'preflop') {
        sum += arch.foldTo3Bet;
      } else {
        sum += arch.foldToCbet;
      }
      n++;
    }
    if (n === 0) return 0;
    // Multi-opponent fold probability ≈ 1 - product(1 - p_i). Use that.
    const pPer = sum / n;
    let combined = 1;
    for (let i = 0; i < n; i++) combined *= (1 - pPer);
    return 1 - combined;
  }

  function candidateBetSizes(pot, toCall, bigBlind) {
    // Spec section 6.2: 33%/66%/100%/125% pot tiers. Plus min-raise floor.
    const fracToTotalBet = (frac) => {
      // Raising to total bet = currentBet (the toCall target) + fraction * (pot after call)
      const potAfterCall = pot + toCall;
      return Math.max(toCall + bigBlind, Math.round(toCall + frac * potAfterCall));
    };
    const sizes = [
      fracToTotalBet(0.33),
      fracToTotalBet(0.66),
      fracToTotalBet(1.0),
      fracToTotalBet(1.25)
    ];
    return [...new Set(sizes)];
  }

  function normalizeActionKey(action, amount, toCall, sizes) {
    if (action === 'fold') return 'fold';
    if (action === 'check') return 'check';
    if (action === 'call') return 'call';
    if (action === 'raise' || action === 'allin') {
      // Snap to nearest candidate size; if amount < min candidate, use min.
      let best = sizes[0];
      let bestDist = Math.abs(amount - best);
      for (const s of sizes) {
        const d = Math.abs(amount - s);
        if (d < bestDist) { best = s; bestDist = d; }
      }
      return 'raise_' + best;
    }
    return 'fold';
  }

  // ============================================================
  // 9.3 — Preflop range-deviation feedback
  // ============================================================
  // rangeTracking: { [position]: { opens, opportunities } }
  // Compare actual open rate vs. POSITION_BASELINES adjusted by archetype.
  // Since the hero's archetype isn't a single value (hero plays hero-style),
  // compare against the unmodified baseline (multiplier = 1.0).
  function computeRangeDeviations(rangeTracking) {
    const deviations = [];
    for (const pos of ['UTG', 'HJ', 'CO', 'BTN', 'SB']) {
      const entry = rangeTracking[pos];
      if (!entry || entry.opportunities < 5) continue;
      const actual = entry.opens / entry.opportunities;
      const baseline = AI.POSITION_BASELINES[pos];
      const delta = (actual - baseline) * 100; // percentage points
      if (Math.abs(delta) > RANGE_DEVIATION_PP) {
        deviations.push({
          position: pos,
          actualPct: actual * 100,
          baselinePct: baseline * 100,
          deltaPp: delta,
          direction: delta > 0 ? 'too wide' : 'too tight',
          message: `${pos} opens: ${Math.round(actual * 100)}% this session vs. ~${Math.round(baseline * 100)}% baseline — likely ${delta > 0 ? 'too wide' : 'too tight'}.`
        });
      }
    }
    return deviations;
  }

  // ============================================================
  // 9.4 — Decision log / hand replayer
  // ============================================================
  // decisionLog entries are appended by the UI after each hero decision.
  // Format: { hand, street, ts, action, amount, pot, toCall, equity, evLoss,
  //           evLossBB, bb100, bestAction, heroCards, communityCards }
  function appendDecisionLog(state, entry) {
    state.decisionLog.push(entry);
    // Also push to rolling evLossHistory for difficulty engine.
    state.evLossHistory.push({
      evLoss: entry.evLoss,
      bb100: entry.bb100,
      ts: entry.ts,
      hand: entry.hand,
      street: entry.street
    });
    // Cap to last 1000 to bound memory.
    if (state.decisionLog.length > 1000) state.decisionLog = state.decisionLog.slice(-1000);
    if (state.evLossHistory.length > 1000) state.evLossHistory = state.evLossHistory.slice(-1000);
  }

  // Build a replayer view for a single hand history entry.
  // handHistory entry: { handNumber, ts, log, showdown, communityCards, players, button }
  function buildReplayerView(handHistoryEntry) {
    if (!handHistoryEntry) return null;
    // Group log by street for step-by-step playback.
    const streets = { preflop: [], flop: [], turn: [], river: [], showdown: [] };
    for (const ev of handHistoryEntry.log) {
      const s = ev.street || 'other';
      if (!streets[s]) streets[s] = [];
      streets[s].push(ev);
    }
    return {
      handNumber: handHistoryEntry.handNumber,
      ts: handHistoryEntry.ts,
      streets,
      communityCards: handHistoryEntry.communityCards,
      players: handHistoryEntry.players,
      showdown: handHistoryEntry.showdown,
      button: handHistoryEntry.button
    };
  }

  // ============================================================
  // 9.5 — Session dashboard
  // ============================================================
  function buildDashboard(state) {
    const evLossHistory = state.evLossHistory || [];
    const handHistory = state.handHistory || [];
    const decisionLog = state.decisionLog || [];

    // EV-loss (bb/100) trend in rolling-10-hand buckets.
    const buckets = [];
    for (let i = 0; i < evLossHistory.length; i += 10) {
      const slice = evLossHistory.slice(i, i + 10);
      const avgBb100 = slice.reduce((s, e) => s + (e.bb100 || 0), 0) / Math.max(1, slice.length);
      buckets.push({
        startHand: slice[0].hand,
        endHand: slice[slice.length - 1].hand,
        avgBb100,
        count: slice.length
      });
    }

    // EV-loss broken down by street.
    const byStreet = { preflop: [], flop: [], turn: [], river: [] };
    for (const e of evLossHistory) {
      if (byStreet[e.street]) byStreet[e.street].push(e);
    }
    const streetBreakdown = {};
    for (const s of Object.keys(byStreet)) {
      const arr = byStreet[s];
      const avg = arr.length > 0
        ? arr.reduce((sum, e) => sum + (e.bb100 || 0), 0) / arr.length
        : 0;
      streetBreakdown[s] = { avgBb100: avg, count: arr.length };
    }

    // Hero VPIP/PFR/3-Bet trend (per 10-hand bucket).
    const heroHud = state.hud && state.hud['hero'];
    const heroStats = AI.computeHeroHudStats(heroHud) || {
      vpip: heroHud ? heroHud.vpipCount / Math.max(1, heroHud.hands) : 0,
      pfr: heroHud ? heroHud.pfrCount / Math.max(1, heroHud.hands) : 0,
      threeBet: heroHud && heroHud.threeBet.opportunities > 0
        ? heroHud.threeBet.count / heroHud.threeBet.opportunities : 0,
      hands: heroHud ? heroHud.hands : 0
    };

    // Difficulty trend (snapshot from handHistory timestamps if present, else current).
    const difficultyTrend = []; // We only have current difficulty in state; UI can capture periodically.
    if (typeof state.difficulty === 'number') {
      difficultyTrend.push({ hand: state.handCount, value: state.difficulty });
    }

    // Top 5 highest-evLoss hands.
    const topLosses = [...decisionLog]
      .sort((a, b) => (b.evLossBB || 0) - (a.evLossBB || 0))
      .slice(0, 5)
      .map(e => ({
        hand: e.hand,
        street: e.street,
        action: e.action,
        amount: e.amount,
        evLossBB: e.evLossBB,
        bb100: e.bb100,
        bestAction: e.bestAction,
        equity: e.equity,
        handHistoryEntry: handHistory.find(h => h.handNumber === e.hand) || null
      }));

    // Range deviations.
    const rangeDeviations = computeRangeDeviations(state.rangeTracking || {});

    return {
      evLossTrend: buckets,
      streetBreakdown,
      heroStats,
      difficultyTrend,
      topLosses,
      rangeDeviations,
      totalHands: state.handCount,
      totalDecisions: decisionLog.length
    };
  }

  // ============================================================
  // Public API
  // ============================================================
  global.TexasHoldemTrainer = {
    EV_GRADE_SIMS,
    GATE_VPIP_PFR_HANDS,
    GATE_3BET_OPP,
    GATE_CBET_OPP,
    RANGE_DEVIATION_PP,
    computeHudStats,
    formatHudLine,
    formatPercent,
    gradeDecision,
    estimateFoldEquity,
    candidateBetSizes,
    computeRangeDeviations,
    appendDecisionLog,
    buildReplayerView,
    buildDashboard
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = global.TexasHoldemTrainer;
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
