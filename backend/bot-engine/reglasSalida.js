'use strict';

/**
 * ReglasSalida — Doctrina mejorada de salida libre para el módulo Bots Avanzados.
 *
 * Compartida por Nivel 1, Nivel 2 y Nivel 3 (sin tocar backend/config/rule_opening.json).
 * Prioridad #1 inviolable en salida libre: dobles en pelo altos (6-6 > 5-5 > 4-4).
 */

const { PINTAS, esDoble, sumarPips, claveFicha } = require('./memoriaPublica');

const UMBRAL_PIPS_FICHA_GRANDE = 8;

function contarPorPinta(mano) {
  const conteo = {};
  for (let i = 0; i < PINTAS.length; i++) {
    conteo[PINTAS[i]] = 0;
  }
  for (let i = 0; i < mano.length; i++) {
    const f = mano[i];
    conteo[f.left] += 1;
    if (f.right !== f.left) {
      conteo[f.right] += 1;
    }
  }
  return conteo;
}

/**
 * Analiza la estructura completa de una mano de salida (7 fichas).
 */
function analizarManoSalida(mano) {
  const conteo = contarPorPinta(mano);
  const dobles = [];
  const mixtas = [];
  let totalPips = 0;

  for (let i = 0; i < mano.length; i++) {
    const f = mano[i];
    totalPips += sumarPips(f);
    if (esDoble(f)) {
      dobles.push(f);
    } else {
      mixtas.push(f);
    }
  }

  // Un doble está "en pelo" si es la única ficha de su pinta en la mano (conteo === 1)
  const doblesEnPelo = dobles
    .filter((d) => conteo[d.left] === 1)
    .sort((a, b) => b.left - a.left);

  const doblesEnPeloAltos = doblesEnPelo.filter((d) => d.left >= 4);
  const doblesEnPeloChicos = doblesEnPelo.filter((d) => d.left <= 3);

  const doblesProtegidos = dobles
    .filter((d) => conteo[d.left] >= 2)
    .sort((a, b) => b.left - a.left);

  // Ordenar pintas por frecuencia descendente y luego por valor de pinta descendente
  const pintasOrdenadas = [...PINTAS]
    .map((pinta) => ({ pinta, cantidad: conteo[pinta] }))
    .sort((a, b) => (b.cantidad - a.cantidad) || (b.pinta - a.pinta));

  const dominante = pintasOrdenadas[0];
  const dobleDeDominante = dobles.find((d) => d.left === dominante.pinta) || null;

  return {
    conteo,
    dobles,
    mixtas,
    totalPips,
    doblesEnPelo,
    doblesEnPeloAltos,
    doblesEnPeloChicos,
    doblesProtegidos,
    pintasOrdenadas,
    pintaDominante: dominante.pinta,
    maxCantidadPinta: dominante.cantidad,
    tieneDobleDeDominante: Boolean(dobleDeDominante),
    dobleDeDominante
  };
}

function crearJugadaSalida(tile) {
  return {
    tile: { left: tile.left, right: tile.right },
    extreme: 'CENTER',
    conectaPinta: null,
    nuevaPunta: esDoble(tile) ? tile.left : null,
    extremosResultantes: { leftValue: tile.left, rightValue: tile.right }
  };
}

/**
 * Ordena fichas mixtas priorizando la conexión de las 2 pintas más frecuentes en mano
 * y desempatando por suma de puntos (pips).
 */
function ordenarMixtasPorFuerza(mixtas, conteo) {
  return [...mixtas].sort((a, b) => {
    const scoreA = (conteo[a.left] + conteo[a.right]) * 10 + sumarPips(a);
    const scoreB = (conteo[b.left] + conteo[b.right]) * 10 + sumarPips(b);
    if (scoreB !== scoreA) return scoreB - scoreA;
    if (sumarPips(b) !== sumarPips(a)) return sumarPips(b) - sumarPips(a);
    return claveFicha(b).localeCompare(claveFicha(a));
  });
}

function seleccionarCandidatasUnicas(listaTiles, limite = 3) {
  const vistas = new Set();
  const resultado = [];
  for (let i = 0; i < listaTiles.length; i++) {
    const t = listaTiles[i];
    if (!t) continue;
    const clave = claveFicha(t);
    if (vistas.has(clave)) continue;
    vistas.add(clave);
    resultado.push(crearJugadaSalida(t));
    if (resultado.length >= limite) break;
  }
  return resultado;
}

/**
 * Evalúa la salida libre siguiendo el árbol mejorado de 7 niveles de prioridad (Orden 0..6).
 *
 * Retorna:
 * - jugadaRecomendada: jugada elegida por doctrina (usada directo por N1 y en salidas claras por N2/N3)
 * - candidatasTop: hasta 3 opciones razonables cuando esAbierta === true (para desempate MC/Gemini en N2/N3)
 * - reglaId, descripcion, esAbierta
 */
function evaluarSalidaLibre(mano, opciones = {}) {
  const requireDoubleSix = Boolean(opciones.requireDoubleSix);
  const marcadorRival = Number(opciones.marcadorRival) || 0;

  // Orden 0 — Ronda 1: salida obligada [6|6]
  if (requireDoubleSix) {
    const dobleSeis = mano.find((f) => f.left === 6 && f.right === 6);
    if (!dobleSeis) {
      throw new Error('requireDoubleSix está activo pero la mano no contiene [6|6].');
    }
    const jugada = crearJugadaSalida(dobleSeis);
    return {
      jugadaRecomendada: jugada,
      candidatasTop: [jugada],
      reglaId: 'SALIDA_OBLIGADA_6_6',
      descripcion: 'Salida obligatoria de primera mano con [6|6].',
      esAbierta: false
    };
  }

  const info = analizarManoSalida(mano);

  // Orden 1 — Violín de 6 fichas CON el doble: salida por la única ficha ajena sin excepciones
  if (info.maxCantidadPinta === 6 && info.tieneDobleDeDominante) {
    const fichaAjena = mano.find((f) => f.left !== info.pintaDominante && f.right !== info.pintaDominante);
    const elegida = fichaAjena || info.dobleDeDominante;
    const jugada = crearJugadaSalida(elegida);
    return {
      jugadaRecomendada: jugada,
      candidatasTop: [jugada],
      reglaId: 'SALIDA_SUPER_VIOLIN_6_CON_DOBLE',
      descripcion: `Súper violín de 6 (${info.pintaDominante}) con doble: salida obligada por la única ficha ajena sin excepciones.`,
      esAbierta: false
    };
  }

  // Orden 1b — PRIORIDAD ABSOLUTA: Dobles en pelo altos (6-6 > 5-5 > 4-4)
  if (info.doblesEnPeloAltos.length > 0) {
    const elegido = info.doblesEnPeloAltos[0];
    const jugada = crearJugadaSalida(elegido);
    return {
      jugadaRecomendada: jugada,
      candidatasTop: [jugada],
      reglaId: 'SALIDA_DOBLE_EN_PELO_ALTO',
      descripcion: `Prioridad absoluta: evacuar doble en pelo alto [${elegido.left}|${elegido.right}].`,
      esAbierta: false
    };
  }

  // Orden 2 — Monopolio (7) o Súper Violín (6) sin doble
  if (info.maxCantidadPinta === 7 && info.dobleDeDominante) {
    const jugada = crearJugadaSalida(info.dobleDeDominante);
    return {
      jugadaRecomendada: jugada,
      candidatasTop: [jugada],
      reglaId: 'SALIDA_MONOPOLIO_7',
      descripcion: `Monopolio absoluto (7 fichas del ${info.pintaDominante}): salida directa por el doble.`,
      esAbierta: false
    };
  }

  if (info.maxCantidadPinta === 6) {
    // Súper violín 6 sin doble: mixta de la serie con apoyo en la otra pinta ajena al violín
    const mixtasSerie = info.mixtas.filter(
      (f) => f.left === info.pintaDominante || f.right === info.pintaDominante
    );
    const mixtasConApoyo = mixtasSerie.filter((f) => {
      const otraPinta = f.left === info.pintaDominante ? f.right : f.left;
      return info.conteo[otraPinta] >= 2;
    });
    const ordenadas = [...(mixtasConApoyo.length > 0 ? mixtasConApoyo : mixtasSerie)].sort((a, b) => {
      const otraA = a.left === info.pintaDominante ? a.right : a.left;
      const otraB = b.left === info.pintaDominante ? b.right : b.left;
      return otraB - otraA;
    });
    const jugada = crearJugadaSalida(ordenadas[0] || mano[0]);
    return {
      jugadaRecomendada: jugada,
      candidatasTop: [jugada],
      reglaId: 'SALIDA_SUPER_VIOLIN_6_SIN_DOBLE',
      descripcion: `Súper violín de 6 (${info.pintaDominante}) sin doble: mixta del violín con apoyo en la otra pinta para cazar el doble.`,
      esAbierta: false
    };
  }

  // Orden 3 — Violín (5) o Mayoría (4)
  if (info.maxCantidadPinta === 5) {
    const pintaDom = info.pintaDominante;
    const doblesAjenos = info.dobles
      .filter((d) => d.left !== pintaDom)
      .sort((a, b) => b.left - a.left);

    // 3a. Violín de 5 SIN el doble, acompañado por un doble ajeno: salida por ese doble ajeno
    if (!info.tieneDobleDeDominante && doblesAjenos.length > 0) {
      const jugada = crearJugadaSalida(doblesAjenos[0]);
      return {
        jugadaRecomendada: jugada,
        candidatasTop: [jugada],
        reglaId: 'SALIDA_VIOLIN_5_SIN_DOBLE_CON_DOBLE_AJENO',
        descripcion: `Violín de 5 (${pintaDom}) sin doble acompañado por doble ajeno: salida por [${doblesAjenos[0].left}|${doblesAjenos[0].right}].`,
        esAbierta: false
      };
    }

    // 3b. Violín de 5 en pinta alta (3..6) CON el doble y sin otro doble: ataque directo por el doble
    if (info.tieneDobleDeDominante && doblesAjenos.length === 0 && pintaDom >= 3) {
      const jugada = crearJugadaSalida(info.dobleDeDominante);
      return {
        jugadaRecomendada: jugada,
        candidatasTop: [jugada],
        reglaId: 'SALIDA_VIOLIN_5_PINTA_ALTA',
        descripcion: `Violín de 5 en pinta alta (${pintaDom}) con doble y sin otro doble: ataque directo por el doble.`,
        esAbierta: false
      };
    }

    // 3c. Violín de 5 en pinta pequeña (0, 1 o 2), con o sin doble y sin otro doble ajeno
    if (pintaDom <= 2 && doblesAjenos.length === 0) {
      const mixtasDelViolin = info.mixtas.filter(
        (f) => f.left === pintaDom || f.right === pintaDom
      );
      const pintasConectadasViolin = new Set();
      for (let i = 0; i < mixtasDelViolin.length; i++) {
        const f = mixtasDelViolin[i];
        pintasConectadasViolin.add(f.left === pintaDom ? f.right : f.left);
      }

      // Ficha grande ajena (>= 8 pips) con apoyo por las dos puntas por fichas del violín
      const fichasGrandesConDobleApoyo = info.mixtas
        .filter(
          (f) =>
            f.left !== pintaDom &&
            f.right !== pintaDom &&
            sumarPips(f) >= UMBRAL_PIPS_FICHA_GRANDE &&
            pintasConectadasViolin.has(f.left) &&
            pintasConectadasViolin.has(f.right)
        )
        .sort((a, b) => {
          const diffPips = sumarPips(b) - sumarPips(a);
          if (diffPips !== 0) return diffPips;
          return Math.max(b.left, b.right) - Math.max(a.left, a.right);
        });

      if (fichasGrandesConDobleApoyo.length > 0) {
        const elegida = fichasGrandesConDobleApoyo[0];
        const jugada = crearJugadaSalida(elegida);
        return {
          jugadaRecomendada: jugada,
          candidatasTop: seleccionarCandidatasUnicas(fichasGrandesConDobleApoyo, 2),
          reglaId: 'SALIDA_VIOLIN_5_BAJO_FICHA_GRANDE',
          descripcion: `Violín de 5 en pinta baja (${pintaDom}): salida por ficha grande ajena [${elegida.left}|${elegida.right}] con apoyo en ambas puntas por fichas del violín.`,
          esAbierta: false
        };
      }

      // Si tiene el doble del violín (sin otro doble): ficha más alta del violín con apoyo en la otra pinta
      if (info.tieneDobleDeDominante) {
        const mixtasViolinConApoyo = mixtasDelViolin
          .filter((f) => {
            const otraPinta = f.left === pintaDom ? f.right : f.left;
            return info.conteo[otraPinta] >= 2;
          })
          .sort((a, b) => {
            const otraA = a.left === pintaDom ? a.right : a.left;
            const otraB = b.left === pintaDom ? b.right : b.left;
            return otraB - otraA;
          });

        if (mixtasViolinConApoyo.length > 0) {
          const elegida = mixtasViolinConApoyo[0];
          const jugada = crearJugadaSalida(elegida);
          return {
            jugadaRecomendada: jugada,
            candidatasTop: [jugada],
            reglaId: 'SALIDA_VIOLIN_5_BAJO_MIXTA_APOYADA',
            descripcion: `Violín de 5 en pinta baja (${pintaDom}) con doble y sin otro doble: salida por la ficha más alta del violín [${elegida.left}|${elegida.right}] con apoyo en la otra punta.`,
            esAbierta: false
          };
        }
      }
    }

    // Si tiene el doble del violín + otro doble ajeno, delegar a Orden 4 (doble protegido mayor)
    if (!info.tieneDobleDeDominante || doblesAjenos.length === 0) {
      // Violín 5 sin doble y sin doble ajeno (ni ficha grande con doble apoyo): esconde la serie
      const ajenas = info.mixtas.filter(
        (f) => f.left !== pintaDom && f.right !== pintaDom
      );
      const pool = ajenas.length > 0 ? ajenas : info.mixtas;
      const ordenadas = ordenarMixtasPorFuerza(pool, info.conteo);
      const candidatas = seleccionarCandidatasUnicas(ordenadas, 2);
      return {
        jugadaRecomendada: candidatas[0],
        candidatasTop: candidatas,
        reglaId: 'SALIDA_VIOLIN_5_ESCONDER_SERIE',
        descripcion: `Violín de 5 (${pintaDom}): esconde la serie y abre por mixta pesada ajena.`,
        esAbierta: candidatas.length >= 2
      };
    }
  }

  if (info.maxCantidadPinta === 4) {
    if (info.tieneDobleDeDominante) {
      const jugada = crearJugadaSalida(info.dobleDeDominante);
      return {
        jugadaRecomendada: jugada,
        candidatasTop: [jugada],
        reglaId: 'SALIDA_MAYORIA_4_CON_DOBLE',
        descripcion: `Mayoría de 4 (${info.pintaDominante}) con doble: abre imponiendo el doble.`,
        esAbierta: false
      };
    }

    // Mayoría de 4 sin doble: esconde la serie para no regalar el acueste del doble al rival
    const ajenas = info.mixtas.filter(
      (f) => f.left !== info.pintaDominante && f.right !== info.pintaDominante
    );
    const pool = ajenas.length > 0 ? ajenas : info.mixtas;
    const ordenadas = ordenarMixtasPorFuerza(pool, info.conteo);
    const candidatas = seleccionarCandidatasUnicas(ordenadas, 2);
    return {
      jugadaRecomendada: candidatas[0],
      candidatasTop: candidatas,
      reglaId: 'SALIDA_MAYORIA_4_SIN_DOBLE',
      descripcion: `Mayoría de 4 (${info.pintaDominante}) sin doble: esconde la serie y sale por mixta pesada ajena.`,
      esAbierta: candidatas.length >= 2
    };
  }

  // Orden 4 — Dobles protegidos (sin doble en pelo 4/5/6): doctrina Tigre de Carayaca (doble protegido mayor)
  if (info.doblesProtegidos.length > 0) {
    const dobleMayor = info.doblesProtegidos[0];
    const mixtasOrdenadas = ordenarMixtasPorFuerza(info.mixtas, info.conteo);
    const tieneMayoriaTresOtraPinta = info.pintasOrdenadas.some(
      (item) => item.pinta !== dobleMayor.left && item.cantidad === 3
    );

    const candidatas = tieneMayoriaTresOtraPinta && mixtasOrdenadas.length > 0
      ? seleccionarCandidatasUnicas([dobleMayor, mixtasOrdenadas[0]], 2)
      : seleccionarCandidatasUnicas([dobleMayor], 1);

    return {
      jugadaRecomendada: candidatas[0],
      candidatasTop: candidatas,
      reglaId: 'SALIDA_DOBLE_PROTEGIDO_MAYOR',
      descripcion: `Salida franca por doble protegido mayor [${dobleMayor.left}|${dobleMayor.right}].`,
      esAbierta: candidatas.length >= 2
    };
  }

  // Orden 5 — Solo dobles chicos en pelo (3-3, 2-2, 1-1, 0-0)
  if (info.doblesEnPeloChicos.length > 0) {
    const dobleChicoMayor = info.doblesEnPeloChicos[0];
    const dobleChicoMenor = info.doblesEnPeloChicos[info.doblesEnPeloChicos.length - 1];
    const mixtasOrdenadas = ordenarMixtasPorFuerza(info.mixtas, info.conteo);
    const mejorMixta = mixtasOrdenadas[0] || null;

    const esEscenarioDefensivo =
      marcadorRival >= 80 &&
      info.totalPips >= 40 &&
      dobleChicoMenor.left <= 2 &&
      Boolean(mejorMixta);

    if (esEscenarioDefensivo) {
      const candidatas = seleccionarCandidatasUnicas([mejorMixta, dobleChicoMayor], 2);
      return {
        jugadaRecomendada: candidatas[0],
        candidatasTop: candidatas,
        reglaId: 'SALIDA_DOBLE_CHICO_DEFENSIVA',
        descripcion: 'Rival en zona de cierre (>=80) y mano pesada: esconde doble chico en pelo y abre mixta defensiva.',
        esAbierta: candidatas.length >= 2
      };
    }

    const candidatas = seleccionarCandidatasUnicas([dobleChicoMayor, mejorMixta], 2);
    return {
      jugadaRecomendada: candidatas[0],
      candidatasTop: candidatas,
      reglaId: 'SALIDA_DOBLE_CHICO_EN_PELO',
      descripcion: `Descarta doble chico en pelo [${dobleChicoMayor.left}|${dobleChicoMayor.right}] sin comprometer el juego.`,
      esAbierta: candidatas.length >= 2
    };
  }

  // Orden 6 — Mano sin dobles y sin mayoría >= 4: mixta que une las 2 pintas más frecuentes
  const mixtasOrdenadas = ordenarMixtasPorFuerza(info.mixtas.length > 0 ? info.mixtas : mano, info.conteo);
  const candidatas = seleccionarCandidatasUnicas(mixtasOrdenadas, 3);

  return {
    jugadaRecomendada: candidatas[0],
    candidatasTop: candidatas,
    reglaId: 'SALIDA_MIXTA_DOS_PINTAS_FUERTES',
    descripcion: 'Mano balanceada sin dobles: abre por la mixta que conecta tus dos pintas más frecuentes.',
    esAbierta: candidatas.length >= 2
  };
}

module.exports = {
  analizarManoSalida,
  evaluarSalidaLibre
};
