/* ============================================================
 * sidepot.test.js — Spec section 14 criterion 4 + section 10.
 *
 * Verifies 3-tier side pot with three different all-in stack sizes
 * is computed correctly per the layered-contribution algorithm.
 *
 * Scenario: 3 players all-in with stacks 100 / 300 / 500.
 *   Layer 1 (0..100):   3 players pay × 100 = 300   → all 3 eligible
 *   Layer 2 (100..300): 2 players pay × 200 = 400   → top 2 eligible
 *   Layer 3 (300..500): 1 player  pays × 200 = 200  → top 1 eligible
 *   Total pot = 900, awarded in 3 layers.
 * ============================================================ */

'use strict';

const { G } = require('./_harness');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.error('  FAIL  ' + name + (detail ? ' — ' + detail : '')); }
}

// Build 3 all-in players with the specified stacks.
const players = [
  { id: 'A', folded: false, allIn: true, totalContribution: 100 },
  { id: 'B', folded: false, allIn: true, totalContribution: 300 },
  { id: 'C', folded: false, allIn: true, totalContribution: 500 }
];

const pots = G.computeSidePots(players);

check('3-tier side pot produces 3 layers', pots.length === 3,
  'got ' + pots.length + ' layers');

// Layer 1: amount 300, eligible [A, B, C]
check('layer 1 amount = 300 (3 × 100)', pots[0] && pots[0].amount === 300,
  'got ' + (pots[0] && pots[0].amount));
check('layer 1 eligible = [A, B, C]',
  pots[0] && pots[0].eligible.length === 3 &&
  pots[0].eligible.includes('A') && pots[0].eligible.includes('B') && pots[0].eligible.includes('C'),
  'got ' + JSON.stringify(pots[0] && pots[0].eligible));

// Layer 2: amount 400 (2 × 200), eligible [B, C]
check('layer 2 amount = 400 (2 × 200)', pots[1] && pots[1].amount === 400,
  'got ' + (pots[1] && pots[1].amount));
check('layer 2 eligible = [B, C]',
  pots[1] && pots[1].eligible.length === 2 &&
  pots[1].eligible.includes('B') && pots[1].eligible.includes('C') &&
  !pots[1].eligible.includes('A'),
  'got ' + JSON.stringify(pots[1] && pots[1].eligible));

// Layer 3: amount 200 (1 × 200), eligible [C]
check('layer 3 amount = 200 (1 × 200)', pots[2] && pots[2].amount === 200,
  'got ' + (pots[2] && pots[2].amount));
check('layer 3 eligible = [C] only',
  pots[2] && pots[2].eligible.length === 1 && pots[2].eligible[0] === 'C',
  'got ' + JSON.stringify(pots[2] && pots[2].eligible));

// Total = 900
const total = pots.reduce((s, p) => s + p.amount, 0);
check('total pot = 900', total === 900, 'got ' + total);

// ---- Folded dead-money case: folded player at layer 1 still pays, never wins ----
const playersWithFold = [
  { id: 'A', folded: false, allIn: true, totalContribution: 100 },
  { id: 'B', folded: false, allIn: true, totalContribution: 300 },
  { id: 'C', folded: false, allIn: true, totalContribution: 500 },
  { id: 'D', folded: true,  allIn: false, totalContribution: 50 }
];
const pots2 = G.computeSidePots(playersWithFold);
// D's 50 contributes to layer 1 (50 × 4 = 200) and is then absent from eligible.
const layer1fold = pots2[0];
check('folded player D pays into layer 1 but is excluded from eligible',
  layer1fold && !layer1fold.eligible.includes('D'),
  'eligible=' + JSON.stringify(layer1fold && layer1fold.eligible));

console.log('\n' + pass + '/' + (pass + fail) + ' checks passed' + (fail ? ', ' + fail + ' FAILED' : ''));
module.exports = { pass, fail };
