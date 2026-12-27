 Arquitectura del Bot Avanzado de Dominó (Nivel 4)

## Objetivo
Implementar un sistema de decisión orquestado en Node.js que determine la mejor jugada integrando heurísticas básicas, simulaciones de Monte Carlo, recomendaciones de Gemini API y evaluación heurística cooperativa.

## Flujo de Decisión (Orquestador)
En cada turno, el bot de Nivel 4 debe ejecutar los siguientes pasos de forma secuencial y comparar sus resultados para tomar la decisión final:

### Paso 1: Evaluación Estadística Básica
- Filtrar todas las jugadas legales.
- Priorizar jugadas que aseguren la salida o respondan con el número más frecuente en la mano.

### Paso 2: Simulación de Monte Carlo
- Ejecutar el motor de Monte Carlo en el backend (Node.js) para simular miles de partidas con las manos probables de los oponentes.
- Obtener el porcentaje de victoria estimado para cada jugada legal y seleccionar la mejor opción.

### Paso 3: Consulta a Gemini API
- Enviar el estado actual de la mesa (fichas jugadas y fallas) y la mano del bot a la API de Gemini.
- Obtener la recomendación táctica basada en el razonamiento semántico del modelo.

### Paso 4: Evaluación Heurística Cooperativa (Estado Público vs. Privado)
- *Estado Público:* Historial de fichas en mesa y registro de fallas por jugador.
- *Estado Privado:* Mano actual del bot.
- Asignar puntajes a cada jugada legal basándose en:
  1. *Bloqueo Estratégico:* Puntos altos si la ficha juega sobre un número por el cual un rival ya pasó (falla detectada).
  2. *Cooperación en Equipo:* Proteger las posibles fallas del compañero evitando abrir el juego a números que él no posee.
  3. *Control de Tantos:* Priorizar el descarte de fichas de puntaje alto si el juego está avanzado y el equipo está en desventaja.

## Matriz de Decisión Final
- Recopilar las jugadas recomendadas por los Pasos 1, 2, 3 y 4.
- Si hay consenso entre varios métodos, seleccionar esa jugada.
- En caso de discrepancia, priorizar la jugada con mayor porcentaje de victoria según Monte Carlo combinada con el bloqueo estratégico de la heurística cooperativa.

---
## Implementación Técnica
- Ejecutar los cálculos de manera asíncrona para no bloquear el hilo principal del motor en Node.js.
- Utilizar estructuras de datos ligeras en memoria por sesión (`MemoriaPublica`, objetos JSON sin I/O de disco por turno) para almacenar y consultar el historial de fallas 100% confirmadas y fichas jugadas.

---

## Decisiones Arquitectónicas Aprobadas

1. **Aislamiento total respecto a N1, N2 y N3:** Nivel 4 se agrega como perfil `'N4'` dentro de `backend/bot-engine/` en módulos dedicados (`evaluadorNivel4.js`, `orquestadorNivel4.js` y `consultarGeminiNivel4`), dejando intactos la lógica, prompts y parámetros actuales de `N1`, `N2` y `N3`.
2. **Pre-filtros duros heredados:** Antes de ejecutar los 4 pasos, `N4` hereda jugada única obligada (`0 ms`), deduplicación de extremos espejo, doctrina de salida (`reglasSalida.js`, prioridad dobles en pelo `6-6 > 5-5 > 4-4`) y veto estricto de tranca 100% segura.
3. **Flujo híbrido (Locales primero → Gemini solo en ambigüedad):**
   - Corren localmente Paso 1 (estadística básica), Paso 2 (Monte Carlo acotado: default `150` playouts/opción, timeout `1500 ms`, `setImmediate`) y Paso 4 (heurística cooperativa usando únicamente **fallas 100% confirmadas**).
   - Si los 3 métodos locales coinciden (`3/3`), ya existe consenso estricto (`>= 3`) y se omite Gemini.
   - Si existe ambigüedad real (`1 vs 1 vs 1`, o `2 vs 1` con margen MC `< 10%` o con MC disidente) y hay cupo disponible (default `6`/mano) + `GEMINI_API_KEY`, se consulta a Gemini (`consultarGeminiNivel4`, timeout `2000 ms`, *Structured Output* validado contra jugadas legales).
4. **Matriz de Decisión Final:**
   - **Consenso estricto:** si alguna jugada reúne **`>= 3` votos**, se selecciona por consenso.
   - **Desempate (sin consenso o sin Gemini):** se selecciona la jugada con mayor puntaje compuesto `winRateMC (0..100) + bonoBloqueoCooperativo (0..15)`.
   - **Fallback limpio:** ante timeout, error o jugada ilegal de Gemini, se arbitra automáticamente con los resultados de Pasos 1, 2 y 4.
5. **Ritmo visual de turno (4–5 s exclusivo de Modo Bots Avanzados):** Todos los bots (`N1/N2/N3/N4`) de `sesionBotsAvanzados.js` esperan un tiempo mínimo percibido de `4000–5000 ms` por jugada descontando el tiempo real de cálculo del motor, sin modificar Modo Estudio, Red Local ni Torneo.
6. **UI y Torneo:** Exponer `N4` en `BotsAvanzadosConfigModal.jsx`, indicador en `BotsAvanzadosGame.jsx` y desglose de votos de los 4 pasos en `AnalizadorIAModal.jsx` respetando estrictamente el filtro anti-spoiler. Excluir `N4` de `BOTS_HEADLESS` en Torneo.

---

## Fases de Implementación

### Fase 1 — Configuración y Contratos (`backend/bot-engine/`)
- **Objetivo:** Definir parámetros configurables de `N4` y ritmo de turno `4000–5000 ms` sin alterar defaults de `N1/N2/N3`.
- **Archivos objetivo:**
  - `backend/bot-engine/config/bots_avanzados_config.json` (sección `nivel4`: `playouts: 150`, `timeoutMcMs: 1500`, `umbralAmbiguedadMcPct: 10`, `maxLlamadasGeminiMano: 6`, `timeoutGeminiMs: 2000`, `bonoBloqueoMax: 15`, `umbralJuegoAvanzadoMesa: 12`, `umbralJuegoAvanzadoMano: 3`, `umbralDesventajaPips: 25`; y `ritmoTurnoMs: { min: 4000, max: 5000 }` exclusivo de Bots Avanzados).
- **Validación:** Validación JSON + verificación de carga sin regresión en `N1/N2/N3`.

### Fase 2 — Evaluadores Deterministas de Nivel 4 (Pasos 1 y 4)
- **Objetivo:** Implementar la evaluación estadística básica y la heurística cooperativa sobre `MemoriaPublica` (fallas 100% confirmadas) y mano privada.
- **Archivos objetivo:**
  - `backend/bot-engine/evaluadorNivel4.js` (`evaluarEstadisticaBasicaN4`, `evaluarHeuristicaCooperativaN4`, `calcularBonoBloqueoN4`).
- **Validación:** `node --check backend/bot-engine/evaluadorNivel4.js` y pruebas unitarias dedicadas.

### Fase 3 — Adaptador Gemini N4 y Orquestador con Matriz de Consenso
- **Objetivo:** Incorporar el cliente Gemini aislado para N4 y el orquestador asíncrono que coordina Pasos 1, 2, 4 → compuerta de ambigüedad → Paso 3 → Matriz Final (`>= 3` consenso o desempate `MC% + Bloqueo`).
- **Archivos objetivo:**
  - `backend/bot-engine/geminiStrategist.js` (agregar `consultarGeminiNivel4` sin tocar `consultarGeminiBot` de N3).
  - `backend/bot-engine/orquestadorNivel4.js` (`decidirNivel4`, `requiereGeminiNivel4`, `resolverMatrizDecisionN4`).
  - `backend/bot-engine/botDecisionService.js` (rama explícita `perfil === 'N4'`, dejando intacta la ruta `N1/N2/N3`).
- **Validación:** `node --check` en cada archivo y pruebas de consenso `3/3`, `3/4`, discrepancia `MC% + Bloqueo`, fallback sin API key/timeout y cero regresión en `N1/N2/N3`.

### Fase 4 — Ritmo Visual 4–5 s y Telemetría Anti-Spoiler en Sesión
- **Objetivo:** Aplicar tiempo mínimo percibido de `4000–5000 ms` por jugada (descontando tiempo de cómputo) a todos los bots de `sesionBotsAvanzados.js` y propagar `matrizNivel4` en `historialDecisiones[]` respetando el filtro anti-spoiler.
- **Archivos objetivo:**
  - `backend/bot-engine/sesionBotsAvanzados.js`
  - `backend/bot-engine/rutasBotsAvanzados.js` (si requiere validar `'N4'` en configuración).
  - `backend/test/bot_engine.js` (suite completa N1–N4 + regresión).
- **Validación:** `node --check` en todos los archivos backend modificados + `node backend/test/bot_engine.js` en verde.

### Fase 5 — Integración UI Aislada, Consultas, Resultados y Documentación
- **Objetivo:** Habilitar selección, consultas, vistas de resultados, detalles de Nivel 4 y documentación actualizada sin tocar `Table.jsx`, `PlayerHand.jsx` ni otros modos.
- **Archivos objetivo:**
  - `frontend/src/components/botsAvanzados/BotsAvanzadosConfigModal.jsx` (opción `N4` con descripción clara del orquestador de 4 pasos y parámetros visibles).
  - `frontend/src/components/botsAvanzados/BotsAvanzadosGame.jsx` (badge/indicador `N4`, detalles de estado y vistas de resultados asociadas a la partida en Bots Avanzados).
  - `frontend/src/components/botsAvanzados/AnalizadorIAModal.jsx` (consultas y detalles completos de `N4`: votos de Pasos 1–4, motivo de consenso `>= 3` o desempate `MC% + Bloqueo`, si Gemini intervino o se omitió por consenso local, puntaje cooperativo y Resumen Post-Mano integrando decisiones `N4`, respetando anti-spoiler).
  - `frontend/src/components/botsAvanzados/botsAvanzados.css` (estilos `.bots-ia-*` para badges y tabla de detalles `N4`).
  - `backend/bot-engine/geminiStrategist.js` (`generarResumenPostMano` consciente de métricas y decisiones `N4`).
  - Documentación usuario/técnica: `frontend/src/components/GuiaJuegoModal.jsx` (si documenta Bots Avanzados/niveles) y verificación final de sincronía en `antigravity.md`, `archivos.md` y `plan/bots-avanzado.nivel-4.md`.
- **Validación:** `npm run lint` en `frontend/`, `node --check` en backend y verificación integral de aislamiento y vistas de resultados/consultas/detalles.
