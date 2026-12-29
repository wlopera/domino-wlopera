---
name: engine-mathematics
description: >-
  Enforces the mathematical invariants, move-legality rules, equal-tips balance,
  4-double redeal cap, and deadlock scoring of the pure v2 core module
  backend/core/reglasDomino.js. Use when inspecting, auditing, or modifying
  backend/core/reglasDomino.js or code relying on core domino rules.
---

# Core Domino Mathematics & Legal Rules (`backend/core/reglasDomino.js`)

Use this skill whenever inspecting or modifying domino rule invariants. Never modify `backend/core/reglasDomino.js` to work around UI, CSS, geometry, SQLite, or Socket.IO issues.

## 1. Non-Negotiable Mathematical Invariants

1. **Core Constants (`backend/core/reglasDomino.js`):**
   - `WIN_SCORE = 100`
   - `TOTAL_FICHAS_POR_PINTA = 7`
   - `TOTAL_PIPS_MAZO = 168`
   - `MAX_REBARAJADOS_DOBLES = 1`
   - Fixed seats and teams: `TURN_ORDER` (`0..3`), `TEAMS` (`{0, 2}` vs `{1, 3}`).
2. **Linear Suit Counting (`calcularInventarioPintas`):**
   - Mixed tile `[a|b]` increments suit `a` by `1` and suit `b` by `1`.
   - Double `[p|p]` (`esDoble(tile)`) increments suit `p` **once**, never twice.
   - `faltantes[p] = 7 - jugadas[p]`; when `faltantes[p] === 0`, suit `p` is dead.
3. **Move Legality (`isJugadaValida`, `listarJugadasValidas`, `tieneJugadasValidas`):**
   - Empty board (`board.length === 0`): requires `extreme === 'CENTER'`, `playerId === state.starter`, and `[6|6]` if `state.requireDoubleSix === true`.
   - Active board: tile must match `extremes.leftValue` (`LEFT`) or `extremes.rightValue` (`RIGHT`).
   - **No double-on-double:** reject placing a double adjacent to another double at the same extreme.
   - **Equal-tips balance (`elegirExtremoEquilibrado`):** when `leftValue === rightValue` and a bot move fits both extremes, place it on the side with fewer tiles.
4. **Dealing & Round Termination (`evaluarCierre`, `encontrarPintaAutoTranca`):**
   - Re-shuffle **at most once** (`MAX_REBARAJADOS_DOBLES = 1`) if any player is dealt `>= 4` doubles (`alguienTieneCuatroDobles`).
   - Round terminates on `empty_hand`, `auto_deadlock` (7 tiles of suit `p` on board with both open ends equal to `p`), or `deadlock` (`consecutivePasses >= 4`).
   - Deadlock winner: team with strictly fewer remaining pips wins opponent's pips (equal pips = draw, `0` pts). Match target: `WIN_SCORE = 100`.
5. **Pure Module Guarantee:**
   - `backend/core/reglasDomino.js` must remain pure CommonJS with zero dependencies on Express, Socket.IO, SQLite, Gemini, or `bot-engine`.

## 2. Verification Procedure

```powershell
node --check backend/core/reglasDomino.js
node backend/test/core_reglas.js
```
