/* ============================================================
 * run_all.js — Runs every Section 14 test suite and aggregates.
 *
 * Usage:  node tests/run_all.js
 * Exit code: 0 if all pass, 1 if any fail.
 * ============================================================ */

'use strict';

const path = require('path');

const SUITES = [
  'evaluator.test.js',
  'equity.test.js',
  'sidepot.test.js',
  'hud.test.js',
  'dashboard.test.js'
];

let totalPass = 0, totalFail = 0;
const summary = [];

for (const suite of SUITES) {
  console.log('\n═══════════════════════════════════════════════════');
  console.log('  ' + suite);
  console.log('═══════════════════════════════════════════════════');
  const result = require(path.join(__dirname, suite));
  totalPass += result.pass;
  totalFail += result.fail;
  summary.push({ suite, pass: result.pass, fail: result.fail });
}

console.log('\n═══════════════════════════════════════════════════');
console.log('  AGGREGATE REPORT');
console.log('═══════════════════════════════════════════════════');
for (const s of summary) {
  const status = s.fail === 0 ? 'PASS ' : 'FAIL ';
  console.log('  ' + status + '  ' + s.suite + '  — ' + s.pass + ' passed, ' + s.fail + ' failed');
}
console.log('───────────────────────────────────────────────────');
console.log('  Total: ' + totalPass + ' passed, ' + totalFail + ' failed');
if (totalFail > 0) {
  console.log('  RESULT: FAILURES DETECTED');
  process.exit(1);
} else {
  console.log('  RESULT: ALL SUITES PASSED');
  process.exit(0);
}
