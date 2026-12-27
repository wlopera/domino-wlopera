---
name: backend-surgical-change
description: >-
  Standard operating procedure for making minimal, readable, syntax-verified
  edits to Node.js CommonJS files in backend/. Use whenever modifying any
  backend JavaScript file or JSON configuration.
---

# Backend Surgical Change Procedure

Use this procedure for every edit inside `backend/`.

## 1. Pre-Edit Discipline

1. Consult `archivos.md` first to confirm the target file's criticality:
   - If it is a **Caja Negra (Core)** file (`game-engine/`, `analysis-engine/`, `knowledge-engine/`, `statistics-engine/`), confirm the user explicitly requested a core-engine change and load `engine-mathematics` and/or `morf-cognitive`.
   - If it is a **Red / Transporte** file (`server.js`, `network/*`), load `mode-isolation-audit`.
2. Keep edits strictly scoped to the requested change—no unrequested reformatting, renaming, or opportunistic refactoring.
3. Preserve CommonJS (`require` / `module.exports`) and prioritize explicit, readable code over dense one-liners.

## 2. Safety Rules While Editing

1. **Loop Protection:** Every `while`, `for`, or recursive helper iterating over tiles, hands, turns, or rule trees must have an explicit termination bound (`break` or max-iteration guard).
2. **No Mutating Live State in Analysts:** Any edit to `backend/network/analista-nativo/analisisNativo.js` or `backend/study-dashboard/studyEngine.js` must operate on cloned/replayed state and never mutate active session state.
3. **JSON Hot-Reload Integrity:** `backend/analysis-engine/modules/helpers.js` reads `backend/config/rule_*.json` from disk on every call without caching—any syntax error in those JSON files breaks live moves immediately.
4. **Error Resilience:** Socket.IO handlers with ack callbacks (`cb`) must check `typeof cb === 'function'` before invoking and return structured `{ ok: false, error }` payloads on failure.

## 3. Mandatory Validation

1. Run `node --check` on **every** modified `.js` file (no exceptions):
   ```powershell
   node --check backend/<relative-path>.js
   ```
2. If any `backend/config/*.json` file was edited, parse-validate it with Node:
   ```powershell
   node -e "JSON.parse(require('fs').readFileSync('backend/config/<file>.json','utf8')); console.log('OK')"
   ```
3. If `analysis-engine/` or `rule_remaining_tiles.json` was edited, run:
   ```powershell
   node backend/test/casos_remaining.js
   ```

## 4. Reporting Format

Close the task with the 4-point executive summary required by `rules.md`:
- **Causa raíz**
- **Archivos modificados**
- **Cambio realizado**
- **Validación realizada**
