# El Sistema Multi-Agente (`agente.md`) — Dominó WLOPERA v2

> **Propósito:** Definir roles especializados, fronteras de escritura, matriz RACI y protocolos de verificación para trabajar sobre *Dominó WLOPERA v2* con múltiples agentes sin romper el aislamiento de canales ni la seguridad Zero Trust.

---

## 1. Catálogo de Roles Especializados (v2)

| Rol | Modo | Ámbito de Propiedad (Rutas) | Habilidades Obligatorias | Prohibiciones Explícitas |
| :--- | :--- | :--- | :--- | :--- |
| **1. Coordinador / Arquitecto** | Lectura + Planificación + Integración | Documentación raíz (`AGENTS.md`, `GEMINI.md`, `rules.md`, `antigravity.md`, `archivos.md`, `agente.md`), `plan/` y coordinación de subagentes | Todas (como índice) | No delegar cambios sin frontera de archivos y criterio de verificación. |
| **2. Especialista Core & Bot Engine** | Escritura controlada | `backend/core/reglasDomino.js` (solo bajo solicitud expresa), `backend/bot-engine/` (`memoriaPublica`, `modeloCreencias`, `solverFinales`, `monteCarlo`, `orquestadorNivel4`, `geminiStrategist`, `persistenciaBots`, `auditorPartida`, `rutasBotsAvanzados`, `sesionBotsAvanzados`) | `engine-mathematics`, `bots-avanzados-engine`, `backend-surgical-change` | Prohibido editar UI, CSS, `torneo-ia/` o mezclar estado en `network/`. |
| **3. Especialista Red, Seguridad y SQLite** | Escritura | `backend/server.js`, `backend/network/`, `backend/db/`, `backend/services/`, `backend/routes/`, `backend/bot-engine/sesionGuest.js`, `frontend/src/context/AuthContext.jsx`, `NetworkContext.jsx`, `frontend/src/components/v2/` | `v2-security-invites`, `mode-isolation-audit`, `backend-surgical-change` | Prohibido tocar `backend/core/reglasDomino.js` o relajar enmascaramiento/Zero Trust. |
| **4. Especialista Torneo Bots IA** | Escritura | `backend/torneo-ia/`, `frontend/src/context/TorneoIAContext.jsx`, `frontend/src/components/torneoIA/` | `torneo-ia-orchestrator`, `backend-surgical-change`, `frontend-ui-geometry` | Prohibido editar `backend/bot-engine/`, `backend/network/`, `ConfettiOverlay.jsx`, `Table.jsx` o `PlayerHand.jsx`. |
| **5. Especialista Frontend UI, Geometría y Vuelo** | Escritura | `frontend/src/App.jsx`, `frontend/src/components/` compartidos (`Table`, `PlayerHand`, `Tile`, `FichaVoladoraOverlay`, `Inicio`, `ResponsiveStage`, `GuiaJuegoModal`), `frontend/src/hooks/`, `frontend/src/utils/` | `frontend-ui-geometry` | Prohibido tocar backend. Prohibido acoplar `Table.jsx` o `PlayerHand.jsx` a contextos de modo. |
| **6. Auditor / Verificador QA** | **Solo Lectura** | Todo el repositorio (lectura + ejecución de suites) | `mode-isolation-audit`, `v2-security-invites`, `engine-mathematics` | Prohibido editar código; entrega dictamen `PASS` / `FAIL` con evidencia real. |

---

## 2. Matriz de Aislamiento de Permisos (RACI simplificado)

| Directorio / Activo | Coordinador | Core & Bots | Red / Seg / SQLite | Torneo IA | Frontend UI | Auditor QA |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `backend/core/reglasDomino.js` | A | **R** (autorizado) | Lectura | Lectura | ❌ | V |
| `backend/bot-engine/` (excepto `sesionGuest.js`) | A | **R** | Lectura | Lectura | ❌ | V |
| `backend/server.js`, `network/`, `db/`, `services/`, `routes/`, `sesionGuest.js` | A | ❌ | **R** | ❌ | ❌ | V |
| `backend/torneo-ia/` y `frontend/src/components/torneoIA/` | A | ❌ | ❌ | **R** | Lectura | V |
| `frontend/src/components/v2/` y `context/AuthContext.jsx` | A | ❌ | **R** | ❌ | C | V |
| `Table.jsx`, `PlayerHand.jsx`, `geometryUtils.js`, `useVueloFicha.js` | A | ❌ | ❌ | ❌ | **R** | V |
| Contratos Socket.IO / REST / SQLite | **A** | C | **R** | C | C | V |

*Leyenda:* **R** = Responsable de editar · **A** = Aprueba integración · **C** = Consultado · **V** = Verifica sin editar · **❌** = Zona prohibida.

---

## 3. Protocolo de Flujo de Trabajo Multi-Agente

1. **Clasificar requerimiento (Coordinador):** identificar el módulo/canal afectado (`BOTS_IA`, `HUMANO`, `TORNEO_IA`, `GUEST`, `SUPER_ADMIN` o compartido) consultando [archivos.md](./archivos.md) y [antigravity.md](./antigravity.md).
2. **Contrato de delegación (Brief):** especificar objetivo concreto, archivos exactos autorizados, skill a cargar (`.agents/skills/<nombre>/SKILL.md`), líneas rojas aplicables y comando de validación.
3. **Ejecución segura:** paralelismo únicamente sobre ámbitos de escritura disjuntos. Si cambia un contrato REST/Socket/SQLite, backend define el contrato primero y frontend lo consume después.
4. **Verificación QA obligatoria:**
   - `node --check` sobre cada `.js` editado.
   - `npm --prefix backend test` (9 suites automatizadas).
   - `node frontend/src/utils/geometryRegression.mjs` si se tocó `geometryUtils.js`.
   - `npm --prefix frontend run lint` y `npm --prefix frontend run build` para cambios frontend.
5. **Escalamiento al propietario:** detenerse y consultar antes de tocar `backend/core/reglasDomino.js`, cambiar esquemas SQLite en producción, renombrar eventos/endpoints, o alterar reglas de cuota/seguridad (`5/5`, `4h`, `5 min`, `2` plazas Gemini, `16` sockets).
