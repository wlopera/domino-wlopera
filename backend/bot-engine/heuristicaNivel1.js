'use strict';

/**
 * HeuristicaNivel1 — Motor rápido local (< 5 ms) para Nivel 1,
 * fallback de seguridad y política rápida de playouts Monte Carlo.
 *
 * Invariantes:
 * - Comparte la doctrina mejorada de salida (reglasSalida.js).
 * - Respeta el veto de tranca 100% ya aplicado en contexto.candidatas.
 * - Usa únicamente información legal/confirmada del contexto privado.
 */

const { esDoble, sumarPips, claveFicha } = require('./memoriaPublica');
const { evaluarSalidaLibre } = require('./reglasSalida');

/**
 * Asigna un puntaje heurístico transparente y determinista a una jugada candidata.
 */
function puntuarJugadaRapida(candidata, contexto) {
  const tile = candidata.tile;
  const tranca = candidata.evaluacionTranca || {};
  let puntaje = 0;
  const factores = [];

  // 1. Dominó inmediato (última ficha en mano)
  if (tranca.esDominoInmediato) {
    return {
      puntaje: 10000,
      motivo: 'Última ficha en mano: victoria inmediata por dominó.'
    };
  }

  // 2. Tranca con certeza matemática 100% de ganar
  if (tranca.cierraMesa && tranca.tranca100Segura) {
    return {
      puntaje: 5000 + (tranca.peorCasoRivales - tranca.peorCasoNosotros),
      motivo: `Tranca 100% segura (peor caso ${tranca.peorCasoNosotros} vs ${tranca.peorCasoRivales} pts).`
    };
  }

  // 3. Pinche 100% seguro al rival siguiente (falla confirmada en AMBAS puntas resultantes)
  if (candidata.pinchaRivalSiguiente) {
    puntaje += 65;
    factores.push('pinche seguro al rival siguiente');
  } else if (candidata.presionaRivalSiguiente) {
    puntaje += 22;
    factores.push(`presiona falla confirmada (${candidata.nuevaPunta}) del rival`);
  }

  // 4. Coordinación con el compañero (usando solo datos confirmados y pintas abiertas)
  if (candidata.afectaCompanero) {
    puntaje -= 35;
    factores.push(`evitar cerrar con falla del compañero (${candidata.nuevaPunta})`);
  } else if (candidata.apoyaCompanero) {
    puntaje += 16;
    factores.push(`apoya pinta abierta del compañero (${candidata.nuevaPunta})`);
  }

  // 5. Evacuación de dobles (especialmente altos o con poco oxígeno oculto)
  if (esDoble(tile)) {
    const p = tile.left;
    const oxigeno = contexto.oxigenoOculto[p] || 0;
    const bonoDoble = 18 + tile.left * 3.5 + (oxigeno <= 2 ? 18 : 0);
    puntaje += bonoDoble;
    factores.push(`evacúa doble [${p}|${p}]`);
  }

  // 6. Control de oxígeno y respaldo propio en la nueva punta
  if (candidata.nuevaPunta !== null) {
    const pNueva = candidata.nuevaPunta;
    const miRespaldoRestante = Math.max(0, (contexto.misPintasEnMano[pNueva] || 0) - 1);
    const oxigenoNueva = contexto.oxigenoOculto[pNueva] || 0;

    // Premia dejar una punta donde aún tenemos respaldo propio
    puntaje += miRespaldoRestante * 7;

    // Si el oxígeno de la pinta conectada está en peligro de extinción, evacuarla es bueno
    if (candidata.conectaPinta !== null) {
      const oxConectada = contexto.oxigenoOculto[candidata.conectaPinta] || 0;
      if (oxConectada <= 2) {
        puntaje += 10;
        factores.push(`evacúa pinta con poco oxígeno (${candidata.conectaPinta})`);
      }
    }

    // Penaliza ligeramente abrir una punta donde quedamos sin respaldo y el oxígeno es alto
    if (miRespaldoRestante === 0 && oxigenoNueva >= 4) {
      puntaje -= 6;
    }
  }

  // 7. Descarga progresiva de puntos (pips)
  const pips = sumarPips(tile);
  puntaje += pips * 1.6;

  // 8. Penalización si es una tranca forzada sin certeza (prioriza mejor diferencia esperada de puntos)
  if (tranca.cierraMesa && !tranca.tranca100Segura) {
    const difEsperada = typeof tranca.difEsperadaTranca === 'number'
      ? tranca.difEsperadaTranca
      : (typeof tranca.peorCasoRivales === 'number' && typeof tranca.peorCasoNosotros === 'number'
          ? tranca.peorCasoRivales - tranca.peorCasoNosotros
          : 0);
    if (tranca.tranca100Perdedora) {
      puntaje -= 600 - difEsperada * 2;
      factores.push('tranca forzada 100% perdedora');
    } else {
      puntaje -= 500 - difEsperada * 4;
      factores.push('tranca forzada sin certeza');
    }
  }

  const motivo = factores.length > 0
    ? `Heurística N1: ${factores.join(', ')}.`
    : `Heurística N1: mejor balance de puntos (${pips} pts) y control de mesa.`;

  return {
    puntaje: Number(puntaje.toFixed(2)),
    motivo
  };
}

/**
 * Decide la jugada para Nivel 1 (o como fallback de seguridad para Nivel 2/3).
 */
function decidirNivel1(contexto) {
  const inicio = Date.now();

  // Caso 1: Salida (tablero vacío)
  if (contexto.esTableroVacio) {
    const evalSalida = evaluarSalidaLibre(contexto.mano, {
      requireDoubleSix: contexto.requireDoubleSix,
      marcadorRival: contexto.marcador.rivales
    });

    const origen = contexto.requireDoubleSix ? 'obligada' : 'doctrina_salida';
    return {
      jugada: evalSalida.jugadaRecomendada,
      origen,
      reglaId: evalSalida.reglaId,
      motivo: evalSalida.descripcion,
      esSalidaAbierta: evalSalida.esAbierta,
      candidatasTopSalida: evalSalida.candidatasTop,
      ranking: evalSalida.candidatasTop.map((j, idx) => ({
        tile: j.tile,
        extreme: j.extreme,
        puntaje: 100 - idx * 5
      })),
      tiempoMs: Date.now() - inicio
    };
  }

  const candidatas = contexto.candidatas;

  if (!candidatas || candidatas.length === 0) {
    return {
      jugada: null,
      origen: 'sin_jugadas',
      reglaId: null,
      motivo: 'El jugador no tiene jugadas legales y debe pasar.',
      ranking: [],
      tiempoMs: Date.now() - inicio
    };
  }

  // Caso 2: Una sola opción real tras deduplicar espejo y aplicar veto de tranca 100%
  if (candidatas.length === 1) {
    const unica = candidatas[0];
    const motivo = contexto.vetadasTranca.length > 0
      ? 'Única opción segura tras vetar cierre de mesa sin certeza 100%.'
      : 'Jugada obligada (única opción tácticamente distinta).';
    return {
      jugada: unica,
      origen: 'obligada',
      reglaId: null,
      motivo,
      ranking: [{ tile: unica.tile, extreme: unica.extreme, puntaje: 100 }],
      tiempoMs: Date.now() - inicio
    };
  }

  // Caso 3: Evaluación heurística rápida sobre todas las candidatas
  const evaluadas = candidatas.map((cand) => {
    const { puntaje, motivo } = puntuarJugadaRapida(cand, contexto);
    return {
      candidata: cand,
      puntaje,
      motivo
    };
  });

  evaluadas.sort((a, b) => {
    if (b.puntaje !== a.puntaje) return b.puntaje - a.puntaje;
    const pipsDiff = sumarPips(b.candidata.tile) - sumarPips(a.candidata.tile);
    if (pipsDiff !== 0) return pipsDiff;
    return claveFicha(b.candidata.tile).localeCompare(claveFicha(a.candidata.tile));
  });

  const ganadora = evaluadas[0];

  return {
    jugada: ganadora.candidata,
    origen: 'heuristica_n1',
    reglaId: null,
    motivo: ganadora.motivo,
    ranking: evaluadas.map((e) => ({
      tile: e.candidata.tile,
      extreme: e.candidata.extreme,
      puntaje: e.puntaje,
      pinchaRivalSiguiente: Boolean(e.candidata.pinchaRivalSiguiente)
    })),
    tiempoMs: Date.now() - inicio
  };
}

module.exports = {
  puntuarJugadaRapida,
  decidirNivel1
};
