---
name: v2-security-invites
description: >-
  Enforces Dominó WLOPERA v2 security, native node:sqlite WAL invite lifecycle
  (5/5 uses, 4h default expiration, 5 min disconnect grace), 3-role Zero Trust
  auth (SUPER_ADMIN/ADMIN/GUEST), public multiplayer ticket deep-links,
  2-slot rotating GeminiGuard, 6-layer tunnel defense (trust proxy, 16-socket
  cap, blocked_ips, 2-level Kill Switch), and ultra-clean GUEST UI boundary.
  Use when creating, editing, or auditing backend/db/*, backend/services/*,
  backend/routes/*, backend/bot-engine/sesionGuest.js, or
  frontend/src/components/v2/*.
---

# Dominó WLOPERA v2 — Security, SQLite Invites & GeminiGuard Procedure

Use this skill whenever implementing or auditing authentication, VIP invitations, SQLite persistence, `GeminiGuard`, active security layers, or the `GUEST` / `SUPER_ADMIN` frontend views.

## 1. Non-Negotiable v2 Invariants

### 1.1 Three-Role Zero Trust Boundary
| Role | Entry Path | Allowed Scope | Strictly Blocked |
| :--- | :--- | :--- | :--- |
| **`SUPER_ADMIN`** (unique in DB, seeded from `.env`) | `/api/auth/login` | All 3 modes (Bots Avanzados, Multijugador `N4`, Torneo Bots IA) + Super Admin Panel + `SUPER_ADMIN_MONITOR` socket + SQLite audit/purge + Kill Switch | N/A |
| **`ADMIN`** (SQLite `scrypt` hash) | `/api/auth/login` | All 3 modes + Modal Analizador IA | `/api/admin/*` (`403`), Kill Switch, SQLite management |
| **`GUEST`** (no password) | `/?invite=<token_48_hex>` | Direct 1 human vs 3 bots `N4` (`sesionGuest.js`) with ultra-clean UI (2 strict clicks + tile flight, no Analizador IA) | Mode selector, Analizador IA, Multijugador, Torneo Bots IA, `/api/admin/*` (`403`) |

- **Public Multiplayer room invites:** `App.jsx` also allows direct entry via `/?salaId=<id>&ticket=<ticket>` into `NetworkProvider` while `publicAccessEnabled === true` (without granting Admin rights or bypassing `blocked_ips` / Kill Switch Nivel A).
- **Zero Trust root:** Visitors without a valid `?invite=<token>`, valid multiplayer `?salaId=&ticket=`, or valid Admin JWT MUST see only `AccesoRestringido.jsx` and MUST NOT open a Socket.IO connection.
- **Socket gate (`io.use`):** Reject any socket without a valid signed JWT (and check `blocked_ips` + global cap of **`16` concurrent sockets**) before allocating session state.

### 1.2 Native `node:sqlite` WAL & Atomic Invite Consumption
- Driver: native **`node:sqlite`** (`DatabaseSync`, Node.js 22+) in `backend/db/sqlite.js`.
- Database file: `backend/data/domino_v2.db` with `PRAGMA journal_mode = WAL;`.
- Tables: `users`, `invites`, `match_attempts`, `blocked_ips`, `security_events`, `app_settings`.
- **Defaults:** `max_uses = 5` full 100-point matches, `expires_at = created_at + 4 hours` (both configurable by `SUPER_ADMIN`).
- **Atomic decrement:** Increment `used_count` ONLY when the guest explicitly starts a new match using a single conditional SQL `UPDATE` (`WHERE token = ? AND status = 'ACTIVE' AND used_count < max_uses AND expires_at > CURRENT_TIMESTAMP`). Never do read-then-write in JavaScript without a transaction.
- **5-minute disconnect grace:**
  - Page reload (`F5`) or mobile app switch within `5 min` reconnects to the existing in-memory match without consuming another use.
  - Exceeding `5 min` disconnected (or clicking *"Salir / Abandonar"*) destroys the in-memory session, releases `MemoriaPublica` + any `GeminiGuard` slot, and marks the attempt `ABANDONED_TIMEOUT` / `ABANDONED` in `match_attempts`.

### 1.3 Verified v2 REST Route Surfaces
- **`/api/auth/*` (`rutasAuth.js`):** `GET /public-status`, `POST /login`, `GET /me`, `POST /logout`.
- **`/api/invite/*` (`rutasInvitaciones.js`):** `GET /validar/:token`, `POST /ingresar`, `POST /iniciar-partida`, `POST /crear` (`SUPER_ADMIN`), `GET /listar` (`SUPER_ADMIN`).
- **`/api/admin/*` (`rutasAdmin.js`, `SUPER_ADMIN` only):** `GET /overview`, CRUD `/invites`, CRUD `/users`, `GET/POST /gemini`, `GET /security/status`, `GET/DELETE /blocked-ips`, `GET/DELETE /security-events`, `POST /db/purge`, `POST /kill-switch`.

### 1.4 `GeminiGuard` 2-Slot Rotating Quota
- Maximum **`2` concurrent `GUEST` tables** may hold an active Gemini slot at any time.
- Tables `#3+` run `N4` local tactical engines (Monte Carlo + Alpha-Beta Solver + Heuristics) and receive `gemini_guard_status`.
- When a slot frees up (`activeSlots < 2`), automatically promote the next waiting active `GUEST` table and emit `gemini_guard_status`.
- On `HTTP 429` / `RESOURCE_EXHAUSTED`, disable Gemini globally (`gemini_enabled = false`), notify active tables, log to `security_events`, and alert `SUPER_ADMIN`.
- Multiplayer `N4` replacement bots must NOT consume `GUEST` Gemini slots.

### 1.5 Six-Layer Active Security & 2-Level Kill Switch
1. **Real IP extraction:** Always enable `app.set('trust proxy', 1)` and resolve `CF-Connecting-IP` → first `X-Forwarded-For` → `req.ip`. Never auto-blacklist `127.0.0.1` / `::1` due to missing proxy headers.
2. **Auto-blacklist (`blocked_ips`):** Block IP immediately (`403`) on `>= 5` failed Admin logins in `15 min`, or `>= 10` invalid/expired/exhausted invite lookups in `1 min`.
3. **HTTP & Socket hardening:** Set `Referrer-Policy: no-referrer` (prevents leaking `?invite=TOKEN`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, strict CORS to tunnel/localhost origin, JSON body cap `<= 32 KB` on public/guest routes, and per-socket anti-flood throttling (`security_flood_disconnect`).
4. **Anomaly alert:** Emit `admin_security_alert` to connected `SUPER_ADMIN_MONITOR` sockets so `AlertaSeguridadModal.jsx` opens in real time.
5. **Kill Switch:**
   - **Nivel A (`lock_public`, default):** Disconnect all `GUEST` sockets with `public_access_locked`, reject new public/guest requests with `503`, and **keep `SUPER_ADMIN` alive** for inspection/cleanup (`unlock_public` reopens).
   - **Nivel B (`shutdown`):** Gracefully close HTTP/Socket.IO, call `cerrarDB()` on SQLite, and exit Node cleanly.

## 2. Mandatory Verification Commands

```powershell
node --check backend/server.js
node backend/test/sqlite_invites.js
node backend/test/guest_session.js
node backend/test/gemini_guard.js
node backend/test/security_layers.js
node backend/test/e2e_admin_panel.js
```

For frontend v2 changes:
```powershell
node frontend/src/utils/geometryRegression.mjs
npm --prefix frontend run lint
npm --prefix frontend run build
```
