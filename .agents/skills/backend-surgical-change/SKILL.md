---
name: backend-surgical-change
description: >-
  Standard operating procedure for making minimal, readable, syntax-verified
  edits to Node.js 22+ CommonJS files in backend/. Use whenever modifying any
  backend JavaScript file or JSON configuration.
---

# Backend Surgical Change Procedure (v2)

Use this procedure for every edit inside `backend/`.

## 1. Pre-Edit Discipline

1. Consult `archivos.md` first to confirm the target file's criticality:
   - If touching **`backend/core/reglasDomino.js`**, confirm the user explicitly requested a core-rule change and load `engine-mathematics`.
   - If touching **`backend/server.js`**, **`backend/network/*`**, **`backend/db/*`**, **`backend/services/*`**, or **`backend/routes/*`**, load `mode-isolation-audit` and/or `v2-security-invites`.
   - If touching **`backend/bot-engine/*`**, load `bots-avanzados-engine`.
   - If touching **`backend/torneo-ia/*`**, load `torneo-ia-orchestrator`.
2. Keep edits strictly scoped to the requested change—no unrequested reformatting, renaming, or opportunistic refactoring.
3. Preserve CommonJS (`require` / `module.exports`), Node.js 22+ compatibility (native `node:sqlite`), and prioritize explicit, readable code over terse one-liners.

## 2. Safety Rules While Editing

1. **Loop Protection:** Every `while`, `for`, or recursive helper iterating over tiles, hands, turns, or Monte Carlo playouts must have an explicit termination bound (`break` or max-iteration guard).
2. **SQLite WAL Safety (`backend/db/sqlite.js`):** Always use parameterized queries (`?`), conditional atomic `UPDATE` for quota decrements, and keep `backend/data/domino_v2.db` untouched in automated tests (use temp DB paths in tests).
3. **Persistence Boundaries:** Keep `backend/bots_ia_saves/`, `backend/torneos_ia_saves/`, and `backend/data/` strictly separated; sanitize all IDs/filenames against path traversal.
4. **Error Resilience:** Socket.IO handlers with ack callbacks (`cb`) must check `typeof cb === 'function'` before invoking and return structured `{ ok: false, error }` payloads on failure.

## 3. Mandatory Validation

1. Run `node --check` on **every** modified `.js` file (no exceptions):
   ```powershell
   node --check backend/<relative-path>.js
   ```
2. Run the full v2 backend test suite (or the specific suite affected):
   ```powershell
   npm --prefix backend test
   ```
   Suites included: `core_reglas`, `bot_engine`, `torneo_ia_engine`, `multijugador_n4`, `sqlite_invites`, `guest_session`, `gemini_guard`, `security_layers`, `e2e_admin_panel`.

## 4. Reporting Format

Close code-change tasks with the 4-point executive summary required by `rules.md`:
- **Causa raíz**
- **Archivos modificados**
- **Cambio realizado**
- **Validación realizada**
