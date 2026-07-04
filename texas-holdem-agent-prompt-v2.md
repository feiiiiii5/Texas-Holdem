# Agent Task: Texas Hold'em Training Simulator (Local Browser)

## Mission
Build a self-contained, offline browser Texas Hold'em application whose primary purpose is skill training, not casual play. Two systems make this a trainer rather than a generic poker game: (1) opponents built from real HUD-derived player archetypes instead of a single difficulty dial, and (2) a decision-quality (EV-loss) grading engine — the same approach professional GTO trainers use — that scores the player's actual decisions, not just hand outcomes. Difficulty adapts to keep the player in a productive challenge zone without ever asking a clarifying question; make every unresolved design call yourself using the defaults below.

### Design corrections vs. a naive first draft
- Hand evaluator: prime-encoded, self-bootstrapping lookup table (O(1) per hand) instead of re-running a brute-force comparator on every call.
- Opponents: five HUD-calibrated archetypes (Rock/TAG/LAG/Fish/Maniac) with distinct preflop ranges and postflop tendencies, not one interpolated "skill level."
- Adaptive difficulty: driven primarily by EV-loss per decision, not win-rate. Win-rate over a 20-30 hand window is dominated by variance and is a poor control signal on its own; EV-loss is lower-variance and reacts faster. This mirrors how modern GTO trainers rank players — on decision quality against a computed baseline, so a lucky or unlucky streak doesn't move the rating.
- New training-only features with no equivalent in a plain poker game: live HUD, per-decision EV-loss log, preflop range-deviation feedback, session leak dashboard.

---

## 1. Deliverables

```
texas-holdem/
├── index.html      # layout, CSS custom properties, bootstraps the modules below
├── style.css
├── evaluator.js     # self-bootstrapping 7-card hand evaluator
├── game.js          # state machine, deck, betting, side pots
├── ai.js            # archetypes, equity-driven decisions, exploit layer
└── trainer.js        # HUD stats, EV-loss grading, range feedback, session dashboard
```

Zero external dependencies, zero CDN links, zero build step. Must run by double-clicking `index.html` (`file://` protocol). `localStorage` is the only persistence layer.

---

## 2. Tech Stack
HTML5 / CSS3 / vanilla ES2020+. DOM rendering, no canvas. CSS custom properties for every color/spacing token.

---

## 3. Game Rules
- 1 human + 2-4 AI opponents (configurable). Starting chips 1000. Blinds 10/20, doubling every 10 hands, capped at 160/320.
- Actions: Fold / Check / Call / Raise (slider) / All-in. Standard Pre-flop → Flop → Turn → River → Showdown.
- Betting round ends when all active players have matched the current bet or all but one has folded.
- Game ends when one player holds all chips; show a session summary (Section 12).

### State machine
```
IDLE → DEAL (shuffle, post blinds, deal hole cards)
  → PRE_FLOP_BETTING → FLOP_DEAL → FLOP_BETTING → TURN_DEAL → TURN_BETTING
  → RIVER_DEAL → RIVER_BETTING → SHOWDOWN → HAND_CLEANUP → DEAL (next hand)
  → (1 player left) GAME_OVER
```

---

## 4. Hand Evaluator (`evaluator.js`)

Do not hardcode a published magic-number lookup table from memory — transcription errors are easy to make and hard to catch. Instead, **generate the table yourself at module load**, using simple combinatorics. This is fast, self-verifying, and has zero external-data risk.

### 4.1 Encoding
Assign each rank 2..A the first 13 primes: `2→2, 3→3, 4→5, 5→7, 6→11, 7→13, 8→17, 9→19, T→23, J→29, Q→31, K→37, A→41`. By unique factorization, the product of five rank-primes is a collision-free key for an unordered 5-rank multiset, independent of suit or order.

### 4.2 Bootstrap (runs once, on load)
Two independent tables, since a flush's 5 cards are always 5 distinct ranks (only one card per rank per suit exists) — flush classification never needs the general multiset case:

1. **Non-flush table** — iterate every non-decreasing 5-tuple of rank indices (`r1≤r2≤r3≤r4≤r5`, `C(17,5) = 6188` combinations with repetition, 13 of which — all-same-rank — are physically impossible and simply never get queried). For each tuple, classify with a straightforward frequency-count evaluator (pair/two-pair/trips/straight-incl-wheel/full-house/quads) and store `{primeProduct → {category, tiebreakScore}}`. Valid, reachable entries: 6175.
2. **Flush table** — iterate every 5-of-13 rank subset (`C(13,5) = 1287`), each is either a straight flush or a plain flush; store `{rankBitmask → {category, tiebreakScore}}`.

**Correctness checksum**: `6175 + 1287 = 7462`, the known total count of distinct 5-card hand value classes. After bootstrapping, assert the union of both tables has exactly 7462 distinct scores. This single assertion catches almost any bootstrap bug.

### 4.3 Runtime evaluation
```
evaluate5(cards):
  if all same suit: lookup rankBitmask in flush table
  else: lookup product(primes of the 5 ranks) in non-flush table
evaluate7(cards):               // 21 = C(7,5)
  return max(evaluate5(c) for c in all 5-card subsets of the 7)
```
Pack each result as a single comparable integer: `category * 1_000_000 + tiebreak` so any two hands compare with a plain `>`.

### 4.4 Self-test (run at load, log to console)
- Assert 7462 distinct classes (Section 4.2).
- Enumerate all `C(52,5) = 2,598,960` hands via the now-fast evaluator and assert the count lands per category matches known distribution shape (spot-check: straight flushes are the rarest non-royal category, four-of-a-kind next-rarest, high-card most common) — a full sanity ordering check, not exact literals.
- Regression: `evaluate7` on a known wheel straight (A,2,3,4,5 + two junk cards) scores as a straight, not high-card.

---

## 5. Equity Engine (shared by `ai.js` and `trainer.js`)

**One engine, two callers.** The AI's decisions and the player's EV-loss grade must come from the identical equity function — if the AI privately used a different/better model than the one grading the player, the "optimal action" shown to the player would misrepresent what the AI itself is actually doing.

```
estimateEquity(heroCards, communityCards, numActiveOpponents, numSims):
  deck = 52 cards − heroCards − communityCards
  wins = ties = 0
  repeat numSims times:
    shuffle(deck)
    deal 2 cards to each of numActiveOpponents from the shuffled deck
    complete the board to 5 cards from the remaining shuffled deck
    heroScore = evaluate7(heroCards + board)
    oppScores = [evaluate7(oppHand + board) for each opponent]
    best = max(oppScores)
    if heroScore > best: wins++
    elif heroScore == best: ties++          // split-pot handling
  return (wins + 0.5*ties) / numSims
```
Note: deals hole cards to **all** active opponents in the same trial (multi-way), not one opponent at a time — equity drops as opponent count rises, and simulating opponents independently would misstate that.

This computes raw (uniform-random-hand) equity, not range-weighted equity. True range-vs-range equity would require live Bayesian range tracking per opponent — out of scope; the exploit layer (Section 8) applies range-aware adjustments on top of raw equity instead, which is a reasonable approximation at this scope.

**Sim counts** (standard error of a win-rate estimate ≈ `0.5/√n`):
- AI real-time decisions: 400 sims (~2.5% SE) — must stay fast since it runs on every opponent action.
- Player EV-loss grading: 2000 sims (~1.1% SE) — runs async after the decision, doesn't block UI.
- Regression tests: 20,000 sims (~0.35% SE).

**Regression test to include**: pocket Aces vs. one random hand, heads-up, preflop → expect ≈85% (±2%) win equity. This is a well-known reference value and catches evaluator/engine bugs cheaply.

---

## 6. Opponent Archetypes (`ai.js`)

Real poker HUD tools classify opponents by a small number of stat-line archetypes. Use five, calibrated to published HUD benchmark ranges:

| Archetype | VPIP | PFR | 3-Bet | Fold to 3-Bet | ATS | C-bet | Fold to C-bet | AFq |
|---|---|---|---|---|---|---|---|---|
| Rock (nit) | 12% | 10% | 3% | 75% | 25% | 55% | 50% | 25% |
| TAG | 22% | 18% | 7% | 55% | 40% | 70% | 45% | 45% |
| LAG | 32% | 26% | 11% | 40% | 55% | 75% | 40% | 55% |
| Fish (calling station) | 45% | 12% | 2% | 30% | 30% | 35% | 20% | 20% |
| Maniac | 55% | 42% | 16% | 25% | 60% | 80% | 35% | 65% |

(VPIP/PFR/3-Bet/ATS reflect published HUD archetype benchmarks; C-bet/Fold-to-C-bet/AFq are calibrated to stay internally consistent with those bands.) Each AI seat is assigned one archetype at game start (random or user-selectable in Settings) and keeps it for the session — this gives the player exposure to genuinely different opponent styles, which is itself a training need distinct from "harder/easier."

### 6.1 Preflop range generation
```
chenScore(cardHigh, cardLow):
  base = {A:10, K:8, Q:7, J:6}[high] or (faceValue(high) / 2)      // T..2 = half face value
  if paired: return roundUp(max(base * 2, 5))
  gapPenalty = {0:0, 1:1, 2:2, 3:4}[gap] or 5                       // gap ≥ 4 → 5
  score = base - gapPenalty
  if suited: score += 2
  if gap <= 1 and high <= J: score += 1                             // straight bonus
  return roundUp(score)
```
Rank all 169 starting-hand types by `chenScore` descending (tiebreak: suited above offsuit, then high card).

Baseline open % by position, 6-max cash, 100bb (GTO-ish reference): `UTG 16%, HJ 20%, CO 26%, BTN 42%, SB 38%` (SB range is vs. BB only, heads-up). Archetype multiplier: `rock 0.6, tag 1.0, lag 1.5, fish 1.3, maniac 2.2` (clamp at 100%). `openingRange(pos, archetype) = top (baseline[pos] × multiplier[archetype])% of the ranked list`.

For Fish specifically: since PFR ≪ VPIP for this archetype, only the top `PFR%` slice of its range raises; the remainder up to `VPIP%` calls/limps instead of raising — this reproduces the real VPIP-PFR gap rather than just "playing wide."

### 6.2 Postflop decision
```
aiDecide({archetype, difficulty, holeCards, communityCards, pot, toCall, street, heroHud}):
  equity = estimateEquity(holeCards, communityCards, activeOpponentCount, 400)
  potOdds = toCall > 0 ? toCall / (pot + toCall) : 0
  noise = (1 - difficulty) * 0.18                       // execution imperfection, biggest at low difficulty
  effective = clamp(equity + uniform(-noise, noise), 0, 1)
  exploitWeight = clamp((difficulty - 0.6) / 0.4, 0, 1)  // exploit layer only active above difficulty 0.6
  apply exploit adjustments from Section 8, scaled by exploitWeight, to cbet/bluff/fold-vs-3bet frequencies
  feed effective, archetype.cbetPct/foldToCbetPct/afq (post-adjustment), potOdds into a
  check/bet/call/raise/fold decision tree; size bets in the 33%/66%/100%/125%-pot tiers used by
  the archetype's AFq (higher AFq → larger and more frequent sizings)
  return { action, amount }
```
Difficulty controls **noise and exploit-weight only** — it never changes which archetype an AI seat is. This is the key structural change from a single "difficulty slider" design: a low-difficulty LAG still plays loose-aggressive, just sloppily; a high-difficulty LAG plays loose-aggressive precisely and starts exploiting the player's leaks.

### 6.3 AI think delay
400–900ms at low difficulty, 600–1400ms at high difficulty, `setTimeout`-based. Show a "thinking…" indicator past 500ms.

---

## 7. Adaptive Difficulty Engine (`ai.js` + `trainer.js`)

`difficulty ∈ [0,1]`, init `0.45`. Updated every 5 hands (batched, not per-decision, to avoid visible jitter).

**Primary signal — rolling EV-loss** (bb/100 decisions, Section 9.2), most recent 10 decisions weighted 2× vs. the prior 10 (20-decision window total):
- EV-loss below the low threshold → player is comfortably outplaying the current difficulty → `difficulty += 0.05`
- EV-loss above the high threshold → player is struggling → `difficulty -= 0.05`
- Otherwise unchanged. Max ±0.05 per update — smooth, no sudden jumps.

**Secondary signal — rolling win-rate** (last 30 hands), used only as a damper: if EV-loss says "increase" but win-rate over the same stretch is under 35%, skip the increase for this cycle, so a genuinely unlucky stretch doesn't get compounded with a difficulty spike on top of it.

Because EV-loss is lower-variance than win/loss outcomes, this window can safely be shorter than a pure win-rate design would need — the original 30-hand outcome-only approach is simply too noisy to be a reliable primary signal on its own.

---

## 8. Exploit Layer (`ai.js`)

Only active once `exploitWeight > 0` (difficulty > 0.6) **and** the hero's own HUD stats have cleared the sample-size gate (Section 9.1). Below the gate, archetypes play their unmodified baseline. Rules (each scaled by `exploitWeight`), translated from standard HUD-exploitation heuristics:

```
hero.foldTo3Bet > 0.70   → AI 3-bet-bluff frequency  += 0.15 * exploitWeight
hero.foldTo3Bet < 0.50   → AI 3-bet-bluff frequency  -= 0.10 * exploitWeight   // 3-bet value-only
hero.foldToCbet > 0.65   → AI flop c-bet frequency    → lerp(archetype.cbetPct, 0.90, exploitWeight)
hero.foldToCbet < 0.35   → AI c-bet bluff frequency   → lerp(archetype.cbetPct, archetype.cbetPct*0.4, exploitWeight)
hero.ATS > 0.40          → AI blind-defend range      += 10pp * exploitWeight; 3-bets lighter vs hero's late opens
(hero.VPIP - hero.PFR) > 10pp → AI value-bets thinner, bluffs less vs hero on later streets
```
These only ever adjust frequency/sizing inside the archetype's existing decision tree — they never override its identity (an exploiting Rock still plays overall-tight, just value-bets wider).

---

## 9. Training & Analytics Module (`trainer.js`)

### 9.1 Live HUD (self + each AI seat)
Track per player: `hands, vpipCount, pfrCount, threeBetOpportunities/Count, foldTo3BetOpportunities/Count, cbetOpportunities/Count, foldToCbetOpportunities/Count, aggressiveActions, callActions, checkActions`.

```
VPIP% = vpipCount / hands
PFR% = pfrCount / hands
3Bet% = threeBetCount / threeBetOpportunities
FoldTo3Bet% = foldTo3BetCount / foldTo3BetOpportunities
Cbet% = cbetCount / cbetOpportunities
FoldToCbet% = foldToCbetCount / foldToCbetOpportunities
AFq% = aggressiveActions / (aggressiveActions + callActions + checkActions)
```
Sample-size gate (mirrors real HUD convention — small samples are noise, not signal): render as "—" until `VPIP/PFR: hands≥20`, `3-Bet stats: opportunities≥15`, `C-bet stats: opportunities≥10`. Below threshold, grey out the stat with an `n=X` tooltip rather than show a misleading percentage.

### 9.2 Decision EV-loss grading
At every player decision point, using the Section 5 engine at `EV_GRADE_SIMS=2000`:
```
fold:            EV = 0                                                  // reference point
check/call:      EV = equity * (pot + toCall) - toCall
bet/raise(size): EV = foldEq*pot + (1-foldEq) * (equity*(pot + 2*size) - size)
                  // foldEq = average of active opponents' archetype foldToCbet/foldTo3Bet
                  // for the matching street/sizing tier — a heuristic proxy, not a solved response
bestEV = max(EV over all legal actions)
evLoss = max(0, bestEV - EV(actionTaken))
```
Label every derived score **"EV-loss vs. heuristic baseline"** or **"decision accuracy"** — never "GTO accuracy." This is a single-street EV approximation with no multi-street lookahead or implied-odds modeling; a true solver-quality baseline is out of scope (Section 13), and overclaiming precision it doesn't have would actively mislead the training purpose this tool exists for.

Report the rolling aggregate in **bb/100 decisions** (standard poker normalization, comparable across session lengths).

### 9.3 Preflop range-deviation feedback
Track the player's actual open/call/fold rate per position across the session; compare against the Section 6.1 baseline table. Flag deviations >10 percentage points at session end, e.g. *"UTG opens: 34% this session vs. ~16% baseline — likely too wide."* Descriptive only — never auto-correct or block an action.

### 9.4 Decision log / hand replayer
Every hand: log each street's board, every player's action, sizing, and timestamp, plus hero's equity and evLoss at each of hero's own decisions. Replayer steps street-by-street, showing hero's action vs. `bestAction` with the EV delta.

### 9.5 Session dashboard
- EV-loss (bb/100) trend, rolling-10-hand buckets.
- EV-loss broken down by street — surfaces which street leaks the most.
- Hero VPIP/PFR/3-Bet trend.
- Difficulty scalar trend.
- Top 5 highest-evLoss hands, each linking into the replayer.

---

## 10. Side Pots (`game.js`)

Layered-contribution algorithm:
```
computeSidePots(players):
  levels = sorted ascending unique {totalContribution of every all-in player}
  pots = []
  prevLevel = 0
  for level in levels:
    payingPlayers = players with totalContribution >= level   // includes folded (dead money)
    layerAmount = (level - prevLevel) * count(payingPlayers)
    eligiblePlayers = payingPlayers where NOT folded            // folded players never win, even though they paid
    pots.push({ amount: layerAmount, eligible: eligiblePlayers })
    prevLevel = level
  if any non-all-in players still contributing above the top level:
    pots.push({ amount: (their contributions above prevLevel), eligible: those non-folded players })
  return pots
```
Award each pot independently, highest-eligible-hand-first within that pot's `eligible` set (ties split the pot amount evenly, remainder chip to the earliest position after the dealer button).

---

## 11. UI Design

**Direction: dark casino noir.** Felt green table, walnut rim, ivory cards, gold accents. Signature element: a soft gold glow ring around the community-card area that pulses on each new card dealt.

```css
--felt:#1a3a1a; --felt-light:#224422; --table-rim:#5c3a1e; --bg:#0d0d0d;
--card-bg:#f8f4ef; --card-red:#c0392b; --card-black:#1a1a1a;
--chip-gold:#d4a017; --chip-silver:#9ca3af;
--text-primary:#e8e0d4; --text-dim:#7a7060; --accent:#d4a017; --danger:#e74c3c;
```
Display/names: Georgia serif 700. UI/labels: system-ui 500.

### Core layout
Top bar (Settings / Hand History / HUD toggle) → AI seats around the felt → glowing community-card zone with pot total → hero's seat with cards, stack, and action bar (Fold / Check-Call / Raise-slider / All-in) → below the action bar, a compact status strip: `Difficulty: ●●●○○   Decision Accuracy: 91% (bb/100 loss: 4.2)`.

### Components (beyond the standard card/chip/seat primitives)
- **HUD overlay**: toggle to show each seat's live stat-line (Section 9.1) with sample-gated greying.
- **Decision log drawer**: collapsible panel, latest decisions with color-coded EV-loss (green ≈0, amber moderate, red high).
- **Hand replayer**: opens from hand history, street-by-street playback with the EV delta annotation from Section 9.4.
- **Session dashboard modal**: charts from Section 9.5 (simple inline SVG/canvas-free bar/line rendering — no chart library dependency).
- **Settings modal**: AI opponent count (1-4) and per-seat archetype (or "random"), starting chips (500/1000/2000/5000), starting blinds, animation speed (Normal/Fast/Off), reveal AI cards at showdown (on/off).
- **Difficulty meter**: 5 dots, filled = `round(difficulty*5)`, tooltip: "Adjusts to your recent decision quality."

All animations must respect the "Off" setting. Deal flip: `rotateY(180deg)`, 300ms. Chip-to-pot: 400ms translate.

---

## 12. localStorage Schema
```js
{
  "txhm_state": {
    version: 2, players, deck, communityCards, pot, phase, handCount, blindLevel,
    difficulty, evLossHistory: [...], winRateHistory: [...],
    hud: { [playerId]: { vpipCount, pfrCount, threeBet:{opp,count}, foldTo3Bet:{opp,count},
                          cbet:{opp,count}, foldToCbet:{opp,count}, aggressiveActions, callActions, checkActions, hands } },
    decisionLog: [...],          // Section 9.4
    rangeTracking: { [position]: { opens, opportunities } }
  }
}
```
Offer "Resume Game" on load if valid state exists.

---

## 13. Out of Scope (explicit, to prevent scope creep or overclaiming)
- True Nash-equilibrium solving. This tool approximates via Monte-Carlo equity + heuristic fold-equity, **not** a solved game tree — do not label anything "GTO-optimal."
- Range-vs-range equity (uses raw/uniform opponent-hand equity; see Section 5).
- ICM / tournament payout modeling, multi-table play, networking, real money, >4 AI opponents.

---

## 14. Success Criteria
1. A full hand plays start to finish with no console errors at `file://`.
2. Evaluator bootstrap logs exactly 7462 distinct value classes; fast-path output matches the slow classifier on 100 random 7-card hands.
3. Regression: AA vs. 1 random hand, heads-up, preflop equity lands in 83–87% over 20,000 sims.
4. At least one hand exercises a 3-tier side pot (three different all-in stack sizes) and awards correctly.
5. Over a simulated 300-hand run with a scripted "always play top-5%-only" hero, `difficulty` trends upward within ~15-20 decisions; a scripted "call everything" hero produces a visibly rising EV-loss and falling `difficulty`.
6. HUD stats match hand-computed reference values for a scripted 50-hand action sequence.
7. Session dashboard renders correctly from a `localStorage` fixture with 50+ logged hands.
8. All animations no-op under the "Off" setting; state persists and resumes correctly on reload.

---

## 15. Build Order
1. `evaluator.js` — bootstrap + self-test first; nothing else can be trusted until this passes its own checksum.
2. `game.js` — deck, state machine, betting, side pots.
3. Equity engine (Section 5, lives in `ai.js` but consumed by both `ai.js` and `trainer.js`).
4. `ai.js` — archetypes, preflop ranges, postflop decision tree, difficulty engine, exploit layer.
5. `trainer.js` — HUD, EV-loss grading, range feedback, replayer, dashboard.
6. `index.html` / `style.css` — layout, wire all events, polish animations.
7. Run the Section 14 checks; fix before considering the build done.

Do not ask for clarification at any point. Where a rule is ambiguous, implement the most common cash-game standard and move on.
