---
name: frontend-ui-geometry
description: >-
  Standard operating procedure for safe edits to React 19 UI components,
  AuthContext v2 routing, ResponsiveStage scaling, domino board geometry
  (geometryUtils.js), turn hierarchy & cursor rules, strict 2-click tile
  flight (vueloCoordenadas.js, useVueloFicha.js, FichaVoladoraOverlay.jsx),
  and audio synchronization in frontend/. Use whenever modifying files in
  frontend/src/.
---

# Frontend React 19, Board Geometry & Tile Flight Procedure (v2)

Use this procedure for every edit inside `frontend/src/`.

## 1. Architectural Guardrails

1. **State-Driven Zero Trust Routing (`frontend/src/App.jsx`):**
   - Controlled by `AuthContext` without `react-router`:
     - Unauthenticated root → `AccesoRestringido.jsx` (no Socket.IO initialized).
     - Public multiplayer ticket URL (`?salaId=...&ticket=...` when `publicAccessEnabled === true`) → `NetworkProvider` / `RedLayout`.
     - VIP invite (`?invite=<token>` or `role === 'GUEST'`) → `InvitacionGuestView.jsx` → `GuestBotsGame.jsx`.
     - Authenticated `ADMIN` / `SUPER_ADMIN` → `Inicio.jsx` (3 modes: `bots_ia`, `red`, `torneo_ia`, plus `super_admin` panel for `SUPER_ADMIN`).
2. **Shared Board & Rack Decoupling:**
   - `Table.jsx`, `PlayerHand.jsx`, `Tile.jsx`, `BarraColocar.jsx`, `BarajandoOverlay.jsx`, `RoundResultsModal.jsx`, and `ConfettiOverlay.jsx` are shared pure UI components.
   - Never couple them directly to `NetworkContext`, `BotsAvanzadosContext`, `TorneoIAContext`, or `AuthContext`; each live mesa (`NetworkGame.jsx`, `BotsAvanzadosGame.jsx`, `TorneoIAGame.jsx`, `GuestBotsGame.jsx`) passes a symmetric `facade` prop.
3. **ResponsiveStage (`1440×820`) & Scale `--k`:**
   - All live game layouts scale uniformly inside `ResponsiveStage.jsx` (`DESIGN_W = 1440`, `DESIGN_H = 820`) with CSS variable `--k`, plus `90°` auto-rotation on portrait touch devices.
   - Overlays that depend on stage coordinates (such as `FichaVoladoraOverlay.jsx`) must render via `createPortal` **inside `.responsive-stage`** and project rects through `vueloCoordenadas.js`. Viewport-native overlays (such as `ConfettiOverlay.jsx`) render via `createPortal(..., document.body)`.
4. **Seat Ordering:** Relative counter-clockwise positions are `['bottom', 'right', 'top', 'left']` via `((silla - sillaHumano) % 4 + 4) % 4`. Teams are always `{0, 2}` vs `{1, 3}`.

## 2. Domino Geometry Rules (`frontend/src/utils/geometryUtils.js`)

- Tile dimensions are `W = 84`, `H = 42`, `FICHA_GAP = 1.5`.
- Base limits `{ LEFT: 180, RIGHT: 1260, TOP: 120, BOTTOM: 700 }` support absolute `1440×820` values (`> 1`) and normalized fractions (`<= 1`).
- **Mandatory Parity Rule:** Every change to the 8-phase placement state machine (`RIGHT → UP → LEFT_HIGH → RIGHT_DOWN → RIGHT_INNER` and `LEFT → DOWN → RIGHT_LOW`) MUST be mirrored in `projectNext` so `.interactive-rect` drop targets stay aligned with actual tile placement.
- Always use resolved limit variables (`leftLimit`, `rightLimit`, `topLimit`, `bottomLimit`) rather than raw `LIMITS.*` constants.

## 3. Turn Hierarchy, Strict Cursor, 2-Click Interaction & Tile Flight

1. **Turn Hierarchy & Background Dimming (`PlayerHand.jsx/.css`, `Table.css`, `Tile.jsx/.css`):**
   - Active seat (`estaJugando && esSuTurno`): `#00ff66` `5px` solid border with `box-sizing: border-box` (**`0px` layout shift**), `#111b27` rack background, high-contrast badge overriding `.is-starter`.
   - Waiting seats: `opacity: 0.58`, `filter: brightness(0.82) saturate(0.75)`. Never disable `pointer-events` on `.player-info` or `.tiles-container` (prevents `cursor: grab` bleed-through); block only inactive `.hand-tile-wrapper` elements.
   - Preserve mobile `transform` composition (`scale(1.22)` / `scale(1.42)` / `scale(0.7)`).
2. **Strict Cursor Rules:**
   - Base `.tile` and `.tile-slot` use `cursor: default`.
   - `cursor: pointer` is restricted **exclusively** to playable tiles when `esAsientoInteractivo` is true, and to valid `.interactive-rect` targets once a tile is selected (preserving `grab`/`grabbing` for pan/zoom in `Table.jsx`).
3. **Strict 2-Click Flow (No Smart Tap):**
   - Click 1 selects a playable tile (re-clicking the same tile always deselects).
   - Click 2 on `.interactive-rect` (even on empty board or single-option move) confirms the move and captures flight origin (`BarraColocar.jsx` remains compatible in mobile/touch).
4. **Confirmed Tile Flight & Audio Sync:**
   - `vueloCoordenadas.js`: pure projection into logical `1440×820` space compensating `--k`, `rotacionDeg`, zoom/pan, and `mobileFitStyle`.
   - `useVueloFicha.js`: triggers **only** on `board.length === prev + 1` (`delta === 1`), hides the real destination `.tile-slot` (`opacity: 0`, no `.last-played`) during ~300–350 ms transit with ~450 ms safety timeout, cancels cleanly on interruption (`Undo`, zoom/pan, pause, shuffle, resize, `gameOver`, consecutive move), and chooses exact slot (`data-tile-key`) for open hands vs. center of `.tiles-container` (`data-player-id`) for masked hands.
   - `FichaVoladoraOverlay.jsx/.css`: portal inside `.responsive-stage`, animates `transform` + `opacity`, respects `prefers-reduced-motion`.
   - `audioEngine.js` & `useSonidosJuego.js`: mute/unmute via `audio.muted` (never pause/clear active `mp3Activos` on OFF→ON) + Web Audio `masterGain`; play `golpe` on flight landing (`delta === 1` only; silent on `Undo`/reload/reconnect).

## 4. Mandatory Validation

```powershell
node frontend/src/utils/geometryRegression.mjs
npm --prefix frontend run lint
npm --prefix frontend run build
```
