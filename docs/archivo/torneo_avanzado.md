# Plan de Implementación — Modo Torneo Bots IA (`plan/torneo_avanzado.md`)

> **Estado:** Alcance aprobado · Listo para ejecución por fases  
> **Principio rector:** Aislamiento quíntuple estricto (Estudio / Red Local / Torneo Clásico / Bots Avanzados / Torneo Bots IA). Cero modificaciones a los 4 motores core (`game-engine`, `analysis-engine`, `knowledge-engine`, `statistics-engine`), cero cambios a `backend/torneo/`, cero cambios a `backend/bot-engine/` y cero cambios a `backend/network/*`.

---

## 1. Resumen Ejecutivo y Decisiones Aprobadas

El nuevo módulo **Torneo Bots IA** replica la estructura competitiva, persistencia portátil y experiencia visual del Modo Torneo Clásico, pero reemplaza el motor de decisión de los bots por la familia **`backend/bot-engine/`** (`BotDecisionService` + `MemoriaPublica`), manteniéndose 100% independiente de todos los demás ambientes.

### Matriz de Reglas y Ejecución Aprobada

| Dimensión | Decisión cerrada |
| :--- | :--- |
| **Aislamiento (Opción A)** | Módulo 100% independiente: `backend/torneo-ia/`, `backend/torneos_ia_saves/`, REST `/api/torneo-ia/*`, Socket.IO `torneo_ia_*`, `TorneoIAContext.jsx`, `frontend/src/components/torneoIA/`, estilos `.torneo-ia-*`, 5.ª tarjeta en `Inicio.jsx` protegida con `CLAVE_MODO_BOTS`. |
| **Formato del torneo** | 16 selecciones × 2 jugadores fijos (`Venezuela`: 1 humano + 1 bot; 15 países × 2 bots vía Gemini + fallback), 3 fases Round Robin ida y vuelta (6 rondas/fase: Fase 1 A–D, Fase 2 E–F con cruces fijos, Fase 3 Mesa Final), bloqueo estricto de rondas y desempates deterministas (Ronda 7). |
| **Meta de puntos** | **100 puntos** fijos en todas las partidas (`PF`/`PC` = marcador final, `DIF = PF - PC`, Victoria = `1`, Derrota = `0`). |
| **`BOTS_HEADLESS`** | **Nivel 1 (`N1`)** de `bot-engine` · Sin Monte Carlo ni Gemini (`0` llamadas) · `delay = 0 ms` · Simulación secuencial no bloqueante (`setImmediate`) con límites explícitos de bucle. |
| **`BOTS_VISIBLE`** | **Nivel 2 (`N2`)** de `bot-engine` · Monte Carlo acotado sin Gemini (`0` llamadas) · **4 manos descubiertas** · Ritmo percibido **`4000–5000 ms`** por jugada y **`3000 ms`** por pase. |
| **`HUMAN_VS_BOTS`** | **Nivel 4 (`N4`)** de `bot-engine` para los 3 bots · Cupo **`21` llamadas a Gemini por mano** (reiniciado cada mano) · Manos ajenas enmascaradas `{ left: null, right: null, masked: true }` mientras `gameOver === false` (incluido `dealtHands`) · Ritmo percibido **`6000–8000 ms`** por jugada (descontando cálculo real) y **`4000 ms`** por pase. |
| **`MemoriaPublica`** | **100% en memoria** (sin archivos en disco por turno/partido). Se instancia por partido, se reinicia al comenzar cada mano nueva y se **destruye/libera al finalizar el partido** en los 3 modos (`BOTS_HEADLESS`, `BOTS_VISIBLE`, `HUMAN_VS_BOTS`). |
| **Mesa y UX** | Sin modal de análisis/coach. Idénticos íconos, controles y patrón fachada sobre `Table.jsx` y `PlayerHand.jsx` que el Torneo Clásico, añadiendo botón/control local para **quitar los papelillos (`ConfettiOverlay`)** cuando aparezcan (sin modificar `ConfettiOverlay.jsx`). |
| **Replays y Persistencia** | JSON Maestro con identificador `tipoTorneo: "BOTS_AVANZADOS"`, autoguardado por cierre de ronda en `backend/torneos_ia_saves/`, botón de limpieza segura en servidor (`DELETE /api/torneo-ia/saves`) y `gameLog` 100% compatible con `LaboratorioEstudio.jsx`. |
| **Módulos intactos** | `backend/torneo/`, `backend/bot-engine/`, `backend/network/*`, los 4 motores core y `backend/config/rule_*.json` permanecen **100% sin modificar**. |

---

## 2. Arquitectura y Contratos del Nuevo Módulo

### 2.1 Backend (`backend/torneo-ia/`)

1. **`config/torneo_ia_config.json`**
   - Centraliza parámetros inmutables del modo: `tipoTorneo: "BOTS_AVANZADOS"`, `puntosMeta: 100`, niveles por modo (`N1` / `N2` / `N4`), tiempos percibidos (`0 ms`, `4000–5000 ms / 3000 ms`, `6000–8000 ms / 4000 ms`), cupos Gemini (`0` / `0` / `21`) y guardias de simulación headless (`maxRebarajadosPorMano: 10`, `maxJugadasPorMano: 60`, `maxManosPorPartido: 40`).
2. **`data/initial_teams.json` y `data/fallback_teams.json`**
   - Equipo base `Venezuela` (1 humano + 1 bot fijos) y respaldo local determinista con 15 selecciones × 2 bots realistas.
3. **`equiposService.js`**
   - Genera las 16 selecciones (2 jugadores fijos c/u) combinando `initial_teams.json`, Gemini API (`GEMINI_API_KEY`, `GEMINI_MODEL`, validación de esquema + timeout) y respaldo obligatorio `fallback_teams.json`.
4. **`persistenciaService.js`**
   - Opera exclusivamente sobre `backend/torneos_ia_saves/` (nunca `backend/repartos/` ni `backend/torneos_saves/`).
   - Formato de autoguardado: `torneo_ia_{nombreSanitizado}_{torneoId}_fase{X}_ronda{Y}_completa.json`.
   - `validarSnapshotTorneoIA`: exige `tipoTorneo === "BOTS_AVANZADOS"`, esquema, versión, 16 equipos, consistencia de fase/ronda e IDs de partido (impide importar por error un JSON de Torneo Clásico).
   - `limpiarSavesIA`: resuelve rutas estrictamente dentro de `TORNEOS_IA_SAVES_DIR` y elimina solo archivos regulares `.json` (sin traversal ni subdirectorios).
5. **`torneoEngine.js`**
   - Máquina de estados determinista: Fase 1 (Grupos A–D, 6 rondas ida y vuelta sin cruces consecutivos repetidos), Fase 2 (`E = [1°A, 2°B, 1°C, 2°D]`, `F = [2°A, 1°B, 2°C, 1°D]`, 6 rondas), Fase 3 (Mesa Final, 6 rondas), bloqueo estricto de Ronda `N+1` hasta completar Ronda `N` + autoguardado, y desempates deterministas (Ronda 7: cuádruple, doble cima, doble 2° cupo, triple cima, triple 2° cupo y juego extra en empate total `PG + DIF`).
6. **`runnerHeadlessIA.js`**
   - Ejecución secuencial `async/await` (un partido detrás de otro, nunca en paralelo) a 100 pts con `delay = 0 ms`, cediendo con `setImmediate` entre jugadas/manos/partidos.
   - Usa `game-engine` **solo** para validación legal y rotación de turnos (`isJugadaValida`, `listarJugadasValidas`, `tieneJugadasValidas`, `nextTurn`) y `BotDecisionService` en **`N1`** (sin MC ni Gemini).
   - Crea `MemoriaPublica` al iniciar el partido, la reinicia en cada mano y la libera explícitamente al finalizar el partido (`finally`).
   - Retorna `{ matchId, winnerTeamId, scoreA, scoreB, gameLog }` con esquema idéntico al esperado por `useReproductor.js` / `LaboratorioEstudio.jsx`.
7. **`sesionTorneoIA.js`**
   - Sesión aislada en vivo para `HUMAN_VS_BOTS` y `BOTS_VISIBLE`:
     - **`HUMAN_VS_BOTS`:** 3 bots en **`N4`**, cupo **`21`** llamadas Gemini/mano (reiniciado en cada mano), manos ajenas enmascaradas `{ left: null, right: null, masked: true }` mientras `gameOver === false` (incluido `dealtHands`), ritmo mínimo percibido **`6000–8000 ms`** por jugada (descontando tiempo real de cálculo) y **`4000 ms`** por pase.
     - **`BOTS_VISIBLE`:** 4 bots en **`N2`**, Gemini deshabilitado (`0`), 4 manos descubiertas, ritmo mínimo percibido **`4000–5000 ms`** por jugada (descontando cálculo real) y **`3000 ms`** por pase.
   - `MemoriaPublica` instanciada por partido, reiniciada entre manos y **eliminada/liberada** al finalizar el partido o invocar `stop()`.
   - Consume `game-engine` únicamente para validez legal y turnos. Sin estado de Coach/Analizador.
8. **`rutasTorneoIA.js` + enganche mínimo en `backend/server.js`**
   - **REST (`/api/torneo-ia/*`, protegido con `validarClaveBots`):**
     - `POST /api/torneo-ia/crear`
     - `POST /api/torneo-ia/importar`
     - `GET /api/torneo-ia/:torneoId`
     - `GET /api/torneo-ia/:torneoId/exportar`
     - `POST /api/torneo-ia/:torneoId/simular` (`{ scope: 'partido' | 'grupo' | 'ronda', matchId?, groupId? }`)
     - `GET /api/torneo-ia/saves`
     - `DELETE /api/torneo-ia/saves`
   - **Socket.IO (`torneo_ia_*`):**
     - Cliente → Servidor: `torneo_ia_unirse`, `torneo_ia_iniciar_partido`, `torneo_ia_jugar`, `torneo_ia_pasar`, `torneo_ia_salir_mesa`.
     - Servidor → Cliente: `torneo_ia_estado`, `torneo_ia_gameState`, `torneo_ia_gameOver`, `torneo_ia_partido_finalizado`, `torneo_ia_simulacion_progreso`, `torneo_ia_error`.
   - **Contrato `torneo_ia_gameState`:** `turnOrder`, `torneoIaMeta` (`{ torneoId, matchId, fase, ronda, executionMode, botLevel, teamA, teamB, puntosMeta: 100 }`), campos estándar de `gameState`, sin fugas de manos ajenas en `HUMAN_VS_BOTS`.

### 2.2 Frontend (`frontend/src/`)

1. **`context/TorneoIAContext.jsx`** (`TorneoIAProvider`, `useTorneoIA`): cliente REST `/api/torneo-ia/*` y Socket.IO `torneo_ia_*`, estado del torneo activo, progreso de simulación, exportar/importar JSON y limpieza de saves.
2. **`components/torneoIA/TorneoIADashboard.jsx`**: pestañas Fase 1 / Fase 2 / Mesa Final, tablas en tiempo real, panel de ronda (*Jugar*, *Ver*, *Simular*, *Simular Grupo*, *Simular Ronda*), *Descargar JSON*, *Cargar JSON*, *Limpiar JSONs servidor*, control para quitar papelillos si se muestra celebración de campeón.
3. **`components/torneoIA/TorneoIAGame.jsx`**: mesa en vivo (`HUMAN_VS_BOTS` y `BOTS_VISIBLE`) con patrón `facade` compatible con `Table.jsx` y `PlayerHand.jsx`, audio, barajado, resultados, **mismos íconos y opciones del Torneo Clásico** (sin Analizador/Coach), más botón visible para **quitar papelillos** (`ConfettiOverlay`) de forma local al módulo.
4. **`components/torneoIA/EquipoIAModal.jsx`** y **`GrupoIAModal.jsx`**: detalle de país/pareja, historial, calendario de 6 rondas + desempates y botón para abrir replays en `LaboratorioEstudio.jsx`.
5. **`components/torneoIA/torneoIA.css`**: estilos encapsulados `.torneo-ia-*` heredando paleta y tipografía actuales.
6. **Enganche mínimo:** 5.ª tarjeta en `Inicio.jsx` (validando `CLAVE_MODO_BOTS`, cuidando layout responsivo de 5 tarjetas) y rama `ambiente === 'torneo_ia'` en `App.jsx`.

---

## 3. Fases de Implementación y Criterios de Verificación

### Fase 1 — Configuración, Equipos, Máquina de Estados y Persistencia (`backend/torneo-ia/`)
- **Entregables:**
  - `backend/torneo-ia/config/torneo_ia_config.json`
  - `backend/torneo-ia/data/initial_teams.json` y `fallback_teams.json`
  - `backend/torneo-ia/equiposService.js`
  - `backend/torneo-ia/persistenciaService.js` (directorio `backend/torneos_ia_saves/`, guardia `tipoTorneo: "BOTS_AVANZADOS"`)
  - `backend/torneo-ia/torneoEngine.js`
  - `backend/test/torneo_ia_engine.js` (pruebas de fixture 6 rondas, bloqueo estricto, todos los desempates Ronda 7, cruces Fase 1→2→Final, validación de importación y limpieza segura de `torneos_ia_saves/`).
- **Verificación:** `node --check` en cada archivo creado + `node backend/test/torneo_ia_engine.js` en verde.

### Fase 2 — Motores de Partido sobre `BotDecisionService` (`runnerHeadlessIA.js` y `sesionTorneoIA.js`)
- **Entregables:**
  - `backend/torneo-ia/runnerHeadlessIA.js` (`N1`, `0 ms`, sin Gemini, `setImmediate`, límites de bucle, `MemoriaPublica` por partido destruida al finalizar, `gameLog` compatible con `LaboratorioEstudio`).
  - `backend/torneo-ia/sesionTorneoIA.js` (`HUMAN_VS_BOTS` en `N4` con cupo `21`/mano y `6–8 s` jugada / `4 s` pase; `BOTS_VISIBLE` en `N2` sin Gemini y `4–5 s` jugada / `3 s` pase; enmascaramiento estricto en `HUMAN_VS_BOTS`; destrucción de `MemoriaPublica` al cierre/`stop()`).
  - Ampliación de `backend/test/torneo_ia_engine.js` con pruebas de humo de `runnerHeadlessIA` (partido a 100 pts con `N1`, validación de `gameLog` y liberación de `MemoriaPublica`) y de configuración de ritmos/niveles/enmascaramiento en `sesionTorneoIA`.
- **Verificación:** `node --check` + `node backend/test/torneo_ia_engine.js` + verificación de cero cambios en `backend/bot-engine/` y `backend/torneo/`.

### Fase 3 — Transporte Backend (`rutasTorneoIA.js` + enganche en `backend/server.js`)
- **Entregables:**
  - `backend/torneo-ia/rutasTorneoIA.js` (REST `/api/torneo-ia/*` con `validarClaveBots` + Socket.IO `torneo_ia_*` + candado anti-simulaciones concurrentes).
  - Montaje mínimo en `backend/server.js` (sin tocar rutas/eventos de Estudio, Red Local, Torneo Clásico ni Bots Avanzados).
- **Verificación:** `node --check backend/torneo-ia/rutasTorneoIA.js` y `node --check backend/server.js` + pruebas CLI existentes (`backend/test/casos_remaining.js`, `backend/test/bot_engine.js`, `backend/test/torneo_engine.js`, `backend/test/torneo_ia_engine.js`).

### Fase 4 — Contexto, Entrada y Dashboard Frontend
- **Entregables:**
  - `frontend/src/context/TorneoIAContext.jsx`
  - `frontend/src/components/torneoIA/TorneoIADashboard.jsx`
  - `frontend/src/components/torneoIA/EquipoIAModal.jsx`
  - `frontend/src/components/torneoIA/GrupoIAModal.jsx` (incluyendo botón de replay en `LaboratorioEstudio.jsx`)
  - `frontend/src/components/torneoIA/torneoIA.css`
  - Integración mínima en `frontend/src/components/Inicio.jsx` (5.ª tarjeta protegida con `CLAVE_MODO_BOTS`) y `frontend/src/App.jsx` (`ambiente === 'torneo_ia'`).
- **Verificación:** `npm run lint` en `frontend/` sin errores.

### Fase 5 — Mesa en Vivo (`TorneoIAGame.jsx`), Quitar Papelillos y Validación Integral
- **Entregables:**
  - `frontend/src/components/torneoIA/TorneoIAGame.jsx` con patrón `facade` sobre `Table.jsx` y `PlayerHand.jsx`, idénticos íconos y opciones del Torneo Clásico (sin Analizador/Coach), más control visible para **quitar papelillos** (`ConfettiOverlay`) cuando aparezcan.
  - Revisión final de `git status` / `git diff` confirmando:
    - Cero cambios en `backend/game-engine/`, `backend/analysis-engine/`, `backend/knowledge-engine/`, `backend/statistics-engine/`, `backend/config/rule_*.json`, `backend/network/*`, `backend/torneo/`, `backend/bot-engine/`, `Table.jsx`, `PlayerHand.jsx`, `ConfettiOverlay.jsx`.
  - Validación completa: `node --check` backend, todas las suites CLI (`torneo_ia_engine.js`, `torneo_engine.js`, `bot_engine.js`, `casos_remaining.js`), `node frontend/src/utils/geometryRegression.mjs` y `npm run lint` en `frontend/`.
  - Revisión final de coherencia documental en `antigravity.md` y `archivos.md` (actualizando estados de "planificado" a "implementado" al cerrar).
