/* ============================================================
 * _harness.js — Shared Node sandbox for Texas Hold'em test suites.
 *
 * Loads evaluator.js → game.js → ai.js → trainer.js (spec section 15
 * deliverable order) into a vm sandbox with minimal browser mocks.
 * Exposes the four module exports + the shared equity engine.
 *
 * Usage:
 *   const { sandbox, E, G, AI, T, Eq } = require('./_harness');
 * ============================================================ */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

// ---- minimal browser mocks (modules don't touch DOM at load) ----
const storage = Object.create(null);
const localStorageMock = {
  getItem: (k) => (k in storage ? storage[k] : null),
  setItem: (k, v) => { storage[k] = String(v); },
  removeItem: (k) => { delete storage[k]; },
  clear: () => { for (const k of Object.keys(storage)) delete storage[k]; }
};

const sandbox = {
  console,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  Math,
  Date,
  JSON,
  Map,
  Set,
  Array,
  Object,
  Number,
  String,
  Boolean,
  Error,
  Promise,
  RegExp,
  localStorage: localStorageMock,
  navigator: { userAgent: 'node-test-harness' },
  location: { href: 'file://test', protocol: 'file:' }
};
sandbox.window = sandbox;        // so IIFE `(function(g){...})(window)` attaches exports to sandbox
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

// ---- load modules in spec deliverable order ----
const projectRoot = path.resolve(__dirname, '..');
const FILES = ['evaluator.js', 'game.js', 'ai.js', 'trainer.js'];
for (const f of FILES) {
  const src = fs.readFileSync(path.join(projectRoot, f), 'utf8');
  try {
    vm.runInContext(src, sandbox, { filename: f });
  } catch (e) {
    process.stderr.write('[FATAL] ' + f + ' failed to load: ' + e.stack + '\n');
    process.exit(2);
  }
}

module.exports = {
  sandbox,
  E: sandbox.TexasHoldemEvaluator,
  G: sandbox.TexasHoldemGame,
  AI: sandbox.TexasHoldemAI,
  T: sandbox.TexasHoldemTrainer,
  Eq: sandbox.TexasHoldemEquity
};
