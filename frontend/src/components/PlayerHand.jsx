import React, { useState, useEffect, useRef } from 'react';
import { BarChart3 } from 'lucide-react';
import Tile from './Tile';
import { useMovil } from '../hooks/useMovil';
import { devColorKey } from '../utils/devColors';
import { nombreCamelCase, candidatosAbreviacionNombre } from '../utils/nombre';
import './PlayerHand.css';

let canvasMedicionCtx = null;

function medirAnchoTexto(texto, estilo) {
  if (!texto) return 0;
  if (typeof document === 'undefined') return texto.length * 9;
  if (!canvasMedicionCtx) {
    const canvas = document.createElement('canvas');
    canvasMedicionCtx = canvas.getContext('2d');
  }
  if (!canvasMedicionCtx) return texto.length * 9;

  const fontWeight = estilo.fontWeight || '400';
  const fontSize = estilo.fontSize || '16px';
  const fontFamily = estilo.fontFamily || 'sans-serif';
  canvasMedicionCtx.font = `${fontWeight} ${fontSize} ${fontFamily}`;

  const anchoBase = canvasMedicionCtx.measureText(texto).width;
  const tracking = parseFloat(estilo.letterSpacing);
  const extraTracking = Number.isFinite(tracking) && texto.length > 1
    ? (texto.length - 1) * tracking
    : 0;
  return anchoBase + extraTracking;
}

function parseMaxPx(valor) {
  if (!valor || valor === 'none' || valor === 'auto' || String(valor).endsWith('%')) {
    return Infinity;
  }
  const numero = parseFloat(valor);
  return Number.isFinite(numero) ? numero : Infinity;
}

function calcularAnchoDisponibleNombre(infoEl, pillEl, textEl, gemEl) {
  if (!infoEl || !pillEl || typeof window === 'undefined') return Infinity;

  const infoStyle = window.getComputedStyle(infoEl);
  const pillStyle = window.getComputedStyle(pillEl);

  const infoPadX = (parseFloat(infoStyle.paddingLeft) || 0) + (parseFloat(infoStyle.paddingRight) || 0);
  const infoBorderX = (parseFloat(infoStyle.borderLeftWidth) || 0) + (parseFloat(infoStyle.borderRightWidth) || 0);
  const infoMax = parseMaxPx(infoStyle.maxWidth);
  const maxContenidoInfo = Number.isFinite(infoMax)
    ? Math.max(0, infoMax - infoPadX - infoBorderX)
    : Infinity;

  const pillMax = parseMaxPx(pillStyle.maxWidth);
  const pillLimiteExterno = Math.min(pillMax, maxContenidoInfo);

  if (!Number.isFinite(pillLimiteExterno)) {
    if (textEl && textEl.clientWidth > 0 && textEl.scrollWidth > textEl.clientWidth + 1) {
      return textEl.clientWidth;
    }
    return Infinity;
  }

  const pillPadX = (parseFloat(pillStyle.paddingLeft) || 0) + (parseFloat(pillStyle.paddingRight) || 0);
  const pillBorderX = (parseFloat(pillStyle.borderLeftWidth) || 0) + (parseFloat(pillStyle.borderRightWidth) || 0);
  const pillGap = gemEl ? (parseFloat(pillStyle.columnGap || pillStyle.gap) || 0) : 0;
  const gemAncho = gemEl
    ? (gemEl.offsetWidth || parseFloat(window.getComputedStyle(gemEl).width) || 0)
    : 0;

  return Math.max(0, pillLimiteExterno - pillPadX - pillBorderX - gemAncho - pillGap);
}

// `onAbrirAyuda` es OPCIONAL y solo lo inyecta NetworkGame.jsx (multijugador):
// si no llega, este componente se comporta exactamente igual que antes. La
// ayuda es de novatos y solo para humanos, así que el botón nunca aparece en
// las manos de los rivales ni en el modo bots.
const PlayerHand = ({ player, position, lastPassedId, jugarBots, adjustMode, game, egoId, onAbrirAyuda, isInspectionMode = false, barajandoActivo: propBarajandoActivo, barajandoFase: propBarajandoFase }) => {
  const ctx = game || {};
  const { gameState, selectedTile, setSelectedTile, passTurn } = ctx;
  const { esTactil, esPantallaCorta } = useMovil();
  const esModoMovil = esTactil || esPantallaCorta;

  // Pipeline visual de Paso (INTERACTION_FLOWS_SPECS.md):
  // Mutación dinámica de identidad: 'IDLE' -> 'CONFIRMED'
  const [passPhase, setPassPhase] = useState('IDLE');
  const playerInfoRef = useRef(null);
  const namePillRef = useRef(null);
  const nameTextRef = useRef(null);
  const gemRef = useRef(null);

  // EL NOMBRE SIEMPRE EN CAMEL CASE, aunque el dato llegue sucio. Se normaliza
  // AQUÍ, en el render, y no solo en los campos de entrada.
  const nombreNormal = nombreCamelCase(player?.name);
  const modoColorActivo = !!(ctx.marcarDev || ctx.colorPips);
  const [nombreAjustado, setNombreAjustado] = useState({ base: nombreNormal, texto: nombreNormal });

  const barajandoActivo = propBarajandoActivo !== undefined
    ? !!propBarajandoActivo
    : (ctx.barajandoActivo !== undefined ? !!ctx.barajandoActivo : !!(gameState && gameState.barajando));
  const barajandoFase = propBarajandoFase || ctx.barajandoFase || (gameState && gameState.barajando ? 'shuffle' : null);

  // Mientras se baraja y reparte, NO se coloca de antemano ni el salidor ni el turno activo.
  // Solo se activan cuando termina de repartir las fichas.
  const enBarajadoOReparto = barajandoActivo || !!(gameState && gameState.barajando);
  const modalBloqueanteAbierta = Boolean(
    gameState?.entrenamientoMeta?.preguntaPendienteId ||
    ctx.modalBloqueanteAbierta
  );
  const estaJugando = Boolean(
    gameState &&
    !enBarajadoOReparto &&
    !gameState.gameOver &&
    !gameState.paused &&
    !ctx.paused &&
    !modalBloqueanteAbierta
  );

  // Hooks SIEMPRE antes de cualquier retorno temprano (rules-of-hooks).
  const esSuTurno = estaJugando && gameState.currentTurn === player.id;
  const enEspera = estaJugando && !esSuTurno;
  const isMyTurn = esSuTurno;
  const tableroConFichas = (gameState?.board || []).length > 0;
  const mostrandoNombre = !(
    tableroConFichas && (
      (!gameState?.hasValidMoves && isMyTurn) ||
      lastPassedId === player?.id
    )
  );

  const senalRapidaEvento = ctx.senalRapidaEvento !== undefined
    ? ctx.senalRapidaEvento
    : (gameState && gameState.senalRapidaEvento) || null;
  const [destelloRapidoActivo, setDestelloRapidoActivo] = useState(false);
  const destelloTimerRef = useRef(null);
  const ultimoSeqProcesadoRef = useRef(
    senalRapidaEvento && Number.isFinite(Number(senalRapidaEvento.seq))
      ? Number(senalRapidaEvento.seq)
      : 0
  );
  const sesionDestelloKey =
    (gameState && gameState.botsIaMeta && gameState.botsIaMeta.sessionId) ||
    (gameState && gameState.guestMeta && gameState.guestMeta.attemptId) ||
    (gameState && gameState.torneoIaMeta && gameState.torneoIaMeta.matchId) ||
    'default';
  const sesionDestelloKeyRef = useRef(sesionDestelloKey);

  // Si cambia de turno, restauramos el estado normal
  useEffect(() => {
    if (!isMyTurn) {
      setPassPhase('IDLE');
    }
  }, [isMyTurn]);

  useEffect(() => () => {
    if (destelloTimerRef.current) {
      clearTimeout(destelloTimerRef.current);
      destelloTimerRef.current = null;
    }
  }, []);

  // Destello temporal exclusivo de bots N5+ ante señal pública de jugada rápida.
  // Secuencia monotónica: evita re-disparos en reconexión y no deja marcas persistentes.
  const roundNumberActual = gameState ? gameState.roundNumber : null;
  const boardLengthActual = gameState && Array.isArray(gameState.board) ? gameState.board.length : 0;
  const gameOverActual = Boolean(gameState && gameState.gameOver);
  const playerIdActual = player ? player.id : null;
  const playerTypeActual = player ? player.type : null;

  useEffect(() => {
    if (sesionDestelloKeyRef.current !== sesionDestelloKey) {
      sesionDestelloKeyRef.current = sesionDestelloKey;
      if (destelloTimerRef.current) {
        clearTimeout(destelloTimerRef.current);
        destelloTimerRef.current = null;
      }
      setDestelloRapidoActivo(false);
      ultimoSeqProcesadoRef.current =
        senalRapidaEvento && Number.isFinite(Number(senalRapidaEvento.seq))
          ? Number(senalRapidaEvento.seq)
          : 0;
      return;
    }

    if (roundNumberActual === 1 && boardLengthActual === 0 && !senalRapidaEvento) {
      ultimoSeqProcesadoRef.current = 0;
    }

    if (enBarajadoOReparto || gameOverActual) {
      if (destelloTimerRef.current) {
        clearTimeout(destelloTimerRef.current);
        destelloTimerRef.current = null;
      }
      setDestelloRapidoActivo(false);
      return;
    }

    if (!senalRapidaEvento) {
      return;
    }

    const seq = Number(senalRapidaEvento.seq);
    if (!Number.isFinite(seq) || seq <= 0 || seq <= ultimoSeqProcesadoRef.current) {
      return;
    }

    ultimoSeqProcesadoRef.current = seq;

    if (senalRapidaEvento.playerId !== playerIdActual) {
      return;
    }

    const duracionRaw = Number(senalRapidaEvento.duracionMs);
    const duracionMs = duracionRaw > 0
      ? Math.min(5000, Math.max(1200, duracionRaw))
      : 3000;

    if (destelloTimerRef.current) {
      clearTimeout(destelloTimerRef.current);
    }
    setDestelloRapidoActivo(true);
    destelloTimerRef.current = setTimeout(() => {
      setDestelloRapidoActivo(false);
      destelloTimerRef.current = null;
    }, duracionMs);
  }, [
    senalRapidaEvento,
    sesionDestelloKey,
    enBarajadoOReparto,
    gameOverActual,
    roundNumberActual,
    boardLengthActual,
    playerIdActual,
    playerTypeActual
  ]);

  // Si el nombre completo no cabe en la cápsula del jugador, abreviar apellido
  // con su inicial y punto ("Carlos Aristeguite" -> "Carlos A."). Solo aplica al
  // rótulo de PlayerHand; nunca muta el nombre usado en el panel inferior de jugadas.
  useEffect(() => {
    const candidatos = candidatosAbreviacionNombre(nombreNormal);

    const recalcularNombre = () => {
      let resultado = nombreNormal;
      const infoEl = playerInfoRef.current;
      const pillEl = namePillRef.current;
      const textEl = nameTextRef.current;

      if (infoEl && pillEl && textEl && candidatos.length > 0) {
        const anchoDisponible = calcularAnchoDisponibleNombre(infoEl, pillEl, textEl, gemRef.current);
        if (Number.isFinite(anchoDisponible) && anchoDisponible > 0) {
          const textStyle = window.getComputedStyle(textEl);
          const anchoCompleto = medirAnchoTexto(nombreNormal, textStyle);
          if (anchoCompleto > anchoDisponible + 0.5) {
            let elegido = candidatos[candidatos.length - 1];
            for (let i = 0; i < candidatos.length; i += 1) {
              if (medirAnchoTexto(candidatos[i], textStyle) <= anchoDisponible + 0.5) {
                elegido = candidatos[i];
                break;
              }
            }
            resultado = elegido;
          }
        }
      }

      setNombreAjustado((prev) =>
        prev.base === nombreNormal && prev.texto === resultado
          ? prev
          : { base: nombreNormal, texto: resultado }
      );
    };

    const rafId = window.requestAnimationFrame(recalcularNombre);
    window.addEventListener('resize', recalcularNombre);

    let ro = null;
    if (typeof ResizeObserver !== 'undefined' && playerInfoRef.current) {
      ro = new ResizeObserver(recalcularNombre);
      ro.observe(playerInfoRef.current);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', recalcularNombre);
      if (ro) ro.disconnect();
    };
  }, [nombreNormal, position, isInspectionMode, esModoMovil, modoColorActivo, mostrandoNombre]);

  if (!gameState || !gameState.hands) return null;

  const hand = gameState.hands[player.id];
  // Orden ORIGINAL de las 7 fichas repartidas (nunca se reduce). Al jugarse una
  // ficha, su espacio queda vacío pero el área mantiene su tamaño y posición.
  const dealtHand = (gameState.dealtHands && gameState.dealtHands[player.id]) || hand;
  const hasPassedNow = lastPassedId === player.id;
  // Durante la pausa didáctica del semáforo (turnLocked) nadie puede interactuar.
  const turnBlocked = !!gameState.turnLocked;

  const esMiMano = egoId
    ? player.id === egoId
    : (player.type === 'human' || player.id === 'HUMANO_WLOPERA');
  // Las fichas en los atriles se ocultan durante el barajo ('shuffle') y durante la repartición ('deal').
  // Al terminar la repartición ('espera') es que salen las fichas de los jugadores y se esperan 2 seg.
  const ocultarFichasPorBarajado = barajandoActivo && (barajandoFase === 'shuffle' || barajandoFase === 'deal');
  // Interactividad generalizada:
  // - Jugador humano único: esMiMano && esSuTurno
  // - Control manual multi-asiento (jugarBots): esSuTurno en cualquier posición
  // - Modo espectador (BOTS_VISIBLE): esMiMano === false y jugarBots === false -> false en los 4 puestos
  const esAsientoInteractivo = esSuTurno && !turnBlocked && (esMiMano || !!jugarBots);
  const canInteract = esAsientoInteractivo;
  // En modo ajuste cualquiera puede seleccionar y colocar fichas libres.
  const canSelect = adjustMode ? true : canInteract;

  // Al terminar la ronda (gameOver) se voltean TODAS las fichas boca arriba
  // (el backend las envía con masked=false), incluyendo las de los bots.
  // El comando /showBots (ctx.showBots) controla si las manos de los rivales
  // muestran sus valores: true = boca arriba, false = ocultas.
  const isFaceUp = player.type === 'human' || !!gameState.gameOver || !!ctx.showBots;

  const lastAtExtreme = (extreme) => {
    const board = gameState.board || [];
    for (let i = board.length - 1; i >= 0; i--) {
      if (board[i].extreme === extreme) return board[i];
    }
    return null;
  };

  // Devuelve los extremos válidos para una ficha (['CENTER'] en salida, o subconjunto de ['LEFT', 'RIGHT']).
  const getValidExtremes = (tile) => {
    const board = gameState.board || [];

    // PRIMERA JUGADA: tablero vacío. Solo el salidor (starter) puede salir.
    if (board.length === 0) {
      if (player.id !== gameState.starter) return [];
      // Si el juego exige el Doble 6 en la salida, solo esa ficha es válida.
      if (gameState.requireDoubleSix) {
        return tile.left === 6 && tile.right === 6 ? ['CENTER'] : [];
      }
      return ['CENTER'];
    }

    const extremes = gameState.extremes || {};
    const canLeftFace = tile.left === extremes.leftValue || tile.right === extremes.leftValue;
    const canRightFace = tile.left === extremes.rightValue || tile.right === extremes.rightValue;

    // Regla doble-pegado-a-doble: si el extremo acaba en doble, no se puede colocar un doble en él.
    const isTileDouble = tile.left === tile.right;
    let leftOk = canLeftFace;
    let rightOk = canRightFace;
    if (isTileDouble) {
      const lLast = lastAtExtreme('LEFT');
      const rLast = lastAtExtreme('RIGHT');
      if (lLast && lLast.tile.left === lLast.tile.right) leftOk = false;
      if (rLast && rLast.tile.left === rLast.tile.right) rightOk = false;
    }

    const valid = [];
    if (leftOk) valid.push('LEFT');
    if (rightOk) valid.push('RIGHT');
    return valid;
  };

  // ¿La ficha es jugable en general (en alguno de los dos extremos)?
  const isPlayable = (tile) => getValidExtremes(tile).length > 0;

  // Selección estricta en 2 clics:
  // - 1.er clic: selecciona la ficha y muestra las áreas rectangulares válidas en la mesa.
  // - 2.º clic en la MISMA ficha: siempre la deselecciona (sin Smart Tap ni doble clic rápido).
  const handleTileClick = (tile) => {
    if (!canSelect) return;
    const validExtremes = getValidExtremes(tile);
    // En modo ajuste se puede seleccionar CUALQUIER ficha (sin reglas de encaje).
    if (!adjustMode && validExtremes.length === 0) return;
    const isSameSelected =
      selectedTile && selectedTile.left === tile.left && selectedTile.right === tile.right;

    if (isSameSelected) {
      setSelectedTile(null);
    } else {
      setSelectedTile(tile);
    }
  };

  // Solo en celulares: compactar las fichas boca abajo de los otros 3 jugadores
  // (tanto bots como humanos rivales/compañero) pegadas al borde para liberar
  // área útil a la mesa (web queda intacto; al revelarse al final vuelven a
  // tamaño normal).
  const esRivalCompactoMovil = esModoMovil && !esMiMano && !gameState.gameOver && !ctx.showBots;

  // La ficha base SIEMPRE es horizontal: width: 84px, height: 42px (proporción 2:1).
  // En celular compacto para rivales boca abajo: 46x22px acostadas contra su borde.
  const TILE_W = esRivalCompactoMovil ? 46 : 84;
  const TILE_H = esRivalCompactoMovil ? 22 : 42;
  const isVertical = esRivalCompactoMovil
    ? (position === 'left' || position === 'right')
    : (position === 'top' || position === 'bottom');
  // En top/bottom el nombre va a la IZQUIERDA de las fichas (ganamos altura vertical).
  const nameLeft = position === 'top' || position === 'bottom';
  const colorJugadorCls = devColorKey(player);
  const marcarCls = modoColorActivo ? ` dev-marcado ${colorJugadorCls}` : '';

  const handlePasoClick = () => {
    if (passPhase === 'CONFIRMED') return;
    setPassPhase('CONFIRMED');
    // Delay de confort de ~2.5s antes de transferir el turno formalmente al socket
    setTimeout(() => {
      passTurn();
      setPassPhase('IDLE');
    }, 2500);
  };

  // El acceso solo con turno propio y sin pausa didáctica del semáforo.
  // NO se condiciona a que el rótulo siga siendo el nombre: aunque mute a
  // "Pasar Turno" (turno sin jugadas válidas) el icono se mantiene, porque el
  // análisis es justo lo que se necesita para decidir si pasar o no.
  const puedePedirAyuda = !!onAbrirAyuda && esMiMano && isMyTurn && !turnBlocked;

  // SALIDOR de ronda (quien inició la mano): si ya hay jugadas en mesa usamos
  // board[0].playedBy para que no cambie prematuramente al cerrar la ronda en
  // modos que pre-rotan gameState.starter para la mano siguiente.
  const primerJugador = Array.isArray(gameState.board) && gameState.board.length > 0
    ? gameState.board[0]?.playedBy
    : null;
  const idSalidorRonda = primerJugador || gameState.starter;
  const esSalidor = !enBarajadoOReparto && Boolean(idSalidorRonda) && idSalidorRonda === player.id;

  const nombre = nombreAjustado.base === nombreNormal ? nombreAjustado.texto : nombreNormal;
  const esFinRonda = !!gameState.gameOver;

  // Mantener inactive-turn cuando !estaJugando para no romper la escala móvil
  // (.atril-jugador-humano.inactive-turn). Fuera de JUGANDO no se emiten ni
  // turno-activo ni en-espera (estado visual neutro).
  const estadoTurnoClase = esSuTurno
    ? 'active-turn turno-activo'
    : enEspera
      ? 'inactive-turn en-espera'
      : 'inactive-turn';

  const clasesAtril = [
    'player-hand',
    position,
    nameLeft ? 'name-left' : '',
    esMiMano ? 'human-hand atril-jugador-humano es-local' : 'bot-hand es-rival',
    esRivalCompactoMovil ? 'rival-compacto-movil' : '',
    esFinRonda ? 'is-game-over' : '',
    estadoTurnoClase,
    esAsientoInteractivo ? 'asiento-interactivo' : '',
    adjustMode ? 'modo-ajuste' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={clasesAtril}>
      <div ref={playerInfoRef} className={`player-info${marcarCls}${esSalidor ? ' is-starter-info' : ''}${destelloRapidoActivo ? ' con-destello-rapido' : ''}`}>
        {/* Pipeline visual de Paso: si no hay jugadas válidas (y ya se abrió la mesa), el nombre muta a botón/texto Paso */}
        {canInteract && !gameState.hasValidMoves && (gameState.board || []).length > 0 ? (
          passPhase === 'CONFIRMED' ? (
            <span className="pass-pill-text">
              {modoColorActivo && <span className={`player-color-gem ${colorJugadorCls}`} />}
              Paso
            </span>
          ) : (
            <button className="pass-pill-btn" onClick={handlePasoClick} title="Pasar turno">
              {modoColorActivo && <span className={`player-color-gem ${colorJugadorCls}`} />}
              Pasar
            </button>
          )
        ) : (!canInteract && hasPassedNow && (gameState.board || []).length > 0) ? (
          <span className="pass-pill-text">
            {modoColorActivo && <span className={`player-color-gem ${colorJugadorCls}`} />}
            Paso
          </span>
        ) : (
          <span ref={namePillRef} className={`player-name${esSalidor ? ' is-starter' : ''}${destelloRapidoActivo ? ' senal-rapida-destello' : ''}`} title={nombreNormal}>
            {modoColorActivo ? (
              <span ref={gemRef} className={`player-color-gem ${colorJugadorCls}`} />
            ) : (
              <span ref={gemRef} className={`player-avatar-badge ${esMiMano ? 'is-me' : 'is-other'}`} aria-hidden="true">
                {(nombreNormal || 'J').charAt(0).toUpperCase()}
              </span>
            )}
            <span ref={nameTextRef} className="player-name-text">{nombre}</span>
          </span>
        )}

        {/* Acceso a la tabla de análisis (plan/Ayuda Flotante.md). Es un nodo
            TRANSPARENTE con solo el icono: sin texto, sin fondo y sin bordes.
            `puedePedirAyuda` ya lo limita al humano y a SU turno, así que en
            cualquier otro momento el botón no existe en el DOM.
            Va dentro de .player-info, que ya es una columna centrada de ancho
            fijo, así que no toca el layout de las fichas. El `stopPropagation`
            en pointerdown evita que el clic llegue al tablero. */}
        {puedePedirAyuda && (
          <button
            className="btn-analisis-icono-puro"
            onClick={onAbrirAyuda}
            onPointerDown={(e) => e.stopPropagation()}
            title="Abrir la tabla de análisis estratégico"
            aria-label="Abrir la tabla de análisis estratégico"
          >
            <BarChart3 size={22} />
          </button>
        )}
      </div>
      <div
        className={`tiles-container ${position}${marcarCls}`}
        data-player-id={player.id}
        style={{
          opacity: ocultarFichasPorBarajado ? 0 : 1,
          visibility: ocultarFichasPorBarajado ? 'hidden' : 'visible',
          pointerEvents: ocultarFichasPorBarajado ? 'none' : undefined,
        }}
      >
        {dealtHand.map((tile, index) => {
          // Fichas enmascaradas (manos de los rivales en multijugador): dorsal
          // limpio, sin valores ni "?". El hueco 'used' (ficha ya jugada) deja
          // un área OSCURA fija en su posición, igual que en la mano del humano.
          if (tile && tile.used) {
            return (
              <div key={index} className="hand-tile-wrapper is-empty" style={{
                width: isVertical ? `${TILE_H}px` : `${TILE_W}px`,
                height: isVertical ? `${TILE_W}px` : `${TILE_H}px`,
                position: 'relative'
              }}>
                <div className={`hand-tile-empty domino-tile-empty-slot ${isVertical ? 'slot-vertical' : 'slot-horizontal'}`} />
              </div>
            );
          }
          if (tile && tile.masked) {
            // El backend envía los valores reales con masked=true (red local);
            // /showBots los revela sin tocar el servidor.
            const revelada = !!ctx.showBots;
            const tileKey = revelada && Number.isInteger(tile.left) && Number.isInteger(tile.right)
              ? `${tile.left}-${tile.right}`
              : undefined;
            return (
              <div key={index} className="hand-tile-wrapper" data-tile-key={tileKey} style={{
                width: isVertical ? `${TILE_H}px` : `${TILE_W}px`,
                height: isVertical ? `${TILE_W}px` : `${TILE_H}px`,
                position: 'relative'
              }}>
                <Tile
                  left={revelada ? tile.left : undefined}
                  right={revelada ? tile.right : undefined}
                  isFaceUp={revelada}
                  isPlayable={false}
                  colorPips={modoColorActivo}
                  playerColorClass={modoColorActivo ? colorJugadorCls : ''}
                  style={{
                    position: 'absolute',
                    width: `${TILE_W}px`,
                    height: `${TILE_H}px`,
                    transform: isVertical ? 'translate(-50%, -50%) rotate(90deg)' : 'translate(-50%, -50%) rotate(0deg)',
                    left: '50%',
                    top: '50%',
                    pointerEvents: 'none',
                  }}
                />
              </div>
            );
          }
          // La ficha sigue en la mano (aún no se ha jugado)?
          const stillInHand = hand.some(h => !h.masked && h.left === tile.left && h.right === tile.right);
          const playable = isPlayable(tile);
          const selected = selectedTile && selectedTile.left === tile.left && selectedTile.right === tile.right;
          const tileKey = stillInHand && isFaceUp && Number.isInteger(tile.left) && Number.isInteger(tile.right)
            ? `${tile.left}-${tile.right}`
            : undefined;
          return (
            <div key={index} className={`hand-tile-wrapper ${playable ? '' : 'not-playable'} ${stillInHand ? '' : 'is-empty'} ${selected ? 'is-selected' : ''}`} data-tile-key={tileKey} style={{
              width: isVertical ? `${TILE_H}px` : `${TILE_W}px`,
              height: isVertical ? `${TILE_W}px` : `${TILE_H}px`,
              position: 'relative'
            }}>
              {/* Espacio fijo: cuando la ficha ya se jugó se deja vacío,
                  manteniendo el tamaño y la posición originales (no encoge). */}
              {stillInHand ? (
                <Tile
                  key={`tile-${tile.left}-${tile.right}`}
                  left={tile.left}
                  right={tile.right}
                  isFaceUp={isFaceUp}
                  isSelected={selected}
                  isPlayable={playable}
                  colorPips={modoColorActivo}
                  playerColorClass={modoColorActivo ? colorJugadorCls : ''}
                  onClick={() => handleTileClick(tile)}
                  style={{
                    position: 'absolute',
                    width: `${TILE_W}px`,
                    height: `${TILE_H}px`,
                    // Rotamos desde el centro
                    transform: isVertical ? 'translate(-50%, -50%) rotate(90deg)' : 'translate(-50%, -50%) rotate(0deg)',
                    left: '50%',
                    top: '50%'
                  }}
                />
              ) : (
                <div key={`empty-${index}`} className={`hand-tile-empty domino-tile-empty-slot ${isVertical ? 'slot-vertical' : 'slot-horizontal'}`} />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default PlayerHand;
