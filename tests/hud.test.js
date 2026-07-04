/* ============================================================
 * hud.test.js — Spec section 14 criterion 6 + section 9.1.
 *
 * Verifies HUD stats match hand-computed reference values for a
 * scripted 50-hand action sequence.
 *
 * Approach:
 *   1. Synthetic fixture: a hudEntry reflecting 50 hands of known
 *      play (VPIP/PFR/3Bet/F3B/CB/FCB/AFq). Hand-compute expected
 *      percentages and verify computeHudStats returns them, with
 *      gates enforced.
 *   2. Drive one hand through applyAction with scripted preflop
 *      raises/calls/folds to verify HUD counters increment correctly.
 * ============================================================ */

'use strict';

const { G, T } = require('./_harness');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.error('  FAIL  ' + name + (detail ? ' — ' + detail : '')); }
}

// ============================================================
// Part 1: synthetic 50-hand HUD fixture
// ============================================================
// Reference: a TAG-ish hero over 50 hands.
//   VPIP: 12 of 50 = 24.0%
//   PFR:  8 of 50 = 16.0%
//   3Bet: 3 of 20 opps = 15.0%
//   F3B:  9 of 18 opps = 50.0%
//   CB:   7 of 10 opps = 70.0%
//   FCB:  4 of 11 opps = 36.4%
//   AFq:  aggressiveActions / (aggressive + call + check)
const fixture = {
  hands: 50,
  vpipCount: 12,
  pfrCount: 8,
  threeBet: { opportunities: 20, count: 3 },
  foldTo3Bet: { opportunities: 18, count: 9 },
  cbet: { opportunities: 10, count: 7 },
  foldToCbet: { opportunities: 11, count: 4 },
  aggressiveActions: 15,
  callActions: 12,
  checkActions: 18
};

const stats = T.computeHudStats(fixture);

// Sample gates all met for this fixture (hands=50 ≥ 20, 3Bet opps=20 ≥ 15, CB opps=10 ≥ 10)
check('gates: VPIP/PFR met (hands≥20)', stats.gates.vpipPfrMet === true);
check('gates: 3Bet met (opps≥15)', stats.gates.threeBetMet === true);
check('gates: CBet met (opps≥10)', stats.gates.cbetMet === true);

check('VPIP = 24%', stats.vpip !== null && Math.abs(stats.vpip - 0.24) < 1e-9, 'got ' + stats.vpip);
check('PFR = 16%', stats.pfr !== null && Math.abs(stats.pfr - 0.16) < 1e-9, 'got ' + stats.pfr);
check('3Bet = 15%', stats.threeBet !== null && Math.abs(stats.threeBet - 0.15) < 1e-9, 'got ' + stats.threeBet);
check('FoldTo3Bet = 50%', stats.foldTo3Bet !== null && Math.abs(stats.foldTo3Bet - 0.50) < 1e-9, 'got ' + stats.foldTo3Bet);
check('Cbet = 70%', stats.cbet !== null && Math.abs(stats.cbet - 0.70) < 1e-9, 'got ' + stats.cbet);
check('FoldToCbet ≈ 36.4%', stats.foldToCbet !== null && Math.abs(stats.foldToCbet - (4 / 11)) < 1e-9, 'got ' + stats.foldToCbet);
// AFq = 15 / (15+12+18) = 15/45 = 33.3%
check('AFq ≈ 33.3%', stats.afq !== null && Math.abs(stats.afq - (15 / 45)) < 1e-9, 'got ' + stats.afq);

// ---- Below-gate fixture: small sample should return null & gated flag ----
const smallFixture = {
  hands: 10, vpipCount: 3, pfrCount: 2,
  threeBet: { opportunities: 5, count: 1 },
  foldTo3Bet: { opportunities: 4, count: 2 },
  cbet: { opportunities: 3, count: 1 },
  foldToCbet: { opportunities: 2, count: 1 },
  aggressiveActions: 2, callActions: 3, checkActions: 5
};
const smallStats = T.computeHudStats(smallFixture);
check('below gate: VPIP/PFR null', smallStats.vpip === null && smallStats.pfr === null);
check('below gate: 3Bet null', smallStats.threeBet === null && smallStats.foldTo3Bet === null);
check('below gate: Cbet null', smallStats.cbet === null && smallStats.foldToCbet === null);
check('below gate: gates all false',
  smallStats.gates.vpipPfrMet === false && smallStats.gates.threeBetMet === false && smallStats.gates.cbetMet === false);

// ---- formatHudLine renders with sample-gated greying flags ----
const line = T.formatHudLine(fixture);
check('formatHudLine returns non-empty line', line.line.length > 0);
check('formatHudLine returns hands=50', line.hands === 50);

// ============================================================
// Part 2: drive one hand through applyAction, verify HUD counters
// ============================================================
// Setup: 3-player game (hero + 2 AI), force archetype 'tag' so the deck is fair.
const state = G.createGame({ numAI: 2, startingChips: 1000, archetypes: ['tag', 'tag'] });

// hero is players[0]. Capture hand count BEFORE dealHand — dealHand is what
// increments the per-player hand counter.
const heroId = state.players[0].id;
const handsBefore = state.hud[heroId].hands;

G.dealHand(state);

const heroHudAfterDeal = state.hud[heroId];
check('hero hands incremented by dealHand',
  heroHudAfterDeal.hands === handsBefore + 1,
  'before=' + handsBefore + ' after=' + heroHudAfterDeal.hands);

const vpipBefore = heroHudAfterDeal.vpipCount;
const pfrBefore = heroHudAfterDeal.pfrCount;

// hero is first to act (3-handed: button=0=hero, SB=1, BB=2; preflop first-to-act = UTG = hero).
// Hero raises (PFR + VPIP + opens).
const heroLegal = G.getLegalActions(state, heroId);
check('hero has RAISE legal preflop', heroLegal.includes('raise') || heroLegal.includes('allin'));

// Apply hero raise (open raise to 60)
const raiseRes = G.applyAction(state, heroId, 'raise', 60);
check('hero raise applied', raiseRes.ok, raiseRes.error);

const heroHudAfter = state.hud[heroId];
check('hero VPIP incremented after preflop raise',
  heroHudAfter.vpipCount === vpipBefore + 1,
  'before=' + vpipBefore + ' after=' + heroHudAfter.vpipCount);
check('hero PFR incremented after preflop raise',
  heroHudAfter.pfrCount === pfrBefore + 1,
  'before=' + pfrBefore + ' after=' + heroHudAfter.pfrCount);
check('hero aggressiveActions incremented', heroHudAfter.aggressiveActions >= 1);

// Range tracking: UTG opens should increment if hero is in UTG position
// (3-player has BTN/SB/BB only; UTG position is absent. So rangeTracking.UTG.opportunities stays 0.)
// Skip this check — it's only meaningful in 4+ player games.

console.log('\n' + pass + '/' + (pass + fail) + ' checks passed' + (fail ? ', ' + fail + ' FAILED' : ''));
module.exports = { pass, fail };
