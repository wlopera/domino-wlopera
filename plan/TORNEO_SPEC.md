# Especificación Técnica: Módulo de Torneo Mundial de Dominó (React + Node.js)

## 1. Objetivo del Módulo
Desarrollar un **Módulo de Torneo** desacoplado que actúe como capa orquestadora sobre el motor de juego de dominó existente (React + Node.js). El módulo debe reutilizar la lógica de mesa, reglas, validaciones e IA de bots ya implementadas, permitiendo jugar partidas interactivas (1 humano + bots), ver partidas de bots en tiempo real/replay o simularlas en paralelo.

---

## 2. Arquitectura e Integración con el Motor Existente
* **Patrón Adaptador (Bridge):** No reescribir las reglas del dominó. El módulo de torneo creará salas en el motor actual enviando metadatos de contexto (`tournamentId`, `matchId`, `executionMode`, `playersConfig`).
* **Aislamiento:** Las partidas rápidas normales fuera de torneo deben seguir funcionando sin alteraciones.
* **Modos de Ejecución soportados:**
  1. `HUMAN_VS_BOTS`: Partida normal en mesa donde participa el usuario (Venezuela: 1 humano + bots) contra bots rivales.
  2. `BOTS_VISIBLE`: Sala abierta en modo espectador donde 4 bots juegan con los tiempos de espera visuales normales para que el usuario pueda ver la partida completa.
  3. `BOTS_HEADLESS`: Ejecución del motor de juego y de la IA de bots con `delay = 0ms` (sin renderizado ni pausas) para resolver partidas en milisegundos y devolver únicamente el marcador final y el historial de manos.
* **Retorno de Resultados:** Al finalizar una partida vinculada a un `matchId`, el motor actual reporta `{ matchId, winnerTeamId, scoreA, scoreB, gameLog }` al Orquestador del Torneo y redirige al usuario al Dashboard del Torneo.

---

## 3. Carga Inicial y Generación de Equipos (JSON + Gemini API)
* **JSON Base Inicial (`initial_teams.json`):** Archivo local que define el equipo del usuario (**Venezuela**, compuesto por 1 jugador humano y 3 bots) y opcionalmente algunos países base.
* **Completado con Gemini API:** Al crear un nuevo torneo, el backend debe consultar a **Gemini API** (con capacidad de búsqueda/conocimiento de torneos internacionales de dominó) para generar los países faltantes hasta completar **16 selecciones** y asignarle a cada país **4 jugadores** con nombres realistas acordes a su nacionalidad.
* **Fallback Obligatorio:** Si Gemini API falla o excede el tiempo de espera, cargar los equipos faltantes desde un archivo local de respaldo (`fallback_teams.json`) para garantizar la creación del torneo.

---

## 4. Estructura y Fases del Torneo
El torneo consta de **16 equipos** y se divide en 3 fases eliminatorias bajo formato *Round Robin* (todos contra todos a una vuelta, 6 partidos por grupo):

1. **Fase 1 (Grupos):** 4 grupos de 4 equipos (Grupos A, B, C, D). Clasifican los **2 mejores** de cada grupo (8 equipos en total).
2. **Fase 2 (Semifinales):** 2 grupos de 4 equipos (Grupos E y F, cruzando clasificados de Fase 1). Clasifican los **2 mejores** de cada grupo (4 equipos en total).
3. **Fase 3 (Mesa Final):** 1 grupo único de 4 equipos. Se juega bajo el mismo formato de 6 partidos para definir al **Campeón**.

### Control Estricto por Rondas
* Cada grupo de 4 equipos se divide en **3 Rondas** (2 partidos por ronda en cada grupo).
* **Bloqueo de Avance:** Todos los equipos en competencia deben completar sus partidos de la **Ronda N** antes de habilitarse la **Ronda N+1**.
* **Opciones de Ejecución por Ronda:**
  * Jugar partida del usuario (Venezuela).
  * Ver partida completa de bots (`BOTS_VISIBLE`).
  * Simular partida individual (`BOTS_HEADLESS`).
  * Simular grupo completo en paralelo (ronda actual).
  * Simular ronda completa en paralelo (todos los grupos simultáneamente, mostrando solo resultados).

---

## 5. Sistema de Puntuación y Reglas de Desempate
* **Puntuación por Partido:** Victoria = **1 punto** | Derrota = **0 puntos**.
* **Estadísticas almacenadas por equipo:** Partidos Jugados (`PJ`), Ganados (`PG`), Perdidos (`PP`), Puntos de fichas a favor (`PF`), Puntos de fichas en contra (`PC`) y Diferencial (`DIF = PF - PC`).

### Algoritmo de Desempate (Aplicable al finalizar los 6 partidos de cada grupo y en la Mesa Final)
Si al concluir la ronda 3 existen empates en puntos de tabla (`PG`) en puestos de clasificación, se evalúa el diferencial de puntos (`PF - PC`) de los 6 juegos de esa fase bajo las siguientes reglas exactas:

1. **Doble empate en el máximo de puntos:**
   * *Fase 1 y Fase 2:* Clasifican ambos equipos directamente sin partido extra.
   * *Mesa Final:* Juegan 1 partido adicional entre ambos para definir al campeón.
2. **Triple empate en el máximo de puntos (o empate triple por el 2do cupo):**
   * Se ordenan por mayor diferencial (`PF - PC`).
   * El equipo con **mayor diferencial clasifica directo** (1er cupo).
   * Los otros **2 equipos juegan 1 partido extra** de desempate para definir el cupo restante.
3. **Cuádruple empate en el máximo de puntos:**
   * Se ordenan los 4 equipos por diferencial (`PF - PC`) de mayor a menor (`1°, 2°, 3°, 4°`).
   * Se generan **2 partidos de desempate**:
     * Partido Extra A: `1° (Mayor diferencial)` vs. `4° (Menor diferencial)`.
     * Partido Extra B: `2°` vs. `3°`.
   * *Fase 1 y Fase 2:* Clasifican los **2 ganadores** de estos partidos.
   * *Mesa Final:* Los **2 ganadores** juegan **1 partido adicional (Gran Final)** para definir al campeón absoluto.

---

## 6. Persistencia Portátil (Exportación, Importación y Autoguardado JSON)
El sistema debe manejar un **JSON Maestro (Snapshot)** que contenga el estado completo del torneo (equipos, fase actual, ronda actual, tablas de posiciones, resultados de todos los partidos y estado de bloqueo).

1. **Exportación Manual:** El usuario puede presionar un botón *"Guardar / Descargar Torneo JSON"* en cualquier momento (incluso a mitad de una ronda, por ejemplo, tras jugar Venezuela vs. Colombia y antes de simular el resto de la ronda) para descargar el archivo a su equipo y salir.
2. **Importación / Reanudación:** Desde el menú del torneo, el usuario puede subir un archivo `.json` previamente guardado, validar su integridad y retomar el torneo exactamente en el punto donde quedó.
3. **Autoguardado Automático por Ronda:** Cada vez que finaliza el último partido pendiente de una ronda (cuando todos los equipos completan dicha ronda), el backend debe generar y guardar automáticamente un archivo JSON de respaldo de cierre de ronda (ej. `torneo_{id}_fase{X}_ronda{Y}_completa.json`) antes de desbloquear la siguiente ronda.

---

## 7. Requerimientos de Interfaz de Usuario (React)
* **Dashboard Principal del Torneo:**
  * Navegación por pestañas de fases (*Fase 1*, *Fase 2*, *Mesa Final*) para consultar historiales.
  * Tablas de posiciones en tiempo real por grupo con indicadores visuales de clasificación y zona de desempate.
  * Panel de la Ronda Actual con botones de acción por partido (*Jugar*, *Ver*, *Simular*) y botones globales (*Simular Grupo*, *Simular Ronda Completa*, *Descargar JSON*, *Cargar JSON*).
* **Modales de Consulta Detallada:**
  * **Modal de Equipo:** Al hacer clic sobre cualquier país, mostrar su plantilla de 4 jugadores, estadísticas acumuladas y el historial completo de todos sus partidos jugados en el torneo con sus respectivos marcadores.
  * **Modal de Grupo:** Al seleccionar un grupo, mostrar el calendario desglosado de las 3 rondas (y desempates si los hubo) con el detalle de cada enfrentamiento y opción de ver repetición si está disponible.

---

## 8. Plan de Implementación Sugerido para Antigravity
1. **Paso 1:** Analizar el repositorio actual para identificar el servicio/controlador de salas y la función de movimiento de los bots.
2. **Paso 2:** Crear el adaptador en el backend para soportar salas con `tournamentId` y el modo `BOTS_HEADLESS` (sin `setTimeout`).
3. **Paso 3:** Implementar el servicio de generación de equipos (`initial_teams.json` + integración con Gemini API + fallback).
4. **Paso 4:** Construir la Máquina de Estados del Torneo (gestión de fases, bloqueo de rondas, motor de desempates y autoguardado JSON).
5. **Paso 5:** Desarrollar la interfaz en React (Dashboard de grupos, controles de simulación, carga/descarga de JSON y modales de equipo/grupo).
