import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Brain,
  Cpu,
  Sparkles,
  History,
  FileText,
  Eye,
  EyeOff,
  PauseCircle,
  PlayCircle,
  ChevronDown,
  ChevronUp,
  Check,
  MessageSquare,
  GripHorizontal,
  Minimize2,
  Maximize2,
  PanelRight
} from 'lucide-react';
import { useBotsAvanzados } from '../../context/BotsAvanzadosContext';
import ConsultorJugadaGemini from './ConsultorJugadaGemini';

function formatoFicha(tile) {
  if (!tile) return '—';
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

function etiquetaRolMano(rolMano) {
  if (!rolMano) return null;
  if (rolMano.soyMano) return 'Mano (Salidor)';
  if (rolMano.soyPie) return 'Pie (4.º)';
  if (rolMano.miEquipoEsMano) return 'Equipo Mano';
  return 'Equipo Pie';
}

function etiquetaOrigenDecision(origen) {
  if (origen === 'auto_domino_2_fichas') return 'Auto-dominó 2f';
  if (origen === 'solver_exacto') return 'Solver α-β';
  if (origen === 'monte_carlo') return 'MC Ponderado';
  if (origen === 'tranca_100_segura') return 'Tranca 100%';
  if (origen === 'doctrina_salida') return 'Doctrina salida';
  if (origen === 'obligada') return 'Obligada';
  if (origen === 'heuristica_n1') return 'Heurística N1';
  if (origen === 'gemini') return 'Gemini';
  if (origen === 'fallback_mc') return 'Fallback MC';
  if (origen === 'fallback_n1') return 'Fallback N1';
  if (origen === 'n4_consenso') return 'N4 Consenso';
  if (origen === 'n4_desempate_mc_bloqueo') return 'N4 Utilidad';
  if (origen === 'n4_fallback_local') return 'N4 Fallback';
  return origen;
}

function claseOrigenTag(origen) {
  if (origen === 'auto_domino_2_fichas' || origen === 'tranca_100_segura') return 'gold';
  if (origen === 'solver_exacto') return 'blue';
  if (origen === 'n4_consenso') return 'green';
  return 'neutral';
}

function renderizarResumenCreenciasCompacto(creenciasResumen) {
  if (!creenciasResumen || typeof creenciasResumen !== 'object') return null;
  const porJugador =
    creenciasResumen.resumenProbabilistico && creenciasResumen.resumenProbabilistico.porJugador
      ? creenciasResumen.resumenProbabilistico.porJugador
      : null;
  const entradas = porJugador ? Object.entries(porJugador) : [];
  if (entradas.length === 0 && !creenciasResumen.totalDetectadas100) return null;

  return (
    <details className="bots-ia-creencias-details">
      <summary>
        Creencias del Tablero (Capa A 100% / Capa B)
        {creenciasResumen.totalDetectadas100 > 0 ? ` · ${creenciasResumen.totalDetectadas100} ficha(s) 100%` : ''}
      </summary>
      <div className="bots-ia-creencias-list">
        {entradas.map(([pid, info]) => {
          const det = Array.isArray(info.fichasDetectadas100) && info.fichasDetectadas100.length > 0
            ? info.fichasDetectadas100.map((f) => formatoFicha(f)).join(', ')
            : '—';
          const fallas = Array.isArray(info.fallasExtendidas100) && info.fallasExtendidas100.length > 0
            ? info.fallasExtendidas100.join(',')
            : '—';
          const prob = Array.isArray(info.pintasProbables) && info.pintasProbables.length > 0
            ? info.pintasProbables.slice(0, 3).map((p) => `${p.pinta}`).join(',')
            : '—';
          const evit = Array.isArray(info.pintasEvitadasProbables) && info.pintasEvitadasProbables.length > 0
            ? info.pintasEvitadasProbables.slice(0, 3).map((p) => `${p.pinta}`).join(',')
            : '—';
          const dob = Array.isArray(info.doblesPocoProbables) && info.doblesPocoProbables.length > 0
            ? info.doblesPocoProbables.slice(0, 3).map((d) => formatoFicha(d.ficha)).join(', ')
            : '—';
          return (
            <div key={pid} className="bots-ia-creencias-row">
              <strong>{info.nombre || pid}</strong> ({info.fichasEnMano}f):
              {' '}100%=[{det}] · fallas100=[{fallas}] · prob=[{prob}] · evit=[{evit}] · dob.bajos=[{dob}]
            </div>
          );
        })}
      </div>
    </details>
  );
}

function etiquetaCompuertaGeminiN4(geminiInfo) {
  if (!geminiInfo) return 'Sin datos Gemini';
  if (geminiInfo.omitidoPorConsensoLocal) return 'Gemini omitido (consenso local 3/3)';
  if (geminiInfo.consultado && geminiInfo.ok) return `Gemini intervino (${geminiInfo.tiempoMs || 0} ms)`;
  if (geminiInfo.consultado && !geminiInfo.ok) return 'Gemini falló → fallback local';
  if (geminiInfo.motivoCompuerta === 'mayoria_local_con_mc_claro') return 'Gemini omitido (mayoría + MC claro)';
  if (geminiInfo.motivoCompuerta === 'cupo_gemini_agotado') return 'Gemini omitido (cupo mano agotado)';
  if (geminiInfo.motivoCompuerta === 'gemini_no_disponible') return 'Gemini omitido (sin API key)';
  return `Gemini omitido (${geminiInfo.motivoCompuerta || 'compuerta'})`;
}

const AnalizadorIAModal = ({ onClose, tabInicial = 'coach' }) => {
  const {
    gameState,
    geminiDisponible,
    setPausado,
    setModoEntrenamiento,
    setVerFichasBots,
    consultarCoachMC,
    consultarCoachGemini,
    solicitarResumenMano,
    auditarPartidaMC,
    preguntarJugadaGemini
  } = useBotsAvanzados();

  const [tab, setTab] = useState(tabInicial);
  const [pasoSeleccionadoManual, setPasoSeleccionadoManual] = useState(null);
  const [auditandoVivo, setAuditandoVivo] = useState(false);
  const [auditoriaVivaState, setAuditoriaVivaState] = useState(null);
  const [errorAuditoriaViva, setErrorAuditoriaViva] = useState('');

  // Estado Pestaña 1: Coach Humano (anclado por turnoKey para bloqueo limpio)
  const [cargandoMC, setCargandoMC] = useState(false);
  const [resultadoMCState, setResultadoMCState] = useState(null);
  const [errorMC, setErrorMC] = useState('');
  const [miIdeaId, setMiIdeaId] = useState('');

  const [cargandoGemini, setCargandoGemini] = useState(false);
  const [resultadoGeminiState, setResultadoGeminiState] = useState(null);
  const [errorGemini, setErrorGemini] = useState('');

  // Estado Pestaña 2: Filas con detalle expandido
  const [detallesAbiertos, setDetallesAbiertos] = useState({});
  // Estado global de bloques MC / Gemini minimizados dentro de la modal
  const [bloquesMinimizados, setBloquesMinimizados] = useState({});
  const estaMinimizado = (clave) => Boolean(bloquesMinimizados[clave]);
  const toggleBloque = (clave) => {
    setBloquesMinimizados((prev) => ({ ...prev, [clave]: !prev[clave] }));
  };

  // Estado Pestaña 3: Resumen Post-Mano
  const [cargandoResumen, setCargandoResumen] = useState(false);
  const [resumenMano, setResumenMano] = useState(null);
  const [errorResumen, setErrorResumen] = useState('');

  // Ventana flotante: movible, redimensionable, modo compacto (lateral) y minimizable
  const [minimizado, setMinimizado] = useState(false);
  const [modoCompacto, setModoCompacto] = useState(false);
  const [arrastrando, setArrastrando] = useState(false);
  const [posicion, setPosicion] = useState(() => {
    if (typeof window === 'undefined') return { x: 40, y: 36 };
    const anchoInicial = Math.min(840, Math.max(360, window.innerWidth - 32));
    return {
      x: Math.max(12, Math.round((window.innerWidth - anchoInicial) / 2)),
      y: Math.max(12, Math.round(window.innerHeight * 0.06))
    };
  });
  const [tamano, setTamano] = useState(() => {
    if (typeof window === 'undefined') return { width: 840, height: 620 };
    return {
      width: Math.min(840, Math.max(360, window.innerWidth - 32)),
      height: Math.min(640, Math.max(320, Math.round(window.innerHeight * 0.84)))
    };
  });
  const modalRef = useRef(null);
  const dragRef = useRef(null);
  const resizeRef = useRef(null);

  // Arrastre y redimensionamiento sobre viewport nativo (portal en document.body)
  useEffect(() => {
    const onPointerMove = (e) => {
      if (dragRef.current) {
        const { startX, startY, origX, origY } = dragRef.current;
        const rect = modalRef.current ? modalRef.current.getBoundingClientRect() : null;
        const w = rect ? rect.width : 360;
        const h = rect ? rect.height : 60;
        const maxX = Math.max(8, window.innerWidth - Math.min(w, 220));
        const maxY = Math.max(8, window.innerHeight - Math.min(h, 54));
        const nextX = Math.max(8 - Math.max(0, w - 220), Math.min(maxX, origX + (e.clientX - startX)));
        const nextY = Math.max(8, Math.min(maxY, origY + (e.clientY - startY)));
        setPosicion({ x: Math.round(nextX), y: Math.round(nextY) });
      } else if (resizeRef.current) {
        const { startX, startY, origW, origH, origX, origY } = resizeRef.current;
        const maxW = Math.max(360, window.innerWidth - origX - 12);
        const maxH = Math.max(240, window.innerHeight - origY - 12);
        const nextW = Math.max(340, Math.min(maxW, origW + (e.clientX - startX)));
        const nextH = Math.max(240, Math.min(maxH, origH + (e.clientY - startY)));
        setTamano({ width: Math.round(nextW), height: Math.round(nextH) });
      }
    };

    const onPointerUp = () => {
      if (dragRef.current || resizeRef.current) {
        dragRef.current = null;
        resizeRef.current = null;
        setArrastrando(false);
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, []);

  const iniciarArrastre = (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (e.target && e.target.closest && e.target.closest('button')) return;
    e.preventDefault();
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: posicion.x,
      origY: posicion.y
    };
    setArrastrando(true);
  };

  const iniciarRedimension = (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    e.stopPropagation();
    const rect = modalRef.current ? modalRef.current.getBoundingClientRect() : null;
    resizeRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origW: rect ? rect.width : tamano.width,
      origH: rect ? rect.height : tamano.height,
      origX: posicion.x,
      origY: posicion.y
    };
    setArrastrando(true);
  };

  const toggleModoCompacto = () => {
    if (minimizado) {
      setMinimizado(false);
    }
    setModoCompacto((prev) => {
      const siguiente = !prev;
      if (typeof window !== 'undefined') {
        if (siguiente) {
          const anchoCompacto = Math.min(430, Math.max(340, window.innerWidth - 24));
          const altoCompacto = Math.min(540, Math.max(320, Math.round(window.innerHeight * 0.72)));
          setTamano({ width: anchoCompacto, height: altoCompacto });
          setPosicion({
            x: Math.max(12, window.innerWidth - anchoCompacto - 14),
            y: Math.max(12, Math.round(window.innerHeight * 0.08))
          });
        } else {
          const anchoNormal = Math.min(840, Math.max(360, window.innerWidth - 32));
          const altoNormal = Math.min(640, Math.max(320, Math.round(window.innerHeight * 0.84)));
          setTamano({ width: anchoNormal, height: altoNormal });
          setPosicion({
            x: Math.max(12, Math.round((window.innerWidth - anchoNormal) / 2)),
            y: Math.max(12, Math.round(window.innerHeight * 0.06))
          });
        }
      }
      return siguiente;
    });
  };

  // Pausa automática al abrir el modal y reanudación limpia al cerrar
  useEffect(() => {
    setPausado(true);
    return () => {
      setPausado(false);
    };
  }, [setPausado]);

  // Cierre con Escape
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const meta = (gameState && gameState.botsIaMeta) || {};
  const geminiActivo = Boolean(geminiDisponible || meta.geminiDisponible);
  const humanId = meta.humanPlayerId || 'HUMANO_IA';
  const esMiTurno = Boolean(gameState && !gameState.gameOver && !gameState.barajando && gameState.currentTurn === humanId);
  const historial = (gameState && gameState.historialDecisiones) || [];
  const modoEntrenamiento = Boolean(meta.modoEntrenamiento);
  const verFichasBots = Boolean(meta.verFichasBots);
  const pausado = Boolean(gameState && gameState.paused);
  const rondaTerminada = Boolean(gameState && gameState.gameOver);
  const ultimaDecision = historial.length > 0 ? historial[historial.length - 1] : null;
  const turnoKey = `${(gameState && gameState.roundNumber) || 0}-${historial.length}-${(gameState && gameState.currentTurn) || ''}`;
  const pasoConsultadoVivo =
    pasoSeleccionadoManual && pasoSeleccionadoManual <= historial.length
      ? pasoSeleccionadoManual
      : historial.length;
  const jugadaSeleccionadaVivo = pasoConsultadoVivo > 0 ? historial[pasoConsultadoVivo - 1] || null : null;
  const ocultoConsultaViva = Boolean(
    jugadaSeleccionadaVivo &&
    !jugadaSeleccionadaVivo.esHumano &&
    !verFichasBots &&
    !rondaTerminada
  );
  const auditoriaViva =
    auditoriaVivaState && auditoriaVivaState.turnoKey === turnoKey
      ? auditoriaVivaState.data
      : null;

  const handleAuditarManoEnVivo = async () => {
    if (auditandoVivo || historial.length === 0) return;
    setErrorAuditoriaViva('');
    setAuditandoVivo(true);
    try {
      const res = await auditarPartidaMC({
        playoutsPorOpcion: 100,
        enVivo: !rondaTerminada
      });
      if (!res || !res.ok || !res.auditoria) {
        setErrorAuditoriaViva((res && res.error) || 'No se pudo auditar la mano actual.');
      } else {
        setAuditoriaVivaState({ turnoKey, data: res.auditoria });
      }
    } catch (err) {
      setErrorAuditoriaViva(err.message || 'Error ejecutando auditoría Monte Carlo.');
    } finally {
      setAuditandoVivo(false);
    }
  };

  const resultadoMC = resultadoMCState && resultadoMCState.turnoKey === turnoKey ? resultadoMCState.data : null;
  const resultadoGemini = resultadoGeminiState && resultadoGeminiState.turnoKey === turnoKey ? resultadoGeminiState.data : null;
  const ideaActualKey = miIdeaId || '__SIN_IDEA__';
  const mcYaConsultado = Boolean(resultadoMC);
  const geminiYaConsultadoParaIdea = Boolean(
    resultadoGemini &&
    resultadoGeminiState &&
    resultadoGeminiState.ideaKey === ideaActualKey
  );

  const toggleDetalleJugada = (clave) => {
    setDetallesAbiertos((prev) => ({ ...prev, [clave]: !prev[clave] }));
  };

  const handleConsultarMC = async () => {
    if (mcYaConsultado || cargandoMC) return;
    setErrorMC('');
    setErrorGemini('');
    setCargandoMC(true);
    try {
      const res = await consultarCoachMC();
      if (!res.ok) {
        setErrorMC(res.error || 'No se pudo ejecutar Monte Carlo.');
      } else {
        setResultadoMCState({ turnoKey, data: res });
      }
    } catch (err) {
      setErrorMC(err.message || 'Error consultando Monte Carlo.');
    } finally {
      setCargandoMC(false);
    }
  };

  const handleConsultarGemini = async () => {
    if (geminiYaConsultadoParaIdea || cargandoGemini) return;
    setErrorGemini('');
    setCargandoGemini(true);
    try {
      let miIdeaObj = null;
      if (miIdeaId && resultadoMC && Array.isArray(resultadoMC.rankingMC)) {
        const encontrada = resultadoMC.rankingMC.find((op) => op.id === miIdeaId);
        if (encontrada) {
          miIdeaObj = { tile: encontrada.tile, extreme: encontrada.extreme };
        }
      }
      const res = await consultarCoachGemini(miIdeaObj);
      if (!res.ok) {
        setErrorGemini(res.error || 'No se pudo consultar a Gemini.');
      } else {
        setResultadoGeminiState({ turnoKey, ideaKey: ideaActualKey, data: res });
        if (!resultadoMC && res.rankingMC) {
          setResultadoMCState({
            turnoKey,
            data: {
              ok: true,
              fuenteSimulacion: res.fuenteSimulacion || 'monte_carlo',
              solverFinales: res.solverFinales || null,
              autoDomino2Fichas: res.autoDomino2Fichas || null,
              rankingMC: res.rankingMC,
              resumenMesa: res.resumenMesa || null,
              vetadasTranca: res.vetadasTranca || [],
              doctrinaSalida: res.doctrinaSalida || null,
              playoutsTotales: res.playoutsTotales || 0,
              tiempoMs: res.tiempoMcMs || 0
            }
          });
        }
      }
    } catch (err) {
      setErrorGemini(err.message || 'Error consultando Gemini.');
    } finally {
      setCargandoGemini(false);
    }
  };

  const handleGenerarResumen = async () => {
    setErrorResumen('');
    setCargandoResumen(true);
    try {
      const res = await solicitarResumenMano();
      if (!res.ok) {
        setErrorResumen(res.error || 'No se pudo generar el resumen.');
      } else {
        setResumenMano(res.resumen);
      }
    } catch (err) {
      setErrorResumen(err.message || 'Error solicitando resumen post-mano.');
    } finally {
      setCargandoResumen(false);
    }
  };

  const estiloVentana = minimizado
    ? {
        left: `${posicion.x}px`,
        top: `${posicion.y}px`,
        width: `${Math.min(460, typeof window !== 'undefined' ? window.innerWidth - 20 : 460)}px`
      }
    : {
        left: `${posicion.x}px`,
        top: `${posicion.y}px`,
        width: `${tamano.width}px`,
        height: `${tamano.height}px`
      };

  const contenido = (
    <div className="bots-ia-modal-floating-layer">
      <div
        ref={modalRef}
        className={`bots-ia-modal bots-ia-modal-floating ${minimizado ? 'minimized' : ''} ${modoCompacto ? 'compact' : ''} ${arrastrando ? 'dragging' : ''}`}
        style={estiloVentana}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="bots-ia-modal-head bots-ia-modal-drag-handle"
          onPointerDown={iniciarArrastre}
          title="Arrastra para mover la ventana y ver la mesa y las fichas"
        >
          <div className="bots-ia-modal-title">
            <GripHorizontal size={16} className="bots-ia-drag-icon" />
            <Brain size={19} />
            <span>{minimizado ? 'Analizador IA' : 'Analizador IA & Coach'}</span>
            {!rondaTerminada && (
              <button
                type="button"
                className={`bots-ia-paused-badge clickable ${pausado ? 'paused' : 'running'}`}
                onClick={() => setPausado(!pausado)}
                title={pausado ? 'Reanudar partida sin cerrar el analizador' : 'Pausar partida'}
              >
                {pausado ? <PauseCircle size={13} /> : <PlayCircle size={13} />}
                <span>{pausado ? 'En pausa' : 'En vivo'}</span>
              </button>
            )}
          </div>
          <div className="bots-ia-modal-head-actions">
            <button
              type="button"
              className={`bots-ia-close-btn ${modoCompacto && !minimizado ? 'active' : ''}`}
              onClick={toggleModoCompacto}
              title={modoCompacto ? 'Restaurar tamaño amplio centrado' : 'Acoplar lateral compacto para ver la mesa'}
              aria-label="Alternar vista lateral compacta"
            >
              <PanelRight size={16} />
            </button>
            <button
              type="button"
              className={`bots-ia-close-btn ${minimizado ? 'active' : ''}`}
              onClick={() => setMinimizado((prev) => !prev)}
              title={minimizado ? 'Expandir analizador' : 'Minimizar a barra flotante (ver mesa completa)'}
              aria-label={minimizado ? 'Expandir analizador' : 'Minimizar analizador'}
            >
              {minimizado ? <Maximize2 size={16} /> : <Minimize2 size={16} />}
            </button>
            <button type="button" className="bots-ia-close-btn" onClick={onClose} aria-label="Cerrar analizador" title="Cerrar analizador (Esc)">
              <X size={18} />
            </button>
          </div>
        </div>

        {minimizado ? (
          <div className="bots-ia-minimized-strip">
            {ultimaDecision ? (
              <div className="bots-ia-minimized-summary">
                <span className="bots-ia-minimized-move">
                  <strong>T{ultimaDecision.turno} · {ultimaDecision.jugadorNombre}:</strong>{' '}
                  {ultimaDecision.ficha
                    ? `${formatoFicha(ultimaDecision.ficha)} (${formatoLado(ultimaDecision.extremo)})`
                    : 'PASO'}
                </span>
                <span className="bots-ia-minimized-tags">
                  {ultimaDecision.nivel === 4 && <span className="bots-ia-tag n4">N4</span>}
                  <span className="bots-ia-tag neutral">{etiquetaOrigenDecision(ultimaDecision.origen)}</span>
                  {ultimaDecision.matrizNivel4 && !ultimaDecision.ocultoPorAntiSpoiler && (
                    <span className="bots-ia-tag green">
                      {ultimaDecision.matrizNivel4.votosGanadora}/{ultimaDecision.matrizNivel4.totalVotantes} votos
                    </span>
                  )}
                </span>
              </div>
            ) : (
              <span className="bots-ia-mini-hint">Sin jugadas registradas todavía. Arrastra esta barra donde quieras.</span>
            )}
            <button
              type="button"
              className="bots-ia-detail-toggle"
              onClick={() => setMinimizado(false)}
            >
              Ver detalle
            </button>
          </div>
        ) : (
          <>
            <div className="bots-ia-tabs">
          <button
            type="button"
            className={`bots-ia-tab ${tab === 'coach' ? 'active' : ''}`}
            onClick={() => setTab('coach')}
          >
            <Cpu size={15} /> Mi Turno (Coach)
          </button>
          <button
            type="button"
            className={`bots-ia-tab ${tab === 'historial' ? 'active' : ''}`}
            onClick={() => setTab('historial')}
          >
            <History size={15} /> Decisiones ({historial.length})
          </button>
          <button
            type="button"
            className={`bots-ia-tab ${tab === 'preguntar' ? 'active' : ''}`}
            onClick={() => setTab('preguntar')}
          >
            <MessageSquare size={15} /> Preguntar Jugada
          </button>
          <button
            type="button"
            className={`bots-ia-tab ${tab === 'resumen' ? 'active' : ''}`}
            onClick={() => setTab('resumen')}
          >
            <FileText size={15} /> Resumen Post-Mano
          </button>
        </div>

        <div className="bots-ia-modal-body">
          {/* PESTAÑA 1: COACH HUMANO */}
          {tab === 'coach' && (
            <div className="bots-ia-section">
              <p className="bots-ia-hint">
                Evalúa tu mano usando únicamente la <strong>Memoria Pública</strong> y tus fichas privadas (100% juego limpio, nunca ve manos ocultas de los bots).
              </p>

              {!esMiTurno ? (
                <div className="bots-ia-empty">
                  El Coach está disponible cuando es tu turno activo. Puedes revisar el historial de decisiones en la pestaña siguiente.
                </div>
              ) : (
                <>
                  <div className="bots-ia-coach-actions">
                    <button
                      type="button"
                      className="bots-ia-btn primary"
                      onClick={handleConsultarMC}
                      disabled={cargandoMC || mcYaConsultado}
                      title={mcYaConsultado ? 'Monte Carlo ya evaluado para este turno' : 'Simular todas las jugadas legales de este turno'}
                    >
                      {mcYaConsultado ? <Check size={16} /> : <Cpu size={16} />}
                      <span>
                        {cargandoMC
                          ? 'Simulando Monte Carlo...'
                          : mcYaConsultado
                            ? 'Monte Carlo evaluado'
                            : 'Consultar Monte Carlo (Backend)'}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="bots-ia-btn secondary"
                      onClick={handleConsultarGemini}
                      disabled={cargandoGemini || !geminiDisponible || geminiYaConsultadoParaIdea}
                      title={
                        !geminiDisponible
                          ? 'Configura GEMINI_API_KEY en el servidor'
                          : geminiYaConsultadoParaIdea
                            ? 'Gemini ya consultado en este turno (marca otra opción en "Mi idea" para comparar)'
                            : 'Pedir análisis táctico independiente a Gemini'
                      }
                    >
                      {geminiYaConsultadoParaIdea ? <Check size={16} /> : <Sparkles size={16} />}
                      <span>
                        {cargandoGemini
                          ? 'Consultando Gemini...'
                          : geminiYaConsultadoParaIdea
                            ? 'Gemini consultado'
                            : resultadoGemini && miIdeaId
                              ? 'Comparar mi idea con Gemini'
                              : 'Consultar Gemini'}
                      </span>
                    </button>
                  </div>

                  {errorMC && <div className="bots-ia-alert error">{errorMC}</div>}
                  {errorGemini && <div className="bots-ia-alert error">{errorGemini}</div>}

                  {resultadoMC && resultadoMC.autoDomino2Fichas && resultadoMC.autoDomino2Fichas.encontrada && (
                    <div className="bots-ia-info-box bots-ia-auto-domino-box">
                      <strong>🏆 Auto-dominó garantizado en 2 turnos:</strong> {resultadoMC.autoDomino2Fichas.razon}
                    </div>
                  )}

                  {resultadoMC && resultadoMC.doctrinaSalida && (
                    <div className="bots-ia-info-box">
                      <strong>Doctrina de Salida:</strong> {formatoFicha(resultadoMC.doctrinaSalida.tile)} — {resultadoMC.doctrinaSalida.descripcion}
                    </div>
                  )}

                  {resultadoMC && resultadoMC.resumenMesa && (
                    <div className="bots-ia-mesa-resumen">
                      <div className="bots-ia-mesa-resumen-row">
                        <span>
                          <strong>Mesa:</strong>{' '}
                          {resultadoMC.resumenMesa.totalFichasEnMesa === 0
                            ? 'Vacía (salida)'
                            : `Extremos ${resultadoMC.resumenMesa.extremos.leftValue} | ${resultadoMC.resumenMesa.extremos.rightValue} (${resultadoMC.resumenMesa.totalFichasEnMesa}/28)`}
                        </span>
                        {resultadoMC.resumenMesa.pintasMuertas && resultadoMC.resumenMesa.pintasMuertas.length > 0 && (
                          <span>
                            <strong>Muertas:</strong> {resultadoMC.resumenMesa.pintasMuertas.join(', ')}
                          </span>
                        )}
                      </div>
                      {(resultadoMC.resumenMesa.rolMano || resultadoMC.resumenMesa.alertaRivalUnaFicha) && (
                        <div className="bots-ia-tactical-strip">
                          {resultadoMC.resumenMesa.rolMano && (
                            <span className={`bots-ia-tag ${resultadoMC.resumenMesa.rolMano.miEquipoEsMano ? 'green' : 'blue'}`}>
                              {etiquetaRolMano(resultadoMC.resumenMesa.rolMano)}
                              {resultadoMC.resumenMesa.rolMano.salidorNombre
                                ? ` · Salidor: ${resultadoMC.resumenMesa.rolMano.salidorNombre}`
                                : ''}
                            </span>
                          )}
                          {resultadoMC.resumenMesa.alertaRivalUnaFicha &&
                            resultadoMC.resumenMesa.alertaRivalUnaFicha.rivalSiguienteA1Ficha && (
                              <span className="bots-ia-tag warn">
                                ⚠️ Rival sig. a 1 ficha
                                {typeof resultadoMC.resumenMesa.alertaRivalUnaFicha.ultimaPintaRivalSiguiente === 'number'
                                  ? ` · pinta ${resultadoMC.resumenMesa.alertaRivalUnaFicha.ultimaPintaRivalSiguiente}`
                                  : ''}
                              </span>
                            )}
                          {resultadoMC.resumenMesa.alertaRivalUnaFicha &&
                            resultadoMC.resumenMesa.alertaRivalUnaFicha.companeroA1Ficha && (
                              <span className="bots-ia-tag green">
                                Compañero a 1 ficha
                                {typeof resultadoMC.resumenMesa.alertaRivalUnaFicha.ultimaPintaCompanero === 'number'
                                  ? ` · pinta ${resultadoMC.resumenMesa.alertaRivalUnaFicha.ultimaPintaCompanero}`
                                  : ''}
                              </span>
                            )}
                        </div>
                      )}
                      <div className="bots-ia-mesa-actores">
                        {(resultadoMC.resumenMesa.actores || []).map((a) => (
                          <span key={a.nombre} className="bots-ia-actor-chip">
                            <b>{a.rol}</b> ({a.nombre}, {a.fichas}f)
                            {a.pintasAbiertas && a.pintasAbiertas.length > 0 ? ` · abrió: ${a.pintasAbiertas.join(',')}` : ''}
                            {a.fallas && a.fallas.length > 0 ? ` · falla: ${a.fallas.join(',')}` : ''}
                          </span>
                        ))}
                      </div>
                      {renderizarResumenCreenciasCompacto(resultadoMC.resumenMesa.creenciasResumen)}
                    </div>
                  )}

                  {resultadoMC && resultadoMC.rankingMC && resultadoMC.rankingMC.length > 0 && (() => {
                    const mcMin = estaMinimizado('coach_mc');
                    const topMcItem = resultadoMC.rankingMC[0];
                    const esSolverCoach = resultadoMC.fuenteSimulacion === 'solver_exacto' && Boolean(resultadoMC.solverFinales);
                    const esSolverExactoCoach = Boolean(esSolverCoach && resultadoMC.solverFinales.esExacto);
                    return (
                      <div className={`bots-ia-mc-block bots-ia-collapsible-card ${mcMin ? 'is-collapsed' : ''}`}>
                        <div className="bots-ia-block-head">
                          <div className="bots-ia-collapsible-title">
                            <strong>
                              {esSolverCoach
                                ? `${esSolverExactoCoach ? 'Solver Exacto α-β' : 'Solver Finales α-β'} (${resultadoMC.solverFinales.mundosEvaluados} mundos · ${resultadoMC.solverFinales.nodosEvaluados} nodos · ${resultadoMC.tiempoMs || 0} ms)`
                                : `Ranking MC Ponderado (${resultadoMC.playoutsTotales || topMcItem.playouts || 0} sims · ${resultadoMC.tiempoMs || 0} ms)`}
                            </strong>
                            {esSolverCoach && (
                              <span className="bots-ia-tag blue">
                                {esSolverExactoCoach ? 'Exacto' : 'Ponderado Capa B'}
                              </span>
                            )}
                            {mcMin && topMcItem && (
                              <span className="bots-ia-tag green">
                                #1 {formatoFicha(topMcItem.tile)} ({formatoLado(topMcItem.extreme)}) · {topMcItem.winRatePct}% ({formatoDifPuntos(topMcItem.difPuntosProm)} pts)
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            className="bots-ia-detail-toggle"
                            onClick={() => toggleBloque('coach_mc')}
                            aria-expanded={!mcMin}
                            title={mcMin ? 'Maximizar respuesta de Monte Carlo' : 'Minimizar respuesta de Monte Carlo'}
                          >
                            <span>{mcMin ? 'Maximizar' : 'Minimizar'}</span>
                            {mcMin ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
                          </button>
                        </div>
                        {!mcMin && (
                          <>
                            <span className="bots-ia-mini-hint">Marca tu idea tentativa si quieres que Gemini la compare</span>
                            <table className="bots-ia-table">
                              <thead>
                                <tr>
                                  <th>Mi idea</th>
                                  <th>Ficha</th>
                                  <th>Lado</th>
                                  <th title="Porcentaje de rondas simuladas que gana tu pareja (± margen estadístico al 95%)">
                                    % Victoria
                                  </th>
                                  <th title="Promedio de puntos netos por ronda (+puntos ganados / -puntos perdidos)">
                                    Dif. Pts
                                  </th>
                                  <th title="Nueva punta dejada: cuántas fichas de respaldo conservas tú y cuántas quedan en manos ajenas">
                                    Punta / Respaldo
                                  </th>
                                  <th title="Señales tácticas 100% objetivas deducidas de tu mano y la Memoria Pública">
                                    Señales Tácticas
                                  </th>
                                </tr>
                              </thead>
                              <tbody>
                                {resultadoMC.rankingMC.map((op) => {
                                  const tieneSenal = Boolean(
                                    op.pinchaRivalSiguiente ||
                                    op.tranca100Segura ||
                                    op.mataLaPinta ||
                                    op.esCuadre ||
                                    op.fichaCuadreSiguiente ||
                                    op.apoyaCompanero ||
                                    op.cortaRival ||
                                    op.tapaCompanero ||
                                    op.companeroFalla
                                  );
                                  return (
                                    <tr key={op.id}>
                                      <td>
                                        <input
                                          type="radio"
                                          name="miIdeaCoach"
                                          checked={miIdeaId === op.id}
                                          onChange={() => setMiIdeaId(op.id)}
                                        />
                                      </td>
                                      <td><strong>{formatoFicha(op.tile)}</strong></td>
                                      <td>{formatoLado(op.extreme)}</td>
                                      <td>
                                        <strong>{op.winRatePct}%</strong>
                                        {!esSolverExactoCoach && typeof op.margenErrorPct === 'number' && (
                                          <span className="bots-ia-mc-margin"> ±{op.margenErrorPct}%</span>
                                        )}
                                      </td>
                                      <td>{formatoDifPuntos(op.difPuntosProm)}</td>
                                      <td>
                                        {op.nuevaPunta !== null && op.nuevaPunta !== undefined ? (
                                          <span className="bots-ia-respaldo-cell">
                                            <b>{op.nuevaPunta}</b>: {op.respaldoPropio ?? 0} tuyas · {op.oxigenoAjeno ?? '?'} ajenas
                                          </span>
                                        ) : '—'}
                                      </td>
                                      <td className="bots-ia-signals-cell">
                                        {op.pinchaRivalSiguiente && <span className="bots-ia-tag green">Pinche 100%</span>}
                                        {op.tranca100Segura && <span className="bots-ia-tag gold">Tranca 100%</span>}
                                        {typeof op.probCierre100Pct === 'number' && op.probCierre100Pct > 0 && (
                                          <span className="bots-ia-tag gold">Cierre 100: {op.probCierre100Pct}%</span>
                                        )}
                                        {op.mataLaPinta && <span className="bots-ia-tag gold">Mata pinta</span>}
                                        {op.esCuadre && <span className="bots-ia-tag blue">Cuadre</span>}
                                        {op.fichaCuadreSiguiente && (
                                          <span className="bots-ia-tag blue">Cuadre listo {op.fichaCuadreSiguiente}</span>
                                        )}
                                        {op.apoyaCompanero && <span className="bots-ia-tag green">Apoya comp.</span>}
                                        {op.cortaRival && <span className="bots-ia-tag neutral">Corta rival</span>}
                                        {op.tapaCompanero && <span className="bots-ia-tag warn">Tapa comp.</span>}
                                        {op.companeroFalla && <span className="bots-ia-tag warn">Falla comp.</span>}
                                        {!tieneSenal && '—'}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                            <p className="bots-ia-mc-legend">
                              <strong>Lectura:</strong> Un solo clic ejecuta ~600 simulaciones por opción (margen ±3–4%) respetando solo fallas confirmadas. Si dos opciones están dentro del margen ±%, prioriza <em>Señales Tácticas</em> (cuadre listo, respaldo propio, cortar rival, no tapar al compañero) y consulta a <strong>Gemini</strong>.
                            </p>
                            <div className="bots-ia-collapse-footer">
                              <button
                                type="button"
                                className="bots-ia-detail-toggle"
                                onClick={() => toggleBloque('coach_mc')}
                              >
                                <span>Minimizar Monte Carlo</span>
                                <ChevronUp size={14} />
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })()}

                  {resultadoMC && resultadoMC.vetadasTranca && resultadoMC.vetadasTranca.length > 0 && (
                    <div className="bots-ia-alert warn">
                      Trancas descartadas por no garantizar 100% de victoria:{' '}
                      {resultadoMC.vetadasTranca.map((v) => `${formatoFicha(v.tile)} (${formatoLado(v.extreme)})`).join(', ')}
                    </div>
                  )}

                  {resultadoGemini && resultadoGemini.respuesta && (() => {
                    const topMC = resultadoMC && Array.isArray(resultadoMC.rankingMC) ? resultadoMC.rankingMC[0] : null;
                    const coincideConMC = Boolean(
                      topMC &&
                      resultadoGemini.respuesta.opcionElegidaId &&
                      resultadoGemini.respuesta.opcionElegidaId === topMC.id
                    );
                    const gemMin = estaMinimizado('coach_gemini');
                    return (
                      <div className={`bots-ia-gemini-box bots-ia-collapsible-card ${gemMin ? 'is-collapsed' : ''}`}>
                        <div className="bots-ia-gemini-head bots-ia-head-between">
                          <div className="bots-ia-collapsible-title">
                            <Sparkles size={16} />
                            <strong>Recomendación Gemini: {resultadoGemini.respuesta.ficha} ({resultadoGemini.respuesta.lado})</strong>
                            <span className="bots-ia-pill neutral">
                              Confianza {Math.round((resultadoGemini.respuesta.confianza || 0) * 100)}%
                            </span>
                            {topMC && (
                              <span className={`bots-ia-pill ${coincideConMC ? 'ok' : 'warn'}`}>
                                {coincideConMC ? 'Coincide con MC' : 'Criterio propio ≠ MC'}
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            className="bots-ia-detail-toggle"
                            onClick={() => toggleBloque('coach_gemini')}
                            aria-expanded={!gemMin}
                            title={gemMin ? 'Maximizar respuesta de Gemini' : 'Minimizar respuesta de Gemini'}
                          >
                            <span>{gemMin ? 'Maximizar' : 'Minimizar'}</span>
                            {gemMin ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
                          </button>
                        </div>
                        {!gemMin && (
                          <>
                            <p>{resultadoGemini.respuesta.motivoPrincipal}</p>
                            {resultadoGemini.respuesta.evaluacionMiIdea && (
                              <p className="bots-ia-mi-idea">
                                <strong>Sobre tu idea:</strong> {resultadoGemini.respuesta.evaluacionMiIdea}
                              </p>
                            )}
                            {Array.isArray(resultadoGemini.respuesta.comparativaOpciones) && resultadoGemini.respuesta.comparativaOpciones.length > 0 && (
                              <ul className="bots-ia-list">
                                {resultadoGemini.respuesta.comparativaOpciones.map((linea, idx) => (
                                  <li key={idx}>{linea}</li>
                                ))}
                              </ul>
                            )}
                            <div className="bots-ia-collapse-footer">
                              <button
                                type="button"
                                className="bots-ia-detail-toggle"
                                onClick={() => toggleBloque('coach_gemini')}
                              >
                                <span>Minimizar Gemini</span>
                                <ChevronUp size={14} />
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })()}
                </>
              )}
            </div>
          )}

          {/* PESTAÑA 2: HISTORIAL DE DECISIONES */}
          {tab === 'historial' && (
            <div className="bots-ia-section">
              <div className="bots-ia-training-bar">
                <div>
                  <strong>Protección Anti-Spoiler:</strong>{' '}
                  {rondaTerminada
                    ? 'Ronda finalizada — análisis completo visible.'
                    : modoEntrenamiento
                      ? 'Modo Entrenamiento activo (muestra alternativas de bots).'
                      : 'Juego limpio activo (alternativas ocultas hasta terminar la mano).'}
                </div>
                {!rondaTerminada && (
                  <button
                    type="button"
                    className={`bots-ia-btn small ${modoEntrenamiento ? 'secondary' : 'outline'}`}
                    onClick={() => setModoEntrenamiento(!modoEntrenamiento)}
                  >
                    {modoEntrenamiento ? <Eye size={14} /> : <EyeOff size={14} />}
                    <span>{modoEntrenamiento ? 'Entrenamiento ON' : 'Activar Entrenamiento'}</span>
                  </button>
                )}
              </div>

              {historial.length === 0 ? (
                <div className="bots-ia-empty">Aún no se han registrado jugadas en esta mano.</div>
              ) : (
                <div className="bots-ia-history-list">
                  {[...historial].reverse().map((entry) => {
                    const claveFila = `${entry.manoNumero}-${entry.turno}`;
                    const abierto = Boolean(detallesAbiertos[claveFila]);
                    const pub = entry.detallePublico || null;
                    const eventos = (pub && Array.isArray(pub.eventosPublicos)) ? pub.eventosPublicos : [];

                    return (
                      <div key={claveFila} className={`bots-ia-history-item ${abierto ? 'expanded' : ''}`}>
                        <div className="bots-ia-history-top">
                          <span className="bots-ia-history-title">
                            <strong>T{entry.turno} · {entry.jugadorNombre}</strong>{' '}
                            {entry.ficha ? `${formatoFicha(entry.ficha)} (${formatoLado(entry.extremo)})` : 'PASO'}
                            {eventos.map((ev, idx) => (
                              <span
                                key={idx}
                                className={`bots-ia-tag ${
                                  ev.includes('tranca') || ev.includes('Tranca') || ev.includes('muerta')
                                    ? 'gold'
                                    : ev.includes('Dominó')
                                      ? 'green'
                                      : 'blue'
                                }`}
                              >
                                {ev}
                              </span>
                            ))}
                          </span>
                          <span className="bots-ia-history-badges">
                            {entry.nivel === 4 && <span className="bots-ia-tag n4">N4</span>}
                            <span className={`bots-ia-tag ${claseOrigenTag(entry.origen)}`}>{etiquetaOrigenDecision(entry.origen)}</span>
                            {!entry.ocultoPorAntiSpoiler && entry.fuenteSimulacion === 'solver_exacto' && entry.origen !== 'solver_exacto' && (
                              <span className="bots-ia-tag blue">Solver α-β</span>
                            )}
                            {entry.usoGemini && <span className="bots-ia-tag gold">Gemini</span>}
                            {typeof entry.tiempoMs === 'number' && (
                              <span className="bots-ia-mini-hint">{entry.tiempoMs} ms</span>
                            )}
                            <button
                              type="button"
                              className="bots-ia-detail-toggle"
                              onClick={() => {
                                setPasoSeleccionadoManual(entry.turno);
                                setTab('preguntar');
                              }}
                              title="Preguntar en caliente a Gemini sobre esta jugada"
                            >
                              <MessageSquare size={13} />
                              <span>Preguntar</span>
                            </button>
                            <button
                              type="button"
                              className="bots-ia-detail-toggle"
                              onClick={() => toggleDetalleJugada(claveFila)}
                              aria-expanded={abierto}
                            >
                              <span>{abierto ? 'Ocultar' : 'Detalles'}</span>
                              {abierto ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                            </button>
                          </span>
                        </div>

                        <p className="bots-ia-history-reason">
                          {(pub && pub.resumenPublico) || entry.motivo}
                        </p>

                        {abierto && (
                          <div className="bots-ia-detail-panel">
                            {pub && (
                              <div className="bots-ia-detail-meta">
                                {pub.extremosAntes && pub.extremosAntes.leftValue !== null && (
                                  <span>
                                    <strong>Extremos:</strong>{' '}
                                    {pub.extremosAntes.leftValue}|{pub.extremosAntes.rightValue} → {pub.extremosDespues.leftValue}|{pub.extremosDespues.rightValue}
                                  </span>
                                )}
                                {typeof pub.fichasRestantes === 'number' && (
                                  <span>
                                    <strong>Quedan:</strong> {pub.fichasRestantes} {pub.fichasRestantes === 1 ? 'ficha' : 'fichas'}
                                  </span>
                                )}
                                {pub.nuevaPunta !== null && pub.nuevaPunta !== undefined && typeof pub.pintasEnMesaPunta === 'number' && (
                                  <span>
                                    <strong>Pinta {pub.nuevaPunta} en mesa:</strong> {pub.pintasEnMesaPunta}/7
                                  </span>
                                )}
                              </div>
                            )}

                            {!entry.ocultoPorAntiSpoiler && (
                              <>
                                {(entry.rolMano || entry.alertaRivalUnaFicha || (entry.autoDomino2Fichas && entry.autoDomino2Fichas.encontrada) || entry.solverFinales) && (
                                  <div className="bots-ia-tactical-strip">
                                    {entry.rolMano && (
                                      <span className={`bots-ia-tag ${entry.rolMano.miEquipoEsMano ? 'green' : 'blue'}`}>
                                        {etiquetaRolMano(entry.rolMano)}
                                      </span>
                                    )}
                                    {entry.alertaRivalUnaFicha && entry.alertaRivalUnaFicha.rivalSiguienteA1Ficha && (
                                      <span className="bots-ia-tag warn">
                                        ⚠️ Rival sig. a 1 ficha
                                        {typeof entry.alertaRivalUnaFicha.ultimaPintaRivalSiguiente === 'number'
                                          ? ` (pinta ${entry.alertaRivalUnaFicha.ultimaPintaRivalSiguiente})`
                                          : ''}
                                      </span>
                                    )}
                                    {entry.autoDomino2Fichas && entry.autoDomino2Fichas.encontrada && (
                                      <span className="bots-ia-tag gold">🏆 Auto-dominó 2 fichas</span>
                                    )}
                                    {entry.solverFinales && (
                                      <span className="bots-ia-tag blue">
                                        🧮 {entry.solverFinales.esExacto ? 'Solver Exacto α-β' : 'Solver α-β'} · {entry.solverFinales.mundosEvaluados} mundos · {entry.solverFinales.nodosEvaluados} nodos
                                        {entry.solverFinales.probCierre100Pct > 0 ? ` · Cierre 100: ${entry.solverFinales.probCierre100Pct}%` : ''}
                                      </span>
                                    )}
                                  </div>
                                )}

                                {entry.motivo && (
                                  <p className="bots-ia-detail-engine">
                                    <strong>Criterio del motor:</strong> {entry.motivo}
                                  </p>
                                )}

                                {entry.vetadasTranca > 0 && (
                                  <div className="bots-ia-detail-veto">
                                    Se vetó {entry.vetadasTranca} opción(es) de tranca por no garantizar 100% de victoria en el peor caso.
                                  </div>
                                )}

                                {entry.matrizNivel4 && (
                                  <div className="bots-ia-n4-matrix-box">
                                    <div className="bots-ia-n4-matrix-head">
                                      <strong>Orquestador Nivel 4 — {entry.matrizNivel4.reglaAplicada}</strong>
                                      <span className="bots-ia-n4-badges-inline">
                                        <span className={`bots-ia-tag ${entry.matrizNivel4.votosGanadora >= 3 ? 'green' : 'blue'}`}>
                                          Votos: {entry.matrizNivel4.votosGanadora}/{entry.matrizNivel4.totalVotantes}
                                        </span>
                                        <span className={`bots-ia-tag ${entry.matrizNivel4.gemini && entry.matrizNivel4.gemini.consultado && entry.matrizNivel4.gemini.ok ? 'gold' : 'neutral'}`}>
                                          {etiquetaCompuertaGeminiN4(entry.matrizNivel4.gemini)}
                                        </span>
                                      </span>
                                    </div>

                                    {entry.matrizNivel4.pasos && (
                                      <div className="bots-ia-n4-steps-grid">
                                        {entry.matrizNivel4.pasos.paso1 && (
                                          <div className="bots-ia-n4-step-card">
                                            <div className="bots-ia-n4-step-title">Paso 1 · Estadística</div>
                                            <div className="bots-ia-n4-step-pick">
                                              {formatoFicha(entry.matrizNivel4.pasos.paso1.tile)} ({formatoLado(entry.matrizNivel4.pasos.paso1.extreme)})
                                            </div>
                                            <div className="bots-ia-n4-step-meta">
                                              Puntaje: {entry.matrizNivel4.pasos.paso1.puntaje}
                                            </div>
                                          </div>
                                        )}

                                        {entry.matrizNivel4.pasos.paso2 && (
                                          <div className="bots-ia-n4-step-card">
                                            <div className="bots-ia-n4-step-title">
                                              Paso 2 · {entry.matrizNivel4.pasos.paso2.nombre || 'Monte Carlo'}
                                            </div>
                                            <div className="bots-ia-n4-step-pick">
                                              {entry.matrizNivel4.pasos.paso2.ok
                                                ? `${formatoFicha(entry.matrizNivel4.pasos.paso2.tile)} (${formatoLado(entry.matrizNivel4.pasos.paso2.extreme)})`
                                                : 'Sin muestras'}
                                            </div>
                                            <div className="bots-ia-n4-step-meta">
                                              {entry.matrizNivel4.pasos.paso2.ok
                                                ? `${entry.matrizNivel4.pasos.paso2.winRatePct}% · ${formatoDifPuntos(entry.matrizNivel4.pasos.paso2.difPuntosProm)} pts · brecha ${entry.matrizNivel4.pasos.paso2.brechaMcPct}% (${entry.matrizNivel4.pasos.paso2.playouts} ${entry.matrizNivel4.pasos.paso2.fuenteSimulacion === 'solver_exacto' ? 'mundos' : 'sims'})`
                                                : entry.matrizNivel4.pasos.paso2.motivo}
                                            </div>
                                          </div>
                                        )}

                                        {entry.matrizNivel4.pasos.paso3 && (
                                          <div className="bots-ia-n4-step-card">
                                            <div className="bots-ia-n4-step-title">Paso 3 · Gemini API</div>
                                            <div className="bots-ia-n4-step-pick">
                                              {entry.matrizNivel4.pasos.paso3.ok
                                                ? `${formatoFicha(entry.matrizNivel4.pasos.paso3.tile)} (${formatoLado(entry.matrizNivel4.pasos.paso3.extreme)})`
                                                : (entry.matrizNivel4.pasos.paso3.consultado ? 'Fallback local' : 'Omitido')}
                                            </div>
                                            <div className="bots-ia-n4-step-meta">
                                              {entry.matrizNivel4.pasos.paso3.ok && typeof entry.matrizNivel4.pasos.paso3.confianza === 'number'
                                                ? `Confianza ${Math.round(entry.matrizNivel4.pasos.paso3.confianza * 100)}%`
                                                : entry.matrizNivel4.pasos.paso3.motivo}
                                            </div>
                                          </div>
                                        )}

                                        {entry.matrizNivel4.pasos.paso4 && (
                                          <div className="bots-ia-n4-step-card">
                                            <div className="bots-ia-n4-step-title">Paso 4 · Cooperativa</div>
                                            <div className="bots-ia-n4-step-pick">
                                              {formatoFicha(entry.matrizNivel4.pasos.paso4.tile)} ({formatoLado(entry.matrizNivel4.pasos.paso4.extreme)})
                                            </div>
                                            <div className="bots-ia-n4-step-meta">
                                              Coop: {entry.matrizNivel4.pasos.paso4.puntaje} · Bloq: +{entry.matrizNivel4.pasos.paso4.bonoBloqueo}
                                              {entry.matrizNivel4.pasos.paso4.juegoAvanzado ? ' · Avanzado' : ''}
                                              {entry.matrizNivel4.pasos.paso4.enDesventaja ? ' · Desventaja' : ''}
                                            </div>
                                          </div>
                                        )}
                                      </div>
                                    )}

                                    {entry.matrizNivel4.utilidadNormalizada && (
                                      <div className="bots-ia-n4-util-strip">
                                        <span className="bots-ia-tag blue">
                                          Fase: {entry.matrizNivel4.utilidadNormalizada.fase || 'N/D'}
                                        </span>
                                        {entry.matrizNivel4.utilidadNormalizada.pesosAplicados && (
                                          <span className="bots-ia-mini-hint">
                                            Pesos: sim {Math.round((entry.matrizNivel4.utilidadNormalizada.pesosAplicados.sim || 0) * 100)}% · gem {Math.round((entry.matrizNivel4.utilidadNormalizada.pesosAplicados.gem || 0) * 100)}% · coop {Math.round((entry.matrizNivel4.utilidadNormalizada.pesosAplicados.coop || 0) * 100)}% · est {Math.round((entry.matrizNivel4.utilidadNormalizada.pesosAplicados.est || 0) * 100)}%
                                          </span>
                                        )}
                                        {entry.matrizNivel4.utilidadNormalizada.salvaguardaConsensoActivada && (
                                          <span className="bots-ia-tag gold">Salvaguarda de puntos</span>
                                        )}
                                      </div>
                                    )}

                                    {Array.isArray(entry.matrizNivel4.tablaDecision) && entry.matrizNivel4.tablaDecision.length > 0 && (
                                      <div className="bots-ia-n4-table-wrap">
                                        <table className="bots-ia-table bots-ia-n4-table">
                                          <thead>
                                            <tr>
                                              <th>Jugada</th>
                                              <th>Votos</th>
                                              <th>Win %</th>
                                              <th>Dif. Pts</th>
                                              <th>U_sim</th>
                                              <th>U_gem</th>
                                              <th>U_coop</th>
                                              <th>U_est</th>
                                              <th>U. Final</th>
                                            </tr>
                                          </thead>
                                          <tbody>
                                            {entry.matrizNivel4.tablaDecision.slice(0, 5).map((fila) => (
                                              <tr key={fila.claveJugada} className={fila.esGanadora ? 'n4-winner-row' : ''}>
                                                <td>
                                                  <strong>{formatoFicha(fila.tile)}</strong> ({formatoLado(fila.extreme)})
                                                </td>
                                                <td>
                                                  <b>{fila.totalVotos}</b>
                                                  {fila.votosEtiquetas && fila.votosEtiquetas.length > 0
                                                    ? ` (${fila.votosEtiquetas.join(', ')})`
                                                    : ''}
                                                </td>
                                                <td>{fila.winRateMc}%</td>
                                                <td>{formatoDifPuntos(fila.difPuntosPromMc)}</td>
                                                <td>{fila.uSim !== null && fila.uSim !== undefined ? fila.uSim : '—'}</td>
                                                <td>{fila.uGem !== null && fila.uGem !== undefined ? fila.uGem : '—'}</td>
                                                <td>{fila.uCoop !== null && fila.uCoop !== undefined ? fila.uCoop : '—'}</td>
                                                <td>{fila.uEst !== null && fila.uEst !== undefined ? fila.uEst : '—'}</td>
                                                <td><strong>{fila.utilidadFinal ?? fila.puntajeCompuesto}</strong></td>
                                              </tr>
                                            ))}
                                          </tbody>
                                        </table>
                                      </div>
                                    )}
                                  </div>
                                )}

                                {renderizarResumenCreenciasCompacto(entry.creenciasResumen)}

                                {entry.rankingMC && entry.rankingMC.length > 0 && (() => {
                                  const claveMc = `dec_mc_${claveFila}`;
                                  const minMc = estaMinimizado(claveMc);
                                  return (
                                    <div className="bots-ia-detail-block">
                                      <div className="bots-ia-head-between">
                                        <strong>Alternativas evaluadas (Monte Carlo — {entry.rankingMC.length}):</strong>
                                        <button
                                          type="button"
                                          className="bots-ia-detail-toggle"
                                          onClick={() => toggleBloque(claveMc)}
                                          aria-expanded={!minMc}
                                        >
                                          <span>{minMc ? 'Maximizar MC' : 'Minimizar MC'}</span>
                                          {minMc ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
                                        </button>
                                      </div>
                                      {!minMc && (
                                        <>
                                          <div className="bots-ia-mini-mc">
                                            {entry.rankingMC.map((op) => (
                                              <span key={op.id} className="bots-ia-mc-chip">
                                                {formatoFicha(op.tile)} ({formatoLado(op.extreme)}): <b>{op.winRatePct}%</b> ({op.difPuntosProm >= 0 ? `+${op.difPuntosProm}` : op.difPuntosProm} pts)
                                                {op.pinchaRivalSiguiente ? ' · Pinche' : ''}
                                                {op.tranca100Segura ? ' · Tranca 100%' : ''}
                                              </span>
                                            ))}
                                          </div>
                                          <div className="bots-ia-collapse-footer">
                                            <button
                                              type="button"
                                              className="bots-ia-detail-toggle"
                                              onClick={() => toggleBloque(claveMc)}
                                            >
                                              <span>Minimizar MC</span>
                                              <ChevronUp size={13} />
                                            </button>
                                          </div>
                                        </>
                                      )}
                                    </div>
                                  );
                                })()}

                                {entry.rankingN1 && entry.rankingN1.length > 0 && (
                                  <div className="bots-ia-detail-block">
                                    <strong>Alternativas evaluadas (Heurística N1):</strong>
                                    <div className="bots-ia-mini-mc">
                                      {entry.rankingN1.slice(0, 5).map((op, idx) => (
                                        <span key={idx} className="bots-ia-mc-chip">
                                          {formatoFicha(op.tile)} ({formatoLado(op.extreme)}): <b>{op.score} pts</b>
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                )}

                                {entry.respuestaGemini && (() => {
                                  const claveGem = `dec_gem_${claveFila}`;
                                  const minGem = estaMinimizado(claveGem);
                                  return (
                                    <div className="bots-ia-detail-gemini">
                                      <div className="bots-ia-head-between">
                                        <div className="bots-ia-mini-gemini">
                                          <Sparkles size={13} />
                                          <strong>Análisis Gemini ({Math.round((entry.respuestaGemini.confianza || 0) * 100)}%)</strong>
                                        </div>
                                        <button
                                          type="button"
                                          className="bots-ia-detail-toggle"
                                          onClick={() => toggleBloque(claveGem)}
                                          aria-expanded={!minGem}
                                        >
                                          <span>{minGem ? 'Maximizar' : 'Minimizar'}</span>
                                          {minGem ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
                                        </button>
                                      </div>
                                      {!minGem && (
                                        <>
                                          <p className="bots-ia-detail-sub">{entry.respuestaGemini.motivoPrincipal}</p>
                                          {entry.respuestaGemini.descarteAlternativa && (
                                            <p className="bots-ia-detail-sub">
                                              <strong>Descarte:</strong> {entry.respuestaGemini.descarteAlternativa}
                                            </p>
                                          )}
                                          <div className="bots-ia-collapse-footer">
                                            <button
                                              type="button"
                                              className="bots-ia-detail-toggle"
                                              onClick={() => toggleBloque(claveGem)}
                                            >
                                              <span>Minimizar Gemini</span>
                                              <ChevronUp size={13} />
                                            </button>
                                          </div>
                                        </>
                                      )}
                                    </div>
                                  );
                                })()}
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* PESTAÑA 3: AUDITORÍA MC EN VIVO + PREGUNTAR EN CALIENTE SOBRE UNA JUGADA */}
          {tab === 'preguntar' && (
            <div className="bots-ia-section">
              <p className="bots-ia-hint">
                Audita con <strong>Monte Carlo</strong> las jugadas hechas hasta ahora o selecciona cualquier jugada para preguntarle en caliente a <strong>Gemini</strong> (ej.: <em>&ldquo;¿Por qué jugó [4|2] y no [4|4]?&rdquo;</em>). La partida permanece en pausa mientras analizas.
              </p>

              {historial.length === 0 ? (
                <div className="bots-ia-empty">
                  Aún no se ha jugado ninguna ficha en esta mano. En cuanto exista una jugada podrás auditarla y consultarla aquí.
                </div>
              ) : (
                <>
                  {/* Auditoría Monte Carlo de las jugadas acumuladas en la partida en vivo */}
                  <div className="bots-ia-live-audit-box">
                    <div className="bots-ia-live-audit-head">
                      <strong>Auditoría Monte Carlo en vivo ({historial.length} jugadas)</strong>
                      <div className="bots-ia-live-audit-btns">
                        {!verFichasBots && !rondaTerminada && (
                          <button
                            type="button"
                            className="bots-ia-btn outline small"
                            onClick={() => setVerFichasBots(true)}
                          >
                            <Eye size={13} />
                            <span>Ver fichas bots</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="bots-ia-btn primary small"
                          onClick={handleAuditarManoEnVivo}
                          disabled={auditandoVivo || (!verFichasBots && !rondaTerminada)}
                          title={
                            !verFichasBots && !rondaTerminada
                              ? 'Activa "Ver fichas bots" para evaluar manos de bots durante la ronda'
                              : 'Simular con Monte Carlo todas las jugadas hechas hasta este punto'
                          }
                        >
                          <Cpu size={14} />
                          <span>{auditandoVivo ? 'Simulando MC...' : 'Auditar mano hasta aquí (MC)'}</span>
                        </button>
                      </div>
                    </div>

                    {errorAuditoriaViva && <div className="bots-ia-alert error">{errorAuditoriaViva}</div>}

                    {auditoriaViva && (() => {
                      const auditMin = estaMinimizado('preguntar_mc');
                      return (
                        <div className="bots-ia-live-audit-results">
                          <div className="bots-ia-audit-summary-meta bots-ia-head-between">
                            <span>
                              <strong>{auditoriaViva.simulacionesTotales}</strong> sims · {auditoriaViva.tiempoMs} ms ·{' '}
                              <strong>{auditoriaViva.totalErrores}</strong> error(es)
                            </span>
                            <button
                              type="button"
                              className="bots-ia-detail-toggle"
                              onClick={() => toggleBloque('preguntar_mc')}
                              aria-expanded={!auditMin}
                            >
                              <span>{auditMin ? 'Maximizar MC' : 'Minimizar MC'}</span>
                              {auditMin ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
                            </button>
                          </div>
                          {!auditMin && (
                            <>
                              <div className="bots-ia-audit-turns">
                                {(auditoriaViva.turnos || [])
                                  .filter((t) => t.categoria !== 'paso' && t.categoria !== 'obligada')
                                  .map((t) => (
                                    <button
                                      key={t.paso}
                                      type="button"
                                      className={`bots-ia-audit-turn-btn ${t.paso === pasoConsultadoVivo ? 'active' : ''}`}
                                      onClick={() => setPasoSeleccionadoManual(t.paso)}
                                    >
                                      <span>
                                        <b>T{t.paso}</b> · {t.jugadorNombre} {formatoFicha(t.fichaReal)}
                                      </span>
                                      <span className={`bots-ia-tag ${t.categoria === 'optima' ? 'green' : t.categoria === 'imprecision' ? 'gold' : 'warn'}`}>
                                        {t.etiqueta}{t.deltaWinRatePct > 0 ? ` (-${t.deltaWinRatePct}%)` : ''}
                                      </span>
                                    </button>
                                  ))}
                              </div>
                              <div className="bots-ia-collapse-footer">
                                <button
                                  type="button"
                                  className="bots-ia-detail-toggle"
                                  onClick={() => toggleBloque('preguntar_mc')}
                                >
                                  <span>Minimizar Auditoría MC</span>
                                  <ChevronUp size={13} />
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      );
                    })()}
                  </div>

                  <div className="bots-ia-qa-selector-row">
                    <label htmlFor="bots-ia-turno-select"><strong>Jugada a consultar con Gemini:</strong></label>
                    <select
                      id="bots-ia-turno-select"
                      className="bots-ia-select"
                      value={pasoConsultadoVivo}
                      onChange={(e) => setPasoSeleccionadoManual(Number(e.target.value))}
                    >
                      {[...historial].reverse().map((h) => (
                        <option key={`${h.manoNumero}-${h.turno}`} value={h.turno}>
                          T{h.turno} · {h.jugadorNombre} — {h.ficha ? `${formatoFicha(h.ficha)} (${formatoLado(h.extremo)})` : 'PASO'}
                        </option>
                      ))}
                    </select>
                  </div>

                  {jugadaSeleccionadaVivo && (
                    <ConsultorJugadaGemini
                      clavePaso={`vivo-r${gameState?.roundNumber || 1}-t${pasoConsultadoVivo}-${verFichasBots ? 'vis' : 'oc'}`}
                      etiquetaJugada={`T${jugadaSeleccionadaVivo.turno} · ${jugadaSeleccionadaVivo.jugadorNombre}: ${jugadaSeleccionadaVivo.ficha ? `${formatoFicha(jugadaSeleccionadaVivo.ficha)} (${formatoLado(jugadaSeleccionadaVivo.extremo)})` : 'PASO'}`}
                      geminiDisponible={geminiActivo}
                      ocultoPorJuegoLimpio={ocultoConsultaViva}
                      puedeActivarVerFichas={ocultoConsultaViva}
                      onActivarVerFichas={() => setVerFichasBots(true)}
                      sugerencias={
                        jugadaSeleccionadaVivo.ficha
                          ? [
                              `¿Por qué ${jugadaSeleccionadaVivo.jugadorNombre} jugó ${formatoFicha(jugadaSeleccionadaVivo.ficha)}?`,
                              '¿Cuál era la mejor alternativa legal en este turno?',
                              '¿Qué le convendría hacer ahora a nuestra pareja?'
                            ]
                          : [
                              '¿Qué falla acaba de confirmar este paso?',
                              '¿Cómo aprovechar este paso en los próximos turnos?'
                            ]
                      }
                      onConsultar={(texto) =>
                        preguntarJugadaGemini({
                          modo: 'vivo',
                          pasoTurno: pasoConsultadoVivo,
                          pregunta: texto
                        })
                      }
                    />
                  )}
                </>
              )}
            </div>
          )}

          {/* PESTAÑA 4: RESUMEN POST-MANO */}
          {tab === 'resumen' && (
            <div className="bots-ia-section">
              {!rondaTerminada ? (
                <div className="bots-ia-empty">
                  El Resumen Post-Mano con Gemini se habilita automáticamente al finalizar la ronda actual.
                </div>
              ) : (
                <>
                  <div className="bots-ia-coach-actions">
                    <button
                      type="button"
                      className="bots-ia-btn primary"
                      onClick={handleGenerarResumen}
                      disabled={cargandoResumen || !geminiDisponible}
                    >
                      <Sparkles size={16} />
                      <span>{cargandoResumen ? 'Analizando mano con Gemini...' : 'Generar Resumen Post-Mano'}</span>
                    </button>
                  </div>

                  {!geminiDisponible && (
                    <div className="bots-ia-alert warn">
                      GEMINI_API_KEY no está configurada en el servidor. Puedes auditar el historial completo en la pestaña Decisiones.
                    </div>
                  )}

                  {errorResumen && <div className="bots-ia-alert error">{errorResumen}</div>}

                  {(() => {
                    const decN4 = historial.filter((h) => h && h.nivel === 4 && h.matrizNivel4);
                    const totalSolver = historial.filter((h) => h && !h.ocultoPorAntiSpoiler && (h.fuenteSimulacion === 'solver_exacto' || h.origen === 'solver_exacto')).length;
                    const totalAuto2 = historial.filter((h) => h && h.origen === 'auto_domino_2_fichas').length;
                    if (decN4.length === 0 && totalSolver === 0 && totalAuto2 === 0) return null;
                    const consensos = decN4.filter((d) => d.origen === 'n4_consenso').length;
                    const desempates = decN4.filter((d) => d.origen === 'n4_desempate_mc_bloqueo').length;
                    const fallbacks = decN4.filter((d) => d.origen === 'n4_fallback_local').length;
                    const gemUsado = decN4.filter((d) => d.matrizNivel4.gemini && d.matrizNivel4.gemini.consultado).length;
                    const gemOmitido = decN4.filter((d) => d.matrizNivel4.gemini && d.matrizNivel4.gemini.omitidoPorConsensoLocal).length;
                    return (
                      <div className="bots-ia-n4-summary-box">
                        <div className="bots-ia-n4-summary-title">
                          <span className="bots-ia-tag n4">N4</span>
                          <strong>Métricas del Motor Avanzado en esta mano</strong>
                        </div>
                        <div className="bots-ia-n4-summary-stats">
                          {decN4.length > 0 && <span>Decisiones N4: <b>{decN4.length}</b></span>}
                          {decN4.length > 0 && <span>Consensos (&gt;=3): <b>{consensos}</b></span>}
                          {decN4.length > 0 && <span>Utilidad Normalizada: <b>{desempates}</b></span>}
                          {fallbacks > 0 && <span>Fallbacks locales: <b>{fallbacks}</b></span>}
                          {totalSolver > 0 && <span>Solver α-β: <b>{totalSolver}</b></span>}
                          {totalAuto2 > 0 && <span>Auto-dominó 2f: <b>{totalAuto2}</b></span>}
                          {decN4.length > 0 && <span>Gemini consultado: <b>{gemUsado}</b></span>}
                          {decN4.length > 0 && <span>Omitido por 3/3 local: <b>{gemOmitido}</b></span>}
                        </div>
                      </div>
                    );
                  })()}

                  {resumenMano && (() => {
                    const resMin = estaMinimizado('resumen_gemini');
                    return (
                      <div className={`bots-ia-gemini-box bots-ia-collapsible-card ${resMin ? 'is-collapsed' : ''}`}>
                        <div className="bots-ia-head-between">
                          <h4 style={{ margin: 0 }}>Resumen de la Ronda (Gemini)</h4>
                          <button
                            type="button"
                            className="bots-ia-detail-toggle"
                            onClick={() => toggleBloque('resumen_gemini')}
                            aria-expanded={!resMin}
                          >
                            <span>{resMin ? 'Maximizar' : 'Minimizar'}</span>
                            {resMin ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
                          </button>
                        </div>
                        {!resMin && (
                          <>
                            <p>{resumenMano.resumenRonda}</p>
                            {resumenMano.jugadasClave && resumenMano.jugadasClave.length > 0 && (
                              <>
                                <h5>Jugadas Clave</h5>
                                <ul className="bots-ia-list">
                                  {resumenMano.jugadasClave.map((item, idx) => <li key={idx}>{item}</li>)}
                                </ul>
                              </>
                            )}
                            {resumenMano.oportunidadesMejora && resumenMano.oportunidadesMejora.length > 0 && (
                              <>
                                <h5>Oportunidades de Mejora</h5>
                                <ul className="bots-ia-list">
                                  {resumenMano.oportunidadesMejora.map((item, idx) => <li key={idx}>{item}</li>)}
                                </ul>
                              </>
                            )}
                            <div className="bots-ia-collapse-footer">
                              <button
                                type="button"
                                className="bots-ia-detail-toggle"
                                onClick={() => toggleBloque('resumen_gemini')}
                              >
                                <span>Minimizar Resumen</span>
                                <ChevronUp size={14} />
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })()}
                </>
              )}
            </div>
          )}
        </div>
        <div
          className="bots-ia-resize-handle"
          onPointerDown={iniciarRedimension}
          title="Arrastra para redimensionar la ventana"
          aria-hidden="true"
        />
          </>
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(contenido, document.body) : contenido;
};

export default AnalizadorIAModal;
