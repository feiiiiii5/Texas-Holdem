/* ============================================================
 * dashboard.test.js — Spec section 14 criterion 7 + section 9.5.
 *
 * Builds a state fixture with 50+ logged hands (decisionLog,
 * evLossHistory, handHistory, hud['hero'], rangeTracking) and
 * verifies buildDashboard returns the expected shape:
 *   - evLossTrend buckets
 *   - streetBreakdown { preflop, flop, turn, river }
 *   - heroStats { vpip, pfr, threeBet, hands }
 *   - difficultyTrend
 *   - topLosses (≤5, sorted desc by evLossBB)
 *   - rangeDeviations
 * ============================================================ */

'use strict';

const { G, T } = require('./_harness');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.error('  FAIL  ' + name + (detail ? ' — ' + detail : '')); }
}

// ---- Build a 50+ hand fixture ----
const state = G.createGame({ numAI: 3, startingChips: 1000, archetypes: ['tag', 'tag', 'tag'] });
state.handCount = 55;
state.difficulty = 0.62;

// 55 decisionLog entries spread across streets and hands.
// Some have very high evLossBB to test topLosses sorting.
const streets = ['preflop', 'flop', 'turn', 'river'];
for (let i = 0; i < 55; i++) {
  const street = streets[i % 4];
  const hand = i + 1;
  // Inject a few very high evLossBB at hands 7, 22, 38, 50 to seed topLosses
  const evLossBB = (hand === 7 || hand === 22 || hand === 38 || hand === 50)
    ? 8 + hand / 10
    : 0.5 + (i % 5) * 0.3;
  const entry = {
    hand,
    street,
    ts: Date.now() - (55 - i) * 60000,
    action: 'fold',
    amount: 0,
    pot: 100 + i,
    toCall: 20,
    equity: 0.40 + (i % 3) * 0.05,
    evLoss: evLossBB * 20,
    evLossBB,
    bb100: evLossBB * 100,
    bestAction: 'call',
    heroCards: ['Ah', 'Kd'],
    communityCards: []
  };
  T.appendDecisionLog(state, entry);
}

// Hand history (light): just handNumber + minimal fields for topLosses linking
for (let h = 1; h <= 55; h++) {
  state.handHistory.push({
    handNumber: h,
    ts: Date.now() - (55 - h) * 60000,
    log: [],
    showdown: null,
    communityCards: [],
    players: [],
    button: 0
  });
}

// Hero HUD: 55 hands, VPIP 24%, PFR 18%, 3Bet 15% (above gates)
state.hud['hero'].hands = 55;
state.hud['hero'].vpipCount = 13;   // 13/55 ≈ 23.6%
state.hud['hero'].pfrCount = 10;    // 10/55 ≈ 18.2%
state.hud['hero'].threeBet = { opportunities: 20, count: 3 };
state.hud['hero'].foldTo3Bet = { opportunities: 18, count: 9 };
state.hud['hero'].cbet = { opportunities: 12, count: 8 };
state.hud['hero'].foldToCbet = { opportunities: 10, count: 4 };
state.hud['hero'].aggressiveActions = 14;
state.hud['hero'].callActions = 11;
state.hud['hero'].checkActions = 20;

// Range tracking: hero opens UTG 35% (way too wide vs. 16% baseline)
state.rangeTracking.UTG = { opens: 7, opportunities: 20 };
state.rangeTracking.HJ = { opens: 3, opportunities: 15 };
state.rangeTracking.CO = { opens: 6, opportunities: 20 };
state.rangeTracking.BTN = { opens: 8, opportunities: 19 };
state.rangeTracking.SB = { opens: 2, opportunities: 10 };

const dash = T.buildDashboard(state);

// ---- Shape checks ----
check('dashboard has evLossTrend array', Array.isArray(dash.evLossTrend) && dash.evLossTrend.length > 0,
  'got ' + JSON.stringify(dash.evLossTrend && dash.evLossTrend.length));
check('evLossTrend buckets are ≤10 decisions each',
  dash.evLossTrend.every(b => b.count <= 10),
  'bucket sizes=' + JSON.stringify(dash.evLossTrend.map(b => b.count)));

check('dashboard has streetBreakdown with all 4 streets',
  dash.streetBreakdown && dash.streetBreakdown.preflop && dash.streetBreakdown.flop &&
  dash.streetBreakdown.turn && dash.streetBreakdown.river);

check('streetBreakdown counts sum to total decisions',
  (dash.streetBreakdown.preflop.count + dash.streetBreakdown.flop.count +
   dash.streetBreakdown.turn.count + dash.streetBreakdown.river.count) === 55,
  'sum=' + (dash.streetBreakdown.preflop.count + dash.streetBreakdown.flop.count +
            dash.streetBreakdown.turn.count + dash.streetBreakdown.river.count));

check('heroStats has vpip/pfr/threeBet/hands',
  dash.heroStats && typeof dash.heroStats.vpip === 'number' &&
  typeof dash.heroStats.pfr === 'number' && typeof dash.heroStats.hands === 'number');

check('heroStats.hands = 55', dash.heroStats.hands === 55, 'got ' + dash.heroStats.hands);

check('difficultyTrend has at least one entry',
  Array.isArray(dash.difficultyTrend) && dash.difficultyTrend.length >= 1);

check('topLosses ≤ 5 entries', dash.topLosses.length <= 5, 'got ' + dash.topLosses.length);
check('topLosses sorted desc by evLossBB',
  dash.topLosses.every((v, i) => i === 0 || dash.topLosses[i - 1].evLossBB >= v.evLossBB));

// Hands 7, 22, 38, 50 had the highest evLossBB; they must all be in topLosses.
// topLosses is slice(0, 5), so it may include one additional lower-loss hand.
const topHandNumbers = dash.topLosses.map(t => t.hand);
check('topLosses contains all 4 highest-evLossBB hands (7, 22, 38, 50)',
  topHandNumbers.includes(7) && topHandNumbers.includes(22) &&
  topHandNumbers.includes(38) && topHandNumbers.includes(50),
  'got ' + JSON.stringify(topHandNumbers));
check('topLosses[0] is hand 50 (highest evLossBB = 13.0)',
  dash.topLosses[0] && dash.topLosses[0].hand === 50,
  'got ' + JSON.stringify(dash.topLosses[0]));

check('rangeDeviations flags UTG too wide (35% vs 16% baseline, Δ=19pp > 10pp threshold)',
  dash.rangeDeviations.some(d => d.position === 'UTG' && d.direction === 'too wide'),
  'deviations=' + JSON.stringify(dash.rangeDeviations.map(d => ({ pos: d.position, dir: d.direction }))));

check('rangeDeviations does NOT flag HJ (20% vs 20% baseline, Δ=0)',
  !dash.rangeDeviations.some(d => d.position === 'HJ'),
  'HJ should not be flagged');

check('totalHands = 55', dash.totalHands === 55);
check('totalDecisions = 55', dash.totalDecisions === 55);

// ---- Build a replayer view from a hand history entry ----
const replayerView = T.buildReplayerView(state.handHistory[6]); // hand #7
check('buildReplayerView returns handNumber 7',
  replayerView && replayerView.handNumber === 7);
check('buildReplayerView has streets grouped',
  replayerView && replayerView.streets && typeof replayerView.streets === 'object');

console.log('\n' + pass + '/' + (pass + fail) + ' checks passed' + (fail ? ', ' + fail + ' FAILED' : ''));
module.exports = { pass, fail };
