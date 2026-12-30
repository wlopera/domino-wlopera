import React, { useState, useRef, useMemo, useEffect } from 'react';
import {
  Trophy,
  Play,
  Eye,
  FastForward,
  Download,
  Upload,
  Trash2,
  ArrowLeft,
  PlusCircle,
  Lock,
  Calendar,
  Sparkles,
} from 'lucide-react';
import { useTorneoIA } from '../../context/TorneoIAContext';
import { normalizarNombre, MAX_NOMBRE } from '../../utils/nombre';
import {
  CANALES_BOTS,
  CATALOGO_VELOCIDADES_BOT,
  VELOCIDAD_BOTS_DEFECTO,
  USAR_SENAL_RAPIDA_DEFECTO,
  esNivelElegibleSenalRapida,
  obtenerCatalogoParaCanal,
  obtenerMetaNivelBot,
  normalizarNivelUniforme,
} from '../../utils/catalogoNivelesBot';
import EquipoIAModal from './EquipoIAModal';
import GrupoIAModal from './GrupoIAModal';
import ChampionModal from '../ChampionModal';
import ConfettiOverlay from '../ConfettiOverlay';

const MAX_GRUPOS_FASE = 8;
const MAX_PARTIDOS_GRUPO = 64;
const CONFETTI_CHAMPION_DUR_MS = 30000;
const CONFETTI_FADE_MS = 700;

const TorneoIADashboard = ({ onVolverInicio }) => {
  const {
    torneo,
    progresoSimulacion,
    cargando,
    error,
    setError,
    savesInfo,
    crearNuevoTorneo,
    importarTorneoJson,
    descargarTorneoJson,
    simular,
    limpiarSavesServidor,
    iniciarPartidoVivo,
    cerrarTorneoActual,
  } = useTorneoIA();

  const [nombreTorneo, setNombreTorneo] = useState('Torneo Mundial Bots IA');
  const [nombreHumano, setNombreHumano] = useState(() => {
    if (typeof sessionStorage === 'undefined') return 'William';
    return sessionStorage.getItem('domino_nombre_bots') || 'William';
  });
  const [usarGemini, setUsarGemini] = useState(true);
  const [nivelBotsVivo, setNivelBotsVivo] = useState(5);
  const [velocidadBotsVivo, setVelocidadBotsVivo] = useState(VELOCIDAD_BOTS_DEFECTO);
  const [usarSenalRapidaVivo, setUsarSenalRapidaVivo] = useState(USAR_SENAL_RAPIDA_DEFECTO);
  const admiteSenalRapidaTorneo = esNivelElegibleSenalRapida(nivelBotsVivo);
  const usarSenalRapidaTorneoEfectivo = admiteSenalRapidaTorneo && usarSenalRapidaVivo;
  const [nivelVivoOverride, setNivelVivoOverride] = useState(null);
  const catalogoTorneo = useMemo(
    () => obtenerCatalogoParaCanal(CANALES_BOTS.TORNEO_IA),
    []
  );
  const [faseSeleccionada, setFaseSeleccionada] = useState(null);
  const [equipoModalId, setEquipoModalId] = useState(null);
  const [grupoModal, setGrupoModal] = useState(null); // { phase, groupId }
  const [confirmLimpiar, setConfirmLimpiar] = useState(false);
  // Control local para quitar los papelillos y los cohetes de campeón sin modificar ConfettiOverlay.jsx
  const [confettiDismissedKey, setConfettiDismissedKey] = useState(null);
  const [championModalDismissedKey, setChampionModalDismissedKey] = useState(null);

  const fileInputRef = useRef(null);

  const faseVisible = useMemo(() => {
    if (!torneo) return 1;
    if (faseSeleccionada && torneo.phases && torneo.phases[faseSeleccionada]) {
      return faseSeleccionada;
    }
    return torneo.currentPhase || 1;
  }, [torneo, faseSeleccionada]);

  const equiposMap = useMemo(() => {
    if (!torneo || !Array.isArray(torneo.teams)) return new Map();
    return new Map(torneo.teams.map((t) => [t.id, t]));
  }, [torneo]);

  const celebrationKey =
    torneo && torneo.championTeamId ? `${torneo.id}_${torneo.championTeamId}` : null;

  useEffect(() => {
    if (!celebrationKey || confettiDismissedKey === celebrationKey) return undefined;
    const timer = setTimeout(() => {
      setConfettiDismissedKey(celebrationKey);
    }, CONFETTI_CHAMPION_DUR_MS + CONFETTI_FADE_MS);
    return () => clearTimeout(timer);
  }, [celebrationKey, confettiDismissedKey]);

  const handleCrear = async (e) => {
    e.preventDefault();
    const res = await crearNuevoTorneo({
      nombreTorneo: nombreTorneo.trim() || 'Torneo Mundial Bots IA',
      nombreHumano: normalizarNombre(nombreHumano, MAX_NOMBRE, true) || 'William',
      usarGemini,
      nivelBots: nivelBotsVivo,
      velocidadBots: velocidadBotsVivo,
      usarSenalRapida: usarSenalRapidaTorneoEfectivo,
    });
    if (res && res.ok) {
      setNivelVivoOverride(null);
      setFaseSeleccionada(1);
      setConfettiDismissedKey(null);
      setChampionModalDismissedKey(null);
    }
  };

  const handleArchivoJson = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const texto = await file.text();
      const parsed = JSON.parse(texto);
      const res = await importarTorneoJson(parsed);
      if (res && res.ok && res.torneo) {
        setNivelVivoOverride(null);
        setFaseSeleccionada(res.torneo.currentPhase);
        setConfettiDismissedKey(null);
      }
    } catch {
      setError('No se pudo leer el archivo JSON seleccionado.');
    }
  };

  const handleConfirmarLimpieza = async () => {
    setConfirmLimpiar(false);
    await limpiarSavesServidor();
  };

  // ---- VISTA INICIAL DEL TORNEO BOTS IA (CREAR O CARGAR JSON) -------------
  if (!torneo) {
    return (
      <div className="torneo-ia-view">
        <header className="torneo-ia-header">
          <div className="torneo-ia-header-left">
            <span className="torneo-ia-header-title">🏆 Torneo Mundial Bots IA</span>
            <span className="torneo-ia-header-badge">
              16 Selecciones · Simular N1 · Vivo {obtenerMetaNivelBot(nivelBotsVivo, 5).badge} · 100 pts
            </span>
          </div>
          <div className="torneo-ia-header-actions">
            <button
              type="button"
              className="torneo-ia-btn danger mini"
              onClick={() => setConfirmLimpiar(true)}
              disabled={cargando || savesInfo.count === 0}
              title="Eliminar los respaldos JSON generados en backend/torneos_ia_saves/"
            >
              <Trash2 size={14} /> Limpiar JSONs servidor ({savesInfo.count})
            </button>
            <button type="button" className="torneo-ia-btn outline mini" onClick={onVolverInicio}>
              <ArrowLeft size={14} /> Inicio
            </button>
          </div>
        </header>

        <div className="torneo-ia-setup-wrap">
          <div style={{ width: '100%', maxWidth: 860 }}>
            {error && (
              <div className="torneo-ia-alert-error">
                <span>⚠️ {error}</span>
                <button
                  type="button"
                  className="torneo-ia-btn outline mini"
                  onClick={() => setError('')}
                >
                  ✕
                </button>
              </div>
            )}

            <div className="torneo-ia-matrix-strip">
              <span className="torneo-ia-matrix-pill">⚡ Simular: N1: Básico (0 ms · sin Gemini)</span>
              <span className="torneo-ia-matrix-pill">
                👁️ Ver Bots: {obtenerMetaNivelBot(nivelBotsVivo, 5).etiqueta} (4 manos abiertas)
              </span>
              <span className="torneo-ia-matrix-pill">
                🎮 Jugar Humano: {obtenerMetaNivelBot(nivelBotsVivo, 5).etiqueta} (nivel uniforme)
              </span>
            </div>

            <div className="torneo-ia-setup-grid">
              <div className="torneo-ia-card">
                <h3>✨ Crear Nuevo Torneo Bots IA</h3>
                <p className="torneo-ia-hint">
                  Genera 16 selecciones (Venezuela + 15 rivales de 2 jugadores fijos), 3 fases Round
                  Robin ida y vuelta a 100 puntos impulsadas por el motor Bots IA y autoguardado al
                  cierre de cada ronda.
                </p>
                <form onSubmit={handleCrear}>
                  <div className="torneo-ia-field">
                    <label htmlFor="torneo-ia-nombre">Nombre del Torneo</label>
                    <input
                      id="torneo-ia-nombre"
                      type="text"
                      maxLength={60}
                      value={nombreTorneo}
                      onChange={(e) => setNombreTorneo(e.target.value)}
                      placeholder="Ej. Torneo Mundial Bots IA 2026"
                    />
                  </div>
                  <div className="torneo-ia-field">
                    <label htmlFor="torneo-ia-humano">Capitán de Venezuela 🇻🇪</label>
                    <input
                      id="torneo-ia-humano"
                      type="text"
                      maxLength={MAX_NOMBRE}
                      value={nombreHumano}
                      onChange={(e) => setNombreHumano(normalizarNombre(e.target.value))}
                      placeholder="Tu nombre"
                    />
                  </div>
                  <div className="torneo-ia-field">
                    <label>Nivel uniforme de bots en vivo (Jugar / Ver)</label>
                    <div className="torneo-ia-level-selector">
                      {catalogoTorneo.map((item) => (
                        <button
                          key={item.nivel}
                          type="button"
                          className={`torneo-ia-level-btn ${item.nivel === 5 ? 'n5' : ''} ${item.nivel === 6 ? 'n6' : ''} ${nivelBotsVivo === item.nivel ? 'active' : ''}`}
                          onClick={() => setNivelBotsVivo(item.nivel)}
                        >
                          {item.etiqueta}
                        </button>
                      ))}
                    </div>
                    <p className="torneo-ia-hint" style={{ marginTop: 6, marginBottom: 0 }}>
                      Simular (headless) siempre corre en <strong>N1: Básico</strong> a 0 ms sin Gemini.
                    </p>
                  </div>
                  <div className="torneo-ia-field">
                    <label>Velocidad de respuesta de los bots en vivo</label>
                    <div className="torneo-ia-level-selector">
                      {CATALOGO_VELOCIDADES_BOT.map((vel) => (
                        <button
                          key={vel.id}
                          type="button"
                          className={`torneo-ia-level-btn ${velocidadBotsVivo === vel.id ? 'active' : ''}`}
                          onClick={() => setVelocidadBotsVivo(vel.id)}
                          title={vel.descripcion}
                        >
                          {vel.etiqueta}
                        </button>
                      ))}
                    </div>
                  </div>
                  <label
                    className="torneo-ia-check"
                    style={{
                      opacity: admiteSenalRapidaTorneo ? 1 : 0.55,
                      cursor: admiteSenalRapidaTorneo ? 'pointer' : 'not-allowed',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={usarSenalRapidaTorneoEfectivo}
                      disabled={!admiteSenalRapidaTorneo}
                      onChange={(e) => setUsarSenalRapidaVivo(e.target.checked)}
                    />
                    Pensada rápida (+) y destello violeta {admiteSenalRapidaTorneo ? '(N4–N6)' : '(solo N4–N6)'}
                  </label>
                  <label className="torneo-ia-check">
                    <input
                      type="checkbox"
                      checked={usarGemini}
                      onChange={(e) => setUsarGemini(e.target.checked)}
                    />
                    Completar selecciones con Gemini API (respaldo local automático si falla)
                  </label>
                  <button
                    type="submit"
                    className="torneo-ia-btn success"
                    disabled={cargando}
                    style={{ width: '100%', justifyContent: 'center' }}
                  >
                    <PlusCircle size={16} />{' '}
                    {cargando ? 'Creando Torneo Bots IA...' : 'Crear Torneo Bots IA'}
                  </button>
                </form>
              </div>

              <div className="torneo-ia-card">
                <h3>📂 Reanudar Torneo Bots IA desde JSON</h3>
                <p className="torneo-ia-hint">
                  Carga un archivo JSON Maestro de Torneo Bots IA (<code>tipoTorneo: &quot;BOTS_AVANZADOS&quot;</code>)
                  para retomar exactamente en la fase, ronda y marcador donde quedaste con todos sus
                  replays.
                </p>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,application/json"
                  style={{ display: 'none' }}
                  onChange={handleArchivoJson}
                />
                <button
                  type="button"
                  className="torneo-ia-btn"
                  disabled={cargando}
                  onClick={() => fileInputRef.current && fileInputRef.current.click()}
                  style={{ width: '100%', justifyContent: 'center', marginBottom: 12 }}
                >
                  <Upload size={16} /> Cargar JSON Local (Bots IA)
                </button>
                <p className="torneo-ia-hint" style={{ marginBottom: 0 }}>
                  Respaldos automáticos almacenados en <code>torneos_ia_saves/</code>:{' '}
                  <strong>{savesInfo.count}</strong> archivo(s).
                </p>
              </div>
            </div>
          </div>
        </div>

        {confirmLimpiar && (
          <div className="torneo-ia-modal-overlay" onClick={() => setConfirmLimpiar(false)}>
            <div
              className="torneo-ia-modal-card"
              style={{ maxWidth: 440 }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="torneo-ia-modal-head">
                <h3 style={{ margin: 0, fontSize: 16 }}>🧹 Limpiar respaldos IA del servidor</h3>
              </div>
              <div className="torneo-ia-modal-body">
                <p className="torneo-ia-hint">
                  Se eliminarán los <strong>{savesInfo.count}</strong> archivo(s) JSON guardados en{' '}
                  <code>backend/torneos_ia_saves/</code>. Esto no afecta al Torneo Clásico ni borra
                  el torneo activo en tu pantalla.
                </p>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                  <button
                    type="button"
                    className="torneo-ia-btn outline"
                    onClick={() => setConfirmLimpiar(false)}
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    className="torneo-ia-btn danger"
                    onClick={handleConfirmarLimpieza}
                  >
                    Sí, borrar archivos
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ---- DASHBOARD PRINCIPAL DEL TORNEO BOTS IA ACTIVO ----------------------
  const faseData = torneo.phases && torneo.phases[faseVisible];
  const faseActivaData = torneo.phases && torneo.phases[torneo.currentPhase];
  const esFaseActiva = faseVisible === torneo.currentPhase;
  const campeon = torneo.championTeamId ? equiposMap.get(torneo.championTeamId) : null;
  const roundsPerGroup = (torneo.meta && torneo.meta.roundsPerGroup) || 6;
  const tiebreakRound = (torneo.meta && torneo.meta.tiebreakRound) || roundsPerGroup + 1;
  const esRondaDesempate = torneo.currentRound === tiebreakRound;
  const etiquetaVuelta =
    roundsPerGroup === 6 ? (torneo.currentRound <= 3 ? 'Ida' : 'Vuelta') : null;

  const mostrarPapelillosCampeon =
    Boolean(celebrationKey) && confettiDismissedKey !== celebrationKey;

  // Partidos de la ronda actual (bloqueo estricto: solo la ronda vigente tiene acciones de juego)
  const partidosRondaActual = [];
  if (faseActivaData && Array.isArray(faseActivaData.groups) && torneo.status === 'ACTIVO') {
    const limGrupos = Math.min(faseActivaData.groups.length, MAX_GRUPOS_FASE);
    for (let g = 0; g < limGrupos; g += 1) {
      const grp = faseActivaData.groups[g];
      if (!grp) continue;
      const lista = esRondaDesempate ? grp.tiebreakMatches || [] : grp.matches || [];
      const limPartidos = Math.min(lista.length, MAX_PARTIDOS_GRUPO);
      for (let m = 0; m < limPartidos; m += 1) {
        if (lista[m] && lista[m].round === torneo.currentRound) {
          partidosRondaActual.push({ ...lista[m], groupName: grp.name });
        }
      }
    }
  }
  const pendientesRondaCount = partidosRondaActual.filter((p) => p.status !== 'FINALIZADO').length;
  const nivelVivoEfectivo = normalizarNivelUniforme(
    nivelVivoOverride !== null
      ? nivelVivoOverride
      : (torneo.meta && torneo.meta.nivelBotsVivo),
    5,
    { canal: CANALES_BOTS.TORNEO_IA }
  );
  const metaNivelVivoEfectivo = obtenerMetaNivelBot(nivelVivoEfectivo, 5);

  return (
    <div className="torneo-ia-view">
      {campeon && championModalDismissedKey !== celebrationKey && (
        <ChampionModal
          championTeamName={`${campeon.flag || ''} ${campeon.country}`.trim()}
          loserTeamName=""
          loserScore={null}
          onClose={() => setChampionModalDismissedKey(celebrationKey)}
          onNewGame={null}
          persistFireworks={false}
        />
      )}

      {mostrarPapelillosCampeon && (
        <>
          <ConfettiOverlay magnitud="partida" durMs={CONFETTI_CHAMPION_DUR_MS} granFiesta={true} />
          <button
            type="button"
            className="torneo-ia-btn warn mini torneo-ia-confetti-dismiss"
            onClick={() => setConfettiDismissedKey(celebrationKey)}
            title="Ocultar los papelillos de celebración inmediatamente"
          >
            <Sparkles size={14} /> Quitar papelillos
          </button>
        </>
      )}

      <header className="torneo-ia-header">
        <div className="torneo-ia-header-left">
          <span className="torneo-ia-header-title">🏆 {torneo.name}</span>
          <span className="torneo-ia-header-badge">
            Bots IA · ID: {torneo.id} · Fase {torneo.currentPhase} ·{' '}
            {esRondaDesempate
              ? 'Desempates'
              : `Ronda ${torneo.currentRound}/${roundsPerGroup}${
                  etiquetaVuelta ? ` (${etiquetaVuelta})` : ''
                }`}
          </span>
        </div>

        <div className="torneo-ia-header-actions">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            style={{ display: 'none' }}
            onChange={handleArchivoJson}
          />
          <button
            type="button"
            className="torneo-ia-btn mini"
            onClick={descargarTorneoJson}
            disabled={cargando}
          >
            <Download size={14} /> Descargar JSON
          </button>
          <button
            type="button"
            className="torneo-ia-btn outline mini"
            onClick={() => fileInputRef.current && fileInputRef.current.click()}
            disabled={cargando}
          >
            <Upload size={14} /> Cargar JSON
          </button>
          <button
            type="button"
            className="torneo-ia-btn danger mini"
            onClick={() => setConfirmLimpiar(true)}
            disabled={cargando || savesInfo.count === 0}
            title="Borrar JSONs de autoguardado en backend/torneos_ia_saves/"
          >
            <Trash2 size={14} /> Limpiar JSONs ({savesInfo.count})
          </button>
          <button
            type="button"
            className="torneo-ia-btn outline mini"
            onClick={cerrarTorneoActual}
            disabled={cargando}
          >
            <PlusCircle size={14} /> Nuevo
          </button>
          <button type="button" className="torneo-ia-btn outline mini" onClick={onVolverInicio}>
            <ArrowLeft size={14} /> Inicio
          </button>
        </div>
      </header>

      <div className="torneo-ia-body">
        {error && (
          <div className="torneo-ia-alert-error">
            <span>⚠️ {error}</span>
            <button
              type="button"
              className="torneo-ia-btn outline mini"
              onClick={() => setError('')}
            >
              ✕
            </button>
          </div>
        )}

        {progresoSimulacion && (
          <div className="torneo-ia-progress-bar">
            <div className="torneo-ia-progress-head">
              <span>
                ⚡ Simulando secuencialmente (N1): <strong>{progresoSimulacion.label}</strong>
              </span>
              <span>
                {progresoSimulacion.completed} / {progresoSimulacion.total}
              </span>
            </div>
            <div className="torneo-ia-progress-track">
              <div
                className="torneo-ia-progress-fill"
                style={{
                  width: `${
                    progresoSimulacion.total > 0
                      ? Math.round((progresoSimulacion.completed / progresoSimulacion.total) * 100)
                      : 0
                  }%`,
                }}
              />
            </div>
          </div>
        )}

        {campeon && (
          <div className="torneo-ia-champion-banner">
            <div>
              <div className="torneo-ia-champion-title">
                <Trophy size={22} style={{ verticalAlign: 'middle', marginRight: 8 }} />
                CAMPEÓN MUNDIAL BOTS IA: {campeon.flag} {campeon.country}
              </div>
              <div style={{ fontSize: 13, color: '#e2e8f0', marginTop: 4 }}>
                Pareja campeona: {(campeon.players || []).map((p) => p.name).join(' & ')}
              </div>
            </div>
            <div className="torneo-ia-champion-actions">
              {mostrarPapelillosCampeon && (
                <button
                  type="button"
                  className="torneo-ia-btn warn"
                  onClick={() => setConfettiDismissedKey(celebrationKey)}
                >
                  <Sparkles size={15} /> Quitar papelillos
                </button>
              )}
              <button type="button" className="torneo-ia-btn" onClick={descargarTorneoJson}>
                <Download size={15} /> Guardar Torneo Finalizado (JSON)
              </button>
            </div>
          </div>
        )}

        {/* Navegación por pestañas de fases */}
        <div className="torneo-ia-tabs">
          {[1, 2, 3].map((num) => {
            const habilitada = Boolean(torneo.phases && torneo.phases[num]);
            const etiquetas = {
              1: 'Fase 1 — Grupos (A-D)',
              2: 'Fase 2 — Semifinales (E-F)',
              3: 'Fase 3 — Mesa Final',
            };
            return (
              <button
                key={num}
                type="button"
                className={`torneo-ia-tab ${faseVisible === num ? 'active' : ''}`}
                disabled={!habilitada}
                onClick={() => setFaseSeleccionada(num)}
              >
                {!habilitada && <Lock size={12} style={{ marginRight: 5, verticalAlign: 'middle' }} />}
                {etiquetas[num]}
              </button>
            );
          })}
        </div>

        {/* Tablas de posiciones por grupo */}
        {faseData && (
          <div className="torneo-ia-groups-grid">
            {(faseData.groups || []).map((grp) => {
              const pendientesGrupo =
                esFaseActiva && torneo.status === 'ACTIVO'
                  ? (esRondaDesempate ? grp.tiebreakMatches || [] : grp.matches || []).filter(
                      (m) => m.round === torneo.currentRound && m.status !== 'FINALIZADO'
                    ).length
                  : 0;

              return (
                <div key={grp.id} className="torneo-ia-group-card">
                  <div className="torneo-ia-group-head">
                    <button
                      type="button"
                      className="torneo-ia-group-title"
                      onClick={() => setGrupoModal({ phase: faseVisible, groupId: grp.id })}
                      title="Ver calendario de 6 rondas, desempates y repeticiones del grupo"
                    >
                      <Calendar size={15} /> {grp.name}
                    </button>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      {grp.status === 'DESEMPATE' && (
                        <span className="torneo-ia-status-pill warn">DESEMPATE</span>
                      )}
                      {grp.status === 'COMPLETADO' && (
                        <span className="torneo-ia-status-pill ok">CERRADO</span>
                      )}
                      {esFaseActiva && pendientesGrupo > 0 && (
                        <button
                          type="button"
                          className="torneo-ia-btn outline mini"
                          disabled={cargando}
                          onClick={() => simular({ scope: 'grupo', groupId: grp.id })}
                          title="Simular en N1 (0 ms) los partidos pendientes de este grupo en la ronda actual"
                        >
                          <FastForward size={12} /> Simular Grupo
                        </button>
                      )}
                    </div>
                  </div>

                  <table className="torneo-ia-table">
                    <thead>
                      <tr>
                        <th>Selección</th>
                        <th>PJ</th>
                        <th>PG</th>
                        <th>PP</th>
                        <th>PF</th>
                        <th>PC</th>
                        <th>DIF</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(grp.standings || []).map((row) => {
                        const eq = equiposMap.get(row.teamId);
                        const rowCls =
                          row.zone === 'CAMPEON'
                            ? 'torneo-ia-row-campeon'
                            : row.zone === 'CLASIFICADO'
                              ? 'torneo-ia-row-clasificado'
                              : row.zone === 'DESEMPATE'
                                ? 'torneo-ia-row-desempate'
                                : '';

                        return (
                          <tr key={row.teamId} className={rowCls}>
                            <td>
                              <button
                                type="button"
                                className="torneo-ia-team-link"
                                onClick={() => setEquipoModalId(row.teamId)}
                              >
                                <span>{eq ? eq.flag : '🏳️'}</span>
                                <span>{eq ? eq.country : row.teamId}</span>
                                {eq && eq.isHumanTeam && (
                                  <span className="torneo-ia-badge-you">TÚ</span>
                                )}
                              </button>
                            </td>
                            <td>{row.PJ}</td>
                            <td>
                              <strong>{row.PG}</strong>
                            </td>
                            <td>{row.PP}</td>
                            <td>{row.PF}</td>
                            <td>{row.PC}</td>
                            <td
                              style={{
                                color:
                                  row.DIF > 0 ? '#86efac' : row.DIF < 0 ? '#fca5a5' : '#cbd5e1',
                              }}
                            >
                              {row.DIF > 0 ? `+${row.DIF}` : row.DIF}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              );
            })}
          </div>
        )}

        {/* Panel de Ronda Actual con bloqueo estricto */}
        {torneo.status === 'ACTIVO' && (
          <div className="torneo-ia-round-panel">
            <div className="torneo-ia-round-head">
              <div>
                <h3 style={{ margin: 0, fontSize: 16 }}>
                  {esRondaDesempate
                    ? `⚖️ Desempates Activos — Fase ${torneo.currentPhase}`
                    : `🎯 Ronda Actual: Fase ${torneo.currentPhase} · Ronda ${torneo.currentRound} de ${roundsPerGroup}${
                        etiquetaVuelta ? ` (${etiquetaVuelta})` : ''
                      }`}
                </h3>
                <span style={{ fontSize: 12, color: '#9fb4be' }}>
                  {pendientesRondaCount > 0
                    ? `Faltan ${pendientesRondaCount} partido(s) para cerrar la ronda, autoguardar respaldo JSON y desbloquear la siguiente.`
                    : 'Ronda completada.'}
                </span>
              </div>

              <div className="torneo-ia-round-level-bar">
                <label htmlFor="torneo-ia-nivel-vivo-select">Nivel en vivo:</label>
                <select
                  id="torneo-ia-nivel-vivo-select"
                  className="torneo-ia-level-select"
                  aria-label="Nivel uniforme de bots en vivo"
                  value={nivelVivoEfectivo}
                  onChange={(e) =>
                    setNivelVivoOverride(
                      normalizarNivelUniforme(e.target.value, 5, { canal: CANALES_BOTS.TORNEO_IA })
                    )
                  }
                >
                  {catalogoTorneo.map((item) => (
                    <option key={item.nivel} value={item.nivel}>
                      {item.etiqueta}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                className="torneo-ia-btn"
                disabled={cargando || pendientesRondaCount === 0}
                onClick={() => simular({ scope: 'ronda' })}
                title="Simular toda la ronda secuencialmente en Nivel 1 (0 ms, sin Gemini)"
              >
                <FastForward size={15} />{' '}
                {cargando ? 'Simulando (N1)...' : 'Simular Ronda Completa'}
              </button>
            </div>

            <div className="torneo-ia-matches-list">
              {partidosRondaActual.map((m) => {
                const tA = equiposMap.get(m.teamAId);
                const tB = equiposMap.get(m.teamBId);
                const esPartidoHumano = Boolean(
                  (tA && tA.isHumanTeam) || (tB && tB.isHumanTeam)
                );
                const finalizado = m.status === 'FINALIZADO';

                return (
                  <div
                    key={m.matchId}
                    className={`torneo-ia-match-row ${esPartidoHumano ? 'human' : ''}`}
                  >
                    <div className="torneo-ia-match-top">
                      <span>
                        {m.groupName} ·{' '}
                        {m.isTiebreak ? m.tiebreakLabel || 'Desempate' : m.matchId}
                      </span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        {m.botLevel && (
                          <span className="torneo-ia-status-pill info">{m.botLevel}</span>
                        )}
                        <span
                          className={`torneo-ia-status-pill ${
                            finalizado ? 'ok' : m.status === 'EN_CURSO' ? 'warn' : ''
                          }`}
                        >
                          {m.status}
                        </span>
                      </div>
                    </div>

                    <div className="torneo-ia-match-vs">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="torneo-ia-team-link"
                          onClick={() => setEquipoModalId(m.teamAId)}
                        >
                          {tA ? `${tA.flag} ${tA.country}` : m.teamAId}
                        </button>
                        <span style={{ color: '#9fb4be' }}>vs</span>
                        <button
                          type="button"
                          className="torneo-ia-team-link"
                          onClick={() => setEquipoModalId(m.teamBId)}
                        >
                          {tB ? `${tB.flag} ${tB.country}` : m.teamBId}
                        </button>
                      </div>
                      <span className="torneo-ia-match-score">
                        {finalizado ? `${m.scoreA} - ${m.scoreB}` : '0 - 0'}
                      </span>
                    </div>

                    <div className="torneo-ia-match-actions">
                      {!finalizado && esPartidoHumano && (
                        <button
                          type="button"
                          className="torneo-ia-btn success mini"
                          disabled={cargando}
                          onClick={() =>
                            iniciarPartidoVivo({
                              matchId: m.matchId,
                              executionMode: 'HUMAN_VS_BOTS',
                              nivelBots: nivelVivoEfectivo,
                            })
                          }
                          title={`Jugar en vivo contra 3 Bots Avanzados ${metaNivelVivoEfectivo.etiqueta}`}
                        >
                          <Play size={13} /> Jugar ({metaNivelVivoEfectivo.codigo})
                        </button>
                      )}
                      {!finalizado && (
                        <button
                          type="button"
                          className="torneo-ia-btn outline mini"
                          disabled={cargando}
                          onClick={() =>
                            iniciarPartidoVivo({
                              matchId: m.matchId,
                              executionMode: 'BOTS_VISIBLE',
                              nivelBots: nivelVivoEfectivo,
                            })
                          }
                          title={`Ver a los 4 bots ${metaNivelVivoEfectivo.etiqueta} jugando con las 4 manos descubiertas`}
                        >
                          <Eye size={13} /> Ver ({metaNivelVivoEfectivo.codigo})
                        </button>
                      )}
                      {!finalizado && (
                        <button
                          type="button"
                          className="torneo-ia-btn outline mini"
                          disabled={cargando}
                          onClick={() => simular({ scope: 'partido', matchId: m.matchId })}
                          title="Simular rápido en Nivel 1 (0 ms, sin Gemini)"
                        >
                          <FastForward size={13} /> Simular (N1)
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Modal de Equipo */}
      {equipoModalId && (
        <EquipoIAModal
          torneo={torneo}
          teamId={equipoModalId}
          onClose={() => setEquipoModalId(null)}
        />
      )}

      {/* Modal de Grupo */}
      {grupoModal && (
        <GrupoIAModal
          torneo={torneo}
          phaseNum={grupoModal.phase}
          groupId={grupoModal.groupId}
          onClose={() => setGrupoModal(null)}
          onSelectTeam={(tid) => {
            setGrupoModal(null);
            setEquipoModalId(tid);
          }}
        />
      )}

      {/* Modal de confirmación para limpiar JSONs del servidor */}
      {confirmLimpiar && (
        <div className="torneo-ia-modal-overlay" onClick={() => setConfirmLimpiar(false)}>
          <div
            className="torneo-ia-modal-card"
            style={{ maxWidth: 440 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="torneo-ia-modal-head">
              <h3 style={{ margin: 0, fontSize: 16 }}>🧹 Limpiar JSONs IA del servidor</h3>
            </div>
            <div className="torneo-ia-modal-body">
              <p className="torneo-ia-hint">
                ¿Seguro que deseas eliminar los <strong>{savesInfo.count}</strong> archivo(s) JSON de
                autoguardado almacenados en <code>backend/torneos_ia_saves/</code>? Tu torneo actual
                seguirá activo y podrás descargarlo cuando quieras.
              </p>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button
                  type="button"
                  className="torneo-ia-btn outline"
                  onClick={() => setConfirmLimpiar(false)}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className="torneo-ia-btn danger"
                  onClick={handleConfirmarLimpieza}
                >
                  Sí, borrar archivos
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default TorneoIADashboard;
