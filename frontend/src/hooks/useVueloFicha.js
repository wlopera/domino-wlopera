import { useCallback, useEffect, useRef, useState } from 'react';
import {
  claveFicha,
  claveFichaCanonica,
  normalizarAnguloCorto,
  obtenerElementoStage,
  obtenerMetricasStage,
  capturarOrigenFichaVisible,
  capturarOrigenContenedorJugador,
  capturarMapaOrigenesVisibles,
  calcularDestinoFichaEnStage,
} from '../utils/vueloCoordenadas';

// ============================================================
// MOTOR DE VUELO DE FICHA EN MESA
// - Pipeline único confirmado por estado (board.length === prev + 1).
// - Bus ligero de eventos de aterrizaje para coordinar audio sin
//   acoplar directamente useSonidosJuego.js con Table.jsx.
// - Cancelación instantánea ante interrupciones y timeout de respaldo.
// ============================================================

export const DURACION_VUELO_MS = 1100;
export const TIMEOUT_RESPALDO_VUELO_MS = 1400;
export const TTL_ORIGEN_HUMANO_MS = 5000;
export const UMBRAL_PAN_BRUSCO_PX = 8;

const ESTADO_IDLE = Object.freeze({
  fase: 'idle',
  vuelo: null,
  indiceOculto: null,
});

// Registro ligero a nivel de módulo (sin estado de red ni dependencias de contexto)
const listenersVuelo = new Set();
let origenHumanoPendiente = null;
let secuenciaVueloId = 0;
let vuelosActivosGlobales = 0;
let motoresVueloMontados = 0;

function emitirEventoVuelo(evento) {
  listenersVuelo.forEach((listener) => {
    try {
      listener(evento);
    } catch {
      // Un suscriptor externo nunca debe romper el ciclo de vida del vuelo.
    }
  });
}

function esMismaFicha(a, b) {
  if (!a || !b) return false;
  const ca = claveFichaCanonica(a);
  const cb = claveFichaCanonica(b);
  return Boolean(ca && cb && ca === cb);
}

function buscarEnMapaOrigenes(mapa, playerId, tile) {
  if (!mapa || !playerId || !tile) return null;
  const directa = claveFicha(tile);
  if (directa && mapa.has(`${playerId}|${directa}`)) {
    return mapa.get(`${playerId}|${directa}`);
  }
  const canonica = claveFichaCanonica(tile);
  if (canonica && mapa.has(`${playerId}|${canonica}`)) {
    return mapa.get(`${playerId}|${canonica}`);
  }
  return null;
}

export function prefiereMovimientoReducido() {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  try {
    return Boolean(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  } catch {
    return false;
  }
}

export function registrarOrigenVueloHumano({
  tile,
  playerId = null,
  extreme = null,
  stageEl = null,
  k,
  rotacionDeg,
} = {}) {
  if (!tile) {
    origenHumanoPendiente = null;
    return null;
  }

  const stage = obtenerElementoStage(stageEl);
  if (!stage) {
    origenHumanoPendiente = null;
    return null;
  }

  const metricas = obtenerMetricasStage(stage, { k, rotacionDeg });
  if (!metricas) {
    origenHumanoPendiente = null;
    return null;
  }

  // En clic humano la ficha siempre es visible; si no apareciera el slot exacto,
  // se usa el centro del contenedor del jugador como respaldo.
  const origen =
    capturarOrigenFichaVisible(stage, playerId, tile, metricas) ||
    (playerId !== null && playerId !== undefined
      ? capturarOrigenContenedorJugador(stage, playerId, metricas)
      : null);

  if (!origen) {
    origenHumanoPendiente = null;
    return null;
  }

  origenHumanoPendiente = {
    tile: { left: tile.left, right: tile.right },
    playerId: playerId !== null && playerId !== undefined ? String(playerId) : null,
    extreme: extreme || null,
    origen,
    timestamp: Date.now(),
  };

  return origenHumanoPendiente;
}

export function limpiarOrigenVueloHumano() {
  origenHumanoPendiente = null;
}

export function suscribirEventosVuelo(listener) {
  if (typeof listener !== 'function') return () => {};
  listenersVuelo.add(listener);
  return () => {
    listenersVuelo.delete(listener);
  };
}

export function hayVueloFichaActivo() {
  return vuelosActivosGlobales > 0;
}

export function hayMotorVueloMontado() {
  return motoresVueloMontados > 0;
}

export default function useVueloFicha({
  gameState = null,
  layout = null,
  containerRef = null,
  mesaSize = null,
  panOffset = null,
  currentZoom = 1,
  isZoomed = false,
  isPanning = false,
  mobileFitStyle = null,
  k,
  rotacionDeg = 0,
  paused = false,
  barajandoActivo = false,
  modalBloqueanteAbierta = false,
  showBots = false,
  onLimpiarSeleccion = null,
} = {}) {
  const [vueloEstado, setVueloEstado] = useState(ESTADO_IDLE);
  const vueloEstadoRef = useRef(ESTADO_IDLE);
  const mapaOrigenesVisiblesRef = useRef(new Map());

  const prevBoardLenRef = useRef(Array.isArray(gameState?.board) ? gameState.board.length : 0);
  const prevRondaRef = useRef(gameState?.roundNumber ?? null);
  const timerRespaldoRef = useRef(null);
  const timerNominalRef = useRef(null);
  const vueloGlobalRegistradoRef = useRef(false);

  const prevZoomRef = useRef({ isZoomed: Boolean(isZoomed), currentZoom });
  const prevPanRef = useRef({ x: panOffset?.x ?? 0, y: panOffset?.y ?? 0 });
  const prevStageRef = useRef({ k, rotacionDeg });

  const onLimpiarSeleccionRef = useRef(onLimpiarSeleccion);
  useEffect(() => {
    onLimpiarSeleccionRef.current = onLimpiarSeleccion;
  }, [onLimpiarSeleccion]);

  const actualizarEstado = useCallback((siguiente) => {
    vueloEstadoRef.current = siguiente;
    setVueloEstado(siguiente);
  }, []);

  const limpiarTimers = useCallback(() => {
    if (timerRespaldoRef.current !== null) {
      clearTimeout(timerRespaldoRef.current);
      timerRespaldoRef.current = null;
    }
    if (timerNominalRef.current !== null) {
      clearTimeout(timerNominalRef.current);
      timerNominalRef.current = null;
    }
  }, []);

  const liberarContadorGlobal = useCallback(() => {
    if (vueloGlobalRegistradoRef.current) {
      vueloGlobalRegistradoRef.current = false;
      vuelosActivosGlobales = Math.max(0, vuelosActivosGlobales - 1);
    }
  }, []);

  const finalizarVuelo = useCallback((vueloId, { interrumpido = false, motivo = 'fin', silencioso = false } = {}) => {
    const actual = vueloEstadoRef.current;
    if (actual.fase === 'idle') return false;
    if (vueloId !== undefined && vueloId !== null && actual.vuelo?.id !== vueloId) {
      return false;
    }

    limpiarTimers();
    liberarContadorGlobal();
    const infoVuelo = actual.vuelo;
    actualizarEstado(ESTADO_IDLE);

    if (infoVuelo) {
      if (silencioso) {
        emitirEventoVuelo({
          tipo: 'cancelado_silencioso',
          vueloId: infoVuelo.id,
          boardLength: infoVuelo.boardLength,
          motivo,
        });
      } else {
        emitirEventoVuelo({
          tipo: 'aterrizaje',
          vueloId: infoVuelo.id,
          boardLength: infoVuelo.boardLength,
          tile: infoVuelo.tile,
          playedBy: infoVuelo.playedBy,
          interrumpido,
          motivo,
        });
      }
    }

    return true;
  }, [actualizarEstado, liberarContadorGlobal, limpiarTimers]);

  const completarVuelo = useCallback((vueloId) => {
    finalizarVuelo(vueloId, { interrumpido: false, motivo: 'animacion-completada', silencioso: false });
  }, [finalizarVuelo]);

  const cancelarVuelo = useCallback((motivo = 'cancelado', { silencioso = false, limpiarSeleccion = false } = {}) => {
    limpiarOrigenVueloHumano();
    const cerrado = finalizarVuelo(undefined, { interrumpido: true, motivo, silencioso });
    if (limpiarSeleccion && typeof onLimpiarSeleccionRef.current === 'function') {
      onLimpiarSeleccionRef.current();
    }
    return cerrado;
  }, [finalizarVuelo]);

  // Registro de motores montados y limpieza estricta al desmontar
  useEffect(() => {
    motoresVueloMontados += 1;
    return () => {
      motoresVueloMontados = Math.max(0, motoresVueloMontados - 1);
      limpiarTimers();
      liberarContadorGlobal();
      vueloEstadoRef.current = ESTADO_IDLE;
    };
  }, [liberarContadorGlobal, limpiarTimers]);

  // Disparo principal confirmado por estado (delta === 1)
  useEffect(() => {
    if (!gameState) {
      prevBoardLenRef.current = 0;
      prevRondaRef.current = null;
      if (vueloEstadoRef.current.fase !== 'idle') {
        cancelarVuelo('sin-estado', { silencioso: true });
      } else {
        limpiarOrigenVueloHumano();
      }
      return;
    }

    const board = Array.isArray(gameState.board) ? gameState.board : [];
    const boardLen = board.length;
    const ronda = gameState.roundNumber ?? null;
    const prevLen = prevBoardLenRef.current;
    const prevRonda = prevRondaRef.current;

    prevBoardLenRef.current = boardLen;
    prevRondaRef.current = ronda;

    // Cambio de ronda: cancelación silenciosa sin animación ni audio de golpe
    if (prevRonda !== null && ronda !== null && ronda !== prevRonda) {
      cancelarVuelo('cambio-ronda', { silencioso: true });
      return;
    }

    const delta = boardLen - prevLen;
    if (delta === 0) return;

    // Cualquier salto distinto de +1 (Undo, reconexión, carga/importación, reset): silencio total
    if (delta !== 1) {
      cancelarVuelo('salto-no-unitario', { silencioso: true });
      return;
    }

    const jugada = board[boardLen - 1];
    const tile = jugada?.tile || null;
    const playedBy = jugada?.playedBy ?? null;
    const extreme = jugada?.extreme ?? null;

    if (!tile || !Number.isInteger(tile.left) || !Number.isInteger(tile.right)) {
      limpiarOrigenVueloHumano();
      emitirEventoVuelo({
        tipo: 'omitido',
        boardLength: boardLen,
        tile,
        playedBy,
        motivo: 'ficha-invalida',
      });
      return;
    }

    // Jugada consecutiva mientras otro vuelo seguía en curso (velocidad alta):
    // se completa al instante el previo y la nueva se omite con sonido inmediato.
    if (vueloEstadoRef.current.fase !== 'idle') {
      finalizarVuelo(undefined, { interrumpido: true, motivo: 'jugada-solapada', silencioso: false });
      limpiarOrigenVueloHumano();
      emitirEventoVuelo({
        tipo: 'omitido',
        boardLength: boardLen,
        tile,
        playedBy,
        motivo: 'jugada-solapada',
      });
      return;
    }

    const estadoBloqueado = Boolean(
      paused ||
      gameState.paused ||
      barajandoActivo ||
      gameState.barajando ||
      gameState.gameOver ||
      modalBloqueanteAbierta
    );

    if (estadoBloqueado) {
      limpiarOrigenVueloHumano();
      emitirEventoVuelo({
        tipo: 'omitido',
        boardLength: boardLen,
        tile,
        playedBy,
        motivo: 'estado-bloqueado',
      });
      return;
    }

    if (prefiereMovimientoReducido()) {
      limpiarOrigenVueloHumano();
      emitirEventoVuelo({
        tipo: 'omitido',
        boardLength: boardLen,
        tile,
        playedBy,
        motivo: 'reduced-motion',
      });
      return;
    }

    const stageEl = obtenerElementoStage(containerRef?.current);
    const metricas = stageEl ? obtenerMetricasStage(stageEl, { k, rotacionDeg }) : null;

    // Resolución de origen en 3 niveles:
    // 1. Origen humano registrado en clic 2 (o BarraColocar)
    // 2. Mapa pre-jugada de slots visibles (manos descubiertas)
    // 3. Centro del contenedor .tiles-container del asiento (manos enmascaradas)
    let origen = null;
    if (origenHumanoPendiente) {
      const pendiente = origenHumanoPendiente;
      origenHumanoPendiente = null;
      const vigenciaOk = Date.now() - pendiente.timestamp <= TTL_ORIGEN_HUMANO_MS;
      const fichaOk = esMismaFicha(pendiente.tile, tile);
      const jugadorOk =
        !pendiente.playerId ||
        playedBy === null ||
        playedBy === undefined ||
        String(playedBy) === pendiente.playerId;

      if (vigenciaOk && fichaOk && jugadorOk) {
        origen = pendiente.origen;
      }
    }

    if (!origen && playedBy !== null && playedBy !== undefined) {
      origen = buscarEnMapaOrigenes(mapaOrigenesVisiblesRef.current, String(playedBy), tile);
    }

    if (!origen && stageEl && metricas && playedBy !== null && playedBy !== undefined) {
      origen = capturarOrigenContenedorJugador(stageEl, playedBy, metricas);
    }

    if (!origen) {
      emitirEventoVuelo({
        tipo: 'omitido',
        boardLength: boardLen,
        tile,
        playedBy,
        motivo: 'sin-origen',
      });
      return;
    }

    secuenciaVueloId += 1;
    const vueloId = secuenciaVueloId;
    const targetIndex = boardLen - 1;

    limpiarTimers();
    vueloGlobalRegistradoRef.current = true;
    vuelosActivosGlobales += 1;

    // Timeout de respaldo: garantiza que ninguna ficha quede oculta ante anomalías.
    timerRespaldoRef.current = setTimeout(() => {
      finalizarVuelo(vueloId, { interrumpido: true, motivo: 'timeout-respaldo', silencioso: false });
    }, TIMEOUT_RESPALDO_VUELO_MS);

    actualizarEstado({
      fase: 'pendiente_layout',
      indiceOculto: targetIndex,
      vuelo: {
        id: vueloId,
        boardLength: boardLen,
        targetIndex,
        tile: { left: tile.left, right: tile.right },
        playedBy,
        extreme,
        from: origen,
        to: null,
        duracionMs: DURACION_VUELO_MS,
      },
    });

    emitirEventoVuelo({
      tipo: 'inicio',
      vueloId,
      boardLength: boardLen,
      tile: { left: tile.left, right: tile.right },
      playedBy,
    });
  }, [
    gameState,
    paused,
    barajandoActivo,
    modalBloqueanteAbierta,
    containerRef,
    k,
    rotacionDeg,
    actualizarEstado,
    cancelarVuelo,
    finalizarVuelo,
    limpiarTimers,
  ]);

  // Snapshot pre-jugada de fichas visibles (manos descubiertas) mientras no haya vuelo activo.
  // Se ejecuta DESPUÉS del efecto principal delta === 1 para no sobrescribir el origen
  // antes de detectar la jugada confirmada.
  useEffect(() => {
    if (vueloEstadoRef.current.fase !== 'idle') return;
    if (!gameState || barajandoActivo || gameState.barajando) return;
    const stageEl = obtenerElementoStage(containerRef?.current);
    if (!stageEl) return;
    const metricas = obtenerMetricasStage(stageEl, { k, rotacionDeg });
    if (!metricas) return;
    mapaOrigenesVisiblesRef.current = capturarMapaOrigenesVisibles(stageEl, metricas);
  }, [gameState, barajandoActivo, showBots, containerRef, k, rotacionDeg, vueloEstado.fase]);

  // Transición pendiente_layout -> volando una vez que layout.renderedTiles incluye la nueva ficha
  useEffect(() => {
    const actual = vueloEstadoRef.current;
    if (actual.fase !== 'pendiente_layout' || !actual.vuelo) return;

    const tiles = layout?.renderedTiles;
    if (!Array.isArray(tiles)) return;

    const playLayout = tiles[actual.vuelo.targetIndex];
    if (!playLayout || !playLayout.style || !esMismaFicha(playLayout.tile, actual.vuelo.tile)) {
      return;
    }

    const containerEl = containerRef?.current;
    const stageEl = obtenerElementoStage(containerEl);
    if (!stageEl || !containerEl) return;

    const destinoBase = calcularDestinoFichaEnStage({
      stageEl,
      containerEl,
      mesaSize,
      tileStyle: playLayout.style,
      panOffset,
      currentZoom,
      mobileFitStyle,
      k,
      rotacionDeg,
    });

    if (!destinoBase) return;

    const rotationDeg = normalizarAnguloCorto(actual.vuelo.from.rotationDeg, destinoBase.rotationDeg);
    const vueloId = actual.vuelo.id;

    if (timerNominalRef.current !== null) {
      clearTimeout(timerNominalRef.current);
    }
    timerNominalRef.current = setTimeout(() => {
      finalizarVuelo(vueloId, { interrumpido: false, motivo: 'timer-nominal', silencioso: false });
    }, DURACION_VUELO_MS + 30);

    actualizarEstado({
      fase: 'volando',
      indiceOculto: actual.indiceOculto,
      vuelo: {
        ...actual.vuelo,
        to: {
          ...destinoBase,
          rotationDeg,
        },
      },
    });
  }, [
    vueloEstado.fase,
    layout,
    containerRef,
    mesaSize,
    panOffset,
    currentZoom,
    mobileFitStyle,
    k,
    rotacionDeg,
    actualizarEstado,
    finalizarVuelo,
  ]);

  // Interrupciones por estado no activo (NO se cancela por turnLocked / semáforo)
  useEffect(() => {
    const actual = vueloEstadoRef.current;
    if (actual.fase === 'idle') return;

    if (barajandoActivo || gameState?.barajando) {
      cancelarVuelo('barajando', { silencioso: true, limpiarSeleccion: true });
      return;
    }

    if (paused || gameState?.paused) {
      cancelarVuelo('pausa', { silencioso: false, limpiarSeleccion: true });
      return;
    }

    if (gameState?.gameOver) {
      cancelarVuelo('fin-ronda', { silencioso: false, limpiarSeleccion: true });
      return;
    }

    if (modalBloqueanteAbierta) {
      cancelarVuelo('modal-bloqueante', { silencioso: false, limpiarSeleccion: true });
    }
  }, [barajandoActivo, paused, gameState?.barajando, gameState?.paused, gameState?.gameOver, modalBloqueanteAbierta, cancelarVuelo]);

  // Interrupciones por zoom, paneo brusco o cambio de escala/rotación
  useEffect(() => {
    const prevZoom = prevZoomRef.current;
    const prevPan = prevPanRef.current;
    const prevStage = prevStageRef.current;

    const zoomCambio = prevZoom.isZoomed !== Boolean(isZoomed) || Math.abs((prevZoom.currentZoom || 1) - (currentZoom || 1)) > 0.001;
    const panX = panOffset?.x ?? 0;
    const panY = panOffset?.y ?? 0;
    const panCambioBrusco = Math.hypot(panX - prevPan.x, panY - prevPan.y) > UMBRAL_PAN_BRUSCO_PX;
    const stageCambio = prevStage.k !== k || prevStage.rotacionDeg !== rotacionDeg;

    prevZoomRef.current = { isZoomed: Boolean(isZoomed), currentZoom };
    prevPanRef.current = { x: panX, y: panY };
    prevStageRef.current = { k, rotacionDeg };

    if (vueloEstadoRef.current.fase === 'idle') return;

    if (isPanning) {
      cancelarVuelo('paneo', { silencioso: false, limpiarSeleccion: true });
    } else if (zoomCambio) {
      cancelarVuelo('zoom', { silencioso: false, limpiarSeleccion: true });
    } else if (panCambioBrusco) {
      cancelarVuelo('pan-brusco', { silencioso: false, limpiarSeleccion: true });
    } else if (stageCambio) {
      cancelarVuelo('escala-stage', { silencioso: false, limpiarSeleccion: true });
    }
  }, [isPanning, isZoomed, currentZoom, panOffset?.x, panOffset?.y, k, rotacionDeg, cancelarVuelo]);

  // Interrupción por redimensionamiento de ventana
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const manejarResize = () => {
      if (vueloEstadoRef.current.fase !== 'idle') {
        cancelarVuelo('resize', { silencioso: false, limpiarSeleccion: true });
      }
    };
    window.addEventListener('resize', manejarResize);
    return () => window.removeEventListener('resize', manejarResize);
  }, [cancelarVuelo]);

  const registrarOrigenHumano = useCallback((params = {}) => {
    const stageFallback = containerRef ? containerRef.current : null;
    return registrarOrigenVueloHumano({
      ...params,
      stageEl: params.stageEl || stageFallback,
      k: params.k !== undefined ? params.k : k,
      rotacionDeg: params.rotacionDeg !== undefined ? params.rotacionDeg : rotacionDeg,
    });
  }, [containerRef, k, rotacionDeg]);

  return {
    vueloActivo: vueloEstado.fase === 'volando' ? vueloEstado.vuelo : null,
    indiceOculto: vueloEstado.indiceOculto,
    completarVuelo,
    cancelarVuelo,
    registrarOrigenHumano,
  };
}
