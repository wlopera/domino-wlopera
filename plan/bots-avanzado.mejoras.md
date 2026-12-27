# Plan Maestro de Mejoras Estratégicas para Bots Avanzados (`plan/bots-avanzado.mejoras.md`)

> **Estado:** Alcance aprobado — documentación previa a implementación.
> **Módulos beneficiados:** **Bots Avanzados** (`backend/bot-engine/`), **Torneo Bots IA** (`backend/torneo-ia/`, herencia automática vía `BotDecisionService`) y **Análisis de Bots** (`backend/bot-analisis/` + `frontend/src/components/botAnalisis/`), además de `AnalizadorIAModal.jsx`.

---

## 1. Diagnóstico Base y Objetivo

A partir de la auditoría de partidas reales de `Torneo Bots IA` (Nivel 4, partido `F1_A_R5_M2` MEX vs VEN, Rondas 2 y 6) y la revisión de `backend/bot-engine/`, se identificaron cuatro brechas estructurales:

1. **Final de 2 fichas sin detección determinista + omisión de `difPuntosPromMc` en N4:** cuando un bot con 2 fichas puede cuadrar a una pinta sin oxígeno ajeno (`oxigenoOculto === 0`) y garantizar dominó al turno siguiente (ej. `[6|1]` por `LEFT` cerrando luego con `[6|6]`), los pasos locales premiaban evacuar el doble ciegamente y `resolverMatrizDecisionN4` desempataba por `winRateMc + bonoBloqueo` ignorando `difPuntosPromMc`, provocando que entre dos jugadas de `100%` victoria eligiera la que ahorcaba el `[6|6]` y ganaba menos puntos.
2. **Determinizador uniforme sin lectura conductual del tablero:** `determinizador.js` solo filtraba por `fallasConfirmadas` (pases oficiales), asignando igual probabilidad a repartos inconsistentes con la historia de la mano (ej. un salidor libre con `[5|5]` escondiendo `[6|6]`, o un rival a 1 ficha que acaba de abrir una pinta).
3. **Ausencia de rol Jugador Mano/Pie y alerta de rival a 1 ficha:** `salidorId` existía en `MemoriaPublica`, pero no era consumido por `contextoBot.js`, `evaluadorNivel4.js`, `heuristicaNivel1.js` ni `monteCarlo.js`; tampoco había penalización específica al dejar viva la última pinta de `rivalSiguiente` cuando queda con 1 ficha.
4. **Visibilidad analítica para el humano:** toda nueva métrica, creencia o resolución exacta debe exponerse en **Análisis de Bots** (y en `AnalizadorIAModal.jsx` respetando anti-spoiler) para auditar el comportamiento de los bots antes y durante los torneos.

### Decisión explícita sobre "Pensada / No Pensada" (Tiempos de jugada)
- **Descartado por ahora** como señal de inferencia: en bots, los timeouts/reintentos o latencias de red de Gemini contaminan el reloj real; en humanos, distracciones, consultas al tablero o "pre-pensadas" durante el turno anterior generan demasiado ruido. Toda la inferencia se apoyará en **evidencia pura del tablero**.

---

## 2. Líneas Rojas Inviolables

1. **Motores Core intactos (Caja Negra):** cero modificaciones en `backend/game-engine/`, `backend/analysis-engine/`, `backend/knowledge-engine/`, `backend/statistics-engine/` ni `backend/config/rule_*.json`.
2. **Aislamiento de modos preservado:** cero modificaciones en `backend/network/*`, `backend/torneo/`, `Table.jsx`, `PlayerHand.jsx`, `ConfettiOverlay.jsx`. `backend/torneo-ia/` hereda las mejoras automáticamente consumiendo `BotDecisionService` sin alterar su aislamiento, matriz de niveles (`N1/N2/N4`), tiempos percibidos ni ciclo de vida de `MemoriaPublica`.
3. **Independencia absoluta entre Gemini y Monte Carlo:** `geminiStrategist.js` **nunca** recibe `winRatePct`, `difPuntosProm`, rankings de MC ni votos de Pasos 1/4. `opcionesLegales` se entrega en orden canónico neutro.
4. **Separación estricta de certezas 100% vs. creencias probabilísticas:**
   - `fallasConfirmadas`, `pintasMuertas`, la validez legal y el **veto de tranca 100% segura** utilizan exclusivamente **Capa A (100% certeza matemática)**.
   - Las probabilidades conductuales (**Capa B**) se usan únicamente para ponderar muestreos de Monte Carlo, ponderar mundos en el Solver Exacto de Finales y enriquecer el contexto transparente de Gemini y los modales de análisis.
5. **Anti-spoiler y protección de bucles:** toda nueva telemetría en `historialDecisiones` se oculta mientras `gameOver === false` y `!modoEntrenamiento` en sesiones en vivo; todo bucle o árbol de búsqueda tiene topes explícitos de iteraciones, nodos, mundos, profundidad y tiempo.

---

## 3. Especificación Técnica de Componentes

### 3.1 Motor de Creencias en 2 Capas (`backend/bot-engine/modeloCreencias.js` — Nuevo)
Función pura y estrictamente asimétrica `construirModeloCreencias(memoria, botId, manoBot, opciones)`:
- **Capa A — Deducción Exacta 100% (`deducirCapaExacta`):**
  - Propagación de restricciones acotada (*Arc Consistency*, máx. `12` iteraciones) sobre `fichasOcultas`, `fallasConfirmadas`, `pintasMuertas` y `fichasEnMano` de los 3 jugadores ajenos.
  - Deduce `fichasDetectadas100[pid]` (fichas con un único destino posible o forzadas por cupo exacto) y `fallasExtendidas100[pid]` (pintas ausentes en todas las fichas posibles de `pid`). Si detecta inconsistencia en un estado sintético, limpia deducciones sin afirmar falsas certezas.
- **Capa B — Inferencia Probabilística Pura del Tablero (`inferirCapaProbabilistica`):**
  - Recorre `memoria.tablero.historialCompleto` (máx. `60` eventos) y actualiza pesos multiplicativos acotados `[0.08 .. 3.5]` por jugador y ficha oculta usando únicamente hechos del tablero:
    1. *Salida libre reveladora (`esSalidaLibreRonda`):* abrir con doble bajo o mixta reduce el peso de `[6|6]`, `[5|5]`, `[4|4]` en pelo.
    2. *Dobles no acostados:* si una pinta `p` estaba abierta sin doble en ese extremo y el jugador no acostó `[p|p]`, reduce el peso de `[p|p]` (más fuerte si `p >= 4`).
    3. *Pintas evitadas reiteradamente:* evitar jugar por una pinta disponible en 2+ turnos reduce progresivamente el peso de fichas con esa pinta.
    4. *Pintas propuestas voluntariamente:* abrir una pinta (y especialmente al quedar con `1–2` fichas) incrementa el peso de fichas con esa pinta.
    5. *Tapar pinta recién abierta del compañero:* sin extremos iguales, sugiere jugada forzada y atenúa ligeramente el peso sobre la otra pinta intacta.
- **Contrato de salida:** `{ consistente, fichasDetectadas100, fallasExtendidas100, totalDetectadas100, pesosPorJugador, probabilidadPorFicha, resumenProbabilistico }`.

### 3.2 Detector de 2 Fichas y Solver Exacto de Finales (`backend/bot-engine/solverFinales.js` — Nuevo)
1. **`evaluarFinalDosFichas(contexto)` (0 ms):**
   - Activo cuando `mano.length === 2` en tablero no vacío.
   - Detecta jugadas que garantizan **auto-dominó forzado en 2 turnos** (cuadre `X|X` con `oxigenoOculto[X] === 0` o los otros 3 jugadores fallan ambos extremos resultantes al 100% según Capa A, y la 2.ª ficha propia entra legalmente sin doble sobre doble).
   - Entre varias jugadas ganadoras, prioriza cuadre sellado y mayor descarga/cierre de pips.
   - Integrado en `botDecisionService.js` como corte inmediato (`origen: 'auto_domino_2_fichas'`).
2. **`evaluarSolverFinales(contexto, candidatas, opciones)` (*Double-Dummy Alpha-Beta* cooperativo):**
   - Activo automáticamente cuando `fichasOcultas.length <= 7` (configurable en `bots_avanzados_config.json`: `maxFichasOcultas: 7`, `maxMundos: 120`, `maxNodosEnumeracion: 3500`, `maxNodosPorMundo: 6000`, `maxProfundidad: 24`, `timeoutMs: 250`).
   - Enumera exhaustivamente todos los mundos legales consistentes con Capa A (o cae a muestreo ponderado si excede `maxMundos`), asignando a cada mundo su verosimilitud de Capa B (`pesoMundo`).
   - Resuelve cada mundo mediante Minimax con poda Alpha-Beta cooperativo por pareja (`miEquipo` maximiza, rivales minimizan), optimizando victoria, diferencial exacto de puntos (`difPuntos`) y bono de cierre al alcanzar la meta de `100` pts (y minimizando pips perdidos cuando toda línea pierde).
   - Retorna `ranking` compatible con MC más `{ esExacto, mundosEvaluados, totalFichasOcultas, probCierre100Pct, nodosEvaluados }`.

### 3.3 Contexto Enriquecido, Determinizador Ponderado y Heurística N4
- **`contextoBot.js`:**
  - Calcula `rolMano`: `{ salidorId, salidorNombre, posicionRespectoSalidor (0..3), soyMano, soyPie, miEquipoEsMano, rivalSiguienteEsMano }`.
  - Calcula `alertaRivalUnaFicha`: `{ rivalSiguienteA1Ficha, rivalAnteriorA1Ficha, companeroA1Ficha, ultimaPintaRivalSiguiente, ultimaPintaCompanero }`.
  - Adjunta `creencias` (`construirModeloCreencias`) sin alterar `fallasConfirmadas` ni `evaluarTranca100Segura`.
- **`determinizador.js`:** acepta `pesosPorJugador` opcional (100% retrocompatible); pondera la selección MRV por `cupos[id] * peso(id, ficha)` y devuelve `pesoMundo`.
- **`monteCarlo.js`:** pasa `contexto.creencias.pesosPorJugador` al determinizador y refuerza `elegirJugadaPlayoutRapida` con cooperación ligera (proteger fallas del compañero, alerta rival a 1 ficha y evitar trancas perdedoras evidentes).
- **`evaluadorNivel4.js`:**
  - En Paso 4 considera `rolMano` (postura ofensiva si `miEquipoEsMano`, defensiva/corte si pie en desventaja), `alertaRivalUnaFicha` (bono alto por cortar/sellar `ultimaPintaRivalSiguiente` y penalización fuerte por dejarla viva cuando `rivalSiguienteA1Ficha === true`), y `fallasExtendidas100` de Capa A en `calcularBonoBloqueoN4`.
  - En Paso 1 y Paso 4 reconoce auto-dominó de 2 fichas para alinear votos con la certeza matemática.

### 3.4 Fusión por Utilidad Normalizada por Fase (`orquestadorNivel4.js` + `botDecisionService.js`)
- **Paso 2 en N4 (y N2/N3 en finales `<= 7` ocultas):** si `evaluarSolverFinales` aplica y responde `ok`, se usa como fuente de simulación (`fuenteSimulacion: 'solver_exacto'`); en caso contrario, corre Monte Carlo ponderado (`fuenteSimulacion: 'monte_carlo'`).
- **Resolución de empates y discrepancias (`resolverMatrizDecisionN4`):**
  - Mantiene compatibilidad de `tipoResolucion` y campos previos de `matrizNivel4`, incorporando:
    - **Utilidad de Simulación/Solver (`uSim` en `[0..100]`):** `0.78 * winRatePct + 0.22 * normPuntos(difPuntosProm) + bonoCierre100`.
    - **Utilidad Gemini (`uGem` en `[0..100]`):** voto independiente ponderado por `confianza`.
    - **Utilidad Cooperativa (`uCoop`) y Estadística (`uEst`):** normalizadas min-max `[0..100]` entre las candidatas del turno.
    - **Pesos dinámicos por fase** (configurables en `bots_avanzados_config.json`):
      - `inicio` (≤ 8 en mesa): `sim 0.40 | gem 0.25 | coop 0.20 | est 0.15`
      - `desarrollo` (9–17 en mesa): `sim 0.45 | gem 0.30 | coop 0.20 | est 0.05`
      - `final` (≥ 18 o algún jugador ≤ 2 fichas): `sim 0.55 | gem 0.25 | coop 0.18 | est 0.02`
    - **Salvaguarda de consenso (`>= 3` votos):** si la jugada consensuada empata en `winRatePct` (`<= 1.5%`) con otra opción que ofrece `>= 2.0` pts más de `difPuntosProm` (ej. `100%` vs `100%`), prevalece la mayor utilidad/puntos esperados.
    - **Desempate final determinista** (si `|U1 - U2| < 1.5`): mayor `difPuntosProm`, menor riesgo ante rival a 1 ficha, mayor descarga de pips.
- **`geminiStrategist.js`:** mantiene independencia total de MC; añade en `construirPayloadEjecutivo`: `meta.rolMano`, `mesa.alertaRivalUnaFicha` y `mesa.inferenciasTablero` (`fichasDetectadas100`, `pintasProbables`, `pintasEvitadasProbables`, `doblesPocoProbables`).

### 3.5 Exposición en Análisis de Bots y Analizador IA (Transparencia Total)
- **`backend/bot-analisis/comparadorService.js`:**
  - Reconoce `auto_domino_2_fichas` y `solver_exacto` en `construirEstadoCompuertaGemini`.
  - Expone `telemetriaAvanzada` en `evaluarTurnoComparativo` (`rolMano`, `alertaRivalUnaFicha`, `creencias`, `solverFinales`, `autoDomino2Fichas`, `utilidadNormalizadaN4`) y soporte en `consultarCaminoAvanzado` (`SOLVER_FINAL` opcional además de `HEURISTICA`, `MC`, `N4`, `GEMINI_PRUEBA`).
- **`backend/bot-analisis/chatAnalisisService.js`:** incorpora secciones dedicadas para Creencias del Tablero (100% y probabilísticas), Rol Mano/Pie, Alerta Rival 1 Ficha, Solver Exacto α-β y Utilidad Normalizada N4 tanto en el chat Backend determinista como en el contexto del chat Gemini.
- **`frontend/src/components/botAnalisis/ComparadorBotsModal.jsx` + `botAnalisis.css`:**
  - Badges de estado táctico (`Rol Mano/Pie`, `Rival a 1 ficha`, `Auto-dominó 2 fichas`, `Solver Exacto α-β` vs `MC Ponderado`).
  - Tabla enriquecida de **Utilidad Normalizada N4** (`Win %`, `Dif. Pts`, `U_sim`, `U_gem`, `U_coop`, `U_est`, `Utilidad Final`, fase y pesos aplicados).
  - Panel desplegable **"Creencias del Tablero (Capa A 100% y Capa B Probabilística)"** con fichas detectadas 100%, dobles poco probables y pintas evitadas/propuestas por jugador.
- **`frontend/src/components/botsAvanzados/AnalizadorIAModal.jsx` + `botsAvanzados.css`:**
  - Muestra las nuevas etiquetas de origen, `difPuntosProm`, `Utilidad Final`, `Solver Exacto α-β`, `Rol Mano/Pie` y resumen de creencias en Historial/Coach respetando estrictamente anti-spoiler (`ocultoPorAntiSpoiler` en vivo hasta fin de ronda o Modo Entrenamiento).

---

## 4. Fases de Implementación

### Fase 1 — Cimientos Matemáticos y de Creencias (`backend/bot-engine/`)
- Crear `backend/bot-engine/modeloCreencias.js` (Capa A 100% + Capa B probabilística pura del tablero).
- Crear `backend/bot-engine/solverFinales.js` (`evaluarFinalDosFichas` + `evaluarSolverFinales` Alpha-Beta cooperativo).
- Actualizar `backend/bot-engine/determinizador.js` (muestreo ponderado retrocompatible + `pesoMundo`).
- Actualizar `backend/bot-engine/config/bots_avanzados_config.json` (parámetros `solverFinales`, `creencias` y `nivel4.pesosFase`).
- **Validación:** `node --check` en cada archivo y validación JSON del config.

### Fase 2 — Integración en Motor de Decisión, N4 y Gemini (`backend/bot-engine/`)
- Actualizar `contextoBot.js` (`rolMano`, `alertaRivalUnaFicha`, `creencias`).
- Actualizar `monteCarlo.js` (determinizador ponderado + playout cooperativo mejorado).
- Actualizar `evaluadorNivel4.js` (`rolMano`, alerta rival a 1 ficha, `fallasExtendidas100`, alineación 2 fichas).
- Actualizar `orquestadorNivel4.js` (integración `solverFinales`, Utilidad Normalizada por Fase con `difPuntosPromMc` y salvaguarda de consenso).
- Actualizar `botDecisionService.js` (corte `auto_domino_2_fichas`, `solverFinales` en N2/N3/N4, telemetría enriquecida en `decisionMeta`) y `sesionBotsAvanzados.js` (filtro anti-spoiler para la nueva telemetría).
- Actualizar `geminiStrategist.js` (independencia estricta de MC intacta + `rolMano`, `alertaRivalUnaFicha` e `inferenciasTablero`).
- **Herencia Torneo Bots IA:** verificar que `backend/torneo-ia/` consume automáticamente las mejoras sin modificar su aislamiento.
- **Validación:** `node --check` en todos los `.js` tocados + `node backend/test/bot_engine.js` + `node backend/test/torneo_ia_engine.js`.

### Fase 3 — Exposición y Visualización en Análisis de Bots y Analizador IA
- Actualizar `backend/bot-analisis/comparadorService.js` y `backend/bot-analisis/chatAnalisisService.js` (telemetría completa, compuerta Gemini para `auto_domino_2_fichas`/`solver_exacto`, secciones de chat Backend/Gemini).
- Actualizar `frontend/src/components/botAnalisis/ComparadorBotsModal.jsx` y `botAnalisis.css` (badges tácticos, tabla de Utilidad Normalizada N4, panel de Creencias del Tablero y botón/vista de Solver de Finales).
- Actualizar `frontend/src/components/botsAvanzados/AnalizadorIAModal.jsx` y `botsAvanzados.css` (visualización de nuevas métricas en Coach e Historial con anti-spoiler).
- **Validación:** `node --check` en `backend/bot-analisis/*.js`, `node backend/test/bot_analisis.js`, `npm --prefix frontend run lint` y `npm --prefix frontend run build`.

### Fase 4 — Pruebas de Regresión Reales y Cierre
- Añadir en `backend/test/bot_engine.js` pruebas unitarias y de regresión:
  - Caso real **Ronda 2 T23** (`[6|6, 6|1]` en puntas `1|6`, `oxigenoOculto[6] === 0`) → debe elegir **`[6|1]` por `LEFT`** (cuadre a `6|6` y dominó forzado, sin ahorcarse).
  - Caso real **Ronda 6 T27** (`[1|0, 1|1, 5|1, 3|3]` en puntas `0|3`, 3 fichas ocultas, salida libre `[5|5]` y Diego a 1 ficha abriendo `0`) → debe elegir **`[1|0]` por `LEFT`**.
  - Deducción 100% por eliminación (Capa A), inferencias de conducta (Capa B), Solver Alpha-Beta exacto, rol mano/pie, independencia estricta de Gemini y anti-spoiler.
- Añadir en `backend/test/bot_analisis.js` aserciones de exposición de `telemetriaAvanzada` y respuestas de chat sobre creencias/solver/utilidad.
- Ejecutar batería completa: `bot_engine.js`, `bot_analisis.js`, `torneo_ia_engine.js`, `apertura_dinamica.js`, `npm --prefix frontend run lint` y `npm --prefix frontend run build`.
