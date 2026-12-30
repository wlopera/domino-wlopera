'use strict';

/**
 * EvaluadorNivel6 — Motor táctico limpio y acumulativo de Nivel 6 (`N6: Leyenda ⊃ N5`).
 *
 * 100% juego limpio (jamás lee manos ocultas reales):
 * 1. Reutiliza íntegramente `evaluarTacticaNivel5` (lectura relativa, 2-ply, plan de tranca y `+`).
 * 2. Suma `evaluarHorizonteCuatroTurnosN6`: proyección acotada 4-ply
 *    (`Yo -> Rival 1 -> Pareja -> Rival 2 -> retorno Yo`) sobre mundos filtrados por
 *    Sudoku / Capa A (`dominiosPorClave`, `fallasExtendidas100`, `+` solo bots N5/N6) y Capa B.
 * 3. Suma `evaluarPresionPuntosYTrancaN6`: presión de 168 pips, pintas exclusivas 100% Sudoku,
 *    fichas pesadas atrapadas en rivales y conciencia de cierre a `WIN_SCORE = 100`.
 *
 * Invariantes:
 * - Dobles cuentan UNA sola vez en pintas proyectadas.
 * - Prohibido doble sobre doble en todos los plies proyectados.
 * - Jamás debilita el veto 100% de tranca inmediata.
 * - Bucles acotados por topes de ramificación y `timeout4PlyMs`.
 */

const {
  PINTAS,
  esDoble,
  sumarPips,
  claveFicha
} = require('./memoriaPublica');
const { claveJugadaN4 } = require('./evaluadorNivel4');
const {
  evaluarTacticaNivel5,
  resolverCfgN5
} = require('./evaluadorNivel5');
const { evaluarFinalDosFichas } = require('./solverFinales');

const DEFAULTS_N6 = Object.freeze({
  maxRespuestasPly1: 4,
  maxRespuestasPly2: 3,
  maxRespuestasPly3: 3,
  pesoN5Base: 0.34,
  peso4Ply: 0.38,
  pesoPresionSudoku: 0.28,
  timeout4PlyMs: 45
});

function resolverCfgN6(cfgNivel6 = {}, cfgNivel5 = {}) {
  const n5 = resolverCfgN5(cfgNivel5);
  return {
    ...n5,
    maxRespuestasPly1: Math.max(
      1,
      Math.min(6, Number(cfgNivel6.maxRespuestasPly1) || DEFAULTS_N6.maxRespuestasPly1)
    ),
    maxRespuestasPly2: Math.max(
      1,
      Math.min(5, Number(cfgNivel6.maxRespuestasPly2) || DEFAULTS_N6.maxRespuestasPly2)
    ),
    maxRespuestasPly3: Math.max(
      1,
      Math.min(5, Number(cfgNivel6.maxRespuestasPly3) || DEFAULTS_N6.maxRespuestasPly3)
    ),
    pesoN5Base: typeof cfgNivel6.pesoN5Base === 'number'
      ? cfgNivel6.pesoN5Base
      : DEFAULTS_N6.pesoN5Base,
    peso4Ply: typeof cfgNivel6.peso4Ply === 'number'
      ? cfgNivel6.peso4Ply
      : DEFAULTS_N6.peso4Ply,
    pesoPresionSudoku: typeof cfgNivel6.pesoPresionSudoku === 'number'
      ? cfgNivel6.pesoPresionSudoku
      : DEFAULTS_N6.pesoPresionSudoku,
    timeout4PlyMs: Math.max(
      10,
      Math.min(250, Number(cfgNivel6.timeout4PlyMs) || DEFAULTS_N6.timeout4PlyMs)
    )
  };
}

function limitarRango(valor, min, max) {
  if (!Number.isFinite(valor)) return min;
  if (valor < min) return min;
  if (valor > max) return max;
  return valor;
}

function formatearFicha(tile) {
  if (!tile) return '';
  return `[${tile.left}|${tile.right}]`;
}

function extremoALadoCorto(extreme) {
  if (extreme === 'LEFT') return 'izq';
  if (extreme === 'RIGHT') return 'der';
  return 'centro';
}

function removerUnaFicha(mano, fichaObjetivo) {
  if (!Array.isArray(mano) || !fichaObjetivo) return [];
  const claveObjetivo = claveFicha(fichaObjetivo);
  const resultado = [];
  let removida = false;
  for (let i = 0; i < mano.length; i++) {
    const actual = mano[i];
    if (!removida && actual && claveFicha(actual) === claveObjetivo) {
      removida = true;
      continue;
    }
    resultado.push(actual);
  }
  return resultado;
}

function proyectarPintasTrasJugada(pintasBase, tile) {
  const pintasTras = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
  for (let i = 0; i < PINTAS.length; i++) {
    const p = PINTAS[i];
    pintasTras[p] = (pintasBase && pintasBase[p]) || 0;
  }
  if (tile) {
    pintasTras[tile.left] += 1;
    if (tile.right !== tile.left) {
      pintasTras[tile.right] += 1;
    }
  }
  return pintasTras;
}

function calcularPintasMuertasDesde(pintasEnMesa) {
  const muertas = [];
  for (let i = 0; i < PINTAS.length; i++) {
    const p = PINTAS[i];
    if ((pintasEnMesa[p] || 0) >= 7) {
      muertas.push(p);
    }
  }
  return muertas;
}

function pintaFallaCapaA(jugador, pinta, pintasMuertas, creencias = null) {
  if (!jugador || pinta === null || pinta === undefined) return false;
  if (Array.isArray(pintasMuertas) && pintasMuertas.includes(pinta)) return true;
  if (Array.isArray(jugador.fallasConfirmadas) && jugador.fallasConfirmadas.includes(pinta)) {
    return true;
  }
  if (
    creencias &&
    creencias.interpretarSenalRapida === true &&
    Array.isArray(jugador.fallasSenalRapida) &&
    jugador.fallasSenalRapida.includes(pinta)
  ) {
    return true;
  }
  if (
    creencias &&
    creencias.consistente &&
    creencias.fallasExtendidas100 &&
    Array.isArray(creencias.fallasExtendidas100[jugador.id]) &&
    creencias.fallasExtendidas100[jugador.id].includes(pinta)
  ) {
    return true;
  }
  return false;
}

function fichaPermitidaJugadorCapaA(ficha, jugador, pintasMuertas, creencias = null) {
  if (!ficha || !jugador) return false;
  if ((jugador.fichasEnMano || 0) <= 0) return false;
  if (pintaFallaCapaA(jugador, ficha.left, pintasMuertas, creencias)) return false;
  if (pintaFallaCapaA(jugador, ficha.right, pintasMuertas, creencias)) return false;

  if (creencias && creencias.consistente && creencias.dominiosPorClave) {
    const dom = creencias.dominiosPorClave[claveFicha(ficha)];
    if (Array.isArray(dom) && !dom.includes(jugador.id)) {
      return false;
    }
  }
  return true;
}

function obtenerProbabilidadFichaJugador(ficha, jugadorId, creencias = null) {
  if (!creencias || !creencias.probabilidadPorFicha) return 0.33;
  const dist = creencias.probabilidadPorFicha[claveFicha(ficha)];
  if (!dist || typeof dist[jugadorId] !== 'number') return 0.33;
  return limitarRango(dist[jugadorId], 0, 1);
}

function calcularProbPinche(respuestas) {
  if (!Array.isArray(respuestas) || respuestas.length === 0) return 1;
  let productoNoTiene = 1;
  for (let i = 0; i < respuestas.length; i++) {
    const p = limitarRango(respuestas[i].prob, 0, 1);
    if (p >= 0.999) return 0;
    productoNoTiene *= (1 - limitarRango(p, 0, 0.98));
  }
  return Number(limitarRango(productoNoTiene, 0, 1).toFixed(3));
}

function manoTieneRespuestaLegal(mano, leftValue, rightValue, ultimoIzq, ultimoDer) {
  if (!Array.isArray(mano) || mano.length === 0) return false;
  for (let i = 0; i < mano.length; i++) {
    const f = mano[i];
    const doble = esDoble(f);
    if (f.left === leftValue || f.right === leftValue) {
      if (!(doble && ultimoIzq && esDoble(ultimoIzq))) return true;
    }
    if (f.left === rightValue || f.right === rightValue) {
      if (!(doble && ultimoDer && esDoble(ultimoDer))) return true;
    }
  }
  return false;
}

function generarRespuestasLegalesDeBolsa({
  fichasOcultas,
  leftValue,
  rightValue,
  ultimoIzq,
  ultimoDer,
  jugador,
  pintasMuertas,
  creencias
}) {
  const respuestas = [];
  if (!Array.isArray(fichasOcultas) || !jugador || (jugador.fichasEnMano || 0) <= 0) {
    return respuestas;
  }

  for (let i = 0; i < fichasOcultas.length; i++) {
    const ficha = fichasOcultas[i];
    if (!fichaPermitidaJugadorCapaA(ficha, jugador, pintasMuertas, creencias)) {
      continue;
    }
    const prob = obtenerProbabilidadFichaJugador(ficha, jugador.id, creencias);
    if (prob <= 0) continue;

    const doble = esDoble(ficha);
    const puedeIzq =
      (ficha.left === leftValue || ficha.right === leftValue) &&
      !(doble && ultimoIzq && esDoble(ultimoIzq));
    const puedeDer =
      leftValue !== rightValue &&
      (ficha.left === rightValue || ficha.right === rightValue) &&
      !(doble && ultimoDer && esDoble(ultimoDer));

    if (puedeIzq) {
      const nuevaIzq = ficha.left === leftValue ? ficha.right : ficha.left;
      respuestas.push({
        tile: { left: ficha.left, right: ficha.right },
        extreme: 'LEFT',
        conectaPinta: leftValue,
        nuevaPunta: nuevaIzq,
        newLeft: nuevaIzq,
        newRight: rightValue,
        prob,
        pips: sumarPips(ficha)
      });
    }

    if (puedeDer) {
      const nuevaDer = ficha.left === rightValue ? ficha.right : ficha.left;
      respuestas.push({
        tile: { left: ficha.left, right: ficha.right },
        extreme: 'RIGHT',
        conectaPinta: rightValue,
        nuevaPunta: nuevaDer,
        newLeft: leftValue,
        newRight: nuevaDer,
        prob,
        pips: sumarPips(ficha)
      });
    }
  }

  respuestas.sort((a, b) => {
    if (b.prob !== a.prob) return b.prob - a.prob;
    return b.pips - a.pips;
  });
  return respuestas;
}

function mapearAutoDominoDosFichas(contexto) {
  const mapa = new Map();
  if (!contexto || contexto.esTableroVacio || !Array.isArray(contexto.mano) || contexto.mano.length !== 2) {
    return mapa;
  }
  const evalDos = evaluarFinalDosFichas(contexto);
  if (!evalDos.encontrada || !Array.isArray(evalDos.candidatasGanadoras)) {
    return mapa;
  }
  for (let i = 0; i < evalDos.candidatasGanadoras.length; i++) {
    const item = evalDos.candidatasGanadoras[i];
    mapa.set(claveJugadaN4(item.candidata), item);
  }
  return mapa;
}

function obtenerExclusivasJugador(creencias, jugadorId) {
  if (!creencias || !creencias.pintasExclusivas100 || !jugadorId) return [];
  const lista = creencias.pintasExclusivas100[jugadorId];
  return Array.isArray(lista) ? lista : [];
}

/**
 * Pilar 1 (N6) — Proyección táctica a horizonte de 4 turnos:
 * Yo (candidata) -> Ply 1 (rivalSiguiente) -> Ply 2 (companero) -> Ply 3 (rivalAnterior) -> Ply 4 (retorno Yo).
 * Usa exclusivamente información limpia (Capa A Sudoku + Capa B probabilística).
 */
function evaluarHorizonteCuatroTurnosN6(contexto, candidatas, lecturaRelativa, cfgNivel6 = {}) {
  const inicio = Date.now();
  const cfg = resolverCfgN6(cfgNivel6);
  const deadlineMs = inicio + cfg.timeout4PlyMs;
  const porClave = {};
  const items = [];

  if (!Array.isArray(candidatas) || candidatas.length === 0) {
    return { porClave, items, tiempoMs: 0 };
  }

  const memoria = contexto.memoria;
  const { rivalSiguiente, companero, rivalAnterior } = contexto.roles;
  const creencias = contexto.creencias || null;
  const pintasMesaBase = (memoria && memoria.pintasEnMesa) || {};
  const ultimoBase = (memoria && memoria.tablero && memoria.tablero.ultimoEnExtremo) || {
    LEFT: null,
    RIGHT: null
  };
  const exclusivasComp = new Set(obtenerExclusivasJugador(creencias, companero && companero.id));
  const exclusivasRivSig = new Set(obtenerExclusivasJugador(creencias, rivalSiguiente && rivalSiguiente.id));
  const exclusivasRivAnt = new Set(obtenerExclusivasJugador(creencias, rivalAnterior && rivalAnterior.id));

  for (let i = 0; i < candidatas.length; i++) {
    const cand = candidatas[i];
    const clave = claveJugadaN4(cand);
    const tranca = cand.evaluacionTranca || {};

    if (tranca.esDominoInmediato) {
      const ev = {
        claveJugada: clave,
        puntaje4Ply: 100,
        probPincheRival1: 1,
        probContinuidadPareja: 1,
        riesgoRetornoBloqueado: 0,
        riesgoCierreRival3: 0,
        nodosProyectados: 1,
        resumen: 'Dominó inmediato en turno 0.'
      };
      porClave[clave] = ev;
      items.push(ev);
      continue;
    }

    if (tranca.cierraMesa && tranca.tranca100Segura) {
      const ev = {
        claveJugada: clave,
        puntaje4Ply: 95,
        probPincheRival1: 1,
        probContinuidadPareja: 1,
        riesgoRetornoBloqueado: 0,
        riesgoCierreRival3: 0,
        nodosProyectados: 1,
        resumen: 'Tranca 100% segura anula toda respuesta rival.'
      };
      porClave[clave] = ev;
      items.push(ev);
      continue;
    }

    if (contexto.esTableroVacio) {
      const manoRest = removerUnaFicha(contexto.mano, cand.tile);
      const { leftValue: L0, rightValue: R0 } = cand.extremosResultantes;
      const respaldo = manoRest.filter(
        (f) => f.left === L0 || f.right === L0 || f.left === R0 || f.right === R0
      ).length;
      const puntajeSalida = limitarRango(
        50 + respaldo * 7 + (esDoble(cand.tile) ? 8 + cand.tile.left * 1.2 : 0),
        0,
        100
      );
      const evSalida = {
        claveJugada: clave,
        puntaje4Ply: Number(puntajeSalida.toFixed(2)),
        probPincheRival1: 0,
        probContinuidadPareja: 0.5,
        riesgoRetornoBloqueado: 0,
        riesgoCierreRival3: 0,
        nodosProyectados: 1,
        resumen: `Salida ${formatearFicha(cand.tile)} con respaldo ${respaldo} en mano.`
      };
      porClave[clave] = evSalida;
      items.push(evSalida);
      continue;
    }

    if (Date.now() >= deadlineMs) {
      const evCorte = {
        claveJugada: clave,
        puntaje4Ply: 50,
        probPincheRival1: 0,
        probContinuidadPareja: 0.5,
        riesgoRetornoBloqueado: 0,
        riesgoCierreRival3: 0,
        nodosProyectados: 0,
        resumen: 'Evaluación 4-ply acotada por presupuesto local.'
      };
      porClave[clave] = evCorte;
      items.push(evCorte);
      continue;
    }

    const manoRestante = removerUnaFicha(contexto.mano, cand.tile);
    const { leftValue: L1, rightValue: R1 } = cand.extremosResultantes;
    const pintas1 = proyectarPintasTrasJugada(pintasMesaBase, cand.tile);
    const muertas1 = calcularPintasMuertasDesde(pintas1);
    const ocultas1 = removerUnaFicha(contexto.fichasOcultas, cand.tile);
    const uIzq1 = cand.extreme === 'LEFT' ? cand.tile : ultimoBase.LEFT;
    const uDer1 = cand.extreme === 'RIGHT' ? cand.tile : ultimoBase.RIGHT;

    // Ply 1: rivalSiguiente
    const todasPly1 = generarRespuestasLegalesDeBolsa({
      fichasOcultas: ocultas1,
      leftValue: L1,
      rightValue: R1,
      ultimoIzq: uIzq1,
      ultimoDer: uDer1,
      jugador: rivalSiguiente,
      pintasMuertas: muertas1,
      creencias
    });
    const probPincheRival1 = calcularProbPinche(todasPly1);
    const ramasPly1 = todasPly1.slice(0, cfg.maxRespuestasPly1);

    let nodosProyectados = 0;
    let sumaScoreRamas = 0;
    let sumaPesoRamas = 0;
    let sumaContinuidad = 0;
    let sumaRetornoBloqueado = 0;
    let sumaCierreRival3 = 0;

    // Evaluar Ply 2 (pareja) -> Ply 3 (rivalAnterior) -> Ply 4 (retorno Yo)
    const evaluarDesdePly2 = (L2, R2, uIzq2, uDer2, pintas2, muertas2, ocultas2, pesoRama1, bonusPinche1) => {
      const todasPly2 = generarRespuestasLegalesDeBolsa({
        fichasOcultas: ocultas2,
        leftValue: L2,
        rightValue: R2,
        ultimoIzq: uIzq2,
        ultimoDer: uDer2,
        jugador: companero,
        pintasMuertas: muertas2,
        creencias
      });
      const probPaseComp = calcularProbPinche(todasPly2);
      const ramasPly2 = todasPly2.slice(0, cfg.maxRespuestasPly2);

      const evaluarPly3YRetorno = (L3, R3, uIzq3, uDer3, pintas3, muertas3, ocultas3, pesoRama2, bonoPareja) => {
        if (Date.now() >= deadlineMs) {
          return {
            score: 48 + bonusPinche1 + bonoPareja,
            bloqueado: 0,
            cierreRival3: 0
          };
        }

        const todasPly3 = generarRespuestasLegalesDeBolsa({
          fichasOcultas: ocultas3,
          leftValue: L3,
          rightValue: R3,
          ultimoIzq: uIzq3,
          ultimoDer: uDer3,
          jugador: rivalAnterior,
          pintasMuertas: muertas3,
          creencias
        });
        const probPincheRival2 = calcularProbPinche(todasPly3);
        const ramasPly3 = todasPly3.slice(0, cfg.maxRespuestasPly3);

        // Caso pase de rivalAnterior -> retorno limpio a Yo (Ply 4)
        const yoConRespuestaSiPasa = manoTieneRespuestaLegal(manoRestante, L3, R3, uIzq3, uDer3);
        let scoreSiPasa = 50 + bonusPinche1 + bonoPareja + probPincheRival2 * 18;
        scoreSiPasa += yoConRespuestaSiPasa ? 10 : -16;

        let scoreRival3Sum = 0;
        let pesoRival3Sum = 0;
        let bloqRival3Sum = 0;
        let cierreRival3Sum = 0;

        for (let k = 0; k < ramasPly3.length; k++) {
          const r3 = ramasPly3[k];
          nodosProyectados += 1;
          const p3 = Math.max(0.05, r3.prob);
          pesoRival3Sum += p3;

          const pintas4 = proyectarPintasTrasJugada(pintas3, r3.tile);
          const uIzq4 = r3.extreme === 'LEFT' ? r3.tile : uIzq3;
          const uDer4 = r3.extreme === 'RIGHT' ? r3.tile : uDer3;
          let score4 = 50 + bonusPinche1 + bonoPareja;

          if (rivalAnterior && rivalAnterior.fichasEnMano === 1) {
            score4 -= 35;
          }
          if (r3.newLeft === r3.newRight && pintas4[r3.newLeft] >= 7) {
            const asim = lecturaRelativa ? lecturaRelativa.asimetriaPips : 0;
            score4 += asim <= -1 ? 10 : -24;
            cierreRival3Sum += p3;
          }
          if (exclusivasRivAnt.has(r3.nuevaPunta)) {
            score4 -= 10;
          }

          // Ply 4: retorno al turno de Yo
          const yoRespondo = manoTieneRespuestaLegal(manoRestante, r3.newLeft, r3.newRight, uIzq4, uDer4);
          if (yoRespondo) {
            score4 += 10;
            if (manoRestante.length <= 2) {
              score4 += 12;
            }
          } else {
            score4 -= 22;
            bloqRival3Sum += p3;
          }

          scoreRival3Sum += p3 * score4;
        }

        const scoreTrasR3 = pesoRival3Sum > 0 ? scoreRival3Sum / pesoRival3Sum : scoreSiPasa;
        const bloqLocal = (probPincheRival2 * (yoConRespuestaSiPasa ? 0 : 1)) +
          ((1 - probPincheRival2) * (pesoRival3Sum > 0 ? bloqRival3Sum / pesoRival3Sum : 0));
        const cierreLocal = (1 - probPincheRival2) * (pesoRival3Sum > 0 ? cierreRival3Sum / pesoRival3Sum : 0);

        const scoreFinalRama = probPincheRival2 * scoreSiPasa + (1 - probPincheRival2) * scoreTrasR3;
        void pesoRama2;
        return {
          score: scoreFinalRama,
          bloqueado: bloqLocal,
          cierreRival3: cierreLocal
        };
      };

      if (ramasPly2.length === 0) {
        const resPaseComp = evaluarPly3YRetorno(L2, R2, uIzq2, uDer2, pintas2, muertas2, ocultas2, pesoRama1, -18);
        sumaScoreRamas += pesoRama1 * resPaseComp.score;
        sumaPesoRamas += pesoRama1;
        sumaContinuidad += pesoRama1 * 0;
        sumaRetornoBloqueado += pesoRama1 * resPaseComp.bloqueado;
        sumaCierreRival3 += pesoRama1 * resPaseComp.cierreRival3;
        return;
      }

      let scorePly2Sum = 0;
      let pesoPly2Sum = 0;
      let bloqPly2Sum = 0;
      let cierrePly2Sum = 0;

      for (let j = 0; j < ramasPly2.length; j++) {
        const r2 = ramasPly2[j];
        nodosProyectados += 1;
        const p2 = Math.max(0.05, r2.prob);
        pesoPly2Sum += p2;

        const pintas3 = proyectarPintasTrasJugada(pintas2, r2.tile);
        const muertas3 = calcularPintasMuertasDesde(pintas3);
        const ocultas3 = removerUnaFicha(ocultas2, r2.tile);
        const uIzq3 = r2.extreme === 'LEFT' ? r2.tile : uIzq2;
        const uDer3 = r2.extreme === 'RIGHT' ? r2.tile : uDer2;

        let bonoPareja = 8;
        if (companero && companero.fichasEnMano === 1) {
          bonoPareja += 34;
        }
        if (exclusivasComp.has(r2.nuevaPunta)) {
          bonoPareja += 10;
        }
        if (pintaFallaCapaA(rivalAnterior, r2.newLeft, muertas3, creencias) &&
            pintaFallaCapaA(rivalAnterior, r2.newRight, muertas3, creencias)) {
          bonoPareja += 14;
        }

        const eval3 = evaluarPly3YRetorno(
          r2.newLeft,
          r2.newRight,
          uIzq3,
          uDer3,
          pintas3,
          muertas3,
          ocultas3,
          p2,
          bonoPareja
        );
        scorePly2Sum += p2 * eval3.score;
        bloqPly2Sum += p2 * eval3.bloqueado;
        cierrePly2Sum += p2 * eval3.cierreRival3;
      }

      const continuidad = 1 - probPaseComp;
      const scoreMedio2 = pesoPly2Sum > 0 ? scorePly2Sum / pesoPly2Sum : 50;
      const bloqMedio2 = pesoPly2Sum > 0 ? bloqPly2Sum / pesoPly2Sum : 0;
      const cierreMedio2 = pesoPly2Sum > 0 ? cierrePly2Sum / pesoPly2Sum : 0;

      sumaScoreRamas += pesoRama1 * scoreMedio2;
      sumaPesoRamas += pesoRama1;
      sumaContinuidad += pesoRama1 * continuidad;
      sumaRetornoBloqueado += pesoRama1 * bloqMedio2;
      sumaCierreRival3 += pesoRama1 * cierreMedio2;
    };

    // Rama de pase de rivalSiguiente
    if (probPincheRival1 > 0 || ramasPly1.length === 0) {
      const pesoPase1 = Math.max(probPincheRival1, ramasPly1.length === 0 ? 1 : 0);
      evaluarDesdePly2(L1, R1, uIzq1, uDer1, pintas1, muertas1, ocultas1, pesoPase1, 20);
    }

    // Ramas de respuesta de rivalSiguiente
    for (let r = 0; r < ramasPly1.length; r++) {
      if (Date.now() >= deadlineMs) break;
      const rr = ramasPly1[r];
      nodosProyectados += 1;
      const pesoR1 = (1 - probPincheRival1) * Math.max(0.05, rr.prob);
      const pintas2 = proyectarPintasTrasJugada(pintas1, rr.tile);
      const muertas2 = calcularPintasMuertasDesde(pintas2);
      const ocultas2 = removerUnaFicha(ocultas1, rr.tile);
      const uIzq2 = rr.extreme === 'LEFT' ? rr.tile : uIzq1;
      const uDer2 = rr.extreme === 'RIGHT' ? rr.tile : uDer1;

      let penalRival1 = 0;
      if (rivalSiguiente && rivalSiguiente.fichasEnMano === 1) {
        penalRival1 -= 35;
      }
      if (exclusivasRivSig.has(rr.nuevaPunta)) {
        penalRival1 -= 10;
      }
      if (rr.newLeft === rr.newRight && pintas2[rr.newLeft] >= 7) {
        const asim = lecturaRelativa ? lecturaRelativa.asimetriaPips : 0;
        penalRival1 += asim <= -1 ? 8 : -22;
      }

      evaluarDesdePly2(
        rr.newLeft,
        rr.newRight,
        uIzq2,
        uDer2,
        pintas2,
        muertas2,
        ocultas2,
        pesoR1,
        penalRival1
      );
    }

    const puntajeBruto = sumaPesoRamas > 0 ? sumaScoreRamas / sumaPesoRamas : 50;
    const probContinuidadPareja = sumaPesoRamas > 0
      ? Number(limitarRango(sumaContinuidad / sumaPesoRamas, 0, 1).toFixed(3))
      : 0.5;
    const riesgoRetornoBloqueado = sumaPesoRamas > 0
      ? Number(limitarRango(sumaRetornoBloqueado / sumaPesoRamas, 0, 1).toFixed(3))
      : 0;
    const riesgoCierreRival3 = sumaPesoRamas > 0
      ? Number(limitarRango(sumaCierreRival3 / sumaPesoRamas, 0, 1).toFixed(3))
      : 0;

    const puntaje4Ply = Number(limitarRango(puntajeBruto, 0, 100).toFixed(2));
    const resumen = probPincheRival1 >= 0.999
      ? `4-ply: pinche 100% Capa A a rival 1, cont. pareja ${Math.round(probContinuidadPareja * 100)}%, retorno bloq. ${Math.round(riesgoRetornoBloqueado * 100)}%.`
      : `4-ply: pinche r1 ${Math.round(probPincheRival1 * 100)}%, cont. pareja ${Math.round(probContinuidadPareja * 100)}%, retorno bloq. ${Math.round(riesgoRetornoBloqueado * 100)}%.`;

    const evaluacion = {
      claveJugada: clave,
      puntaje4Ply,
      probPincheRival1,
      probContinuidadPareja,
      riesgoRetornoBloqueado,
      riesgoCierreRival3,
      nodosProyectados,
      resumen
    };
    porClave[clave] = evaluacion;
    items.push(evaluacion);
  }

  return { porClave, items, tiempoMs: Date.now() - inicio };
}

/**
 * Pilar 2 (N6) — Presión sobre los 168 pips, pintas exclusivas Sudoku 100%,
 * carga pesada atrapada en rivales y conciencia de cierre `WIN_SCORE = 100`.
 * Respeta siempre el veto 100% de tranca inmediata.
 */
function evaluarPresionPuntosYTrancaN6(contexto, candidatas, lecturaRelativa, planTrancaN5Resumen) {
  const porClave = {};
  const presion = (contexto && contexto.presionPuntos) || null;
  const creencias = (contexto && contexto.creencias) || null;
  const { rivalSiguiente, companero, rivalAnterior } = (contexto && contexto.roles) || {};
  const exclusivasComp = new Set(obtenerExclusivasJugador(creencias, companero && companero.id));
  const exclusivasRivSig = new Set(obtenerExclusivasJugador(creencias, rivalSiguiente && rivalSiguiente.id));
  const exclusivasRivAnt = new Set(obtenerExclusivasJugador(creencias, rivalAnterior && rivalAnterior.id));
  const pintasPesadasRivales = new Set();

  if (presion && Array.isArray(presion.fichasPesadasOcultas)) {
    for (let i = 0; i < presion.fichasPesadasOcultas.length; i++) {
      const fp = presion.fichasPesadasOcultas[i];
      if (!fp || !fp.atrapadaEnRival || !fp.ficha) continue;
      pintasPesadasRivales.add(fp.ficha.left);
      pintasPesadasRivales.add(fp.ficha.right);
    }
  }

  const objetivo = (presion && presion.marcadorObjetivo) || null;
  const posturaTranca = (presion && presion.posturaTranca) || 'NEUTRAL';
  const pintasMesaBase = (contexto && contexto.memoria && contexto.memoria.pintasEnMesa) || {};

  for (let i = 0; i < candidatas.length; i++) {
    const cand = candidatas[i];
    const clave = claveJugadaN4(cand);
    const tranca = cand.evaluacionTranca || {};
    let puntaje = 50;
    const notas = [];

    if (tranca.esDominoInmediato) {
      porClave[clave] = {
        puntajePresion: 100,
        atrapaFichaPesadaRival: false,
        alimentaExclusivaCompanero: false,
        evitaExclusivaRival: false,
        motivo: 'Dominó inmediato.'
      };
      continue;
    }

    if (tranca.cierraMesa && !tranca.tranca100Segura) {
      porClave[clave] = {
        puntajePresion: 0,
        atrapaFichaPesadaRival: false,
        alimentaExclusivaCompanero: false,
        evitaExclusivaRival: false,
        motivo: 'Veto N6: cierre inmediato sin certeza 100%.'
      };
      continue;
    }

    if (tranca.cierraMesa && tranca.tranca100Segura) {
      const margen = (tranca.peorCasoRivales ?? 0) - (tranca.peorCasoNosotros ?? 0);
      const bonoCierre100 = objetivo && (tranca.peorCasoRivales ?? 0) >= objetivo.puntosFaltantesNosotros
        ? 8
        : 0;
      porClave[clave] = {
        puntajePresion: Number(limitarRango(88 + margen * 0.6 + bonoCierre100, 88, 100).toFixed(2)),
        atrapaFichaPesadaRival: true,
        alimentaExclusivaCompanero: false,
        evitaExclusivaRival: true,
        motivo: `Tranca 100% segura (+${margen} pts peor caso${bonoCierre100 > 0 ? ', cierra 100' : ''}).`
      };
      continue;
    }

    let atrapaFichaPesadaRival = false;
    let alimentaExclusivaCompanero = false;
    let evitaExclusivaRival = false;

    const nuevaPunta = cand.nuevaPunta;
    const pintaConectada = cand.conectaPinta;
    const pipsTile = sumarPips(cand.tile);
    const pintasTras = proyectarPintasTrasJugada(pintasMesaBase, cand.tile);

    // 1. Ahorcar fichas pesadas atrapadas en rivales
    if (
      pintaConectada !== null &&
      pintasPesadasRivales.has(pintaConectada) &&
      nuevaPunta !== null &&
      nuevaPunta !== pintaConectada
    ) {
      const vistas = pintasTras[pintaConectada] || 0;
      puntaje += vistas >= 5 ? 16 : 9;
      atrapaFichaPesadaRival = true;
      notas.push(`aprieta pinta ${pintaConectada} con carga pesada rival`);
    } else if (
      nuevaPunta !== null &&
      pintasPesadasRivales.has(nuevaPunta) &&
      posturaTranca === 'BUSCAR_TRANCA'
    ) {
      puntaje -= 8;
      notas.push(`evitar dar salida a pinta pesada ${nuevaPunta}`);
    }

    // 2. Pintas exclusivas 100% deducidas por Sudoku
    if (nuevaPunta !== null && exclusivasComp.has(nuevaPunta)) {
      puntaje += 18;
      alimentaExclusivaCompanero = true;
      notas.push(`alimenta pinta exclusiva 100% del compañero (${nuevaPunta})`);
    }
    if (nuevaPunta !== null && (exclusivasRivSig.has(nuevaPunta) || exclusivasRivAnt.has(nuevaPunta))) {
      puntaje -= 14;
      notas.push(`abre pinta exclusiva 100% rival (${nuevaPunta})`);
    } else if (
      pintaConectada !== null &&
      (exclusivasRivSig.has(pintaConectada) || exclusivasRivAnt.has(pintaConectada)) &&
      nuevaPunta !== pintaConectada
    ) {
      puntaje += 12;
      evitaExclusivaRival = true;
      notas.push(`corta pinta exclusiva 100% rival (${pintaConectada})`);
    }

    // 3. Presión 168 pips y objetivo WIN_SCORE = 100
    if (posturaTranca === 'BUSCAR_TRANCA') {
      const { leftValue: L, rightValue: R } = cand.extremosResultantes;
      if ((pintasTras[L] || 0) >= 5 || (pintasTras[R] || 0) >= 5) {
        puntaje += 12;
        notas.push('comprime extremos buscando tranca favorable');
      }
      if (objetivo && objetivo.cierrePotencialNosotros100) {
        puntaje += 8;
        notas.push('ventaja potencial de cierre a 100');
      }
    } else if (posturaTranca === 'EVITAR_TRANCA' || (objetivo && objetivo.riesgoCierreRivales100)) {
      puntaje += pipsTile * 1.4;
      if (esDoble(cand.tile) && cand.tile.left >= 4) {
        puntaje += 10;
      }
      notas.push(`descarga defensiva (${pipsTile} pips)`);
    } else if (lecturaRelativa && lecturaRelativa.asimetriaPips >= 1.2) {
      puntaje += pipsTile * 0.9;
    }

    porClave[clave] = {
      puntajePresion: Number(limitarRango(puntaje, 0, 100).toFixed(2)),
      atrapaFichaPesadaRival,
      alimentaExclusivaCompanero,
      evitaExclusivaRival,
      motivo: notas.length > 0 ? notas.join('; ') : `Postura presión: ${posturaTranca}.`
    };
  }

  return {
    porClave,
    resumenGlobal: {
      posturaTranca,
      riesgoTrancaActual: presion ? presion.riesgoTrancaActual : 'BAJO',
      diferencialEsperadoTranca: presion ? presion.diferencialEsperadoTranca : 0,
      pipsPesadosEsperadosRivales: presion ? presion.pipsPesadosEsperadosRivales : 0,
      pipsPesadosConfirmadosRivales: presion ? presion.pipsPesadosConfirmadosRivales : 0,
      cierrePotencialNosotros100: Boolean(objetivo && objetivo.cierrePotencialNosotros100),
      riesgoCierreRivales100: Boolean(objetivo && objetivo.riesgoCierreRivales100),
      totalDetectadas100: creencias ? (creencias.totalDetectadas100 || 0) : 0,
      mundosValidosCapaA: creencias ? (creencias.mundosValidosCapaA ?? null) : null,
      planTrancaN5: planTrancaN5Resumen || null
    }
  };
}

function ordenarDeterminista(evaluadas) {
  evaluadas.sort((a, b) => {
    if (b.puntaje !== a.puntaje) return b.puntaje - a.puntaje;
    const pipsDiff = sumarPips(b.candidata.tile) - sumarPips(a.candidata.tile);
    if (pipsDiff !== 0) return pipsDiff;
    return claveJugadaN4(b.candidata).localeCompare(claveJugadaN4(a.candidata));
  });
}

/**
 * Evaluador táctico integral acumulativo de Nivel 6 (`paso6_tactico_n6`).
 * Hereda íntegramente `evaluarTacticaNivel5` y suma horizonte 4-ply + presión Sudoku/168 pips.
 */
function evaluarTacticaNivel6(contexto, candidatasEntrada = null, cfgNivel6 = {}, cfgNivel5 = {}) {
  const candidatas = Array.isArray(candidatasEntrada)
    ? candidatasEntrada
    : (contexto && contexto.candidatas) || [];

  const cfg = resolverCfgN6(cfgNivel6, cfgNivel5);
  const resN5 = evaluarTacticaNivel5(contexto, candidatas, cfg);

  if (candidatas.length === 0) {
    return {
      paso: 'paso6_tactico_n6',
      jugada: null,
      claveJugada: null,
      puntaje: 0,
      motivo: 'Sin candidatas legales para evaluar en Paso 6 (N6).',
      lecturaRelativa: resN5.lecturaRelativa,
      planTrancaResumen: resN5.planTrancaResumen,
      presionResumen: null,
      ranking: [],
      resumenParaGemini: null,
      resN5
    };
  }

  const eval4Ply = evaluarHorizonteCuatroTurnosN6(contexto, candidatas, resN5.lecturaRelativa, cfg);
  const evalPresion = evaluarPresionPuntosYTrancaN6(
    contexto,
    candidatas,
    resN5.lecturaRelativa,
    resN5.planTrancaResumen
  );
  const autoDominoMapa = mapearAutoDominoDosFichas(contexto);

  const mapaN5 = new Map();
  for (let i = 0; i < resN5.ranking.length; i++) {
    mapaN5.set(resN5.ranking[i].claveJugada, resN5.ranking[i]);
  }

  const sumaPesos = cfg.pesoN5Base + cfg.peso4Ply + cfg.pesoPresionSudoku;
  const wN5 = sumaPesos > 0 ? cfg.pesoN5Base / sumaPesos : 0.34;
  const w4 = sumaPesos > 0 ? cfg.peso4Ply / sumaPesos : 0.38;
  const wP = sumaPesos > 0 ? cfg.pesoPresionSudoku / sumaPesos : 0.28;

  const evaluadas = [];
  for (let i = 0; i < candidatas.length; i++) {
    const cand = candidatas[i];
    const clave = claveJugadaN4(cand);
    const tranca = cand.evaluacionTranca || {};
    const autoDomino = autoDominoMapa.get(clave) || null;
    const dN5 = mapaN5.get(clave) || null;
    const d4 = eval4Ply.porClave[clave] || null;
    const dP = evalPresion.porClave[clave] || null;

    if (tranca.esDominoInmediato) {
      evaluadas.push({
        candidata: cand,
        puntaje: 10000,
        desglose: { n5Base: 100, cuatroTurnos: 100, presionSudoku: 100 },
        detalle4Ply: d4,
        detallePresion: dP,
        emitiraSenalRapida: false,
        motivo: 'Última ficha en mano: victoria inmediata por dominó.'
      });
      continue;
    }

    if (autoDomino) {
      evaluadas.push({
        candidata: cand,
        puntaje: 8000 + (autoDomino.esCuadreSellado ? 200 : 0) + autoDomino.pipsPrimera * 10 + autoDomino.pipsSegunda,
        desglose: { n5Base: 98, cuatroTurnos: 98, presionSudoku: 94 },
        detalle4Ply: d4,
        detallePresion: dP,
        emitiraSenalRapida: false,
        motivo: `Auto-dominó garantizado en 2 turnos: ${autoDomino.razon}.`
      });
      continue;
    }

    if (tranca.cierraMesa && tranca.tranca100Segura) {
      evaluadas.push({
        candidata: cand,
        puntaje: 5000 + ((tranca.peorCasoRivales ?? 0) - (tranca.peorCasoNosotros ?? 0)),
        desglose: { n5Base: 96, cuatroTurnos: 95, presionSudoku: 100 },
        detalle4Ply: d4,
        detallePresion: dP,
        emitiraSenalRapida: false,
        motivo: `Tranca 100% segura (${tranca.peorCasoNosotros} vs ${tranca.peorCasoRivales} pts).`
      });
      continue;
    }

    const scoreN5 = dN5 ? limitarRango(dN5.puntaje, 0, 100) : 50;
    const score4 = d4 ? d4.puntaje4Ply : 50;
    const scoreP = dP ? dP.puntajePresion : 50;

    let puntajeTotal = wN5 * scoreN5 + w4 * score4 + wP * scoreP;
    if (tranca.cierraMesa && !tranca.tranca100Segura) {
      puntajeTotal -= 500;
    }

    const notas = [];
    if (d4 && d4.probPincheRival1 >= 0.5) {
      notas.push(d4.resumen);
    }
    if (dP && (dP.alimentaExclusivaCompanero || dP.atrapaFichaPesadaRival || dP.evitaExclusivaRival)) {
      notas.push(dP.motivo);
    }
    if (notas.length === 0 && dN5) {
      notas.push(dN5.motivo);
    }

    evaluadas.push({
      candidata: cand,
      puntaje: Number(puntajeTotal.toFixed(2)),
      desglose: {
        n5Base: Number(scoreN5.toFixed(2)),
        cuatroTurnos: Number(score4.toFixed(2)),
        presionSudoku: Number(scoreP.toFixed(2))
      },
      detalle4Ply: d4,
      detallePresion: dP,
      emitiraSenalRapida: Boolean(dN5 && dN5.emitiraSenalRapida),
      motivo: `Paso 6 (N6 Leyenda): ${notas.join(' | ')}`
    });
  }

  ordenarDeterminista(evaluadas);
  const mejor = evaluadas[0];

  const ranking = evaluadas.map((item) => ({
    claveJugada: claveJugadaN4(item.candidata),
    tile: { left: item.candidata.tile.left, right: item.candidata.tile.right },
    extreme: item.candidata.extreme,
    nuevaPunta: item.candidata.nuevaPunta,
    puntaje: item.puntaje,
    desglose: item.desglose,
    probPincheRival1: item.detalle4Ply ? item.detalle4Ply.probPincheRival1 : 0,
    probContinuidadPareja: item.detalle4Ply ? item.detalle4Ply.probContinuidadPareja : 0.5,
    riesgoRetornoBloqueado: item.detalle4Ply ? item.detalle4Ply.riesgoRetornoBloqueado : 0,
    atrapaFichaPesadaRival: Boolean(item.detallePresion && item.detallePresion.atrapaFichaPesadaRival),
    alimentaExclusivaCompanero: Boolean(item.detallePresion && item.detallePresion.alimentaExclusivaCompanero),
    evitaExclusivaRival: Boolean(item.detallePresion && item.detallePresion.evitaExclusivaRival),
    emitiraSenalRapida: item.emitiraSenalRapida,
    motivo: item.motivo
  }));

  // Resumen táctico limpio para Gemini N6 (sin porcentajes de MC ni códigos OP_*)
  const resumenParaGemini = {
    ...(resN5.resumenParaGemini || {}),
    presionPuntos: evalPresion.resumenGlobal,
    deduccionSudoku: contexto && contexto.creencias
      ? {
          totalDetectadas100: contexto.creencias.totalDetectadas100 || 0,
          mundosValidosCapaA: contexto.creencias.mundosValidosCapaA ?? null,
          pintasExclusivas100: contexto.creencias.pintasExclusivas100 || {},
          libroAperturasActivo: Boolean(
            contexto.creencias.resumenProbabilistico &&
            contexto.creencias.resumenProbabilistico.libroAperturas &&
            contexto.creencias.resumenProbabilistico.libroAperturas.activo
          )
        }
      : null,
    proyeccion4Turnos: evaluadas.slice(0, 4).map((item) => ({
      ficha: formatearFicha(item.candidata.tile),
      lado: extremoALadoCorto(item.candidata.extreme),
      probPincheRival1: item.detalle4Ply ? item.detalle4Ply.probPincheRival1 : 0,
      probContinuidadPareja: item.detalle4Ply ? item.detalle4Ply.probContinuidadPareja : 0.5,
      riesgoRetornoBloqueado: item.detalle4Ply ? item.detalle4Ply.riesgoRetornoBloqueado : 0,
      atrapaFichaPesadaRival: Boolean(item.detallePresion && item.detallePresion.atrapaFichaPesadaRival),
      alimentaExclusivaCompanero: Boolean(item.detallePresion && item.detallePresion.alimentaExclusivaCompanero),
      evitaExclusivaRival: Boolean(item.detallePresion && item.detallePresion.evitaExclusivaRival),
      emitiraSenalRapida: item.emitiraSenalRapida
    }))
  };

  return {
    paso: 'paso6_tactico_n6',
    jugada: mejor.candidata,
    claveJugada: claveJugadaN4(mejor.candidata),
    puntaje: mejor.puntaje,
    motivo: mejor.motivo,
    lecturaRelativa: resN5.lecturaRelativa,
    planTrancaResumen: resN5.planTrancaResumen,
    presionResumen: evalPresion.resumenGlobal,
    tiempo4PlyMs: eval4Ply.tiempoMs,
    ranking,
    resumenParaGemini,
    resN5
  };
}

module.exports = {
  DEFAULTS_N6,
  resolverCfgN6,
  evaluarHorizonteCuatroTurnosN6,
  evaluarPresionPuntosYTrancaN6,
  evaluarTacticaNivel6
};
