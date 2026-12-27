# Reglas Inviolables de Ingeniería (`rules.md`) — Dominó WLOPERA

> **Autoridad:** Este documento constituye la norma técnica maestra del repositorio `c:\2026\Juego Domino`. Su resumen ejecutivo se carga automáticamente en cada sesión mediante [AGENTS.md](./AGENTS.md) y [GEMINI.md](./GEMINI.md). Ningún agente, subagente o refactorización puede infringir estas reglas sin autorización explícita del propietario del proyecto.

---

## 1. Stack Tecnológico y Estándar de Código

1. **Frontend obligatorio:** **React 19** (`react 19.2.8`) con **Vite 8** (`vite 8.2.2`), JavaScript ESM y componentes puros/modulares. Linter oficial: **Oxlint** (`npm run lint` en `frontend/`).
2. **Backend obligatorio:** **Node.js (CommonJS)** con **Express 5** (`express 5.2.1`), **Socket.IO v4** (`socket.io 4.8.3`) y **JWT** (`jsonwebtoken 9.0.3`). Entrypoint único: `backend/server.js` (puerto por defecto `3001`).
3. **Legibilidad sobre brevedad:** Priorizar siempre código **legible, explícito y modular** por encima de expresiones crípticas, ternarios anidados o micro-optimizaciones ilegibles.
4. **Cero dependencias innecesarias:** No introducir librerías externas ni frameworks de routing/estado (el frontend opera con enrutamiento por estado y React Context nativo).

---

## 2. Líneas Rojas de Arquitectura

### 2.1 Aislamiento Estricto de Modos
El sistema opera dos mundos completamente desacoplados que **jamás deben mezclar estado, eventos, autenticación ni persistencia**:

| Dimensión | Modo Estudio (Bots / Docencia) | Red Local (Multijugador) |
| :--- | :--- | :--- |
| **Tipo de socket** | `OBSERVADOR` (sin JWT; opcionalmente validado con `CLAVE_MODO_BOTS`) | `HUMANO` (JWT HS256 efímero de 12h emitido por `POST /api/token`) |
| **Sala / Agrupación** | `sessionId` por pestaña (`study_<ts>_<rand>`) en `Map sesionesEstudio` | `sala_id` gestionado en `Map salas` (`EN_ESPERA` → `INICIADA` → `FINALIZADA`) |
| **Orquestador Backend** | `backend/network/sesionEstudio.js` | `backend/network/salas.js` + `backend/network/sesionJuego.js` |
| **Contexto Frontend** | `frontend/src/context/GameContext.jsx` | `frontend/src/context/NetworkContext.jsx` + fachada en `NetworkGame.jsx` |
| **Eventos Socket.IO** | `playTile`, `passTurn`, `startGame`, `gameState`, `gameOver`, etc. | Prefijo `sala_*`, `crear_partida`, `iniciar_juego`, `desalojar_y_ocupar_silla`, etc. |
| **Visibilidad de manos** | Omnisciente (herramientas de estudio, `estudio`, `miv`, `DevConsole`, analistas) | Manos ajenas estrictamente ocultas hasta `gameOver === true` |

**Prohibición:** Nunca acoplar `Table.jsx` ni `PlayerHand.jsx` directamente a `NetworkContext`; Red Local debe seguir alimentándolos mediante el objeto fachada (`game` prop) construido en `NetworkGame.jsx`.

### 2.2 Motores Core como Caja Negra
Los siguientes directorios conforman el núcleo matemático, estratégico y deductivo del dominó:
- `backend/game-engine/` — Única fuente de verdad de validez (`isJugadaValida`), rotación de turnos (`nextTurn`) y orquestación táctica (`decidirJugada`).
- `backend/analysis-engine/` — Evaluación AST sin `eval`, prevalidadores globales (CAPA 0/1/2), árbol de roles (CAPA 3) y registro de acciones.
- `backend/knowledge-engine/` — Deducción 100% cierta (`deducirFichasCuadre`), MRH y matriz cognitiva asimétrica (`morf.js`).
- `backend/statistics-engine/` — Conteo lineal de pintas (`pintasGlobal`), `faltantes`, `pintasMuertas` y `mapaCalor`.

**Regla inviolable:** Queda **prohibido** modificar cualquiera de estos 4 motores para resolver problemas de UI, CSS, geometría, transporte Socket.IO, salas o chat. Toda intervención en un motor core requiere solicitud directa del usuario y activación de las habilidades [engine-mathematics](./.agents/skills/engine-mathematics/SKILL.md) y/o [morf-cognitive](./.agents/skills/morf-cognitive/SKILL.md).

### 2.3 Contratos Inmutables de Datos y Transporte
Cualquier cambio en red o interfaz debe preservar exactamente estas estructuras:
1. **`state.board[]`:** Arreglo ordenado de jugadas `{ tile: { left, right }, extreme: 'CENTER'|'LEFT'|'RIGHT', playedBy }` con metadatos analíticos opcionales (`ruleId`, `priority`, `delayType`, `label`, etc.).
2. **`state.hands`:** Diccionario indexado por `playerId`. En **Red Local** mientras `gameOver === false`, toda mano ajena debe llegar enmascarada como `{ left: null, right: null, masked: true }` (nunca filtrar valores reales de fichas rivales en tránsito).
3. **`state.extremes`:** `{ leftValue: number|null, rightValue: number|null }`.
4. **`state.mrh`:** Registro público por jugador con `{ pintas_castigadas, pintas_propuestas, cuadres_realizados, fallas_confirmadas }`.
5. **`state.morf`:** Diccionario indexado por `observadorId` con `registro_jugadores[pid]` (`rol_mesa`, `fallas`, `fichas_descubiertas`, `pintas_jugadas`).
6. **Nombres de eventos Socket.IO y rutas REST:** Prohibido renombrar eventos o endpoints existentes sin actualizar de forma atómica backend y frontend y contar con aprobación explícita.
7. **Persistencia efímera en `backend/repartos/`:** `reparto_<sessionId>.json` y `rondas_<sessionId>.json` son exclusivos de Modo Estudio y se limpian al cerrar sesión y al reiniciar el servidor; el formato mínimo de reparto (`{ fichas_iniciales, tablero, starter, requireDoubleSix, proximo_turno }`) debe mantenerse compatible con `RepartoModal.jsx` y `useReproductor.js`.

---

## 3. Invariantes Matemáticas y Cognitivas del Dominó

1. **Conteo lineal de pintas (`statistics-engine/index.js`):**
   - Cada ficha mixta `[a|b]` suma `1` a `pintasGlobal[a]` y `1` a `pintasGlobal[b]`.
   - Un **doble** `[p|p]` suma **una sola vez** a `pintasGlobal[p]`, nunca dos veces.
2. **Faltantes y pintas muertas:**
   - `faltantes[p] = 7 - pintasGlobal[p]` (`TOTAL_FICHAS_POR_PINTA = 7`).
   - Cuando `faltantes[p] === 0`, la pinta entra en `pintasMuertas[]` y queda prohibida en cualquier predicción o estructura MORF activa.
3. **Validez y reglas de mesa (`game-engine/index.js`):**
   - Tablero vacío: solo `extreme === 'CENTER'`, turno de `state.starter` y `[6|6]` obligatorio si `requireDoubleSix === true`.
   - Tablero activo: coincidencia numérica con `extremes.leftValue` (`LEFT`) o `extremes.rightValue` (`RIGHT`), y **prohibido colocar un doble pegado a otro doble** en el mismo extremo.
   - Re-barajado: si un jugador recibe `>= 4` dobles, se re-baraja **como máximo una vez**.
   - Cierre de ronda: `empty_hand`, `auto_deadlock` (7 fichas de la misma pinta en mesa y ambas puntas en esa pinta) o `deadlock` (`consecutivePasses >= 4`). Meta de torneo: `WIN_SCORE = 100`.
4. **Deducción cognitiva pura (`knowledge-engine/index.js` + `morf.js`):**
   - `fichas_descubiertas` se recalcula integralmente mediante `refrescarMorfFichas()` → `deducirFichasCuadre()`, nunca inyectando deducciones manuales ad-hoc.
   - Al registrarse paso o falla confirmada, el motor purga la pinta inconsistente y jamás debe emitir certezas sobre pintas muertas.
5. **Evaluación AST segura (`analysis-engine/modules/astEngine.js`):**
   - Prohibido introducir `eval()` o `new Function()` para evaluar condiciones de reglas JSON.

---

## 4. Disciplina Operativa y Eficiencia de Contexto

1. **Enfoque quirúrgico:** Trabajar exclusivamente sobre los archivos pertinentes a la solicitud. Prohibido explorar masivamente el repositorio salvo que el usuario solicite una auditoría general.
2. **Cero refactorizaciones oportunistas:** No reescribir archivos completos ni aplicar "mejoras de estilo" fuera del alcance pedido. Preferir diffs mínimos y verificables.
3. **Protección de bucles:** Todo ciclo o algoritmo iterativo sobre fichas, manos, extremos o geometría (`geometryUtils.js`, `actionRegistry.js`, `useReproductor.js`) debe incluir condiciones de corte explícitas (`break` o tope de iteraciones) que impidan bucles infinitos.
4. **Respeto al layout lógico:** Toda interacción de arrastre o posicionamiento dentro de `ResponsiveStage` (`1440×820`) debe compensar el factor de escala `--k` (y la rotación de `90°` en móvil vertical cuando aplique).
5. **Consultar antes de expandir alcance:** Si una tarea requiere modificar un módulo protegido o cruzar capas, detenerse y pedir confirmación al usuario.

---

## 5. Control de Calidad y Validación Obligatoria

| Tipo de cambio | Validación mínima obligatoria |
| :--- | :--- |
| **Cualquier archivo `.js` del backend** | `node --check <ruta_del_archivo>` |
| **Reglas o lógica de `analysis-engine` / `backend/config/rule_*.json`** | `node --check` sobre los módulos afectados + `node backend/test/casos_remaining.js` |
| **Geometría de tablero (`frontend/src/utils/geometryUtils.js`)** | `node frontend/src/utils/geometryRegression.mjs` (y revisar paridad entre loop principal y `projectNext`) |
| **Componentes/hooks del frontend React** | `npm run lint` (Oxlint) y, ante cambios estructurales, `npm run build` dentro de `frontend/` |

---

## 6. Formato de Reporte para Cambios de Código

Al ejecutar correcciones o cambios puntuales de código, cerrar siempre con síntesis ejecutiva:
- **Causa raíz:** 1 oración precisa.
- **Archivos modificados:** Rutas exactas con enlace clicable.
- **Cambio realizado:** Resumen o diff conciso del ajuste quirúrgico.
- **Validación realizada:** Comando ejecutado y resultado real observado.
