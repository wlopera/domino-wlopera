---
name: bots-avanzados-engine
description: >-
  Enforces strict v2 isolation for Bots Avanzados (backend/bot-engine/ and
  frontend/src/components/botsAvanzados/), pure core preservation
  (backend/core/reglasDomino.js), self-contained MemoriaPublica, 2-layer
  beliefs (Layer A 100% certainty vs Layer B board probabilities), opening
  deadlock veto, N1-N4 decision cascade + cumulative N5+ invariants
  (N5 implemented; N6 Leyenda and N7 Dios approved in plan/bots_niveles_6_y_7.md:
  uniform bot level per table N1-N7, + fast-play public signal gate for bots
  N5-N6 only, Layer A/B + Sudoku deductions, zero human UI aids, ~2.8s name flash,
  Solver Alpha-Beta + bounded MC + independent Gemini, N7 server-only perfect
  info with 0 MC / 0 Gemini / no + / 2.5-3.5s pacing), persistence in
  backend/bots_ia_saves/, MC post-round audit, live Gemini consultor, and
  anti-spoiler Coach/Audit modal contracts. Use whenever creating, editing, or
  auditing backend/bot-engine/* or frontend/src/components/botsAvanzados/*.
---

# Bots Avanzados Engine Invariants & Procedure (v2)

Use this skill whenever working on the Bots Avanzados module (`backend/bot-engine/`, `frontend/src/context/BotsAvanzadosContext.jsx`, `frontend/src/components/botsAvanzados/`, or its wiring in `backend/server.js`, `Inicio.jsx`, `App.jsx`).

## 1. Strict Isolation & Core Preservation

1. **Zero Cross-Coupling:**
   - Never inject Bots Avanzados session UI state into `backend/network/salas.js`, `backend/network/sesionJuego.js`, or `backend/torneo-ia/`.
   - All backend AI engine and session code lives under `backend/bot-engine/` (REST prefix `/api/bots-ia/*`, Socket.IO prefix `bots_ia_*`).
   - Guest VIP isolated wrapper lives in `backend/bot-engine/sesionGuest.js` (consumed by `server.js` under `GUEST` role — see `v2-security-invites` skill).
   - All frontend code lives under `frontend/src/context/BotsAvanzadosContext.jsx` and `frontend/src/components/botsAvanzados/` (`BotsAvanzadosConfigModal.jsx`, `BotsAvanzadosGame.jsx`, `AnalizadorIAModal.jsx`, `ConsultorJugadaGemini.jsx`, `botsAvanzados.css`).
2. **Pure Core Remains Untouched:**
   - Never modify `backend/core/reglasDomino.js` to work around UI, socket, or persistence issues.
   - `sesionBotsAvanzados.js` and `sesionGuest.js` consume `backend/core/reglasDomino.js` **only** for legal move validation, turn rotation, inventory, and round closing.
3. **Frontend Facade, Access & Visual Preservation:**
   - Never import `BotsAvanzadosContext` inside `Table.jsx` or `PlayerHand.jsx`; `BotsAvanzadosGame.jsx` passes a compatible `facade` object.
   - Scope styles under `.bots-ia-*` in `botsAvanzados.css`.
   - Protect `/api/bots-ia/*` and `bots_ia_*` with `CLAVE_MODO_BOTS` / authenticated Admin access.
4. **Agnostic Service Interface & Uniform Table Level:**
   - `BotDecisionService.getMove(snapshot, botId, perfil)` has zero Express/Socket.IO dependencies and is reused across: **Bots Avanzados**, **Multijugador en Red**, **Torneo Bots IA**, and **Guest VIP**.
   - **Mandatory Uniform Level (implemented `N1–N5`; approved extension `N1–N7` in `plan/bots_niveles_6_y_7.md`):** All bots seated at the same table MUST share the exact same level (no mixed-level tables). Official selector labels: `N1: Básico`, `N2: Táctico`, `N3: Estratega`, `N4: Experto`, `N5: Gran Maestro` (**default in all 4 channels**), `N6: Leyenda`, `N7: Dios (Rayos X)`. `N1–N6` apply across all 4 modes (`BOTS_HEADLESS` stays `N1` at `0 ms`). **`N7` is allowed ONLY in `BOTS_IA` and private `HUMANO` rooms with mandatory warning** — backend MUST reject `N7` in `TORNEO_IA` and `GUEST`.
5. **Perceived Turn Pacing:**
   - `sesionBotsAvanzados.js` enforces a configurable `4000–5000 ms` total perceived delay per bot move for `N1–N4` (subtracting real compute time).
   - For **`N5` and `N6` bots exclusively**, fast-play (`+`) moves target **`2000–4000 ms`** and normal moves target **`5000–7000 ms`** (subtracting real compute time; `0 ms` in headless). The visual flash never requires exact delay precision.
   - For **`N7` bots** (approved spec), **never emit `+` or name flash** (`pensadaRapida: false` always) and enforce a constant **`2500–3500 ms`** pacing per move.

## 2. Data Model & 100%-Certainty Invariants

1. **Self-Contained `MemoriaPublica` (`memoriaPublica.js`):**
   - Instantiated **per session/match** (never global/singleton) and updated solely from public events (`INICIO_DE_MANO`, `ALGUIEN_JUGO`, `ALGUIEN_PASO`).
   - Uses native `{ left, right }` tile format internally; serializes to `"6-4"` / `"J1..J4"` only at the Gemini adapter boundary (`geminiStrategist.js`).
   - Doubles count **once** in `inventarioPintas[0..6]`, `faltantes[p] = 7 - jugadas[p]`, dead suit at `faltantes[p] === 0`.
2. **Strict 2-Layer Belief Separation (`modeloCreencias.js`):**
   - **Layer A (100% mathematical certainty):** `fallasConfirmadas`, `pintasMuertas`, constraint propagation (`fichasDetectadas100`, `fallasExtendidas100`), and — **exclusively for `N5+` bots** — guaranteed void of the played/hit suit `P` when a bot `N5+` emits `+` on a regular hit or forced `[6|6]` opening. Only Layer A may drive move legality, Exact Solver hard constraints, and deadlock veto/planning.
   - **Layer B (pure board probabilities — no human turn-timing heuristics):** soft weights from public play history (plus, **exclusively for `N5+`**, free-opening `+` strength `>= 3` tiles and non-`+` retention evidence when tiles remain) used solely to weight Monte Carlo determinizations, Solver worlds, and Gemini context. Never read hidden hands.
3. **Strict Deadlock (Tranca) Rule:**
   - Never voluntarily close/trancar unless worst-case math guarantees **100% certainty** of winning by team points. Veto any non-guaranteed closing move if another legal move exists. `N5+` adds proactive winning-deadlock planning without ever weakening this 100% veto.
4. **Public Fast-Play Signal (`+`) Gate & Per-Match Toggle (`plan/bot_mejoras_tutor.md`):**
   - **Approved per-match rule (Fase A):** Fast-play `+` and the violet name flash (`3 s`, `0px` layout shift) are controlled by a per-match boolean `usarSenalRapida` (**default `false` / OFF**), selectable **exclusively for `N4–N7`** and strictly forced to `false` in `N1–N3`. When `usarSenalRapida === false`, zero `+` events are emitted, zero Layer A/B `+` deductions run, bot pacing stays uniform, and no violet flash triggers. Persist `usarSenalRapida` in `backend/bots_ia_saves/` so replay and post-game audit mirror match rules.
   - **Exact emission rules (doubles count as `1` tile):**
     1. Free opening (no forced `[6|6]`): emit `+` if the player holds `>= 3` tiles of the opened suit (including the double itself).
     2. Forced opening (`[6|6]` round 1): do **not** apply the `>= 3` rule, but **do** emit `+` if `[6|6]` was the player's sole `6` (`0` sixes remaining).
     3. Any other turn: emit `+` if hitting end `P` leaves `0` additional tiles of `P` in hand.
   - **Zero human UI aids:** Expose only the minimal public event for the temporary violet flash (`~3 s`, `0px` layout shift, via `game` facade). Never display or store discovered tiles, deduced voids, or persistent `+` markers on the live table for humans.
5. **`N7` Server-Only Perfect Info & Zero-Leak Invariant (approved spec):**
   - Pass the real full deal to `N7` ONLY through an internal server-only parameter inside `BotDecisionService` (never inside `MemoriaPublica`, Socket.IO `gameState`, live `bots_ia_saves/` snapshots, or `AnalizadorIAModal`/Coach/`ConsultorJugadaGemini` payloads while `gameOver === false`).

## 3. Opening Doctrine & 5-Level Cumulative Decision Cascade

1. **Free Opening (`board.length === 0`) — `reglasSalida.js`:**
   - Round 1 (`requireDoubleSix === true`): `[6|6]` immediately (`0 ms`).
   - Priority: naked high doubles (`6-6 > 5-5 > 4-4`) → monopoly (7) / super-violin (6) → violin (5) / majority (4) → protected doubles → small naked doubles (`3-3..0-0`) → balanced mixed tile linking 2 strongest suits.
2. **Mid/Endgame (`board.length >= 1`) — `botDecisionService.js`:**
   - Legal moves → mirror dedup (`left === right`) → 100% deadlock veto → `evaluarFinalDosFichas` (`0 ms`, forced 2-turn self-domino).
   - Single remaining candidate / immediate domino / guaranteed tranca → play immediately (`0 ms`).
   - **N1 (`< 5 ms`):** `heuristicaNivel1.js` (no MC, no Gemini).
   - **N2:** Weighted MC (`40` playouts/option, `800 ms` timeout) or **Exact Alpha-Beta Solver** (`solverFinales.js`, `<= 7` hidden tiles).
   - **N3:** Weighted MC (`80` playouts/option, `1000 ms` timeout) or Exact Solver + **independent Gemini** (`consultarGeminiBot`, zero MC percentages/rankings) only if `(top1 - top2) < 8%` and hand cap allows.
   - **N4 (`evaluadorNivel4.js` + `orquestadorNivel4.js`):** Step 1 (basic stats + 2-tile alignment) + Step 2 (Exact Solver `<= 7` hidden tiles or MC `150` playouts/option, `1500 ms` timeout) + Step 4 (cooperative heuristic on Layer A + `rolMano` + `alertaRivalUnaFicha`). If `3/3` agree, skip Gemini; on local disagreement or margin `< 10%`, invoke Step 3 (`consultarGeminiNivel4`, independent of MC). Final Matrix: consensus `>= 3` votes (with `difPuntosProm` tie safeguard) or Phase-Weighted Normalized Utility (`inicio / desarrollo / final`).
   - **N5 (`N5 ⊃ N4 ⊃ N3 ⊃ N2 ⊃ N1`, implemented):** Strict cumulative inheritance of all `N1–N4` rules and safeguards, plus `+` signal emission/interpretation (`N5`/`N6` gate), Layer A/B `+` beliefs, 2-ply tactical horizon (opponent + partner responses), relative hand reading, proactive winning-deadlock planning, and `N4`-style selective independent Gemini enriched with public `+` history (still governed by `GeminiGuard`).
   - **N6 (`N6 ⊃ N5`, approved in `plan/bots_niveles_6_y_7.md`, pending):** 100% clean cumulative inheritance plus fixed-point Sudoku/CSP constraint propagation in Layer A (closed suits + remaining hand count + `[A|B]` deduction + `+` from `N5`/`N6` bots), Venezuelan opening book (first 4 turns, **Layer B only**), 168-pip pressure tracker, 4-ply horizon, filtered MC (`> 14` hidden) / PIMC-Solver `Alpha-Beta` (`<= 14` hidden), selective independent Gemini on disagreement (`GeminiGuard` in `GUEST`), budget **`<= 1500 ms`** with `setImmediate`.
   - **N7 (approved in `plan/bots_niveles_6_y_7.md`, pending):** Server-only perfect info using selective reuse (core/mirrors/`0 ms` shortcuts, `N1` move ordering, `reglasSalida` only for ordering/tiebreak, `N4–N6` cooperative/168-pip/`WIN_SCORE=100` leaf evaluation) and a single cooperative **Iterative Deepening `Alpha-Beta` + transposition table** engine (`solverFinales.js`). **Omits** Layer A/B/Sudoku/opening book, `determinizador`/`monteCarlo`, `geminiStrategist` (`0` quota), `+` signal, and multi-engine voting. All 3 bots at the table run `N7` uniformly (human-legible tiebreak `<= 2` pips for partner seat). Budget **`<= 700 ms`** with `setImmediate` and guaranteed fallback from depth `>= 2`.
3. **Loop & Event-Loop Guardrails:**
   - Determinizer (`determinizador.js`) enforces retry cap (`50`) with clean fallback.
   - MC playouts enforce max turns (`<= 60`) and yield via `setImmediate` so active sockets never stall.

## 4. Persistence, MC Audit, Live Gemini Consultor & Anti-Spoiler Modal

1. **Partida Persistence (`persistenciaBots.js` → `backend/bots_ia_saves/`):**
   - Stores one JSON per match updated on round completion; sanitize IDs against path traversal; never write to `backend/torneos_ia_saves/` or `backend/data/`.
   - **Exclusive to `N5+`:** persist `+` fast-play events in the match JSON so Replay and post-round Audit reconstruct exact `N5+` beliefs. Never persist `+` for `N1–N4`.
2. **Post-Round MC Audit & Post-Match "Tutor de Partida IA" (`auditorPartida.js`, `TutorPartidaModal.jsx`):**
   - Reconstructs `MemoriaPublica` step by step without reading future moves (respecting the match's `usarSenalRapida` flag), yields with `setImmediate`, and classifies moves (`optima`, `imprecision`, `error`, `error_grave`).
   - **Approved Tutor modal (`plan/bot_mejoras_tutor.md`, Fases B1–B2):** Chess-style classification (`!!`, `!`, `?!`, `?`, `??`, `✦`), `0–100%` precision, turn-by-turn advantage curve, and key-moment comparison (`Tu jugada` vs. `Mejor opción`) computed **100% locally in backend (`0` Gemini quota)**; selective Gemini instructor diagnosis (`POST /api/bots-ia/tutor-explicacion`) runs strictly on demand and only for finished/saved matches (`gameOver === true`, 100% anti-spoiler).
3. **REST Routes (`rutasBotsAvanzados.js` under `/api/bots-ia/*`):**
   - `GET /config`, `POST /coach-mc`, `POST /coach-gemini`, `POST /resumen-mano`, `GET /partidas`, `GET /partidas/:id`, `DELETE /partidas`, `DELETE /partidas/:id`, `POST /replay-actual`, `POST /auditar-partida`, `POST /preguntar-jugada`.
4. **Anti-Spoiler, Clean Live UI & Auto-Pause (`AnalizadorIAModal.jsx` + `ConsultorJugadaGemini.jsx`):**
   - Opening the modal emits `bots_ia_pausar(true)`; closing emits `false`.
   - `coach-mc` / `coach-gemini` only read `memoriaPublica` + human hand.
   - While `gameOver === false` and training/view-tiles flags are off, sanitize bot decision entries and `ConsultorJugadaGemini` payloads so hidden bot hands never leak — **including in `N7` matches (100% Fair Play while `gameOver === false`, reveal/audit only after round end or replay)**.
   - On live tables, keep bot names compact (`N1`..`N7`) in `PlayerHand` and show a minimalist read-only level badge (`0px` layout shift) in the match header (strictly informational in `GuestBotsGame.jsx`).

## 5. Mandatory Verification

```powershell
node --check backend/bot-engine/botDecisionService.js
node --check backend/bot-engine/rutasBotsAvanzados.js
node --check backend/bot-engine/sesionBotsAvanzados.js
node --check backend/bot-engine/persistenciaBots.js
node --check backend/bot-engine/auditorPartida.js
node backend/test/bot_engine.js
npm --prefix frontend run lint
```
