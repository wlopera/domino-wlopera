# Especificación Aprobada — Niveles `N6` (Leyenda) y `N7` (Dios — Rayos X)

> **Estado:** Plan Vivo completado (6/6 fases implementadas y validadas).  
> **Alcance:** Ampliar `backend/bot-engine/` de `N1–N5` a `N1–N7` manteniendo intacto el core puro (`backend/core/reglasDomino.js`) y el enmascaramiento anti-trampas en red (`{ left: null, right: null, masked: true }` mientras `gameOver === false`).

---

## 1. Objetivo y Estado
Incorporar los niveles **`N6: Leyenda`** —máximo nivel 100% limpio basado en deducción matemática cruzada, libro de aperturas en Capa B y búsqueda profunda acotada— y **`N7: Dios (Rayos X)`** —modo desafío con información perfecta únicamente en el servidor—, respetando el aislamiento estricto de los 5 canales, la uniformidad de nivel por mesa y los presupuestos de latencia del proceso único `:3001`.

---

## 2. Catálogo Oficial de Niveles (`N1–N7`), Uniformidad y Reglas por Canal

### 2.1 Etiquetas Oficiales (Fuente Única Compartida)
Obligatorias en todos los modales y selectores de creación/configuración (mientras que en los nombres de los bots dentro de `PlayerHand` se conservan compactas: `N1`..`N7`):
- `N1: Básico`
- `N2: Táctico`
- `N3: Estratega`
- `N4: Experto`
- `N5: Gran Maestro` *(default en los 4 canales)*
- `N6: Leyenda`
- `N7: Dios (Rayos X)`

### 2.2 Matriz Completa de Capacidades (`N1–N7`)

| Nivel | Nombre oficial | ¿Ve fichas ocultas? | Monte Carlo | Gemini IA | Protocolo `+` y Ritmo | Presupuesto CPU | Dónde Aplica |
| :--- | :--- | :---: | :--- | :--- | :--- | :--- | :--- |
| **`N1`** | Básico | No | No | No | Sin `+` (`4–5 s` vivo / `0 ms` headless) | `< 5 ms` | `BOTS_IA`, `HUMANO`, `TORNEO_IA` (vivo y `BOTS_HEADLESS`), `GUEST` |
| **`N2`** | Táctico | No | Sí (`40` playouts) + Solver (`<= 7`) | No | Sin `+` (`4–5 s`) | `<= 800 ms` | `BOTS_IA`, `HUMANO`, `TORNEO_IA` (vivo), `GUEST` |
| **`N3`** | Estratega | No | Sí (`80` playouts) + Solver (`<= 7`) | Sí (`margen < 8%`) | Sin `+` (`4–5 s`) | `<= 1000 ms` | `BOTS_IA`, `HUMANO`, `TORNEO_IA` (vivo), `GUEST` |
| **`N4`** | Experto | No | Sí (`150` playouts) + Solver (`<= 7`) | Sí (discrepancia / `< 10%`) | Sin `+` (`4–5 s`) | `<= 1500 ms` | `BOTS_IA`, `HUMANO`, `TORNEO_IA` (vivo), `GUEST` |
| **`N5`** | Gran Maestro *(default)* | No | Sí (heredado de `N4`) + Solver (`<= 7`) | Sí (discrepancia / `< 10%`, con `+`) | Sí `+` (`2–4 s` + destello / `5–7 s` normal) | `<= 1500 ms` | `BOTS_IA`, `HUMANO`, `TORNEO_IA` (vivo), `GUEST` |
| **`N6`** | **Leyenda** | **No (100% limpio)** | **Sí (filtrado Sudoku/Capa A + Capa B en `> 14` ocultas)** + **PIMC-Solver `Alpha-Beta` en `<= 14`** | **Sí (discrepancia, independiente de MC, sujeto a `GeminiGuard` en `GUEST`)** | **Sí `+` intacto (`2–4 s` + destello / `5–7 s` normal; `0 ms` headless)** | **`<= 1500 ms`** (`setImmediate`) | **`BOTS_IA`, `HUMANO`, `TORNEO_IA` (vivo) y `GUEST`** |
| **`N7`** | **Dios (Rayos X)** | **Sí (Solo servidor)** | **No (`0` MC)** | **No (`0` cuota)** | **No emite `+` ni destello (`pensadaRapida: false`); ritmo constante `2.5–3.5 s`** | **`<= 700 ms`** (`setImmediate`) | **Exclusivo `BOTS_IA` y salas privadas `HUMANO` con aviso obligatorio** *(bloqueado en backend en `TORNEO_IA` y `GUEST`)* |

### 2.3 Regla de Uniformidad por Mesa
- **Todos los bots de una misma mesa comparten siempre el mismo nivel** (prohibidas las mesas mixtas).
- Todas las partidas con bots incluyen selector del nivel de bot por mesa.
- `BOTS_HEADLESS` en Torneo Bots IA permanece fijo en `N1` (`0 ms`, sin Gemini).

---

## 3. Decisiones Técnicas Aprobadas

1. **Nivel por defecto:** Se conserva **`N5: Gran Maestro`** como nivel por defecto en `BOTS_IA`, `HUMANO`, `TORNEO_IA` (vivo) y `GUEST`. `N6` (`N1–N6` en todos los canales) y `N7` (solo `BOTS_IA` y salas privadas `HUMANO` con aviso) quedan como opciones seleccionables.
2. **Humanos vs. Bots (`N5–N7`):** Los humanos **nunca** cumplen ni emiten protocolos de bots (`+`, libro de aperturas en Capa A ni visión `N7`). Los tiempos humanos jamás se leen en Capa A ni Capa B. Los bots siempre ejecutan su nivel uniforme heredando acumulativamente `N1–N5 → N6` y reutilizando selectivamente en `N7`.
3. **Protocolo `+` y ritmo de juego:**
   - **`N6` (Leyenda):** Mantiene exactamente el protocolo `+` de `N5` (salida libre con `>= 3` fichas de esa pinta, salida obligada `[6|6]` único o jugada en desarrollo que deja `0` restantes; dobles = `1`) y sus tiempos (`2–4 s` + destello en el nombre vs. `5–7 s` normal; `0 ms` headless). Usa `+` como restricción dura en Capa A **únicamente sobre jugadas de bots `N5`/`N6`**.
   - **`N7` (Dios):** **No emite señal `+` ni destello en el nombre** (`pensadaRapida: false` siempre). Ritmo ágil y constante de **`2.5–3.5 s`** en todas sus jugadas.
4. **Asiento 2 (pareja bot del humano) en `N7`:** Comportamiento uniforme confirmado: los **3 bots de la mesa** (incluyendo el compañero en asiento 2) operan en `N7` con visión del reparto real en servidor, proyectando juego óptimo del humano (y reajustando si el humano juega subóptimo) sin exponer ninguna ficha al cliente. Ante empates marginales (`<= 2` pips), prioriza una línea clara/legible para el compañero humano.
5. **Aviso obligatorio de `N7` en salas privadas `HUMANO`:** Visible en: (a) creación/configuración de la sala, (b) `MesaEspera.jsx` y enlace invitado `?salaId=&ticket=`, y (c) badge superior de `NetworkGame.jsx`. En backend se mantiene bloqueo estricto de `N7` para `TORNEO_IA` y `GUEST`.
6. **Anti-spoiler en `AnalizadorIAModal` / `Coach` / `ConsultorJugadaGemini` en `N7`:** Operan **100% en Juego Limpio mientras `gameOver === false`**. Prohibido leer el reparto real o trazas internas de `N7` durante la mano en curso. La revelación completa y la auditoría aplican únicamente cuando `gameOver === true` o en el replay post-ronda.
7. **Presupuesto máximo de latencia / CPU en `:3001`:**
   - **`N6`:** `<= 1500 ms` por jugada (deducción Sudoku + MC o PIMC 4 turnos + Solver `Alpha-Beta` desde `<= 14` ocultas) con `setImmediate`.
   - **`N7`:** `<= 700 ms` por jugada (*Iterative Deepening Alpha-Beta* + tabla de transposiciones por mano + fallback garantizado desde profundidad `>= 2` / evaluación estática omnisciente) con `setImmediate`, sin bloquear *heartbeats* de Socket.IO.
8. **UI minimalista y badges (`0px` *layout shift*):**
   - Nombres de bots en mesa (`PlayerHand.jsx`): se mantienen compactos (`N1`..`N7`).
   - Cabecera superior de partida (`BotsAvanzadosGame.jsx`, `NetworkGame.jsx`, `TorneoIAGame.jsx`, `GuestBotsGame.jsx`): badge/píldora minimalista de solo lectura indicando el nivel activo (ej. `N6 · Leyenda`, `N7 · Dios` con tooltip `Rayos X — Solo servidor`). En `GuestBotsGame.jsx` es estrictamente informativo (sin controles adicionales).
   - Selectores y modales: muestran las etiquetas oficiales completas desde una única constante compartida.

---

## 4. Alcance Detallado de `N6` (Leyenda — `N6 ⊃ N5 ⊃ N4 ⊃ N1–N3`)
`N6` es 100% limpio (no lee manos ocultas) y exprime al máximo la información pública de la mesa mediante **4 pilares** acumulados sobre `N1–N5`:

1. **Propagación Iterativa de Restricciones a Punto Fijo (CSP ligero / Sudoku) en `modeloCreencias.js` (Capa A):**
   - Cruza simultáneamente fallas oficiales, pintas muertas, señales `+` emitidas por bots `N5`/`N6`, fichas jugadas y **conteo exacto de fichas restantes por mano** en bucle hasta punto fijo.
   - Si dos jugadores están fallos/limpios en una pinta `P`, asigna el `100%` de las fichas restantes de `P` al jugador que queda; si a un jugador le quedan `k` fichas y solo `k` ocultas son compatibles, se las asigna al `100%` y las descarta de los demás en cascada.
   - Identifica fichas exactas `[A|B]` en manos ajenas por descarte cruzado.
2. **Libro de Aperturas y Respuestas del Dominó Venezolano (estrictamente Capa B):**
   - Evalúa patrones de respuesta en los primeros `4` turnos (no salir por doble mayor, abrir pinta nueva vs. cuadrar, sacrificar doble temprano) para ajustar probabilidades en **Capa B**, nunca certezas en Capa A (así una jugada humana atípica jamás deja sin repartos válidos a `determinizador.js`).
3. **Búsqueda Profunda 4-ply + PIMC-Solver Temprano (`<= 14` ocultas):**
   - Proyecta una ronda completa de **4 turnos adelante** (`Yo → Rival 1 → Pareja → Rival 2`) sobre los mundos filtrados por Sudoku/Capa A + pesos Capa B.
   - Con `> 14` ocultas usa Monte Carlo filtrado; con `<= 14` ocultas activa **PIMC-Solver** reutilizando `solverFinales.js` optimizado (*Iterative Deepening Alpha-Beta*, tabla de transposiciones, ordenamiento de jugadas y evaluación por diferencial de pips / `WIN_SCORE = 100`), resolviendo Solver puro cuando Sudoku reduce a `1` mundo o quedan `<= 7` ocultas.
4. **Memoria de Presión (`168` pips y Riesgo de Tranca en Tiempo Real):**
   - Lleva desde el turno 1 la cuenta de los `168` puntos y estima la carga de puntos altos (`[6|6]`, `[6|5]`, etc.) atrapada en manos rivales según las deducciones cruzadas, orientando la estrategia hacia cierre/tranca cuando detecta ventaja segura (manteniendo intacto el veto de tranca 100%).

*(Gemini en `N6`: heredado de `N4`/`N5`, selectivo en discrepancia o margen `< 10%`, independiente de MC y gobernado por `GeminiGuard` en `GUEST`.)*

---

## 5. Alcance Detallado de `N7` (Dios — Rayos X) y Matriz de Herencia `N1–N6`

En `N7`, al conocer el reparto real completo únicamente en servidor, **no** se usa votación multi-motor ni muestreo probabilístico; se reutilizan selectivamente las piezas exactas y la evaluación de hoja:

| Componente de `N1–N6` | ¿En `N7`? | Rol dentro de `N7` |
| :--- | :---: | :--- |
| Core puro, deduplicación de espejos y atajos `0 ms` (`N1–N2`) | **Sí** | Reduce ramificación y evita gastar CPU en jugada única o auto-dominó en 2 fichas. |
| Heurística rápida (`N1`) | **Sí (solo ordenamiento)** | Ordena ramas (dobles, pips altos, jugadas forzantes) para podar antes en `Alpha-Beta`. |
| Doctrina de salida (`reglasSalida.js`) | **Parcial (ordenamiento + desempate)** | No es regla rígida: viendo las 28 fichas puede convenir otra salida. |
| Conceptos cooperativos `alertaRivalUnaFicha`, `rolMano`, tranca (`N4–N5`) | **Sí (evaluación de hoja)** | Evalúa hojas no terminales cuando el corte de `700 ms` detiene *Iterative Deepening* antes de hoja terminal. |
| Memoria de presión `168` pips + `WIN_SCORE = 100` (`N6`) | **Sí (función objetivo)** | Maximiza diferencial exacto de pips y prioriza cierres que liquiden a `>= 100` (o impidan que el rival cierre a `100`). |
| Núcleo `solverFinales.js` optimizado | **Sí (motor único)** | `Alpha-Beta` cooperativo `MAX` (`Yo` + `Pareja`) vs `MIN` (rivales) con *Iterative Deepening*, tabla de transposiciones por mano, `setImmediate` y desempate claro para pareja humana (`<= 2` pips). |
| Creencias Capa A/B, Sudoku y Libro de Aperturas (`N6`) | **No** | Redundante: conoce las 4 manos con `100%` certeza. |
| `determinizador.js` y `monteCarlo.js` (`N2–N6`) | **No** | Solo existe `1` mundo real; MC restaría profundidad al árbol exacto. |
| `geminiStrategist.js` (`N3–N6`) | **No** | `0` cuota Gemini; el árbol exacto es más fuerte y determinista. |
| `protocoloSenalRapida.js` (`N5–N6`) | **No** | Sin `+` ni destello; ritmo constante `2.5–3.5 s`. |
| Consenso/votación de `orquestadorNivel4/5/6` | **No** | El `Alpha-Beta` omnisciente decide sin ser vetado por heurísticas ciegas. |

---

## 6. Plan de Implementación en 6 Fases Pequeñas

1. **Fase 1 — Contratos de niveles, catálogo único y compuertas de aislamiento (`✅ Completada`):**
   - Ampliar normalización de niveles (`N1–N6` en todos los canales; `N7` permitido solo en `BOTS_IA` y salas privadas `HUMANO`; rechazo explícito en backend en `TORNEO_IA` y `GUEST`).
   - Definir catálogo único de etiquetas oficiales (`N1: Básico` … `N7: Dios (Rayos X)`).
   - Añadir parámetros `N6`/`N7` en `bots_avanzados_config.json` y `torneo_ia_config.json`, y el canal/parámetro interno separado de reparto real en `BotDecisionService`.
2. **Fase 2 — Inteligencia limpia `N6` (Sudoku Capa A + Aperturas Capa B + Presión) (`✅ Completada`):**
   - Implementar propagación iterativa a punto fijo (pintas cerradas, conteo por mano, localización `[A|B]` y `+` solo de bots `N5`/`N6`) en `modeloCreencias.js`.
   - Agregar libro de aperturas venezolano (primeros 4 turnos, estrictamente Capa B) y tracker de presión sobre `168` pips, sin regresión en `N1–N5`.
3. **Fase 3 — `solverFinales.js` escalable + Orquestador `N6` (`<= 1500 ms`) (`✅ Completada`):**
   - Extender `solverFinales.js` con *Iterative Deepening Alpha-Beta*, tabla de transposiciones, ordenamiento de jugadas, evaluación por diferencial de pips / `WIN_SCORE = 100` y cortes cooperativos `setImmediate`.
   - Implementar `evaluadorNivel6.js` y `orquestadorNivel6.js` (`N6 ⊃ N5`, horizonte 4-ply, MC filtrado en `> 14` ocultas, PIMC-Solver en `<= 14`, Gemini `N6` selectivo en discrepancia).
4. **Fase 4 — Motor `N7` (`<= 700 ms`), blindaje anti-fuga y persistencia (`✅ Completada`):**
   - Implementar `evaluadorNivel7.js` (reparto real solo en servidor, `0` MC, `0` Gemini, sin `+`, ritmo `2.5–3.5 s`, fallback garantizado desde profundidad `>= 2` y desempate claro para pareja humana).
   - Conectarlo únicamente desde `sesionBotsAvanzados.js` y `sesionJuego.js` (salas privadas `HUMANO` en `N7`), manteniendo enmascaramiento de red intacto.
   - Blindar telemetría, `AnalizadorIAModal`, Coach y `ConsultorJugadaGemini` en Juego Limpio mientras `gameOver === false`, y validar compatibilidad `N6`/`N7` en `persistenciaBots.js` y `auditorPartida.js`.
5. **Fase 5 — Interfaz de usuario y badges minimalistas (`✅ Completada`):**
   - Actualizar selectores oficiales (`N1: Básico` … `N7: Dios (Rayos X)` según canal) en `BotsAvanzadosConfigModal.jsx`, lobby multijugador, `TorneoIADashboard.jsx` e `InvitacionGuestView.jsx`.
   - Incorporar aviso obligatorio de `N7` en creación de sala `HUMANO`, `MesaEspera.jsx`, enlace invitado `?salaId=&ticket=` y cabecera de `NetworkGame.jsx`.
   - Mostrar badge minimalista de solo lectura (`0px` *layout shift*) en cabecera de `BotsAvanzadosGame.jsx`, `NetworkGame.jsx`, `TorneoIAGame.jsx` y `GuestBotsGame.jsx` (estrictamente informativo en `GUEST`), mantener `N1`..`N7` compactos en `PlayerHand.jsx`, y actualizar `GuiaJuegoModal.jsx` si aplica.
6. **Fase 6 — Suite de pruebas y validación integral (`✅ Completada`):**
   - Crear `backend/test/bots_niveles_6_7.js` (deducción Sudoku Capa A, juego limpio `N6`, libro de aperturas solo Capa B, PIMC/Solver `<= 14`, `N7` con reparto real, `0` MC/`0` Gemini/`0` `+` en `N7`, bloqueo backend de `N7` en `TORNEO_IA`/`GUEST`, anti-spoiler con `gameOver === false`, aviso `HUMANO` y presupuesto CPU `<= 1500 ms` / `<= 700 ms`).
   - Ejecutar y aprobar `node --check`, `npm --prefix backend test`, `node frontend/src/utils/geometryRegression.mjs`, `npm --prefix frontend run lint` y `npm --prefix frontend run build`.
