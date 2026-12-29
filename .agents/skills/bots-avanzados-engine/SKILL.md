---
name: bots-avanzados-engine
description: >-
  Enforces strict v2 isolation for Bots Avanzados (backend/bot-engine/ and
  frontend/src/components/botsAvanzados/), pure core preservation
  (backend/core/reglasDomino.js), self-contained MemoriaPublica, 2-layer
  beliefs (Layer A 100% certainty vs Layer B board probabilities), opening
  doctrine (6-6, 5-5, 4-4 priority), 100%-certainty deadlock veto, N1-N4
  decision cascade (Solver Alpha-Beta + bounded MC + independent Gemini),
  persistence in backend/bots_ia_saves/, MC post-round audit, live Gemini
  consultor, and anti-spoiler Coach/Audit modal contracts. Use whenever
  creating, editing, or auditing backend/bot-engine/* or
  frontend/src/components/botsAvanzados/*.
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
4. **Agnostic Service Interface:**
   - `BotDecisionService.getMove(snapshot, botId, perfil)` has zero Express/Socket.IO dependencies and is reused across: **Bots Avanzados (`N1–N4`)**, **Multijugador en Red (`N4` replacement bots)**, **Torneo Bots IA (`N1/N2/N4`)**, and **Guest VIP (`N4`)**.
5. **Perceived Turn Pacing (4–5 s Exclusive to Bots Avanzados):**
   - `sesionBotsAvanzados.js` enforces a configurable `4000–5000 ms` total perceived delay per bot move (subtracting real compute time).

## 2. Data Model & 100%-Certainty Invariants

1. **Self-Contained `MemoriaPublica` (`memoriaPublica.js`):**
   - Instantiated **per session/match** (never global/singleton) and updated solely from public events (`INICIO_DE_MANO`, `ALGUIEN_JUGO`, `ALGUIEN_PASO`).
   - Uses native `{ left, right }` tile format internally; serializes to `"6-4"` / `"J1..J4"` only at the Gemini adapter boundary (`geminiStrategist.js`).
   - Doubles count **once** in `inventarioPintas[0..6]`, `faltantes[p] = 7 - jugadas[p]`, dead suit at `faltantes[p] === 0`.
2. **Strict 2-Layer Belief Separation (`modeloCreencias.js`):**
   - **Layer A (100% mathematical certainty):** `fallasConfirmadas`, `pintasMuertas`, and constraint propagation (`fichasDetectadas100`, `fallasExtendidas100`). Only Layer A may drive move legality and the deadlock veto.
   - **Layer B (pure board probabilities — no turn-timing heuristics):** soft weights from public play history used solely to weight Monte Carlo determinizations, Solver worlds, and Gemini context. Never read hidden hands.
3. **Strict Deadlock (Tranca) Rule:**
   - Never voluntarily close/trancar unless worst-case math guarantees **100% certainty** of winning by team points. Veto any non-guaranteed closing move if another legal move exists.

## 3. Opening Doctrine & 4-Level Decision Cascade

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
3. **Loop & Event-Loop Guardrails:**
   - Determinizer (`determinizador.js`) enforces retry cap (`50`) with clean fallback.
   - MC playouts enforce max turns (`<= 60`) and yield via `setImmediate` so active sockets never stall.

## 4. Persistence, MC Audit, Live Gemini Consultor & Anti-Spoiler Modal

1. **Partida Persistence (`persistenciaBots.js` → `backend/bots_ia_saves/`):**
   - Stores one JSON per match updated on round completion; sanitize IDs against path traversal; never write to `backend/torneos_ia_saves/` or `backend/data/`.
2. **Post-Round MC Audit (`auditorPartida.js`):**
   - Reconstructs `MemoriaPublica` step by step without reading future moves, yields with `setImmediate`, and classifies moves (`optima`, `imprecision`, `error`, `error_grave`).
3. **REST Routes (`rutasBotsAvanzados.js` under `/api/bots-ia/*`):**
   - `GET /config`, `POST /coach-mc`, `POST /coach-gemini`, `POST /resumen-mano`, `GET /partidas`, `GET /partidas/:id`, `DELETE /partidas`, `DELETE /partidas/:id`, `POST /replay-actual`, `POST /auditar-partida`, `POST /preguntar-jugada`.
4. **Anti-Spoiler & Auto-Pause (`AnalizadorIAModal.jsx` + `ConsultorJugadaGemini.jsx`):**
   - Opening the modal emits `bots_ia_pausar(true)`; closing emits `false`.
   - `coach-mc` / `coach-gemini` only read `memoriaPublica` + human hand.
   - While `gameOver === false` and training/view-tiles flags are off, sanitize bot decision entries and `ConsultorJugadaGemini` payloads so hidden bot hands never leak.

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
