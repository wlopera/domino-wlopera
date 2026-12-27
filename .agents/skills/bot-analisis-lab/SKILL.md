---
name: bot-analisis-lab
description: >-
  Enforces strict 6-way mode isolation for Análisis de Bots (backend/bot-analisis/
  and frontend/src/components/botAnalisis/) with zero edits to core engines,
  backend/bot-engine/, backend/torneo/, backend/torneo-ia/, or backend/network/*;
  stateless REST architecture (no Socket.IO or server-side session Maps);
  deterministic replay from portable JSON (dealtHands + starter + historialJugadas[]);
  asymmetric bot evaluation despite all 4 hands being open in UI; always-free
  opening analysis (dual visual+JSON 7-tile loader, no auto-MC); faithful N1-N4
  execution with production Gemini gating plus optional human-controlled manual
  probe; and dual Backend/Gemini chat capped at 3 manual retries on failure. Use
  whenever creating, editing, or auditing backend/bot-analisis/* or
  frontend/src/components/botAnalisis/*.
---

# Bot Análisis Lab Invariants & Procedure

Use this skill whenever working on the **Análisis de Bots** module (`backend/bot-analisis/`, `frontend/src/context/BotAnalisisContext.jsx`, `frontend/src/components/botAnalisis/`, or its minimal wiring in `backend/server.js`, `Inicio.jsx`, `App.jsx`).

## 1. Strict 6-Way Mode Isolation & Untouched Dependencies

1. **Zero Cross-Coupling:**
   - Never modify `backend/game-engine/`, `backend/analysis-engine/`, `backend/knowledge-engine/`, `backend/statistics-engine/`, or `backend/config/rule_*.json`.
   - Never modify `backend/bot-engine/`, `backend/torneo/`, `backend/torneo-ia/`, `backend/network/salas.js`, `backend/network/sesionJuego.js`, `backend/network/sesionEstudio.js`, or `backend/network/analista/*`.
   - All backend code lives strictly under `backend/bot-analisis/` (REST prefix `/api/bot-analisis/*`, protected by `CLAVE_MODO_BOTS`).
   - All frontend code lives strictly under `frontend/src/context/BotAnalisisContext.jsx` and `frontend/src/components/botAnalisis/` (CSS scoped under `.bot-analisis-*`).
2. **Permitted Read-Only / Public Consumption:**
   - Consume core engines (`game-engine`, `analysis-engine`, `knowledge-engine`, `statistics-engine`) strictly as pure/ephemeral instances without mutating live sessions or config files.
   - Consume `backend/bot-engine/` strictly through its agnostic public exports (`BotDecisionService`, `MemoriaPublica`, `reglasSalida`, `heuristicaNivel1`, `monteCarlo`, `orquestadorNivel4`, `geminiStrategist`). Keep the comparative chat system prompt inside `backend/bot-analisis/chatAnalisisService.js`.
3. **Frontend Facade & Access:**
   - Never import `useBotAnalisis` or `BotAnalisisContext` inside `Table.jsx` or `PlayerHand.jsx`. `PartidaLabView.jsx` passes a compatible `facade` object.
   - Protect the 6th card in `Inicio.jsx` (**"Análisis Bots"**) and all `/api/bot-analisis/*` routes with `CLAVE_MODO_BOTS`.

## 2. Stateless REST Architecture & Memory Safety

1. **No Server-Side Sessions or Socket.IO:**
   - Do not register Socket.IO handlers, do not maintain a `Map` of active sessions, and do not spawn background timers in `backend/bot-analisis/`.
   - Keep scenario state (`dealtHands`, `starter`, `historialJugadas[]`, `Undo` stack) in React (`BotAnalisisContext.jsx`).
   - Every backend request reconstructs ephemeral engines in memory, computes the comparison/response, and lets GC release everything immediately on response completion.
2. **Explicit Loop & Payload Guardrails:**
   - Enforce bounded replay (`historialJugadas.length <= 60`) and bounded chat history/message length.
   - Validate all tile sets strictly (exact 7 unique valid domino tiles for opening; exact 28 unique valid domino tiles across 4 hands for matches; legal moves via `game-engine`).

## 3. Portable JSON Schema & Deterministic Reconstruction

1. **Master Export Format (`BOT_ANALISIS_PARTIDA` v1):**
   - Always export `{ tipo: "BOT_ANALISIS_PARTIDA", version: 1, dealtHands, starter, historialJugadas, metadata }` so any initial or advanced mid-hand state can be reimported and resumed with 100% fidelity.
   - Importer must accept both `BOT_ANALISIS_PARTIDA` v1 (with empty or populated `historialJugadas[]`) and backward-compatible `fichas_iniciales` (initial deal format from `RepartoModal.jsx`).
2. **No Invented Engine State:**
   - Never fabricate `MORF`, `MRH`, `pintasGlobal`, `fichas_descubiertas`, or `MemoriaPublica` directly from partial hands. Always reconstruct them via deterministic step-by-step replay of `dealtHands + starter + historialJugadas[]`.
3. **Strict Asymmetric Evaluation Boundary (Zero Cheating):**
   - Although **all 4 hands are displayed uncovered** in *Análisis de Partidas* UI, when invoking Bot Clásico or Bot Avanzado pass **only the turn-player's hand + reconstructed public knowledge** (`MORF`/`MRH` for Classic; `MemoriaPublica` for Advanced). Never leak opponents' or partner's hidden hands into either decision engine.

## 4. Modalities, Faithful `N1–N4` Gemini Gating & Retry Policy

1. **Modality 1 — Análisis de Aperturas:**
   - Opening is **always free** (`requireDoubleSix: false`).
   - Show only the bottom player's 7 tiles; support loading via **both** an interactive 28-tile visual picker and JSON paste/file.
   - Default opening evaluation runs deterministically (Classic `rule_opening.json` vs. Advanced opening doctrine for the chosen level) **without automatic Monte Carlo** to preserve responsiveness; expose MC and Gemini only as explicit on-demand actions.
2. **Modality 2 — Análisis de Partidas:**
   - All 4 hands always visible; human controls all 4 seats via 3 actions per turn: (a) **Apply Bot Clásico**, (b) **Apply Bot Avanzado**, or (c) **play any valid tile manually on the table / pass**.
   - Support multi-step **`Undo`** (popping `historialJugadas[]` and recomputing state cleanly) and **Export JSON** at any point.
3. **Faithful `N1–N4` Gemini Gating + Human-Controlled Manual Probe:**
   - **`N1` / `N2`:** Never call Gemini automatically. Notify in `ComparadorBotsModal` that the level does not use Gemini and offer an optional manual button *"Probar con Gemini (solo análisis)"* controlled by the human.
   - **`N3` / `N4` when production gate triggers** (`< 8%` MC margin in `N3`; local discrepancy or `< 10%` MC margin in `N4`): **execute Gemini automatically**, matching production. If Gemini fails, apply production fallback (`MC #1` / N4 tiebreak) and allow manual retry.
   - **`N3` / `N4` when production gate does NOT trigger** (e.g., `3/3` local consensus or clear MC margin): **do not call Gemini automatically**. Explicitly notify why production skipped Gemini and offer an optional human-controlled *"Probar con Gemini (solo análisis)"* button that does **not** overwrite the official bot verdict.
4. **Dual Chat & Strict Max-3 Retry Policy:**
   - Always provide the deepening Chat inside `ComparadorBotsModal` with explicit mode selection: **Backend (deterministic)** vs. **Gemini (on-demand)**.
   - On any Gemini failure (engine or chat), never silently loop retries: report the structured error and allow **at most 3 manual retries per query (`intento <= 3`)** or waiting at the human's discretion.

## 5. Mandatory Verification

After every backend or frontend edit in this module:
1. `node --check <modified_backend_file>` for every touched file in `backend/bot-analisis/` and `backend/server.js`.
2. `node backend/test/bot_analisis.js` once the test suite exists.
3. `npm run lint` in `frontend/` for any frontend change.
4. Confirm zero modifications to `backend/game-engine/`, `backend/analysis-engine/`, `backend/knowledge-engine/`, `backend/statistics-engine/`, `backend/config/rule_*.json`, `backend/bot-engine/`, `backend/torneo/`, `backend/torneo-ia/`, `backend/network/*`, `Table.jsx`, and `PlayerHand.jsx`.
