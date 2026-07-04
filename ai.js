/* ============================================================
 * ai.js — Opponent archetypes, equity engine, decision tree,
 *         adaptive difficulty, exploit layer.
 *
 * Spec sections 5, 6, 7, 8.
 *
 * The equity engine lives here but is consumed by trainer.js
 * via the global `TexasHoldemEquity` export (spec section 5:
 * "One engine, two callers").
 * ============================================================ */

(function (global) {
  'use strict';

  const E = global.TexasHoldemEvaluator;
  if (!E) throw new Error('evaluator.js must load before ai.js');

  // ============================================================
  // Section 6 — Archetypes
  // ============================================================
  const ARCHETYPES = {
    rock:   { name: 'Rock',   vpip: 0.12, pfr: 0.10, threeBet: 0.03, foldTo3Bet: 0.75, ats: 0.25, cbet: 0.55, foldToCbet: 0.50, afq: 0.25, multiplier: 0.6 },
    tag:    { name: 'TAG',    vpip: 0.22, pfr: 0.18, threeBet: 0.07, foldTo3Bet: 0.55, ats: 0.40, cbet: 0.70, foldToCbet: 0.45, afq: 0.45, multiplier: 1.0 },
    lag:    { name: 'LAG',    vpip: 0.32, pfr: 0.26, threeBet: 0.11, foldTo3Bet: 0.40, ats: 0.55, cbet: 0.75, foldToCbet: 0.40, afq: 0.55, multiplier: 1.5 },
    fish:   { name: 'Fish',   vpip: 0.45, pfr: 0.12, threeBet: 0.02, foldTo3Bet: 0.30, ats: 0.30, cbet: 0.35, foldToCbet: 0.20, afq: 0.20, multiplier: 1.3 },
    maniac: { name: 'Maniac', vpip: 0.55, pfr: 0.42, threeBet: 0.16, foldTo3Bet: 0.25, ats: 0.60, cbet: 0.80, foldToCbet: 0.35, afq: 0.65, multiplier: 2.2 }
  };

  // ============================================================
  // Section 6.1 — Chen Score & preflop ranges
  // ============================================================
  // Rank 0..12 → 2..A. Base: A=10, K=8, Q=7, J=6, T..2 = faceValue/2.
  function chenBase(rank) {
    if (rank === 12) return 10; // A
    if (rank === 11) return 8;  // K
    if (rank === 10) return 7;  // Q
    if (rank === 9) return 6;   // J
    return (rank + 2) / 2;      // T..2 = faceValue / 2
  }

  function chenScore(hand) {
    const cards = hand.map(c => typeof c === 'string' ? E.parseCard(c) : c);
    const r1 = cards[0].rank, r2 = cards[1].rank;
    const high = Math.max(r1, r2);
    const low = Math.min(r1, r2);
    const suited = cards[0].suit === cards[1].suit;
    const base = chenBase(high);

    if (r1 === r2) {
      return Math.ceil(Math.max(base * 2, 5));
    }

    const gap = high - low - 1; // ranks strictly between high and low
    const gapPenaltyMap = { 0: 0, 1: 1, 2: 2, 3: 4 };
    const gapPenalty = gap in gapPenaltyMap ? gapPenaltyMap[gap] : 5;

    let score = base - gapPenalty;
    if (suited) score += 2;
    if (gap <= 1 && high <= 9) score += 1; // straight bonus, high <= J
    return Math.ceil(score);
  }

  // Generate all 169 starting-hand types, sorted by chenScore desc
  // (tiebreak: suited > offsuit, then high card).
  const ALL_169_HANDS = (function () {
    const hands = [];
    for (let hi = 12; hi >= 0; hi--) {
      for (let lo = hi; lo >= 0; lo--) {
        const highChar = E.RANK_CHARS[hi];
        const lowChar = E.RANK_CHARS[lo];
        if (hi === lo) {
          // Pair
          hands.push({ label: highChar + lowChar, type: 'pair', high: hi, low: lo, suited: false, score: chenScore([highChar + 'h', lowChar + 'h']) });
        } else {
          // Suited
          hands.push({ label: highChar + lowChar + 's', type: 'suited', high: hi, low: lo, suited: true, score: chenScore([highChar + 'h', lowChar + 'h']) });
          // Offsuit
          hands.push({ label: highChar + lowChar + 'o', type: 'offsuit', high: hi, low: lo, suited: false, score: chenScore([highChar + 'h', lowChar + 'd']) });
        }
      }
    }
    // Sort: score desc, then suited above offsuit, then high card desc
    hands.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.suited !== b.suited) return a.suited ? -1 : 1;
      if (a.high !== b.high) return b.high - a.high;
      return b.low - a.low;
    });
    return hands;
  })();

  // Baseline open % by position (6-max cash, 100bb, GTO-ish reference)
  const POSITION_BASELINES = {
    UTG: 0.16, HJ: 0.20, CO: 0.26, BTN: 0.42, SB: 0.38
  };

  function openingRange(position, archetypeKey) {
    const arch = ARCHETYPES[archetypeKey];
    if (!arch) return [];
    const baseline = POSITION_BASELINES[position];
    if (!baseline) return [];
    const pct = Math.min(1.0, baseline * arch.multiplier);
    const count = Math.max(1, Math.round(pct * 169));
    return ALL_169_HANDS.slice(0, count);
  }

  // 3-bet range: top archetype.threeBet% of all 169 hands (a tight value-heavy range)
  function threeBetRange(archetypeKey) {
    const arch = ARCHETYPES[archetypeKey];
    if (!arch) return [];
    const count = Math.max(1, Math.round(arch.threeBet * 169));
    return ALL_169_HANDS.slice(0, count);
  }

  // Match a 2-card hand against a range of {label, suited, high, low} entries.
  function handInRange(hand, range) {
    if (range.length === 0) return false;
    const cards = hand.map(c => typeof c === 'string' ? E.parseCard(c) : c);
    const r1 = cards[0].rank, r2 = cards[1].rank;
    const high = Math.max(r1, r2), low = Math.min(r1, r2);
    const suited = cards[0].suit === cards[1].suit;
    for (const h of range) {
      if (h.high === high && h.low === low) {
        if (h.high === h.low) return true; // pair
        if (h.suited === suited) return true;
      }
    }
    return false;
  }

  // ============================================================
  // Section 5 — Equity engine (shared with trainer.js)
  // ============================================================
  function estimateEquity(heroCards, communityCards, numActiveOpponents, numSims) {
    const heroParsed = heroCards.map(c => typeof c === 'string' ? E.parseCard(c) : c);
    const communityParsed = communityCards.map(c => typeof c === 'string' ? E.parseCard(c) : c);

    const usedKeys = new Set();
    for (const c of heroParsed) usedKeys.add(c.rank * 4 + c.suit);
    for (const c of communityParsed) usedKeys.add(c.rank * 4 + c.suit);

    // Build remaining deck (as packed rank*4+suit integers, expanded to {rank,suit} for evaluate7)
    const deck = [];
    for (let r = 0; r < 13; r++) {
      for (let su = 0; su < 4; su++) {
        const key = r * 4 + su;
        if (!usedKeys.has(key)) deck.push({ rank: r, suit: su });
      }
    }

    const boardNeeded = 5 - communityParsed.length;
    const cardsNeeded = boardNeeded + 2 * numActiveOpponents;
    if (deck.length < cardsNeeded) {
      // Shouldn't happen in legal states; reduce sims gracefully
      numSims = Math.min(numSims, deck.length);
    }

    let wins = 0, ties = 0;
    const baseBoard = communityParsed.slice();
    const heroHandAndBoard = heroParsed.concat(baseBoard); // will be extended with completion cards

    for (let sim = 0; sim < numSims; sim++) {
      // Partial Fisher-Yates: shuffle first cardsNeeded of deck in place
      for (let i = 0; i < cardsNeeded; i++) {
        const j = i + Math.floor(Math.random() * (deck.length - i));
        const tmp = deck[i]; deck[i] = deck[j]; deck[j] = tmp;
      }

      // Build board
      const board = baseBoard.slice();
      for (let i = 0; i < boardNeeded; i++) board.push(deck[i]);

      // Hero score
      const heroCardsFull = heroParsed.concat(board);
      const heroScore = E.evaluate7(heroCardsFull);

      // Opponent scores
      let bestOpp = -1;
      for (let opp = 0; opp < numActiveOpponents; opp++) {
        const oppStartIdx = boardNeeded + opp * 2;
        const oppHand = [deck[oppStartIdx], deck[oppStartIdx + 1]].concat(board);
        const oppScore = E.evaluate7(oppHand);
        if (oppScore > bestOpp) bestOpp = oppScore;
      }

      if (heroScore > bestOpp) wins++;
      else if (heroScore === bestOpp) ties++;
    }

    return (wins + 0.5 * ties) / numSims;
  }

  // Expose equity engine for trainer.js (spec section 5: one engine, two callers)
  global.TexasHoldemEquity = { estimateEquity };

  // ============================================================
  // Section 8 — Exploit layer
  // ============================================================
  // heroHud: { vpipCount, pfrCount, hands, threeBet:{...}, foldTo3Bet:{...}, cbet:{...}, foldToCbet:{...}, ... }
  // Returns adjusted frequencies to override archetype defaults (post-exploit).
  function computeHeroHudStats(heroHud) {
    if (!heroHud || heroHud.hands < 20) return null; // sample gate
    const vpip = heroHud.vpipCount / Math.max(1, heroHud.hands);
    const pfr = heroHud.pfrCount / Math.max(1, heroHud.hands);
    const foldTo3Bet = heroHud.foldTo3Bet.opportunities >= 15
      ? heroHud.foldTo3Bet.count / heroHud.foldTo3Bet.opportunities : null;
    const foldToCbet = heroHud.foldToCbet.opportunities >= 10
      ? heroHud.foldToCbet.count / heroHud.foldToCbet.opportunities : null;
    const ats = heroHud.threeBet ? null : null; // ATS tracked elsewhere if needed
    return { vpip, pfr, foldTo3Bet, foldToCbet, hands: heroHud.hands };
  }

  function applyExploitAdjustments(arch, exploitWeight, heroStats) {
    // Returns adjusted { cbet, foldToCbet, threeBetBluff } frequencies.
    const adjusted = {
      cbet: arch.cbet,
      foldToCbet: arch.foldToCbet,
      threeBetBluff: Math.max(0, arch.threeBet - 0.04), // baseline 3-bet bluff portion
      blindDefendBonus: 0
    };
    if (exploitWeight <= 0 || !heroStats) return adjusted;

    // hero.foldTo3Bet > 0.70 → AI 3-bet-bluff frequency += 0.15 * exploitWeight
    if (heroStats.foldTo3Bet !== null && heroStats.foldTo3Bet > 0.70) {
      adjusted.threeBetBluff += 0.15 * exploitWeight;
    }
    // hero.foldTo3Bet < 0.50 → AI 3-bet-bluff frequency -= 0.10 * exploitWeight
    if (heroStats.foldTo3Bet !== null && heroStats.foldTo3Bet < 0.50) {
      adjusted.threeBetBluff = Math.max(0, adjusted.threeBetBluff - 0.10 * exploitWeight);
    }
    // hero.foldToCbet > 0.65 → AI flop c-bet frequency → lerp(arch.cbet, 0.90, exploitWeight)
    if (heroStats.foldToCbet !== null && heroStats.foldToCbet > 0.65) {
      adjusted.cbet = lerp(arch.cbet, 0.90, exploitWeight);
    }
    // hero.foldToCbet < 0.35 → AI c-bet bluff frequency → lerp(arch.cbet, arch.cbet*0.4, exploitWeight)
    if (heroStats.foldToCbet !== null && heroStats.foldToCbet < 0.35) {
      adjusted.cbet = lerp(arch.cbet, arch.cbet * 0.4, exploitWeight);
    }
    // (hero.VPIP - hero.PFR) > 10pp → AI value-bets thinner, bluffs less vs hero on later streets
    // (encoded as a flag for the decision tree; not a frequency override here)
    adjusted.valueBetThinner = (heroStats.vpip - heroStats.pfr) > 0.10;

    return adjusted;
  }

  function lerp(a, b, t) { return a + (b - a) * t; }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  // ============================================================
  // Section 6.2 — Postflop decision tree
  // ============================================================
  // args: { archetype, difficulty, holeCards, communityCards, pot, toCall,
  //         street, heroHud, activeOpponentCount, facingBet, facingRaise,
  //         isAggressorPreflop (we raised preflop), facing3Bet }
  function aiDecide(args) {
    const arch = ARCHETYPES[args.archetype];
    if (!arch) return { action: 'fold', amount: 0 };

    const numOpps = Math.max(1, args.activeOpponentCount || 1);
    // Equity (spec section 5: 400 sims for AI real-time)
    const equity = estimateEquity(args.holeCards, args.communityCards, numOpps, 400);
    const potOdds = args.toCall > 0 ? args.toCall / (args.pot + args.toCall) : 0;

    // Noise (execution imperfection, biggest at low difficulty)
    const noise = (1 - args.difficulty) * 0.18;
    const effective = clamp(equity + (Math.random() * 2 - 1) * noise, 0, 1);

    // Exploit weight
    const exploitWeight = clamp((args.difficulty - 0.6) / 0.4, 0, 1);
    const heroStats = computeHeroHudStats(args.heroHud);
    const adjusted = applyExploitAdjustments(arch, exploitWeight, heroStats);

    const street = args.street; // 'preflop', 'flop', 'turn', 'river'

    if (street === 'preflop') {
      return decidePreflop(args, arch, adjusted, equity, effective);
    }
    return decidePostflop(args, arch, adjusted, equity, effective, potOdds, exploitWeight);
  }

  function decidePreflop(args, arch, adjusted, equity, effective) {
    const hand = args.holeCards;
    const range = openingRange(args.position || 'UTG', args.archetype);
    const inRange = handInRange(hand, range);

    // Fish: split range into PFR (raise) and VPIP-PFR (limp/call)
    let inPfrRange = false;
    if (args.archetype === 'fish') {
      // Top PFR% slice raises
      const pfrCount = Math.max(1, Math.round(arch.pfr * 169));
      const pfrRange = ALL_169_HANDS.slice(0, pfrCount);
      inPfrRange = handInRange(hand, pfrRange);
    } else {
      inPfrRange = inRange; // non-Fish: open = raise
    }

    // Facing a raise
    if (args.facingRaise) {
      // Facing a 3-bet
      if (args.facing3Bet) {
        const foldProb = arch.foldTo3Bet;
        // Strong hand: call/raise
        if (effective > 0.55) {
          // Re-raise (4-bet) with strongest hands
          if (effective > 0.65 && Math.random() < arch.afq) {
            return { action: 'raise', amount: raiseSize(args.pot, args.toCall, arch, 'value') };
          }
          return { action: 'call', amount: args.toCall };
        }
        if (Math.random() < foldProb) return { action: 'fold', amount: 0 };
        return { action: 'call', amount: args.toCall };
      }
      // Facing initial raise (we have option to 3-bet, call, or fold)
      const tbr = threeBetRange(args.archetype);
      const inThreeBet = handInRange(hand, tbr);
      // Add exploit-driven 3-bet bluffs
      const bluffRoll = Math.random();
      const isBluff3bet = adjusted.threeBetBluff > 0 && inRange && bluffRoll < adjusted.threeBetBluff;
      if (inThreeBet || isBluff3bet) {
        return { action: 'raise', amount: raiseSize(args.pot, args.toCall, arch, '3bet') };
      }
      if (inRange) {
        return { action: 'call', amount: args.toCall };
      }
      // Blinds defend wider vs late-position opens (ATS exploit)
      if ((args.position === 'SB' || args.position === 'BB') && effective > 0.40) {
        return { action: 'call', amount: args.toCall };
      }
      return { action: 'fold', amount: 0 };
    }

    // Not facing a raise: open or fold
    if (inPfrRange) {
      return { action: 'raise', amount: raiseSize(args.pot, args.toCall || 0, arch, 'open') };
    }
    if (args.archetype === 'fish' && inRange) {
      // Limp
      return { action: 'call', amount: args.toCall };
    }
    // Blinds: check option
    if ((args.position === 'SB' || args.position === 'BB') && args.toCall === 0) {
      return { action: 'check', amount: 0 };
    }
    return { action: 'fold', amount: 0 };
  }

  function decidePostflop(args, arch, adjusted, equity, effective, potOdds, exploitWeight) {
    const isAggressor = !!args.isAggressorPreflop;
    const facingBet = args.toCall > 0;

    if (!facingBet) {
      // Checked to us
      // C-bet if we were the preflop aggressor
      if (isAggressor && args.street === 'flop') {
        const cbetFreq = adjusted.cbet;
        if (Math.random() < cbetFreq) {
          return { action: 'raise', amount: betSize(args.pot, arch, 'cbet') };
        }
        return { action: 'check', amount: 0 };
      }
      // Turn/river or non-aggressor: bet for value or bluff based on AFq
      const bluffRoll = Math.random();
      const valueBet = effective > 0.62 && Math.random() < arch.afq;
      const bluffBet = effective < 0.40 && bluffRoll < (arch.afq * 0.3 * (1 - (adjusted.valueBetThinner ? 0.5 : 0)));
      if (valueBet) {
        return { action: 'raise', amount: betSize(args.pot, arch, 'value') };
      }
      if (bluffBet) {
        return { action: 'raise', amount: betSize(args.pot, arch, 'bluff') };
      }
      return { action: 'check', amount: 0 };
    }

    // Facing a bet
    // Fold-to-c-bet logic: if facing a c-bet, fold weakest hands
    const callEv = effective * (args.pot + args.toCall) - args.toCall;
    const foldToCbetFreq = adjusted.foldToCbet;
    const isFacingCbet = !!args.facingCbet;

    // Strong hand: raise
    if (effective > 0.70 && Math.random() < arch.afq) {
      return { action: 'raise', amount: raiseSize(args.pot, args.toCall, arch, 'value') };
    }
    // Medium-strong: call
    if (effective > potOdds + 0.05) {
      // Apply fold-to-cbet: if weak-ish and facing c-bet, fold more
      if (isFacingCbet && effective < 0.50 && Math.random() < foldToCbetFreq) {
        return { action: 'fold', amount: 0 };
      }
      return { action: 'call', amount: args.toCall };
    }
    // Marginal: fold unless archetype is Fish/calling-station
    if (arch.vpip > 0.40 && Math.random() < 0.4) {
      return { action: 'call', amount: args.toCall };
    }
    return { action: 'fold', amount: 0 };
  }

  // Bet sizing tiers (spec section 6.2: 33%/66%/100%/125% pot, by AFq)
  function betSize(pot, arch, kind) {
    const tiers = {
      rock:   { cbet: 0.33, value: 0.66, bluff: 0.33 },
      tag:    { cbet: 0.66, value: 0.66, bluff: 0.33 },
      lag:    { cbet: 0.66, value: 1.00, bluff: 0.66 },
      fish:   { cbet: 0.33, value: 0.33, bluff: 0.33 },
      maniac: { cbet: 1.00, value: 1.25, bluff: 1.00 }
    };
    const t = tiers[arch.name.toLowerCase()] || tiers.tag;
    const frac = t[kind] || 0.66;
    return Math.max(20, Math.round(pot * frac));
  }

  function raiseSize(pot, toCall, arch, kind) {
    // Returns total bet target (currentBet after raise). For 3-bet: 3x the open.
    if (kind === '3bet') {
      return Math.max(60, Math.round((toCall * 3) + (pot - toCall)));
    }
    if (kind === 'open') {
      return Math.max(40, Math.round(pot * 0.5 + 20)); // standard 2.5x BB open
    }
    // value raise: pot-sized raise (pot + 2*toCall)
    return Math.max(toCall * 2, Math.round(pot + toCall * 2));
  }

  // ============================================================
  // Section 6.3 — AI think delay
  // ============================================================
  function thinkDelayMs(difficulty) {
    // 400-900ms at low, 600-1400ms at high (linearly interpolated)
    const lo = 400 + 200 * difficulty;
    const hi = 900 + 500 * difficulty;
    return Math.round(lo + Math.random() * (hi - lo));
  }

  // ============================================================
  // Section 7 — Adaptive Difficulty Engine
  // ============================================================
  // EV-loss thresholds (bb/100). Tuned so a competent player stays roughly flat.
  const EV_LOSS_LOW = 5.0;   // bb/100 — below this, player is outplaying → increase
  const EV_LOSS_HIGH = 25.0; // bb/100 — above this, player is struggling → decrease
  const WIN_RATE_DAMPER = 0.35; // if win-rate < this over window, skip increase

  // evLossHistory: array of { evLoss, bbAmount, ts }
  // winRateHistory: array of { won, ts }
  function updateDifficulty(difficulty, evLossHistory, winRateHistory) {
    // Rolling 20-decision window; most recent 10 weighted 2×
    const recent = evLossHistory.slice(-20);
    if (recent.length < 5) return difficulty; // not enough data yet

    const older = recent.slice(0, Math.max(0, recent.length - 10));
    const newer = recent.slice(Math.max(0, recent.length - 10));
    const weighted = [...older, ...newer, ...newer]; // 2× weight on recent 10
    const avgBb100 = weighted.reduce((s, e) => s + (e.bb100 || 0), 0) / Math.max(1, weighted.length);

    // Win-rate over last 30 hands
    const recentWinrate = winRateHistory.slice(-30);
    const winRate = recentWinrate.length > 0
      ? recentWinrate.filter(w => w.won).length / recentWinrate.length
      : 0.5;

    let newDifficulty = difficulty;
    if (avgBb100 < EV_LOSS_LOW) {
      // Player outplaying → increase, unless win-rate is poor (damper)
      if (winRate >= WIN_RATE_DAMPER) {
        newDifficulty = clamp(difficulty + 0.05, 0, 1);
      }
    } else if (avgBb100 > EV_LOSS_HIGH) {
      newDifficulty = clamp(difficulty - 0.05, 0, 1);
    }
    return newDifficulty;
  }

  // ============================================================
  // Public API
  // ============================================================
  global.TexasHoldemAI = {
    ARCHETYPES,
    chenScore,
    ALL_169_HANDS,
    POSITION_BASELINES,
    openingRange,
    threeBetRange,
    handInRange,
    estimateEquity,
    aiDecide,
    thinkDelayMs,
    updateDifficulty,
    applyExploitAdjustments,
    computeHeroHudStats,
    betSize,
    raiseSize,
    EV_LOSS_LOW,
    EV_LOSS_HIGH,
    WIN_RATE_DAMPER
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = global.TexasHoldemAI;
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
