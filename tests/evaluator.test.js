/* ============================================================
 * evaluator.test.js — Spec section 14 criterion 2.
 *
 * Verifies:
 *   - Bootstrap checksum: 6175 non-flush + 1287 flush = 7462 classes.
 *   - Fast-path evaluate7 matches a slow direct classifier on 100
 *     random 7-card hands.
 *   - Wheel straight regression (A,2,3,4,5 + 2 junk) → Straight.
 * ============================================================ */

'use strict';

const { E } = require('./_harness');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) {
    pass++;
    console.log('  PASS  ' + name);
  } else {
    fail++;
    console.error('  FAIL  ' + name + (detail ? ' — ' + detail : ''));
  }
}

// ---- 1. Bootstrap checksum ----
const nf = E.bootstrapCounts.nonFlush;
const fl = E.bootstrapCounts.flush;
check('non-flush table = 6175', nf === 6175, 'got ' + nf);
check('flush table = 1287', fl === 1287, 'got ' + fl);
check('total = 7462', nf + fl === 7462, 'got ' + (nf + fl));

// ---- 2. Slow direct classifier (no lookup tables) ----
const PRIMES = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41];
const CAT = { HIGH_CARD: 0, PAIR: 1, TWO_PAIR: 2, TRIPS: 3, STRAIGHT: 4, FLUSH: 5, FULL_HOUSE: 6, QUADS: 7, STRAIGHT_FLUSH: 8 };

function packTiebreak(ranks) {
  let t = 0;
  for (const r of ranks) t = t * 13 + r;
  return t;
}

function detectStraight(sortedDesc) {
  if (sortedDesc.length !== 5) return -1;
  if (sortedDesc[0] === 12 && sortedDesc[1] === 3 && sortedDesc[2] === 2 && sortedDesc[3] === 1 && sortedDesc[4] === 0) {
    return 3; // 5-high wheel
  }
  if (sortedDesc[0] - sortedDesc[4] === 4) return sortedDesc[0];
  return -1;
}

function slowClassify5(cards) {
  // cards: array of {rank, suit}
  const ranks = cards.map(c => c.rank);
  const sortedDesc = [...ranks].sort((a, b) => b - a);
  const allFlush = cards.every(c => c.suit === cards[0].suit);

  const counts = new Map();
  for (const r of ranks) counts.set(r, (counts.get(r) || 0) + 1);
  const groups = [];
  for (const [r, c] of counts) groups.push({ rank: r, count: c });
  groups.sort((a, b) => b.count - a.count || b.rank - a.rank);

  const straightHigh = detectStraight(sortedDesc);

  if (allFlush) {
    if (straightHigh >= 0) return CAT.STRAIGHT_FLUSH * 1_000_000 + packTiebreak([straightHigh]);
    return CAT.FLUSH * 1_000_000 + packTiebreak(sortedDesc);
  }
  if (groups[0].count === 4) return CAT.QUADS * 1_000_000 + packTiebreak([groups[0].rank, groups[1].rank]);
  if (groups[0].count === 3 && groups[1] && groups[1].count === 2) return CAT.FULL_HOUSE * 1_000_000 + packTiebreak([groups[0].rank, groups[1].rank]);
  if (groups[0].count === 3) return CAT.TRIPS * 1_000_000 + packTiebreak([groups[0].rank, groups[1].rank, groups[2].rank]);
  if (groups[0].count === 2 && groups[1] && groups[1].count === 2) return CAT.TWO_PAIR * 1_000_000 + packTiebreak([groups[0].rank, groups[1].rank, groups[2].rank]);
  if (groups[0].count === 2) return CAT.PAIR * 1_000_000 + packTiebreak([groups[0].rank, groups[1].rank, groups[2].rank, groups[3].rank]);
  if (straightHigh >= 0) return CAT.STRAIGHT * 1_000_000 + packTiebreak([straightHigh]);
  return CAT.HIGH_CARD * 1_000_000 + packTiebreak(sortedDesc);
}

function slowClassify7(cards) {
  let best = -1;
  for (let i = 0; i < 7; i++) {
    for (let j = i + 1; j < 7; j++) {
      const sub = [];
      for (let k = 0; k < 7; k++) if (k !== i && k !== j) sub.push(cards[k]);
      const s = slowClassify5(sub);
      if (s > best) best = s;
    }
  }
  return best;
}

// ---- 3. 100 random 7-card hands: fast vs slow ----
const RANK_CHARS = '23456789TJQKA';
const SUIT_CHARS = 'hdcs';
function randomHand(n) {
  const deck = [];
  for (let r = 0; r < 13; r++) for (let su = 0; su < 4; su++) deck.push({ rank: r, suit: su });
  // Fisher-Yates partial shuffle
  for (let i = deck.length - 1; i > deck.length - 1 - n; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = deck[i]; deck[i] = deck[j]; deck[j] = tmp;
  }
  return deck.slice(deck.length - n);
}

let mismatches = 0;
for (let trial = 0; trial < 100; trial++) {
  const cards = randomHand(7);
  const cardStrings = cards.map(c => RANK_CHARS[c.rank] + SUIT_CHARS[c.suit]);
  const fast = E.evaluate7(cardStrings);
  const slow = slowClassify7(cards);
  if (fast !== slow) {
    mismatches++;
    if (mismatches <= 3) {
      check('fast vs slow match (trial ' + trial + ')', false,
        'fast=' + fast + ' slow=' + slow + ' cards=' + cardStrings.join(' '));
    }
  }
}
check('fast-path matches slow classifier on 100 random 7-card hands', mismatches === 0, mismatches + ' mismatches');

// ---- 4. Wheel regression ----
const wheelScore = E.evaluate7(['Ah', '2d', '3c', '4s', '5h', '7c', '8d']);
check('wheel A-2-3-4-5 is Straight', E.scoreCategory(wheelScore) === CAT.STRAIGHT,
  'got ' + E.describeScore(wheelScore));

// ---- 5. Known category sanity ----
const royalFlush = E.evaluate5(['Ah', 'Kh', 'Qh', 'Jh', 'Th']);
check('AKQJT hearts is Straight Flush', E.scoreCategory(royalFlush) === CAT.STRAIGHT_FLUSH, E.describeScore(royalFlush));

const quads = E.evaluate7(['Ah', 'Ad', 'Ac', 'As', 'Kh', '2c', '3d']);
check('AAAAK is Quads', E.scoreCategory(quads) === CAT.QUADS, E.describeScore(quads));

const fullHouse = E.evaluate5(['Ah', 'Ad', 'Ac', 'Ks', 'Kh']);
check('AAAKK is Full House', E.scoreCategory(fullHouse) === CAT.FULL_HOUSE, E.describeScore(fullHouse));

console.log('\n' + pass + '/' + (pass + fail) + ' checks passed' + (fail ? ', ' + fail + ' FAILED' : ''));
module.exports = { pass, fail };
