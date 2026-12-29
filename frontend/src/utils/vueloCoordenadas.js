// ============================================================
// SISTEMA ÚNICO DE COORDENADAS PARA VUELO DE FICHA
// Proyecta origen (atril / ficha en PlayerHand.jsx) y destino
// (slot proyectado en Table.jsx, afectado por pan/zoom y
// mobileFitStyle) al espacio lógico 1440×820 de .responsive-stage,
// compensando --k y rotacionDeg (0°, 90°, -90°).
// ============================================================

export const TILE_BASE_W = 84;
export const TILE_BASE_H = 42;
export const DESIGN_W_FALLBACK = 1440;
export const DESIGN_H_FALLBACK = 820;

const MAX_CONTENEDORES_ATRIL = 4;
const MAX_SLOTS_POR_ATRIL = 7;

// ============================================================
// FUNCIONES PURAS (sin acceso al DOM)
// ============================================================

export function claveFicha(tile) {
  if (!tile || !Number.isInteger(tile.left) || !Number.isInteger(tile.right)) {
    return null;
  }
  return `${tile.left}-${tile.right}`;
}

export function claveFichaCanonica(tile) {
  if (!tile || !Number.isInteger(tile.left) || !Number.isInteger(tile.right)) {
    return null;
  }
  const menor = Math.min(tile.left, tile.right);
  const mayor = Math.max(tile.left, tile.right);
  return `${menor}-${mayor}`;
}

export function extraerRotacionDeg(transformStr) {
  if (typeof transformStr !== 'string' || !transformStr || transformStr === 'none') {
    return 0;
  }

  const rotateMatch = transformStr.match(/rotate\(\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*deg\s*\)/i);
  if (rotateMatch) {
    const deg = parseFloat(rotateMatch[1]);
    return Number.isFinite(deg) ? deg : 0;
  }

  const matrixMatch = transformStr.match(/matrix\(\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*,\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*,/i);
  if (matrixMatch) {
    const a = parseFloat(matrixMatch[1]);
    const b = parseFloat(matrixMatch[2]);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      return (Math.atan2(b, a) * 180) / Math.PI;
    }
  }

  return 0;
}

export function parsearTransformEscalaYTraslacion(transformStr) {
  const defecto = { tx: 0, ty: 0, scale: 1 };
  if (typeof transformStr !== 'string' || !transformStr || transformStr === 'none') {
    return defecto;
  }

  let tx = 0;
  let ty = 0;
  let scale = 1;

  const translateMatch = transformStr.match(
    /translate\(\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(?:px)?\s*(?:,\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(?:px)?\s*)?\)/i
  );
  if (translateMatch) {
    const parsedX = parseFloat(translateMatch[1]);
    const parsedY = translateMatch[2] !== undefined ? parseFloat(translateMatch[2]) : 0;
    if (Number.isFinite(parsedX)) tx = parsedX;
    if (Number.isFinite(parsedY)) ty = parsedY;
  }

  const scaleMatch = transformStr.match(
    /scale\(\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(?:\s*,\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)?\s*\)/i
  );
  if (scaleMatch) {
    const parsedScale = parseFloat(scaleMatch[1]);
    if (Number.isFinite(parsedScale) && parsedScale > 0) scale = parsedScale;
  }

  return { tx, ty, scale };
}

export function normalizarAnguloCorto(desdeDeg, hastaDeg) {
  const inicio = Number.isFinite(desdeDeg) ? desdeDeg : 0;
  const fin = Number.isFinite(hastaDeg) ? hastaDeg : 0;

  let diff = (fin - inicio) % 360;
  if (diff <= -180) diff += 360;
  if (diff > 180) diff -= 360;

  return inicio + diff;
}

export function viewportAPuntoLogico(vx, vy, stageMetricas) {
  const centerX = Number.isFinite(stageMetricas?.centerX) ? stageMetricas.centerX : 0;
  const centerY = Number.isFinite(stageMetricas?.centerY) ? stageMetricas.centerY : 0;
  const stageW = Number.isFinite(stageMetricas?.stageW) && stageMetricas.stageW > 0
    ? stageMetricas.stageW
    : DESIGN_W_FALLBACK;
  const stageH = Number.isFinite(stageMetricas?.stageH) && stageMetricas.stageH > 0
    ? stageMetricas.stageH
    : DESIGN_H_FALLBACK;
  const factorK = Number.isFinite(stageMetricas?.k) && stageMetricas.k > 0
    ? stageMetricas.k
    : 1;
  const rotacionDeg = Number.isFinite(stageMetricas?.rotacionDeg)
    ? stageMetricas.rotacionDeg
    : 0;

  const dvx = vx - centerX;
  const dvy = vy - centerY;
  const rad = -(rotacionDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const dxL = (dvx * cos - dvy * sin) / factorK;
  const dyL = (dvx * sin + dvy * cos) / factorK;

  return {
    x: stageW / 2 + dxL,
    y: stageH / 2 + dyL,
  };
}

export function rectViewportALogico(rect, stageMetricas) {
  if (!rect) return null;

  const factorK = Number.isFinite(stageMetricas?.k) && stageMetricas.k > 0
    ? stageMetricas.k
    : 1;
  const rotacionDeg = Number.isFinite(stageMetricas?.rotacionDeg)
    ? stageMetricas.rotacionDeg
    : 0;

  const centerVx = rect.left + rect.width / 2;
  const centerVy = rect.top + rect.height / 2;
  const centroLogico = viewportAPuntoLogico(centerVx, centerVy, stageMetricas);

  const anguloMod = Math.abs(Math.round(rotacionDeg) % 180);
  const intercambiarEjes = anguloMod === 90;

  const width = (intercambiarEjes ? rect.height : rect.width) / factorK;
  const height = (intercambiarEjes ? rect.width : rect.height) / factorK;

  return {
    x: centroLogico.x,
    y: centroLogico.y,
    width,
    height,
  };
}

export function calcularDestinoLogicoEnStage({
  containerLogico,
  mesaSize,
  tileStyle,
  panOffset,
  currentZoom,
  mobileFitStyle,
}) {
  if (!containerLogico || !tileStyle) return null;

  const tableW = Number.isFinite(mesaSize?.width) && mesaSize.width > 0 ? mesaSize.width : 0;
  const tableH = Number.isFinite(mesaSize?.height) && mesaSize.height > 0 ? mesaSize.height : 0;
  if (!tableW || !tableH) return null;

  const tileCx = parseFloat(tileStyle.left);
  const tileCy = parseFloat(tileStyle.top);
  if (!Number.isFinite(tileCx) || !Number.isFinite(tileCy)) return null;

  const tileW = parseFloat(tileStyle.width) || TILE_BASE_W;
  const tileH = parseFloat(tileStyle.height) || TILE_BASE_H;
  const rotationDeg = extraerRotacionDeg(tileStyle.transform);

  const fit = parsearTransformEscalaYTraslacion(mobileFitStyle?.transform);
  const zoom = Number.isFinite(currentZoom) && currentZoom > 0 ? currentZoom : 1;
  const panX = Number.isFinite(panOffset?.x) ? panOffset.x : 0;
  const panY = Number.isFinite(panOffset?.y) ? panOffset.y : 0;

  const dx0 = tileCx - tableW / 2;
  const dy0 = tileCy - tableH / 2;

  const dx1 = dx0 * fit.scale + fit.tx;
  const dy1 = dy0 * fit.scale + fit.ty;

  const dx2 = dx1 * zoom + panX;
  const dy2 = dy1 * zoom + panY;

  return {
    x: containerLogico.x + dx2,
    y: containerLogico.y + dy2,
    width: tileW,
    height: tileH,
    scale: fit.scale * zoom,
    rotationDeg,
  };
}

// ============================================================
// HELPERS DE LECTURA DOM (solo lectura sobre .responsive-stage)
// ============================================================

export function obtenerElementoStage(referenciaEl = null) {
  if (referenciaEl && typeof referenciaEl.closest === 'function') {
    const stageCercano = referenciaEl.closest('.responsive-stage');
    if (stageCercano) return stageCercano;
  }
  if (typeof document === 'undefined') return null;
  return document.querySelector('.responsive-stage');
}

export function obtenerMetricasStage(stageEl, overrides = {}) {
  if (!stageEl || typeof stageEl.getBoundingClientRect !== 'function') {
    return null;
  }

  const rect = stageEl.getBoundingClientRect();
  const stageW = stageEl.offsetWidth || DESIGN_W_FALLBACK;
  const stageH = stageEl.offsetHeight || DESIGN_H_FALLBACK;

  let k = Number.isFinite(overrides.k) && overrides.k > 0 ? overrides.k : NaN;
  if (!Number.isFinite(k)) {
    const cssVarK = parseFloat(stageEl.style?.getPropertyValue?.('--k'));
    if (Number.isFinite(cssVarK) && cssVarK > 0) {
      k = cssVarK;
    } else if (typeof window !== 'undefined' && window.getComputedStyle) {
      const computedK = parseFloat(window.getComputedStyle(stageEl).getPropertyValue('--k'));
      k = Number.isFinite(computedK) && computedK > 0 ? computedK : 1;
    } else {
      k = 1;
    }
  }

  let rotacionDeg = Number.isFinite(overrides.rotacionDeg) ? overrides.rotacionDeg : NaN;
  if (!Number.isFinite(rotacionDeg)) {
    const inlineTransform = stageEl.style?.transform || '';
    if (inlineTransform) {
      rotacionDeg = extraerRotacionDeg(inlineTransform);
    } else if (typeof window !== 'undefined' && window.getComputedStyle) {
      rotacionDeg = extraerRotacionDeg(window.getComputedStyle(stageEl).transform);
    } else {
      rotacionDeg = 0;
    }
  }

  return {
    centerX: rect.left + rect.width / 2,
    centerY: rect.top + rect.height / 2,
    stageW,
    stageH,
    k,
    rotacionDeg,
  };
}

export function medirSlotFichaEnStage(slotEl, stageMetricas) {
  if (!slotEl || !stageMetricas || typeof slotEl.getBoundingClientRect !== 'function') {
    return null;
  }

  const rect = slotEl.getBoundingClientRect();
  if (!rect || rect.width <= 0 || rect.height <= 0) return null;

  const logico = rectViewportALogico(rect, stageMetricas);
  if (!logico) return null;

  const esVertical = logico.height > logico.width;
  const dimensionMayor = Math.max(logico.width, logico.height);
  const scale = dimensionMayor > 0 ? dimensionMayor / TILE_BASE_W : 1;

  return {
    x: logico.x,
    y: logico.y,
    width: TILE_BASE_W,
    height: TILE_BASE_H,
    scale,
    rotationDeg: esVertical ? 90 : 0,
    modo: 'slot',
  };
}

function buscarContenedorPorPlayerId(stageEl, playerId) {
  if (!stageEl || playerId === null || playerId === undefined) return null;
  const targetId = String(playerId);
  const contenedores = stageEl.querySelectorAll('.tiles-container[data-player-id]');
  const limite = Math.min(contenedores.length, MAX_CONTENEDORES_ATRIL * 2);

  for (let i = 0; i < limite; i += 1) {
    const el = contenedores[i];
    if (el.getAttribute('data-player-id') === targetId) {
      return el;
    }
  }

  return null;
}

function coincideClaveTile(valorAtributo, keyDirecta, keyCanonica) {
  if (!valorAtributo) return false;
  if (keyDirecta && valorAtributo === keyDirecta) return true;
  if (keyCanonica) {
    const partes = valorAtributo.split('-');
    if (partes.length === 2) {
      const a = Number(partes[0]);
      const b = Number(partes[1]);
      if (Number.isInteger(a) && Number.isInteger(b)) {
        const canonicaAttr = `${Math.min(a, b)}-${Math.max(a, b)}`;
        return canonicaAttr === keyCanonica;
      }
    }
  }
  return false;
}

function buscarSlotPorTile(raizEl, keyDirecta, keyCanonica) {
  if (!raizEl || (!keyDirecta && !keyCanonica)) return null;
  const slots = raizEl.querySelectorAll('[data-tile-key]');
  const limite = Math.min(slots.length, MAX_CONTENEDORES_ATRIL * MAX_SLOTS_POR_ATRIL * 2);

  for (let i = 0; i < limite; i += 1) {
    const slot = slots[i];
    if (coincideClaveTile(slot.getAttribute('data-tile-key'), keyDirecta, keyCanonica)) {
      return slot;
    }
  }

  return null;
}

export function capturarOrigenFichaVisible(stageEl, playerId, tile, stageMetricas) {
  if (!stageEl || !tile) return null;
  const metricas = stageMetricas || obtenerMetricasStage(stageEl);
  if (!metricas) return null;

  const keyDirecta = claveFicha(tile);
  const keyCanonica = claveFichaCanonica(tile);
  if (!keyDirecta && !keyCanonica) return null;

  let slotEl = null;

  if (playerId !== null && playerId !== undefined) {
    const contenedor = buscarContenedorPorPlayerId(stageEl, playerId);
    if (contenedor) {
      slotEl = buscarSlotPorTile(contenedor, keyDirecta, keyCanonica);
    }
  } else {
    const seleccionado = stageEl.querySelector('.hand-tile-wrapper.is-selected[data-tile-key]');
    if (
      seleccionado &&
      coincideClaveTile(seleccionado.getAttribute('data-tile-key'), keyDirecta, keyCanonica)
    ) {
      slotEl = seleccionado;
    } else {
      slotEl = buscarSlotPorTile(stageEl, keyDirecta, keyCanonica);
    }
  }

  if (!slotEl) return null;
  return medirSlotFichaEnStage(slotEl, metricas);
}

export function capturarOrigenContenedorJugador(stageEl, playerId, stageMetricas) {
  if (!stageEl || playerId === null || playerId === undefined) return null;
  const metricas = stageMetricas || obtenerMetricasStage(stageEl);
  if (!metricas) return null;

  const contenedor = buscarContenedorPorPlayerId(stageEl, playerId);
  if (!contenedor || typeof contenedor.getBoundingClientRect !== 'function') return null;

  const rect = contenedor.getBoundingClientRect();
  if (!rect || rect.width <= 0 || rect.height <= 0) return null;

  const logico = rectViewportALogico(rect, metricas);
  if (!logico) return null;

  const handEl = contenedor.closest('.player-hand');
  const esRivalCompacto = Boolean(handEl && handEl.classList.contains('rival-compacto-movil'));
  const esLateral = contenedor.classList.contains('left') || contenedor.classList.contains('right');

  // En rival compacto móvil, top/bottom son horizontales y left/right son verticales;
  // en tamaño estándar, top/bottom están rotados 90° (verticales) y left/right 0° (horizontales).
  const rotationDeg = esRivalCompacto
    ? (esLateral ? 90 : 0)
    : (esLateral ? 0 : 90);

  let scale = esRivalCompacto ? 46 / TILE_BASE_W : 1;

  // Toma solo las dimensiones del primer wrapper genérico (sin leer data-tile-key
  // ni revelar qué posición interna ocupaba la ficha en la mano oculta),
  // compensando transforms CSS activos (ej. scale(0.7) en móvil o scale(1.02) en turno).
  const primerWrapper = contenedor.querySelector('.hand-tile-wrapper');
  if (primerWrapper) {
    let escalaMedida = false;
    if (typeof primerWrapper.getBoundingClientRect === 'function') {
      const wrapperRect = primerWrapper.getBoundingClientRect();
      if (wrapperRect && wrapperRect.width > 0 && wrapperRect.height > 0) {
        const wrapperLogico = rectViewportALogico(wrapperRect, metricas);
        const mayorLogico = Math.max(
          Number.isFinite(wrapperLogico?.width) ? wrapperLogico.width : 0,
          Number.isFinite(wrapperLogico?.height) ? wrapperLogico.height : 0
        );
        if (mayorLogico > 0) {
          scale = mayorLogico / TILE_BASE_W;
          escalaMedida = true;
        }
      }
    }

    if (!escalaMedida) {
      const wrapperW = parseFloat(primerWrapper.style?.width);
      const wrapperH = parseFloat(primerWrapper.style?.height);
      const mayorBase = Math.max(
        Number.isFinite(wrapperW) ? wrapperW : 0,
        Number.isFinite(wrapperH) ? wrapperH : 0
      );
      if (mayorBase > 0) {
        scale = mayorBase / TILE_BASE_W;
      }
    }
  }

  return {
    x: logico.x,
    y: logico.y,
    width: TILE_BASE_W,
    height: TILE_BASE_H,
    scale,
    rotationDeg,
    modo: 'contenedor',
  };
}

export function capturarMapaOrigenesVisibles(stageEl, stageMetricas) {
  const mapa = new Map();
  if (!stageEl) return mapa;
  const metricas = stageMetricas || obtenerMetricasStage(stageEl);
  if (!metricas) return mapa;

  const contenedores = stageEl.querySelectorAll('.tiles-container[data-player-id]');
  const maxContenedores = Math.min(contenedores.length, MAX_CONTENEDORES_ATRIL);

  for (let i = 0; i < maxContenedores; i += 1) {
    const contenedor = contenedores[i];
    const playerId = contenedor.getAttribute('data-player-id');
    if (!playerId) continue;

    const slots = contenedor.querySelectorAll('[data-tile-key]');
    const maxSlots = Math.min(slots.length, MAX_SLOTS_POR_ATRIL);

    for (let j = 0; j < maxSlots; j += 1) {
      const slot = slots[j];
      const attrKey = slot.getAttribute('data-tile-key');
      if (!attrKey) continue;

      const origen = medirSlotFichaEnStage(slot, metricas);
      if (!origen) continue;

      mapa.set(`${playerId}|${attrKey}`, origen);

      const partes = attrKey.split('-');
      if (partes.length === 2) {
        const a = Number(partes[0]);
        const b = Number(partes[1]);
        if (Number.isInteger(a) && Number.isInteger(b)) {
          const canonica = `${Math.min(a, b)}-${Math.max(a, b)}`;
          if (canonica !== attrKey) {
            mapa.set(`${playerId}|${canonica}`, origen);
          }
        }
      }
    }
  }

  return mapa;
}

export function calcularDestinoFichaEnStage({
  stageEl,
  containerEl,
  mesaSize,
  tileStyle,
  panOffset,
  currentZoom,
  mobileFitStyle,
  k,
  rotacionDeg,
}) {
  if (!stageEl || !containerEl || typeof containerEl.getBoundingClientRect !== 'function') {
    return null;
  }

  const stageMetricas = obtenerMetricasStage(stageEl, { k, rotacionDeg });
  if (!stageMetricas) return null;

  const containerLogico = rectViewportALogico(containerEl.getBoundingClientRect(), stageMetricas);
  if (!containerLogico) return null;

  return calcularDestinoLogicoEnStage({
    containerLogico,
    mesaSize,
    tileStyle,
    panOffset,
    currentZoom,
    mobileFitStyle,
  });
}
