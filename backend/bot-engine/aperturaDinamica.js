'use strict';

/**
 * AperturaDinamica — Evaluador puro por puntaje para la salida (board.length === 0).
 *
 * Módulo experimental aislado en backend/bot-engine/ (no conectado a botDecisionService.js
 * ni a Bots Avanzados/Torneo en Fase 1).
 *
 * Invariantes:
 * - Formato nativo de fichas: { left, right } con pintas enteras 0..6.
 * - Dobles suman UNA sola vez en conteoPintas[0..6].
 * - Función pura, determinista y sin efectos secundarios ni I/O.
 */

const { PINTAS, esDoble, sumarPips, normalizarFicha, claveFicha } = require('./memoriaPublica');

const UMBRAL_PIPS_DOBLE_BAJO_EN_PELO = 32;
const UMBRAL_PIPS_DEFENSIVO = 38;
const UMBRAL_PIPS_FICHA_GRANDE = 8;
const MARGEN_APERTURA_ABIERTA = 15;

const REGLA_POR_CATEGORIA = Object.freeze({
  OBLIGADA_6_6: 'APERTURA_DINAMICA_OBLIGADA_6_6',
  VIOLIN_6_CON_DOBLE_AJENA: 'APERTURA_DINAMICA_VIOLIN_6_CON_DOBLE_AJENA',
  VIOLIN_6_SIN_DOBLE_MIXTA_APOYADA: 'APERTURA_DINAMICA_VIOLIN_6_SIN_DOBLE_MIXTA_APOYADA',
  DOBLE_ACOMPANADO_CON_EN_PELO: 'APERTURA_DINAMICA_DOBLE_ACOMPANADO_CON_EN_PELO',
  DOBLE_ALTO_EN_PELO: 'APERTURA_DINAMICA_DOBLE_ALTO_EN_PELO',
  VIOLIN_5_SIN_DOBLE_CON_DOBLE_AJENO: 'APERTURA_DINAMICA_VIOLIN_5_SIN_DOBLE_CON_DOBLE_AJENO',
  DOBLE_AJENO_CON_VIOLIN_5: 'APERTURA_DINAMICA_DOBLE_AJENO_CON_VIOLIN_5',
  VIOLIN_5_BAJO_FICHA_GRANDE_APOYADA: 'APERTURA_DINAMICA_VIOLIN_5_BAJO_FICHA_GRANDE_APOYADA',
  VIOLIN_5_BAJO_MIXTA_APOYADA: 'APERTURA_DINAMICA_VIOLIN_5_BAJO_MIXTA_APOYADA',
  DOBLE_MAYORIA: 'APERTURA_DINAMICA_DOBLE_MAYORIA',
  MIXTA_MAYORIA: 'APERTURA_DINAMICA_MIXTA_MAYORIA',
  DOBLE_VIOLIN_BAJO_RETENIDO: 'APERTURA_DINAMICA_DOBLE_VIOLIN_BAJO_RETENIDO',
  DOBLE_ALTO_ACOMPANADO: 'APERTURA_DINAMICA_DOBLE_ALTO_ACOMPANADO',
  DOBLE_BAJO_EN_PELO: 'APERTURA_DINAMICA_DOBLE_BAJO_EN_PELO',
  DOBLE_BAJO_EN_PELO_PENALIZADO: 'APERTURA_DINAMICA_DOBLE_BAJO_EN_PELO_PENALIZADO',
  DOBLE_EN_PELO_RETENIDO: 'APERTURA_DINAMICA_DOBLE_EN_PELO_RETENIDO',
  DOBLE_BAJO_ACOMPANADO: 'APERTURA_DINAMICA_DOBLE_BAJO_ACOMPANADO',
  MODO_DEFENSIVO: 'APERTURA_DINAMICA_MODO_DEFENSIVO',
  MIXTA_BALANCEADA: 'APERTURA_DINAMICA_MIXTA_BALANCEADA'
});

/**
 * Valida y clona una mano en formato nativo { left, right }.
 */
function validarMano(mano) {
  if (!Array.isArray(mano) || mano.length === 0) {
    throw new Error('Mano inválida: se requiere un arreglo no vacío de fichas { left, right }.');
  }

  const normalizadas = [];
  for (let i = 0; i < mano.length; i++) {
    const ficha = normalizarFicha(mano[i]);
    const leftValido = Number.isInteger(ficha.left) && ficha.left >= 0 && ficha.left <= 6;
    const rightValido = Number.isInteger(ficha.right) && ficha.right >= 0 && ficha.right <= 6;
    if (!leftValido || !rightValido) {
      throw new Error(`Ficha inválida en posición ${i}: las pintas deben ser enteros entre 0 y 6.`);
    }
    normalizadas.push(ficha);
  }
  return normalizadas;
}

/**
 * Cuenta fichas por pinta (0..6). Invariante: cada doble suma UNA sola vez.
 */
function contarPintasMano(mano) {
  const conteoPintas = {};
  for (let i = 0; i < PINTAS.length; i++) {
    conteoPintas[PINTAS[i]] = 0;
  }

  for (let i = 0; i < mano.length; i++) {
    const ficha = mano[i];
    conteoPintas[ficha.left] += 1;
    if (ficha.right !== ficha.left) {
      conteoPintas[ficha.right] += 1;
    }
  }

  return conteoPintas;
}

/**
 * Analiza las métricas estructurales de una mano de apertura (7 fichas).
 */
function analizarManoAperturaDinamica(manoEntrada) {
  const mano = validarMano(manoEntrada);
  const conteoPintas = contarPintasMano(mano);

  let maxConteo = 0;
  let fallas = 0;
  const pintasFaltantes = [];

  for (let i = 0; i < PINTAS.length; i++) {
    const pinta = PINTAS[i];
    const cantidad = conteoPintas[pinta];
    if (cantidad > maxConteo) {
      maxConteo = cantidad;
    }
    if (cantidad === 0) {
      fallas += 1;
      pintasFaltantes.push(pinta);
    }
  }

  let totalPips = 0;
  const dobles = [];
  const mixtas = [];

  for (let i = 0; i < mano.length; i++) {
    const ficha = mano[i];
    totalPips += sumarPips(ficha);
    if (esDoble(ficha)) {
      dobles.push(ficha);
    } else {
      mixtas.push(ficha);
    }
  }

  const doblesEnPelo = [];
  const doblesAcompanados = [];
  for (let i = 0; i < dobles.length; i++) {
    const doble = dobles[i];
    if (conteoPintas[doble.left] === 1) {
      doblesEnPelo.push(doble);
    } else {
      doblesAcompanados.push(doble);
    }
  }

  const tieneMixDoblesEnPeloYAcompanados =
    doblesEnPelo.length > 0 && doblesAcompanados.length > 0;

  let pintaDominante = PINTAS[0];
  for (let i = 0; i < PINTAS.length; i++) {
    const pinta = PINTAS[i];
    if (
      conteoPintas[pinta] > conteoPintas[pintaDominante] ||
      (conteoPintas[pinta] === conteoPintas[pintaDominante] && pinta > pintaDominante)
    ) {
      pintaDominante = pinta;
    }
  }

  const tieneDobleDominante = dobles.some((d) => d.left === pintaDominante);
  const doblesAjenosDominante = dobles.filter((d) => d.left !== pintaDominante);
  const pintasConectadasAlDominante = new Set();
  for (let i = 0; i < mixtas.length; i++) {
    const ficha = mixtas[i];
    if (ficha.left === pintaDominante) {
      pintasConectadasAlDominante.add(ficha.right);
    } else if (ficha.right === pintaDominante) {
      pintasConectadasAlDominante.add(ficha.left);
    }
  }

  const esViolin6ConDoble = maxConteo === 6 && tieneDobleDominante;
  const esViolin6SinDoble = maxConteo === 6 && !tieneDobleDominante;
  const esViolin5SinDobleConDobleAjeno =
    maxConteo === 5 && !tieneDobleDominante && doblesAjenosDominante.length > 0;
  const esViolin5ConDobleYAjeno =
    maxConteo === 5 && tieneDobleDominante && doblesAjenosDominante.length > 0;
  const esViolin5BajoSinOtroDoble =
    maxConteo === 5 && pintaDominante <= 2 && doblesAjenosDominante.length === 0;
  const esViolin5BajoConDobleSinOtroDoble =
    esViolin5BajoSinOtroDoble && tieneDobleDominante;

  const modoDefensivo =
    maxConteo <= 3 &&
    (fallas >= 3 || (fallas >= 2 && totalPips >= UMBRAL_PIPS_DEFENSIVO));

  return {
    conteoPintas,
    maxConteo,
    pintaDominante,
    tieneDobleDominante,
    doblesAjenosDominante,
    pintasConectadasAlDominante,
    esViolin6ConDoble,
    esViolin6SinDoble,
    esViolin5SinDobleConDobleAjeno,
    esViolin5ConDobleYAjeno,
    esViolin5BajoSinOtroDoble,
    esViolin5BajoConDobleSinOtroDoble,
    fallas,
    pintasFaltantes,
    totalPips,
    modoDefensivo,
    dobles,
    doblesEnPelo,
    doblesAcompanados,
    tieneMixDoblesEnPeloYAcompanados,
    mixtas
  };
}

function crearJugadaApertura(tile) {
  return {
    tile: { left: tile.left, right: tile.right },
    extreme: 'CENTER',
    conectaPinta: null,
    nuevaPunta: esDoble(tile) ? tile.left : null,
    extremosResultantes: { leftValue: tile.left, rightValue: tile.right }
  };
}

/**
 * Evalúa una ficha individual de acuerdo con la jerarquía de puntuación cerrada (Sección 2.3).
 */
function puntuarFichaApertura(ficha, analisis) {
  const {
    conteoPintas,
    totalPips,
    modoDefensivo,
    fallas,
    pintaDominante,
    pintasConectadasAlDominante
  } = analisis;
  const pips = sumarPips(ficha);
  const pipsRestantes = totalPips - pips;
  const maxPinta = Math.max(ficha.left, ficha.right);
  const esAjenaADominante = ficha.left !== pintaDominante && ficha.right !== pintaDominante;

  // Regla especial A — Violín de 6 fichas CON el doble: salida por la única ficha ajena (sin excepciones)
  if (analisis.esViolin6ConDoble && esAjenaADominante) {
    return {
      tile: { left: ficha.left, right: ficha.right },
      puntaje: 1300 + pips,
      categoria: 'VIOLIN_6_CON_DOBLE_AJENA',
      motivo: `Violín de 6 (${pintaDominante}) con doble: salida obligada por la única ficha ajena [${ficha.left}|${ficha.right}].`,
      pips,
      pipsRestantes
    };
  }

  // Regla especial B — Violín de 6 fichas SIN el doble: salida mixta del violín con apoyo en la otra pinta
  if (analisis.esViolin6SinDoble && !esDoble(ficha) && !esAjenaADominante) {
    const otraPinta = ficha.left === pintaDominante ? ficha.right : ficha.left;
    if (conteoPintas[otraPinta] >= 2) {
      return {
        tile: { left: ficha.left, right: ficha.right },
        puntaje: 1150 + (otraPinta * 20),
        categoria: 'VIOLIN_6_SIN_DOBLE_MIXTA_APOYADA',
        motivo: `Violín de 6 (${pintaDominante}) sin doble: mixta del violín [${ficha.left}|${ficha.right}] con apoyo en la pinta ${otraPinta}.`,
        pips,
        pipsRestantes
      };
    }
  }

  if (esDoble(ficha)) {
    const valor = ficha.left;
    const conteo = conteoPintas[valor];

    // 0. Múltiples dobles (uno o varios en pelo + uno o varios acompañados):
    //    salir por el doble acompañado, o por el doble acompañado mayor si son varios.
    if (analisis.tieneMixDoblesEnPeloYAcompanados) {
      if (conteo >= 2) {
        const variosAcompanados = analisis.doblesAcompanados.length > 1;
        return {
          tile: { left: ficha.left, right: ficha.right },
          puntaje: 1000 + valor,
          categoria: 'DOBLE_ACOMPANADO_CON_EN_PELO',
          motivo: variosAcompanados
            ? `Varios dobles (en pelo y acompañados): salida por el doble acompañado mayor [${valor}|${valor}] (${conteo} fichas del ${valor}).`
            : `Varios dobles (en pelo y acompañado): salida por el doble acompañado [${valor}|${valor}] (${conteo} fichas del ${valor}).`,
          pips,
          pipsRestantes
        };
      }

      return {
        tile: { left: ficha.left, right: ficha.right },
        puntaje: 200 + valor,
        categoria: 'DOBLE_EN_PELO_RETENIDO',
        motivo: `Doble en pelo [${valor}|${valor}] retenido: al coexistir con doble(s) acompañado(s), se prioriza salir por el doble acompañado mayor.`,
        pips,
        pipsRestantes
      };
    }

    // 1. Prioridad absoluta: doble alto en pelo (6-6, 5-5, 4-4) sin dobles acompañados
    if (valor >= 4 && conteo === 1) {
      return {
        tile: { left: ficha.left, right: ficha.right },
        puntaje: 1000 + valor,
        categoria: 'DOBLE_ALTO_EN_PELO',
        motivo: `Prioridad absoluta: doble alto en pelo [${valor}|${valor}] sin acompañamiento.`,
        pips,
        pipsRestantes
      };
    }

    // 1b. Violín de 5 fichas SIN el doble, acompañado por un doble ajeno: salida por el doble ajeno
    if (analisis.esViolin5SinDobleConDobleAjeno && valor !== pintaDominante) {
      return {
        tile: { left: ficha.left, right: ficha.right },
        puntaje: 970 + valor,
        categoria: 'VIOLIN_5_SIN_DOBLE_CON_DOBLE_AJENO',
        motivo: `Violín de 5 (${pintaDominante}) sin doble: salida por el doble ajeno [${valor}|${valor}].`,
        pips,
        pipsRestantes
      };
    }

    // 1c. Violín de 5 fichas CON el doble + otro doble ajeno acompañado mayor que el doble del violín
    if (analisis.esViolin5ConDobleYAjeno && valor !== pintaDominante && valor > pintaDominante) {
      return {
        tile: { left: ficha.left, right: ficha.right },
        puntaje: 965 + valor,
        categoria: 'DOBLE_AJENO_CON_VIOLIN_5',
        motivo: `Violín de 5 (${pintaDominante}) con otro doble ajeno mayor: salida por [${valor}|${valor}].`,
        pips,
        pipsRestantes
      };
    }

    // 1d. Violín de 5 en pinta baja (0, 1 o 2) con el doble y sin otro doble: se oculta el doble chico
    if (analisis.esViolin5BajoConDobleSinOtroDoble && valor === pintaDominante) {
      return {
        tile: { left: ficha.left, right: ficha.right },
        puntaje: 760 + valor,
        categoria: 'DOBLE_VIOLIN_BAJO_RETENIDO',
        motivo: `Violín de 5 en pinta baja (${valor}) sin otro doble: se reserva [${valor}|${valor}] para salir por ficha grande o mixta alta apoyada.`,
        pips,
        pipsRestantes
      };
    }

    // 2a. Dominio de juego: doble en mayoría (>= 4 fichas de su pinta)
    if (conteo >= 4) {
      return {
        tile: { left: ficha.left, right: ficha.right },
        puntaje: 800 + (conteo * 20) + valor,
        categoria: 'DOBLE_MAYORIA',
        motivo: `Dominio de juego: doble [${valor}|${valor}] en mayoría de ${conteo} fichas del ${valor}.`,
        pips,
        pipsRestantes
      };
    }

    // 2c. Dominio de juego: doble alto acompañado (6-6, 5-5, 4-4 con conteo 2..3)
    if (valor >= 4 && conteo >= 2) {
      return {
        tile: { left: ficha.left, right: ficha.right },
        puntaje: 600 + (conteo * 20) + valor,
        categoria: 'DOBLE_ALTO_ACOMPANADO',
        motivo: `Dominio de juego: doble alto [${valor}|${valor}] acompañado (${conteo} fichas del ${valor}).`,
        pips,
        pipsRestantes
      };
    }

    // 3. Doble bajo en pelo (3-3, 2-2, 1-1, 0-0)
    if (conteo === 1) {
      if (pipsRestantes <= UMBRAL_PIPS_DOBLE_BAJO_EN_PELO) {
        return {
          tile: { left: ficha.left, right: ficha.right },
          puntaje: 500 + valor,
          categoria: 'DOBLE_BAJO_EN_PELO',
          motivo: `Doble bajo en pelo [${valor}|${valor}] con puntos restantes controlados (${pipsRestantes} <= ${UMBRAL_PIPS_DOBLE_BAJO_EN_PELO}).`,
          pips,
          pipsRestantes
        };
      }

      return {
        tile: { left: ficha.left, right: ficha.right },
        puntaje: 200 + valor,
        categoria: 'DOBLE_BAJO_EN_PELO_PENALIZADO',
        motivo: `Doble bajo en pelo [${valor}|${valor}] retenido por mano pesada (${pipsRestantes} > ${UMBRAL_PIPS_DOBLE_BAJO_EN_PELO} pts restantes).`,
        pips,
        pipsRestantes
      };
    }

    // 4. Doble bajo acompañado (3-3, 2-2, 1-1, 0-0 con conteo 2..3)
    return {
      tile: { left: ficha.left, right: ficha.right },
      puntaje: 420 + (conteo * 15) + valor,
      categoria: 'DOBLE_BAJO_ACOMPANADO',
      motivo: `Doble bajo [${valor}|${valor}] acompañado (${conteo} fichas del ${valor}).`,
      pips,
      pipsRestantes
    };
  }

  // Ficha mixta
  const conteoLeft = conteoPintas[ficha.left];
  const conteoRight = conteoPintas[ficha.right];
  const conteoMayoria = Math.max(conteoLeft, conteoRight);

  // Regla especial C — Violín de 5 en pinta baja (0/1/2), con o sin doble (sin otro doble ajeno),
  // acompañado por una ficha grande ajena (>= 8 pips) con apoyo por ambas puntas en fichas del violín
  if (
    analisis.esViolin5BajoSinOtroDoble &&
    esAjenaADominante &&
    pips >= UMBRAL_PIPS_FICHA_GRANDE &&
    pintasConectadasAlDominante.has(ficha.left) &&
    pintasConectadasAlDominante.has(ficha.right)
  ) {
    return {
      tile: { left: ficha.left, right: ficha.right },
      puntaje: 940 + (pips * 2),
      categoria: 'VIOLIN_5_BAJO_FICHA_GRANDE_APOYADA',
      motivo: `Violín de 5 en pinta baja (${pintaDominante}): salida por ficha grande ajena [${ficha.left}|${ficha.right}] (${pips} pts) con apoyo en ambas puntas por el violín.`,
      pips,
      pipsRestantes
    };
  }

  // Regla especial D — Violín de 5 en pinta baja (0/1/2) con el doble y sin otro doble ajeno:
  // salida por la ficha más alta del violín con apoyo en la otra pinta ajena al violín
  if (analisis.esViolin5BajoConDobleSinOtroDoble && !esAjenaADominante) {
    const otraPinta = ficha.left === pintaDominante ? ficha.right : ficha.left;
    if (conteoPintas[otraPinta] >= 2) {
      return {
        tile: { left: ficha.left, right: ficha.right },
        puntaje: 840 + (otraPinta * 16),
        categoria: 'VIOLIN_5_BAJO_MIXTA_APOYADA',
        motivo: `Violín de 5 en pinta baja (${pintaDominante}) con doble y sin otro doble: mixta alta del violín [${ficha.left}|${ficha.right}] con apoyo en la pinta ${otraPinta}.`,
        pips,
        pipsRestantes
      };
    }
  }

  // 2b. Dominio de juego: ficha mixta perteneciente a una mayoría (>= 4 fichas)
  if (conteoMayoria >= 4) {
    const pintaMayoria = conteoLeft >= conteoRight ? ficha.left : ficha.right;
    return {
      tile: { left: ficha.left, right: ficha.right },
      puntaje: 700 + (conteoMayoria * 20) + pips,
      categoria: 'MIXTA_MAYORIA',
      motivo: `Dominio de juego: ficha pesada [${ficha.left}|${ficha.right}] (${pips} pts) en mayoría de ${conteoMayoria} fichas del ${pintaMayoria}.`,
      pips,
      pipsRestantes
    };
  }

  // 5. Modo defensivo ante múltiples fallas (prioriza descarte por peso individual)
  if (modoDefensivo) {
    return {
      tile: { left: ficha.left, right: ficha.right },
      puntaje: 350 + (pips * 10) + maxPinta,
      categoria: 'MODO_DEFENSIVO',
      motivo: `Modo defensivo (${fallas} fallas, ${totalPips} pts): descarga de mayor valor individual [${ficha.left}|${ficha.right}] (${pips} pts).`,
      pips,
      pipsRestantes
    };
  }

  // 6. Mano balanceada sin dobles ni mayoría >= 4 (frecuencia combinada + peso)
  const frecuenciaCombinada = conteoLeft + conteoRight;
  return {
    tile: { left: ficha.left, right: ficha.right },
    puntaje: 250 + (frecuenciaCombinada * 15) + (pips * 5) + maxPinta,
    categoria: 'MIXTA_BALANCEADA',
    motivo: `Mano balanceada: mixta [${ficha.left}|${ficha.right}] con frecuencia combinada ${frecuenciaCombinada} y ${pips} pts.`,
    pips,
    pipsRestantes
  };
}

/**
 * Comparador determinista estricto (Sección 2.4):
 * 1. Mayor puntaje total.
 * 2. Doble vence a mixta en empate exacto; entre dobles, mayor valor numérico.
 * 3. Entre mixtas, mayor pinta (Math.max).
 * 4. Si persiste empate exacto, otra pinta (Math.min).
 */
function compararPuntajesApertura(a, b) {
  if (b.puntaje !== a.puntaje) {
    return b.puntaje - a.puntaje;
  }

  const aEsDoble = esDoble(a.tile);
  const bEsDoble = esDoble(b.tile);
  if (aEsDoble !== bEsDoble) {
    return bEsDoble ? 1 : -1;
  }

  if (aEsDoble && bEsDoble && b.tile.left !== a.tile.left) {
    return b.tile.left - a.tile.left;
  }

  const maxA = Math.max(a.tile.left, a.tile.right);
  const maxB = Math.max(b.tile.left, b.tile.right);
  if (maxB !== maxA) {
    return maxB - maxA;
  }

  const minA = Math.min(a.tile.left, a.tile.right);
  const minB = Math.min(b.tile.left, b.tile.right);
  if (minB !== minA) {
    return minB - minA;
  }

  return 0;
}

function seleccionarCandidatasTop(puntajesOrdenados, limite = 3) {
  const vistas = new Set();
  const resultado = [];

  for (let i = 0; i < puntajesOrdenados.length; i++) {
    const entrada = puntajesOrdenados[i];
    const clave = claveFicha(entrada.tile);
    if (vistas.has(clave)) {
      continue;
    }
    vistas.add(clave);
    resultado.push(crearJugadaApertura(entrada.tile));
    if (resultado.length >= limite) {
      break;
    }
  }

  return resultado;
}

/**
 * Evalúa la mano de apertura (7 fichas) usando el motor dinámico por puntajes.
 */
function evaluarAperturaDinamica(manoEntrada, opciones = {}) {
  const mano = validarMano(manoEntrada);
  const requireDoubleSix = Boolean(opciones && opciones.requireDoubleSix);
  const analisis = analizarManoAperturaDinamica(mano);

  if (requireDoubleSix) {
    const dobleSeis = mano.find((ficha) => ficha.left === 6 && ficha.right === 6);
    if (!dobleSeis) {
      throw new Error('requireDoubleSix está activo pero la mano no contiene [6|6].');
    }

    const jugadaObligada = crearJugadaApertura(dobleSeis);
    const puntajes = [];
    for (let i = 0; i < mano.length; i++) {
      const ficha = mano[i];
      if (ficha.left === 6 && ficha.right === 6) {
        puntajes.push({
          tile: { left: 6, right: 6 },
          puntaje: 2000,
          categoria: 'OBLIGADA_6_6',
          motivo: 'Salida obligatoria de primera mano con [6|6].',
          pips: 12,
          pipsRestantes: analisis.totalPips - 12
        });
      } else {
        puntajes.push(puntuarFichaApertura(ficha, analisis));
      }
    }
    puntajes.sort(compararPuntajesApertura);

    return {
      jugadaRecomendada: jugadaObligada,
      candidatasTop: [jugadaObligada],
      esAbierta: false,
      reglaId: REGLA_POR_CATEGORIA.OBLIGADA_6_6,
      descripcion: 'Salida obligatoria de primera mano con [6|6].',
      modoDefensivo: analisis.modoDefensivo,
      fallas: analisis.fallas,
      totalPips: analisis.totalPips,
      conteoPintas: { ...analisis.conteoPintas },
      puntajes
    };
  }

  const puntajes = [];
  for (let i = 0; i < mano.length; i++) {
    puntajes.push(puntuarFichaApertura(mano[i], analisis));
  }
  puntajes.sort(compararPuntajesApertura);

  const ganadora = puntajes[0];
  const jugadaRecomendada = crearJugadaApertura(ganadora.tile);
  const esPrioridadAbsoluta =
    ganadora.categoria === 'VIOLIN_6_CON_DOBLE_AJENA' ||
    ganadora.categoria === 'DOBLE_ALTO_EN_PELO' ||
    ganadora.categoria === 'DOBLE_ACOMPANADO_CON_EN_PELO';

  const candidatasTop = esPrioridadAbsoluta
    ? [jugadaRecomendada]
    : seleccionarCandidatasTop(puntajes, 3);

  const esAbierta =
    !esPrioridadAbsoluta &&
    candidatasTop.length >= 2 &&
    puntajes.length >= 2 &&
    (puntajes[0].puntaje - puntajes[1].puntaje) <= MARGEN_APERTURA_ABIERTA;

  return {
    jugadaRecomendada,
    candidatasTop,
    esAbierta,
    reglaId: REGLA_POR_CATEGORIA[ganadora.categoria],
    descripcion: ganadora.motivo,
    modoDefensivo: analisis.modoDefensivo,
    fallas: analisis.fallas,
    totalPips: analisis.totalPips,
    conteoPintas: { ...analisis.conteoPintas },
    puntajes
  };
}

module.exports = {
  analizarManoAperturaDinamica,
  evaluarAperturaDinamica
};
