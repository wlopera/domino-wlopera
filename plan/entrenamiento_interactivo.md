# Especificación Técnica — Módulo de Entrenamiento Interactivo (`Domino Trainer`)

> **Estado:** Alcance aprobado — arquitectura y contratos sincronizados en `antigravity.md`, `archivos.md` y `.agents/skills/entrenamiento-trainer/SKILL.md` (listo para Fase 1)  
> **Principio rector:** Entrenamiento constante, modular y **sin estrés** para mejorar la memoria de trabajo, el conteo de tantos/pintas, la lectura de fallas y la toma de decisiones del jugador humano en dominó venezolano.

---

## 1. Visión General y Principios de Diseño

**Domino Trainer** es el **7.º ambiente independiente** de *Dominó WLOPERA* (7.ª tarjeta en `Inicio.jsx`, protegida con `CLAVE_MODO_BOTS`).

Durante partidas reales contra **3 bots avanzados Nivel 4 (`N4`)**, el módulo pausa de forma controlada el flujo en cada turno del humano (salvo la primera ficha si es el salidor) para lanzar preguntas deterministas sobre la información pública y deducible de la mesa, combinando:
- **Diseño cero estrés (por defecto):** sin cuenta regresiva punitiva; la modal puede moverse, minimizarse, cerrarse y reabrirse, y cada pregunta puede responderse, asistirse con comodines o saltarse.
- **Progresión configurable:** opciones de **Nivel de preguntas**, **Modo Enfoque** (práctica dirigida por habilidad) y **Manejo de tiempos** (desde relajado sin reloj hasta medición de velocidad mental).
- **Entrenamiento constante y repetible:** persistencia en JSON (estilo `backend/torneos_saves/`) tanto del **perfil acumulado** como de **partidas completas con sus preguntas, respuestas e intentos**, permitiendo repetir exactamente las mismas manos varias veces para comparar avance y reducción de fallos.

---

## 2. Líneas Rojas y Aislamiento Séptuple

1. **Aislamiento total de modos:**
   - Directorios dedicados: `backend/entrenamiento/`, `backend/entrenamiento_saves/` y `frontend/src/components/entrenamiento/` + `frontend/src/context/EntrenamientoContext.jsx`.
   - Cero cambios en `sesionEstudio.js`, `salas.js`, `sesionJuego.js`, `backend/torneo/`, `backend/torneo-ia/`, `backend/bot-analisis/`, `GameContext.jsx` ni `NetworkContext.jsx`.
   - Rutas propias `/api/entrenamiento/*` y eventos Socket.IO propios con prefijo `entrenamiento_*`.
2. **Motores Core y `bot-engine` como Caja Negra (solo lectura):**
   - Prohibido modificar `backend/game-engine/`, `backend/analysis-engine/`, `backend/knowledge-engine/`, `backend/statistics-engine/` y `backend/bot-engine/`.
   - Consumo en solo lectura:
     - `game-engine`: validación legal y rotación de turnos (`isJugadaValida`, `listarJugadasValidas`, `tieneJugadasValidas`, `nextTurn`).
     - `bot-engine`: `BotDecisionService` (bots **N4**), `MemoriaPublica` y `modeloCreencias` (**Capa A 100% certeza**).
     - `statistics-engine` / `knowledge-engine` (si aplica para cruces/validación): conteo de pintas (`doble = 1`, `faltantes = 7 - pintasGlobal`) y deducción exacta.
3. **Patrón Fachada en Frontend:**
   - `EntrenamientoGame.jsx` reutiliza `Table.jsx`, `PlayerHand.jsx`, `ResponsiveStage.jsx`, `BarajandoOverlay.jsx` y `RoundResultsModal.jsx` vía objeto `facade`, sin acoplarlos al contexto nuevo.
   - El **toggle de colores de fichas por jugador** reutiliza la capacidad visual existente (`Tile.jsx` + `utils/devColors.js`) mediante la fachada.
4. **Anti-Spoiler estricto:**
   - Manos de los 3 bots y `dealtHands` se envían enmascaradas (`{ left: null, right: null, masked: true }`) mientras `gameOver === false`.
   - Toda pregunta, pista, comodín y explicación se calcula exclusivamente a partir de información pública de la mesa + la mano del humano.

---

## 3. Reglas de Partida, Bots N4 y Ciclo de Vida de Sesión

- **Oponentes:** 3 bots **Nivel 4 (`N4`)** fijos de `backend/bot-engine/`.
- **Configuración (`backend/entrenamiento/config/entrenamiento_config.json`):**
  - Ritmo visual de bots: `4000–5000 ms` por jugada (descontando cálculo real), configurable.
  - Cupo de Gemini para bots `N4`: configurable por mano (default sugerido: `10` llamadas/mano, con fallback automático local si no hay `GEMINI_API_KEY`).
  - Meta de partida: `100` puntos (o modo mano libre / repetición de escenario cargado).
- **Limpieza automática de sesión y timers en servidor:**
  - Si el navegador se desconecta o recarga (`disconnect`), el servidor aplica una **ventana de gracia (`5000 ms`)**.
  - Si el cliente no reconecta dentro de ese plazo, detiene todos los temporizadores (`stop()`), libera `MemoriaPublica` y elimina la sesión de RAM.
  - El perfil, estadísticas y partidas guardadas en `backend/entrenamiento_saves/` permanecen intactos en disco.

---

## 4. Flujo de Interrupción, Modal y UX de Mesa

### 4.1 Momento de Disparo
- Se genera una pregunta en **cada turno del jugador humano** antes de su acción, **excepto** cuando es el salidor en la primera ficha de la mano (`board.length === 0`).
- **Turnos sin jugada válida (pase):** también se dispara la pregunta; tras responder, saltar o minimizar, el humano decide libremente cuándo pulsar el botón de **Pasar**.

### 4.2 Comportamiento de la Modal (`PreguntaTrainerModal.jsx`)
- **Arrastrable (movible)** sobre el escenario y **minimizable / cerrable** para inspeccionar el tablero en todo momento.
- **Botón fijo en la mesa** (*"Pregunta pendiente / Reabrir pregunta"*) para volver a abrir la modal en cualquier instante del turno si se cerró o minimizó.
- **Acciones disponibles:**
  - **Responder:** valida en backend y muestra resultado inmediato.
  - **Si la respuesta falla:** muestra botón explícito **"Ver respuesta y explicación"** con justificación paso a paso basada en jugadas y pases reales de la mano.
  - **Saltar / Posponer:** permite continuar el turno sin bloqueo punitivo (registrando la pregunta como *omitida* para reforzarla en el resumen post-mano).
- **Toggle de Colores por Jugador:** interruptor visible en mesa (`Colores por jugador: ON/OFF`) para colorear las fichas según el jugador que las bajó, facilitando el entrenamiento inicial y permitiendo apagarlo para simular una mesa real.

### 4.3 Controles de Respuesta Estructurados (Cero Texto Libre)
Para evitar errores de tipeo y hacer la experiencia rápida y táctil:
1. **Selección múltiple (respuesta única):** botones claros (números, opciones lógicas, Sí/No con causa).
2. **Multiselección (varias respuestas válidas):** ej. marcar varias fichas faltantes de un palo o varias fallas de un bot.
3. **Selector visual de fichas:** grilla compacta con estética de `Tile.jsx` para elegir una o varias fichas exactas.
4. **Selector visual de asientos/jugadores:** tarjetas con posición y nombre (*Compañero / Derecha / Izquierda*).

---

## 5. Motor Modular de Preguntas (Extensible y 100% Determinista)

El motor en `backend/entrenamiento/preguntas/` se organiza como un **registro modular de plantillas** (cada categoría en su propio generador) para permitir añadir nuevos análisis en el futuro sin reescribir el núcleo.

### 5.1 Ejes / Micro-habilidades (5 ejes base + 1 táctico progresivo)
1. **Memoria de jugadas y eventos** *(disponible incluso con pocas fichas en mesa)*:
   - ¿Qué jugador jugó la ficha `[a|b]`?
   - ¿Quién abrió la punta `N` en determinado momento de la mano?
   - ¿Con qué ficha salió el salidor de esta mano?
   - ¿Quién pasó en su turno anterior?
2. **Conteo de tantos (puntos)** *(constante del mazo doble-6: `168` puntos totales)*:
   - ¿Cuántos tantos hay actualmente en la mesa?
   - ¿Cuántos tantos faltan por bajar en total (`168 - mesa`) o repartidos en las otras 3 manos (`168 - mesa - tu mano`)?
   - Peso inicial de mano (en turnos tempranos: pesada vs. ligera).
3. **Conteo de pintas (descarte activo):**
   - ¿Qué fichas faltan por salir de la pinta `X`? *(multiselección visual de fichas)*
   - ¿Cuántas fichas quedan vivas de la pinta `X`?
   - ¿Qué pintas están actualmente muertas (`faltantes === 0`)?
4. **Rastreo de fallas:**
   - ¿Qué fallas confirmadas presenta el bot `X`? *(multiselección `0..6`)*
   - ¿Qué jugadores ya demostraron falla a la pinta `P`? *(multiselección de asientos)*
5. **Deducción 100% certeza (Capa A / Cuadre):**
   - ¿Es posible que el bot `X` tenga la ficha `[a|b]` tras sus pases previos?
   - ¿Qué jugadores **NO** pueden tener la ficha `[a|b]`?
   - ¿Quién posee con 100% de seguridad la última ficha viva de la pinta `X`? *(solo cuando Capa A / `deducirFichasCuadre` lo garantiza al 100%)*.
6. **Lectura táctica y Cierre / Tranca (progresivo / Nivel Avanzado):**
   - Evaluación de puntos vivos para cierre/tranca y detección de pinta que castiga al rival de la derecha sin herir al compañero.

### 5.2 Reglas de Calidad del Generador
- **Respaldo garantizado (nunca se queda sin pregunta):** si aún no hay pases ni deducciones 100%, cae automáticamente a preguntas válidas de *Memoria de eventos*, *Conteo de tantos* o *Conteo de pintas*.
- **Verificación anti-azar:** puede reformular un hecho ya validado desde otro ángulo en un turno posterior (ej. de *"¿Quién pasó con 5?"* a *"¿Qué fallas confirmadas tiene el bot de la derecha?"*) para confirmar retentiva real y no suerte.
- **Antirrepetición:** evita repetir la misma plantilla idéntica en turnos consecutivos.

---

## 6. Comodines, Opciones Anti-Estrés y Métricas de Avance

### 6.1 Comodines / Ayudas Pedagógicas
Disponibles dentro de la modal (configurables como ilimitados en modo relajado o acotados por mano en modo desafío):
- **50/50 (Descarte):** elimina la mitad de las opciones incorrectas.
- **Pista lógica:** entrega un indicio deducible sin revelar la respuesta final.
- **Lupa en mesa:** resalta visualmente en el tablero las fichas vinculadas a la pregunta (ej. todas las de la pinta preguntada o las jugadas por un bot específico).
- **Bitácora de pases:** abre un resumen temporal de los pases públicos ocurridos en la mano actual.

### 6.2 Configuración de Entrenamiento (Sin Estrés → Competitivo)
Configurable antes de iniciar y ajustable entre manos:
- **Nivel de preguntas:** `Básico` | `Intermedio` | `Avanzado` | `Adaptativo` *(default: `Básico` o `Adaptativo suave`)*.
- **Modo Enfoque:** `Todos (Adaptativo)` o práctica dirigida en un subconjunto de ejes (*Memoria*, *Conteo tantos*, *Conteo pintas*, *Fallas*, *Deducción 100%*, *Táctica/Tranca*).
- **Manejo de tiempos:**
  - `Relajado (default)`: sin cronómetro visible ni presión; registra tiempos en segundo plano.
  - `Medición visible`: muestra cronómetro informativo para entrenar agilidad mental sin cortar el turno.
  - `Desafío cronometrado (opcional)`: tiempo objetivo por pregunta (sin perder la partida al vencer, solo marcando fuera de tiempo).

### 6.3 Métricas y Radar de Habilidades
El perfil distingue explícitamente:
- **Acierto puro** (sin comodines y con colores por jugador apagados) vs. **Acierto asistido** (usando comodín o colores por jugador), midiendo la independencia real en mesa.
- **Radar por los 5+ ejes:** porcentaje de acierto, racha y **tiempo promedio de respuesta** por categoría.
- **Motor adaptativo:** prioriza gradualmente las categorías con menor precisión o mayor tiempo de respuesta, subiendo de nivel solo cuando el jugador demuestra estabilidad.

---

## 7. Resumen Post-Mano, Persistencia JSON y Re-entrenamiento Multi-Intento

### 7.1 Resumen Corto Post-Mano
Al finalizar cada mano, se muestra un resumen enfocado en consolidar aprendizaje:
- Precisión de la mano (*puros vs. asistidos*), tiempo promedio y evolución por eje.
- Listado compacto de **preguntas falladas o saltadas**, con su respuesta correcta y explicación paso a paso.
- *(Fase progresiva)* Comparativa táctica de turnos clave del humano frente a la evaluación pública de **Bot N4**.
- Acceso opcional para abrir la mano en `LaboratorioEstudio`.

### 7.2 Persistencia JSON en `backend/entrenamiento_saves/`
Dos artefactos JSON portables (descargables, importables y depurables desde el panel con confirmación vía `DELETE /api/entrenamiento/saves`):
1. **Perfil del entrenador (`perfil_<usuario>.json`):** estadísticas acumuladas por eje, tiempos promedio, nivel adaptativo actual, historial resumido de sesiones y preferencias anti-estrés.
2. **Partida / Sesión entrenable (`entrenamiento_<usuario>_<id>.json`, `tipo: "ENTRENAMIENTO_DOMINO"`, `version: 1`):**
   - `configuracion`: nivel, enfoque, manejo de tiempos, colores y comodines.
   - `manos[]`: por cada mano, `dealtHands`, `starter`, `historialJugadas[]` (compatible con `LaboratorioEstudio` y replay determinista).
   - `intentos[]`: historial versionado de cada intento realizado sobre esa misma partida (`intentoNumero`, fecha, `preguntasRespuestas[]` con turno, pregunta, respuesta humana, correcta, comodines usados, colores activos, tiempo ms, resultado y puntaje por eje).

### 7.3 Modo Repetición de Partida (Medición Real de Mejora)
El jugador puede cargar cualquier JSON guardado en `backend/entrenamiento_saves/` (o importarlo desde su PC) para **repetir exactamente las mismas manos/escenarios** en un nuevo intento (`Intento #2`, `#3`, ...):
- Al repetir, el sistema conserva el mismo reparto (`dealtHands + starter`) y permite comparar **Intento actual vs. Intento anterior** (mejora en % de aciertos, reducción de errores en las mismas fallas/conteos, menos comodines y menor tiempo de respuesta).

---

## 8. Contratos Previstos (API REST y Socket.IO)

### 8.1 Endpoints HTTP REST (`/api/entrenamiento/*`, protegidos con `CLAVE_MODO_BOTS`)
- `GET /api/entrenamiento/config` — Defaults de `entrenamiento_config.json` y disponibilidad de `GEMINI_API_KEY`.
- `GET /api/entrenamiento/perfil` — Carga perfil acumulado e indicadores del radar para el usuario actual.
- `PUT /api/entrenamiento/perfil/preferencias` — Guarda preferencias de nivel, enfoque y tiempos.
- `GET /api/entrenamiento/saves` — Lista sesiones/partidas guardadas en `backend/entrenamiento_saves/`.
- `GET /api/entrenamiento/saves/:id/exportar` — Descarga el JSON completo de partida + intentos + preguntas/respuestas.
- `POST /api/entrenamiento/saves/importar` — Valida e importa un JSON `ENTRENAMIENTO_DOMINO` para consulta o repetición.
- `DELETE /api/entrenamiento/saves` — Limpia de forma segura archivos `.json` seleccionados o de respaldo en `backend/entrenamiento_saves/`.

### 8.2 Eventos Socket.IO (`entrenamiento_*`)
- **Cliente → Servidor:** `entrenamiento_iniciar`, `entrenamiento_repetir_partida`, `entrenamiento_configurar`, `entrenamiento_responder`, `entrenamiento_usar_comodin`, `entrenamiento_saltar_pregunta`, `entrenamiento_ver_explicacion`, `entrenamiento_jugar`, `entrenamiento_pasar`, `entrenamiento_nueva_ronda`, `entrenamiento_salir`.
- **Servidor → Cliente:** `entrenamiento_gameState`, `entrenamiento_pregunta`, `entrenamiento_resultado_pregunta`, `entrenamiento_comodin_respuesta`, `entrenamiento_resumen_mano`, `entrenamiento_gameOver`, `entrenamiento_error`.

### 8.3 Contrato de `entrenamiento_gameState`
- Comparte los campos estándar de mesa (`players`, `teams`, `hands`, `dealtHands`, `starter`, `currentTurn`, `requireDoubleSix`, `scores`, `teamScores`, `roundNumber`, `board[]`, `extremes`, `hasValidMoves`, `consecutivePasses`, `gameOver`, `turnOrder`, `barajando`, `turnLocked`, `pintasGlobal`, `faltantes`, `pintasMuertas`).
- **Enmascaramiento estricto:** mientras `gameOver === false`, las manos de los 3 bots y sus fichas en `dealtHands` se envían como `{ left: null, right: null, masked: true }`.
- **Campos exclusivos (`entrenamientoMeta`):** `{ sessionId, usuario, partidaId, intentoNumero, esRepeticion, nivelPreguntas, modoEnfoque, modoTiempo, coloresPorJugador, comodinesDisponibles, llamadasGeminiUsadas, limiteGeminiMano, geminiDisponible, preguntaPendienteId, pausado }`, sin incluir respuestas ni información oculta de los bots.

---

## 9. Estructura de Archivos Planificada

### Backend (`backend/entrenamiento/`)
- `config/entrenamiento_config.json` — Defaults de bots N4, tiempos, cupo Gemini, comodines y umbrales adaptativos.
- `preguntas/registroPreguntas.js` — Registro extensible de generadores por eje + selector adaptativo y verificación anti-azar.
- `preguntas/generadoresMemoria.js` — Jugadas, aperturas de punta, salidor y pases recientes.
- `preguntas/generadoresConteo.js` — Conteo de tantos (`168`), pintas faltantes, pintas vivas/muertas y peso de mano.
- `preguntas/generadoresDeduccion.js` — Fallas confirmadas por bot, imposibilidad por pases, deducción 100% Capa A y tranca/táctica.
- `validadorPreguntas.js` — Validación estructurada, cálculo de comodines (`50/50`, pista, lupa, bitácora) y generador de explicación paso a paso.
- `adaptativoService.js` — Cálculo de radar de 5+ ejes, acierto puro vs. asistido, tiempos promedio y ajuste suave de dificultad.
- `persistenciaService.js` — Lectura/escritura/validación/limpieza de `perfil_*.json` y `entrenamiento_*.json` en `backend/entrenamiento_saves/`.
- `sesionEntrenamiento.js` — Sesión aislada con bots N4, enmascaramiento estricto, disparo de preguntas, pausa/reanudación, modo repetición y limpieza por gracia (`5 s`).
- `rutasEntrenamiento.js` — Router Express `/api/entrenamiento/*` + registro Socket.IO `entrenamiento_*`.
- `backend/test/entrenamiento_engine.js` — Suite CLI de pruebas unitarias (certeza 100%, cero spoilers, validación estructurada, comodines, persistencia y multi-intento).

### Frontend (`frontend/src/components/entrenamiento/`)
- `frontend/src/context/EntrenamientoContext.jsx` — Estado aislado, sockets `entrenamiento_*`, REST y control de modal/colores/lupa.
- `EntrenamientoLayout.jsx` — Contenedor del 7.º ambiente (Dashboard/Config inicial, Mesa, Panel de Progreso/Repeticiones).
- `EntrenamientoConfigModal.jsx` — Configuración amigable sin estrés (nivel, enfoque, manejo de tiempos, colores y comodines).
- `EntrenamientoGame.jsx` — Mesa en vivo (fachada sobre `Table.jsx` y `PlayerHand.jsx`), botón reabrir pregunta, toggle colores por jugador y resaltado *Lupa*.
- `PreguntaTrainerModal.jsx` — Modal arrastrable y minimizable con controles estructurados, comodines y botón *"Ver respuesta y explicación"*.
- `ResumenManoTrainerModal.jsx` — Resumen corto post-mano (falladas/saltadas, explicación, métricas puro vs. asistido y comparativa táctica N4).
- `PanelProgresoTrainer.jsx` — Radar de micro-habilidades, historial visualizable, comparativa entre intentos y gestor de JSONs guardados (repetir, exportar, importar, limpiar).
- `entrenamiento.css` — Estilos encapsulados (`.trainer-*`) heredando la paleta y tipografía actuales.

---

## 10. Fases Pequeñas de Implementación

1. **Fase 1 — Motor Puro de Preguntas, Comodines y Validador (Backend):**
   - Crear `entrenamiento_config.json`, `preguntas/*`, `validadorPreguntas.js` y `adaptativoService.js`.
   - Probar con `backend/test/entrenamiento_engine.js` garantizando certeza 100%, constante `168` pts, soporte de respaldo temprano, anti-azar y cero fuga de manos ocultas.
2. **Fase 2 — Persistencia JSON, Sesión Aislada N4 y Transporte (Backend):**
   - Crear `persistenciaService.js` (`backend/entrenamiento_saves/`), `sesionEntrenamiento.js` (bots N4, disparo en turno humano, soporte de repetición de reparto y limpieza por gracia `5 s`) y `rutasEntrenamiento.js`.
   - Montar quirúrgicamente en `backend/server.js` y verificar con `node --check` + tests CLI.
3. **Fase 3 — Mesa Fachada, Toggle de Colores y Modal Movible/Minimizable (Frontend):**
   - Crear `EntrenamientoContext.jsx`, 7.ª tarjeta en `Inicio.jsx` + vista en `App.jsx`, `EntrenamientoGame.jsx` (fachada + toggle colores por jugador + botón reabrir pregunta + lupa visual) y `PreguntaTrainerModal.jsx` (arrastrable, minimizable, selectores estructurados, comodines y explicación ante fallo).
4. **Fase 4 — Resumen Post-Mano, Panel de Progreso y Re-entrenamiento Multi-Intento:**
   - Implementar `EntrenamientoConfigModal.jsx`, `ResumenManoTrainerModal.jsx` y `PanelProgresoTrainer.jsx` (radar de habilidades, tiempos promedio, acierto puro vs. asistido, historial, cargar/repetir JSON guardado y comparar Intentos `#1 vs #N`).
5. **Fase 5 — Mejoras Tácticas Progresivas y Documentación de Cierre:**
   - Activar preguntas de Cierre/Tranca y comparativa táctica post-mano contra N4 (usando solo información pública), añadir pestaña/sección en `GuiaJuegoModal.jsx` y marcar como implementados los módulos en `antigravity.md` y `archivos.md`.
6. **Fase 6 — Validación Integral y Regresión:**
   - Ejecutar `node --check` en todos los módulos backend, suite CLI completa, `npm run lint` en `frontend/`, verificación de aislamiento cero-regresión en los 6 modos existentes y pruebas visuales en escritorio/móvil (`ResponsiveStage`).
