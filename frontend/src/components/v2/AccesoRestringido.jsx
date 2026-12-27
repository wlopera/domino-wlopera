import React, { useState } from 'react';
import { useAuth } from '../../context/AuthContext';

const AccesoRestringido = () => {
  const { loginAdmin, publicAccessEnabled } = useAuth();
  const [mostrarLogin, setMostrarLogin] = useState(false);
  const [username, setUsername] = useState('superadmin');
  const [password, setPassword] = useState('12345');
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!username.trim() || !password.trim()) {
      setError('Ingresa usuario y contraseña');
      return;
    }

    setEnviando(true);
    try {
      await loginAdmin(username.trim(), password);
    } catch (err) {
      setError(err.message || 'Credenciales inválidas');
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className="v2-screen">
      <div className="v2-card">
        <div className="v2-badge-lock">
          {publicAccessEnabled ? '🔒 ACCESO RESTRINGIDO' : '🛑 ACCESO PÚBLICO PAUSADO (503)'}
        </div>
        <h1 className="v2-title">🀄 Dominó WLOPERA</h1>
        <p className="v2-subtitle">
          {publicAccessEnabled
            ? 'Esta mesa privada funciona únicamente por invitación VIP personalizada o con credenciales de administrador.'
            : 'El administrador ha activado el bloqueo público temporal. Solo el Super Administrador puede ingresar en este momento.'}
        </p>

        {!publicAccessEnabled ? (
          <div className="v2-lock-banner">
            ⚠️ Las invitaciones públicas se encuentran temporalmente suspendidas por mantenimiento o seguridad.
          </div>
        ) : (
          <div className="v2-info-box">
            Si recibiste un enlace de invitación, ábrelo directamente desde tu mensaje para ingresar con tu saldo de partidas.
          </div>
        )}

        {!mostrarLogin ? (
          <button
            type="button"
            className="v2-btn-secondary"
            onClick={() => {
              setMostrarLogin(true);
              setError('');
            }}
          >
            Acceso Administrador
          </button>
        ) : (
          <form className="v2-form" onSubmit={handleSubmit}>
            <label className="v2-label" htmlFor="v2-admin-user">Usuario</label>
            <input
              id="v2-admin-user"
              type="text"
              className="v2-input"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="superadmin"
              autoComplete="username"
              autoFocus
            />

            <label className="v2-label" htmlFor="v2-admin-pass">Contraseña</label>
            <input
              id="v2-admin-pass"
              type="password"
              className="v2-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              autoComplete="current-password"
            />

            {error && <div className="v2-error">⚠️ {error}</div>}

            <div className="v2-actions-row">
              <button type="submit" className="v2-btn-primary" disabled={enviando}>
                {enviando ? 'Verificando...' : 'Ingresar'}
              </button>
              <button
                type="button"
                className="v2-btn-ghost"
                disabled={enviando}
                onClick={() => {
                  setMostrarLogin(false);
                  setError('');
                }}
              >
                Cancelar
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};

export default AccesoRestringido;
