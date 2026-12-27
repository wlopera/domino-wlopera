---
name: torneo-orchestrator
description: >-
  Enforces strict 3-way mode isolation, tournament state-machine invariants
  (16x2 teams, 100-pt matches, round lock, Phase 2 cross-seeding, tiebreakers),
  non-blocking sequential headless simulation, safe snapshot persistence/cleanup
  in backend/torneos_saves/, and visual/facade consistency. Use whenever creating,
  editing, or auditing backend/torneo/* or frontend/src/components/torneo/*.
---

# Tournament Orchestrator Invariants & Implementation Procedure

Use this skill whenever working on the Mundial de Dominó Tournament module (`backend/torneo/`, `frontend/src/context/TorneoContext.jsx`, `frontend/src/components/torneo/`, or its integration hooks in `backend/server.js`, `Inicio.jsx`, `App.jsx`).

## 1. Strict 3-Way Isolation & Visual Preservation

1. **Zero Cross-Coupling:**
   - Never inject tournament state, flags, or callbacks into `backend/network/salas.js`, `backend/network/sesionJuego.js`, or `backend/network/sesionEstudio.js`.
   - Tournament code lives strictly under `backend/torneo/` (REST prefix `/api/torneo/*`, Socket.IO prefix `torneo_*`) and `frontend/src/context/TorneoContext.jsx` + `frontend/src/components/torneo/`.
2. **Core Engines Remain Black Box:**
   - Never modify `backend/game-engine/`, `backend/analysis-engine/`, `backend/knowledge-engine/`, or `backend/statistics-engine/`.
   - Both `sesionTorneo.js` and `runnerHeadless.js` instantiate and call the core engines through their existing public exports.
3. **Frontend Facade & Unchanged Styles/Colors:**
   - Never import `useTorneo` or `TorneoContext` inside `Table.jsx` or `PlayerHand.jsx`. `TorneoGame.jsx` must pass a `facade` object matching the existing contract used by `NetworkGame.jsx`.
   - Preserve existing CSS, colors, and layout of Estudio and Red Local untouched. Scope all tournament styles under `.torneo-*` in `torneo.css`, inheriting the exact existing color palette and typography.
   - Protect tournament entry and `/api/torneo/*` endpoints with `CLAVE_MODO_BOTS`.

## 2. Tournament Domain & State-Machine Invariants

1. **Fixed Roster & Scoring:**
   - Exactly **16 teams × 2 fixed players** (`Venezuela`: 1 human + 1 bot; 15 other countries: 2 bots). Team A occupies seats `{0, 2}` and Team B occupies seats `{1, 3}`.
   - Team generation merges `initial_teams.json` + Gemini API (`GEMINI_API_KEY`, `GEMINI_MODEL`, strict JSON schema validation + timeout) with mandatory fallback to `fallback_teams.json`.
   - Every match plays to **100 points** (`PF`/`PC` = final match score). Win = `1` pt, Loss = `0` pts. Stats per team: `PJ, PG, PP, PF, PC, DIF = PF - PC`.
2. **Phases & Cross-Seeding (Double Round Robin — 6 Rounds):**
   - **Fase 1:** 4 groups (`A, B, C, D`) × 4 teams, double Round Robin (6 rounds × 2 matches/group = 12 matches/group: Rounds 1–3 first leg, Rounds 4–6 return leg repeating R1→R2→R3 so no pair ever repeats consecutively). Top 2 per group advance (8 teams).
   - **Fase 2:** 2 groups (`E, F`) × 4 teams (6 rounds ida y vuelta) with fixed crosses:
     - `E = [1°A, 2°B, 1°C, 2°D]`
     - `F = [2°A, 1°B, 2°C, 1°D]`
   - **Fase 3 (Mesa Final):** 1 group of 4 teams (6 rounds ida y vuelta, 12 matches) to crown the Champion.
3. **Strict Round Lock:**
   - Round `N+1` MUST remain locked until every scheduled match in Round `N` across all active groups has a recorded final result AND the round-close JSON snapshot has been saved.
4. **Deterministic Tiebreakers (Round 7):**
   - **4-way tie (e.g. `3,3,3,3`):** Sort by `DIF` (`1°..4°`), schedule `1° vs 4°` and `2° vs 3°`; Fase 1/2 both winners advance; Mesa Final both winners play Gran Final.
   - **Double tie at top:** Fase 1/2 both advance directly (extra game if total `PG + DIF` tie in Fase 1); Mesa Final plays 1 extra match.
   - **Double tie for 2nd spot (Fase 1/2):** 1st advances directly; tied 2nd/3rd play 1 extra match.
   - **Triple tie at top:** Fase 1/2 highest `DIF` advances directly and the other 2 play 1 extra match; Mesa Final highest `DIF` advances to Grand Final and the other 2 play a preliminary playoff match.
   - **Triple tie for 2nd spot (Fase 1/2):** Top 2 by `DIF` among the tied trio play 1 extra match for the 2nd spot.
   - **Total tie (`PG` and `DIF` equal):** Always schedule **1 extra tiebreaker match** (never coin-flip silently).

## 3. Execution Modes & Non-Blocking Headless Guardrails

1. **Hand Visibility:**
   - `HUMAN_VS_BOTS`: mask non-human hands as `{ left: null, right: null, masked: true }` while `gameOver === false` (including `dealtHands`).
   - `BOTS_VISIBLE`: expose all 4 hands openly to the spectator with normal visual play delays.
2. **Sequential `BOTS_HEADLESS` Safety:**
   - Run batch simulations (group or full round) **sequentially (one match after another, never in parallel)**.
   - Yield control to the Node.js event loop (`setImmediate`) between hands/matches so Estudio and Red Local sockets remain responsive.
   - Enforce explicit upper-bound guards on every loop: max 4-doubles redeals per hand, max moves per hand (≤ 60), max hands per 100-pt match (≤ 40). Abort cleanly with an error instead of looping infinitely.
3. **Full Result & Replay Logging:**
   - Record `{ matchId, winnerTeamId, scoreA, scoreB, gameLog }` for every completed match (both human and bot-simulated) so the Master JSON snapshot supports full resume and replay in `LaboratorioEstudio.jsx`.

## 4. Safe Persistence & Server Cleanup (`backend/torneos_saves/`)

1. **Dedicated Directory:**
   - Never store tournament snapshots inside `backend/repartos/` (which `server.js` wipes on startup). Always store under `backend/torneos_saves/`.
   - Round-close filename format: `torneo_{nombreSanitizado}_{torneoId}_fase{X}_ronda{Y}_completa.json`.
2. **Import & Cleanup Validation:**
   - `POST /api/torneo/importar` must validate JSON schema, version, team counts, phase/round consistency, and match IDs before activating a tournament.
   - `DELETE /api/torneo/saves` must resolve paths strictly inside `TORNEOS_SAVES_DIR`, delete only regular `.json` files (no subdirectories, no path traversal), and return the count of deleted files.

## 5. Mandatory Verification

After every backend or frontend edit in this module:
1. `node --check <modified_backend_file>` for every touched file in `backend/torneo/` and `backend/server.js`.
2. `node backend/test/torneo_engine.js` once the state-machine test suite is in place.
3. `npm run lint` in `frontend/` for any frontend change.
4. Confirm zero changes to `backend/game-engine/`, `backend/analysis-engine/`, `backend/knowledge-engine/`, `backend/statistics-engine/`, `backend/network/salas.js`, `backend/network/sesionJuego.js`, and `backend/network/sesionEstudio.js`.
