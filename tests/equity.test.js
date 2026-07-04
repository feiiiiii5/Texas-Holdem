/* ============================================================
 * equity.test.js — Spec section 14 criterion 3 + section 5.
 *
 * Regression: pocket Aces vs. one random hand, heads-up, preflop,
 * 20,000 sims → expected 83–87% (well-known reference value).
 *
 * Also verifies multi-way equity drop: AA vs 3 opps < AA vs 1 opp.
 * ============================================================ */

'use strict';

const { Eq } = require('./_harness');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.error('  FAIL  ' + name + (detail ? ' — ' + detail : '')); }
}

const ITERS = 20000;
const equityAAvs1 = Eq.estimateEquity(['Ah', 'Ad'], [], 1, ITERS);
const pct1 = equityAAvs1 * 100;
check('AA vs 1 random hand, 20000 sims, equity in [83%, 87%]',
  pct1 >= 83 && pct1 <= 87,
  'got ' + pct1.toFixed(2) + '%');

const equityAAvs3 = Eq.estimateEquity(['Ah', 'Ad'], [], 3, 2000);
const pct3 = equityAAvs3 * 100;
check('AA vs 3 random hands equity < AA vs 1 (multi-way drop)',
  pct3 < pct1,
  'vs1=' + pct1.toFixed(1) + '% vs3=' + pct3.toFixed(1) + '%');

// Trash hand: 72o heads-up preflop ~35% (well-known reference)
const equity72 = Eq.estimateEquity(['7s', '2d'], [], 1, 2000);
const pct72 = equity72 * 100;
check('72o vs 1 random hand equity < 45% (trash hand)',
  pct72 < 45,
  'got ' + pct72.toFixed(1) + '%');

// Nut flush on flop vs 1 opp should be very high.
// Hero holds As Ks on a 2s 5s 9s board → A-K-9-5-2 spade flush.
// Opp can only beat it with a straight flush (3s 4s + 6s/7s runout) — very rare.
const equityFlush = Eq.estimateEquity(['As', 'Ks'], ['2s', '5s', '9s'], 1, 2000);
const pctFlush = equityFlush * 100;
check('AsKs nut flush on flop vs 1 opp equity > 95%',
  pctFlush > 95,
  'got ' + pctFlush.toFixed(1) + '%');

console.log('\n' + pass + '/' + (pass + fail) + ' checks passed' + (fail ? ', ' + fail + ' FAILED' : ''));
module.exports = { pass, fail };
