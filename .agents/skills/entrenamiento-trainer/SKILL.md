---
name: entrenamiento-trainer
description: >-
  Enforces strict 7-way mode isolation for Entrenamiento Interactivo / Domino
  Trainer (backend/entrenamiento/ and frontend/src/components/entrenamiento/)
  with zero edits to core engines, backend/bot-engine/, backend/torneo/,
  backend/torneo-ia/, backend/bot-analisis/, or backend/network/*; 3 read-only
  N4 bots with strict hand/dealtHands masking and 5s grace-period session/timer
  cleanup; modular 100%-deterministic public question generation (Capa A +
  168-pip constant + early fallback + anti-luck re-verification); structured
  non-text controls; draggable/minimizable modal with reopen button, 4 lifelines
  (50/50, logic hint, table spotlight, pass log), and player-color facade toggle;
  zero-stress configurable level/focus/timing modes; pure vs. assisted metrics;
  and portable multi-attempt JSON persistence in backend/entrenamiento_saves/.
  Use whenever creating, editing, or auditing backend/entrenamiento/* or
  frontend/src/components/entrenamiento/*.
---

# Entrenamiento Interactivo (Domino Trainer) Invariants & Procedure

Use this skill whenever working on the **Entrenamiento Interactivo** module (`backend/entrenamiento/`, `frontend/src/context/EntrenamientoContext.jsx`, `frontend/src/components/entrenamiento/`, or its minimal wiring in `backend/server.js`, `Inicio.jsx`, `App.jsx`).

## 1. Strict 7-Way Mode Isolation & Read-Only Consumption

1. **Zero Cross-Coupling:**
   - Never modify `backend/game-engine/`, `backend/analysis-engine/`, `backend/knowledge-engine/`, `backend/statistics-engine/`, or `backend/config/rule_*.json`.
   - Never modify `backend/bot-engine/`, `backend/torneo/`, `backend/torneo-ia/`, `backend/bot-analisis/`, `backend/network/salas.js`, `backend/network/sesionJuego.js`, `backend/network/sesionEstudio.js`, or `backend/network/analista/*`.
   - All backend code lives strictly under `backend/entrenamiento/` (REST prefix `/api/entrenamiento/*` protected by `CLAVE_MODO_BOTS`; Socket.IO events prefixed `entrenamiento_*`).
   - All frontend code lives strictly under `frontend/src/context/EntrenamientoContext.jsx` and `frontend/src/components/entrenamiento/` (CSS scoped under `.trainer-*`).
2. **Permitted Read-Only Consumption:**
   - Consume `backend/game-engine/` strictly for move legality and turn rotation (`isJugadaValida`, `listarJugadasValidas`, `tieneJugadasValidas`, `nextTurn`).
   - Consume `backend/bot-engine/` strictly through its agnostic exports (`BotDecisionService` at **N4**, `MemoriaPublica`, `modeloCreencias` **Capa A**).
3. **Frontend Facade & Player-Color Toggle:**
   - Never import `useEntrenamiento` or `EntrenamientoContext` inside `Table.jsx` or `PlayerHand.jsx`. `EntrenamientoGame.jsx` passes a compatible `facade` object.
   - Expose the **Colores por jugador (ON/OFF)** toggle via the facade reusing existing `Tile.jsx` / `utils/devColors.js` styling without modifying core table geometry or `Tile.jsx` contracts.
   - Protect the 7th card in `Inicio.jsx` (**"Entrenamiento"**) and all `/api/entrenamiento/*` endpoints with `CLAVE_MODO_BOTS`.

## 2. Session Lifecycle, N4 Opponents & Anti-Spoiler Guarantees

1. **N4 Opponents & Strict Masking:**
   - All 3 bot seats run exclusively at level **`N4`** (visual turn pacing `4000–5000 ms` and Gemini quota per hand configured in `entrenamiento_config.json`, with automatic local fallback when `GEMINI_API_KEY` is absent).
   - While `gameOver === false`, mask all 3 bots' hands and their entries in `dealtHands` as `{ left: null, right: null, masked: true }`.
   - Never include correct answers, explanations, or hidden bot tiles inside `entrenamiento_gameState`.
2. **Grace-Period Session & Timer Cleanup:**
   - On client disconnect/reload, start a `5000 ms` grace timer. If the client does not reconnect in time, call `stop()` cleanly to clear all pending `setTimeout` handles, release `MemoriaPublica`, and delete the session from server RAM.
   - Never lose saved JSON progress on RAM cleanup (`backend/entrenamiento_saves/` remains intact on disk).

## 3. Question Engine & Pedagogical UX Invariants

1. **Trigger & Turn Control:**
   - Fire a question on **every human turn** before the human acts — **including turns with no valid moves** (the human still decides when to click *Pasar*) — **except** on the first tile of a hand when the human is the starter (`board.length === 0`).
   - The modal (`PreguntaTrainerModal.jsx`) must always be **draggable (movable)** and **minimizable/closable** so the board stays visible; provide a persistent button on the table to reopen the pending question at any time.
   - Always allow **Saltar** (skip/postpone without penalty) and, on wrong answers, expose an explicit **"Ver respuesta y explicación"** action with step-by-step justification grounded in real plays/passes.
2. **100%-Deterministic Public Truth (Zero Spoiling / Zero Hallucination):**
   - Generate questions, correct answers, lifelines, and explanations strictly from **public board/pass history + the human's own hand + Capa A 100%-certainty deduction**.
   - Never claim a bot holds a specific tile unless Capa A / mathematical elimination guarantees it at 100%.
   - Enforce domino math invariants: doubles count **once** per suit (`faltantes[p] = 7 - pintasGlobal[p]`); double-six set pip sum is always **`168`** (`faltantesTotal = 168 - puntosMesa`, `puntosOcultos = 168 - puntosMesa - puntosManoHumano`).
3. **Modular Extensibility, Fallback & Anti-Luck:**
   - Keep generators modular inside `backend/entrenamiento/preguntas/` (extensible registry by skill axis: *Memoria*, *Conteo tantos*, *Conteo pintas*, *Fallas*, *Deducción 100%*, *Táctica/Tranca*).
   - Guarantee early-turn fallback (event/tile/open-end/pip questions when no passes or 100% deductions exist yet), avoid repeating identical templates in consecutive turns, and support **anti-luck re-verification** (re-asking a previously verified fact from another angle).
4. **Structured Inputs Only & 4 Lifelines:**
   - Use structured inputs only (**single-choice**, **multi-select**, **visual tile picker**, **visual seat/bot picker**); never rely on brittle free-text parsing.
   - Support the 4 lifelines (`50/50`, `Pista lógica`, `Lupa en mesa`, `Bitácora de pases`) and track **Acierto puro** (no lifelines and player colors OFF) separately from **Acierto asistido**.
5. **Zero-Stress Configuration:**
   - Default to relaxed timing (`Relajado`, no visible countdown pressure) while recording response time silently; allow configuring **Nivel** (`Básico/Intermedio/Avanzado/Adaptativo`), **Modo Enfoque**, and **Manejo de tiempos** (`Relajado/Medición visible/Desafío cronometrado`).

## 4. Persistence & Multi-Attempt Replay (`backend/entrenamiento_saves/`)

1. **Dedicated Directory & Safe Cleanup:**
   - Store all persistent files strictly in `backend/entrenamiento_saves/` (never inside `backend/repartos/`, `backend/torneos_saves/`, or `backend/torneos_ia_saves/`).
   - Sanitize filenames and restrict `DELETE /api/entrenamiento/saves` strictly to regular `.json` files inside `ENTRENAMIENTO_SAVES_DIR` (prevent path traversal).
2. **Portable Schema (`ENTRENAMIENTO_DOMINO` v1):**
   - Persist `perfil_<usuario>.json` (skill radar across 5+ axes, response-time averages, pure vs. assisted counters, preferences) and trainable match files (`tipo: "ENTRENAMIENTO_DOMINO"`, `version: 1`) containing `manos[]` (`dealtHands + starter + historialJugadas[]`, compatible with `LaboratorioEstudio`) and `intentos[]`.
   - When replaying a saved match (`entrenamiento_repetir_partida`), reuse the exact stored deal (`dealtHands + starter`), append a new attempt entry to `intentos[]`, and compute attempt-over-attempt progress deltas without mutating prior attempts.
3. **Post-Hand Summary:**
   - At the end of every hand, emit `entrenamiento_resumen_mano` summarizing pure vs. assisted accuracy, response times, and all failed/skipped questions with their correct answers and explanations.

## 5. Mandatory Verification

After every backend or frontend edit in this module:
1. `node --check <modified_backend_file>` for every touched file in `backend/entrenamiento/` and `backend/server.js`.
2. `node backend/test/entrenamiento_engine.js` once the test suite exists.
3. `npm run lint` in `frontend/` for any frontend change.
4. Confirm zero modifications to `backend/game-engine/`, `backend/analysis-engine/`, `backend/knowledge-engine/`, `backend/statistics-engine/`, `backend/config/rule_*.json`, `backend/bot-engine/`, `backend/torneo/`, `backend/torneo-ia/`, `backend/bot-analisis/`, `backend/network/*`, `Table.jsx`, and `PlayerHand.jsx`.
