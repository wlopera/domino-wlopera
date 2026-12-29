# AGENTS.md — Directrices Obligatorias para Agentes (Dominó WLOPERA v2)

> **Mapa documental del proyecto:**
> - Reglas completas: [rules.md](./rules.md)
> - Sistema multi-agente: [agente.md](./agente.md)
> - Plano maestro v2: [antigravity.md](./antigravity.md)
> - Especificación de módulos: [archivos.md](./archivos.md)
> - Resumen ejecutivo (requerimiento y estado): [plan/resumen.md](./plan/resumen.md)
> - Contexto compacto para Gemini Web: [plan/GEMINI_WEB_CONTEXTO.md](./plan/GEMINI_WEB_CONTEXTO.md)
> - Guía de trabajo por fases: [plan/guia.md](./plan/guia.md)
> - Habilidades bajo demanda (7 activas): `.agents/skills/*/SKILL.md`

---

## 1. Stack y Despliegue Unificado
- **Frontend:** React 19 (`19.2.8`) + Vite 8 + Oxlint (`frontend/`, lienzo `1440×820` con rotación `90°` móvil).
- **Backend:** Node.js 22+ (CommonJS) + Express 5 + Socket.IO v4 + JWT + **`node:sqlite` WAL** (`backend/server.js`, puerto único `:3001` sirviendo API REST, WebSockets y `frontend/dist` para Cloudflare Tunnel).
- **Código legible:** Priorizar siempre legibilidad y modularidad sobre brevedad críptica.

## 2. Líneas Rojas Inviolables (v2)
1. **Aislamiento Estricto de Canales y Modos:**
   - **3 modos Admin:** Bots Avanzados (`BOTS_IA`, `N1–N4`), Multijugador en Red (`HUMANO`, sillas robot/desconectadas en `N4` + invitación pública `?salaId=&ticket=`) y Torneo Bots IA (`TORNEO_IA`, `N1`/`N2`/`N4`).
   - **Canal Invitado VIP (`GUEST`):** solo `?invite=<token_48_hex>`, 1 humano vs 3 bots `N4`, UI ultra-limpia, sin Analizador IA ni selector de modos.
   - **Monitor `SUPER_ADMIN_MONITOR`:** exclusivo `SUPER_ADMIN`.
   - `Table.jsx` y `PlayerHand.jsx` **no deben acoplarse** a contextos de modo; consumen siempre el objeto fachada (`game` prop).
2. **Core Puro como Caja Negra:**
   - Prohibido modificar `backend/core/reglasDomino.js` para resolver problemas de UI, CSS, geometría, SQLite o sockets.
3. **Seguridad Zero Trust y Enmascaramiento:**
   - JWT obligatorio en `io.use`, tope global de `16` sockets, `trust proxy` + `blocked_ips`, `GeminiGuard` (máx. `2` mesas `GUEST` simultáneas + corte `429`), Kill Switch en 2 niveles.
   - Mientras `gameOver === false`, manos ajenas y `dealtHands` rivales viajan como `{ left: null, right: null, masked: true }`.
4. **Invariantes de Dominó y UI:**
   - Dobles cuentan **1 sola vez** en pintas; `faltantes[p] = 7 - jugadas[p]`; constante `168` pts; prohibido doble sobre doble; re-barajado máx. `1` vez con `>= 4` dobles; meta `WIN_SCORE = 100`.
   - Mesa en vivo: jerarquía de turno (`#00ff66` `5px` sin *layout shift* + `#111b27`), cursor estricto, **2 clics estrictos** (sin Smart Tap), **vuelo animado de ficha** confirmado por estado (`delta === 1`) y audio sincronizado al aterrizaje.

## 3. Validación Obligatoria
- Sintaxis backend: `node --check <archivo_modificado>`
- Suite backend v2 (9 suites): `npm --prefix backend test`
- Geometría: `node frontend/src/utils/geometryRegression.mjs`
- Frontend: `npm --prefix frontend run lint` y `npm --prefix frontend run build`

Consulta siempre la skill correspondiente en `.agents/skills/` antes de editar (`engine-mathematics`, `v2-security-invites`, `bots-avanzados-engine`, `torneo-ia-orchestrator`, `mode-isolation-audit`, `backend-surgical-change`, `frontend-ui-geometry`).
