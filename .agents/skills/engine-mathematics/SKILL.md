---
name: engine-mathematics
description: >-
  Enforces the mathematical invariants, move-legality rules, deadlock scoring,
  and CAPA 0/1/2/3 analysis hierarchy of Domino WLOPERA core engines. Use when
  inspecting, auditing, or modifying backend/statistics-engine/,
  backend/game-engine/, backend/analysis-engine/, or backend/config/rule_*.json.
---

# Engine Mathematics & Core Decision Hierarchy

Use this procedure whenever a task touches counting, move validity, deadlock resolution, or bot rule evaluation. Never touch core engines to work around UI or Socket.IO issues.

## 1. Non-Negotiable Mathematical Invariants

1. **Linear Suit Counting (`backend/statistics-engine/index.js`):**
   - `registrarFicha(tile, playedBy)` increments `pintasGlobal[tile.left]` and `mapaCalor[tile.left]` by `1`.
   - It increments `tile.right` **only if `tile.right !== tile.left`**. A double (`[6|6]`) counts **once**, never twice.
2. **Remaining & Dead Suits:**
   - `TOTAL_FICHAS_POR_PINTA = 7`.
   - `faltantes[p] = 7 - pintasGlobal[p]`.
   - When `faltantes[p] === 0`, suit `p` enters `pintasMuertas[]` and must be excluded from all predictive structures.
3. **Move Legality (`backend/game-engine/index.js`):**
   - Empty board: requires `extreme === 'CENTER'`, `playerId === state.starter`, and `[6|6]` if `state.requireDoubleSix === true`.
   - Active board: tile must match `extremes.leftValue` (`LEFT`) or `extremes.rightValue` (`RIGHT`).
   - **No double-on-double:** `isJugadaValida` rejects placing a double adjacent to another double at the same extreme (`lastTileAtExtreme`).
   - Equal-tips balance (`decidirJugada`): when `leftValue === rightValue` and a bot play fits both extremes, place it on the side with fewer tiles.
4. **Dealing & Round Termination (`sesionEstudio.js`, `sesionJuego.js`):**
   - Re-shuffle **at most once** if any player is dealt `>= 4` doubles.
   - Round terminates on `empty_hand`, `auto_deadlock` (7 tiles of suit `p` on board with both open ends equal to `p`), or `deadlock` (`consecutivePasses >= 4`).
   - Deadlock winner: team with strictly fewer remaining pips wins opponent's pips (equal pips = draw, `0` pts). Match target: `WIN_SCORE = 100`.

## 2. Analysis Engine Execution Order (`backend/analysis-engine/`)

- Phase routing (`helpers.js:faseDeLaMesa`):
  - `board.length === 0` → `opening` (`backend/config/rule_opening.json`, fallback `games_rules_config.json`)
  - `board.length === 1` → `second` (`backend/config/rule_second_tile.json`)
  - `board.length >= 2` → `remaining` (`backend/config/rule_remaining_tiles.json`, v3.2.0 `arbol_decisiones_roles`)
- In `remaining` phase, `decidirJugadaRoles` MUST preserve this exact precedence:
  1. **CAPA 0/1 (`prevalidadorGlobal.js`):** `evaluarTranca7Mesa` → `evaluarTrancaSegura` → `aplicarVetoAutoAhorqueMonopolio` → `abrirPintaMonopolio` → `verificarPotencialTrancaEstrategica`.
  2. **CAPA 2 (`prevalidadorGlobal.js`):** `verificarMayoriaAbsoluta` (5+ cards of one suit without 7/7 monopoly).
  3. **CAPA 3 (`evaluadorCasos.js` + `selectorJugadas.js`):** first matching `CASE_1..CASE_4` → `decidirConArbol` → `aplicarArbitraje` → `preferirExtremoDoctrina`.
- **AST Safety (`astEngine.js`):** Never introduce `eval()` or `new Function()`.
- **Action Parity:** Every action name referenced in `backend/config/rule_*.json` must have an explicit `case` in `backend/analysis-engine/modules/actionRegistry.js` (otherwise it silently falls back to `rankPorPips`).

## 3. Verification Procedure

1. Validate syntax of every modified engine file:
   ```powershell
   node --check backend/game-engine/index.js
   node --check backend/statistics-engine/index.js
   node --check backend/analysis-engine/index.js
   ```
2. Validate JSON rule syntax if any `backend/config/rule_*.json` changed:
   ```powershell
   node -e "JSON.parse(require('fs').readFileSync('backend/config/rule_remaining_tiles.json','utf8')); console.log('JSON OK')"
   ```
3. Run the remaining-tiles test suite:
   ```powershell
   node backend/test/casos_remaining.js
   ```
   *(Note: verify `tiempo_apremio` assertions against `rule_remaining_tiles.json` if reporting test status.)*
