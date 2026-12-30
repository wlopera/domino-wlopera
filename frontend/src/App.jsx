import React, { useState, useCallback } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { NetworkProvider, useRed } from './context/NetworkContext';
import { TorneoIAProvider, useTorneoIA } from './context/TorneoIAContext';
import { BotsAvanzadosProvider, useBotsAvanzados } from './context/BotsAvanzadosContext';
import Inicio from './components/Inicio';
import ErrorBoundary from './components/ErrorBoundary';
import ResponsiveStage, { DESIGN_W } from './components/ResponsiveStage';
import MenuAcceso from './components/network/MenuAcceso';
import PanelPartidas from './components/network/PanelPartidas';
import MapaDesalojo from './components/network/MapaDesalojo';
import MesaEspera from './components/network/MesaEspera';
import NetworkGame from './components/network/NetworkGame';
import TorneoIADashboard from './components/torneoIA/TorneoIADashboard';
import TorneoIAGame from './components/torneoIA/TorneoIAGame';
import BotsAvanzadosConfigModal from './components/botsAvanzados/BotsAvanzadosConfigModal';
import BotsAvanzadosGame from './components/botsAvanzados/BotsAvanzadosGame';
import ReplayPartidaView from './components/botsAvanzados/ReplayPartidaView';
import AccesoRestringido from './components/v2/AccesoRestringido';
import InvitacionGuestView from './components/v2/InvitacionGuestView';
import GuestBotsGame from './components/v2/GuestBotsGame';
import AlertaSeguridadModal from './components/v2/AlertaSeguridadModal';
import SuperAdminPanel from './components/v2/SuperAdminPanel';
import './App.css';
import './components/VentanaModal.css';
import './components/network/network.css';
import './components/torneoIA/torneoIA.css';
import './components/botsAvanzados/botsAvanzados.css';
import './components/v2/v2.css';

// Enrutado Zero Trust v2:
//   - Sin sesión ni ?invite=TOKEN -> AccesoRestringido (sin Socket.IO)
//   - Con ?invite=TOKEN (o rol GUEST) -> InvitacionGuestView
//   - SUPER_ADMIN / ADMIN -> selector de los 3 modos operativos
function App() {
  return (
    <AuthProvider>
      <AppRouter />
    </AuthProvider>
  );
}

const STORAGE_RED_INVITADO = 'domino_v2_red_invitado';

function tieneInvitacionRedEnUrl() {
  try {
    const params = new URLSearchParams(window.location.search);
    const salaId = (params.get('salaId') || params.get('sala_id') || '').trim();
    const ticket = (params.get('ticket') || '').trim();
    return Boolean(salaId && ticket);
  } catch {
    return false;
  }
}

function tieneSesionRedInvitadoActiva() {
  try {
    if (sessionStorage.getItem(STORAGE_RED_INVITADO) !== '1') return false;
    const raw = localStorage.getItem('domino_red_sesion');
    if (!raw) return false;
    const ses = JSON.parse(raw);
    return Boolean(ses && ses.token && ses.sala_id);
  } catch {
    return false;
  }
}

function AppRouter() {
  const { user, role, inviteToken, cargandoAuth, publicAccessEnabled } = useAuth();
  const [guestMesa, setGuestMesa] = useState(null);
  const [esInvitadoRed, setEsInvitadoRed] = useState(() => {
    if (tieneInvitacionRedEnUrl()) {
      try {
        sessionStorage.setItem(STORAGE_RED_INVITADO, '1');
      } catch { /* noop */ }
      return true;
    }
    return tieneSesionRedInvitadoActiva();
  });
  const [ambiente, setAmbiente] = useState(() => {
    if (tieneInvitacionRedEnUrl()) return 'red';
    return 'selector';
  });

  const salirDeInvitacionRed = useCallback(() => {
    try {
      sessionStorage.removeItem(STORAGE_RED_INVITADO);
      const url = new URL(window.location.href);
      url.searchParams.delete('salaId');
      url.searchParams.delete('sala_id');
      url.searchParams.delete('ticket');
      window.history.replaceState({}, '', url.pathname + url.search);
    } catch { /* noop */ }
    setEsInvitadoRed(false);
    setAmbiente('selector');
  }, []);

  if (cargandoAuth) {
    return (
      <div className="v2-screen">
        <div className="v2-card">
          <h1 className="v2-title">🀄 Dominó WLOPERA</h1>
          <p className="v2-subtitle">Verificando acceso...</p>
        </div>
      </div>
    );
  }

  const esAdmin = role === 'SUPER_ADMIN' || role === 'ADMIN';

  // Flujo de invitación a sala Multijugador (?salaId=<id>&ticket=<ticket>) sin requerir login Admin
  if (!esAdmin && esInvitadoRed && publicAccessEnabled) {
    return (
      <NetworkProvider>
        <RedLayout onVolver={salirDeInvitacionRed} esInvitadoPublico />
      </NetworkProvider>
    );
  }

  // Flujo VIP Guest por ?invite=<token> (directo a mesa Bots N4 ultra-limpia, sin selector de modos)
  if (!esAdmin && (inviteToken || role === 'GUEST')) {
    if (guestMesa) {
      return (
        <ErrorBoundary>
          <ResponsiveStage designW={DESIGN_W}>
            <GuestBotsGame
              initialMatch={guestMesa}
              onSalirMesa={() => setGuestMesa(null)}
            />
          </ResponsiveStage>
        </ErrorBoundary>
      );
    }
    return <InvitacionGuestView onPartidaIniciada={(inicio) => setGuestMesa(inicio)} />;
  }

  // Capa 1 Zero Trust: raíz bloqueada sin token válido ni sesión Admin (cero Socket.IO)
  if (!esAdmin || !user) {
    return <AccesoRestringido />;
  }

  if (ambiente === 'super_admin' && role === 'SUPER_ADMIN') {
    return (
      <>
        <ErrorBoundary>
          <SuperAdminPanel onVolver={() => setAmbiente('selector')} />
        </ErrorBoundary>
        <AlertaSeguridadModal />
      </>
    );
  }

  if (ambiente === 'red') {
    return (
      <>
        <NetworkProvider>
          <RedLayout onVolver={() => setAmbiente('selector')} />
        </NetworkProvider>
        <AlertaSeguridadModal />
      </>
    );
  }

  if (ambiente === 'torneo_ia') {
    return (
      <>
        <TorneoIAProvider>
          <TorneoIALayout onVolver={() => setAmbiente('selector')} />
        </TorneoIAProvider>
        <AlertaSeguridadModal />
      </>
    );
  }

  if (ambiente === 'bots_ia') {
    return (
      <>
        <BotsAvanzadosProvider>
          <BotsAvanzadosLayout onVolver={() => setAmbiente('selector')} />
        </BotsAvanzadosProvider>
        <AlertaSeguridadModal />
      </>
    );
  }

  return (
    <>
      <Inicio onElegir={setAmbiente} />
      <AlertaSeguridadModal />
    </>
  );
}

const BotsAvanzadosLayout = ({ onVolver }) => {
  const { vista, mensaje, salirPartida, replayConfig, cerrarReplay } = useBotsAvanzados();

  const handleVolverInicio = useCallback(() => {
    salirPartida();
    onVolver();
  }, [salirPartida, onVolver]);

  return (
    <ErrorBoundary>
      {vista === 'replay' ? (
        <ResponsiveStage designW={DESIGN_W}>
          <ReplayPartidaView
            partidaId={replayConfig ? replayConfig.partidaId : null}
            abrirTutorAlIniciar={replayConfig ? replayConfig.abrirTutor : true}
            onCerrar={cerrarReplay}
          />
        </ResponsiveStage>
      ) : vista === 'mesa' ? (
        <ResponsiveStage designW={DESIGN_W}>
          <BotsAvanzadosGame onVolverInicio={handleVolverInicio} />
        </ResponsiveStage>
      ) : (
        <BotsAvanzadosConfigModal onVolverInicio={handleVolverInicio} />
      )}
      {mensaje && <div className="bots-ia-toast">{mensaje}</div>}
    </ErrorBoundary>
  );
};

const TorneoIALayout = ({ onVolver }) => {
  const { vista, mensaje, salirMesaVivo } = useTorneoIA();

  const handleVolverInicio = useCallback(() => {
    salirMesaVivo();
    onVolver();
  }, [salirMesaVivo, onVolver]);

  return (
    <ErrorBoundary>
      {vista === 'mesa' ? (
        <ResponsiveStage designW={DESIGN_W}>
          <TorneoIAGame />
        </ResponsiveStage>
      ) : (
        <TorneoIADashboard onVolverInicio={handleVolverInicio} />
      )}
      {mensaje && <div className="torneo-ia-toast">{mensaje}</div>}
    </ErrorBoundary>
  );
};

const RedLayout = ({ onVolver, esInvitadoPublico = false }) => {
  const { ruta, volverPanel, mensaje, limpiarYVolverAlInicio } = useRed();

  const handleVolverInicio = useCallback(() => {
    if (limpiarYVolverAlInicio) {
      limpiarYVolverAlInicio(onVolver);
    } else {
      onVolver();
    }
  }, [limpiarYVolverAlInicio, onVolver]);

  const vista = (() => {
    switch (ruta) {
      case 'panel': return <PanelPartidas onVolver={handleVolverInicio} />;
      case 'mapa': return <MapaDesalojo onVolver={handleVolverInicio} onIrAtras={volverPanel} />;
      case 'mesa': return <MesaEspera onVolver={handleVolverInicio} />;
      case 'juego': return <ResponsiveStage designW={DESIGN_W}><NetworkGame onVolver={handleVolverInicio} /></ResponsiveStage>;
      default: return <MenuAcceso onVolver={handleVolverInicio} esInvitadoPublico={esInvitadoPublico} />;
    }
  })();

  return (
    <ErrorBoundary>
      {vista}
      {mensaje && <div className="red-toast">{mensaje}</div>}
    </ErrorBoundary>
  );
};

export default App;
