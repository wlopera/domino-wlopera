# Requerimiento y Alcance — Selección Unificada de Nivel de Bots (`N1`–`N7`) al Crear Partidas

## 1. Objetivo
Permitir seleccionar explícitamente el **nivel único de dificultad del `1` al `7`** al generar o configurar una partida en **todos los modos donde participen bots**, aplicando ese mismo nivel a **todos los bots de la mesa** (compañero y rivales), respetando la escalera oficial de inteligencia, el enmascaramiento anti-trampas y `backend/core/reglasDomino.js`.

---

## 2. Catálogo Oficial de Niveles Seleccionables (`N1` – `N7`)
En los selectores de creación/configuración de partida se mostrarán los **7 niveles** con su nombre y comportamiento definido:

| Nivel | Nombre | Regla Principal del Motor |
| :---: | :--- | :--- |
| **`N1`** | **Básico** | Heurística rápida de desarrollo (sin simulaciones). |
| **`N2`** | **Táctico** | Monte Carlo (`40` playouts) + Solver Exacto en finales (`<= 7` ocultas). |
| **`N3`** | **Estratega** | Monte Carlo (`80` playouts) + Solver + consulta a Gemini ante dudas. |
| **`N4`** | **Experto** | Orquestador de 4 motores (Consenso / Utilidad por fase) + Gemini. |
| **`N5`** | **Gran Maestro** | Ritmo `+` (apertura fuerte y pinta limpia) + horizonte 2 turnos + planificador de tranca. |
| **`N6`** | **Leyenda** | 100% limpio: deducción cruzada exacta (tipo Sudoku), libro de aperturas, horizonte 4 turnos y Solver temprano (`<= 14` ocultas). |
| **`N7`** | **Dios** | Omnisciente (conoce el reparto real solo en backend) + Búsqueda Exacta (`Alpha-Beta`) + coordinación perfecta (`0` Gemini). |

---

## 3. Reglas de Aplicación al Generar Partidas
* **Un solo nivel por mesa:** Al crear o iniciar una partida, el nivel elegido (`N1`–`N7`) se asigna de forma uniforme a **todos los asientos ocupados por bots** en esa mesa.
* **Reglas de disponibilidad por modo:**
  1. **Bots Avanzados (`BOTS_IA`):** Selector completo **`N1` a `N7`** al iniciar o configurar la partida.
  2. **Multijugador en Red (`HUMANO`):** El creador de la sala elige el nivel de los bots (**`N1` a `N7`**) al crear la partida; todas las sillas vacías o desconectadas usarán ese nivel y los jugadores humanos verán el nivel activo en la antesala (con etiqueta visible `N7 · DIOS` si se elige el nivel 7).
  3. **Torneo Mundial Bots IA (`TORNEO_IA`):** Al crear el torneo, el organizador elige el nivel de los bots para las partidas jugadas contra humano y partidas visibles (**`N1` a `N6`**, manteniendo `N1` en simulaciones rápidas `headless` y bloqueando `N7` para preservar el juego limpio).
  4. **Invitados VIP (`GUEST`):** Al crear una invitación en el Panel Super Admin (SQLite), se puede elegir el nivel de bots asignado a esa mesa (**`N1` a `N6`**, por defecto `N5` o `N6`, bloqueando `N7` y manteniendo intactas las `2` plazas rotativas de `GeminiGuard`).

---

## 4. Líneas Rojas y Validación
* **Core puro intacto:** No modificar `backend/core/reglasDomino.js`.
* **Enmascaramiento en red intacto:** En ningún nivel (`N1`–`N7`) el servidor envía manos ocultas al cliente mientras `gameOver === false`.
* **Validación obligatoria:**
  * Verificar la creación y persistencia del nivel seleccionado (`N1`–`N7`) en cada modo.
  * Ejecutar y aprobar `npm --prefix backend test`, `node frontend/src/utils/geometryRegression.mjs`, `npm --prefix frontend run lint` y `npm --prefix frontend run build`.
