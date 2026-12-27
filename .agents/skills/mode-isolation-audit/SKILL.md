---
name: mode-isolation-audit
description: >-
  Verifies strict isolation between Modo Estudio (OBSERVADOR) and Red Local
  (HUMANO + JWT), hand masking, Socket.IO event contracts, and room lifecycle
  safety. Use when editing or auditing backend/server.js, backend/network/*,
  frontend/src/context/GameContext.jsx, or frontend/src/context/NetworkContext.jsx.
---

# Mode Isolation & Network Security Audit Procedure

Use this skill before and after modifying any networking, authentication, room management, or frontend context file.

## 1. Strict Boundary Checklist

Confirm that no change blurs the boundary between the two operational modes:

| Aspect | Modo Estudio (`OBSERVADOR`) | Red Local (`HUMANO` + JWT) |
| :--- | :--- | :--- |
| **Auth** | No JWT; optional `CLAVE_MODO_BOTS` | Ephemeral HS256 JWT (`POST /api/token`, 12h) |
| **Room Key** | `sessionId` (`study_<ts>_<rand>`) | `sala_id` (`salas` Map) |
| **Backend Files** | `sesionEstudio.js`, `studyEngine.js`, `analista*` | `identidad.js`, `salas.js`, `sesionJuego.js` |
| **Frontend Context** | `GameContext.jsx` | `NetworkContext.jsx` + `NetworkGame.jsx` facade |
| **Socket Namespace / Prefix** | `playTile`, `passTurn`, `startGame`, `gameState`, `gameOver`, `repartoJson` | `sala_*`, `crear_partida`, `obtener_partidas_locales`, `desalojar_y_ocupar_silla`, `iniciar_juego`, `request_invite_ticket` |

## 2. Mandatory Guard Checks

1. **Socket Role Guards (`backend/server.js`):**
   - Every Modo Estudio handler must guard with `if (!socket.sesionEstudio) return;`.
   - Every Red Local handler mutating or reading private room data must verify `socket.tipo === 'HUMANO'` (and creator identity for `iniciar_juego`, `sala_continuar`, `sala_nueva_ronda`, `sala_cerrar_partida`, `request_invite_ticket`).
   - Use `socket.nombre_usuario` (set by `identidad.js`), never `socket.nombre`.
2. **Hand Masking Contract (`backend/network/sesionJuego.js:estadoPara`):**
   - While `state.gameOver === false`, for every `pid !== socket.id_usuario`:
     - `hands[pid]` MUST be `{ left: null, right: null, masked: true }[]`.
     - Audit `dealtHands[pid]` as well so real `{ left, right }` pip values of opponent tiles are never transmitted over the wire during active play.
   - Reveal hands only when `state.gameOver === true`.
3. **Frontend Facade Preservation:**
   - Never import `useRed` / `NetworkContext` inside `Table.jsx` or `PlayerHand.jsx`.
   - Any new prop needed by `Table.jsx` or `PlayerHand.jsx` must be supplied symmetrically by `GameContext` (Estudio) and the `facade` object in `NetworkGame.jsx` (Red Local).
4. **Ephemeral Persistence (`backend/repartos/`):**
   - `reparto_<sessionId>.json` and `rondas_<sessionId>.json` belong strictly to `sesionEstudio.js` and must be cleaned in `stop()`.
   - Red Local never reads/writes `reparto_actual.json`.

## 3. Verification Steps

1. Run syntax checks on every touched backend network file:
   ```powershell
   node --check backend/server.js
   node --check backend/network/identidad.js
   node --check backend/network/salas.js
   node --check backend/network/sesionJuego.js
   node --check backend/network/sesionEstudio.js
   ```
2. Verify Socket.IO event name parity between `backend/server.js` / `sesion*.js` and `frontend/src/context/{GameContext,NetworkContext}.jsx`.
3. Run `npm run lint` in `frontend/` if any frontend context or component changed.
