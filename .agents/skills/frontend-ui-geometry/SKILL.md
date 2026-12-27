---
name: frontend-ui-geometry
description: >-
  Standard operating procedure for safe edits to React 19 UI components,
  ResponsiveStage scaling, domino board geometry (geometryUtils.js), replay lab,
  and audio/voice hooks in frontend/. Use whenever modifying files in frontend/src/.
---

# Frontend React 19 & Board Geometry Procedure

Use this procedure for every edit inside `frontend/src/`.

## 1. Architectural Guardrails

1. **State-Driven Routing:** `frontend/src/App.jsx` controls `ambiente` (`selector | estudio | red`) without `react-router`. Preserve URL invitation deep-linking (`?(salaId|sala_id)=...&ticket=...`).
2. **Shared Board & Rack Decoupling:**
   - `Table.jsx` and `PlayerHand.jsx` are shared between Modo Estudio (`useGame()`) and Red Local (`game` facade prop passed by `NetworkGame.jsx`).
   - Never couple `Table.jsx`, `PlayerHand.jsx`, `Tile.jsx`, `RoundResultsModal.jsx`, or `ChampionModal.jsx` directly to `NetworkContext`.
3. **ResponsiveStage (`1440×820`) & Scale `--k`:**
   - All game layouts scale uniformly inside `ResponsiveStage.jsx` (`DESIGN_W = 1440`, `DESIGN_H = 820`) with CSS variable `--k`, plus `90°` auto-rotation on portrait touch devices.
   - Any draggable or resizable overlay mounted **inside** `.responsive-stage` must divide pointer deltas by `k` (and un-rotate when rotated). Overlays that should stay viewport-native (`ChatAnalista.jsx`, `LaboratorioEstudio.jsx`, `ConfettiOverlay.jsx`) must render via `createPortal(..., document.body)`.
4. **Seat Ordering:** Relative counter-clockwise positions are `['bottom', 'right', 'top', 'left']` via `((silla - sillaHumano) % 4 + 4) % 4`. Teams are always `{0, 2}` vs `{1, 3}`.

## 2. Domino Geometry Rules (`frontend/src/utils/geometryUtils.js`)

- Tile dimensions are `W = 84`, `H = 42`, `FICHA_GAP = 1.5`.
- Base limits `{ LEFT: 180, RIGHT: 1260, TOP: 120, BOTTOM: 700 }` support both absolute `1440×820` values (`> 1`) and normalized fractions (`<= 1`, used by `MesaEstudio.jsx`).
- **Mandatory Parity Rule:** Every change to the 8-phase placement state machine (`RIGHT → UP → LEFT_HIGH → RIGHT_DOWN → RIGHT_INNER` and `LEFT → DOWN → RIGHT_LOW`) MUST be mirrored in `projectNext` so `.interactive-rect` drop targets stay aligned with actual tile placement.
- Always use resolved limit variables (`leftLimit`, `rightLimit`, `topLimit`, `bottomLimit`) rather than raw `LIMITS.*` constants.

## 3. Mandatory Validation

1. If `frontend/src/utils/geometryUtils.js` was modified, run the 48,000-board regression suite:
   ```powershell
   node frontend/src/utils/geometryRegression.mjs
   ```
   (And run with `--estricto` if auditing 90° corner flushness.)
2. Run Oxlint in `frontend/` for any `.js`/`.jsx` edit:
   ```powershell
   npm --prefix frontend run lint
   ```
3. For structural or import changes, verify production bundle compilation:
   ```powershell
   npm --prefix frontend run build
   ```
   *(Reminder: remember to keep React 19 pure components readable and avoid introducing legacy ESLint-only patterns when Oxlint is the active linter.)*
