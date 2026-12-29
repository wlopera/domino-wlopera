# ESPECIFICACIÓN DE DISEÑO Y FLUJO: SELECCIÓN Y VUELO DE FICHA EN MESA

**Rol:** Arquitectos y Diseñadores de Producto → **Para:** Antigravity IDE (Implementación)  
**Ámbito:** Mesas de juego y simulación en vivo (excluye `LaboratorioEstudio.jsx` y `AperturaLabView.jsx`).

---

## 1. OBJETIVO DE EXPERIENCIA DE USUARIO (LO QUE QUEREMOS LOGRAR)

Queremos que jugar una ficha se sienta físico, intuitivo y visualmente atractivo en todos los turnos:
1. **Selección y Colocación Explícita (Humano):** En mi turno, hago **primer clic sobre mi ficha** para seleccionarla/prepararla, y luego hago **segundo clic directamente sobre el área rectangular proyectada en la mesa** donde quiero ubicarla (`projectNext`).
2. **Vuelo Visual Fluido:** Al confirmarse la jugada (tanto al hacer clic en el área rectangular de destino en mi turno, como automáticamente cuando juega un bot o rival online), la ficha **viaja suavemente por el aire** desde su posición exacta en el atril hasta acoplarse en esa área rectangular final de la mesa.

---

## 2. FLUJO DE INTERACCIÓN EN DOS CLICS (JUGADOR HUMANO)

* **Paso 1 — Clic en Ficha Propia:**
  * Solo funciona en mi turno (`esAsientoInteractivo`) y sobre fichas jugables.
  * Al hacer clic en una ficha del atril, queda **marcada como seleccionada** (elevada ligeramente o resaltada en el atril).
  * Si hago clic en otra ficha jugable de mi atril, cambia la selección a esa nueva ficha.
  * Si hago clic de nuevo en la misma ficha seleccionada, se deselecciona.
* **Paso 2 — Clic en el Área Rectangular de Destino en la Mesa:**
  * Mientras tengo una ficha seleccionada, en la mesa se muestran iluminadas las **áreas rectangulares válidas** donde esa ficha encaja (una punta o ambas puntas abiertas).
  * Esas áreas rectangulares muestran cursor de selección (`pointer`) y realce al pasar el mouse.
  * Al hacer **clic en el área rectangular elegida**, se confirma la jugada: la ficha sale desde su posición en el atril, vuela hasta encajar exactamente en ese rectángulo y se reproduce el sonido de impacto al caer.

---

## 3. AJUSTES ARQUITECTÓNICOS A LA ESPECIFICACIÓN ANTERIOR

1. **Ajuste en el Momento de Captura de Origen:**
   * Como la jugada del humano ahora se confirma en el **segundo clic** (sobre el área rectangular de la mesa), el punto de partida del vuelo debe tomarse de la **ficha que estaba seleccionada en el atril** en el momento en que se hace clic en el área rectangular de destino (no al primer clic).
   * Para bots y rivales remotos, el origen sigue siendo su atril en el momento en que reciben y ejecutan su jugada.
2. **Eliminación de Caducidad Corta entre Clics:**
   * El jugador puede tomarse varios segundos entre seleccionar su ficha y hacer clic en el área rectangular de destino; por lo tanto, la referencia de la ficha seleccionada no debe caducar mientras siga siendo su turno activo (`JUGANDO`).
3. **Regla de Cursor Coherente con los 2 Clics:**
   * **Manito (`pointer`) en atril:** Únicamente sobre mis fichas jugables durante mi turno.
   * **Manito (`pointer`) en mesa:** Únicamente sobre las **áreas rectangulares de destino válidas** cuando ya tengo una ficha seleccionada (además del zoom/arrastre si está activo).
   * **Flecha (`default`):** En el resto de la mesa, fichas ya puestas, fichas no jugables y atriles de rivales.
4. **Compatibilidad con Zoom, Paneo y Estados No Activos:**
   * El vuelo debe respetar el nivel de zoom y desplazamiento actual de la mesa para que la ficha aterrice con precisión milimétrica dentro del área rectangular cliqueada.
   * No sobreescribir la rotación ni la posición final calculada por el motor de la mesa.
   * Si la partida entra en pausa, barajado, fin de ronda o se abre el modal de *Domino Trainer*, se limpia cualquier selección pendiente y no se ejecutan animaciones residuales.

---

## 4. CRITERIOS DE ACEPTACIÓN VISUALES

- [ ] **Paso 1:** Hacer clic en una ficha jugable de mi atril la deja visualmente seleccionada y muestra las áreas rectangulares disponibles en la mesa.
- [ ] **Paso 2:** Hacer clic en el área rectangular de la mesa dispara el vuelo suave de la ficha desde mi atril hasta ese rectángulo exacto, con ligera elevación y sombra en el trayecto.
- [ ] **Turnos de Bots / Rivales:** Cuando juega cualquier otro asiento (`top`, `left`, `right`), su ficha también vuela suavemente desde su atril hasta el área correspondiente en la mesa.
- [ ] **Sensación Táctil:** El sonido de ficha golpeando la mesa ocurre justo al aterrizar en el área rectangular, no antes.
