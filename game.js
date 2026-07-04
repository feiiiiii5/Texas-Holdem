/* ============================================================
 * game.js — Texas Hold'em state machine, deck, betting, side pots
 *
 * Spec sections 3, 10, 12.
 * Pure state module — no DOM, no AI, no rendering. UI calls
 * applyAction(); AI calls aiDecide() then applyAction().
 *
 * State machine:
 *   IDLE → DEAL → PRE_FLOP_BETTING → FLOP_DEAL → FLOP_BETTING
 *        → TURN_DEAL → TURN_BETTING → RIVER_DEAL → RIVER_BETTING
 *        → SHOWDOWN → HAND_CLEANUP → DEAL (next) | GAME_OVER
 * ============================================================ */

(function (global) {
  'use strict';

  const PHASE = {
    IDLE: 'IDLE',
    DEAL: 'DEAL',
    PRE_FLOP_BETTING: 'PRE_FLOP_BETTING',
    FLOP_DEAL: 'FLOP_DEAL',
    FLOP_BETTING: 'FLOP_BETTING',
    TURN_DEAL: 'TURN_DEAL',
    TURN_BETTING: 'TURN_BETTING',
    RIVER_DEAL: 'RIVER_DEAL',
    RIVER_BETTING: 'RIVER_BETTING',
    SHOWDOWN: 'SHOWDOWN',
    HAND_CLEANUP: 'HAND_CLEANUP',
    GAME_OVER: 'GAME_OVER'
  };

  const ACTION = {
    FOLD: 'fold',
    CHECK: 'check',
    CALL: 'call',
    RAISE: 'raise',
    ALL_IN: 'allin'
  };

  // 6-max position labels indexed clockwise from button:
  // 0=BTN, 1=SB, 2=BB, 3=UTG, 4=HJ, 5=CO
  const POSITION_LABELS = {
    2: ['BTN', 'BB'],            // heads-up: BTN is small blind
    3: ['BTN', 'SB', 'BB'],
    4: ['BTN', 'SB', 'BB', 'UTG'],
    5: ['BTN', 'SB', 'BB', 'UTG', 'HJ'],
    6: ['BTN', 'SB', 'BB', 'UTG', 'HJ', 'CO']
  };

  // Blind schedule: 10/20 doubling every 10 hands, capped at 160/320.
  const BLIND_SCHEDULE = [
    { small: 10, big: 20 },
    { small: 20, big: 40 },
    { small: 40, big: 80 },
    { small: 80, big: 160 },
    { small: 160, big: 320 }
  ];
  const HANDS_PER_LEVEL = 10;

  const RANK_CHARS = '23456789TJQKA';
  const SUIT_CHARS = 'hdcs';

  // ============================================================
  // Deck
  // ============================================================
  function createDeck() {
    const deck = [];
    for (let r = 0; r < 13; r++) {
      for (let su = 0; su < 4; su++) {
        deck.push(RANK_CHARS[r] + SUIT_CHARS[su]);
      }
    }
    return deck;
  }

  // Fisher-Yates with optional seed (for reproducibility in tests)
  function shuffleInPlace(arr, rng) {
    const r = rng || Math.random;
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  // ============================================================
  // State creation
  // ============================================================
  function defaultConfig() {
    return {
      numAI: 3,           // 2-4
      startingChips: 1000,
      startingBlinds: { small: 10, big: 20 },
      archetypes: null,   // null = random per seat; array of length numAI otherwise
      heroName: 'You'
    };
  }

  function createGame(userConfig) {
    const cfg = Object.assign(defaultConfig(), userConfig || {});
    const numAI = Math.max(2, Math.min(4, cfg.numAI | 0));
    const totalPlayers = 1 + numAI;

    const players = [];
    // Hero at index 0
    players.push({
      id: 'hero',
      name: cfg.heroName,
      isHero: true,
      isAI: false,
      archetype: null,
      chips: cfg.startingChips,
      holeCards: [],
      totalContribution: 0,
      currentBet: 0,
      folded: false,
      allIn: false,
      hasActedThisStreet: false,
      lastAction: null,
      position: null,
      seatIndex: 0
    });
    // AI seats
    const archetypesPool = ['rock', 'tag', 'lag', 'fish', 'maniac'];
    const assignedArchetypes = cfg.archetypes
      ? cfg.archetypes.slice(0, numAI)
      : shuffleInPlace([...archetypesPool]).slice(0, numAI);
    const archetypeNames = { rock: 'Rock', tag: 'TAG', lag: 'LAG', fish: 'Fish', maniac: 'Maniac' };
    for (let i = 0; i < numAI; i++) {
      const arch = assignedArchetypes[i] || 'tag';
      players.push({
        id: 'ai-' + i,
        name: archetypeNames[arch] || ('AI ' + (i + 1)),
        isHero: false,
        isAI: true,
        archetype: arch,
        chips: cfg.startingChips,
        holeCards: [],
        totalContribution: 0,
        currentBet: 0,
        folded: false,
        allIn: false,
        hasActedThisStreet: false,
        lastAction: null,
        position: null,
        seatIndex: i + 1
      });
    }

    return {
      version: 2,
      config: cfg,
      players,
      deck: [],
      communityCards: [],
      burnedCards: [],
      pot: 0,
      phase: PHASE.IDLE,
      handCount: 0,
      blindLevel: 0,
      difficulty: 0.45,
      button: totalPlayers - 1, // will rotate to 0 on first deal
      currentBet: 0,
      lastRaiserId: null,
      minRaise: 20,
      waitingForPlayerId: null,
      handHistory: [],         // log of { hand, street, ts, playerId, action, amount, potAfter }
      currentHandLog: [],      // detailed log for current hand (for replayer)
      evLossHistory: [],
      winRateHistory: [],
      hud: createEmptyHud(players),
      decisionLog: [],
      rangeTracking: { UTG: { opens: 0, opportunities: 0 }, HJ: { opens: 0, opportunities: 0 }, CO: { opens: 0, opportunities: 0 }, BTN: { opens: 0, opportunities: 0 }, SB: { opens: 0, opportunities: 0 } },
      sidePots: [],
      showdownResults: null,
      bustedOrder: [],          // [{ id, name, handNumber, ts }] — earliest-busted first
      message: null
    };
  }

  function createEmptyHud(players) {
    const hud = {};
    for (const p of players) {
      hud[p.id] = {
        hands: 0,
        vpipCount: 0,
        pfrCount: 0,
        threeBet: { opportunities: 0, count: 0 },
        foldTo3Bet: { opportunities: 0, count: 0 },
        cbet: { opportunities: 0, count: 0 },
        foldToCbet: { opportunities: 0, count: 0 },
        aggressiveActions: 0,
        callActions: 0,
        checkActions: 0,
        // For tracking 3-bet/fold-to-3-bet opportunities within a hand
        _facedRaise: false,
        _raisedThisStreet: false,
        _openedThisHand: false,
        _faced3Bet: false
      };
    }
    return hud;
  }

  // ============================================================
  // Blind schedule
  // ============================================================
  function currentBlinds(state) {
    const level = Math.min(state.blindLevel, BLIND_SCHEDULE.length - 1);
    return BLIND_SCHEDULE[level];
  }

  function maybeAdvanceBlindLevel(state) {
    const newLevel = Math.floor(state.handCount / HANDS_PER_LEVEL);
    state.blindLevel = Math.min(newLevel, BLIND_SCHEDULE.length - 1);
  }

  // ============================================================
  // Position assignment
  // ============================================================
  function assignPositions(state) {
    const n = state.players.length;
    const labels = POSITION_LABELS[n] || POSITION_LABELS[6];
    // Button is at index state.button; positions are assigned clockwise from button.
    for (let i = 0; i < n; i++) {
      const seatIdx = (state.button + i) % n;
      state.players[seatIdx].position = labels[i];
    }
  }

  // First-to-act preflop (after BB). For heads-up, BTN/SB acts first.
  function firstToActPreflop(state) {
    const n = state.players.length;
    if (n === 2) return state.button; // heads-up: button/SB acts first preflop
    return (state.button + 3) % n;    // UTG (left of BB)
  }

  // First-to-act postflop: left of button (SB if still in).
  function firstToActPostflop(state) {
    return (state.button + 1) % state.players.length;
  }

  // ============================================================
  // Hand lifecycle: deal
  // ============================================================
  function dealHand(state) {
    // Guard: if only one (or zero) players have chips, the tournament is over.
    // Without this, blind-post + first-to-act logic below would prompt a
    // busted player or a single player to act against themselves.
    const playersWithChips = state.players.filter(p => p.chips > 0);
    if (playersWithChips.length <= 1) {
      state.phase = PHASE.GAME_OVER;
      state.waitingForPlayerId = null;
      return;
    }

    // Reset hand state
    state.handCount++;
    maybeAdvanceBlindLevel(state);
    state.button = (state.button + 1) % state.players.length;
    state.deck = shuffleInPlace(createDeck());
    state.communityCards = [];
    state.burnedCards = [];
    state.pot = 0;
    state.currentBet = 0;
    state.lastRaiserId = null;
    state.sidePots = [];
    state.showdownResults = null;
    state.currentHandLog = [];
    state.message = null;

    // Reset per-player per-hand state
    for (const p of state.players) {
      p.holeCards = [];
      p.totalContribution = 0;
      p.currentBet = 0;
      p.folded = false;
      p.allIn = false;
      p.hasActedThisStreet = false;
      p.lastAction = null;
      // Skip busted players
      if (p.chips <= 0) p.folded = true;
    }

    assignPositions(state);

    // Post blinds
    const blinds = currentBlinds(state);
    const sbIdx = (state.button + 1) % state.players.length;
    const bbIdx = (state.button + 2) % state.players.length;
    postBlind(state, state.players[sbIdx], blinds.small);
    postBlind(state, state.players[bbIdx], blinds.big);
    state.currentBet = blinds.big;
    state.minRaise = blinds.big;

    // Increment hand count for non-busted players
    for (const p of state.players) {
      if (p.chips > 0 || p.totalContribution > 0) {
        state.hud[p.id].hands++;
        // Reset per-hand HUD flags
        state.hud[p.id]._facedRaise = false;
        state.hud[p.id]._raisedThisStreet = false;
        state.hud[p.id]._openedThisHand = false;
        state.hud[p.id]._faced3Bet = false;
      }
    }

    // Deal 2 hole cards to each non-busted player, two passes (standard deal)
    const dealOrder = [];
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 1; i <= state.players.length; i++) {
        const idx = (state.button + i) % state.players.length;
        const p = state.players[idx];
        if (p.folded) continue;
        p.holeCards.push(state.deck.pop());
        dealOrder.push(p.id);
      }
    }

    state.phase = PHASE.PRE_FLOP_BETTING;
    // Assign to nominal first-to-act, then advance past any busted (auto-folded) seats.
    // Without this, waitingForPlayerId can point at a folded player and the AI loop
    // wedges with "not your turn" on every applyAction call.
    state.waitingForPlayerId = state.players[firstToActPreflop(state)].id;
    const firstActive = getNextToAct(state);
    state.waitingForPlayerId = firstActive ? firstActive.id : null;
    logHandEvent(state, { street: 'preflop', type: 'deal', dealOrder });
  }

  function postBlind(state, player, amount) {
    const actual = Math.min(amount, player.chips);
    player.chips -= actual;
    player.totalContribution += actual;
    player.currentBet = actual;
    if (player.chips === 0) player.allIn = true;
  }

  // ============================================================
  // Action application
  // ============================================================
  function getActivePlayers(state) {
    return state.players.filter(p => !p.folded);
  }

  function getPlayersWhoCanAct(state) {
    return state.players.filter(p => !p.folded && !p.allIn);
  }

  function getNextToAct(state) {
    const n = state.players.length;
    if (!state.waitingForPlayerId) return null;
    // Find current index
    const startIdx = state.players.findIndex(p => p.id === state.waitingForPlayerId);
    if (startIdx < 0) return null;
    for (let i = 0; i < n; i++) {
      const idx = (startIdx + i) % n;
      const p = state.players[idx];
      if (!p.folded && !p.allIn) return p;
    }
    return null;
  }

  function getLegalActions(state, playerId) {
    const p = state.players.find(pl => pl.id === playerId);
    if (!p || p.folded || p.allIn) return [];
    if (state.waitingForPlayerId !== playerId) return [];

    const toCall = state.currentBet - p.currentBet;
    const actions = [];
    if (toCall === 0) {
      actions.push(ACTION.CHECK);
    } else {
      actions.push(ACTION.FOLD);
      actions.push(ACTION.CALL);
    }
    // Raise: must be at least minRaise above current bet
    const minRaiseTotal = state.currentBet + state.minRaise;
    if (p.chips > toCall && p.chips >= minRaiseTotal - p.currentBet) {
      actions.push(ACTION.RAISE);
    }
    if (p.chips > 0) actions.push(ACTION.ALL_IN);
    return actions;
  }

  function getBettingProgress(state, playerId) {
    const p = state.players.find(pl => pl.id === playerId);
    if (!p) return { currentBet: 0, toCall: 0, minRaise: 0, maxRaise: 0, pot: 0 };
    const toCall = Math.max(0, state.currentBet - p.currentBet);
    const minRaiseTotal = state.currentBet + state.minRaise;
    const minRaiseIncrement = minRaiseTotal - p.currentBet;
    return {
      currentBet: state.currentBet,
      toCall,
      minRaise: minRaiseIncrement,
      maxRaise: p.chips,
      // state.pot is never incremented (legacy field); compute live pot from
      // each player's totalContribution so pot-odds and quick-raise sizing
      // reflect the actual money in the middle.
      pot: totalPot(state)
    };
  }

  function applyAction(state, playerId, action, amount) {
    const p = state.players.find(pl => pl.id === playerId);
    if (!p) return { ok: false, error: 'unknown player' };
    if (state.waitingForPlayerId !== playerId) return { ok: false, error: 'not your turn' };
    if (p.folded || p.allIn) return { ok: false, error: 'player cannot act' };

    const events = [];
    const toCall = state.currentBet - p.currentBet;
    const blinds = currentBlinds(state);

    if (action === ACTION.FOLD) {
      if (toCall === 0) return { ok: false, error: 'cannot fold when check is free' };
      p.folded = true;
      p.lastAction = ACTION.FOLD;
      p.hasActedThisStreet = true;
      events.push({ type: 'fold', playerId });
      logAction(state, { playerId, action, amount: 0, street: streetName(state.phase) });
    } else if (action === ACTION.CHECK) {
      if (toCall !== 0) return { ok: false, error: 'cannot check, must call or fold' };
      p.lastAction = ACTION.CHECK;
      p.hasActedThisStreet = true;
      // HUD: track check
      state.hud[p.id].checkActions++;
      events.push({ type: 'check', playerId });
      logAction(state, { playerId, action, amount: 0, street: streetName(state.phase) });
    } else if (action === ACTION.CALL) {
      const callAmt = Math.min(toCall, p.chips);
      p.chips -= callAmt;
      p.totalContribution += callAmt;
      p.currentBet += callAmt;
      if (p.chips === 0) p.allIn = true;
      p.lastAction = ACTION.CALL;
      p.hasActedThisStreet = true;
      state.hud[p.id].callActions++;
      // VPIP: voluntary put $ in pot preflop (call counts)
      if (state.phase === PHASE.PRE_FLOP_BETTING) {
        state.hud[p.id].vpipCount++;
        if (state.hud[p.id]._facedRaise) {
          // Called a raise preflop (but didn't 3-bet)
        }
      }
      events.push({ type: 'call', playerId, amount: callAmt });
      logAction(state, { playerId, action, amount: callAmt, street: streetName(state.phase) });
    } else if (action === ACTION.RAISE) {
      // amount = total bet target (player's currentBet after the raise)
      const minRaiseTotal = state.currentBet + state.minRaise;
      const maxRaiseTotal = p.currentBet + p.chips;
      if (amount == null) return { ok: false, error: 'raise requires amount' };
      let target = Math.max(minRaiseTotal, Math.min(amount, maxRaiseTotal));
      const increment = target - p.currentBet;
      if (increment > p.chips) return { ok: false, error: 'insufficient chips' };
      p.chips -= increment;
      p.totalContribution += increment;
      p.currentBet = target;
      if (p.chips === 0) p.allIn = true;

      // Track raise size for min-raise next time
      const raiseDelta = target - state.currentBet;
      if (raiseDelta >= state.minRaise) {
        state.minRaise = raiseDelta;
      }
      const newCurrentBet = target;
      const wasFacingRaise = state.currentBet > blinds.big || state.phase !== PHASE.PRE_FLOP_BETTING;
      state.currentBet = newCurrentBet;
      state.lastRaiserId = p.id;
      p.lastAction = ACTION.RAISE;
      p.hasActedThisStreet = true;
      // After a raise, others must re-act
      for (const op of state.players) {
        if (op.id !== p.id && !op.folded && !op.allIn) op.hasActedThisStreet = false;
      }
      // HUD: aggressive action
      state.hud[p.id].aggressiveActions++;

      // Preflop HUD tracking
      if (state.phase === PHASE.PRE_FLOP_BETTING) {
        if (!state.hud[p.id]._facedRaise) {
          // First to raise = opened
          if (!state.hud[p.id]._openedThisHand) {
            state.hud[p.id].pfrCount++;
            state.hud[p.id].vpipCount++;
            state.hud[p.id]._openedThisHand = true;
            // Range tracking (opportunities tracked on deal)
            if (state.rangeTracking[p.position]) {
              state.rangeTracking[p.position].opens++;
            }
          }
        } else {
          // Facing a raise = 3-bet (or 4-bet, but we treat any re-raise as "3bet" stat)
          state.hud[p.id].threeBet.count++;
          state.hud[p.id].vpipCount++;
          // Mark all other non-folded players as facing 3-bet
          for (const op of state.players) {
            if (op.id !== p.id && !op.folded) {
              state.hud[op.id]._faced3Bet = true;
              state.hud[op.id].foldTo3Bet.opportunities++;
              state.hud[op.id].threeBet.opportunities++;
            }
          }
        }
      }

      events.push({ type: 'raise', playerId, amount: increment, totalBet: target });
      logAction(state, { playerId, action: 'raise', amount: increment, totalBet: target, street: streetName(state.phase) });
    } else if (action === ACTION.ALL_IN) {
      const allInAmount = p.chips;
      const newBet = p.currentBet + allInAmount;
      p.chips = 0;
      p.totalContribution += allInAmount;
      p.currentBet = newBet;
      p.allIn = true;
      p.lastAction = ACTION.ALL_IN;
      p.hasActedThisStreet = true;

      // If all-in exceeds current bet, it's effectively a raise
      if (newBet > state.currentBet) {
        const raiseDelta = newBet - state.currentBet;
        // Per spec, all-in for less than min-raise doesn't reopen betting
        // but does increase currentBet. We follow standard rule: if raiseDelta >= minRaise, reopen.
        if (raiseDelta >= state.minRaise) {
          state.minRaise = raiseDelta;
          for (const op of state.players) {
            if (op.id !== p.id && !op.folded && !op.allIn) op.hasActedThisStreet = false;
          }
        }
        state.currentBet = newBet;
        state.lastRaiserId = p.id;
        state.hud[p.id].aggressiveActions++;
        // Preflop: if all-in raise counts as PFR/VPIP/3-bet
        if (state.phase === PHASE.PRE_FLOP_BETTING) {
          if (!state.hud[p.id]._facedRaise) {
            if (!state.hud[p.id]._openedThisHand) {
              state.hud[p.id].pfrCount++;
              state.hud[p.id].vpipCount++;
              state.hud[p.id]._openedThisHand = true;
              if (state.rangeTracking[p.position]) state.rangeTracking[p.position].opens++;
            }
          } else {
            state.hud[p.id].threeBet.count++;
            state.hud[p.id].vpipCount++;
            for (const op of state.players) {
              if (op.id !== p.id && !op.folded) {
                if (!state.hud[op.id]._faced3Bet) {
                  state.hud[op.id]._faced3Bet = true;
                  state.hud[op.id].foldTo3Bet.opportunities++;
                  state.hud[op.id].threeBet.opportunities++;
                }
              }
            }
          }
        }
      } else {
        // All-in call (less than current bet, but all chips)
        // VPIP preflop
        if (state.phase === PHASE.PRE_FLOP_BETTING) {
          state.hud[p.id].vpipCount++;
        }
        state.hud[p.id].callActions++;
      }
      events.push({ type: 'allin', playerId, amount: allInAmount, totalBet: newBet });
      logAction(state, { playerId, action: 'allin', amount: allInAmount, totalBet: newBet, street: streetName(state.phase) });
    } else {
      return { ok: false, error: 'unknown action: ' + action };
    }

    // Mark "faced raise" for next player's tracking
    if (action === ACTION.RAISE || (action === ACTION.ALL_IN && p.currentBet > state.currentBet)) {
      // Already updated state.currentBet; mark others as facing raise
      // (Used for VPIP/PFR logic on subsequent callers)
      for (const op of state.players) {
        if (op.id !== p.id && !op.folded && !op.allIn) {
          state.hud[op.id]._facedRaise = true;
        }
      }
    }

    // Check if betting round is complete
    const roundDone = isBettingRoundComplete(state);
    if (roundDone) {
      advancePhase(state);
    } else {
      // Move to next player
      const next = nextActorAfter(state, p);
      state.waitingForPlayerId = next ? next.id : null;
    }

    // Check if only one player left (hand ends early)
    const active = getActivePlayers(state);
    if (active.length === 1) {
      // Award pot to last standing
      awardPotToLastStanding(state, active[0]);
      state.phase = PHASE.HAND_CLEANUP;
      state.waitingForPlayerId = null;
    }

    return { ok: true, events };
  }

  function isBettingRoundComplete(state) {
    const canAct = getPlayersWhoCanAct(state);
    if (canAct.length === 0) return true;
    // All must have acted and matched current bet
    for (const p of canAct) {
      if (!p.hasActedThisStreet) return false;
      if (p.currentBet !== state.currentBet) return false;
    }
    return true;
  }

  function nextActorAfter(state, justActed) {
    const n = state.players.length;
    const startIdx = state.players.findIndex(p => p.id === justActed.id);
    for (let i = 1; i <= n; i++) {
      const idx = (startIdx + i) % n;
      const p = state.players[idx];
      if (!p.folded && !p.allIn && (!p.hasActedThisStreet || p.currentBet !== state.currentBet)) {
        return p;
      }
    }
    return null;
  }

  function streetName(phase) {
    if (phase === PHASE.PRE_FLOP_BETTING) return 'preflop';
    if (phase === PHASE.FLOP_BETTING) return 'flop';
    if (phase === PHASE.TURN_BETTING) return 'turn';
    if (phase === PHASE.RIVER_BETTING) return 'river';
    return 'other';
  }

  // ============================================================
  // Phase advancement
  // ============================================================
  function advancePhase(state) {
    // Reset for next street
    for (const p of state.players) {
      p.currentBet = 0;
      p.hasActedThisStreet = false;
      p.lastAction = null;
    }
    state.currentBet = 0;
    state.lastRaiserId = null;
    state.minRaise = currentBlinds(state).big;
    state.waitingForPlayerId = null;

    // Mark _raisedThisStreet false and reset _facedRaise for new street (preflop only tracking)
    for (const pid in state.hud) {
      state.hud[pid]._raisedThisStreet = false;
      state.hud[pid]._facedRaise = false;  // reset for flop+ (no preflop raises anymore)
    }

    switch (state.phase) {
      case PHASE.PRE_FLOP_BETTING:
        state.phase = PHASE.FLOP_DEAL;
        dealFlop(state);
        state.phase = PHASE.FLOP_BETTING;
        break;
      case PHASE.FLOP_BETTING:
        state.phase = PHASE.TURN_DEAL;
        dealTurn(state);
        state.phase = PHASE.TURN_BETTING;
        break;
      case PHASE.TURN_BETTING:
        state.phase = PHASE.RIVER_DEAL;
        dealRiver(state);
        state.phase = PHASE.RIVER_BETTING;
        break;
      case PHASE.RIVER_BETTING:
        state.phase = PHASE.SHOWDOWN;
        runShowdown(state);
        state.phase = PHASE.HAND_CLEANUP;
        break;
      default:
        // Shouldn't happen
        break;
    }

    // If new phase is a betting phase, set first to act (first active player after button)
    if (state.phase === PHASE.FLOP_BETTING || state.phase === PHASE.TURN_BETTING || state.phase === PHASE.RIVER_BETTING) {
      // Check if all but one are all-in or folded → no more betting, just deal remaining streets and showdown
      const canAct = getPlayersWhoCanAct(state);
      const active = getActivePlayers(state);
      if (canAct.length <= 1 && active.length > 1) {
        // Auto-advance through remaining streets to showdown
        autoAdvanceToShowdown(state);
      } else {
        const firstIdx = firstToActPostflop(state);
        // Find first active non-all-in player clockwise from button
        let found = null;
        for (let i = 0; i < state.players.length; i++) {
          const idx = (firstIdx + i) % state.players.length;
          const p = state.players[idx];
          if (!p.folded && !p.allIn) { found = p; break; }
        }
        state.waitingForPlayerId = found ? found.id : null;
      }
    }
  }

  function dealFlop(state) {
    state.burnedCards.push(state.deck.pop());
    state.communityCards.push(state.deck.pop(), state.deck.pop(), state.deck.pop());
    logHandEvent(state, { street: 'flop', type: 'deal', cards: state.communityCards.slice() });
  }

  function dealTurn(state) {
    state.burnedCards.push(state.deck.pop());
    state.communityCards.push(state.deck.pop());
    logHandEvent(state, { street: 'turn', type: 'deal', cards: state.communityCards.slice() });
  }

  function dealRiver(state) {
    state.burnedCards.push(state.deck.pop());
    state.communityCards.push(state.deck.pop());
    logHandEvent(state, { street: 'river', type: 'deal', cards: state.communityCards.slice() });
  }

  function autoAdvanceToShowdown(state) {
    // Deal remaining streets without betting
    while (state.communityCards.length < 5) {
      state.burnedCards.push(state.deck.pop());
      state.communityCards.push(state.deck.pop());
    }
    state.phase = PHASE.SHOWDOWN;
    runShowdown(state);
    state.phase = PHASE.HAND_CLEANUP;
  }

  // ============================================================
  // Showdown & side pots
  // ============================================================
  function computeSidePots(players) {
    // Spec section 10. Returns array of { amount, eligible: [playerIds] }.
    const contributing = players.filter(p => p.totalContribution > 0);
    if (contributing.length === 0) return [];

    // Unique all-in levels ascending
    const allInLevels = [...new Set(
      contributing.filter(p => p.allIn).map(p => p.totalContribution)
    )].sort((a, b) => a - b);

    const pots = [];
    let prevLevel = 0;

    for (const level of allInLevels) {
      const payingPlayers = contributing.filter(p => p.totalContribution >= level);
      const eligible = payingPlayers.filter(p => !p.folded).map(p => p.id);
      const layerAmount = (level - prevLevel) * payingPlayers.length;
      if (layerAmount > 0) {
        pots.push({ amount: layerAmount, eligible });
      }
      prevLevel = level;
    }

    // Remaining contributions above top all-in level
    const aboveTop = contributing.filter(p => p.totalContribution > prevLevel);
    if (aboveTop.length > 0) {
      const eligible = aboveTop.filter(p => !p.folded).map(p => p.id);
      let amount = 0;
      for (const p of aboveTop) amount += (p.totalContribution - prevLevel);
      if (amount > 0) pots.push({ amount, eligible });
    }

    return pots;
  }

  function runShowdown(state) {
    const pots = computeSidePots(state.players);
    const results = [];
    const E = global.TexasHoldemEvaluator;
    if (!E) throw new Error('evaluator not loaded');

    for (const pot of pots) {
      const eligiblePlayers = state.players.filter(p => pot.eligible.includes(p.id));
      // Compute best 7-card hand for each eligible player
      const scored = eligiblePlayers.map(p => ({
        player: p,
        score: E.evaluate7([...p.holeCards, ...state.communityCards])
      }));
      scored.sort((a, b) => b.score - a.score);
      const topScore = scored[0].score;
      const winners = scored.filter(s => s.score === topScore);
      const share = Math.floor(pot.amount / winners.length);
      let remainder = pot.amount - share * winners.length;
      for (const w of winners) {
        w.player.chips += share;
        if (remainder > 0) {
          w.player.chips += 1;
          remainder--;
        }
      }
      results.push({
        amount: pot.amount,
        eligible: pot.eligible,
        winners: winners.map(w => ({ id: w.player.id, name: w.player.name, score: w.score, hand: E.describeScore(w.score) })),
        tied: winners.length > 1
      });
    }

    state.showdownResults = results;
    state.pot = 0;
    // Mark hand in history
    logHandEvent(state, { street: 'showdown', type: 'result', results });
  }

  function awardPotToLastStanding(state, player) {
    // Award full pot to last player
    const totalPot = state.players.reduce((s, p) => s + p.totalContribution, 0);
    player.chips += totalPot;
    state.showdownResults = [{
      amount: totalPot,
      eligible: [player.id],
      winners: [{ id: player.id, name: player.name, score: 0, hand: 'uncontested' }],
      tied: false,
      uncontested: true
    }];
    state.pot = 0;
    logHandEvent(state, { street: 'showdown', type: 'result', results: state.showdownResults, uncontested: true });
  }

  // ============================================================
  // Hand cleanup
  // ============================================================
  function endHand(state) {
    // Log hand to history
    state.handHistory.push({
      handNumber: state.handCount,
      ts: Date.now(),
      log: state.currentHandLog,
      showdown: state.showdownResults,
      communityCards: state.communityCards.slice(),
      players: state.players.map(p => ({
        id: p.id, name: p.name, archetype: p.archetype,
        position: p.position, holeCards: p.holeCards.slice(),
        contribution: p.totalContribution, folded: p.folded,
        chipsAfter: p.chips
      })),
      button: state.button
    });
    // Cap history at 500 hands
    if (state.handHistory.length > 500) state.handHistory = state.handHistory.slice(-500);

    // Record newly-busted players (chips hit 0 this hand). Idempotent: a
    // player already in bustedOrder is not re-added. Preserves earliest
    // bust-out order so the Game-Over modal can show full rankings.
    for (const p of state.players) {
      if (p.chips <= 0 && !state.bustedOrder.some(b => b.id === p.id)) {
        state.bustedOrder.push({
          id: p.id,
          name: p.name,
          isHero: !!p.isHero,
          handNumber: state.handCount,
          ts: Date.now()
        });
      }
    }

    // Check game over
    const playersWithChips = state.players.filter(p => p.chips > 0);
    if (playersWithChips.length <= 1) {
      state.phase = PHASE.GAME_OVER;
      state.waitingForPlayerId = null;
      return;
    }

    state.phase = PHASE.IDLE;
    state.waitingForPlayerId = null;
  }

  // ============================================================
  // Logging (for replayer)
  // ============================================================
  function logAction(state, entry) {
    const e = Object.assign({ ts: Date.now(), pot: totalPot(state) }, entry);
    state.currentHandLog.push(e);
  }

  function logHandEvent(state, event) {
    state.currentHandLog.push(Object.assign({ ts: Date.now(), pot: totalPot(state) }, event));
  }

  function totalPot(state) {
    return state.players.reduce((s, p) => s + p.totalContribution, 0);
  }

  // ============================================================
  // Serialization (localStorage schema, spec section 12)
  // ============================================================
  function serialize(state) {
    return {
      version: 2,
      config: state.config,
      players: state.players.map(p => ({
        id: p.id, name: p.name, isHero: p.isHero, isAI: p.isAI, archetype: p.archetype,
        chips: p.chips, seatIndex: p.seatIndex
      })),
      deck: state.deck,
      communityCards: state.communityCards,
      burnedCards: state.burnedCards,
      pot: state.pot,
      phase: state.phase,
      handCount: state.handCount,
      blindLevel: state.blindLevel,
      difficulty: state.difficulty,
      button: state.button,
      currentBet: state.currentBet,
      lastRaiserId: state.lastRaiserId,
      minRaise: state.minRaise,
      waitingForPlayerId: state.waitingForPlayerId,
      handHistory: state.handHistory,
      evLossHistory: state.evLossHistory,
      winRateHistory: state.winRateHistory,
      hud: state.hud,
      decisionLog: state.decisionLog,
      rangeTracking: state.rangeTracking,
      bustedOrder: state.bustedOrder || []
    };
  }

  function deserialize(obj) {
    if (!obj || obj.version !== 2) return null;
    // Rebuild derived state
    const state = Object.assign({}, obj);
    // Restore player transient fields
    const playerFields = ['holeCards', 'totalContribution', 'currentBet', 'folded', 'allIn', 'hasActedThisStreet', 'lastAction', 'position'];
    for (const p of state.players) {
      for (const f of playerFields) {
        if (p[f] === undefined) p[f] = (f === 'holeCards' ? [] : (f === 'lastAction' ? null : (typeof p[f] === 'boolean' ? false : 0)));
      }
    }
    state.sidePots = [];
    state.showdownResults = null;
    state.currentHandLog = [];
    state.message = null;
    if (!Array.isArray(state.bustedOrder)) state.bustedOrder = [];
    return state;
  }

  // ============================================================
  // Public API
  // ============================================================
  global.TexasHoldemGame = {
    PHASE,
    ACTION,
    POSITION_LABELS,
    BLIND_SCHEDULE,
    HANDS_PER_LEVEL,
    createGame,
    dealHand,
    applyAction,
    endHand,
    getActivePlayers,
    getPlayersWhoCanAct,
    getNextToAct,
    getLegalActions,
    getBettingProgress,
    currentBlinds,
    computeSidePots,
    serialize,
    deserialize,
    createDeck,
    shuffleInPlace,
    totalPot
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = global.TexasHoldemGame;
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
