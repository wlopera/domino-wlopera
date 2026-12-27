# El Sistema Multi-Agente (`agente.md`) — Dominó WLOPERA

> **Propósito:** Definir los roles especializados, fronteras de escritura, protocolos de coordinación y criterios de verificación para operar *Dominó WLOPERA* con múltiples agentes (coordinador + subagentes especializados) dentro de Antigravity sin comprometer la integridad de los motores ni el aislamiento entre modos.

---

## 1. Principio de Diseño del Enjambre / Subagentes

*Dominó WLOPERA* combina cuatro dominios con distintos niveles de riesgo:
1. **Núcleo lógico-matemático** (alto riesgo de regresiones sutiles en decisiones de bots, trancas y deducción).
2. **Capa de red y aislamiento de modos** (alto riesgo de fugas de información entre manos o mezcla Estudio/Red).
3. **Capa visual, geometría y audio** (alto riesgo de desalineación de tablero en `1440×820` o móvil rotado `90°`).
4. **Analistas (Nativo y Gemini) y Laboratorio de Replay** (consumidores de solo lectura del estado de partida).

En lugar de que un único agente modifique múltiples capas a ciegas, el trabajo complejo se descompone en **roles con ámbito acotado** bajo la supervisión de un **Agente Coordinador**.

---

## 2. Catálogo de Roles Especializados

| Rol | Modo | Ámbito de Propiedad (Rutas) | Habilidades Obligatorias | Prohibiciones Explícitas |
| :--- | :--- | :--- | :--- | :--- |
| **1. Coordinador / Arquitecto** | Lectura + Planificación + Integración | Documentación raíz (`AGENTS.md`, `rules.md`, `antigravity.md`, `archivos.md`, `agente.md`) y coordinación de subagentes | Todas (como índice) | No delegar cambios sin definir frontera de archivos y criterio de "hecho". |
| **2. Especialista de Motores Core** | Escritura controlada (solo bajo solicitud expresa) | `backend/game-engine/`, `backend/analysis-engine/`, `backend/knowledge-engine/`, `backend/statistics-engine/`, `backend/config/rule_*.json` | `engine-mathematics`, `morf-cognitive`, `backend-surgical-change` | Prohibido editar UI, CSS o sockets. Prohibido introducir `eval()` o mutar `fichas_descubiertas` a mano. |
| **3. Especialista de Red y Sesiones** | Escritura | `backend/server.js`, `backend/network/identidad.js`, `salas.js`, `sesionEstudio.js`, `sesionJuego.js`, `frontend/src/context/` | `mode-isolation-audit`, `backend-surgical-change` | Prohibido tocar los 4 motores core. Prohibido cruzar eventos/estado de Modo Estudio y Red Local o exponer manos rivales. |
| **4. Especialista en Analistas y Estudio** | Escritura | `backend/study-dashboard/`, `backend/network/analista/`, `backend/network/analista-nativo/`, `frontend/src/components/chatAnalista*`, `frontend/src/components/estudio/`, `frontend/src/hooks/useReproductor.js`, `StudyDashboard.jsx` | `morf-cognitive`, `backend-surgical-change`, `frontend-ui-geometry` | Prohibido mutar el `gameState` vivo de una sesión durante consultas analíticas o replays. |
| **5. Especialista Frontend UI y Geometría** | Escritura | `frontend/src/components/`, `frontend/src/hooks/`, `frontend/src/utils/`, `frontend/src/App.jsx`, CSS | `frontend-ui-geometry` | Prohibido tocar backend. Prohibido acoplar `Table.jsx` o `PlayerHand.jsx` directamente a `NetworkContext`. |
| **6. Auditor / Verificador QA** | **Solo Lectura** | Todo el repositorio (lectura + ejecución de comandos de verificación) | `mode-isolation-audit`, `engine-mathematics` | Prohibido modificar archivos de código; su salida es dictamen de cumplimiento (`PASS` / `FAIL`) con evidencia. |

---

## 3. Matriz de Aislamiento de Permisos (RACI simplificado)

| Directorio / Activo | Coordinador | Motores Core | Red / Sesiones | Analistas / Estudio | Frontend UI | Auditor QA |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `backend/*-engine/` y `config/rule_*.json` | A | **R** | ❌ | Lectura | ❌ | V |
| `backend/server.js` y `backend/network/*.js` | A | ❌ | **R** | Lectura | ❌ | V |
| `backend/network/analista*` y `study-dashboard/` | A | Lectura | Lectura | **R** | ❌ | V |
| `frontend/src/context/` | A | ❌ | **R** | Lectura | Lectura | V |
| `frontend/src/components/estudio/` y `chatAnalista*` | A | ❌ | Lectura | **R** | Lectura | V |
| `frontend/src/components/` y `utils/geometryUtils.js` | A | ❌ | ❌ | ❌ | **R** | V |
| Contratos Socket.IO / `gameState` | **A** | C | **R** | C | C | V |

*Leyenda:* **R** = Responsable de editar · **A** = Aprueba integración · **C** = Consultado · **V** = Verifica sin editar · **❌** = Zona prohibida.

---

## 4. Protocolo de Flujo de Trabajo Multi-Agente

### Fase 1: Clasificación del Requerimiento (Coordinador)
1. Identificar el modo afectado: **Modo Estudio**, **Red Local**, **Laboratorio de Estudio** o **Compartido**.
2. Consultar [archivos.md](./archivos.md) y [antigravity.md](./antigravity.md) para ubicar los archivos exactos sin recorrer el árbol completo.
3. Si la tarea es **simple y local** (1–2 archivos en una sola capa), el Coordinador la resuelve directamente cargando la habilidad correspondiente.
4. Si la tarea **cruza múltiples capas** o exige auditoría paralela (p. ej., investigar un fallo en backend + frontend, o cambiar un contrato completo), el Coordinador invoca subagentes especializados con alcance explícito.

### Fase 2: Contrato de Delegación (Brief Obligatorio)
Todo subagente lanzado debe recibir en su prompt:
- **Objetivo concreto** y archivos exactos autorizados.
- **Líneas rojas aplicables** (extraídas de [rules.md](./rules.md)).
- **Habilidad a leer** antes de actuar (ruta `.agents/skills/<nombre>/SKILL.md`).
- **Criterio de terminado y validación** (`node --check`, `geometryRegression.mjs`, `npm run lint`, etc.).

### Fase 3: Ejecución y Verificación Cruzada
1. **Paralelismo seguro:** Dos subagentes solo pueden trabajar en paralelo si sus ámbitos de escritura son **disjuntos** (p. ej., `backend/network/` y `frontend/src/components/network/`, o dos auditores de solo lectura).
2. **Cambio en contratos:** Si cambia un evento Socket.IO o un campo de `gameState`, el **Especialista de Red** define primero el contrato exacto y solo después el **Especialista Frontend** consume la nueva estructura.
3. **Verificación QA:** Antes de cerrar cambios críticos (enmascaramiento, motores, geometría), el **Auditor QA** valida:
   - Sintaxis backend (`node --check`).
   - Pruebas de reglas (`node backend/test/casos_remaining.js`) si se tocaron reglas.
   - Regresión geométrica (`node frontend/src/utils/geometryRegression.mjs`) si se tocó `geometryUtils.js`.
   - Lint frontend (`npm run lint`) si se tocaron archivos `.js`/`.jsx`.
   - Cero fugas de manos ajenas en `sesionJuego.js:estadoPara`.

### Fase 4: Síntesis Ejecutiva al Usuario
El Coordinador consolida los resultados en un único reporte claro (Causa raíz / Archivos modificados / Cambio realizado / Validación realizada) y reporta cualquier hallazgo secundario sin alterarlo por iniciativa propia.

---

## 5. Cuándo Escalar al Usuario

Un agente **debe detenerse y consultar al usuario** cuando:
- Una corrección de UI o sockets parece exigir modificar un **motor core** (violación de caja negra).
- Se requiere renombrar un evento Socket.IO, una ruta REST o el esquema de `reparto_<sessionId>.json`.
- Existe ambigüedad entre cambiar comportamiento en **Modo Estudio**, **Red Local** o ambos.
- Se descubre un bug fuera del alcance solicitado (se documenta como hallazgo, no se corrige sin permiso).
