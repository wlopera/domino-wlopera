---
name: morf-cognitive
description: >-
  Guides safe inspection and modification of the asymmetric cognitive registry
  (MORF), public MRH state, and 100%-certainty tile deduction. Use when working
  on backend/knowledge-engine/index.js, backend/knowledge-engine/morf.js,
  backend/study-dashboard/studyEngine.js, or analyst MORF consumers.
---

# MORF Cognitive Registry & Deduction Procedure

Use this skill whenever a task involves `morf`, `mrh`, `fallasDetectadas`, `fichas_descubiertas`, `deducirFichasCuadre`, or observer-relative roles.

## 1. Architecture & Responsibility Split

- **`backend/knowledge-engine/morf.js`** (asymmetric per-observer state):
  - `rolDe(observador, jugador, turnOrder)` assigns relative roles: `observador`, `rival_siguiente`, `companero`, `rival_anterior`.
  - `crearMorf(observador, turnOrder)` initializes `registro_jugadores[pid]` with `{ rol_mesa, fallas: [], fichas_descubiertas: [], pintas_jugadas: [] }`.
  - Event mutators: `aplicarJugada`, `aplicarPaso`, `aplicarFallaConfirmada`, `aplicarPintaMuerta`.
- **`backend/knowledge-engine/index.js`** (knowledge consolidation & pure deduction):
  - `construirConocimiento(state, playerId, opts)` aggregates `mrh`, `fichasDetectadas`, `miv.probabilidadTrancaGanada`, `extremosTacticos`, `pintaSalidaDeJugador`, and `morf`.
  - `deducirFichasCuadre(state, playerId)` computes 100%-certainty tiles: for each suit `v`, if excluding all players in `fallasDetectadas` for `v` plus `observador` leaves **exactly 1** player `X` AND `X` has previously played a tile containing `v`, all unseen tiles of `v` (not on board and not in observer's hand) are assigned to `X`.
  - `refrescarMorfFichas(state)` wipes and recomputes `fichas_descubiertas` across all observers using `deducirFichasCuadre`.

## 2. Invariants & Purge Rules

1. **Pure Recalculation:** Never populate `fichas_descubiertas` by hand-crafting values in sessions or UI. Always flow through `refrescarMorfFichas()` → `deducirFichasCuadre()`.
2. **Dead Suit Exclusion:** Once a suit enters `pintasMuertas`, `aplicarPintaMuerta` must purge it from both `pintas_jugadas` and `fichas_descubiertas` for every observer.
3. **Pass & Confirmed Failure Purges:** Passes (`aplicarPaso`) and confirmed yellow-light failures (`aplicarFallaConfirmada`) add the suit to the failing player's `fallas` and trigger `purgarPinta` before `refrescarMorfFichas` recalculates certainties.
4. **Turn-Order Consistency:** Always pass the session's real `turnOrder` (`TURN_ORDER` in Modo Estudio: `['HUMANO_WLOPERA', 'BOT_MARIA', 'BOT_CARLOS', 'BOT_VIOLETA']`; `sala.turnOrder` in Red Local) into `crearMorf`. A reversed roster swaps `rival_anterior` and `rival_siguiente`.

## 3. Known Audit Caveats to Watch For

- **`purgarPinta` scope in `morf.js`:** Currently removes the suit from `pintas_jugadas` of **all** players in that observer's registry (not only the passing player). Do not change this behavior silently unless explicitly requested by the user.
- **Yellow semáforo hand check:** `sesionEstudio.js` and `sesionJuego.js` trigger `YELLOW` / `aplicarFallaConfirmada` when `delayType === 'TIEMPO_APREMIO'` OR when the player's actual remaining hand reaches `0` in `pintaConectada`.
- **`analisisNativo.js` replay roster:** Must remain aligned with `TURN_ORDER` (`['HUMANO_WLOPERA', 'BOT_MARIA', 'BOT_CARLOS', 'BOT_VIOLETA']`) when reconstructing MORF during replays.

## 4. Verification Steps

1. Run syntax validation on all touched knowledge/study modules:
   ```powershell
   node --check backend/knowledge-engine/index.js
   node --check backend/knowledge-engine/morf.js
   node --check backend/study-dashboard/studyEngine.js
   ```
2. Verify no `fichas_descubiertas` entry contains a suit present in `pintasMuertas` or a tile already on `state.board` or in the observer's own hand.
