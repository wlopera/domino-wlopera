---
name: mode-isolation-audit
description: >-
  Verifies strict v2 isolation across Bots Avanzados (BOTS_IA), Multijugador N4
  (HUMANO), Torneo Bots IA (TORNEO_IA), Guest VIP (GUEST), and Super Admin
  monitor (SUPER_ADMIN_MONITOR), mandatory JWT auth + 16-socket cap, strict
  hand/dealtHands masking, Socket.IO event contracts, and facade decoupling.
  Use when editing or auditing backend/server.js, backend/network/*,
  backend/bot-engine/sesionGuest.js, or frontend/src/context/*.
---

# Mode Isolation & Socket Security Audit Procedure (v2)

Use this skill before and after modifying `backend/server.js`, `backend/network/*`, session orchestrators, or any frontend context.

## 1. Strict 5-Channel Socket Boundary Checklist

| Channel (`socket.handshake.auth.modo` / `role`) | Auth Gate | Backend Orchestrator | Frontend Consumer | Event Prefix |
| :--- | :--- | :--- | :--- | :--- |
| **`BOTS_IA`** | Valid JWT (`ADMIN`/`SUPER_ADMIN`) + `CLAVE_MODO_BOTS` | `backend/bot-engine/rutasBotsAvanzados.js` + `sesionBotsAvanzados.js` | `BotsAvanzadosContext.jsx` | `bots_ia_*` |
| **`HUMANO` (Multijugador N4)** | JWT (`POST /api/token` or Admin/ticket flow) | `backend/network/salas.js` + `sesionJuego.js` | `NetworkContext.jsx` + `NetworkGame.jsx` facade | `sala_*`, `crear_partida`, `obtener_partidas_locales`, `desalojar_y_ocupar_silla`, `iniciar_juego`, `request_invite_ticket` |
| **`TORNEO_IA`** | Valid JWT (`ADMIN`/`SUPER_ADMIN`) + `CLAVE_MODO_BOTS` | `backend/torneo-ia/rutasTorneoIA.js` + `sesionTorneoIA.js` | `TorneoIAContext.jsx` | `torneo_ia_*` |
| **`GUEST` (Invitado VIP)** | Signed JWT (`role: 'GUEST'`, from `/api/invite/ingresar`) | `backend/bot-engine/sesionGuest.js` | `GuestBotsGame.jsx` facade | `guest_*`, `gemini_guard_status` |
| **`SUPER_ADMIN_MONITOR`** | Signed JWT (`role: 'SUPER_ADMIN'`) | `backend/server.js` + `securityService.js` | `AuthContext.jsx` + `AlertaSeguridadModal.jsx` | `public_access_status`, `public_access_locked`, `admin_security_alert` |

## 2. Mandatory Guard Checks

1. **Pre-Handler Socket Gates (`backend/server.js`):**
   - `validarConexionSocketCapas` checks `blocked_ips` and global cap (`16` sockets).
   - `autenticarSocket` requires valid JWT before registering any handler.
   - `instalarAntiFloodSocket` attaches rate-flood protection (`security_flood_disconnect`).
   - `SUPER_ADMIN_MONITOR`, `GUEST`, `BOTS_IA`, and `TORNEO_IA` each `return` immediately after registering their own handlers so they never fall through into Red Local handlers.
2. **Role & Ownership Guards:**
   - Every Red Local handler requires `socket.tipo === 'HUMANO' && socket.id_usuario` (and creator check for `iniciar_juego`, `sala_continuar`, `sala_nueva_ronda`, `sala_cerrar_partida`, `request_invite_ticket`).
   - Always use `socket.nombre_usuario` normalized by `identidad.js`.
3. **Hand & `dealtHands` Masking Contract:**
   - While `gameOver === false`, in `sesionJuego.js`, `sesionBotsAvanzados.js` (when `verFichasBots` is off), `sesionTorneoIA.js` (`HUMAN_VS_BOTS`), and `sesionGuest.js`:
     - Opponent `hands[pid]` and `dealtHands[pid]` MUST be `{ left: null, right: null, masked: true }[]`.
     - Reveal opponent hands only when `gameOver === true` (or explicit spectator/debug flags in allowed Admin modes).
   - **`N7` (Dios — Rayos X) isolation invariant (approved spec `plan/bots_niveles_6_y_7.md`):** Backend MUST reject `N7` in `TORNEO_IA` and `GUEST`; allow `N7` only in `BOTS_IA` and private `HUMANO` rooms with mandatory visible warning. Keep the real full deal strictly in server-internal memory — never leak it into Socket.IO events, `MemoriaPublica`, live saves, or Coach/`AnalizadorIAModal`/`ConsultorJugadaGemini` traces while `gameOver === false`.
4. **Frontend Facade Preservation:**
   - Never import `NetworkContext`, `BotsAvanzadosContext`, `TorneoIAContext`, or `AuthContext` inside `Table.jsx` or `PlayerHand.jsx`.
   - Every shared mesa view (`NetworkGame.jsx`, `BotsAvanzadosGame.jsx`, `TorneoIAGame.jsx`, `GuestBotsGame.jsx`) passes a symmetric `facade` prop.
5. **Memory & Timer Cleanup:**
   - Every session (`sesionJuego`, `sesionBotsAvanzados`, `sesionTorneoIA`, `sesionGuest`) must clear timers and release `MemoriaPublica` on match end, abandonment, or `stop()`.

## 3. Verification Steps

```powershell
node --check backend/server.js
node --check backend/network/identidad.js
node --check backend/network/salas.js
node --check backend/network/sesionJuego.js
node backend/test/multijugador_n4.js
node backend/test/guest_session.js
node backend/test/security_layers.js
npm --prefix frontend run lint
```
