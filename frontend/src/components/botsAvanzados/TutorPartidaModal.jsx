import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  GraduationCap,
  ChevronLeft,
  ChevronRight,
  Sparkles,
  RefreshCw,
  Filter,
  GripHorizontal,
  Film,
  Minus,
  Maximize2,
  Minimize2,
  ZoomIn,
  ZoomOut
} from 'lucide-react';
import { useBotsAvanzados } from '../../context/BotsAvanzadosContext';
import { obtenerMetaNivelBot } from '../../utils/catalogoNivelesBot';
import useVentanaModal from '../../hooks/useVentanaModal';
import ResizeHandles8 from '../ResizeHandles8';

function formatoFicha(tile) {
  if (!tile) return 'PASO';
  return `[${tile.left}|${tile.right}]`;
}

function formatoLado(extreme) {
  if (extreme === 'LEFT') return 'Izq';
  if (extreme === 'RIGHT') return 'Der';
  if (extreme === 'CENTER') return 'Centro';
  return '—';
}

function formatoDifPuntos(valor) {
  if (typeof valor !== 'number' || !Number.isFinite(valor)) return '—';
  return valor >= 0 ? `+${valor}` : `${valor}`;
}

function colorPrecision(pct) {
  if (pct >= 85) return '#34d399';
  if (pct >= 70) return '#22d3ee';
  if (pct >= 55) return '#facc15';
  return '#f87171';
}

const MiniFichaDomino = ({ tile, destacada = false }) => {
  if (!tile) {
    return <span className="bots-ia-tutor-paso-pill">PASO</span>;
  }
  return (
    <span className={`bots-ia-tutor-ficha ${destacada ? 'best' : ''}`} aria-label={`Ficha ${tile.left} con ${tile.right}`}>
      <span className="bots-ia-tutor-ficha-half">{tile.left}</span>
      <span className="bots-ia-tutor-ficha-div" />
      <span className="bots-ia-tutor-ficha-half">{tile.right}</span>
    </span>
  );
};

const AnilloPrecision = ({ precisionPct }) => {
  const valor = Math.max(0, Math.min(100, Number(precisionPct) || 0));
  const radio = 28;
  const circunferencia = 2 * Math.PI * radio;
  const offset = circunferencia - (valor / 100) * circunferencia;
  const stroke = colorPrecision(valor);

  return (
    <div className="bots-ia-tutor-ring" title={`Precisión matemática estimada: ${valor}%`}>
      <svg width="72" height="72" viewBox="0 0 72 72" aria-hidden="true">
        <circle
          cx="36"
          cy="36"
          r={radio}
          fill="none"
          stroke="rgba(255,255,255,0.12)"
          strokeWidth="6"
        />
        <circle
          cx="36"
          cy="36"
          r={radio}
          fill="none"
          stroke={stroke}
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={circunferencia}
          strokeDashoffset={offset}
          transform="rotate(-90 36 36)"
        />
      </svg>
      <div className="bots-ia-tutor-ring-text">
        <strong>{Math.round(valor)}%</strong>
        <span>Precisión</span>
      </div>
    </div>
  );
};

const SparklineVentaja = ({ curva = [], seleccionada = null, onSeleccionarPunto = null }) => {
  if (!Array.isArray(curva) || curva.length === 0) {
    return <div className="bots-ia-tutor-spark-empty">Sin curva de ventaja disponible</div>;
  }

  const W = 280;
  const H = 64;
  const padX = 8;
  const padY = 8;
  const usableW = W - padX * 2;
  const usableH = H - padY * 2;

  const puntos = curva.map((p, idx) => {
    const x = curva.length === 1
      ? W / 2
      : padX + (idx / (curva.length - 1)) * usableW;
    const pct = Math.max(0, Math.min(100, Number(p.ventajaPct) || 50));
    const y = padY + ((100 - pct) / 100) * usableH;
    return { ...p, x, y, pct };
  });

  const polyline = puntos.map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ');
  const midY = padY + usableH / 2;
  const areaPath =
    `M ${puntos[0].x.toFixed(1)} ${H - padY} ` +
    puntos.map((pt) => `L ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`).join(' ') +
    ` L ${puntos[puntos.length - 1].x.toFixed(1)} ${H - padY} Z`;

  return (
    <div className="bots-ia-tutor-spark-wrap" title="Curva de ventaja de tu pareja por turno (línea punteada = 50%)">
      <div className="bots-ia-tutor-spark-head">
        <span>Curva de ventaja</span>
        <span>{puntos[puntos.length - 1].pct}% final</span>
      </div>
      <svg className="bots-ia-tutor-spark-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Curva de ventaja por turno">
        <defs>
          <linearGradient id="tutorVentajaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#34d399" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#34d399" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <line
          x1={padX}
          y1={midY}
          x2={W - padX}
          y2={midY}
          stroke="rgba(255,255,255,0.22)"
          strokeDasharray="3 3"
          strokeWidth="1"
        />
        <path d={areaPath} fill="url(#tutorVentajaGrad)" />
        <polyline
          fill="none"
          stroke="#34d399"
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
          points={polyline}
        />
        {puntos.map((pt) => {
          const idPunto = `m${pt.mano}_p${pt.paso}`;
          const activo = seleccionada && seleccionada.id === idPunto;
          const esError = pt.categoria === 'error' || pt.categoria === 'error_grave';
          const esBrillante = pt.categoria === 'brillante';
          if (!activo && !esError && !esBrillante) return null;
          const fill = activo
            ? '#f5c85a'
            : esBrillante
              ? '#22d3ee'
              : pt.categoria === 'error_grave'
                ? '#f87171'
                : '#fb923c';
          return (
            <circle
              key={`${idPunto}-${pt.indice}`}
              cx={pt.x}
              cy={pt.y}
              r={activo ? 4.2 : 3}
              fill={fill}
              stroke="#0c1b15"
              strokeWidth="1.2"
              style={{ cursor: onSeleccionarPunto ? 'pointer' : 'default' }}
              onClick={() => onSeleccionarPunto && onSeleccionarPunto(idPunto)}
            />
          );
        })}
      </svg>
    </div>
  );
};

function claveCacheTutor(partidaClave, mano, paso) {
  return `${partidaClave || 'sesion'}::m${mano}::p${paso}`;
}

const TutorPartidaModal = ({
  partidaId = null,
  flotante = false,
  pasoExterno = null,
  onSeleccionarPaso = null,
  onAbrirReplay = null,
  onClose
}) => {
  const {
    auditarPartidaCompletaTutor,
    solicitarExplicacionTutorGemini,
    geminiDisponible
  } = useBotsAvanzados();

  const {
    modalRef,
    rect,
    setVentanaRect,
    interactuando,
    iniciarArrastre,
    iniciarRedimension,
    ventanaStyle
  } = useVentanaModal({
    initialWidth: flotante ? 540 : 940,
    initialHeight: flotante ? 400 : 680,
    minWidth: 340,
    minHeight: 240,
    initialX:
      flotante && typeof window !== 'undefined'
        ? Math.max(12, window.innerWidth - 556)
        : null,
    initialY: flotante ? 66 : null
  });

  const [estadoVentana, setEstadoVentana] = useState('normal'); // 'normal' | 'minimizada' | 'maximizada'
  const rectPrevioRef = useRef(null);
  const moveRowRefs = useRef({});

  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const [datosTutor, setDatosTutor] = useState(null);
  const [alcance, setAlcance] = useState('global'); // 'global' | number (roundNumber)
  const [soloMomentosClave, setSoloMomentosClave] = useState(!flotante);
  const [jugadaActivaId, setJugadaActivaId] = useState(null);
  const [recalculando, setRecalculando] = useState(false);

  // Caché en memoria por (partidaId, mano, paso) para evitar llamadas repetidas al navegar
  const [cacheExplicaciones, setCacheExplicaciones] = useState({});
  const [claveCargandoTutor, setClaveCargandoTutor] = useState(null);
  const [errorTutorPorClave, setErrorTutorPorClave] = useState({});

  const cargarAnalisis = async (forzarRecalculo = false) => {
    setError('');
    if (forzarRecalculo) {
      setRecalculando(true);
      setCacheExplicaciones({});
      setErrorTutorPorClave({});
    } else {
      setCargando(true);
    }

    try {
      const res = await auditarPartidaCompletaTutor({
        partidaId,
        playoutsPorOpcion: 90,
        forzarRecalculo
      });
      if (!res || !res.ok || !res.tutor) {
        setError((res && res.error) || 'No se pudo generar el análisis del Tutor IA.');
      } else {
        setDatosTutor(res.tutor);
        const iniciales =
          !flotante && res.tutor.momentosClave && res.tutor.momentosClave.length > 0
            ? res.tutor.momentosClave
            : (res.tutor.jugadas || []);
        setJugadaActivaId(iniciales[0] ? iniciales[0].id : null);
      }
    } catch (err) {
      setError(err.message || 'Error calculando auditoría matemática de la partida.');
    } finally {
      setCargando(false);
      setRecalculando(false);
    }
  };

  useEffect(() => {
    cargarAnalisis(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partidaId]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && onClose) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Sincronización desde la mesa de Replay hacia la modal Tutor
  useEffect(() => {
    if (!pasoExterno || !datosTutor) return;
    const manoExt = Number(pasoExterno.mano);
    const pasoExt = Number(pasoExterno.paso);
    if (!Number.isFinite(manoExt) || !Number.isFinite(pasoExt) || pasoExt <= 0) return;

    const idObjetivo = `m${manoExt}_p${pasoExt}`;
    const existe = (datosTutor.jugadas || []).some((j) => j.id === idObjetivo);
    if (existe) {
      setAlcance((prev) => (prev === 'global' || Number(prev) === manoExt ? prev : manoExt));
      setSoloMomentosClave((prev) => {
        if (!prev) return false;
        const esClave = (datosTutor.momentosClave || []).some((j) => j.id === idObjetivo);
        return esClave ? true : false;
      });
      setJugadaActivaId(idObjetivo);
    }
  }, [pasoExterno, datosTutor]);

  useEffect(() => {
    if (!jugadaActivaId) return;
    const el = moveRowRefs.current[jugadaActivaId];
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [jugadaActivaId]);

  const vistaActual = useMemo(() => {
    if (!datosTutor) return null;
    if (alcance === 'global') {
      return {
        precisionPct: datosTutor.global.precisionPct,
        contadores: datosTutor.global.contadores,
        curvaVentaja: datosTutor.global.curvaVentaja,
        jugadas: datosTutor.jugadas || [],
        momentosClave: datosTutor.momentosClave || []
      };
    }
    const manoObj = (datosTutor.manos || []).find((m) => Number(m.roundNumber) === Number(alcance));
    if (!manoObj) return null;
    return {
      precisionPct: manoObj.precisionPct,
      contadores: manoObj.contadores,
      curvaVentaja: manoObj.curvaVentaja || [],
      jugadas: manoObj.jugadas || [],
      momentosClave: manoObj.momentosClave || []
    };
  }, [datosTutor, alcance]);

  const listaVisible = useMemo(() => {
    if (!vistaActual) return [];
    if (soloMomentosClave) {
      return vistaActual.momentosClave;
    }
    return vistaActual.jugadas;
  }, [vistaActual, soloMomentosClave]);

  const jugadaSeleccionada = useMemo(() => {
    if (listaVisible.length === 0) {
      return vistaActual && vistaActual.jugadas.length > 0 ? vistaActual.jugadas[0] : null;
    }
    const encontrada = listaVisible.find((j) => j.id === jugadaActivaId);
    return encontrada || listaVisible[0];
  }, [listaVisible, jugadaActivaId, vistaActual]);

  const indiceActual = useMemo(() => {
    if (!jugadaSeleccionada || listaVisible.length === 0) return -1;
    return listaVisible.findIndex((j) => j.id === jugadaSeleccionada.id);
  }, [jugadaSeleccionada, listaVisible]);

  const seleccionarJugada = (item) => {
    if (!item) return;
    setJugadaActivaId(item.id);
    if (typeof onSeleccionarPaso === 'function') {
      onSeleccionarPaso({ mano: item.mano, paso: item.paso });
    }
  };

  const irAnterior = () => {
    if (indiceActual > 0) {
      seleccionarJugada(listaVisible[indiceActual - 1]);
    }
  };

  const irSiguiente = () => {
    if (indiceActual >= 0 && indiceActual < listaVisible.length - 1) {
      seleccionarJugada(listaVisible[indiceActual + 1]);
    }
  };

  const seleccionarDesdeCurva = (idPunto) => {
    if (!vistaActual) return;
    const enLista = listaVisible.find((j) => j.id === idPunto);
    if (enLista) {
      seleccionarJugada(enLista);
      return;
    }
    const enTodas = vistaActual.jugadas.find((j) => j.id === idPunto);
    if (enTodas) {
      setSoloMomentosClave(false);
      seleccionarJugada(enTodas);
    }
  };

  const metaNivel = datosTutor ? obtenerMetaNivelBot(datosTutor.nivelBots, 5) : null;
  const equipos = (datosTutor && datosTutor.equipos) || { team1: { name: 'Nosotros' }, team2: { name: 'Rivales' } };
  const marcador = (datosTutor && datosTutor.marcador) || { team1: 0, team2: 0 };
  const partidaClaveEfectiva = (datosTutor && datosTutor.partidaId) || partidaId || 'sesion_actual';

  const claveActivaTutor = jugadaSeleccionada
    ? claveCacheTutor(partidaClaveEfectiva, jugadaSeleccionada.mano, jugadaSeleccionada.paso)
    : null;
  const explicacionActiva = claveActivaTutor ? cacheExplicaciones[claveActivaTutor] || null : null;
  const errorTutorActivo = claveActivaTutor ? errorTutorPorClave[claveActivaTutor] || '' : '';
  const consultandoTutorActivo = Boolean(claveActivaTutor && claveCargandoTutor === claveActivaTutor);

  const preguntarAlTutor = async () => {
    if (!jugadaSeleccionada || !claveActivaTutor) return;
    if (cacheExplicaciones[claveActivaTutor] || claveCargandoTutor === claveActivaTutor) return;

    const claveObjetivo = claveActivaTutor;
    setClaveCargandoTutor(claveObjetivo);
    setErrorTutorPorClave((prev) => ({ ...prev, [claveObjetivo]: '' }));

    try {
      const res = await solicitarExplicacionTutorGemini({
        partidaId: partidaClaveEfectiva,
        momento: jugadaSeleccionada,
        contextoPartida: datosTutor
          ? {
              nivelBots: datosTutor.nivelBots,
              usarSenalRapida: Boolean(datosTutor.usarSenalRapida),
              marcador: datosTutor.marcador,
              equipos: datosTutor.equipos
            }
          : null
      });
      if (!res || !res.ok || !res.explicacion) {
        setErrorTutorPorClave((prev) => ({
          ...prev,
          [claveObjetivo]: (res && res.error) || 'No se pudo obtener el diagnóstico del Tutor IA.'
        }));
      } else {
        setCacheExplicaciones((prev) => ({
          ...prev,
          [claveObjetivo]: res
        }));
      }
    } catch (err) {
      setErrorTutorPorClave((prev) => ({
        ...prev,
        [claveObjetivo]: err.message || 'Error consultando al Tutor IA.'
      }));
    } finally {
      setClaveCargandoTutor((actual) => (actual === claveObjetivo ? null : actual));
    }
  };

  const alternarMinimizar = () => {
    if (estadoVentana === 'minimizada') {
      setEstadoVentana('normal');
      if (rectPrevioRef.current) {
        setVentanaRect(rectPrevioRef.current);
      }
      return;
    }
    if (estadoVentana === 'normal') {
      rectPrevioRef.current = rect;
    }
    setEstadoVentana('minimizada');
  };

  const alternarMaximizar = () => {
    if (estadoVentana === 'maximizada') {
      setEstadoVentana('normal');
      if (rectPrevioRef.current) {
        setVentanaRect(rectPrevioRef.current);
      }
      return;
    }
    if (estadoVentana === 'normal') {
      rectPrevioRef.current = rect;
    }
    setEstadoVentana('maximizada');
  };

  const ajustarTamano = (deltaW, deltaH) => {
    if (estadoVentana !== 'normal') {
      setEstadoVentana('normal');
    }
    setVentanaRect((prev) => {
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 820;
      const nextW = Math.max(340, Math.min(vw - 24, prev.width + deltaW));
      const nextH = Math.max(240, Math.min(vh - 24, prev.height + deltaH));
      const nextX = Math.max(12, Math.min(prev.x, vw - nextW - 12));
      const nextY = Math.max(12, Math.min(prev.y, vh - nextH - 12));
      return { x: nextX, y: nextY, width: nextW, height: nextH };
    });
  };

  const esMinimizada = estadoVentana === 'minimizada';
  const esMaximizada = estadoVentana === 'maximizada';
  const modoCompacto = flotante && estadoVentana === 'normal';
  const mostrarLeyenda = !modoCompacto && !esMinimizada;

  const estiloEfectivo = esMaximizada
    ? {
        position: 'fixed',
        left: '12px',
        top: '12px',
        width: 'calc(100vw - 24px)',
        height: 'calc(100vh - 24px)',
        maxWidth: 'none',
        maxHeight: 'none',
        margin: 0
      }
    : esMinimizada
      ? {
          ...ventanaStyle,
          width: `${Math.min(Math.max(rect.width, 290), 380)}px`,
          height: 'auto',
          minHeight: 0
        }
      : ventanaStyle;

  const contenido = (
    <div
      className={
        flotante && !esMaximizada
          ? 'bots-ia-modal-floating-layer'
          : 'bots-ia-modal-backdrop bots-ia-tutor-backdrop'
      }
      onClick={flotante && !esMaximizada ? undefined : onClose}
    >
      <div
        ref={modalRef}
        className={`bots-ia-modal bots-ia-tutor-modal wm-movable-modal ${flotante ? 'bots-ia-modal-floating' : ''} ${modoCompacto ? 'modo-compacto' : ''} ${esMinimizada ? 'modo-minimizado' : ''} ${esMaximizada ? 'modo-maximizado' : ''} ${interactuando ? 'wm-interacting' : ''}`}
        style={estiloEfectivo}
        role="dialog"
        aria-modal={!flotante || esMaximizada}
        aria-label="Tutor de Partida IA"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabecera minimalista movible */}
        <div
          className="bots-ia-tutor-head wm-drag-header"
          onPointerDown={esMaximizada ? undefined : iniciarArrastre}
          onDoubleClick={alternarMaximizar}
          title={esMaximizada ? 'Doble clic para restaurar tamaño' : 'Arrastra para mover la ventana · Doble clic para maximizar'}
        >
          <div className="bots-ia-tutor-title-block">
            <div className="bots-ia-tutor-title-row">
              {!esMaximizada && <GripHorizontal size={15} className="bots-ia-drag-icon" />}
              <GraduationCap size={modoCompacto || esMinimizada ? 17 : 21} />
              <h3>{modoCompacto || esMinimizada ? 'Tutor IA' : 'Tutor de Partida IA'}</h3>
              {(modoCompacto || esMinimizada) && jugadaSeleccionada && (
                <span className="bots-ia-tutor-compact-step">
                  M{jugadaSeleccionada.mano}·T{jugadaSeleccionada.paso}
                </span>
              )}
              {mostrarLeyenda && metaNivel && (
                <span className={`bots-ia-level-badge nivel-${metaNivel.nivel}${metaNivel.esRayosX ? ' rayos-x' : ''}`}>
                  {metaNivel.badge}
                </span>
              )}
              {mostrarLeyenda && datosTutor && (
                <span className={`bots-ia-tutor-signal-pill ${datosTutor.usarSenalRapida ? 'on' : 'off'}`}>
                  Pensada (+): {datosTutor.usarSenalRapida ? 'ON' : 'OFF'}
                </span>
              )}
            </div>
            {mostrarLeyenda && datosTutor && (
              <div className="bots-ia-tutor-score-line">
                <span>{equipos.team1?.name || 'Nosotros'} <b>{marcador.team1 ?? 0}</b></span>
                <span className="sep">—</span>
                <span><b>{marcador.team2 ?? 0}</b> {equipos.team2?.name || 'Rivales'}</span>
                <span className="sep">·</span>
                <span>{datosTutor.manos.length} mano(s) · {datosTutor.simulacionesTotales} sims MC (0 cuota Gemini)</span>
              </div>
            )}
          </div>
          <div className="bots-ia-modal-head-actions">
            {mostrarLeyenda && onAbrirReplay && (
              <button
                type="button"
                className="bots-ia-btn secondary small"
                onClick={onAbrirReplay}
                title="Abrir repetición visual paso a paso en la mesa sincronizada con este análisis"
              >
                <Film size={14} />
                <span>Ver en Mesa (Replay)</span>
              </button>
            )}
            {!esMinimizada && (
              <>
                <button
                  type="button"
                  className="bots-ia-close-btn bots-ia-win-btn"
                  onClick={() => ajustarTamano(-80, -60)}
                  title="Hacer ventana más pequeña"
                  aria-label="Hacer ventana más pequeña"
                >
                  <ZoomOut size={14} />
                </button>
                <button
                  type="button"
                  className="bots-ia-close-btn bots-ia-win-btn"
                  onClick={() => ajustarTamano(80, 60)}
                  title="Hacer ventana más grande"
                  aria-label="Hacer ventana más grande"
                >
                  <ZoomIn size={14} />
                </button>
              </>
            )}
            <button
              type="button"
              className={`bots-ia-close-btn bots-ia-win-btn ${esMinimizada ? 'active' : ''}`}
              onClick={alternarMinimizar}
              title={esMinimizada ? 'Restaurar ventana' : 'Minimizar ventana'}
              aria-label={esMinimizada ? 'Restaurar ventana' : 'Minimizar ventana'}
            >
              <Minus size={14} />
            </button>
            <button
              type="button"
              className={`bots-ia-close-btn bots-ia-win-btn ${esMaximizada ? 'active' : ''}`}
              onClick={alternarMaximizar}
              title={esMaximizada ? 'Restaurar tamaño compacto' : 'Maximizar (ver leyenda y curva completa)'}
              aria-label={esMaximizada ? 'Restaurar tamaño' : 'Maximizar ventana'}
            >
              {esMaximizada ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
            {mostrarLeyenda && datosTutor && (
              <button
                type="button"
                className="bots-ia-close-btn"
                onClick={() => cargarAnalisis(true)}
                disabled={recalculando}
                title="Recalcular auditoría Monte Carlo"
                aria-label="Recalcular auditoría"
              >
                <RefreshCw size={15} className={recalculando ? 'bots-ia-spin' : ''} />
              </button>
            )}
            <button type="button" className="bots-ia-close-btn" onClick={onClose} aria-label="Cerrar Tutor IA">
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Selector de alcance: Toda la partida | Mano 1 | Mano 2 ... (visible al maximizar o fuera de Replay) */}
        {mostrarLeyenda && datosTutor && (
          <div className="bots-ia-tutor-scope-bar">
            <button
              type="button"
              className={`bots-ia-tutor-scope-btn ${alcance === 'global' ? 'active' : ''}`}
              onClick={() => setAlcance('global')}
            >
              Toda la partida
            </button>
            {(datosTutor.manos || []).map((m) => (
              <button
                key={m.roundNumber}
                type="button"
                className={`bots-ia-tutor-scope-btn ${alcance === m.roundNumber ? 'active' : ''}`}
                onClick={() => setAlcance(m.roundNumber)}
              >
                Mano {m.roundNumber} · {Math.round(m.precisionPct)}%
              </button>
            ))}
          </div>
        )}

        {/* Estados de carga / error / contenido (oculto si está minimizada) */}
        {!esMinimizada && (cargando ? (
          <div className="bots-ia-tutor-loading">
            <RefreshCw size={26} className="bots-ia-spin" />
            <p>Reconstruyendo Memoria Pública y auditando jugadas con Monte Carlo...</p>
            <span>Cálculo 100% matemático local (sin consumir cuota Gemini)</span>
          </div>
        ) : error ? (
          <div className="bots-ia-tutor-loading">
            <div className="bots-ia-alert error">{error}</div>
            <button type="button" className="bots-ia-btn outline" onClick={onClose}>
              Cerrar
            </button>
          </div>
        ) : vistaActual ? (
          <>
            {/* Barra resumen / leyenda: Anillo de precisión + Contadores ajedrez + Sparkline (solo cuando mostrarLeyenda) */}
            {mostrarLeyenda && (
              <div className="bots-ia-tutor-summary">
                <AnilloPrecision precisionPct={vistaActual.precisionPct} />

                <div className="bots-ia-tutor-counters">
                  <div className="bots-ia-tutor-counter cian" title="Jugadas brillantes (!!)">
                    <span className="sym">!!</span>
                    <b>{vistaActual.contadores.brillante || 0}</b>
                    <span className="lbl">Brillante</span>
                  </div>
                  <div className="bots-ia-tutor-counter verde" title="Jugadas óptimas (!)">
                    <span className="sym">!</span>
                    <b>{vistaActual.contadores.optima || 0}</b>
                    <span className="lbl">Óptima</span>
                  </div>
                  <div className="bots-ia-tutor-counter amarillo" title="Imprecisiones (?!)">
                    <span className="sym">?!</span>
                    <b>{vistaActual.contadores.imprecision || 0}</b>
                    <span className="lbl">Imprec.</span>
                  </div>
                  <div className="bots-ia-tutor-counter naranja" title="Errores tácticos (?)">
                    <span className="sym">?</span>
                    <b>{vistaActual.contadores.error || 0}</b>
                    <span className="lbl">Error</span>
                  </div>
                  <div className="bots-ia-tutor-counter rojo" title="Errores graves (??)">
                    <span className="sym">??</span>
                    <b>{vistaActual.contadores.error_grave || 0}</b>
                    <span className="lbl">Grave</span>
                  </div>
                  <div className="bots-ia-tutor-counter violeta" title="Fallas confirmadas y señales (+)">
                    <span className="sym">✦</span>
                    <b>{vistaActual.contadores.hitosClave || 0}</b>
                    <span className="lbl">Hitos</span>
                  </div>
                </div>

                <SparklineVentaja
                  curva={vistaActual.curvaVentaja}
                  seleccionada={jugadaSeleccionada}
                  onSeleccionarPunto={seleccionarDesdeCurva}
                />
              </div>
            )}

            {/* Cuerpo 2 columnas */}
            <div className="bots-ia-tutor-body">
              {/* Columna Izquierda: Línea de jugadas */}
              <div className="bots-ia-tutor-list-col">
                <div className="bots-ia-tutor-list-head">
                  <strong>Línea de jugadas ({listaVisible.length})</strong>
                  <div className="bots-ia-tutor-filter-group">
                    <Filter size={13} />
                    <button
                      type="button"
                      className={`bots-ia-tutor-filter-btn ${soloMomentosClave ? 'active' : ''}`}
                      onClick={() => setSoloMomentosClave(true)}
                    >
                      Solo momentos clave ({vistaActual.momentosClave.length})
                    </button>
                    <button
                      type="button"
                      className={`bots-ia-tutor-filter-btn ${!soloMomentosClave ? 'active' : ''}`}
                      onClick={() => setSoloMomentosClave(false)}
                    >
                      Todas ({vistaActual.jugadas.length})
                    </button>
                  </div>
                </div>

                <div className="bots-ia-tutor-moves">
                  {listaVisible.length === 0 ? (
                    <div className="bots-ia-empty">
                      No hubo errores ni momentos críticos en este tramo. Cambia a &quot;Todas&quot; para revisar cada turno.
                    </div>
                  ) : (
                    listaVisible.map((item) => {
                      const activa = jugadaSeleccionada && jugadaSeleccionada.id === item.id;
                      return (
                        <button
                          key={item.id}
                          ref={(node) => {
                            if (node) moveRowRefs.current[item.id] = node;
                            else delete moveRowRefs.current[item.id];
                          }}
                          type="button"
                          className={`bots-ia-tutor-move-row ${activa ? 'active' : ''}`}
                          onClick={() => seleccionarJugada(item)}
                        >
                          <span className={`bots-ia-tutor-badge ${item.color}`}>{item.simbolo}</span>
                          <span className="bots-ia-tutor-move-main">
                            <span className="bots-ia-tutor-move-top">
                              <b>M{item.mano}·T{item.paso}</b> · {item.jugadorNombre}
                              {item.senalRapida && <span className="bots-ia-tutor-plus-tag">+</span>}
                            </span>
                            <span className="bots-ia-tutor-move-sub">
                              {item.jugadaHumana
                                ? `${formatoFicha(item.jugadaHumana.tile)} (${formatoLado(item.jugadaHumana.extreme)})`
                                : 'PASO oficial'}
                              {' · '}
                              {item.etiqueta}
                            </span>
                          </span>
                          {item.deltaWinRatePct > 0 && (
                            <span className={`bots-ia-tutor-delta ${item.color}`}>
                              -{item.deltaWinRatePct}%
                            </span>
                          )}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Columna Derecha: Instructor de la jugada #N */}
              <div className="bots-ia-tutor-detail-col">
                {jugadaSeleccionada ? (
                  <>
                    <div className="bots-ia-tutor-detail-head">
                      <div>
                        <span className={`bots-ia-tutor-badge lg ${jugadaSeleccionada.color}`}>
                          {jugadaSeleccionada.simbolo}
                        </span>
                        <strong>
                          Instructor · Mano {jugadaSeleccionada.mano}, Jugada #{jugadaSeleccionada.paso}
                        </strong>
                      </div>
                      <span className={`bots-ia-tutor-cat-label ${jugadaSeleccionada.color}`}>
                        {jugadaSeleccionada.etiqueta}
                      </span>
                    </div>

                    <div className="bots-ia-tutor-context-strip">
                      <span>
                        Actor: <b>{jugadaSeleccionada.jugadorNombre}</b> ({jugadaSeleccionada.esHumano ? 'Tú' : 'Bot'})
                      </span>
                      {jugadaSeleccionada.extremosAntes &&
                        jugadaSeleccionada.extremosAntes.leftValue !== null && (
                          <span>
                            Extremos antes:{' '}
                            <b>
                              {jugadaSeleccionada.extremosAntes.leftValue} | {jugadaSeleccionada.extremosAntes.rightValue}
                            </b>
                          </span>
                        )}
                      {jugadaSeleccionada.motivoHito && (
                        <span className="bots-ia-tutor-hito-chip">✦ {jugadaSeleccionada.motivoHito}</span>
                      )}
                    </div>

                    {/* Comparativa visual: Tu jugada vs. Mejor opción */}
                    <div className="bots-ia-tutor-compare-grid">
                      <div className="bots-ia-tutor-compare-card">
                        <span className="bots-ia-tutor-compare-title">
                          {jugadaSeleccionada.esHumano ? 'Tu jugada' : 'Jugada realizada'}
                        </span>
                        <div className="bots-ia-tutor-compare-tile-row">
                          <MiniFichaDomino tile={jugadaSeleccionada.jugadaHumana && jugadaSeleccionada.jugadaHumana.tile} />
                          <div className="bots-ia-tutor-compare-meta">
                            <span>
                              Extremo: <b>{jugadaSeleccionada.jugadaHumana ? formatoLado(jugadaSeleccionada.jugadaHumana.extreme) : '—'}</b>
                            </span>
                            <span>
                              % Victoria:{' '}
                              <b>
                                {jugadaSeleccionada.jugadaHumana && jugadaSeleccionada.jugadaHumana.winRatePct !== null
                                  ? `${jugadaSeleccionada.jugadaHumana.winRatePct}%`
                                  : '—'}
                              </b>
                            </span>
                            <span>
                              Pts esp.:{' '}
                              <b>
                                {jugadaSeleccionada.jugadaHumana
                                  ? formatoDifPuntos(jugadaSeleccionada.jugadaHumana.difPuntosProm)
                                  : '—'}
                              </b>
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="bots-ia-tutor-compare-card best">
                        <span className="bots-ia-tutor-compare-title">Mejor opción (MC)</span>
                        {jugadaSeleccionada.mejorOpcion ? (
                          <div className="bots-ia-tutor-compare-tile-row">
                            <MiniFichaDomino tile={jugadaSeleccionada.mejorOpcion.tile} destacada={true} />
                            <div className="bots-ia-tutor-compare-meta">
                              <span>
                                Extremo: <b>{formatoLado(jugadaSeleccionada.mejorOpcion.extreme)}</b>
                              </span>
                              <span>
                                % Victoria: <b>{jugadaSeleccionada.mejorOpcion.winRatePct}%</b>
                              </span>
                              <span>
                                Pts esp.: <b>{formatoDifPuntos(jugadaSeleccionada.mejorOpcion.difPuntosProm)}</b>
                              </span>
                            </div>
                          </div>
                        ) : (
                          <div className="bots-ia-tutor-compare-empty">
                            Jugada sin alternativas tácticas distintas.
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Veredicto matemático */}
                    <div className="bots-ia-tutor-math-note">
                      <strong>Lectura matemática:</strong> {jugadaSeleccionada.nota || 'Sin observaciones adicionales.'}
                    </div>

                    {/* Tarjeta Diagnóstico del Tutor (Gemini IA bajo demanda + caché por partida/mano/paso) */}
                    <div className="bots-ia-tutor-gemini-card">
                      <div className="bots-ia-tutor-gemini-head">
                        <div className="bots-ia-tutor-gemini-title">
                          <Sparkles size={15} />
                          <strong>Diagnóstico del Tutor (Gemini IA)</strong>
                        </div>
                        {explicacionActiva && (
                          <span
                            className={`bots-ia-tutor-gemini-source ${
                              explicacionActiva.origen === 'gemini' ? 'gemini' : 'local'
                            }`}
                          >
                            {explicacionActiva.origen === 'gemini'
                              ? (explicacionActiva.model || 'Gemini IA')
                              : 'Respaldo local'}
                          </span>
                        )}
                      </div>

                      {consultandoTutorActivo ? (
                        <div className="bots-ia-tutor-gemini-loading">
                          <RefreshCw size={15} className="bots-ia-spin" />
                          <span>Consultando al Tutor IA para esta jugada...</span>
                        </div>
                      ) : errorTutorActivo ? (
                        <div className="bots-ia-tutor-gemini-error">
                          <span>{errorTutorActivo}</span>
                          <button
                            type="button"
                            className="bots-ia-btn outline small"
                            onClick={preguntarAlTutor}
                          >
                            Reintentar
                          </button>
                        </div>
                      ) : explicacionActiva && explicacionActiva.explicacion ? (
                        <>
                          <ul className="bots-ia-tutor-gemini-bullets">
                            <li>
                              <strong>
                                {jugadaSeleccionada.categoria === 'optima' || jugadaSeleccionada.categoria === 'brillante'
                                  ? 'Qué salió bien:'
                                  : 'Por qué costó puntos:'}
                              </strong>{' '}
                              {explicacionActiva.explicacion.porQue}
                            </li>
                            <li>
                              <strong>Clave táctica pública:</strong>{' '}
                              {explicacionActiva.explicacion.claveTactica}
                            </li>
                            <li>
                              <strong>Regla para recordar:</strong>{' '}
                              {explicacionActiva.explicacion.reglaPractica}
                            </li>
                          </ul>
                          {explicacionActiva.avisoFallback && (
                            <p className="bots-ia-tutor-gemini-fallback-note">
                              {explicacionActiva.avisoFallback}
                            </p>
                          )}
                        </>
                      ) : (
                        <p className="bots-ia-tutor-gemini-placeholder">
                          Pulsa <b>&quot;Preguntar al Tutor&quot;</b> para recibir una explicación pedagógica en 3 viñetas sobre esta jugada
                          {geminiDisponible ? ' (consulta bajo demanda, con caché en memoria).' : ' (modo respaldo local si no hay API key de Gemini).'}
                        </p>
                      )}
                    </div>

                    {/* Navegación entre momentos */}
                    <div className="bots-ia-tutor-nav">
                      <button
                        type="button"
                        className="bots-ia-btn outline small"
                        onClick={irAnterior}
                        disabled={indiceActual <= 0}
                      >
                        <ChevronLeft size={15} />
                        <span>Anterior momento</span>
                      </button>

                      <button
                        type="button"
                        className="bots-ia-btn secondary small"
                        onClick={preguntarAlTutor}
                        disabled={!jugadaSeleccionada || consultandoTutorActivo || Boolean(explicacionActiva)}
                        title={
                          explicacionActiva
                            ? 'Diagnóstico ya guardado en caché para esta jugada'
                            : 'Solicitar explicación pedagógica en 3 viñetas (bajo demanda)'
                        }
                      >
                        <Sparkles size={14} />
                        <span>
                          {consultandoTutorActivo
                            ? 'Consultando...'
                            : explicacionActiva
                              ? 'Explicación en caché'
                              : 'Preguntar al Tutor'}
                        </span>
                      </button>

                      <button
                        type="button"
                        className="bots-ia-btn outline small"
                        onClick={irSiguiente}
                        disabled={indiceActual < 0 || indiceActual >= listaVisible.length - 1}
                      >
                        <span>Siguiente momento</span>
                        <ChevronRight size={15} />
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="bots-ia-empty">
                    Selecciona una jugada de la lista para ver la comparativa del Tutor IA.
                  </div>
                )}
              </div>
            </div>
          </>
        ) : null)}
        {!esMinimizada && !esMaximizada && (
          <ResizeHandles8 onStartResize={iniciarRedimension} />
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(contenido, document.body) : contenido;
};

export default TutorPartidaModal;
