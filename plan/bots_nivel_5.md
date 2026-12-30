# Requerimiento y Alcance — Nivel 5 (`N5`) de Bots

> **Estado:** Fases 1, 2, 3, 4 y 5 completadas.

## 1. Objetivo
Agregar un nuevo nivel de dificultad **`N5`** al motor de Bots Avanzados con **herencia acumulativa estricta** (`N5 = N1 + N2 + N3 + N4 + capacidades N5`), sumando:
* Una señal pública de **jugada rápida (`+`)** que permita deducir información de la mesa tanto a los bots `N5+` como al jugador humano (sin ayudas persistentes en UI).
* Evaluación táctica superior a **horizonte de 2 turnos** (respuesta rival + pareja), lectura relativa del contexto de la mano y **planificación proactiva de tranca**.

---

## 2. Reglas del Ritmo de Jugada (`+`) y Compuerta `N5+`
* **Compuerta estricta `N5+`:** Solo los bots de nivel **`N5` (y futuros `>= 5`)** emiten e interpretan la señal `+`. Los humanos y los bots `N1–N4` nunca emiten ni consumen esta señal (ni se mide el tiempo real humano).
* **Tres reglas exactas de emisión de `+` (dobles cuentan como `1` sola ficha):**
  1. **Salida libre (primera ficha de la ronda, sin salida obligada):** emite `+` si el bot tiene `>= 3` fichas de la pinta con la que sale (incluyendo el propio doble si sale con doble).
  2. **Salida obligada (`[6|6]` en la primera mano):** **no** aplica el criterio de `>= 3`, pero **sí** emite `+` si `[6|6]` era su única ficha con pinta `6` (queda con `0` seises tras salir).
  3. **Cualquier otro turno:** emite `+` si al golpear una punta `P`, el bot queda con `0` fichas adicionales de la pinta golpeada `P`.
* **Ritmo percibido exclusivo de `N5+`:**
  * Jugada rápida (`+`): **`2–4 seg`** (compensando el tiempo real de cómputo).
  * Jugada normal (sin `+`): **`5–7 seg`**, neutra, sin señal.
  * El destello visual no requiere precisión milimétrica del *delay* para dispararse.

---

## 3. Decisiones Técnicas Aprobadas y Alcance Funcional

### 3.1 Herencia acumulativa estricta (`N5 ⊃ N4 ⊃ N3 ⊃ N2 ⊃ N1`)
* `N5` conserva e integra **íntegramente** las reglas y componentes de `N1–N4`: doctrina de salida venezolana (`6-6 > 5-5 > 4-4`), `heuristicaNivel1`, determinización + Monte Carlo (`150` playouts/opción, `1500 ms`), auto-dominó `0 ms`, Solver Exacto Alpha-Beta (`<= 7` ocultas), `evaluadorNivel4`/`orquestadorNivel4` (Pasos 1–4, `rolMano`, `alertaRivalUnaFicha`, consenso `>= 3` con salvaguarda `difPuntosProm` / Utilidad Normalizada por Fase), veto de tranca `100%` y Gemini selectivo independiente de MC bajo `GeminiGuard`.
* **Capacidades añadidas de `N5`:** protocolo público `+`, creencias `N5+`, evaluación a **2 turnos** (respuesta rival y de pareja), lectura relativa de mano y **planificación proactiva de tranca**.

### 3.2 Memoria pública y modelo de creencias (`memoriaPublica.js` / `modeloCreencias.js`)
* Registrar el evento público `+` en la memoria pública de la partida (solo para bots `N5+`; nunca en `N1–N4` ni en humanos).
* **Capa A (100% certeza matemática):** cuando un bot `N5+` emite `+` al golpear una punta `P` o en salida obligada `[6|6]` único ⇒ **falla garantizada de `P`** (`0` fichas restantes), disponible para determinización, Solver Exacto y planificación/veto de tranca.
* **Capa B (evidencia probabilística fuerte):**
  * `+` en salida libre ⇒ probabilidad alta de fuerza (`>= 3` fichas de la pinta de salida).
  * Ausencia de `+` en bot `N5+` al golpear `P` (si aún le quedan fichas) ⇒ evidencia de retención (conserva al menos `1` ficha de `P`).
  * Nunca se incorporan tiempos de jugada humanos ni se aplica a mesas `N1–N4`.

### 3.3 Política Gemini en `N5`
* Hereda el disparo selectivo de `N4` (solo ante discrepancia entre evaluadores locales o margen `< 10%`).
* Recibe el historial público de señales `+` y el resumen 2-ply, manteniéndose **independiente de MC** (sin `winRatePct` ni rankings MC) y regulado por `GeminiGuard` (cupo de `2` plazas `GUEST` simultáneas, cola FIFO, corte `429`).

### 3.4 Nivel uniforme seleccionable en todos los módulos con bots (`N1–N5`)
Todos los bots de una misma mesa comparten siempre el **mismo nivel** (sin mesas mixtas; si es `N4`, todos `N4`; si es `N5`, todos `N5`):
* **Bots Avanzados (`BOTS_IA`):** selector uniforme `N1–N5` en `BotsAvanzadosConfigModal.jsx`.
* **Multijugador (`HUMANO`):** selector uniforme `N1–N5` (default **`N5`**) al crear la sala para sillas bot/reemplazo automático (**sin consumir** cupo `GUEST` de `GeminiGuard`).
* **Invitados VIP (`GUEST`):** selector uniforme `N1–N5` (default **`N5`**) en el acceso previo (`InvitacionGuestView.jsx`), manteniendo la mesa `GuestBotsGame.jsx` ultra-limpia y sin controles extra.
* **Torneo Bots IA (`TORNEO_IA`):** selector uniforme `N1–N5` (default **`N5`**) para partidas en vivo, preservando `BOTS_HEADLESS` en `N1` a `0 ms`.

### 3.5 Experiencia humana (cero ayudas en mesa) y Replay
* **Interfaz visual (`frontend/`):** cuando un bot `N5+` realiza una jugada rápida (`+`), se muestra únicamente un **destello de color temporal (`~2.8 seg`) en su nombre** (vía fachada `game`, `0px` *layout shift*, respetando `prefers-reduced-motion`, sin re-disparo en reconexión usando secuencia monotónica).
* **Sin ayudas de memoria para humanos:** no se muestran ni almacenan fichas descubiertas, fallas deducidas ni marcas persistentes en la mesa; cada jugador humano lleva su propia cuenta mental.
* **Persistencia / Replay (`backend/bots_ia_saves/`):** en partidas Admin de nivel `N5+` se almacena el evento `+` en el JSON para reproducir fielmente Replay y Auditoría post-ronda (`auditorPartida.js`). En `N1–N4` no se emite ni persiste `+`.

### 3.6 Seguridad e invariantes preservadas
* `backend/core/reglasDomino.js` intacto (caja negra pura).
* Enmascaramiento anti-trampas intacto (`{ left: null, right: null, masked: true }` mientras `gameOver === false`).
* Payload público mínimo en `gameState` (solo evento observable de jugada rápida, nunca el motivo interno ni datos privados).
* `GeminiGuard` y aislamiento de los 5 canales intactos.

---

## 4. Fases de Implementación (5 fases pequeñas)
1. **[x] Completada — Fase 1 — Protocolo `+`, Memoria Pública y Creencias (`backend/bot-engine/`):**

   * Configuración `N5` en `bots_avanzados_config.json`, cálculo determinista de `+` (las 3 reglas), registro en `memoriaPublica.js`, inferencia Capa A/B en `modeloCreencias.js` + `determinizador.js` y pruebas unitarias base.
2. **[x] Completada — Fase 2 — Motor Táctico `N5` acumulativo (`backend/bot-engine/`):**
   * Evaluación a 2 turnos (rival + pareja), lectura relativa de mano, planificación proactiva de tranca e integración acumulativa en `botDecisionService.js` y `geminiStrategist.js` (manteniendo intacto el comportamiento de `N1–N4`). Suite unitaria dedicada de `N5`.
3. **[x] Completada — Fase 3 — Integración Backend en los 4 canales con bots:**
   * Habilitar nivel uniforme seleccionable `N1–N5` en `BOTS_IA` (`sesionBotsAvanzados.js`, `rutasBotsAvanzados.js`, persistencia/auditoría `+` solo `N5+`), `GUEST` (`sesionGuest.js`, respetando `GeminiGuard`), `HUMANO` (`backend/network/salas.js`, `sesionJuego.js`) y `TORNEO_IA` (`torneo_ia_config.json`, `sesionTorneoIA.js`, manteniendo `BOTS_HEADLESS` en `N1`). Aplicar ritmo `2–4 s` / `5–7 s` compensado en `N5+` y emitir señal pública mínima en `gameState`.
4. **[x] Completada — Fase 4 — Interfaz Visual (`frontend/`):**
   * Añadir selector uniforme `N1–N5` en los 4 módulos y conectar el destello temporal (`~2.8 seg`, `0px` *layout shift*, sin ayudas de deducción ni marcas persistentes) en `PlayerHand.jsx` vía fachada `game`.
5. **[x] Completada — Fase 5 — Validación integral y cierre documental:**
   * Ejecutar `npm --prefix backend test`, `node frontend/src/utils/geometryRegression.mjs`, `npm --prefix frontend run lint` y `npm --prefix frontend run build`, verificar aislamiento de los 5 canales y actualizar `antigravity.md` y `archivos.md`.
