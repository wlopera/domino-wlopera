---
name: torneo-ia-orchestrator
description: >-
  Enforces strict v2 isolation for Torneo Bots IA (backend/torneo-ia/ and
  frontend/src/components/torneoIA/) with zero edits to backend/bot-engine/,
  backend/network/*, or backend/core/reglasDomino.js; fixed 100-pt 16x2
  tournament invariants; differentiated bot-engine level/timing/Gemini matrix
  (BOTS_HEADLESS N1 0ms no-Gemini, BOTS_VISIBLE N2 4-5s / 3s-pass no-Gemini,
  HUMAN_VS_BOTS N4 6-8s / 4s-pass 21-Gemini/hand); per-match in-memory
  MemoriaPublica cleanup; dedicated backend/torneos_ia_saves/ persistence; and
  local confetti-dismiss control. Use whenever creating, editing, or auditing
  backend/torneo-ia/* or frontend/src/components/torneoIA/*.
---

# Torneo Bots IA Orchestrator Invariants & Procedure (v2)

Use this skill whenever working on the **Torneo Bots IA** module (`backend/torneo-ia/`, `frontend/src/context/TorneoIAContext.jsx`, `frontend/src/components/torneoIA/`, or its minimal wiring in `backend/server.js`, `Inicio.jsx`, `App.jsx`).

## 1. Strict Isolation & Untouched Dependencies

1. **Zero Cross-Coupling:**
   - Never modify `backend/bot-engine/`, `backend/network/salas.js`, `backend/network/sesionJuego.js`, or `backend/core/reglasDomino.js`.
   - All backend code lives under `backend/torneo-ia/` (REST prefix `/api/torneo-ia/*`, Socket.IO prefix `torneo_ia_*`).
   - All frontend code lives under `frontend/src/context/TorneoIAContext.jsx` and `frontend/src/components/torneoIA/` (CSS scoped under `.torneo-ia-*`).
2. **Permitted Read-Only / Public Consumption:**
   - Consume `backend/core/reglasDomino.js` **only** for legal move validation, turn rotation, inventory, and round closing.
   - Consume `backend/bot-engine/` **only** through its agnostic public exports (`BotDecisionService` and `MemoriaPublica`). Never couple to `sesionBotsAvanzados.js` or `rutasBotsAvanzados.js`.
3. **Frontend Facade, Access & Visual Preservation:**
   - Never import `useTorneoIA` or `TorneoIAContext` inside `Table.jsx` or `PlayerHand.jsx`; `TorneoIAGame.jsx` passes a compatible `facade` object.
   - Do not add an AI Coach/Analyzer modal inside `TorneoIAGame.jsx`.
   - Keep the local toggle/button inside `TorneoIAGame.jsx` / `TorneoIADashboard.jsx` to dismiss `ConfettiOverlay` immediately **without modifying `ConfettiOverlay.jsx`**.
   - Protect `/api/torneo-ia/*` and `torneo_ia_*` with `CLAVE_MODO_BOTS`.

## 2. Competitive Format & State-Machine Invariants

1. **Fixed Roster & Scoring:**
   - Exactly **16 teams × 2 fixed players** (`Venezuela`: 1 human + 1 bot; 15 other countries: 2 bots via Gemini API + mandatory fallback `backend/torneo-ia/data/fallback_teams.json`). Team A `{0, 2}` vs Team B `{1, 3}`.
   - Every match plays to **100 points fixed** (`PF`/`PC` = final score, `DIF = PF - PC`, Win = `1`, Loss = `0`).
2. **Phases, Crosses, Lock & Tiebreakers:**
   - **Fase 1 (A–D):** 4 groups × 4 teams, double Round Robin (6 rounds: R1–R3 ida, R4–R6 vuelta). Top 2 per group advance (8).
   - **Fase 2 (E–F):** `E = [1°A, 2°B, 1°C, 2°D]` and `F = [2°A, 1°B, 2°C, 1°D]`, 6 rounds ida y vuelta. Top 2 per group advance (4).
   - **Fase 3 (Mesa Final):** 1 group of 4 teams, 6 rounds ida y vuelta.
   - **Strict Round Lock:** Round `N+1` remains locked until all matches in Round `N` finish AND the snapshot is written to `backend/torneos_ia_saves/`.
   - **Deterministic Tiebreakers (Round 7):** 4-way, double top, double 2nd, triple top, triple 2nd, and extra match on total `PG + DIF` tie (never silent coin-flips).

## 3. Differentiated Bot-Engine Matrix, Pacing & `MemoriaPublica` Lifecycle

| Mode | Bot Level | Gemini Calls / Hand | Perceived Turn Pacing | Pass Pacing | Hand Visibility |
| :--- | :---: | :---: | :---: | :---: | :--- |
| `BOTS_HEADLESS` | **N1** | `0` (disabled) | `0 ms` | `0 ms` | N/A (simulation) |
| `BOTS_VISIBLE` | **N2** | `0` (disabled) | `4000–5000 ms` (minus compute) | `3000 ms` | All 4 hands open |
| `HUMAN_VS_BOTS` | **N4** | `21` (reset each hand) | `6000–8000 ms` (minus compute) | `4000 ms` | Non-human masked `{ left: null, right: null, masked: true }` while `gameOver === false` (including `dealtHands`) |

1. **`MemoriaPublica` In-Memory Lifecycle (Strict):**
   - Never persist `MemoriaPublica` to disk or embed it in the Master JSON snapshot.
   - Instantiate per match, reset at each new hand, and **explicitly destroy/release** it when the match finishes or `stop()` is called (including `finally` in `runnerHeadlessIA.js`).
2. **Non-Blocking Sequential Headless Guardrails (`N1`):**
   - Run batch simulations sequentially (`async/await`, never in parallel), yielding with `setImmediate` between moves/hands/matches.
   - Enforce loop caps: max 4-doubles redeals per hand (`<= 10`), max moves per hand (`<= 60`), max hands per 100-pt match (`<= 40`).

## 4. Dedicated Persistence & Cleanup (`backend/torneos_ia_saves/`)

- Store round-close snapshots exclusively in `backend/torneos_ia_saves/`: `torneo_ia_{nombreSanitizado}_{torneoId}_fase{X}_ronda{Y}_completa.json`.
- Every Master JSON must carry `tipoTorneo: "BOTS_AVANZADOS"`; `POST /api/torneo-ia/importar` rejects any file without it.
- `DELETE /api/torneo-ia/saves` resolves paths strictly inside `TORNEOS_IA_SAVES_DIR` and removes only regular `.json` files.

## 5. Mandatory Verification

```powershell
node --check backend/torneo-ia/torneoEngine.js
node --check backend/torneo-ia/runnerHeadlessIA.js
node --check backend/torneo-ia/sesionTorneoIA.js
node --check backend/torneo-ia/rutasTorneoIA.js
node backend/test/torneo_ia_engine.js
npm --prefix frontend run lint
```
