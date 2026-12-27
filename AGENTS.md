# AGENTS.md — Directrices Obligatorias para Agentes (Dominó WLOPERA)

> **Mapa documental del proyecto:**
> - Reglas completas: [rules.md](./rules.md)
> - Sistema multi-agente: [agente.md](./agente.md)
> - Plano maestro de la plataforma: [antigravity.md](./antigravity.md)
> - Especificación de módulos: [archivos.md](./archivos.md)
> - Habilidades estandarizadas (carga bajo demanda): `.agents/skills/*/SKILL.md`

---

## 1. Stack y Estándar
- **Frontend:** React 19 (`react 19.2.8`) + Vite 8 + Oxlint (`frontend/`).
- **Backend:** Node.js (CommonJS) + Express 5 + Socket.IO v4 + JWT (`backend/server.js`, puerto `3001`).
- **Código legible:** Priorizar siempre legibilidad y modularidad sobre brevedad críptica.

## 2. Líneas Rojas Inviolables
1. **Aislamiento Estricto de Modos:**
   - **Modo Estudio** (`backend/network/sesionEstudio.js`, sockets `OBSERVADOR` por `sessionId`, `GameContext.jsx`) y **Red Local** (`backend/network/salas.js` + `sesionJuego.js`, sockets `HUMANO` con JWT por `sala_id`, `NetworkContext.jsx`) **nunca deben cruzarse**.
   - `Table.jsx` y `PlayerHand.jsx` no deben acoplarse a `NetworkContext`; consumen el objeto fachada de `NetworkGame.jsx`.
2. **Motores Core como Caja Negra:**
   - Prohibido modificar `backend/game-engine/`, `backend/analysis-engine/`, `backend/knowledge-engine/` o `backend/statistics-engine/` para resolver problemas de UI, CSS, geometría o Sockets.
3. **Contratos Inmutables:**
   - Respetar `state.board[]`, `state.hands` (manos ajenas enmascaradas `{ left: null, right: null, masked: true }` en Red Local mientras `gameOver === false`), `state.extremes`, `state.mrh`, `state.morf` y nombres de eventos Socket.IO / endpoints REST.

## 3. Invariantes Críticas del Dominó
- Dobles suman **1 sola vez** en `pintasGlobal` (`statistics-engine/index.js`).
- `faltantes[p] = 7 - pintasGlobal[p]`; al llegar a `0`, entra en `pintasMuertas[]`.
- Prohibido colocar doble sobre doble; `fichas_descubiertas` se recalcula con `deducirFichasCuadre` (`knowledge-engine/index.js`), nunca por edición manual arbitraria.
- Cero `eval()` en `analysis-engine/modules/astEngine.js`.

## 4. Operación Quirúrgica y Validación
- **Sin exploración masiva** ni refactorizaciones no solicitadas; trabajar solo en el archivo relevante.
- **Protección de bucles:** Todo bucle sobre fichas/manos/geometría debe tener condición de corte explícita.
- **Validación obligatoria:**
  - Backend Node.js: `node --check <archivo_modificado>`
  - Geometría: `node frontend/src/utils/geometryRegression.mjs`
  - Frontend: `npm run lint` (en `frontend/`)
- **Habilidades nativas:** Consultar la habilidad correspondiente en `.agents/skills/` antes de tocar motores matemáticos, MORF, red/aislamiento, backend o UI/geometría.
