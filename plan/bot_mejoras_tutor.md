# Plan Aprobado — Selector de Pensada (`+`) en `N4–N7` y Modal "Tutor de Partida IA"

**Estado:** Fases A, B1 y B2 completadas y validadas · Plan 100% completado  
**Ámbito:** Motor de Bots Avanzados (`backend/bot-engine/`), configuración por partida en los canales aplicables y UI post-partida (`frontend/src/components/botsAvanzados/`).

---

## 1. Decisiones Aprobadas

### 1.1 Opción por partida de Pensada / Señal Rápida (`+`) y Destello Violeta
- **Flag explícito por partida (`usarSenalRapida`):**
  - **Valor por defecto:** `false` (**OFF**).
  - **Niveles habilitados:** exclusivamente **`N4`, `N5`, `N6` y `N7`**.
  - **Niveles `N1–N3`:** siempre `false` (selector oculto o deshabilitado con nota breve; backend fuerza `false` si se recibe `true` con nivel `< 4`).
- **Comportamiento cuando `usarSenalRapida === false` (en cualquier nivel `N1–N7`):**
  - Ningún jugador (ni bots ni humano) emite `+`.
  - No se generan deducciones por `+` en Capa A ni Capa B de `modeloCreencias.js`.
  - No se emite `senalRapidaEvento` al cliente (sin destello violeta).
  - Los bots usan ritmo uniforme normal según la velocidad elegida (`rapida` / `normal` / `lenta`), sin distinguir turno rápido vs. normal.
- **Comportamiento cuando `usarSenalRapida === true` (solo en `N4–N7`):**
  - Se aplican las 3 reglas deterministas de `+` (salida libre `>= 3`, salida obligada `[6|6]` único, golpe de punta dejando `0` fichas de esa pinta; dobles cuentan como `1`).
  - Se dispara `senalRapidaEvento` con el **destello violeta (`3 s`, `0px` *layout shift*)** en `PlayerHand.jsx` y ritmo rápido/normal en bots.
  - Los bots (`N4–N7`) leen la señal pública en `MemoriaPublica` / `modeloCreencias.js` respetando la separación estricta Capa A / Capa B.
- **Persistencia:** `usarSenalRapida` se guarda en el JSON de la partida (`backend/bots_ia_saves/`) para que el Replay y el Tutor/Auditor reconstruyan exactamente las mismas reglas con las que se jugó.

### 1.2 Modal Minimalista "Tutor de Partida IA" (Estilo Ajedrez)
- **Propósito:** Al finalizar una partida con bots (`matchWinnerTeamId` / `gameOver === true`), ofrecer un acceso directo (**"🎓 Analizar partida con Tutor IA"**) que abra una modal minimalista, limpia y pedagógica enfocada en mejorar el juego del humano.
- **Arquitectura híbrida (0 cuota Gemini en el cálculo base):**
  1. **Capa Matemática Backend (`auditorPartida.js` extendido):**
     - Reconstruye `MemoriaPublica` paso a paso sin ver el futuro (respetando `usarSenalRapida` de esa partida) y cede el Event Loop con `setImmediate`.
     - Calcula **Precisión global (`0–100%`)** por mano y de toda la partida.
     - Genera la **curva de ventaja por turno** (evolución de probabilidad de victoria / diferencial de puntos).
     - Clasifica jugadas con **símbolos y colores estilo ajedrez**:
       - `!!` **Brillante** *(cian)*: jugada decisiva que asegura tranca ganadora, cierre exacto o revierte una mano perdida.
       - `!` **Óptima** *(verde)*: coincide con la mejor opción matemática (`Δ <= 2%`).
       - `?!` **Imprecisión** *(amarillo)*: pérdida leve de ventaja (`Δ 5–12%`).
       - `?` **Error** *(naranja)*: cede iniciativa, mata pinta fuerte del compañero o desaprovecha doble (`Δ 12–22%`).
       - `??` **Error grave** *(rojo)*: error crítico que cuesta la mano o entrega tranca perdedora (`Δ > 22%`).
       - `✦` **Momento clave / Falla / Señal `+`** *(violeta)*: marca automáticamente pases decisivos (fallas confirmadas) y señales `+` relevantes cuando la partida tuvo pensada activa.
  2. **Capa Instructor Gemini IA (selectiva y bajo demanda):**
     - Solo se invoca al pulsar **"✨ Preguntar al Tutor"** o solicitar el diagnóstico de un momento crítico/resumen de partida.
     - Recibe el resumen estructurado ya calculado por el backend (sin desperdiciar cuota en jugadas rutinarias) y responde en **3 viñetas claras de dominó**: *por qué costó puntos*, *clave táctica pública de la mesa* y *regla práctica para recordar*.
- **Diseño UI minimalista (`TutorPartidaModal.jsx`):**
  - Cabecera con nivel, marcador y selector **`Toda la partida` | `Mano 1` | `Mano 2` …**.
  - Barra resumen con **Anillo de Precisión (`%`)**, contadores compactos por símbolo (`!!`, `!`, `?!`, `?`, `??`, `✦`) y mini **curva de ventaja** por turno.
  - Cuerpo en 2 columnas:
    - **Izquierda (`Línea de jugadas`):** lista numerada con filtro **`Solo momentos clave`** (activo por defecto) vs. **`Todas`**.
    - **Derecha (`Instructor de la jugada #N`):** comparativa visual **`Tu jugada` vs. `Mejor opción`** (fichas, extremo, impacto en `% victoria` y puntos esperados), tarjeta **"Diagnóstico del Tutor (Gemini IA)"** y navegación **`← Anterior momento` · `✨ Preguntar al Tutor` · `Siguiente momento →`**.

---

## 2. Líneas Rojas Inviolables
1. **Core puro intacto:** Cero modificaciones a `backend/core/reglasDomino.js`.
2. **Aislamiento estricto:** `Table.jsx` y `PlayerHand.jsx` siguen consumiendo únicamente la fachada `game`; `TutorPartidaModal.jsx` vive aislado en `frontend/src/components/botsAvanzados/`.
3. **Anti-spoiler / Juego Limpio:** El Tutor de Partida IA solo opera sobre manos/partidas finalizadas (`gameOver === true` o partidas guardadas en `backend/bots_ia_saves/`). Nunca expone fichas ocultas en juego vivo.
4. **Cero ayudas humanas en vivo:** Cuando `usarSenalRapida === true`, la mesa en vivo solo muestra el destello violeta temporal (`3 s`, `0px` *layout shift*), jamás pistas de deducción ni marcadores persistentes.

---

## 3. Fases de Implementación

### Fase A — Selector por partida de Pensada (`+`) y Destello Violeta (`N4–N7`, default `OFF`) — **COMPLETADA**
1. **Backend (`protocoloSenalRapida.js`, `catalogoNivelesBot.js`, `botDecisionService.js`, `contextoBot.js`, `modeloCreencias.js`, `evaluadorNivel5.js`, `memoriaPublica.js`):** *(Hecho)*
   - Incorporar `esNivelElegibleSenalRapida(nivel)` (`4 <= nivel <= 7`) y `resolverUsoSenalRapida(nivel, usarSenalRapida = false)`.
   - Propagar `usarSenalRapida` en perfiles, cálculo de ritmo rápido/normal, emisión `+` y lectura en Capa A/B (respetando `false` por defecto).
2. **Sesiones y Persistencia (`sesionBotsAvanzados.js`, `rutasBotsAvanzados.js`, `persistenciaBots.js`, `auditorPartida.js`, y canales configurables `salas.js` / `sesionJuego.js` / `torneoEngine.js` / `sesionTorneoIA.js` / `rutasTorneoIA.js` / `sesionGuest.js` / `server.js`):** *(Hecho)*
   - Aceptar `usarSenalRapida` (sanitizado por nivel `N4–N7`, default `false`) al iniciar partida/sala/torneo/invitación y persistirlo en los JSON de `backend/bots_ia_saves/`.
3. **Frontend (selectores de configuración):** *(Hecho)*
   - Añadir toggle minimalista **"Pensada rápida (`+`) y destello violeta"** (`OFF` por defecto, habilitado solo al elegir `N4–N7`) en `BotsAvanzadosConfigModal.jsx` (y canales espejo `MenuAcceso.jsx`, `TorneoIADashboard.jsx`, `InvitacionGuestView.jsx`, `GuestBotsGame.jsx`).
4. **Validación Fase A:** *(Hecho)* Pruebas unitarias actualizadas (`backend/test/bot_engine.js`, `bots_nivel_5.js`, `bots_niveles_6_7.js`, `torneo_ia_engine.js`), `node --check`, `npm --prefix backend test`, `node frontend/src/utils/geometryRegression.mjs`, `npm --prefix frontend run lint` y `build`.

### Fase B1 — Motor Auditor de Partida Completa + Modal Minimalista "Tutor de Partida IA" — **COMPLETADA**
1. **Backend (`auditorPartida.js`, `sesionBotsAvanzados.js` y `rutasBotsAvanzados.js`):** *(Hecho)*
   - Añadir agregador de partida completa (`auditarPartidaCompleta` / extensión de `POST /api/bots-ia/auditar-partida`) devolviendo por mano y global: `precisionPct`, contadores (`brillante`, `optima`, `imprecision`, `error`, `error_grave`, `hitosClave`), serie `curvaVentaja[]`, y lista de `momentosClave[]` con comparativa `jugadaHumana` vs. `mejorOpcion`.
2. **Frontend (`TutorPartidaModal.jsx` + estilos en `botsAvanzados.css` + acceso en `BotsAvanzadosGame.jsx` / `BotsAvanzadosConfigModal.jsx` / `ChampionModal.jsx`):** *(Hecho)*
   - Implementar la modal de 2 columnas con anillo de precisión, badges estilo ajedrez (`!!`, `!`, `?!`, `?`, `??`, `✦`), sparkline SVG ligero de ventaja, filtro `Solo momentos clave` / `Todas`, comparativa visual de fichas y navegación entre momentos clave.
   - Botón directo **"🎓 Analizar partida con Tutor IA"** al cerrar la partida (y accesible desde el historial de partidas guardadas).
3. **Validación Fase B1:** *(Hecho)* Tests de clasificación/precisión en `backend/test/bot_engine.js`, `node --check`, `npm --prefix backend test`, `node frontend/src/utils/geometryRegression.mjs`, `npm --prefix frontend run lint` y `build`.

### Fase B2 — Capa Instructor Gemini IA Bajo Demanda — **COMPLETADA**
1. **Backend (`geminiStrategist.js` + `rutasBotsAvanzados.js`):** *(Hecho)*
   - Nuevo endpoint `POST /api/bots-ia/tutor-explicacion` (bajo demanda, protegido por auth Admin, 0 consumo automático) que recibe la jugada/momento auditado y responde en formato estructurado de 3 viñetas (*Por qué costó puntos / Qué salió bien*, *Clave táctica pública*, *Regla para recordar*).
2. **Frontend (`TutorPartidaModal.jsx` + `BotsAvanzadosContext.jsx` + `botsAvanzados.css`):** *(Hecho)*
   - Conectar el botón **"✨ Preguntar al Tutor"** con caché en memoria por `(partidaId, mano, paso)` para no repetir llamadas a Gemini al navegar hacia atrás/adelante.
3. **Validación Fase B2:** *(Hecho)* Verificación con fallback limpio cuando no hay API key (`backend/test/bot_engine.js`), `node --check`, `npm --prefix backend test`, `npm --prefix frontend run lint` y `build`.
