import React, { useState } from 'react';
import { normalizarNombre, MAX_NOMBRE } from '../utils/nombre';
import { BACKEND_URL } from '../utils/backendUrl';
import { useAuth } from '../context/AuthContext';
import config from '../config/config.json';
import GuiaJuegoModal from './GuiaJuegoModal';

const Inicio = ({ onElegir }) => {
  const { user, role, cerrarSesion } = useAuth();
  const [modalBots, setModalBots] = useState(false);
  const [destinoClave, setDestinoClave] = useState('bots_ia'); // 'bots_ia' | 'torneo_ia'
  const [modalGuia, setModalGuia] = useState(false);
  const [guiaTab, setGuiaTab] = useState('botsAvanzados');
  const [nombre, setNombre] = useState(() => {
    return (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('domino_nombre_bots')) || '';
  });
  const [claveBots, setClaveBots] = useState(() => {
    return (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('domino_clave_bots')) || '12345';
  });
  const [errorBots, setErrorBots] = useState('');
  const [validandoBots, setValidandoBots] = useState(false);

  const abrirGuia = (tab = 'botsAvanzados') => {
    setGuiaTab(tab);
    setModalGuia(true);
  };

  const abrirModalClave = (destino) => {
    setDestinoClave(destino);
    setErrorBots('');
    setModalBots(true);
  };

  const alConfirmarBots = async (e) => {
    e.preventDefault();
    setErrorBots('');

    const nom = normalizarNombre(nombre, MAX_NOMBRE, true);
    if (!nom) {
      setErrorBots('Escribe tu nombre para jugar');
      return;
    }

    setValidandoBots(true);

    try {
      const resp = await fetch(`${BACKEND_URL}/api/validar-clave-bots`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clave: claveBots }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        throw new Error((data && data.error) || 'Clave de modo bots incorrecta');
      }

      sessionStorage.setItem('domino_clave_bots', claveBots);
      sessionStorage.setItem('domino_nombre_bots', nom);
      setModalBots(false);
      onElegir(destinoClave);
    } catch (err) {
      setErrorBots(err.message || 'Error al validar clave');
    } finally {
      setValidandoBots(false);
    }
  };

  return (
    <div className="inicio-view">
      <h1 className="inicio-titulo">🀄 Domino WLOPERA</h1>
      <h2 className="inicio-subtitulo">Version: {config.version}</h2>
      {user && (
        <div className="v2-admin-bar">
          <span className="v2-role-tag">{role}</span>
          <span>{user.username}</span>
          {role === 'SUPER_ADMIN' && (
            <button
              type="button"
              className="v2-sa-open-btn"
              onClick={() => onElegir('super_admin')}
            >
              🛡️ Panel Super Admin
            </button>
          )}
          <button type="button" className="v2-logout-btn" onClick={cerrarSesion}>
            Cerrar sesión
          </button>
        </div>
      )}
      <div className="inicio-opciones torneo-ia-inicio-opciones">
        <div
          className="inicio-card"
          role="button"
          tabIndex={0}
          onClick={() => abrirModalClave('bots_ia')}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrirModalClave('bots_ia'); } }}
        >
          <span className="inicio-icon">🧠</span>
          <span className="inicio-nombre">Bots Avanzados</span>
          <span className="inicio-desc">Partida 1 humano vs. 3 bots configurables (N1–N4: Heurística, Monte Carlo, Solver Exacto y Gemini) con Analizador IA.</span>
          <span
            className="inicio-card-guia-link"
            onClick={(e) => {
              e.stopPropagation();
              abrirGuia('botsAvanzados');
            }}
          >
            ℹ️ ¿Cómo funciona Bots Avanzados?
          </span>
        </div>

        <div
          className="inicio-card"
          role="button"
          tabIndex={0}
          onClick={() => onElegir('red')}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onElegir('red'); } }}
        >
          <span className="inicio-icon">🌐</span>
          <span className="inicio-nombre">Multijugador</span>
          <span className="inicio-desc">Salas privadas en tiempo real: de 1 a 4 humanos en una misma mesa. Los puestos vacíos los completan bots avanzados.</span>
          <span
            className="inicio-card-guia-link"
            onClick={(e) => {
              e.stopPropagation();
              abrirGuia('red');
            }}
          >
            ℹ️ ¿Cómo funciona el Multijugador?
          </span>
        </div>

        <div
          className="inicio-card torneo-ia-inicio-card"
          role="button"
          tabIndex={0}
          onClick={() => abrirModalClave('torneo_ia')}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrirModalClave('torneo_ia'); } }}
        >
          <span className="inicio-icon">🥇</span>
          <span className="inicio-nombre">Torneo Bots IA</span>
          <span className="inicio-desc">16 selecciones en 3 fases Round Robin a 100 pts con motor Bots IA: simula en N1, mira en N2 o juega con Venezuela ante bots N4.</span>
          <span
            className="inicio-card-guia-link"
            onClick={(e) => {
              e.stopPropagation();
              abrirGuia('torneoIA');
            }}
          >
            ℹ️ ¿Cómo funciona Torneo Bots IA?
          </span>
        </div>
      </div>

      <button className="inicio-btn-guia" onClick={() => abrirGuia('botsAvanzados')}>
        <span style={{ fontSize: '20px' }}>📖</span>
        <span>Guía de Ayuda y Reglas</span>
      </button>

      {modalBots && (
        <div className="red-overlay">
          <div className="access-modal-card" style={{ maxWidth: '420px', width: '90%' }}>
            <h3 className="access-modal-title">
              {destinoClave === 'torneo_ia'
                ? '🥇 Torneo Bots IA'
                : '🧠 Bots Avanzados IA'}
            </h3>
            <p className="form-hint" style={{ marginTop: 0, marginBottom: 16 }}>
              {destinoClave === 'torneo_ia'
                ? 'Introduce tu nombre y la clave de acceso para crear un Torneo Bots IA o reanudarlo desde JSON:'
                : 'Introduce tu nombre y la clave de acceso para configurar niveles y jugar contra Bots Avanzados IA:'}
            </p>
            <form onSubmit={alConfirmarBots} className="modal-form">
              <label className="input-label" htmlFor="nombre-bots">Tu nombre</label>
              <input
                id="nombre-bots"
                className="name-text-input"
                maxLength={MAX_NOMBRE}
                value={nombre}
                onChange={(e) => setNombre(normalizarNombre(e.target.value))}
                placeholder="Tu nombre"
                autoFocus
              />

              <label className="input-label" htmlFor="clave-bots">Clave de acceso</label>
              <input
                id="clave-bots"
                type="password"
                className="name-text-input"
                value={claveBots}
                onChange={(e) => setClaveBots(e.target.value)}
                placeholder="Clave (12345)"
              />
              {errorBots && (
                <p style={{ color: '#ff6b6b', fontSize: '13px', margin: '6px 0 10px', textAlign: 'left' }}>
                  ⚠️ {errorBots}
                </p>
              )}
              <button type="submit" className="btn-create-lobby" disabled={validandoBots}>
                {validandoBots ? 'Verificando...' : '🎮 Entrar a jugar'}
              </button>
              <button
                type="button"
                className="btn-connect-lobby"
                disabled={validandoBots}
                onClick={() => { setModalBots(false); setErrorBots(''); }}
              >
                ← Cancelar
              </button>
            </form>
          </div>
        </div>
      )}

      {modalGuia && (
        <GuiaJuegoModal
          initialTab={guiaTab}
          onClose={() => setModalGuia(false)}
        />
      )}
    </div>
  );
};

export default Inicio;
