/* ============================================================
 * evaluator.js — Self-bootstrapping prime-encoded 7-card evaluator
 *
 * Spec section 4. Two lookup tables built at load via simple
 * combinatorics. Correctness checksum: 6175 + 1287 = 7462
 * distinct 5-card hand value classes.
 *
 * Score packing: category * 1_000_000 + tiebreak (higher = better).
 *   0=HIGH_CARD, 1=PAIR, 2=TWO_PAIR, 3=TRIPS, 4=STRAIGHT,
 *   5=FLUSH, 6=FULL_HOUSE, 7=QUADS, 8=STRAIGHT_FLUSH
 *
 * Tiebreak: base-13 packed rank digits, most significant first.
 * Max tiebreak = 12*(13^4+13^3+13^2+13+1) = 371,292 < 1,000,000. OK.
 *
 * Card internally: {rank: 0..12 (2..A), suit: 0..3 (h,d,c,s)}.
 * String form: 'Ah', '2d', 'Ts', '9c'.
 * ============================================================ */

(function (global) {
  'use strict';

  const PRIMES = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41];
  const RANK_CHARS = '23456789TJQKA';
  const SUIT_CHARS = 'hdcs';

  const CATEGORY = {
    HIGH_CARD: 0,
    PAIR: 1,
    TWO_PAIR: 2,
    TRIPS: 3,
    STRAIGHT: 4,
    FLUSH: 5,
    FULL_HOUSE: 6,
    QUADS: 7,
    STRAIGHT_FLUSH: 8
  };
  const CATEGORY_NAMES = [
    'High Card', 'Pair', 'Two Pair', 'Trips', 'Straight',
    'Flush', 'Full House', 'Quads', 'Straight Flush'
  ];

  // ---- card parsing ----
  function parseCard(s) {
    if (s && typeof s === 'object') return s;
    const r = RANK_CHARS.indexOf(s[0]);
    const su = SUIT_CHARS.indexOf(s[1]);
    if (r < 0 || su < 0) throw new Error('bad card: ' + s);
    return { rank: r, suit: su };
  }

  function parseCards(arr) {
    return arr.map(parseCard);
  }

  function cardToString(c) {
    return RANK_CHARS[c.rank] + SUIT_CHARS[c.suit];
  }

  // ---- tiebreak packing (base 13, most significant first) ----
  function packTiebreak(ranks) {
    let t = 0;
    for (const r of ranks) t = t * 13 + r;
    return t;
  }

  // ---- straight detection (handles wheel A-2-3-4-5) ----
  // sortedDesc: 5 ranks strictly descending
  function detectStraight(sortedDesc) {
    if (sortedDesc.length !== 5) return -1;
    // wheel: A,5,4,3,2 → ranks 12,3,2,1,0
    if (sortedDesc[0] === 12 &&
        sortedDesc[1] === 3 &&
        sortedDesc[2] === 2 &&
        sortedDesc[3] === 1 &&
        sortedDesc[4] === 0) {
      return 3; // 5-high straight (rank 3 = '5')
    }
    // regular: top - bottom = 4 and all distinct (implied by sorted strict desc)
    if (sortedDesc[0] - sortedDesc[4] === 4) return sortedDesc[0];
    return -1;
  }

  // ---- classify 5 cards (by rank multiset) ----
  // For non-flush table: ranks may repeat (pair/trips/quads/full house).
  // For flush table: ranks are distinct (one per suit per rank); straight flush possible.
  function classifyRanks(ranks) {
    const counts = new Map();
    for (const r of ranks) counts.set(r, (counts.get(r) || 0) + 1);
    const groups = [];
    for (const [r, c] of counts) groups.push({ rank: r, count: c });
    groups.sort((a, b) => b.count - a.count || b.rank - a.rank);

    const sortedDesc = [...ranks].sort((a, b) => b - a);
    const straightHigh = detectStraight(sortedDesc);

    if (groups[0].count === 4) {
      return { category: CATEGORY.QUADS, tiebreak: packTiebreak([groups[0].rank, groups[1].rank]) };
    }
    if (groups[0].count === 3 && groups[1] && groups[1].count === 2) {
      return { category: CATEGORY.FULL_HOUSE, tiebreak: packTiebreak([groups[0].rank, groups[1].rank]) };
    }
    if (groups[0].count === 3) {
      return { category: CATEGORY.TRIPS, tiebreak: packTiebreak([groups[0].rank, groups[1].rank, groups[2].rank]) };
    }
    if (groups[0].count === 2 && groups[1] && groups[1].count === 2) {
      return { category: CATEGORY.TWO_PAIR, tiebreak: packTiebreak([groups[0].rank, groups[1].rank, groups[2].rank]) };
    }
    if (groups[0].count === 2) {
      return { category: CATEGORY.PAIR, tiebreak: packTiebreak([groups[0].rank, groups[1].rank, groups[2].rank, groups[3].rank]) };
    }
    if (straightHigh >= 0) {
      return { category: CATEGORY.STRAIGHT, tiebreak: packTiebreak([straightHigh]) };
    }
    return { category: CATEGORY.HIGH_CARD, tiebreak: packTiebreak(sortedDesc) };
  }

  function classifyFlushRanks(ranks) {
    // ranks: 5 distinct ranks
    const sortedDesc = [...ranks].sort((a, b) => b - a);
    const straightHigh = detectStraight(sortedDesc);
    if (straightHigh >= 0) {
      return { category: CATEGORY.STRAIGHT_FLUSH, tiebreak: packTiebreak([straightHigh]) };
    }
    return { category: CATEGORY.FLUSH, tiebreak: packTiebreak(sortedDesc) };
  }

  // ============================================================
  // Bootstrap: build both lookup tables
  // ============================================================
  const nonFlushTable = new Map(); // primeProduct -> packed score
  const flushTable = new Map();    // rankBitmask -> packed score

  function packScore(category, tiebreak) {
    return category * 1_000_000 + tiebreak;
  }

  // Non-flush table: iterate non-decreasing 5-tuples of rank indices 0..12
  // C(17,5) = 6188 tuples; skip 13 all-same-rank tuples (physically impossible).
  // Valid entries: 6175.
  (function buildNonFlush() {
    for (let a = 0; a < 13; a++) {
      for (let b = a; b < 13; b++) {
        for (let c = b; c < 13; c++) {
          for (let d = c; d < 13; d++) {
            for (let e = d; e < 13; e++) {
              if (a === b && b === c && c === d && d === e) continue; // 5 of same rank: impossible
              const ranks = [a, b, c, d, e];
              const primeProduct = PRIMES[a] * PRIMES[b] * PRIMES[c] * PRIMES[d] * PRIMES[e];
              const { category, tiebreak } = classifyRanks(ranks);
              nonFlushTable.set(primeProduct, packScore(category, tiebreak));
            }
          }
        }
      }
    }
  })();

  // Flush table: iterate C(13,5) = 1287 distinct-rank subsets.
  (function buildFlush() {
    for (let a = 0; a < 13; a++) {
      for (let b = a + 1; b < 13; b++) {
        for (let c = b + 1; c < 13; c++) {
          for (let d = c + 1; d < 13; d++) {
            for (let e = d + 1; e < 13; e++) {
              const ranks = [a, b, c, d, e];
              let bitmask = 0;
              for (const r of ranks) bitmask |= (1 << r);
              const { category, tiebreak } = classifyFlushRanks(ranks);
              flushTable.set(bitmask, packScore(category, tiebreak));
            }
          }
        }
      }
    }
  })();

  // ============================================================
  // Runtime evaluation
  // ============================================================
  function evaluate5(cards) {
    // cards: 5 cards as {rank,suit} or 2-char string
    const parsed = cards.map(parseCard);
    const allFlush = parsed.every(c => c.suit === parsed[0].suit);
    if (allFlush) {
      let bitmask = 0;
      for (const c of parsed) bitmask |= (1 << c.rank);
      const s = flushTable.get(bitmask);
      if (s === undefined) throw new Error('flush table miss: ' + parsed.map(cardToString).join(''));
      return s;
    }
    let pp = 1;
    for (const c of parsed) pp *= PRIMES[c.rank];
    const s = nonFlushTable.get(pp);
    if (s === undefined) throw new Error('nonflush table miss: ' + parsed.map(cardToString).join(''));
    return s;
  }

  // 21 5-card subsets of 7 (i.e., drop 2 of 7)
  const SUBSET_INDICES_7 = (function () {
    const idx = [];
    for (let i = 0; i < 7; i++) {
      for (let j = i + 1; j < 7; j++) {
        const subset = [];
        for (let k = 0; k < 7; k++) if (k !== i && k !== j) subset.push(k);
        idx.push(subset);
      }
    }
    return idx;
  })();

  function evaluate7(cards) {
    const parsed = cards.map(parseCard);
    let best = -1;
    for (const subset of SUBSET_INDICES_7) {
      const hand = [
        parsed[subset[0]], parsed[subset[1]], parsed[subset[2]],
        parsed[subset[3]], parsed[subset[4]]
      ];
      const s = evaluate5(hand);
      if (s > best) best = s;
    }
    return best;
  }

  // Evaluate best 5-card score from 5, 6, or 7 cards.
  function evaluateBest(cards) {
    const n = cards.length;
    if (n === 5) return evaluate5(cards);
    if (n === 6) {
      let best = -1;
      for (let i = 0; i < 6; i++) {
        const sub = [];
        for (let k = 0; k < 6; k++) if (k !== i) sub.push(cards[k]);
        const s = evaluate5(sub);
        if (s > best) best = s;
      }
      return best;
    }
    if (n === 7) return evaluate7(cards);
    throw new Error('evaluateBest expects 5/6/7 cards, got ' + n);
  }

  function scoreCategory(score) {
    return Math.floor(score / 1_000_000);
  }

  function scoreTiebreak(score) {
    return score % 1_000_000;
  }

  function describeScore(score) {
    return CATEGORY_NAMES[scoreCategory(score)];
  }

  // ============================================================
  // Self-test (spec section 4.4)
  // ============================================================
  function selfTest() {
    const checks = [];
    const log = (ok, msg) => {
      checks.push({ ok, msg });
      if (typeof console !== 'undefined') {
        console[ok ? 'log' : 'error']('[evaluator] ' + (ok ? 'PASS' : 'FAIL') + ': ' + msg);
      }
    };

    // 1. Checksum: 6175 + 1287 = 7462
    const nf = nonFlushTable.size;
    const fl = flushTable.size;
    log(nf === 6175, `non-flush table size = ${nf} (expected 6175)`);
    log(fl === 1287, `flush table size = ${fl} (expected 1287)`);
    log(nf + fl === 7462, `total classes = ${nf + fl} (expected 7462)`);

    // 2. Wheel regression: A,2,3,4,5 + 2 junk must be a straight (not high card)
    const wheelScore = evaluate7([
      'Ah', '2d', '3c', '4s', '5h', '7c', '8d'
    ]);
    log(scoreCategory(wheelScore) === CATEGORY.STRAIGHT,
       `wheel A-2-3-4-5 is Straight (got ${describeScore(wheelScore)})`);

    // 2b. Royal flush sanity
    const royal = evaluate5(['Ah', 'Kh', 'Qh', 'Jh', 'Th']);
    log(scoreCategory(royal) === CATEGORY.STRAIGHT_FLUSH,
       `AKQJT all hearts is Straight Flush (got ${describeScore(royal)})`);

    // 2c. Quads sanity
    const quads = evaluate7(['Ah', 'Ad', 'Ac', 'As', 'Kh', '2c', '3d']);
    log(scoreCategory(quads) === CATEGORY.QUADS,
       `AAAAK is Quads (got ${describeScore(quads)})`);

    // 3. Deterministic distribution-shape check via bootstrap-table class counts.
    //    Known class counts: HIGH_CARD=1277, PAIR=2860, TWO_PAIR=858, TRIPS=858,
    //    STRAIGHT=10, FLUSH=1277, FULL_HOUSE=156, QUADS=156, STRAIGHT_FLUSH=10
    const classCounts = new Array(9).fill(0);
    for (const score of nonFlushTable.values()) classCounts[scoreCategory(score)]++;
    for (const score of flushTable.values()) classCounts[scoreCategory(score)]++;
    log(classCounts[CATEGORY.STRAIGHT_FLUSH] === 10 && classCounts[CATEGORY.QUADS] === 156,
       `class counts SF=${classCounts[CATEGORY.STRAIGHT_FLUSH]} (exp 10), Quads=${classCounts[CATEGORY.QUADS]} (exp 156)`);
    log(classCounts[CATEGORY.HIGH_CARD] === 1277,
       `HighCard classes=${classCounts[CATEGORY.HIGH_CARD]} (exp 1277)`);
    log(classCounts[CATEGORY.PAIR] === 2860,
       `Pair classes=${classCounts[CATEGORY.PAIR]} (exp 2860)`);
    log(classCounts[CATEGORY.STRAIGHT_FLUSH] < classCounts[CATEGORY.QUADS],
       `SF classes(${classCounts[CATEGORY.STRAIGHT_FLUSH]}) < Quads classes(${classCounts[CATEGORY.QUADS]}) — rarest ordered`);

    // 3b. Sampled frequency check (high-card > pair > two-pair in actual deals)
    const freqCounts = new Array(9).fill(0);
    const allCards = [];
    for (let r = 0; r < 13; r++) for (let su = 0; su < 4; su++) allCards.push(RANK_CHARS[r] + SUIT_CHARS[su]);
    const SAMPLE = 30000;
    for (let i = 0; i < SAMPLE; i++) {
      const hand = [];
      const used = new Set();
      while (hand.length < 5) {
        const idx = Math.floor(Math.random() * 52);
        if (used.has(idx)) continue;
        used.add(idx);
        hand.push(allCards[idx]);
      }
      freqCounts[scoreCategory(evaluate5(hand))]++;
    }
    log(freqCounts[CATEGORY.HIGH_CARD] > freqCounts[CATEGORY.PAIR],
       `deals HighCard(${freqCounts[CATEGORY.HIGH_CARD]}) > Pair(${freqCounts[CATEGORY.PAIR]})`);
    log(freqCounts[CATEGORY.PAIR] > freqCounts[CATEGORY.TWO_PAIR],
       `deals Pair(${freqCounts[CATEGORY.PAIR]}) > TwoPair(${freqCounts[CATEGORY.TWO_PAIR]})`);

    const allPass = checks.every(c => c.ok);
    if (typeof console !== 'undefined') {
      console[allPass ? 'log' : 'error'](
        `[evaluator] Bootstrap ${allPass ? 'OK' : 'FAILED'}: ${nf}+${fl}=${nf + fl} classes, ${checks.filter(c => c.ok).length}/${checks.length} checks passed`
      );
    }
    return { allPass, checks, nf, fl };
  }

  const result = selfTest();

  // ============================================================
  // Public API
  // ============================================================
  global.TexasHoldemEvaluator = {
    evaluate5,
    evaluate7,
    evaluateBest,
    scoreCategory,
    scoreTiebreak,
    describeScore,
    parseCard,
    parseCards,
    cardToString,
    CATEGORY,
    CATEGORY_NAMES,
    PRIMES,
    RANK_CHARS,
    SUIT_CHARS,
    selfTest,
    bootstrapCounts: { nonFlush: nonFlushTable.size, flush: flushTable.size, total: nonFlushTable.size + flushTable.size }
  };

  // CommonJS shim for Node test runner
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = global.TexasHoldemEvaluator;
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
