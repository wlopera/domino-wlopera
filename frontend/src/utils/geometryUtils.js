// Constantes de topes lógicos optimizados para el lienzo (base 1440x820)
export const LIMITS = {
  LEFT: 180,   // Permite avanzar más a la izquierda, casi rozando el atril de Halcón
  RIGHT: 1260, // Permite estirar la cadena más a la derecha, cerca del atril de Huracán
  TOP: 120,
  BOTTOM: 700
};

// Holgura (px) antes de considerar que una ficha se salió de la banda central.
// Se usa para comparar flotantes sin ruido de punto flotante y para el clamp
// de las fases terminales (RIGHT_INNER / RIGHT_LOW), donde no hay giro definido
// y la cadena solo puede corregir su posición en X.
const EDGE_EPSILON = 0.6;

// Hueco de seguridad entre fichas contiguas (plan/ajuste_posicion_fichas.md):
// las fichas NO tocan sus bordes (borde negro 1px + drop-shadow). Se suma a
// cada avance "cerca a cerca" (centro a centro = ancho/2 + ancho/2 + GAP) en
// tramos horizontales y verticales, manteniendo el tamaño original de la pieza.
const FICHA_GAP = 1.5;

// Fichas verticales por tramo antes de girar (mitad de la espiral).
//
// La banda jugable es de 1091 x 623 px: mucho mas ancha que alta. Con 2
// verticales por tramo la espiral avanza solo ~168px en Y en cada vuelta
// (2 x 85.5) mientras gasta los 1091px de X, asi que es una espiral plana que
// agota la anchura antes de aprovechar la altura, y la cadena se queda sin
// sitio al final (las fichas no caben y el clamp las apila).
//
// Subirlo a 4 duplica el avance en Y por vuelta (~336px) sin tocar el tamano de
// la ficha ni la anchura de la banda: cabe lo mismo o mejor y se aprovecha el
// lado alto de la mesa. Medido con la regresion (320.000 tableros por variante):
//   2 verticales -> 76 chainazos por falta de espacio
//   3 verticales -> 12
//   4 verticales -> 1  (6 en 720.000 tableros)
// En las tres variantes: 0 solapes de cuadre, columnas rectas, banda y preview.
//
// OJO: esto es capacidad de la espiral, NO el cuadre de esquinas. Los empalmes
// de media ficha (42x42) son otro asunto y siguen sin verificarse automaticamente.
const V_POR_TRAMO = 4;

// FENCE / ÁREA DE ANCLAJE — Analogía de la "cerca":
// Cada ficha colocada deja una "cerca" que indica dónde debe nacer la siguiente.
// Tramo HORIZONTAL (eje X): la siguiente nace sumando/resto el ANCHO real de la actual.
// Tramo VERTICAL   (eje Y): es igual pero rotado 90°; nace sumando/resto el ALTO real.
//
// Dimensiones reales por ficha:
//   Mixta en horizontal: ancho W, alto H
//   Mixta en vertical  : ancho H, alto W
//   Doble en horizontal: ancho H, alto W
//   Doble en vertical  : ancho W, alto H
//
// REGLA DE ORO DEL TRAMO VERTICAL:
//   Todo el tramo vertical comparte UNA sola línea central en X (lineX).
//   La primera ficha del tramo define lineX, y TODAS las demás usan esa misma lineX,
//   acumulando solo en Y. Así la línea queda recta y centrada sin importar los dobles.

export const calculateLayout = (board, tableWidth, tableHeight, selectedTile = null, limitsOverride = null) => {
  const safeBoard = Array.isArray(board) ? board : [];
  // Mismo tamaño que las fichas de las manos de los jugadores (84 x 42),
  // para que las fichas jugadas en la mesa coincidan visualmente con las de la mano.
  const W = 84;
  const H = W / 2;

  let renderedTiles = [];

  // Una doble en el centro se coloca VERTICAL (90°); una mixta, HORIZONTAL (0°).
  const centerIsDouble = selectedTile && selectedTile.left === selectedTile.right;

  if (safeBoard.length === 0) {
    return {
      renderedTiles,
      interactiveRectangles: [
        {
          extreme: 'CENTER',
          style: {
            left: `${tableWidth / 2}px`,
            top: `${tableHeight / 2 - 7}px`,
            width: `${W}px`,
            height: `${H}px`,
            transform: `translate(-50%, -50%) rotate(${centerIsDouble ? 90 : 0}deg)`
          }
        }
      ]
    };
  }

  // lineX se usa SOLO en los tramos verticales (UP / DOWN).
  let rightState = { phase: 'RIGHT', cx: 0, cy: 0, visualW: 0, visualH: 0, value: null, lastWasDouble: false, lineX: null, vCount: 0, forceTurnNext: false };
  let leftState = { phase: 'LEFT', cx: 0, cy: 0, visualW: 0, visualH: 0, value: null, lastWasDouble: false, lineX: null, vCount: 0, forceTurnNext: false };

  const resolveCoordX = (val) => (val <= 1 ? tableWidth * val : (val / 1440) * tableWidth);
  const resolveCoordY = (val) => (val <= 1 ? tableHeight * val : (val / 820) * tableHeight);

  // Límites de banda: permite override (ej. mesa bots web) manteniendo LIMITS por defecto para multijugador
  const limits = limitsOverride ? { ...LIMITS, ...limitsOverride } : LIMITS;

  // Banda horizontal segura: bordes exteriores que una ficha puede ocupar sin
  // meterse bajo los paneles laterales de los jugadores. El tope se mide
  // sobre el borde de la ficha, no sobre su centro.
  const bandLeft = resolveCoordX(limits.LEFT);
  const bandRight = resolveCoordX(limits.RIGHT);
  const topLimit = resolveCoordY(limits.TOP);
  const bottomLimit = resolveCoordY(limits.BOTTOM);

  // Limita `cx` para que la ficha completa entre en la banda. Se usa solo en las
  // fases terminales (RIGHT_INNER / RIGHT_LOW), que no tienen giro definido: alli
  // la cadena no puede escalar, solo corregirse en X.
  //
  // OJO con el fallback. Antes, cuando la ficha no cabia, se devolvia
  // `Math.max(maxCx, tipCx)` / `Math.min(minCx, tipCx)`: si la punta YA estaba
  // fuera de la banda, `tipCx` ganaba al tope y la ficha nueva caia EXACTAMENTE
  // encima de la punta (solape total, la "ficha de anclaje encimada" del doble
  // giro). Aqui la punta manda SIEMPRE: la ficha se pega a su borde exterior
  // respetando FICHA_GAP y, si aun asi se sale de la banda, se recorta contra el
  // tope. Es peor salirse un pelo que amontonarse: el recorte es visible como
  // una ficha pegada al borde, el solape es un tablero roto.
  const clampIntoBand = (cx, tipCx, tipVisualW, visualW) => {
    const half = visualW / 2;
    const maxCx = bandRight - half;
    const minCx = bandLeft + half;
    const tipEdgeRight = tipCx + tipVisualW / 2;
    const tipEdgeLeft = tipCx - tipVisualW / 2;
    if (cx + half > bandRight - EDGE_EPSILON) {
      //Avanzar por lo menos hasta el borde exterior de la punta + holgura, y de
      // ahi en adelante recortar contra el tope derecho.
      return Math.min(Math.max(tipEdgeRight + FICHA_GAP + half, tipCx), maxCx);
    }
    if (cx - half < bandLeft + EDGE_EPSILON) {
      return Math.max(Math.min(tipEdgeLeft - FICHA_GAP - half, tipCx), minCx);
    }
    return cx;
  };

  // Ajusta `lineX` de un tramo vertical al interior de la banda. Los dobles
  // se centran sobre la punta, y esa punta puede estar ya en el borde; sin
  // corregir, `lineX` nace fuera de la banda y toda la columna queda pegada al
  // panel lateral.
  //
  // La holgura se calcula SIEMPRE con el ancho del DOBLE acostado (W/2), no con
  // el de la ficha que gira: en UP y DOWN el doble se tumba y ocupa W de ancho
  // dentro de una columna cuyo eje es lineX. Limitar con H/2 dejaba al doble
  // acostado rebasar la banda 21px por lado.
//
// No se admite margen H/2 ni como excepcion: se probo y un doble tumbado
// posterior se salia de la banda (medido: 282 fichas fuera de banda). La forma
  // correcta de no mover el eje es NO dejar que un doble llegue al borde, y eso
// se resuelve adelantando el giro en la fase LEFT (ver `dobleRompeEje`), nunca
// recortando el margen del clamp.
  const clampLineX = (lineX) => {
    const half = W / 2;
    return Math.min(Math.max(lineX, bandLeft + half), bandRight - half);
  };

  safeBoard.forEach((play, index) => {
    let cx, cy, rotation;
    const isDouble = play.tile.left === play.tile.right;

    if (index === 0) {
      rotation = isDouble ? 90 : 0;
      cx = tableWidth / 2;
      const visualW = isDouble ? H : W;
      const visualH = isDouble ? W : H;

      cy = tableHeight / 2 - 7;
      rightState = { phase: 'RIGHT', cx, cy, visualW, visualH, value: play.tile.right, lastWasDouble: isDouble, lineX: null, vCount: 0, forceTurnNext: false };
      leftState = { phase: 'LEFT', cx, cy, visualW, visualH, value: play.tile.left, lastWasDouble: isDouble, lineX: null, vCount: 0, forceTurnNext: false };
    } else {
      if (play.extreme === 'RIGHT') {
        const prevValue = rightState.value;
        if (play.tile.right === rightState.value) {
          rightState.value = play.tile.left;
        } else {
          rightState.value = play.tile.right;
        }
        // Cara de la ficha que debe quedar en contacto con la punta de la mesa.
        const calzaRight = (play.tile.right === prevValue);
        const caraCalzadora = calzaRight ? 'right' : 'left';

        let visualW, visualH;

        if (rightState.phase === 'RIGHT') {
          rotation = isDouble ? 90 : 0;
          visualW = isDouble ? H : W;
          visualH = isDouble ? W : H;

          // FENCE eje X: separación centro a centro = (ancho actual + ancho nuevo)/2
          let test_cx = rightState.cx + rightState.visualW / 2 + visualW / 2 + FICHA_GAP;
          const wouldExceedRight = test_cx + visualW / 2 > bandRight;
          // Regla: Mixta que excede gira de inmediato. Doble se coloca vertical en fila y la siguiente gira obligatoria.
          const mustTurn = rightState.forceTurnNext || (wouldExceedRight && !isDouble);

          if (mustTurn) {
            // GIRO ARRIBA: nace el tramo vertical. Un doble va horizontal (0°), una mixta vertical (90°).
            rightState.phase = 'UP';
            rotation = isDouble ? 0 : 90;
            visualW = isDouble ? W : H;
            visualH = isDouble ? H : W;

            if (rightState.lastWasDouble) {
              cx = rightState.cx;
              cy = rightState.cy - rightState.visualH / 2 - visualH / 2 - FICHA_GAP;
            } else {
              cx = rightState.cx + W / 4;
              cy = rightState.cy - rightState.visualH / 2 - visualH / 2 - FICHA_GAP;
            }
            rightState.lineX = cx;
            rightState.vCount = 1;
            rightState.forceTurnNext = false;
          } else {
            cx = test_cx;
            cy = rightState.cy;
            // Si es doble y se aproxima al tope donde una mixta ya no cabría, la siguiente ficha obligatoriamente gira
            if (isDouble && (cx + visualW / 2 + W > bandRight)) {
              rightState.forceTurnNext = true;
            }
          }
        } else if (rightState.phase === 'UP') {
          const atTop = (rightState.cy - rightState.visualH / 2) < topLimit;
          const debeGirarLeft = rightState.lastWasDouble || (rightState.vCount >= 2 && !isDouble) || (rightState.vCount >= 3) || atTop;

          if (debeGirarLeft) {
            // GIRO IZQUIERDA ALTA: salimos del tramo vertical, ahora horizontal.
            rightState.phase = 'LEFT_HIGH';
            rotation = isDouble ? 90 : 0;
            visualW = isDouble ? H : W;
            visualH = isDouble ? W : H;

            const colLeft = rightState.lineX - rightState.visualW / 2;
            const topEdge = rightState.cy - rightState.visualH / 2;
            cx = colLeft - FICHA_GAP - visualW / 2;
            cy = topEdge + visualH / 2;
          } else {
            // Aún no se completa el tope vertical: seguir subiendo recto (lineX).
            // Un doble en columna vertical va HORIZONTAL (0°) cruzando el eje
            rotation = isDouble ? 0 : 90;
            visualW = isDouble ? W : H;
            visualH = isDouble ? H : W;
            cx = rightState.lineX;
            cy = rightState.cy - rightState.visualH / 2 - visualH / 2 - FICHA_GAP;
            rightState.vCount++;
          }
        } else if (rightState.phase === 'LEFT_HIGH') {
          rotation = isDouble ? 90 : 0;
          visualW = isDouble ? H : W;
          visualH = isDouble ? W : H;

          let test_left_cx = rightState.cx - rightState.visualW / 2 - visualW / 2 - FICHA_GAP;
          // ¿Toca el tope izquierdo?
          const tocaTopeIzq = test_left_cx - visualW / 2 < bandLeft;
          const dobleRompeEjeIzq = isDouble && test_left_cx < bandLeft + W / 2;
          if (tocaTopeIzq || dobleRompeEjeIzq) {
            // GIRO ABAJO en la ESQUINA SUPERIOR IZQUIERDA: la cadena venía en
            // tramo horizontal (LEFT_HIGH) hacia la izquierda y tocó el tope
            // izquierdo. En lugar de desbordarse, nace el tramo vertical de
            // bajada hacia el centro. La ficha del giro cuelga hacia ABAJO
            // (sumando en Y, nunca restando), alineada al borde izquierdo de la
            // punta: escuadra recta hacia abajo, sin volar hacia arriba.
            rightState.phase = 'RIGHT_DOWN';
            rotation = isDouble ? 0 : 90;
            visualW = isDouble ? W : H;
            visualH = isDouble ? H : W;

            let last_x = rightState.cx - rightState.visualW / 2;
            let last_y = rightState.cy - rightState.visualH / 2;
            let new_x, new_y;

            if (rightState.lastWasDouble) {
              // La punta es un DOBLE VERTICAL: la bajada se CENTRA sobre el doble,
              // limitada a la banda para no caer bajo el panel lateral.
              rightState.lineX = clampLineX(rightState.cx);
              cx = rightState.lineX;
              cy = rightState.cy + rightState.visualH / 2 + visualH / 2 + FICHA_GAP;
            } else if (isDouble) {
              // DOBLE que inicia el tramo hacia abajo: acostado (horizontal, 0°),
              // centrado bajo la punta consolidada y dentro de la banda.
              cx = clampLineX(rightState.cx);
              cy = rightState.cy + rightState.visualH / 2 + visualH / 2 + FICHA_GAP;
              rightState.lineX = cx;
            } else {
              // MIXTA horizontal: la nueva vertical cuelga alineada con la parte
              // MÁS A LA IZQUIERDA de la punta (borde izquierdo a borde izquierdo),
              // y baja hacia el centro de la mesa. Su centro se sitúa en el borde
              // izquierdo de la horizontal (last_x) + media ficha (visualW/2).
              new_x = last_x;
              new_y = last_y + H;
              cx = new_x + visualW / 2;
              cy = new_y + visualH / 2;
              rightState.lineX = clampLineX(cx);
              cx = rightState.lineX;
            }
            rightState.vCount = 1;
          } else {
            cx = test_left_cx;
            cy = rightState.cy;
          }
        } else if (rightState.phase === 'RIGHT_DOWN') {
          rotation = isDouble ? 0 : 90;
          visualW = isDouble ? W : H;
          visualH = isDouble ? H : W;

          // FENCE eje Y (tramo bajando hacia el centro): sumamos la altura
          // acumulada. El X SIEMPRE es la línea central del tramo (lineX).
          // Giramos a la derecha cuando ya se apilaron 2 fichas verticales
          // (vCount) O cuando la ficha ya tocó el fondo, para continuar la espiral.
          const atBottom = (rightState.cy + rightState.visualH / 2) > bottomLimit;
          if ((rightState.vCount >= V_POR_TRAMO || atBottom) && !isDouble) {
            // GIRO DERECHA (baja): salimos del tramo vertical, ahora horizontal
            // hacia la derecha por el interior (vuelve a avanzar en X positivo),
            // pegado cara a cara al borde derecho de la punta vertical.
            rightState.phase = 'RIGHT_INNER';
            let last_y = rightState.cy - rightState.visualH / 2;
            if (isDouble) {
              rotation = 90;
              visualW = H;
              visualH = W;
              const colRightDown = rightState.lineX + rightState.visualW / 2;
              cx = colRightDown + visualW / 2;
              cy = last_y + visualH / 2;
            } else {
              // MIXTA: dobla a la derecha saliendo del tramo vertical de bajada.
              // ANCLAJE: el borde inferior de la nueva horizontal debe coincidir
              // con el borde inferior de la última vertical (bottom == bottom),
              // no con su eje medio (evita el desfase hacia arriba).
              rotation = 0;
              visualW = W;
              visualH = H;
              const tipRightDown = rightState.lineX + rightState.visualW / 2;
              cx = tipRightDown + visualW / 2;
              cy = rightState.cy + (rightState.visualH / 2) - (H / 2);
            }
          } else {
            // Aún no se completa el tope vertical (máx 2): seguir bajando recto (lineX).
            rightState.vCount++;
            cx = rightState.lineX;
            cy = rightState.cy + rightState.visualH / 2 + visualH / 2 + FICHA_GAP;
          }
        } else if (rightState.phase === 'RIGHT_INNER') {
          // TRAMO HORIZONTAL INTERIOR (va hacia la derecha, tras bajar por la
          // izquierda): todas las fichas comparten el MISMO eje vertical
          // (cy = state.cy), avanzando solo en X hacia el centro, sin desfase.
          rotation = isDouble ? 90 : 0;
          visualW = isDouble ? H : W;
          visualH = isDouble ? W : H;
          const tipLeft = rightState.cx - rightState.visualW / 2;
          // Fase TERMINAL: no hay giro definido, así que en vez de desbordar la
          // banda la ficha se recorta contra el tope. Con el tablero legal de
          // 28 fichas este recorte no llega a activarse; queda como red de
          // seguridad para mesas estrechas o Fees Chains más largas.
          cx = clampIntoBand(tipLeft + rightState.visualW + visualW / 2 + FICHA_GAP, rightState.cx, rightState.visualW, visualW);
          cy = rightState.cy;
        }

        // Orientación de caras según la fase RESULTANTE de la ficha:
        // la cara que calza (caraCalzadora) debe quedar en el lado de contacto con la mesa.
        let contactFaceR = 'right';
        if (rightState.phase === 'RIGHT' || rightState.phase === 'RIGHT_DOWN' || rightState.phase === 'RIGHT_INNER') {
          contactFaceR = 'left';
        }
        if (!isDouble && (contactFaceR !== caraCalzadora)) rotation += 180;

        rightState.cx = cx;
        rightState.cy = cy;
        rightState.visualW = visualW;
        rightState.visualH = visualH;
        rightState.lastWasDouble = isDouble;
        rightState.lineX = (rightState.phase === 'UP' || rightState.phase === 'RIGHT_DOWN') ? (rightState.lineX ?? cx) : null;

      } else { // LEFT
        const prevValue = leftState.value;
        if (play.tile.left === leftState.value) {
          leftState.value = play.tile.right;
        } else {
          leftState.value = play.tile.left;
        }
        // Cara de la ficha que debe quedar en contacto con la punta de la mesa.
        const calzaLeft = (play.tile.left === prevValue);
        const caraCalzadora = calzaLeft ? 'left' : 'right';

        let visualW, visualH;

        if (leftState.phase === 'LEFT') {
          rotation = isDouble ? 90 : 0;
          visualW = isDouble ? H : W;
          visualH = isDouble ? W : H;

          const pivotDouble = leftState.lastWasDouble;
          let test_cx = leftState.cx - leftState.visualW / 2 - visualW / 2 - FICHA_GAP;
          const wouldExceedLeft = test_cx - visualW / 2 < bandLeft;
          // Regla: Mixta que excede gira de inmediato. Doble se coloca vertical en fila y la siguiente gira obligatoria.
          const mustTurn = leftState.forceTurnNext || (wouldExceedLeft && !isDouble);

          if (mustTurn) {
            // GIRO ABAJO: nace el tramo vertical. Un doble va horizontal (0°), una mixta vertical (90°).
            leftState.phase = 'DOWN';
            rotation = isDouble ? 0 : 90;
            visualW = isDouble ? W : H;
            visualH = isDouble ? H : W;

            if (pivotDouble) {
              cx = leftState.cx;
              cy = leftState.cy + leftState.visualH / 2 + visualH / 2 + FICHA_GAP;
            } else {
              cx = leftState.cx - W / 4;
              cy = leftState.cy + leftState.visualH / 2 + visualH / 2 + FICHA_GAP;
            }
            leftState.lineX = cx;
            leftState.vCount = 1;
            leftState.forceTurnNext = false;
          } else {
            cx = test_cx;
            cy = leftState.cy;
            // Si es doble y se aproxima al tope donde una mixta ya no cabría, la siguiente ficha obligatoriamente gira
            if (isDouble && (cx - visualW / 2 - W < bandLeft)) {
              leftState.forceTurnNext = true;
            }
          }
        } else if (leftState.phase === 'DOWN') {
          const atBottom = (leftState.cy + leftState.visualH / 2) > bottomLimit;
          const debeGirarRight = leftState.lastWasDouble || (leftState.vCount >= 2 && !isDouble) || (leftState.vCount >= 3) || atBottom;

          if (debeGirarRight) {
            // GIRO DERECHA BAJA: salimos del tramo vertical, ahora horizontal.
            leftState.phase = 'RIGHT_LOW';
            rotation = isDouble ? 90 : 0;
            visualW = isDouble ? H : W;
            visualH = isDouble ? W : H;

            const colRight = leftState.lineX + leftState.visualW / 2;
            const bottomEdge = leftState.cy + leftState.visualH / 2;
            cx = colRight + FICHA_GAP + visualW / 2;
            cy = bottomEdge - visualH / 2;
          } else {
            // Sigue bajando en vertical
            // Un doble en columna vertical va HORIZONTAL (0°) cruzando el eje
            rotation = isDouble ? 0 : 90;
            visualW = isDouble ? W : H;
            visualH = isDouble ? H : W;
            cx = leftState.lineX;
            cy = leftState.cy + leftState.visualH / 2 + visualH / 2 + FICHA_GAP;
            leftState.vCount++;
          }
        } else if (leftState.phase === 'RIGHT_LOW') {
          rotation = isDouble ? 90 : 0;
          visualW = isDouble ? H : W;
          visualH = isDouble ? W : H;
          // TRAMO HORIZONTAL INFERIOR (va hacia la derecha): todas las fichas
          // comparten el MISMO eje vertical (cy = state.cy), alineadas en el eje
          // medio de la punta consolidada (sea mixta horizontal, doble acostado o
          // doble de pie). Solo avanza en X, sin desplazarse en Y.
          const tipLeft = leftState.cx - leftState.visualW / 2;
          // Fase TERMINAL: mismo criterio que RIGHT_INNER, se recorta contra el
          // tope en vez de salirse de la banda.
          cx = clampIntoBand(tipLeft + leftState.visualW + visualW / 2 + FICHA_GAP, leftState.cx, leftState.visualW, visualW);
          cy = leftState.cy;
        }

        // Orientación de caras según la fase RESULTANTE de la ficha:
        // la cara que calza (caraCalzadora) debe quedar en el lado de contacto con la mesa.
        let contactFaceL = 'left';
        if (leftState.phase === 'LEFT') contactFaceL = 'right';
        if (!isDouble && (contactFaceL !== caraCalzadora)) rotation += 180;

        leftState.cx = cx;
        leftState.cy = cy;
        leftState.visualW = visualW;
        leftState.visualH = visualH;
        leftState.lastWasDouble = isDouble;
        leftState.lineX = leftState.phase === 'DOWN' ? (leftState.lineX ?? cx) : null;
      }
    }

    renderedTiles.push({
      ...play,
      style: {
        left: `${cx}px`,
        top: `${cy}px`,
        width: `${W}px`,
        height: `${H}px`,
        transform: `translate(-50%, -50%) rotate(${rotation}deg)`
      }
    });
  });

  // Calcular rectángulos interactivos simulando la siguiente jugada.
  // Replica exactamente la lógica de posicionamiento del loop principal para la
  // ficha SELECCIONADA (mixta o doble), de modo que el área refleje cómo quedará la ficha.
  // Comparte bandLeft / bandRight y los mismos clamps: si divergieran, el
  // rectángulo prometería una posición distinta de la que ocupa la ficha al
  // colocarse.
  let interactiveRectangles = [];

  const projectNext = (state, isRightExtreme, isDouble) => {
    let rot, visualW, visualH, cx, cy;
    const phase = state.phase;

    if (phase === 'RIGHT' && isRightExtreme) {
      rot = isDouble ? 90 : 0;
      visualW = isDouble ? H : W;
      visualH = isDouble ? W : H;
      let test_cx = state.cx + state.visualW / 2 + visualW / 2 + FICHA_GAP;
      const wouldExceedRight = test_cx + visualW / 2 > bandRight;
      const mustTurn = state.forceTurnNext || (wouldExceedRight && !isDouble);
      if (mustTurn) {
        // La punta toca el tope derecho: la siguiente gira hacia ARRIBA
        rot = isDouble ? 0 : 90;
        visualW = isDouble ? W : H;
        visualH = isDouble ? H : W;
        if (state.lastWasDouble) {
          cx = state.cx;
          cy = state.cy - state.visualH / 2 - visualH / 2 - FICHA_GAP;
        } else {
          cx = state.cx + W / 4;
          cy = state.cy - state.visualH / 2 - visualH / 2 - FICHA_GAP;
        }
      } else {
        cx = test_cx; cy = state.cy;
      }
    } else if (phase === 'UP' && isRightExtreme) {
      const atTop = (state.cy - state.visualH / 2) < topLimit;
      const debeGirarLeft = state.lastWasDouble || (state.vCount >= 2 && !isDouble) || (state.vCount >= 3) || atTop;
      if (debeGirarLeft) {
        rot = isDouble ? 90 : 0;
        visualW = isDouble ? H : W;
        visualH = isDouble ? W : H;
        const colLeft = state.lineX - state.visualW / 2;
        const topEdge = state.cy - state.visualH / 2;
        cx = colLeft - FICHA_GAP - visualW / 2;
        cy = topEdge + visualH / 2;
      } else {
        rot = isDouble ? 0 : 90;
        visualW = isDouble ? W : H;
        visualH = isDouble ? H : W;
        cx = state.lineX;
        cy = state.cy - state.visualH / 2 - visualH / 2 - FICHA_GAP;
      }
    } else if (phase === 'LEFT_HIGH' && isRightExtreme) {
      rot = isDouble ? 90 : 0;
      visualW = isDouble ? H : W;
      visualH = isDouble ? W : H;
      let test_cx = state.cx - state.visualW / 2 - visualW / 2 - FICHA_GAP;
      const tocaTopeIzq = test_cx - visualW / 2 < bandLeft;
      const dobleRompeEjeIzq = isDouble && test_cx < bandLeft + W / 2;
      if (tocaTopeIzq || dobleRompeEjeIzq) {
        rot = isDouble ? 0 : 90;
        visualW = isDouble ? W : H;
        visualH = isDouble ? H : W;
        let last_x = state.cx - state.visualW / 2;
        let last_y = state.cy - state.visualH / 2;
        if (state.lastWasDouble) {
          cx = clampLineX(state.cx);
          cy = state.cy + state.visualH / 2 + visualH / 2 + FICHA_GAP;
        } else if (isDouble) {
          cx = clampLineX(state.cx);
          cy = state.cy + state.visualH / 2 + visualH / 2 + FICHA_GAP;
        } else {
          cx = last_x + visualW / 2;
          cy = last_y + H + visualH / 2;
          cx = clampLineX(cx);
        }
      } else {
        cx = test_cx; cy = state.cy;
      }
    } else if (phase === 'RIGHT_DOWN' && isRightExtreme) {
      rot = isDouble ? 0 : 90;
      visualW = isDouble ? W : H;
      visualH = isDouble ? H : W;
      const atBottom = (state.cy + state.visualH / 2) > bottomLimit;
      if ((state.vCount >= V_POR_TRAMO || atBottom) && !isDouble) {
        let last_y = state.cy - state.visualH / 2;
        if (isDouble) {
          rot = 90; visualW = H; visualH = W;
          const colRightDown = state.lineX + state.visualW / 2;
          cx = colRightDown + visualW / 2;
          cy = last_y + visualH / 2;
        } else {
          rot = 0; visualW = W; visualH = H;
          const tipRightDown = state.lineX + state.visualW / 2;
          cx = tipRightDown + visualW / 2;
          cy = state.cy + (state.visualH / 2) - (H / 2);
        }
      } else {
        let test_cy = state.cy + state.visualH / 2 + visualH / 2 + FICHA_GAP;
        cx = state.lineX; cy = test_cy;
        if (isDouble) { rot = 0; visualW = W; visualH = H; }
        else { rot = 90; visualW = H; visualH = W; }
      }
    } else if (phase === 'RIGHT_INNER' && isRightExtreme) {
      rot = isDouble ? 90 : 0;
      visualW = isDouble ? H : W;
      visualH = isDouble ? W : H;
      const tipLeft = state.cx - state.visualW / 2;
      cx = clampIntoBand(tipLeft + state.visualW + visualW / 2 + FICHA_GAP, state.cx, state.visualW, visualW);
      cy = state.cy;
    } else if (phase === 'LEFT' && !isRightExtreme) {
      rot = isDouble ? 90 : 0;
      visualW = isDouble ? H : W;
      visualH = isDouble ? W : H;
      let test_cx = state.cx - state.visualW / 2 - visualW / 2 - FICHA_GAP;
      const wouldExceedLeft = test_cx - visualW / 2 < bandLeft;
      const mustTurn = state.forceTurnNext || (wouldExceedLeft && !isDouble);
      if (mustTurn) {
        // Gira hacia ABAJO
        rot = isDouble ? 0 : 90;
        visualW = isDouble ? W : H;
        visualH = isDouble ? H : W;
        if (state.lastWasDouble) {
          cx = state.cx;
          cy = state.cy + state.visualH / 2 + visualH / 2 + FICHA_GAP;
        } else {
          cx = state.cx - W / 4;
          cy = state.cy + state.visualH / 2 + visualH / 2 + FICHA_GAP;
        }
      } else {
        cx = test_cx; cy = state.cy;
      }
    } else if (phase === 'DOWN' && !isRightExtreme) {
      const atBottom = (state.cy + state.visualH / 2) > bottomLimit;
      const debeGirarRight = state.lastWasDouble || (state.vCount >= 2 && !isDouble) || (state.vCount >= 3) || atBottom;
      if (debeGirarRight) {
        rot = isDouble ? 90 : 0;
        visualW = isDouble ? H : W;
        visualH = isDouble ? W : H;
        const colRight = state.lineX + state.visualW / 2;
        const bottomEdge = state.cy + state.visualH / 2;
        cx = colRight + FICHA_GAP + visualW / 2;
        cy = bottomEdge - visualH / 2;
      } else {
        rot = isDouble ? 0 : 90;
        visualW = isDouble ? W : H;
        visualH = isDouble ? H : W;
        cx = state.lineX;
        cy = state.cy + state.visualH / 2 + visualH / 2 + FICHA_GAP;
      }
    } else if (phase === 'RIGHT_LOW' && !isRightExtreme) {
      rot = isDouble ? 90 : 0;
      visualW = isDouble ? H : W;
      visualH = isDouble ? W : H;
      // TRAMO HORIZONTAL INFERIOR (va hacia la derecha): el rectángulo se pega
      // cara a cara al EXTREMO DERECHO de la última ficha consolidada, avanzando
      // UN solo ancho 'W' sin saltos ni huecos, manteniendo la misma altura (Y).
      // Mismo clamp que el loop: la vista previa no puede salirse de la banda.
      const rightEdge = state.cx + state.visualW / 2;
      cx = clampIntoBand(rightEdge + visualW / 2 + FICHA_GAP, state.cx, state.visualW, visualW);
      cy = state.cy;
    }

    return { cx, cy, rot };
  };

  const selectedIsDouble = selectedTile ? selectedTile.left === selectedTile.right : false;

  // REGLA DE VALIDEZ POR EXTREMO: una ficha solo puede jugarse en un extremo si tiene
  // contacto cara a cara con el número libre de ese extremo (leftState.value/rightState.value)
  // y NO coloca un doble pegado a otro doble.
  const matchesFace = (tile, value) => tile.left === value || tile.right === value;
  const canPlayExtreme = (extreme) => {
    if (!selectedTile) return false;
    const freeValue = extreme === 'LEFT' ? leftState.value : rightState.value;
    if (!matchesFace(selectedTile, freeValue)) return false;
    // Prohibido doble pegado a otro doble.
    const lastWasDouble = extreme === 'LEFT' ? leftState.lastWasDouble : rightState.lastWasDouble;
    if (selectedIsDouble && lastWasDouble) return false;
    return true;
  };

  const pushRect = (extreme, rect) => {
    if (!canPlayExtreme(extreme)) return;
    interactiveRectangles.push({
      extreme,
      style: {
        left: `${rect.cx}px`,
        top: `${rect.cy}px`,
        width: `${W}px`,
        height: `${H}px`,
        transform: `translate(-50%, -50%) rotate(${rect.rot}deg)`
      }
    });
  };

  pushRect('LEFT', projectNext(leftState, false, selectedIsDouble));
  pushRect('RIGHT', projectNext(rightState, true, selectedIsDouble));

  return { renderedTiles, interactiveRectangles };
};
