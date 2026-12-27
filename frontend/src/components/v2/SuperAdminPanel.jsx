import React, { useState, useEffect, useCallback } from 'react';
import {
  Shield,
  Ticket,
  Users,
  Database,
  RefreshCw,
  Copy,
  Check,
  Trash2,
  RotateCcw,
  Ban,
  Lock,
  Unlock,
  Power,
  Sparkles,
  ChevronDown,
  ChevronUp,
  ArrowLeft,
} from 'lucide-react';
import { BACKEND_URL } from '../../utils/backendUrl';
import { useAuth } from '../../context/AuthContext';

function formatearRestante(ms) {
  if (!ms || ms <= 0) return 'Expirada';
  const totalMin = Math.floor(ms / 60000);
  const horas = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (horas > 0) return `${horas}h ${mins}m`;
  return `${mins}m`;
}

function construirUrlInvitacion(inviteToken) {
  try {
    return `${window.location.origin}/?invite=${inviteToken}`;
  } catch {
    return `/?invite=${inviteToken}`;
  }
}

const SuperAdminPanel = ({ onVolver }) => {
  const { role, token, publicAccessEnabled, activarKillSwitch } = useAuth();

  const [tab, setTab] = useState('invites'); // 'invites' | 'security' | 'system'
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');

  // Datos consolidados del backend
  const [overview, setOverview] = useState(null);
  const [invites, setInvites] = useState([]);
  const [users, setUsers] = useState([]);
  const [blockedIps, setBlockedIps] = useState([]);
  const [events, setEvents] = useState([]);

  // Filtros y expansión en Invitaciones
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedInviteId, setExpandedInviteId] = useState(null);
  const [copiedId, setCopiedId] = useState(null);

  // Formulario nueva invitación
  const [newLabel, setNewLabel] = useState('');
  const [newMaxUses, setNewMaxUses] = useState(5);
  const [newExpiresHours, setNewExpiresHours] = useState(4);
  const [creandoInvite, setCreandoInvite] = useState(false);

  // Formulario nuevo usuario ADMIN
  const [newAdminUser, setNewAdminUser] = useState('');
  const [newAdminPass, setNewAdminPass] = useState('');
  const [creandoUser, setCreandoUser] = useState(false);

  // Filtro de eventos y confirmaciones destructivas
  const [severityFilter, setSeverityFilter] = useState('ALL');
  const [confirmShutdown, setConfirmShutdown] = useState(false);
  const [confirmPurgeTarget, setConfirmPurgeTarget] = useState(null);
  const [procesandoAccion, setProcesandoAccion] = useState(false);

  const mostrarToast = useCallback((msg) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? '' : prev));
    }, 3500);
  }, []);

  const apiAdmin = useCallback(async (path, options = {}) => {
    const resp = await fetch(`${BACKEND_URL}/api/admin${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...(options.headers || {}),
      },
    });
    const data = await resp.json();
    if (!resp.ok || !data.ok) {
      throw new Error((data && data.error) || `Error HTTP ${resp.status}`);
    }
    return data;
  }, [token]);

  const cargarTodo = useCallback(async () => {
    if (!token || role !== 'SUPER_ADMIN') return;
    setCargando(true);
    setError('');
    try {
      const [ov, invRes, usrRes, ipsRes, evRes] = await Promise.all([
        apiAdmin('/overview'),
        apiAdmin('/invites'),
        apiAdmin('/users'),
        apiAdmin('/blocked-ips'),
        apiAdmin('/security-events?limit=80'),
      ]);
      setOverview(ov);
      setInvites(invRes.invites || []);
      setUsers(usrRes.users || []);
      setBlockedIps(ipsRes.blockedIps || []);
      setEvents(evRes.events || []);
    } catch (err) {
      setError(err.message || 'No se pudo cargar el Panel Super Admin');
    } finally {
      setCargando(false);
    }
  }, [apiAdmin, token, role]);

  useEffect(() => {
    cargarTodo();
  }, [cargarTodo]);

  if (role !== 'SUPER_ADMIN') {
    return (
      <div className="v2-screen">
        <div className="v2-card">
          <span className="v2-badge-lock">403 FORBIDDEN</span>
          <h1 className="v2-title">Acceso Restringido</h1>
          <p className="v2-subtitle">Este panel es exclusivo para el rol SUPER_ADMIN.</p>
          <button type="button" className="v2-btn-secondary" onClick={onVolver}>
            ← Volver
          </button>
        </div>
      </div>
    );
  }

  // ---- Acciones de Invitaciones VIP -----------------------------------------
  const handleCrearInvite = async (e) => {
    e.preventDefault();
    setCreandoInvite(true);
    setError('');
    try {
      const res = await apiAdmin('/invites', {
        method: 'POST',
        body: JSON.stringify({
          label: newLabel.trim(),
          maxUses: Number(newMaxUses) || 5,
          expiresInHours: Number(newExpiresHours) || 4,
        }),
      });
      setNewLabel('');
      setNewMaxUses(5);
      setNewExpiresHours(4);
      mostrarToast(`Invitación #${res.invite.id} creada (${res.invite.maxUses} partidas).`);
      await cargarTodo();
    } catch (err) {
      setError(err.message);
    } finally {
      setCreandoInvite(false);
    }
  };

  const handleCopiarEnlace = async (inv) => {
    const url = construirUrlInvitacion(inv.token);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(inv.id);
      mostrarToast('Enlace VIP copiado al portapapeles.');
      setTimeout(() => setCopiedId((prev) => (prev === inv.id ? null : prev)), 2000);
    } catch {
      mostrarToast(`Copia manual: ${url}`);
    }
  };

  const handleActualizarInvite = async (id, action) => {
    setProcesandoAccion(true);
    setError('');
    try {
      await apiAdmin(`/invites/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action }),
      });
      mostrarToast(action === 'revoke' ? `Invitación #${id} revocada.` : `Invitación #${id} reseteada.`);
      await cargarTodo();
    } catch (err) {
      setError(err.message);
    } finally {
      setProcesandoAccion(false);
    }
  };

  const handleEliminarInvite = async (id) => {
    setProcesandoAccion(true);
    setError('');
    try {
      await apiAdmin(`/invites/${id}`, { method: 'DELETE' });
      mostrarToast(`Invitación #${id} eliminada de SQLite.`);
      await cargarTodo();
    } catch (err) {
      setError(err.message);
    } finally {
      setProcesandoAccion(false);
    }
  };

  // ---- Acciones de GeminiGuard y Kill Switch --------------------------------
  const handleToggleGemini = async () => {
    const actual = Boolean(overview && overview.gemini && overview.gemini.geminiEnabled);
    setProcesandoAccion(true);
    setError('');
    try {
      await apiAdmin('/gemini', {
        method: 'POST',
        body: JSON.stringify({ enabled: !actual }),
      });
      mostrarToast(!actual ? 'Gemini AI activado globalmente.' : 'Gemini AI desactivado (modo táctico local).');
      await cargarTodo();
    } catch (err) {
      setError(err.message);
    } finally {
      setProcesandoAccion(false);
    }
  };

  const handleKillSwitchNivelA = async () => {
    setProcesandoAccion(true);
    setError('');
    try {
      const nivel = publicAccessEnabled ? 'lock_public' : 'unlock_public';
      const res = await activarKillSwitch(nivel, 'PANEL_SUPER_ADMIN');
      mostrarToast(
        nivel === 'lock_public'
          ? `Bloqueo Público (Nivel A) activado. Desconectados: ${res.disconnectedCount || 0}.`
          : 'Acceso público reabierto.',
      );
      await cargarTodo();
    } catch (err) {
      setError(err.message);
    } finally {
      setProcesandoAccion(false);
    }
  };

  const handleKillSwitchNivelB = async () => {
    setProcesandoAccion(true);
    setError('');
    try {
      await activarKillSwitch('shutdown', 'PANEL_SUPER_ADMIN_SHUTDOWN');
      setConfirmShutdown(false);
      mostrarToast('Apagado total limpio (Nivel B) iniciado.');
    } catch (err) {
      setError(err.message);
    } finally {
      setProcesandoAccion(false);
    }
  };

  const handleDesbloquearIp = async (ip) => {
    setProcesandoAccion(true);
    setError('');
    try {
      await apiAdmin(`/blocked-ips/${encodeURIComponent(ip)}`, { method: 'DELETE' });
      mostrarToast(`IP ${ip} desbloqueada.`);
      await cargarTodo();
    } catch (err) {
      setError(err.message);
    } finally {
      setProcesandoAccion(false);
    }
  };

  // ---- Acciones de Usuarios ADMIN y Depuración SQLite -----------------------
  const handleCrearUsuarioAdmin = async (e) => {
    e.preventDefault();
    setCreandoUser(true);
    setError('');
    try {
      const res = await apiAdmin('/users', {
        method: 'POST',
        body: JSON.stringify({
          username: newAdminUser.trim(),
          password: newAdminPass,
        }),
      });
      setNewAdminUser('');
      setNewAdminPass('');
      mostrarToast(`Usuario ADMIN "${res.user.username}" creado.`);
      await cargarTodo();
    } catch (err) {
      setError(err.message);
    } finally {
      setCreandoUser(false);
    }
  };

  const handleToggleUserActive = async (usr) => {
    setProcesandoAccion(true);
    setError('');
    try {
      await apiAdmin(`/users/${usr.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !usr.active }),
      });
      mostrarToast(`Usuario "${usr.username}" ${usr.active ? 'desactivado' : 'activado'}.`);
      await cargarTodo();
    } catch (err) {
      setError(err.message);
    } finally {
      setProcesandoAccion(false);
    }
  };

  const handleEliminarUsuario = async (usr) => {
    setProcesandoAccion(true);
    setError('');
    try {
      await apiAdmin(`/users/${usr.id}`, { method: 'DELETE' });
      mostrarToast(`Usuario "${usr.username}" eliminado.`);
      await cargarTodo();
    } catch (err) {
      setError(err.message);
    } finally {
      setProcesandoAccion(false);
    }
  };

  const handleEjecutarPurge = async (target) => {
    setProcesandoAccion(true);
    setError('');
    try {
      const res = await apiAdmin('/db/purge', {
        method: 'POST',
        body: JSON.stringify({ target }),
      });
      setConfirmPurgeTarget(null);
      mostrarToast(`Depuración ejecutada (${target}): ${res.deletedCount} registro(s) eliminados.`);
      await cargarTodo();
    } catch (err) {
      setError(err.message);
    } finally {
      setProcesandoAccion(false);
    }
  };

  // ---- Filtros derivados en cliente -----------------------------------------
  const invitesFiltradas = invites.filter((inv) => {
    if (statusFilter !== 'ALL' && inv.status !== statusFilter) return false;
    if (!searchQuery.trim()) return true;
    const q = searchQuery.trim().toLowerCase();
    const enLabel = String(inv.label || '').toLowerCase().includes(q);
    const enToken = String(inv.token || '').toLowerCase().includes(q);
    const enIntentos = Array.isArray(inv.attempts) && inv.attempts.some(
      (a) => String(a.guest_nickname || '').toLowerCase().includes(q)
        || String(a.client_ip || '').toLowerCase().includes(q),
    );
    return enLabel || enToken || enIntentos;
  });

  const eventosFiltrados = events.filter((ev) => {
    if (severityFilter === 'ALL') return true;
    return ev.severity === severityFilter;
  });

  const geminiState = (overview && overview.gemini) || {};
  const secState = (overview && overview.security) || {};
  const counts = (overview && overview.counts) || {};
  const geminiOn = Boolean(geminiState.geminiEnabled);

  return (
    <div className="v2-sa-screen">
      <div className="v2-sa-shell">
        <header className="v2-sa-header">
          <div className="v2-sa-header-left">
            <button type="button" className="v2-sa-btn-back" onClick={onVolver}>
              <ArrowLeft size={16} />
              <span>Volver</span>
            </button>
            <div>
              <h1 className="v2-sa-title">🛡️ Panel Super Admin</h1>
              <p className="v2-sa-subtitle">
                Gestión SQLite WAL · Invitaciones VIP · GeminiGuard · Seguridad Activa
              </p>
            </div>
          </div>

          <div className="v2-sa-header-right">
            <span className={`v2-sa-pill ${publicAccessEnabled ? 'ok' : 'danger'}`}>
              {publicAccessEnabled ? 'Público: ABIERTO' : 'Público: BLOQUEADO (503)'}
            </span>
            <span className={`v2-sa-pill ${geminiOn ? 'ok' : 'warn'}`}>
              Gemini: {geminiOn ? `ON (${geminiState.activeSlots || 0}/${geminiState.maxSlots || 2})` : 'OFF'}
            </span>
            <span className="v2-sa-pill neutral">
              Sockets: {secState.activeSockets || 0}/{secState.maxSockets || 16}
            </span>
            <button
              type="button"
              className="v2-sa-btn-icon"
              onClick={cargarTodo}
              disabled={cargando}
              title="Actualizar datos"
            >
              <RefreshCw size={16} className={cargando ? 'v2-spin' : ''} />
              <span>{cargando ? 'Actualizando...' : 'Refrescar'}</span>
            </button>
          </div>
        </header>

        <nav className="v2-sa-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'invites'}
            className={`v2-sa-tab ${tab === 'invites' ? 'active' : ''}`}
            onClick={() => setTab('invites')}
          >
            <Ticket size={16} />
            <span>Invitaciones VIP ({counts.invites ?? invites.length})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'security'}
            className={`v2-sa-tab ${tab === 'security' ? 'active' : ''}`}
            onClick={() => setTab('security')}
          >
            <Shield size={16} />
            <span>Seguridad &amp; IA ({blockedIps.length} IPs)</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'system'}
            className={`v2-sa-tab ${tab === 'system' ? 'active' : ''}`}
            onClick={() => setTab('system')}
          >
            <Database size={16} />
            <span>Admins &amp; SQLite ({users.length})</span>
          </button>
        </nav>

        {toast && <div className="v2-alert-feedback">{toast}</div>}
        {error && <div className="v2-error">⚠️ {error}</div>}

        {/* ==================== TAB 1: INVITACIONES VIP ==================== */}
        {tab === 'invites' && (
          <section className="v2-sa-section">
            <div className="v2-sa-panel">
              <h2 className="v2-sa-panel-title">Crear nueva invitación VIP</h2>
              <form className="v2-sa-invite-form" onSubmit={handleCrearInvite}>
                <div className="v2-sa-field">
                  <label className="v2-label" htmlFor="sa-inv-label">Etiqueta / Invitado</label>
                  <input
                    id="sa-inv-label"
                    className="v2-input"
                    maxLength={60}
                    placeholder="Ej: Carlos VIP"
                    value={newLabel}
                    onChange={(e) => setNewLabel(e.target.value)}
                  />
                </div>
                <div className="v2-sa-field v2-sa-field-sm">
                  <label className="v2-label" htmlFor="sa-inv-uses">Partidas</label>
                  <input
                    id="sa-inv-uses"
                    type="number"
                    min={1}
                    max={100}
                    className="v2-input"
                    value={newMaxUses}
                    onChange={(e) => setNewMaxUses(e.target.value)}
                  />
                </div>
                <div className="v2-sa-field v2-sa-field-sm">
                  <label className="v2-label" htmlFor="sa-inv-hours">Expira (h)</label>
                  <input
                    id="sa-inv-hours"
                    type="number"
                    min={1}
                    max={720}
                    className="v2-input"
                    value={newExpiresHours}
                    onChange={(e) => setNewExpiresHours(e.target.value)}
                  />
                </div>
                <div className="v2-sa-field v2-sa-field-btn">
                  <button type="submit" className="v2-btn-primary" disabled={creandoInvite}>
                    {creandoInvite ? 'Creando...' : '+ Generar enlace'}
                  </button>
                </div>
              </form>
            </div>

            <div className="v2-sa-panel">
              <div className="v2-sa-toolbar">
                <h2 className="v2-sa-panel-title">Invitaciones registradas ({invitesFiltradas.length})</h2>
                <div className="v2-sa-filters">
                  <select
                    className="v2-input v2-sa-select"
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    aria-label="Filtrar por estado"
                  >
                    <option value="ALL">Todos los estados</option>
                    <option value="ACTIVE">ACTIVE</option>
                    <option value="EXHAUSTED">EXHAUSTED</option>
                    <option value="EXPIRED">EXPIRED</option>
                    <option value="REVOKED">REVOKED</option>
                  </select>
                  <input
                    className="v2-input v2-sa-search"
                    placeholder="Buscar etiqueta, token, apodo o IP..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                  <button
                    type="button"
                    className="v2-sa-btn-icon"
                    onClick={cargarTodo}
                    disabled={cargando}
                    title="Refrescar invitaciones e intentos"
                  >
                    <RefreshCw size={14} className={cargando ? 'v2-spin' : ''} />
                    <span>{cargando ? 'Actualizando...' : 'Refrescar'}</span>
                  </button>
                </div>
              </div>

              {invitesFiltradas.length === 0 ? (
                <p className="v2-sa-empty">No hay invitaciones que coincidan con el filtro.</p>
              ) : (
                <div className="v2-sa-invite-list">
                  {invitesFiltradas.map((inv) => {
                    const abierta = expandedInviteId === inv.id;
                    const intentos = Array.isArray(inv.attempts) ? inv.attempts : [];
                    return (
                      <div key={inv.id} className="v2-sa-invite-card">
                        <div className="v2-sa-invite-top">
                          <div className="v2-sa-invite-info">
                            <div className="v2-sa-invite-head">
                              <span className={`v2-sa-status st-${String(inv.status || '').toLowerCase()}`}>
                                {inv.status}
                              </span>
                              <strong className="v2-sa-invite-name">
                                #{inv.id} {inv.label || 'Sin etiqueta'}
                              </strong>
                              <span className="v2-sa-chip v2-mono">
                                Usos: {inv.usedCount}/{inv.maxUses}
                              </span>
                              <span className="v2-sa-chip v2-mono">
                                {inv.status === 'ACTIVE' ? `Resta: ${formatearRestante(inv.remainingMs)}` : inv.expiresAt}
                              </span>
                            </div>
                            <div className="v2-sa-token-row v2-mono">
                              {construirUrlInvitacion(inv.token)}
                            </div>
                          </div>

                          <div className="v2-sa-invite-actions">
                            <button
                              type="button"
                              className="v2-sa-mini-btn"
                              onClick={() => handleCopiarEnlace(inv)}
                              title="Copiar enlace VIP"
                            >
                              {copiedId === inv.id ? <Check size={14} /> : <Copy size={14} />}
                              <span>{copiedId === inv.id ? 'Copiado' : 'Copiar'}</span>
                            </button>
                            <button
                              type="button"
                              className="v2-sa-mini-btn"
                              disabled={procesandoAccion}
                              onClick={() => handleActualizarInvite(inv.id, 'reset')}
                              title="Resetear usos a 0 y renovar expiración"
                            >
                              <RotateCcw size={14} />
                              <span>Reset</span>
                            </button>
                            {inv.status === 'ACTIVE' && (
                              <button
                                type="button"
                                className="v2-sa-mini-btn warn"
                                disabled={procesandoAccion}
                                onClick={() => handleActualizarInvite(inv.id, 'revoke')}
                                title="Revocar invitación"
                              >
                                <Ban size={14} />
                                <span>Revocar</span>
                              </button>
                            )}
                            <button
                              type="button"
                              className="v2-sa-mini-btn danger"
                              disabled={procesandoAccion}
                              onClick={() => handleEliminarInvite(inv.id)}
                              title="Eliminar de SQLite"
                            >
                              <Trash2 size={14} />
                            </button>
                            <button
                              type="button"
                              className="v2-sa-mini-btn"
                              onClick={() => setExpandedInviteId(abierta ? null : inv.id)}
                            >
                              {abierta ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                              <span>Intentos ({intentos.length})</span>
                            </button>
                          </div>
                        </div>

                        {abierta && (
                          <div className="v2-sa-attempts-box">
                            {intentos.length === 0 ? (
                              <p className="v2-sa-empty">Aún no se han jugado intentos con este enlace.</p>
                            ) : (
                              <div className="v2-sa-table-wrap">
                                <table className="v2-sa-table">
                                  <thead>
                                    <tr>
                                      <th>#</th>
                                      <th>Apodo</th>
                                      <th>IP</th>
                                      <th>Estado</th>
                                      <th>Marcador (Humano vs Bots)</th>
                                      <th>Ganador</th>
                                      <th>IA</th>
                                      <th>Inicio</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {intentos.map((at) => (
                                      <tr key={at.id}>
                                        <td className="v2-mono">{at.attempt_number}</td>
                                        <td>{at.guest_nickname}</td>
                                        <td className="v2-mono">{at.client_ip || '—'}</td>
                                        <td>
                                          <span className={`v2-sa-att st-${String(at.status || '').toLowerCase()}`}>
                                            {at.status}
                                          </span>
                                        </td>
                                        <td
                                          className="v2-mono"
                                          title="Nosotros (Humano + compañero) vs Ellos (Bots)"
                                        >
                                          <span className="v2-sa-txt-ok">Humano {at.score_human}</span>
                                          {' - '}
                                          <span className="v2-sa-txt-warn">{at.score_bots} Bots</span>
                                        </td>
                                        <td>{at.winner || '—'}</td>
                                        <td>{at.used_gemini ? 'Gemini' : 'Local'}</td>
                                        <td className="v2-mono">{at.started_at}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        )}

        {/* ==================== TAB 2: SEGURIDAD & IA ==================== */}
        {tab === 'security' && (
          <section className="v2-sa-section">
            <div className="v2-sa-grid-2">
              <div className="v2-sa-panel">
                <h2 className="v2-sa-panel-title">
                  <Sparkles size={16} /> Control de GeminiGuard (Cupo 2 Plazas)
                </h2>
                <div className="v2-sa-kv-list">
                  <div>
                    <span>Estado global:</span>
                    <strong className={geminiOn ? 'v2-sa-txt-ok' : 'v2-sa-txt-warn'}>
                      {geminiOn ? 'ACTIVADO' : `DESACTIVADO (${geminiState.disabledReason || 'MANUAL'})`}
                    </strong>
                  </div>
                  <div>
                    <span>Plazas GUEST activas:</span>
                    <strong className="v2-mono">
                      {geminiState.activeSlots || 0} / {geminiState.maxSlots || 2}
                    </strong>
                  </div>
                  <div>
                    <span>Mesas en espera (local N4):</span>
                    <strong className="v2-mono">{geminiState.waitingCount || 0}</strong>
                  </div>
                  {geminiState.lastQuotaErrorAt && (
                    <div>
                      <span>Último 429:</span>
                      <strong className="v2-mono">{geminiState.lastQuotaErrorAt}</strong>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className={geminiOn ? 'v2-btn-secondary' : 'v2-btn-primary'}
                  disabled={procesandoAccion}
                  onClick={handleToggleGemini}
                >
                  {geminiOn ? 'Desactivar Gemini AI (Forzar Local)' : 'Activar Gemini AI'}
                </button>
              </div>

              <div className="v2-sa-panel v2-sa-panel-danger">
                <h2 className="v2-sa-panel-title">
                  <Shield size={16} /> Kill Switch en 2 Niveles
                </h2>
                <p className="v2-sa-desc">
                  <strong>Nivel A:</strong> expulsa invitados y devuelve 503 manteniendo vivo al SUPER_ADMIN.{' '}
                  <strong>Nivel B:</strong> cierra Express, Socket.IO, SQLite y finaliza Node.js.
                </p>

                <div className="v2-alert-actions">
                  <button
                    type="button"
                    className={publicAccessEnabled ? 'v2-btn-danger' : 'v2-btn-primary'}
                    disabled={procesandoAccion}
                    onClick={handleKillSwitchNivelA}
                  >
                    {publicAccessEnabled ? <Lock size={16} /> : <Unlock size={16} />}
                    {publicAccessEnabled
                      ? 'Nivel A — Activar Bloqueo Público (503)'
                      : 'Reabrir Acceso Público'}
                  </button>

                  {!confirmShutdown ? (
                    <button
                      type="button"
                      className="v2-btn-shutdown"
                      disabled={procesandoAccion}
                      onClick={() => setConfirmShutdown(true)}
                    >
                      <Power size={16} />
                      Nivel B — Apagado Total Limpio
                    </button>
                  ) : (
                    <div className="v2-alert-confirm">
                      <p className="v2-alert-confirm-text">
                        ¿Confirmas detener el servidor Node.js por completo?
                      </p>
                      <div className="v2-actions-row">
                        <button
                          type="button"
                          className="v2-btn-danger"
                          disabled={procesandoAccion}
                          onClick={handleKillSwitchNivelB}
                        >
                          Sí, apagar ahora
                        </button>
                        <button
                          type="button"
                          className="v2-btn-ghost"
                          onClick={() => setConfirmShutdown(false)}
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="v2-sa-panel">
              <div className="v2-sa-toolbar">
                <h2 className="v2-sa-panel-title">IPs Bloqueadas (`blocked_ips`: {blockedIps.length})</h2>
                {blockedIps.length > 0 && (
                  <button
                    type="button"
                    className="v2-sa-mini-btn warn"
                    disabled={procesandoAccion}
                    onClick={() => handleEjecutarPurge('blocked_ips')}
                  >
                    Desbloquear todas
                  </button>
                )}
              </div>

              {blockedIps.length === 0 ? (
                <p className="v2-sa-empty">No hay IPs bloqueadas actualmente.</p>
              ) : (
                <div className="v2-sa-table-wrap">
                  <table className="v2-sa-table">
                    <thead>
                      <tr>
                        <th>IP</th>
                        <th>Motivo</th>
                        <th>Intentos</th>
                        <th>Bloqueada</th>
                        <th>Acción</th>
                      </tr>
                    </thead>
                    <tbody>
                      {blockedIps.map((row) => (
                        <tr key={row.ip}>
                          <td className="v2-mono">{row.ip}</td>
                          <td>{row.reason}</td>
                          <td className="v2-mono">{row.attempts_count}</td>
                          <td className="v2-mono">{row.blocked_at}</td>
                          <td>
                            <button
                              type="button"
                              className="v2-sa-mini-btn"
                              disabled={procesandoAccion}
                              onClick={() => handleDesbloquearIp(row.ip)}
                            >
                              Desbloquear
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="v2-sa-panel">
              <div className="v2-sa-toolbar">
                <h2 className="v2-sa-panel-title">Eventos de Seguridad (`security_events`: {eventosFiltrados.length})</h2>
                <div className="v2-sa-filters">
                  <select
                    className="v2-input v2-sa-select"
                    value={severityFilter}
                    onChange={(e) => setSeverityFilter(e.target.value)}
                    aria-label="Filtrar severidad"
                  >
                    <option value="ALL">Todas las severidades</option>
                    <option value="CRITICAL">CRITICAL</option>
                    <option value="HIGH">HIGH</option>
                    <option value="WARN">WARN</option>
                    <option value="INFO">INFO</option>
                  </select>
                  {events.length > 0 && (
                    <button
                      type="button"
                      className="v2-sa-mini-btn danger"
                      disabled={procesandoAccion}
                      onClick={() => handleEjecutarPurge('security_events')}
                    >
                      Limpiar eventos
                    </button>
                  )}
                </div>
              </div>

              {eventosFiltrados.length === 0 ? (
                <p className="v2-sa-empty">Sin eventos de seguridad para el filtro actual.</p>
              ) : (
                <div className="v2-sa-table-wrap">
                  <table className="v2-sa-table">
                    <thead>
                      <tr>
                        <th>Hora</th>
                        <th>Severidad</th>
                        <th>Tipo</th>
                        <th>IP</th>
                        <th>Detalle</th>
                      </tr>
                    </thead>
                    <tbody>
                      {eventosFiltrados.map((ev) => (
                        <tr key={ev.id}>
                          <td className="v2-mono">{ev.created_at}</td>
                          <td>
                            <span className={`v2-sa-sev sev-${String(ev.severity || '').toLowerCase()}`}>
                              {ev.severity}
                            </span>
                          </td>
                          <td className="v2-mono">{ev.event_type}</td>
                          <td className="v2-mono">{ev.client_ip || '—'}</td>
                          <td className="v2-sa-details-cell v2-mono">{ev.details_json}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        )}

        {/* ==================== TAB 3: ADMINS & SQLITE ==================== */}
        {tab === 'system' && (
          <section className="v2-sa-section">
            <div className="v2-sa-panel">
              <h2 className="v2-sa-panel-title">
                <Users size={16} /> Gestión de Usuarios ADMIN
              </h2>
              <form className="v2-sa-invite-form" onSubmit={handleCrearUsuarioAdmin}>
                <div className="v2-sa-field">
                  <label className="v2-label" htmlFor="sa-usr-name">Usuario ADMIN</label>
                  <input
                    id="sa-usr-name"
                    className="v2-input"
                    minLength={3}
                    maxLength={40}
                    placeholder="Ej: operador1"
                    value={newAdminUser}
                    onChange={(e) => setNewAdminUser(e.target.value)}
                    required
                  />
                </div>
                <div className="v2-sa-field">
                  <label className="v2-label" htmlFor="sa-usr-pass">Contraseña (hash scrypt)</label>
                  <input
                    id="sa-usr-pass"
                    type="password"
                    className="v2-input"
                    minLength={4}
                    placeholder="Mínimo 4 caracteres"
                    value={newAdminPass}
                    onChange={(e) => setNewAdminPass(e.target.value)}
                    required
                  />
                </div>
                <div className="v2-sa-field v2-sa-field-btn">
                  <button type="submit" className="v2-btn-primary" disabled={creandoUser}>
                    {creandoUser ? 'Creando...' : '+ Crear ADMIN'}
                  </button>
                </div>
              </form>

              <div className="v2-sa-table-wrap" style={{ marginTop: 14 }}>
                <table className="v2-sa-table">
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Usuario</th>
                      <th>Rol</th>
                      <th>Estado</th>
                      <th>Creado</th>
                      <th>Acciones</th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((usr) => {
                      const esSuper = usr.role === 'SUPER_ADMIN';
                      return (
                        <tr key={usr.id}>
                          <td className="v2-mono">{usr.id}</td>
                          <td><strong>{usr.username}</strong></td>
                          <td>
                            <span className="v2-role-tag">{usr.role}</span>
                          </td>
                          <td>{usr.active ? 'Activo' : 'Inactivo'}</td>
                          <td className="v2-mono">{usr.created_at}</td>
                          <td>
                            {esSuper ? (
                              <span className="v2-sa-protected">Protegido (.env)</span>
                            ) : (
                              <div className="v2-sa-row-actions">
                                <button
                                  type="button"
                                  className="v2-sa-mini-btn"
                                  disabled={procesandoAccion}
                                  onClick={() => handleToggleUserActive(usr)}
                                >
                                  {usr.active ? 'Desactivar' : 'Activar'}
                                </button>
                                <button
                                  type="button"
                                  className="v2-sa-mini-btn danger"
                                  disabled={procesandoAccion}
                                  onClick={() => handleEliminarUsuario(usr)}
                                >
                                  <Trash2 size={14} />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="v2-sa-panel">
              <h2 className="v2-sa-panel-title">
                <Database size={16} /> Depuración Auditable de SQLite (`domino_v2.db`)
              </h2>
              <div className="v2-sa-counts-grid">
                <div className="v2-stat-pill">
                  <span className="v2-stat-label">Invitaciones</span>
                  <span className="v2-stat-value v2-mono">{counts.invites ?? 0}</span>
                </div>
                <div className="v2-stat-pill">
                  <span className="v2-stat-label">Intentos</span>
                  <span className="v2-stat-value v2-mono">{counts.attempts ?? 0}</span>
                </div>
                <div className="v2-stat-pill">
                  <span className="v2-stat-label">IPs Bloqueadas</span>
                  <span className="v2-stat-value v2-mono">{counts.blockedIps ?? 0}</span>
                </div>
                <div className="v2-stat-pill">
                  <span className="v2-stat-label">Eventos Seg.</span>
                  <span className="v2-stat-value v2-mono">{counts.securityEvents ?? 0}</span>
                </div>
              </div>

              <div className="v2-sa-purge-grid">
                {[
                  { target: 'inactive_invites', label: 'Depurar invitaciones inactivas (EXHAUSTED/EXPIRED/REVOKED)' },
                  { target: 'finished_attempts', label: 'Depurar intentos finalizados/abandonados' },
                  { target: 'security_events', label: 'Vaciar tabla security_events' },
                  { target: 'blocked_ips', label: 'Vaciar tabla blocked_ips' },
                  { target: 'all_invites', label: 'Borrar TODAS las invitaciones e intentos', danger: true },
                ].map((item) => (
                  <div key={item.target} className="v2-sa-purge-row">
                    <span>{item.label}</span>
                    {confirmPurgeTarget === item.target ? (
                      <div className="v2-sa-row-actions">
                        <button
                          type="button"
                          className="v2-sa-mini-btn danger"
                          disabled={procesandoAccion}
                          onClick={() => handleEjecutarPurge(item.target)}
                        >
                          Confirmar
                        </button>
                        <button
                          type="button"
                          className="v2-sa-mini-btn"
                          onClick={() => setConfirmPurgeTarget(null)}
                        >
                          Cancelar
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className={`v2-sa-mini-btn ${item.danger ? 'danger' : 'warn'}`}
                        disabled={procesandoAccion}
                        onClick={() => setConfirmPurgeTarget(item.target)}
                      >
                        Depurar
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}
      </div>
    </div>
  );
};

export default SuperAdminPanel;
