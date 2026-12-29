# ESPECIFICACIÓN DE UI Y UX: INDICADOR DE TURNO, SEGUNDO PLANO Y CONTROL DE CURSOR

**Rol del Agente:** Desarrollador Frontend Senior (React + CSS/Tailwind)  
**Ámbito:** Vista de Mesa / Tablero Web y Móvil (`ResponsiveStage` `1440×820`, rotación `90°` táctil). Aplica globalmente a todos los módulos de mesa en vivo (`NetworkGame.jsx`, `BotsAvanzadosGame.jsx`, `TorneoIAGame.jsx` en `HUMAN_VS_BOTS`/`BOTS_VISIBLE`, y `GuestBotsGame.jsx`), excluyendo `LaboratorioEstudio.jsx` (`AtrilEstudio.jsx`) y `AperturaLabView.jsx`.  
**Objetivo:** Implementar jerarquía visual clara para el jugador en turno, enviar a segundo plano a los jugadores en espera y restringir estrictamente el cursor de selección (`pointer`) únicamente a las fichas propias jugables durante el turno del jugador local.

---

## 1. REGLAS DE NEGOCIO Y ESTADOS DE LA MESA

El tablero cuenta con 4 puestos (`Asiento` / `Seat`), donde el jugador local (humano activo en esa sesión) siempre está ubicado en la posición **inferior** (`bottom`).

En cada instante de la partida (`estadoJuego === 'JUGANDO'`), cada asiento debe evaluar dos condiciones booleanas:
1. `esSuTurno`: `turnoActual === jugador.id && estadoJuego === 'JUGANDO'`
2. `esJugadorLocal`: `jugador.id === jugadorLocalId` (jugador situado abajo).

> **Nota sobre Identidad en Mesa:** Todos los jugadores deben mantener visible su **nombre e inicial** en todo momento (no reemplazar el nombre por fichas ni valores temporales de la última jugada).

---

## 2. ESPECIFICACIONES VISUALES POR ESTADO

### A. Jugador en Turno (`esSuTurno === true`) — Cualquiera de los 4 puestos
El contenedor completo de las fichas del jugador activo (atríl/rack que abarca las 7 ranuras, estén ocupadas o vacías tras jugar fichas) debe destacar con alto contraste frente al tapete verde:
* **Borde Exterior:** Grosor de `5px` sólido en color verde fosforescente (`#00ff66`), con resplandor exterior (`box-shadow: 0 0 26px rgba(0, 255, 102, 0.75)`).
* **Fondo Interior del Atril:** Color sólido oscuro contrastante distinto al verde de la mesa: **Azul Pizarra Oscuro (`#111b27`)** con sombra interna sutil (`inset 0 0 14px rgba(0, 0, 0, 0.65)`). Este fondo debe cubrir todo el rectángulo del atril, incluso en los espacios vacíos donde ya se jugaron fichas.
* **Etiqueta de Nombre (Badge):** Fondo verde fosforescente (`#00ff66`) con texto en color oscuro de alto contraste (`#09111a`), peso `800` (`font-weight: bold/extrabold`) y ligero resplandor exterior.
* **Escala y Transición:** Ligero realce (`transform: scale(1.02)`) con transición suave (`0.25s ease`).

### B. Jugadores en Espera (`esSuTurno === false`) — Segundo Plano
Los 3 jugadores que no tienen el turno activo pasan visualmente a segundo plano:
* **Atenuación General:** Aplicar `opacity: 0.58` y `filter: brightness(0.82) saturate(0.75)` al contenedor del asiento.
* **Comportamiento específico del Jugador Local fuera de turno (`esJugadorLocal && !esSuTurno`):**
  * Desplazar ligeramente su atril hacia abajo (`transform: translateY(6px)`) para reforzar visualmente que no puede interactuar.
  * Bloquear eventos de puntero sobre sus fichas (`pointer-events: none`) para evitar clics accidentales o disparos de jugadas fuera de turno hacia el backend.

---

## 3. CONTROL ESTRICTO DEL CURSOR (REGLA DE FLECHA VS. MANITO)

El comportamiento del puntero del mouse en toda el área del tapete y las fichas debe obedecer las siguientes reglas sin excepción:

1. **Cursor por Defecto (`cursor: default` - Flecha):**
   * Toda el área del tablero / tapete.
   * Todas las fichas ya jugadas en el centro de la mesa.
   * Todas las fichas de los 3 rivales (estén en turno o en espera).
   * Todas las fichas del jugador local (`bottom`) cuando **NO** es su turno (`!esSuTurno`).
   * Las fichas del jugador local (`bottom`) durante **SU** turno (`esSuTurno === true`) que **NO** sean jugables (no coinciden con las puntas abiertas del tablero).
2. **Cursor de Selección (`cursor: pointer` - Manito):**
   * **ÚNICA EXCEPCIÓN:** Aparece exclusivamente al pasar el mouse sobre una ficha perteneciente al **jugador local (`bottom`)**, cuando **es su turno (`esSuTurno === true`)**, y dicha ficha es **válida/jugable** en las puntas actuales.
3. **Controles del HUD:** Los botones de interfaz superior (menú, audio, consultar, IA, salir) conservan su `cursor: pointer` estándar.

---

## 4. REFERENCIA DE IMPLEMENTACIÓN CSS

El agente debe adaptar estas clases al sistema de estilos existente del proyecto (CSS Modules, CSS global o clases equivalentes en Tailwind):

```css
/* =========================================================
   CONTENEDOR DE ATRIL (7 RANURAS FIJAS)
   ========================================================= */
.rack-fichas {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  border-radius: 16px;
  background: rgba(15, 23, 42, 0.35);
  border: 2px solid rgba(255, 255, 255, 0.08);
  transition: all 0.25s cubic-bezier(0.22, 1, 0.36, 1);
}

/* Mantener dimensiones fijas de 7 espacios aunque queden menos fichas */
.asiento-horizontal .rack-fichas {
  min-width: 390px;
  min-height: 82px;
}

.asiento-vertical .rack-fichas {
  min-width: 82px;
  min-height: 390px;
  flex-direction: column;
}

/* =========================================================
   ESTADO 1: JUGADOR EN TURNO
   ========================================================= */
.asiento-domino.turno-activo .rack-fichas {
  background: #111b27;
  border: 5px solid #00ff66;
  box-shadow:
    0 0 26px rgba(0, 255, 102, 0.75),
    inset 0 0 14px rgba(0, 0, 0, 0.65);
  transform: scale(1.02);
}

.asiento-domino.turno-activo .badge-nombre {
  background-color: #00ff66;
  color: #09111a;
  font-weight: 800;
  box-shadow: 0 0 14px rgba(0, 255, 102, 0.8);
}

/* =========================================================
   ESTADO 2: JUGADORES EN ESPERA (SEGUNDO PLANO)
   ========================================================= */
.asiento-domino.en-espera {
  opacity: 0.58;
  filter: brightness(0.82) saturate(0.75);
  transition: all 0.25s ease;
}

.asiento-domino.es-local.en-espera {
  transform: translateY(6px);
  pointer-events: none;
}

/* =========================================================
   ESTADO 3: CONTROL ESTRICTO DEL CURSOR
   ========================================================= */
.mesa-domino,
.mesa-domino .ficha-en-mesa,
.asiento-domino.es-rival .ficha-domino,
.asiento-domino.es-local.en-espera .ficha-domino,
.asiento-domino.es-local.turno-activo .ficha-domino:disabled,
.asiento-domino.es-local.turno-activo .ficha-domino:not(.jugable) {
  cursor: default !important;
}

.asiento-domino.es-local.turno-activo .ficha-domino.jugable:not(:disabled) {
  cursor: pointer !important;
}
```

---

## 5. PLAN DE EJECUCIÓN Y CRITERIOS DE ACEPTACIÓN PARA ANTIGRAVITY IDE

1. **Inspección:** Localizar el componente principal del tablero/mesa y los subcomponentes de los asientos/atriles y fichas en `src/`.
2. **Integración de Props:** Asegurar que cada asiento reciba `esSuTurno`, `esJugadorLocal` y que cada ficha del jugador local conozca si es `jugable` según las puntas abiertas del tablero.
3. **Aplicación de Estilos:** Implementar el borde `#00ff66` de `5px`, el relleno `#111b27` en todo el contenedor del atril activo, la atenuación de los puestos en espera y las reglas estrictas de cursor.
4. **Verificación (Checklist):**
   - [x] Al iniciar el turno de cualquier bot o rival, su atril muestra borde verde fosforescente de `5px`, fondo interior `#111b27` y su nombre resaltado.
   - [x] Cuando juega otro jugador, las fichas del jugador de abajo se ven en segundo plano (opacidad reducida y ligeramente desplazadas hacia abajo) y el cursor permanece en flecha (`default`) sobre ellas.
   - [x] Al jugar una ficha y quedar espacios vacíos en el atril, el contenedor mantiene su tamaño y el fondo `#111b27` sigue cubriendo toda el área interior cuando le vuelve a tocar.
   - [x] Durante el turno del jugador local, la manito (`pointer`) aparece **únicamente** al pasar sobre fichas propias que se pueden jugar en las puntas actuales.
   - [x] Las fichas en el centro de la mesa y las de los rivales siempre muestran cursor de flecha (`default`).

---

## 6. RESOLUCIÓN DE VACÍOS Y DECISIONES TÉCNICAS (APROBADO POR ARQUITECTURA)

1. **Generalización de Interactividad (`esAsientoInteractivo`):**
   - Sustituir la validación fija de `bottom` por `esAsientoInteractivo`:
     - **Modos con jugador humano único (Rápida / Bots IA, Torneo / Torneo IA `HUMAN_VS_BOTS`, Entrenamiento, Multijugador y Guest VIP):** `esAsientoInteractivo = esJugadorLocal && esSuTurno`.
     - **Modos de control manual multi-asiento (Estudio con `jugarBots` desactivado / `PartidaLabView.jsx` cuando aplique):** `esAsientoInteractivo = esSuTurno` (permite `pointer` y clic en las fichas jugables del asiento activo en cualquier posición: `top`, `left`, `right` o `bottom`).
     - **Modo Espectador (`BOTS_VISIBLE` en Torneo / Torneo IA):** `esAsientoInteractivo = false` en los 4 puestos (`cursor: default` permanente en todos los atriles, manteniendo el highlight verde `#00ff66` / `#111b27` en el turno activo y la atenuación en los 3 restantes).

2. **Alcance de Vistas:**
   - Excluir explícitamente `LaboratorioEstudio.jsx` (`AtrilEstudio.jsx`) y `AperturaLabView.jsx`. Esta especificación aplica solo a las mesas de juego/simulación en vivo.

3. **Estados fuera de `JUGANDO`:**
   - Cuando `estadoJuego !== 'JUGANDO'` (incluyendo `barajando === true`, `paused === true`, `gameOver === true` o con modal bloqueante de pregunta abierta), desactivar tanto la clase `turno-activo` como `en-espera` en los 4 asientos (estado visual neutro y `cursor: default` en todas las fichas).

4. **Aislamiento de `pointer-events` en `PlayerHand.jsx`:**
   - Nunca bloquear `.player-info` ni el contenedor padre del asiento (`.player-hand`), garantizando que el botón de ayuda estratégica en Red Local y demás controles auxiliares permanezcan operativos fuera de turno.
   - Bloquear la interacción **únicamente** sobre las fichas internas inactivas (`.hand-tile-wrapper`), manteniendo `.tiles-container` con `pointer-events: auto; cursor: default` para interceptar el puntero y evitar que atraviese hacia `.table-container` (`cursor: grab`).

5. **Preservación de cursores en `Table.jsx` (`projectNext` y Zoom):**
   - No aplicar `cursor: default !important` sobre `.table-container` / `.mesa-domino`. Limitar `cursor: default` exclusivamente a `.table-container:not(.is-panning) .tile-slot` (y sus `.tile`) y a las fichas de atril que no cumplan `esAsientoInteractivo && esJugable`.
   - Respetar sin cambios los cursores de `.interactive-rect` (`projectNext`, `pointer`) y del modo Inspección/Zoom (`grab` / `grabbing`).

6. **Dimensiones Reales (`PlayerHand.css` / Lienzo `1440×820`):**
   - Ignorar las medidas referenciales (`390px × 82px`) y conservar las dimensiones exactas actuales sin *layout shift*.
   - Aplicar `box-sizing: border-box`, `padding: 6px 10px` y `border: 5px solid transparent` en reposo (total `11px` vertical / `15px` horizontal, idéntico al `10px/14px + 1px` actual), cambiando únicamente `border-color: #00ff66` y `background: #111b27` en turno activo para no expandir el contenedor ni colisionar con el HUD inferior de métricas de bots.

7. **Nombres Permanentes:**
   - Confirmado: no existe ni debe agregarse lógica que reemplace el nombre del jugador por la ficha jugada (`6:0` / `4:4`). Se preserva intacto el pipeline existente de botón `Pasar` / etiqueta `Paso` y los 4 nombres permanecen siempre visibles.

---

## 7. VALIDACIÓN PARA CELULARES Y COBERTURA DE TODOS LOS MÓDULOS

### A. Cobertura transversal de módulos
Todas las vistas de mesa en vivo activas en v2 —`NetworkGame.jsx` (Multijugador), `BotsAvanzadosGame.jsx` (Bots IA), `TorneoIAGame.jsx` (`HUMAN_VS_BOTS` y `BOTS_VISIBLE`) y `GuestBotsGame.jsx` (Guest VIP N4)— renderizan dentro de `<ResponsiveStage designW={1440}>` consumiendo los mismos componentes compartidos (`PlayerHand.jsx`, `Table.jsx`, `Tile.jsx`) mediante el patrón `facade`.

Al implementarse directamente en esa capa compartida, el comportamiento queda cubierto automáticamente para **el 100% de los módulos en vivo** (y para futuros modos que consuman la misma fachada), con **0 cambios en backend** y **0 acoplamiento a contextos de modo**.

### B. Viabilidad y adaptaciones obligatorias en celulares
El diseño es totalmente aplicable en celulares (`es-movil`, `tactil-device`, `@media (max-width: 1024px) and (orientation: landscape)` y rotación automática `90°` de `ResponsiveStage.jsx`), sujeto a estas 4 adaptaciones obligatorias:

1. **Composición de `transform` en móvil:** `PlayerHand.css` ya escala `.player-hand` en celulares (`scale(1.22)` humano inactivo, `scale(1.42)` humano activo, `scale(0.7)` rivales). Por tanto:
   - `scale(1.02)` de `.turno-activo` debe aplicarse sobre `.tiles-container` (nunca sobre `.player-hand`).
   - `translateY(6px)` de `.es-local.en-espera` debe componerse en móvil como `transform: scale(1.22) translateY(6px)` para no pisar el zoom ergonómico.
2. **Calibración en `.rival-compacto-movil`:** Los atriles compactos de rivales boca abajo (`46×22px`) deben conservar su huella compacta compensando `padding` con el borde de `5px` (`box-sizing: border-box`) para no invadir la mesa escalada por `--k`.
3. **Ergonomía táctil sin cursor hover:** En pantallas táctiles no existe cursor `pointer`/`default`, pero el contraste visual de turno (`#00ff66` + `#111b27`), la atenuación de asientos en espera (`opacity: 0.58`), el bloqueo real de toques en fichas inactivas y el Smart Tap existente funcionan de forma nativa en todos los módulos.
4. **Rendimiento en móviles:** Mantener el resplandor (`box-shadow`) estático con transición suave de `0.25s` (sin `@keyframes` pesados sobre `box-shadow`) para evitar repintados costosos dentro del lienzo rotado/escalado.

---

## 8. HALLAZGOS DE INSPECCIÓN Y FASES DE IMPLEMENTACIÓN

### Hallazgos verificados sobre el código actual (Fase 1)
1. **Cursor base erróneo:** `Tile.css` define `cursor: pointer;` en `.tile`, lo que provoca manito en todas las fichas (mesa, rivales y propias no jugables).
2. **Fuga de `cursor: grab` con `pointer-events: none` en `.tiles-container`:** Al flotar `.area-{top,bottom,left,right}` sobre `.table-container { cursor: grab; }`, poner `pointer-events: none` en `.tiles-container` permitiría que el puntero atraviese el atril y muestre mano de agarre sobre fichas inactivas. Se resuelve con `.tiles-container { pointer-events: auto; cursor: default; }` y `pointer-events: none` solo en `.hand-tile-wrapper` inactivos.
3. **Matemática exacta de `0px` *layout shift*:** `Tile.css` aplica actualmente `padding: 10px 14px !important` + `border: 1px solid ... !important` (`11px` V / `15px` H). Al pasar a `padding: 6px 10px` + `border: 5px solid transparent` (`11px` V / `15px` H), cambiar `border-color` a `#00ff66` no altera el tamaño externo ni un píxel.
4. **Precedencia de `.player-name.is-starter`:** En `PlayerHand.css`, `.player-name.is-starter` se declara después de `.active-turn .player-name` con `!important`, pisando el resaltado de turno activo cuando juega el salidor. La regla `.player-hand.turno-activo .player-name` (incluyendo `.is-starter`) debe ubicarse después.
5. **Guardias faltantes en `isMyTurn`:** `PlayerHand.jsx` actualmente no apaga `isMyTurn` cuando `gameOver === true` o `paused === true`. Se unificará bajo `estaJugando = !enBarajadoOReparto && !gameState.gameOver && !gameState.paused && !ctx.paused`.

### Fases pequeñas de implementación
- **Fase 1 (Completada — Solo lectura):** Auditoría de `PlayerHand.jsx/.css`, `Table.jsx/.css`, `Tile.jsx/.css`, `ResponsiveStage.jsx` y las 4 vistas activas (`NetworkGame`, `BotsAvanzadosGame`, `TorneoIAGame`, `GuestBotsGame`).
- **Fase 2 (Completada) — Lógica de estado y contrato de clases en JSX (`PlayerHand.jsx`, `Tile.jsx`):** Implementar `estaJugando`, `esSuTurno`, `enEspera`, `esAsientoInteractivo` y la clase explícita `es-jugable` en `Tile.jsx` (manteniendo compatibilidad con `not-playable`).
- **Fase 3 (Completada) — Estilos de atril activo, segundo plano y adaptación móvil (`Tile.css`, `PlayerHand.css`):** Retirar `!important` conflictivos de `.tiles-container`, aplicar borde `5px #00ff66` + fondo `#111b27` sin *layout shift*, prioridad sobre `.is-starter`, atenuación `.en-espera` y composición de `transform` en móvil / `.rival-compacto-movil`.
- **Fase 4 (Completada) — Control estricto de cursor y bloqueo de interacción (`Tile.css`, `PlayerHand.css`, `Table.css`):** `.tile` base `cursor: default`, `pointer` exclusivo en `.asiento-interactivo .tile.es-jugable` (y modo ajuste), bloqueo de fichas internas inactivas sin bloquear `.player-info` ni filtrar `cursor: grab`, y preservación de `projectNext` + pan/zoom en `Table.css`.
- **Fase 5 (Completada) — Validación técnica y pruebas cruzadas (Desktop + Móvil):** Ejecutar `npm --prefix frontend run lint`, `npm --prefix frontend run build`, `node frontend/src/utils/geometryRegression.mjs` y verificar visualmente los 4 modos activos en escritorio y celular (horizontal y vertical rotado `90°`).
