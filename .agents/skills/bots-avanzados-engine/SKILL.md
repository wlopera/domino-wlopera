---
name: bots-avanzados-engine
description: >-
  Enforces strict 4-way mode isolation, black-box core preservation, self-contained
  MemoriaPublica (native tile format, 100%-confirmed failures only), opening doctrine
  with naked high doubles priority (6-6, 5-5, 4-4), 100%-certainty deadlock veto,
  bounded Monte Carlo + selective Gemini decision cascade (N1-N3 intact + isolated N4
  multi-strategy orchestrator with strict >=3 consensus and MC% + Blocking tiebreak),
  4-5s perceived turn pacing exclusive to Bots Avanzados, and anti-spoiler Coach/Audit
  modal contracts. Use whenever creating, editing, or auditing backend/bot-engine/* or
  frontend/src/components/botsAvanzados/*.
---

# Bots Avanzados Engine Invariants & Implementation Procedure

Use this skill whenever working on the Bots Avanzados module (`backend/bot-engine/`, `frontend/src/context/BotsAvanzadosContext.jsx`, `frontend/src/components/botsAvanzados/`, or its minimal wiring in `backend/server.js`, `Inicio.jsx`, `App.jsx`).

## 1. Strict 4-Way Isolation & Black-Box Core Preservation

1. **Zero Cross-Coupling:**
   - Never inject Bots Avanzados state, flags, or callbacks into `backend/network/sesionEstudio.js`, `backend/network/salas.js`, `backend/network/sesionJuego.js`, or `backend/torneo/`.
   - All backend code lives strictly under `backend/bot-engine/` (REST prefix `/api/bots-ia/*`, Socket.IO prefix `bots_ia_*`).
   - All frontend code lives strictly under `frontend/src/context/BotsAvanzadosContext.jsx` and `frontend/src/components/botsAvanzados/`.
2. **Core Engines & Classic Rules Remain Untouched:**
   - Never modify `backend/game-engine/`, `backend/analysis-engine/`, `backend/knowledge-engine/`, `backend/statistics-engine/`, or `backend/config/rule_opening.json`.
   - `sesionBotsAvanzados.js` consumes `backend/game-engine/` **only** for legal move validation and turn rotation (`isJugadaValida`, `listarJugadasValidas`, `tieneJugadasValidas`, `nextTurn`).
3. **Frontend Facade, Access & Visual Preservation:**
   - Never import `BotsAvanzadosContext` inside `Table.jsx` or `PlayerHand.jsx`; `BotsAvanzadosGame.jsx` passes a compatible `facade` object.
   - Scope all styles under `.bots-ia-*` in `botsAvanzados.css`, preserving existing palette and typography without modifying Estudio, Red Local, or Torneo styles.
   - Protect the 4th card in `Inicio.jsx`, `/api/bots-ia/*` endpoints, and `bots_ia_*` sockets with `CLAVE_MODO_BOTS`.
4. **Agnostic Service Interface (Torneo-Ready):**
   - `BotDecisionService.getMove(snapshot, botId, perfil)` must have zero Express or Socket.IO dependencies so it can be plugged into `backend/torneo/` later (forcing N1/N2 in `BOTS_HEADLESS`, allowing N3/N4 only in live matches, and strictly excluding N4 from `BOTS_HEADLESS`).
5. **Perceived Turn Pacing (4–5 s Exclusive to Bots Avanzados):**
   - `sesionBotsAvanzados.js` enforces a configurable `4000–5000 ms` total perceived delay per bot move (subtracting actual computation time so fast N1 moves and deeper N4 moves maintain an even, readable cadence for the human player) without modifying Estudio, Red Local, or Torneo timers.

## 2. Data Model & 100%-Certainty Invariants

1. **Self-Contained `MemoriaPublica`:**
   - Instantiated **per session** (never global/singleton) and updated exclusively from public events: `INICIO_DE_MANO`, `ALGUIEN_JUGO`, `ALGUIEN_PASO`.
   - Uses native repository formats internally (`{ left, right }` tiles, `'left' | 'right'` sides, real player IDs, fixed teams `{0, 2}` vs `{1, 3}`).
   - Serialize to compact strings (`"6-4"`, `"J1".."J4"`) **only** at the Gemini adapter boundary (`geminiStrategist.js`).
   - Preserve the core counting invariant: doubles count **once** in `inventarioPintas[0..6]`, `faltantes[p] = 7 - jugadas[p]`, dead suit when `faltantes[p] === 0`.
2. **Strict 2-Layer Belief Separation (`modeloCreencias.js`):**
   - **Layer A (100%-confirmed certainty only):** `fallasConfirmadas` (official passes), `pintasMuertas` (7/7 exhaustion), and exact constraint-propagation deductions (`fichasDetectadas100`, `fallasExtendidas100`). Only Layer A may drive move legality and the 100%-certainty deadlock veto.
   - **Layer B (pure board behavioral probabilities — no turn-timing/"pensada" heuristics):** soft weights derived strictly from public `historialCompleto` (free opening read, unplayed doubles, repeatedly avoided suits, voluntarily proposed suits, forced partner cover) used exclusively to weight Monte Carlo determinizations, weight Endgame Solver worlds, and enrich Gemini's transparent context.
   - Never inject Layer B probabilities into `fallasConfirmadas` or the deadlock veto, and never read hidden hands.
3. **Strict Deadlock (Tranca) Rule:**
   - Never voluntarily close/trancar the table unless the worst-case mathematical calculation guarantees **100% certainty** of winning the deadlock by team points.
   - If closing is not 100% guaranteed to win and at least one other legal move exists, veto the closing move before heuristic, Monte Carlo, or Gemini evaluation.

## 3. Opening Doctrine & 4-Level Decision Cascade

1. **Opening (`board.length === 0`) — Shared Base for N1, N2, N3, N4:**
   - Round 1 (`requireDoubleSix === true`): play `[6|6]` immediately (`0ms`).
   - Free opening priority order in `reglasSalida.js`:
     1. **Naked high doubles (`6-6 > 5-5 > 4-4`)** always have top priority.
     2. Monopoly (7) / Super-violin (6) — with double: play the single alien tile; without double: play supported mixed tile of the suit.
     3. Violin (5) / Majority (4) — high suit with double plays double; low suit hides double; majority 4 without double hides suit and plays heavy alien mixed tile.
     4. Protected doubles (highest protected double — frank play).
     5. Small naked doubles (`3-3`..`0-0`) — defensive mixed tile if rival `>= 80` pts with heavy hand and double `<= 2`, otherwise evacuate highest naked double.
     6. Balanced hand without doubles/majority `>= 4` — mixed tile linking the player's 2 most frequent suits, breaking ties by pips.
   - N1 plays the doctrinal pick directly; N2 refines open/ambiguous openings (cases 4–6) via Monte Carlo over Top 2–3 candidates; N3 adds Gemini tie-break if MC gap `< 8%` and hand cap allows.
2. **Mid/Endgame (`board.length >= 1`) — Exact Cascade:**
   - Step 1: List legal moves → deduplicate mirror moves when `extremes.left === extremes.right` → apply 100%-certainty deadlock veto → run `evaluarFinalDosFichas` (`0 ms`, forced 2-turn self-domino detector). Enrich context with `rolMano` (`salidorId` mano/pie), `alertaRivalUnaFicha`, and `creencias`.
   - Step 2: If only `1` distinct candidate remains (or `dominoInmediato` / `tranca100Segura` / `auto_domino_2_fichas`) → play immediately (`0 ms`, no MC, no Gemini).
   - Step 3:
     - **Level 1 (intact `< 5 ms`):** Local heuristic (`heuristicaNivel1.js`, no MC, no Gemini).
     - **Level 2:** Weighted Monte Carlo (`monteCarlo.js`, default `40` playouts/option, `800 ms` timeout, fallback → Level 1) or **Exact Alpha-Beta Endgame Solver** (`solverFinales.js`, bounded worlds/nodes/depth/time) when `fichasOcultas.length <= 7`.
     - **Level 3:** Weighted Monte Carlo (default `80` playouts/option, `1000 ms` timeout) or **Exact Alpha-Beta Endgame Solver** (`<= 7` hidden tiles) → call **Gemini** (`geminiStrategist.js:consultarGeminiBot`, **strictly independent of MC**: canonical neutral order, zero `winRatePct`/rankings) **only** if `(top1WinRate - top2WinRate) < 8%` AND per-hand call cap is not reached AND `GEMINI_API_KEY` is configured.
     - **Level 4 (isolated orchestrator):** Runs local evaluators in `evaluadorNivel4.js` + `orquestadorNivel4.js`: Step 1 (basic frequency/opening stats + 2-tile alignment), Step 2 (**Exact Alpha-Beta Endgame Solver** if `<= 7` hidden tiles, otherwise weighted MC with N4 budget `150` playouts/option, `1500 ms` timeout), and Step 4 (cooperative heuristic using Layer A 100% blocking, `rolMano`, `alertaRivalUnaFicha`, teammate protection, and pip control). If all 3 local steps agree (`3/3`), play immediately without calling Gemini; **only on real ambiguity** (local disagreement or margin `< 10%`, within per-hand cap and `GEMINI_API_KEY` present) invoke Step 3 (`geminiStrategist.js:consultarGeminiNivel4`, **100% independent of MC**, enriched with `rolMano`, `alertaRivalUnaFicha`, and `inferenciasTablero`, validated Structured Output). Final Decision Matrix: strict consensus (`>= 3` votes, with safeguard preventing point loss on `winRate` ties `<= 1.5%`); otherwise **Phase-Weighted Normalized Utility** (`inicio / desarrollo / final`) combining `winRate`, `difPuntosProm`, 100-pt close bonus, Gemini vote, Step 4, and Step 1. On Gemini failure/timeout/illegal move, arbitrate cleanly with local steps.
   - Step 4: Validate Gemini's JSON response (`opcionElegidaId`, `ficha`, `lado`) strictly against the evaluated legal options; on timeout, error, or invalid move, fall back automatically (N3 → MC #1 `origen: "fallback_mc"`; N4 → Steps 1/2/4 matrix).
3. **Loop & Event-Loop Guardrails:**
   - Determinizer must enforce an explicit max retry cap per sample (e.g. `50` attempts) and fall back cleanly if constrained sampling fails.
   - Every Monte Carlo playout must enforce an explicit max-turn cap (`<= 60` turns) and yield periodically with `setImmediate` so active sockets never stall.
   - Playouts should use Level 1 fast heuristic rather than pure random moves.

## 4. Coach / Audit Modal, Anti-Spoiler & Auto-Pause

1. **Auto-Pause Lifecycle:**
   - Opening `AnalizadorIAModal.jsx` emits `bots_ia_pausar(true)` to freeze bot turn timers cleanly; closing emits `bots_ia_pausar(false)` to resume without timer drift.
2. **Zero-Cheat Human Coach:**
   - `POST /api/bots-ia/coach-mc` and `POST /api/bots-ia/coach-gemini` build context strictly from `memoriaPublica` + the human player's private hand. Never read or leak hidden bot hands.
3. **Anti-Spoiler Decision Audit:**
   - Record every move's decision telemetry (`turno`, `jugador`, `nivel`, `origen`, `tiempoMs`, `rankingMC`, `respuestaGemini`, and optional `matrizNivel4` for N4 turns) in session `historialDecisiones[]`.
   - While `gameOver === false` and training mode is off, sanitize bot entries sent to the client (including `matrizNivel4` unplayed candidates) so unplayed bot hand alternatives are never leaked; expose full alternatives and step-by-step N4 votes only when `modoEntrenamiento === true` or `gameOver === true`.

## 5. Mandatory Verification

After every backend or frontend edit in this module:
1. `node --check <modified_backend_file>` for every touched file in `backend/bot-engine/` and `backend/server.js`.
2. `node backend/test/bot_engine.js` once the unit/benchmark test suite is in place.
3. `npm run lint` in `frontend/` for any frontend change.
4. Confirm zero modifications to `backend/game-engine/`, `backend/analysis-engine/`, `backend/knowledge-engine/`, `backend/statistics-engine/`, `backend/config/rule_opening.json`, `backend/network/sesionEstudio.js`, `backend/network/salas.js`, `backend/network/sesionJuego.js`, and `backend/torneo/`.
