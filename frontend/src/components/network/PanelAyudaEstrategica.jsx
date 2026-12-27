import React, { useEffect, useMemo, useRef, useState } from 'react';
import { X, ChevronDown, ChevronUp } from 'lucide-react';
import { useGlobalScale, DESIGN_H, DESIGN_W } from '../ResponsiveStage';
import { devColorKey } from '../../utils/devColors';
import './panelAyuda.css';

// Ventana de ayuda para novatos del MULTIJUGADOR LOCAL. Reutiliza el patrón de
// arrastre/redimensionado que ya existe en ChatAnalista (.aa-window / .aa-head /
// .aa-resize) en vez de introducir otro arrastre nuevo en JS vanilla, y corrige su
// punto débil para este tablero: la mesa vive dentro de `.responsive-stage`,
// que escala con `transform: scale(k)` (ver components/ResponsiveStage.jsx).
//
// Eso cambia el espacio de coordenadas:
//   - Un `position: fixed` dentro del stage se mide contra el STAGE (píxeles
//     lógicos), no contra la pantalla.
//   - `clientX/clientY` del ratón están en píxeles REALES.
// Por eso el delta del arrastre se divide entre k, y los topes se calculan
// contra el ancho/alto del stage. Sin esa división el panel se movería al
// ritmo equivocado (a 1080p, k = 1.317, iría ~32% más rápido de lo debido).

const ROL_ETIQUETA = {
  observador: 'Tu posición',
  companero: 'Compañero de equipo',
  rival_anterior: 'Rival anterior',
  rival_siguiente: 'Rival siguiente',
};

const fichaKey = (t) => `${Math.min(t.left, t.right)}-${Math.max(t.left, t.right)}`;

// La mesa se pinta en sentido HORARIO desde el humano (NetworkGame.jsx:
// POS = ['bottom','right','top','left']). La tabla de análisis va al revés:
// ANTIHORARIO estricto con el pivote en quien abre la ventana, de modo que si la
// abre William (abajo) se lee William -> María -> Carlos -> Violeta.
const POS_ANTIHORARIO = ['bottom', 'left', 'top', 'right'];
const posAntihoraria = (silla, sillaHumano) =>
  POS_ANTIHORARIO[((silla - sillaHumano) % 4 + 4) % 4];

// Tamaño por defecto en px del STAGE LÓGICO. No se usa `92vw` a propósito: la
// ventana vive dentro de `.responsive-stage`, que escala con `transform: scale(k)`,
// así que `vw` mediría píxeles REALES y el ancho quedaría descuadrado por el factor
// k (a 1080p, k = 1.317). Además el ancho va en estilo inline porque la ventana
// es arrastrable y redimensionable: un `width` en CSS con `!important` pisaría
// ese estilo y rompería el tirador de tamaño. 540 px alcanzan para que se lean
// las 7 fichas de un jugador (envuelven en dos renglones, sin scroll lateral) y
// el usuario puede ampliar la ventana con el tirador si las quiere en línea.
const ANCHO_INICIAL = 540;
const ALTO_INICIAL = 540;
const MIN_ANCHO = 420;
const MIN_ALTO = 260;
const MARGEN = 12;

/**
 * Adapta el estado de la sala al informe que ve el jugador. Todos los datos
 * vienen del propio `salaState`: el backend solo enmascara `hands` y
 * `dealtHands` al emitir (backend/network/sesionJuego.js, `estadoPara`), así
 * que `morf`, `mrh`, `board` y `dealtHands` llegan íntegros.
 *
 * - Pintas falladas salen de `salaState.ia.pasos` (el registro transaccional de
 *   la sala, no del analizador): así el rojo no depende de que exista semáforo,
 *   que en multijugador no se muestra, ni del amarillo de los bots.
 * - Pintas que ya jugando sale de `board` filtrado por `faltantes`/`pintasMuertas`.
 * - Fichas descubiertas salen del MORF del OBSERVADOR (ego): es la deducción
 *   propia de quien mira, que es justo lo que sirve de ayuda a un novato.
 * - El historial público sale de `board` ({ tile, playedBy, extreme }).
 * - Las fichas restantes se derivan del reparto: el enmascarado conserva la
 *   longitud de la mano, solo oculta los valores.
 *
 * Solo `fichas_descubiertas` comparte mapeo MORF->presentación con
 * components/chatAnalista/contextoAnalitico.js. Las reglas de pintas falladas y
 * de "pintas que ya jugó" son propias de esta ventana de novatos y se calculan
 * aquí, en el frontend, sin tocar el backend ni los contratos de socket.
 */
// NO se exporta a propósito: solo lo usa este componente, y exportarlo
// provocaría el aviso `only-export-components` de fast-refresh.
const construirInforme = (salaState, egoId) => {
  if (!salaState) return { jugadores: [], hayDatos: false };

  const registro = (salaState.morf && salaState.morf[egoId] && salaState.morf[egoId].registro_jugadores) || {};
  const jugadoresSala = Array.isArray(salaState.players) ? salaState.players : [];
  const nombres = {};
  for (const p of jugadoresSala) nombres[p.id] = p.name || p.id;
  const board = Array.isArray(salaState.board) ? salaState.board : [];

  // Pivote = el jugador que abre la ventana (ego), y a partir de él el resto en
  // sentido ANTIHORARIO. Se ordena por `silla` (el mismo campo que reparte las
  // manos en NetworkGame.jsx) en vez de por `turnOrder`, que es el orden de
  // LLEGADA a la sala y no el asiento en la mesa. Si la sala no trae `silla`,
  // se cae al turnOrder para no dejar la tabla vacía.
  const ego = jugadoresSala.find((p) => p.id === egoId);
  const sentados = jugadoresSala.every((p) => Number.isInteger(p.silla));
  const base = sentados
    ? jugadoresSala
        .map((p) => ({ id: p.id, rango: POS_ANTIHORARIO.indexOf(posAntihoraria(p.silla, (ego && ego.silla) ?? 0)) }))
        .sort((a, b) => a.rango - b.rango)
        .map((x) => x.id)
    : (Array.isArray(salaState.turnOrder) && salaState.turnOrder.length
        ? salaState.turnOrder
        : Object.keys(salaState.hands || {}));

  // `ia.pasos[pid] = { puntas }` (backend/network/sesionJuego.js, applyPass) guarda
  // las puntas que quedaron abiertas cuando ese jugador PASÓ, y se borra en
  // cuanto el mismo jugador vuelve a jugar (applyPlay). Es un estado binario:
  // pasó por esa punta y sigue sin cubrir. No se usa `state.semaforo` (en
  // multijugador no se muestra) ni `fallasDetectadas` (allí el amarillo de los
  // bots también se cuenta como falla, y aquí no debe).
  const pasosPorJugador = (salaState.ia && salaState.ia.pasos) || {};

  // Pinta VIVA = todavía le queda alguna ficha por salir. El statistics-engine
  // publica los dos datos en el estado (`enriquecerEstado` en sesionJuego.js):
  //   - `faltantes[pinta] = 7 - pintasGlobal[pinta]`
  //   - `pintasMuertas[]` (pintas con faltantes === 0)
  // Se aceptan ambas formas porque cada dato llega como lista o como mapa.
  const faltantes = salaState.faltantes || {};
  const pintasMuertas = Array.isArray(salaState.pintasMuertas) ? salaState.pintasMuertas : [];
  // Muertas por cualquiera de los dos criterios del engine (lista o mapa), unidas
  // y deduplicadas: cuando una pinta ya salido sus 7 fichas queda muerta y deja
  // de existir para TODO el mundo, así que se le atribuye como fallida a cada
  // jugador de la ronda, no solo a quien pasó por ella.
  const muertas = Array.from(new Set([
    ...pintasMuertas,
    ...Object.keys(faltantes)
      .filter((k) => Number(faltantes[k]) <= 0)
      .map(Number),
  ]));
  const estaViva = (p) => {
    if (muertas.includes(p)) return false;
    const f = faltantes[p];
    return !(f !== undefined && Number(f) <= 0);
  };

  const jugadores = base.map((pid) => {
    const r = registro[pid] || {};
    const jugadas = board.filter((e) => e && e.playedBy === pid);
    const repartidas = ((salaState.dealtHands || {})[pid] || []).length;

    // Fallo BINARIO y deduplicado por valor: (a) las puntas que quedaron abiertas
    // cuando ese jugador PASÓ — si la mesa tiene la MISMA pinta en las dos puntas
    // (p.ej. 6|6) `ia.pasos[pid].puntas` llega como [6, 6], pero el fallo es UNA
    // sola punta -> un solo chip — y (b) las pintas ya muertas (sus 7 fichas
    // salieron), que se registran para todos por igual.
    const falladas = Array.from(new Set([
      ...(((pasosPorJugador[pid] || {}).puntas) || []),
      ...muertas,
    ].filter((v) => v !== null && v !== undefined)));

    // "Pintas que ya jugó" (métrica estratégica): TODAS las puntas que el jugador
    // inició/abrió en sus turnos de la ronda. Se publica solo si se cumplen las
    // DOS condiciones a la vez:
    //   1) la pinta sigue VIVA (faltantes > 0; al salir las 7 fichas queda muerta),
    //   2) el jugador NO pasó después por esa punta (no está en `falladas`).
    const pintasJugadas = [];
    for (const e of jugadas) {
      if (!e || !e.tile) continue;
      for (const v of [e.tile.left, e.tile.right]) {
        if (!pintasJugadas.includes(v)) pintasJugadas.push(v);
      }
    }
    const pintas = pintasJugadas.filter((v) => estaViva(v) && !falladas.includes(v));

    // Solo las fichas deducidas que el jugador SIGUE TENIENDO: si ya salió de
    // su mano a la mesa, no es una ficha descubierta sino historial.
    const yaJugadas = new Set(jugadas.map((e) => (e && e.tile ? fichaKey(e.tile) : null)).filter(Boolean));
    const descubiertas = (Array.isArray(r.fichas_descubiertas) ? r.fichas_descubiertas : [])
      .filter((v) => !yaJugadas.has(v && typeof v === 'object' ? fichaKey(v) : v));

    const jugadorObj = jugadoresSala.find((p) => p.id === pid);
    const colorKey = devColorKey(jugadorObj || pid);

    return {
      id: pid,
      nombre: nombres[pid] || pid,
      soyYo: pid === egoId,
      rol: r.rol_mesa || null,
      colorKey,
      falladas,
      pintas,
      descubiertas,
      jugadas: Array.from(yaJugadas),
      restantes: Math.max(0, repartidas - jugadas.length),
    };
  });

  const hayDatos = jugadores.some(
    (j) => j.falladas.length || j.pintas.length || j.descubiertas.length || j.jugadas.length
  );
  return { jugadores, hayDatos };
};

// El MORF guarda las tres listas como primitivos (pintas = números,
// fichas_descubiertas = claves "a-b"), pero si algún día llegara una ficha como
// objeto, se muestra con su clave en vez de romper el render de React.
const etiquetaChip = (v) => (v && typeof v === 'object' ? fichaKey(v) : v);

const Chips = ({ valores, vacio, colorKey = '' }) => {
  if (!valores || !valores.length) return <em className="ayuda-sin-dato">{vacio}</em>;
  return (
    <span className="ayuda-chips">
      {valores.map((v, i) => (
        <span
          className={`ayuda-chip ${colorKey ? `ayuda-chip-ficha ${colorKey}` : ''}`}
          key={`${v}-${i}`}
        >
          {etiquetaChip(v)}
        </span>
      ))}
    </span>
  );
};

const PanelAyudaEstrategica = ({
  salaState,
  egoId,
  onClose,
  colorPipsActivo = false,
  onToggleColorPips = null,
  partidaFinalizada = false,
}) => {
  const { jugadores, hayDatos } = useMemo(
    () => construirInforme(salaState, egoId),
    [salaState, egoId]
  );

  // Misma medida que el stage del multijugador (App.jsx lo monta con
  // designW=DESIGN_W): el ancho es FIJO, no fluido, para que los topes de este
  // panel coincidan con los del tablero en todos los clientes.
  const { k, stageW } = useGlobalScale(DESIGN_H, DESIGN_W);
  const [pos, setPos] = useState(() => ({
    x: Math.max(MARGEN, Math.round((stageW - ANCHO_INICIAL) / 2)),
    y: 96,
  }));
  const [tam, setTam] = useState({ w: ANCHO_INICIAL, h: ALTO_INICIAL });
  const [expandidos, setExpandidos] = useState({});
  const cajaRef = useRef(null);

  // Limpiar acordeones al iniciar una nueva ronda o partida
  const roundNumber = salaState && salaState.roundNumber;
  const boardLength = (salaState && Array.isArray(salaState.board)) ? salaState.board.length : 0;
  useEffect(() => {
    if (boardLength === 0) {
      setExpandidos({});
    }
  }, [roundNumber, boardLength]);

  const toggleExpandido = (pid, esYo) => {
    setExpandidos((prev) => {
      const valorActual = prev[pid] !== undefined ? prev[pid] : esYo;
      return {
        ...prev,
        [pid]: !valorActual,
      };
    });
  };

  const arrastrar = (e) => {
    if (e.button !== 0 || (e.target.closest && e.target.closest('button'))) return;
    e.preventDefault();
    const ox = e.clientX;
    const oy = e.clientY;
    const { x: px, y: py } = pos;
    const topeX = Math.max(MARGEN, stageW - tam.w - MARGEN);
    const topeY = Math.max(MARGEN, DESIGN_H - 44);
    const mover = (ev) => {
      const nx = (ev.clientX - ox) / k + px;
      const ny = (ev.clientY - oy) / k + py;
      setPos({ x: Math.min(Math.max(nx, 8), topeX), y: Math.min(Math.max(ny, 8), topeY) });
    };
    const fin = () => {
      window.removeEventListener('pointermove', mover);
      window.removeEventListener('pointerup', fin);
    };
    window.addEventListener('pointermove', mover);
    window.addEventListener('pointerup', fin);
  };

  const redimensionar = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const ow = tam.w;
    const oh = tam.h;
    const ox = e.clientX;
    const oy = e.clientY;
    const mover = (ev) => {
      const ancho = ow + (ev.clientX - ox) / k;
      const alto = oh + (ev.clientY - oy) / k;
      setTam({
        w: Math.min(Math.max(Math.round(ancho), MIN_ANCHO), Math.max(MIN_ANCHO, stageW - pos.x - MARGEN)),
        h: Math.min(Math.max(Math.round(alto), MIN_ALTO), Math.max(MIN_ALTO, DESIGN_H - pos.y - MARGEN)),
      });
    };
    const fin = () => {
      window.removeEventListener('pointermove', mover);
      window.removeEventListener('pointerup', fin);
    };
    window.addEventListener('pointermove', mover);
    window.addEventListener('pointerup', fin);
  };

  // Cierre 1: tecla Escape.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.repeat) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Cierre 2: clic fuera de la ventana. El oyente se registra con un retardo
  // de un tick a propósito: el clic que abre el panel sigue burbujeando cuando
  // este efecto se monta, y sin el retardo ese mismo clic lo cerraría al
  // instante. Es el problema que en el plan original se tapaba con
  // `stopPropagation` en el botón.
  useEffect(() => {
    const onClick = (e) => {
      if (cajaRef.current && cajaRef.current.contains(e.target)) return;
      onClose();
    };
    const id = setTimeout(() => document.addEventListener('click', onClick), 0);
    return () => {
      clearTimeout(id);
      document.removeEventListener('click', onClick);
    };
  }, [onClose]);

  return (
    <div
      className="ayuda-window"
      ref={cajaRef}
      style={{ width: tam.w, height: tam.h, left: pos.x, top: pos.y }}
      role="dialog"
      aria-label="Tabla de análisis estratégico"
    >
      <header className="ayuda-head" onPointerDown={arrastrar}>
        <span className="ayuda-titulo">⋮⋮ Tabla de Análisis Estratégico</span>
        <button className="ayuda-cerrar" onClick={onClose} title="Cerrar" aria-label="Cerrar la tabla de análisis">
          <X size={16} />
        </button>
      </header>

      <div className="ayuda-body">
        {!hayDatos && (
          <p className="ayuda-vacio">
            Todavía no hay nada que analizar. Esta tabla se llena sola a partir de la primera jugada.
          </p>
        )}

        {jugadores.map((j) => {
          const estaAbierto = expandidos[j.id] !== undefined ? !!expandidos[j.id] : j.soyYo;
          return (
            <section className={`ayuda-jugador ${j.soyYo ? 'yo' : 'rival'}`} key={j.id}>
              <div className="ayuda-cab">
                <span className={`ayuda-nombre-pill ${j.colorKey}`}>{j.soyYo ? `${j.nombre} (tú)` : j.nombre}</span>
                {j.rol && <span className="ayuda-rol">{ROL_ETIQUETA[j.rol] || j.rol}</span>}
                <span className="ayuda-restantes">{j.restantes} en mano</span>
                <button
                  type="button"
                  className={`ayuda-toggle-btn ${estaAbierto ? 'abierto' : ''}`}
                  onClick={() => toggleExpandido(j.id, j.soyYo)}
                  title={estaAbierto ? 'Ocultar datos de este jugador' : 'Mostrar datos de este jugador'}
                  aria-label={estaAbierto ? 'Ocultar datos de este jugador' : 'Mostrar datos de este jugador'}
                >
                  {estaAbierto ? 'Ocultar' : 'Mostrar'}
                  {estaAbierto ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>
              </div>

              {estaAbierto && (
                <div className="ayuda-datos-cuerpo">
                  <div className="ayuda-dato">
                    <span className="ayuda-etq">❌ Pintas falladas</span>
                    <Chips valores={j.falladas} vacio="Ninguna" />
                  </div>

                  <div className="ayuda-dato">
                    <span className="ayuda-etq">🎲 Pintas que ya jugó</span>
                    <Chips valores={j.pintas} vacio="Ninguna" />
                  </div>

                  <div className="ayuda-dato">
                    <span className="ayuda-etq">🀫 Fichas descubiertas</span>
                    <Chips valores={j.descubiertas} vacio="Ninguna" />
                  </div>

                  <div className="ayuda-dato">
                    <span className="ayuda-etq">🗒️ Historial público</span>
                    <Chips valores={j.jugadas} vacio="Sin jugadas" colorKey={j.colorKey} />
                  </div>
                </div>
              )}
            </section>
          );
        })}
      </div>

      {partidaFinalizada && onToggleColorPips && (
        <footer className="ayuda-footer">
          <button
            type="button"
            className={`ayuda-btn-color ${colorPipsActivo ? 'activo' : ''}`}
            onClick={onToggleColorPips}
            title={colorPipsActivo ? 'Volver a fichas clásicas de marfil' : 'Ver colores de pintas (0 a 6) en la mesa'}
          >
            🎨 {colorPipsActivo ? 'Pintas en color: ACTIVADAS' : 'Ver Colores (Modo Análisis)'}
          </button>
        </footer>
      )}

      <div className="ayuda-resize" onPointerDown={redimensionar} aria-hidden="true" />
    </div>
  );
};

export default PanelAyudaEstrategica;
