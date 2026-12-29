# ESPECIFICACIÓN DE DISEÑO Y FLUJO: SELECCIÓN Y VUELO DE FICHA EN MESA

**Rol:** Arquitectos y Diseñadores de Producto → **Para:** Antigravity IDE (Implementación)  
**Ámbito:** Mesas de juego y simulación en vivo que comparten `Table.jsx` y `PlayerHand.jsx` (`BotsAvanzadosGame`, `NetworkGame`, `TorneoIAGame`, `GuestBotsGame` y futuras mesas vivas).  
**Excluye:** `LaboratorioEstudio.jsx` y `AperturaLabView.jsx`.  
**Base técnica:** Parte directamente sobre la base limpia implementada de `plan/UI_TURNO_Y_FICHAS_SPEC.md` (sin borradores parciales previos de vuelo).

---

## 1. OBJETIVO DE EXPERIENCIA DE USUARIO

Queremos que jugar una ficha se sienta físico, intuitivo y visualmente atractivo en todos los turnos, sin poner en riesgo la estabilidad ni los contratos actuales:
1. **Selección y Colocación Explícita en 2 Clics Estrictos (Humano):** En mi turno, hago **primer clic sobre mi ficha** para seleccionarla/prepararla, y luego hago **segundo clic directamente sobre el área rectangular proyectada en la mesa** donde quiero ubicarla (`projectNext`).
2. **Vuelo Visual Fluido:** Al confirmarse la jugada en el estado de la partida (tanto por acción humana como cuando juega un bot o rival online), la ficha **viaja suavemente por el aire** desde su origen en el atril hasta acoplarse exactamente en esa área rectangular final de la mesa.
3. **Audio Táctil y Confiable:** El golpe de ficha suena exactamente al aterrizar, y alternar el ícono de sonido OFF → ON nunca silencia permanentemente las pistas en curso.

---

## 2. FLUJO DE INTERACCIÓN EN DOS CLICS ESTRICTOS (JUGADOR HUMANO)

* **Paso 1 — Clic en Ficha Propia:**
  * Solo funciona en mi turno (`esAsientoInteractivo`) y sobre fichas jugables.
  * Al hacer clic en una ficha del atril, queda **marcada como seleccionada** (elevada/resaltada en el atril).
  * Si hago clic en otra ficha jugable de mi atril, cambia la selección a esa nueva ficha.
  * Si hago clic de nuevo en la misma ficha seleccionada, **siempre se deselecciona** (se elimina el *Smart Tap* / doble clic rápido de `PlayerHand.jsx` para evitar jugadas accidentales).
* **Paso 2 — Clic en el Área Rectangular de Destino en la Mesa:**
  * Mientras tengo una ficha seleccionada, en la mesa se muestran iluminadas las **áreas rectangulares válidas** (`.interactive-rect`) donde esa ficha encaja.
  * **2 clics siempre:** Aplica incluso en la salida con mesa vacía (`board.length === 0`, sobre el rectángulo central proyectado) y cuando una ficha tiene **1 sola punta válida**.
  * El texto guía `guiaJugada` en `Table.jsx` se actualiza para no mencionar *"Doble clic en la ficha"*.
  * Al hacer **clic en el área rectangular elegida**, se registra el origen de la ficha seleccionada y se envía la jugada.
* **Convivencia con `BarraColocar.jsx`:**
  * `BarraColocar.jsx` se mantiene operativa en móvil/táctil (actualmente expuesta para el botón *Pasar*). Si se confirman jugadas desde sus botones de colocación, debe registrar igualmente el origen de la ficha seleccionada y disparar el mismo vuelo hacia la mesa.
* **Sin Caducidad Corta entre Clics:**
  * La selección no expira mientras siga siendo el turno activo (`JUGANDO`).
* **Regla de Cursor Coherente con los 2 Clics:**
  * **Manito (`pointer`) en atril:** Únicamente sobre mis fichas jugables durante mi turno.
  * **Manito (`pointer`) en mesa:** Únicamente sobre las áreas rectangulares válidas (`.interactive-rect`) cuando ya tengo una ficha seleccionada (preservando `grab/grabbing` en pan/zoom).
  * **Flecha (`default`):** En el resto de la mesa, fichas ya puestas, fichas no jugables y atriles de rivales.

---

## 3. DECISIONES ARQUITECTÓNICAS APROBADAS (PUNTOS 1–8) + CORRECCIÓN DE AUDIO

1. **Disparo Confirmado por Estado (`board.length === prev + 1`):**
   * Pipeline único para humano, bots y red local/remota, sin lógica de reversión por `invalidMove`.
   * Al hacer el clic 2 en `.interactive-rect` (o confirmar en `BarraColocar.jsx`), se guarda en memoria la referencia/coordenada de origen de la ficha seleccionada y se emite la jugada.
   * En cuanto el estado actualiza `board[]` con exactamente `1` ficha adicional (`delta === 1`), despega el vuelo hacia su destino final.
2. **Sistema Único de Coordenadas en `ResponsiveStage` (`1440×820`):**
   * **Prohibido mezclar `getBoundingClientRect()` directo con el espacio lógico rotado o escalado.**
   * El clon volador se monta mediante `createPortal` en una capa overlay dedicada (`pointer-events: none`) dentro de `.responsive-stage` (`1440×820`), heredando automáticamente el factor `--k`, la rotación `90°`/`-90°` en móvil vertical y escapando del `overflow: hidden` de `.table-container`.
   * Una **única función pura** (`vueloCoordenadas.js`) convierte tanto el origen (ficha/atril en `PlayerHand.jsx`) como el destino (ficha en `Table.jsx`, afectada por Zoom/Pan `1.10x–3.60x` y `mobileFitStyle`) al espacio lógico `1440×820` invirtiendo `--k` y `rotacionDeg`, calculando además la escala efectiva y rotación final exactas sin modificar `geometryUtils.js`.
3. **Ocultamiento Temporal de la Ficha Real en `Table.jsx`:**
   * Al entrar la nueva ficha en `board[]`, la última `.tile-slot` nace con `opacity: 0` (y sin el brillo `.last-played`) mientras dura el vuelo (~300–350 ms).
   * Pasa a `opacity: 1` exactamente en el mismo frame en que se desmonta el clon volador.
   * Incluye un *timeout* de respaldo (~450 ms) para garantizar que una ficha jamás pueda quedar invisible ante cualquier anomalía del navegador.
4. **Origen del Vuelo (Manos Descubiertas vs. Enmascaradas):**
   * **Manos descubiertas** (`BOTS_VISIBLE`, `/showBots`, `PartidaLabView`, Estudio): despega desde el **slot exacto de la ficha jugada** (`data-tile-key`) antes de retirarse del atril.
   * **Manos enmascaradas** (`BotsAvanzadosGame`, `NetworkGame`, `TorneoIAGame` en `HUMAN_VS_BOTS`, `GuestBotsGame`, Entrenamiento): despega desde el **centro del contenedor `.tiles-container`** (`data-player-id`) del asiento que jugó, manteniendo naturalidad visual sin revelar qué posición interna ocupaba la ficha en la mano oculta.
   * *(Nota DOM: el contenedor real en `PlayerHand.jsx` es `.tiles-container`; se añadirá `data-player-id` sin renombrar clases CSS existentes.)*
5. **Coordinación de Audio (`useSonidosJuego.js`):**
   * **Sin doble sonido:** Desacoplar el efecto `golpe` del cambio inmediato de `board[]` cuando haya un vuelo activo, disparándolo **únicamente al aterrizar el clon volador**.
   * **Excepciones:** Si el vuelo se omite (`prefers-reduced-motion` activo o jugada solapada por velocidad alta), `golpe` dispara de inmediato como hoy.
   * **Silencio en saltos no normales:** Si `delta !== 1` (`Undo`, reconexión, carga/importación de partida o barajado), **silencio total** y sin animación de vuelo.
6. **Corrección de Alternancia Sonido OFF → ON (`audioEngine.js`):**
   * **Causa raíz identificada:** Actualmente `setSonidoActivado(false)` ejecuta `audio.pause()` y `mp3Activos.clear()`. Cuando el usuario pulsa Sonido OFF mientras suena una pista (`barajar`, `inicio_juego`, `ganar_partida`, `ganar_torneo`) y luego pulsa Sonido ON, la pista ya fue destruida del registro y no puede reanudarse.
   * **Solución aprobada:**
     * Al desactivar sonido (`OFF`): silenciar pistas MP3 activas con `audio.muted = true` **sin pausarlas ni borrarlas de `mp3Activos`** (conservando la limpieza automática en `'ended'`/`'error'` o por `pause()` explícito externo como al finalizar `shuffle` en `useBarajando.js`) y silenciar efectos Web Audio mediante un `masterGain` (`gain = 0`).
     * Al reactivar sonido (`ON`): restaurar `audio.muted = false` (reintentando `play()` únicamente si el navegador suspendió una pista aún no terminada), restaurar `masterGain` (`gain = 1`) y ejecutar `desbloquear()`.
7. **Política de Interrupciones Durante el Vuelo:**
   * Si durante los ~300–350 ms de vuelo ocurre un `Undo`, una nueva jugada consecutiva (`devSpeed` alto), cambio brusco de zoom/pan, `resize`, pausa, barajado, fin de ronda o apertura de modal bloqueante (`PreguntaTrainerModal` / `modalBloqueanteAbierta`): **cancelar/completar instantáneamente el vuelo en curso**, desmontar el clon, mostrar de inmediato la ficha real (`opacity: 1`) y limpiar cualquier selección pendiente (`selectedTile`).

---

## 4. MÓDULOS Y CONTRATOS

* **Nuevos módulos (planificados):**
  * `frontend/src/utils/vueloCoordenadas.js` — Función pura de conversión al espacio lógico `1440×820` de `.responsive-stage` (compensando `--k`, `rotacionDeg`, zoom/pan y `mobileFitStyle`) + captura de origen (slot exacto o centro `.tiles-container`).
  * `frontend/src/hooks/useVueloFicha.js` — Ciclo de vida del vuelo (`delta === 1`), ocultamiento temporal de la ficha destino, bus ligero de aterrizaje/audio, cancelación instantánea ante interrupciones y *timeout* de respaldo.
  * `frontend/src/components/FichaVoladoraOverlay.jsx` + `FichaVoladoraOverlay.css` — Capa overlay por `createPortal` dentro de `.responsive-stage` (`pointer-events: none`), animando solo `transform` y `opacity` con elevación, sombra y rotación final exacta (respetando `prefers-reduced-motion`).
* **Módulos a modificar en implementación:**
  * `frontend/src/components/PlayerHand.jsx` — Retirar *Smart Tap*, añadir atributos inocuos `data-player-id` / `data-tile-key`.
  * `frontend/src/components/Table.jsx` — Actualizar texto guía `guiaJugada`, registrar origen al clicar `.interactive-rect`, limpiar `selectedTile` en estados no activos, ocultar temporalmente la última `.tile-slot` durante el vuelo y conectar `useVueloFicha` + `FichaVoladoraOverlay`.
  * `frontend/src/hooks/useSonidosJuego.js` — Coordinar `golpe` al aterrizaje del vuelo con guardia `delta === 1`.
  * `frontend/src/utils/audioEngine.js` — Mute/unmute con `audio.muted` en MP3 activos y `masterGain` en Web Audio.
* **Intactos (cero cambios):**
  * `backend/*`, `frontend/src/utils/geometryUtils.js`, `frontend/src/components/ResponsiveStage.jsx`, `frontend/src/components/BarajandoOverlay.jsx`, `frontend/src/components/estudio/LaboratorioEstudio.jsx`, `frontend/src/components/botAnalisis/AperturaLabView.jsx`.

---

## 5. FASES DE IMPLEMENTACIÓN

1. **Fase 1 — Interacción de 2 Clics Estrictos, Cursores y Limpieza de Selección (`✅ COMPLETADA`):**
   * Eliminar *Smart Tap* en `PlayerHand.jsx` (re-clic siempre deselecciona).
   * Actualizar `guiaJugada` en `Table.jsx` (sin *"Doble clic en la ficha"*).
   * Añadir atributos inocuos `data-player-id` en `.tiles-container` y `data-tile-key` en los slots visibles.
   * Garantizar limpieza de `selectedTile` ante pausa, barajado, fin de ronda o `modalBloqueanteAbierta`.
   * Mantener convivencia con `BarraColocar.jsx` en móvil/táctil.
   * Validación: `npm --prefix frontend run lint`.
2. **Fase 2 — Coordenadas Únicas (`vueloCoordenadas.js`) y Motor de Vuelo (`useVueloFicha.js`) (`✅ COMPLETADA`):**
   * Implementar la función pura de proyección al espacio lógico `1440×820` de `.responsive-stage`.
   * Registrar origen humano en clic 2 (y en `BarraColocar.jsx` si aplica) y resolver origen automático en manos descubiertas vs. enmascaradas al detectar `board.length === prev + 1`.
   * Añadir cancelación inmediata por interrupciones, bus ligero de evento de aterrizaje y *timeout* de seguridad (~450 ms).
   * Validación: `npm --prefix frontend run lint`.
3. **Fase 3 — Overlay Visual (`FichaVoladoraOverlay.jsx/.css`) e Integración en `Table.jsx` (`✅ COMPLETADA`):**
   * Montar portal dentro de `.responsive-stage` (`pointer-events: none`), animar `transform` + `opacity` (~300–350 ms) con ligera elevación, sombra y rotación final exacta.
   * Ocultar temporalmente (`opacity: 0`, sin brillo `.last-played`) la última `.tile-slot` durante el tránsito y revelar en el mismo frame al desmontar el clon.
   * Respetar `prefers-reduced-motion`.
   * Validación: `npm --prefix frontend run lint`.
4. **Fase 4 — Sincronización de Audio (`useSonidosJuego.js`) y Corrección OFF→ON (`audioEngine.js`) (`✅ COMPLETADA`):**
   * Acoplar `useSonidosJuego.js` al callback de aterrizaje de `useVueloFicha.js` (sin doble disparo; inmediato si se omite el vuelo; silencio total si `delta !== 1`).
   * Corregir `audioEngine.js` usando `audio.muted` en `mp3Activos` + `masterGain` en Web Audio para preservar audio en curso al alternar OFF → ON.
   * Validación: `npm --prefix frontend run lint`.
5. **Fase 5 — Validación Integral y Regresión (`✅ COMPLETADA`):**
   * Verificar en todas las mesas activas (`BotsAvanzadosGame`, `NetworkGame`, `TorneoIAGame`, `GuestBotsGame`): escritorio, zoom/pan, móvil vertical rotado `90°`, interrupciones y alternancia de sonido OFF → ON durante barajado y jugadas.
   * Confirmar exclusión intacta de `LaboratorioEstudio.jsx` y `AperturaLabView.jsx`.
   * Ejecutar: `npm --prefix frontend run lint`, `node frontend/src/utils/geometryRegression.mjs` y `npm --prefix frontend run build`.

---

## 6. CRITERIOS DE ACEPTACIÓN VISUALES Y DE AUDIO

- [x] **2 Clics Estrictos:** Hacer clic en una ficha jugable la selecciona e ilumina las áreas rectangulares válidas (incluida salida vacía y punta única); re-clicar la misma ficha siempre deselecciona.
- [x] **Vuelo Humano:** Hacer clic en el área rectangular de la mesa dispara el vuelo suave (~300–350 ms) desde el atril hasta ese rectángulo exacto, sin duplicación visual (`opacity: 0` temporal en destino).
- [x] **Turnos de Bots / Rivales:** En manos descubiertas despega desde el slot exacto; en manos enmascaradas despega desde el centro de `.tiles-container` del asiento que jugó, sin filtrar posición interna.
- [x] **Zoom, Pan y Móvil `90°`:** El aterrizaje es preciso dentro de `.responsive-stage` (`1440×820`) bajo cualquier nivel de zoom/pan y en móvil vertical rotado.
- [x] **Interrupciones Limpias:** Pausa, barajado, fin de ronda, modal bloqueante, zoom/pan brusco, `Undo` o jugada consecutiva cancelan el clon y dejan visible la ficha real al instante.
- [x] **Audio al Aterrizar:** El sonido `golpe` ocurre exactamente al aterrizar (sin doble disparo), con silencio total en `Undo`, reconexión o carga (`delta !== 1`).
- [x] **Audio OFF → ON:** Pulsar Sonido OFF y luego Sonido ON mientras suena una pista en curso restaura el sonido de inmediato sin perder la reproducción ni afectar los siguientes efectos.
