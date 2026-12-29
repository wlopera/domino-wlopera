import React, { useEffect, useState } from 'react';
import { registrarOrigenVueloHumano } from '../hooks/useVueloFicha';
import './BarraColocar.css';

// Barra táctica de colocación en la esquina superior derecha:
// [ ⬅️ Izquierda ]  [ Derecha ➡️ ]  [ ✕ Cancelar ]
const BarraColocar = ({ extremos = [], ficha, extremoSugerido = null, onJugar, onCancelar, puedePasar, onPasar }) => {
  const conFicha = !!ficha;
  const sinNadaQueHacer = !conFicha && !puedePasar;
  if (sinNadaQueHacer) return null;

  const puedeIzquierda = extremos.includes('LEFT');
  const puedeDerecha = extremos.includes('RIGHT');
  const puedeCentro = extremos.includes('CENTER');

  const manejarJugar = (extremo) => {
    if (ficha) {
      registrarOrigenVueloHumano({
        tile: ficha,
        playerId: null,
        extreme: extremo,
      });
    }
    if (typeof onJugar === 'function') {
      onJugar(extremo);
    }
  };

  return (
    <div className="barra-colocar-top-right" role="group" aria-label="Acciones de turno">
      {conFicha && (
        <div className="barra-acciones-fila">
          {/* BOTÓN IZQUIERDA */}
          <button
            type="button"
            disabled={!puedeIzquierda}
            onClick={() => puedeIzquierda && manejarJugar('LEFT')}
            className={`btn-tactico-accion ${!puedeIzquierda ? 'btn-deshabilitado' : 'btn-activo-izq'}${extremoSugerido === 'LEFT' ? ' btn-sugerido-balance' : ''}`}
            aria-label="Colocar a la izquierda"
          >
            {extremoSugerido === 'LEFT' ? '⭐ ⬅️ Izquierda' : '⬅️ Izquierda'}
          </button>

          {/* Salida al centro en mesa vacía */}
          {puedeCentro && (
            <button
              type="button"
              onClick={() => manejarJugar('CENTER')}
              className="btn-tactico-accion btn-activo-centro"
              aria-label="Colocar ficha al centro"
            >
              🎯 Salir al centro
            </button>
          )}

          {/* BOTÓN DERECHA */}
          <button
            type="button"
            disabled={!puedeDerecha}
            onClick={() => puedeDerecha && manejarJugar('RIGHT')}
            className={`btn-tactico-accion ${!puedeDerecha ? 'btn-deshabilitado' : 'btn-activo-der'}${extremoSugerido === 'RIGHT' ? ' btn-sugerido-balance' : ''}`}
            aria-label="Colocar a la derecha"
          >
            {extremoSugerido === 'RIGHT' ? 'Derecha ➡️ ⭐' : 'Derecha ➡️'}
          </button>

          {/* BOTÓN CANCELAR */}
          <button
            type="button"
            onClick={onCancelar}
            className="btn-tactico-accion btn-activo-cancelar"
            aria-label="Cancelar selección"
          >
            ✕ Cancelar
          </button>
        </div>
      )}

      {/* Pase de turno seguro con doble toque */}
      {puedePasar && <BotonPasar onPasar={onPasar} />}
    </div>
  );
};

// IDLE -> CONFIRMED con 2.5 s de ventana para evitar pases accidentales con el pulgar.
const BotonPasar = ({ onPasar }) => {
  const [fase, setFase] = useState('IDLE');

  useEffect(() => {
    if (fase !== 'CONFIRMED') return undefined;
    const t = setTimeout(() => setFase('IDLE'), 2500);
    return () => clearTimeout(t);
  }, [fase]);

  const alTocar = () => {
    if (fase === 'CONFIRMED') {
      setFase('IDLE');
      onPasar();
      return;
    }
    setFase('CONFIRMED');
  };

  return (
    <button
      type="button"
      className={`barra-btn barra-btn-pasar${fase === 'CONFIRMED' ? ' es-confirmado' : ''}`}
      onClick={alTocar}
    >
      {fase === 'CONFIRMED' ? 'Tocá otra vez para pasar' : 'Pasar turno'}
    </button>
  );
};

export default BarraColocar;