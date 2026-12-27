---
name: v2-security-invites
description: >-
  Enforces Dominó WLOPERA v2 security, SQLite WAL invite lifecycle (5/5 uses,
  4h default expiration, 5 min disconnect grace), 3-role Zero Trust auth
  (SUPER_ADMIN/ADMIN/GUEST), 2-slot rotating GeminiGuard, 6-layer tunnel
  defense (trust proxy, 16-socket cap, blocked_ips, 2-level Kill Switch), and
  ultra-clean GUEST UI boundary. Use when creating, editing, or auditing
  backend/db/*, backend/services/*, backend/routes/*, backend/bot-engine/sesionGuest.js,
  or frontend/src/components/v2/*.
---

# Dominó WLOPERA v2 — Security, SQLite Invites & GeminiGuard Procedure

Use this skill whenever implementing or auditing authentication, VIP invitations, SQLite persistence, `GeminiGuard`, active security layers, or the `GUEST` / `SUPER_ADMIN` frontend views.

## 1. Non-Negotiable v2 Invariants

### 1.1 Three-Role Zero Trust Boundary
| Role | Entry Path | Allowed Scope | Strictly Blocked |
| :--- | :--- | :--- | :--- |
| **`SUPER_ADMIN`** (unique in DB, seeded from `.env`) | `/api/auth/login` | All 3 modes (Bots Avanzados, Multijugador `N4`, Torneo Bots IA) + Super Admin Panel + SQLite audit/cleanup + Kill Switch | N/A |
| **`ADMIN`** (SQLite `scrypt` hash) | `/api/auth/login` | All 3 modes + Modal Analizador IA | `/api/admin/*` (`403`), Kill Switch, SQLite management |
| **`GUEST`** (no password) | `/?invite=<token_48_hex>` | Direct 1 human vs 3 bots `N4` (`sesionGuest.js`) with ultra-clean UI | Mode selector, Analizador IA, Multijugador, Torneo, `/api/admin/*` (`403`) |

- **Zero Trust root:** Visitors without a valid `?invite=<token>` or valid Admin JWT MUST see only `AccesoRestringido.jsx` and MUST NOT open a Socket.IO connection.
- **Socket gate (`io.use`):** Reject any socket without a valid signed JWT before allocating session state. Enforce a hard global cap of **`16` concurrent sockets**.

### 1.2 SQLite WAL & Atomic Invite Consumption
- Store the database in `backend/data/domino_v2.db` with `PRAGMA journal_mode = WAL;`.
- **Defaults:** `max_uses = 5` full 100-point matches, `expires_at = created_at + 4 hours` (both configurable by `SUPER_ADMIN`).
- **Atomic decrement:** Increment `used_count` ONLY when the guest explicitly clicks *"Iniciar Nueva Partida"* using a single conditional SQL statement:
  ```sql
  UPDATE invites
  SET used_count = used_count + 1, last_used_at = CURRENT_TIMESTAMP
  WHERE token = ? AND status = 'ACTIVE' AND used_count < max_uses AND expires_at > CURRENT_TIMESTAMP;
  ```
  Never do read-then-write in JavaScript without a transaction; concurrent clicks must never double-consume or exceed `max_uses`.
- **5-minute disconnect grace:**
  - Page reload (`F5`) or mobile app switch within `5 min` reconnects to the existing in-memory match without consuming another use.
  - Exceeding `5 min` disconnected (or clicking *"Salir / Abandonar"*) destroys the in-memory session, releases `MemoriaPublica` + any `GeminiGuard` slot, and marks the attempt `ABANDONED_TIMEOUT` / `ABANDONED` in `match_attempts`.

### 1.3 `GeminiGuard` 2-Slot Rotating Quota
- Maximum **`2` concurrent `GUEST` tables** may hold an active Gemini slot at any time.
- Tables `#3+` run `N4` local tactical engines (Monte Carlo + Alpha-Beta Solver + Heuristics) and receive `gemini_guard_status` informing the user.
- When a slot frees up (`activeSlots < 2`), automatically promote the next waiting active `GUEST` table and emit `gemini_guard_status`.
- On `HTTP 429` / `RESOURCE_EXHAUSTED`, disable Gemini globally (`gemini_enabled = false`), notify active tables, log to `security_events`, and alert `SUPER_ADMIN`.
- Multiplayer `N4` replacement bots must NOT consume `GUEST` Gemini slots.

### 1.4 Six-Layer Active Security & 2-Level Kill Switch
1. **Real IP extraction:** Always enable `app.set('trust proxy', 1)` and resolve `CF-Connecting-IP` → first `X-Forwarded-For` → `req.ip`. Never auto-blacklist `127.0.0.1` / `::1` due to missing proxy headers.
2. **Auto-blacklist (`blocked_ips`):** Block IP immediately (`403`) on `>= 5` failed Admin logins in `15 min`, or `>= 10` invalid/expired/exhausted invite lookups in `1 min`.
3. **HTTP & Socket hardening:** Set `Referrer-Policy: no-referrer` (prevents leaking `?invite=TOKEN`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, strict CORS to tunnel/localhost origin, JSON body cap `<= 32 KB` on public/guest routes, and per-socket anti-flood throttling.
4. **Anomaly alert:** Emit `admin_security_alert` to connected `SUPER_ADMIN` sockets when attack thresholds trigger so the emergency modal opens immediately.
5. **Kill Switch:**
   - **Nivel A (`lock_public`, default):** Disconnect all `GUEST` sockets with `public_access_locked`, reject new public/guest requests with `503`, and **keep `SUPER_ADMIN` alive** for inspection/cleanup.
   - **Nivel B (`shutdown`):** Gracefully close HTTP/Socket.IO, call `cerrarDB()` on SQLite, and exit Node cleanly.

## 2. Mandatory Verification Commands

After any change touching v2 auth, SQLite, invites, `GeminiGuard`, or security layers:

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
cd frontend; npm run lint; npm run build
```
