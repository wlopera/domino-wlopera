'use strict';

/**
 * ProtocoloSenalRapida — Compuerta estricta N5+ y cálculo determinista de la
 * señal pública de jugada rápida (`+`).
 *
 * Reglas exactas (dobles cuentan siempre como UNA sola ficha):
 * 1. Salida libre (sin [6|6] obligado): emite `+` si el bot tiene >= 3 fichas
 *    de la pinta con la que sale (incluyendo el propio doble).
 * 2. Salida obligada ([6|6] en primera mano): NO aplica >= 3, pero SÍ emite `+`
 *    si [6|6] era su única ficha con pinta 6 (queda con 0 seises tras salir).
 * 3. Cualquier otro turno: emite `+` si al golpear la punta P, el bot queda
 *    con 0 fichas adicionales de la pinta golpeada P.
 *
 * Compuerta inviolable:
 * - Solo bots de nivel >= 5 (y nunca humanos) emiten o interpretan la señal `+`.
 */

const {
  normalizarNivelUniforme,
  formatearEtiquetaNivel,
  normalizarVelocidadBots,
  obtenerPerfilVelocidadBots,
  VELOCIDAD_BOTS_DEFECTO,
  USAR_SENAL_RAPIDA_DEFECTO
} = require('./catalogoNivelesBot');

const NIVEL_MINIMO_SENAL_RAPIDA = 4;
const NIVEL_MAXIMO_SENAL_RAPIDA = 7;
const UMBRAL_SALIDA_LIBRE_FUERTE = 3;
const RITMO_RAPIDO_N5_DEFECTO = Object.freeze({ min: 2000, max: 3500 });
const RITMO_NORMAL_N5_DEFECTO = Object.freeze({ min: 5500, max: 7500 });
const RITMO_N1N4_DEFECTO = Object.freeze({ min: 4000, max: 5500 });
const RITMO_N7_DEFECTO = Object.freeze({ min: 2000, max: 3500 });
const DURACION_DESTELLO_NOMBRE_MS_DEFECTO = 3000;

const TIPOS_SENAL_RAPIDA = Object.freeze({
  SALIDA_LIBRE_FUERTE: 'SALIDA_LIBRE_FUERTE',
  SALIDA_OBLIGADA_UNICA: 'SALIDA_OBLIGADA_UNICA',
  FALLA_PINTA_GOLPEADA: 'FALLA_PINTA_GOLPEADA'
});

function claveCanonicaFicha(ficha) {
  const mayor = Math.max(ficha.left, ficha.right);
  const menor = Math.min(ficha.left, ficha.right);
  return `${mayor}-${menor}`;
}

/**
 * Verifica si un nivel de bot (`N4`, `N5`, `N6` o `N7`) admite activar la opción
 * de pensada rápida (`+`) y destello violeta. En `N1–N3` siempre es `false`.
 */
function esNivelElegibleSenalRapida(nivelMesa) {
  if (
    nivelMesa === null ||
    nivelMesa === undefined ||
    typeof nivelMesa === 'boolean' ||
    nivelMesa === ''
  ) {
    return false;
  }
  const nivelNumerico = Number(nivelMesa);
  return (
    Number.isFinite(nivelNumerico) &&
    nivelNumerico >= NIVEL_MINIMO_SENAL_RAPIDA &&
    nivelNumerico <= NIVEL_MAXIMO_SENAL_RAPIDA
  );
}

/**
 * Resuelve el flag efectivo por partida (`usarSenalRapida`):
 * - Valor por defecto: `false` (OFF).
 * - Solo puede ser `true` si el nivel está en `N4–N7` y se activó explícitamente.
 */
function resolverUsoSenalRapida(nivelMesa, usarSenalRapida = USAR_SENAL_RAPIDA_DEFECTO) {
  return Boolean(usarSenalRapida === true && esNivelElegibleSenalRapida(nivelMesa));
}

/**
 * Verifica si el protocolo de señal pública `+` está efectivamente activo para
 * la mesa (`N4–N7` + `usarSenalRapida === true`).
 */
function esNivelConSenalRapida(nivelMesa, usarSenalRapida = USAR_SENAL_RAPIDA_DEFECTO) {
  return resolverUsoSenalRapida(nivelMesa, usarSenalRapida);
}

/**
 * Verifica la compuerta de bot elegible para interpretar/procesar `+` (`N4–N7` + flag activo).
 * Los lectores humanos (ej. Coach) nunca interpretan señales de bots.
 */
function esBotElegibleSenalRapida(
  nivelBot,
  esHumano = false,
  usarSenalRapida = USAR_SENAL_RAPIDA_DEFECTO
) {
  if (esHumano === true) {
    return false;
  }
  return resolverUsoSenalRapida(nivelBot, usarSenalRapida);
}

/**
 * Cuenta cuántas fichas de `mano` contienen `pinta`.
 * Invariante: un doble `[p|p]` cuenta exactamente UNA sola vez.
 */
function contarFichasDePinta(mano, pinta) {
  if (!Array.isArray(mano) || typeof pinta !== 'number') {
    return 0;
  }
  let total = 0;
  for (let i = 0; i < mano.length; i++) {
    const ficha = mano[i];
    if (!ficha) continue;
    if (ficha.left === pinta || ficha.right === pinta) {
      total += 1;
    }
  }
  return total;
}

/**
 * Retorna una nueva copia de `mano` sin la primera ocurrencia canónica de `fichaJugada`.
 */
function removerUnaFichaDeMano(mano, fichaJugada) {
  if (!Array.isArray(mano) || !fichaJugada) {
    return [];
  }
  const claveObjetivo = claveCanonicaFicha(fichaJugada);
  const resultado = [];
  let removida = false;

  for (let i = 0; i < mano.length; i++) {
    const actual = mano[i];
    if (!removida && actual && claveCanonicaFicha(actual) === claveObjetivo) {
      removida = true;
      continue;
    }
    resultado.push(actual);
  }
  return resultado;
}

/**
 * Evalúa si la jugada realizada (por bot o humano en mesa N5–N7) cumple alguna
 * de las 3 reglas exactas de `+`.
 */
function evaluarSenalRapida(params = {}) {
  const {
    nivelBot,
    nivelMesa = null,
    usarSenalRapida = USAR_SENAL_RAPIDA_DEFECTO,
    esHumano = false,
    manoAntes = [],
    ficha,
    extremo = 'CENTER',
    esSalida = false,
    esSalidaObligada = false,
    pintaGolpeada = null,
    umbralSalidaLibre = UMBRAL_SALIDA_LIBRE_FUERTE
  } = params;

  void extremo;
  void esHumano;

  const nivelReferencia =
    nivelBot !== undefined && nivelBot !== null && nivelBot !== ''
      ? nivelBot
      : nivelMesa;

  if (
    !resolverUsoSenalRapida(nivelReferencia, usarSenalRapida) ||
    !ficha ||
    !Array.isArray(manoAntes)
  ) {
    return {
      senalRapida: false,
      tipoSenal: null,
      pintaReferencia: null,
      motivoInterno: 'NO_ELEGIBLE'
    };
  }

  // Regla 2: Salida obligada ([6|6] en primera mano)
  if (esSalida && esSalidaObligada) {
    const pintaObligada = ficha.left === ficha.right ? ficha.left : 6;
    const manoDespues = removerUnaFichaDeMano(manoAntes, ficha);
    if (contarFichasDePinta(manoDespues, pintaObligada) === 0) {
      return {
        senalRapida: true,
        tipoSenal: TIPOS_SENAL_RAPIDA.SALIDA_OBLIGADA_UNICA,
        pintaReferencia: pintaObligada,
        motivoInterno: 'UNICA_FICHA_EN_SALIDA_OBLIGADA'
      };
    }
    return {
      senalRapida: false,
      tipoSenal: null,
      pintaReferencia: null,
      motivoInterno: 'SALIDA_OBLIGADA_CON_MAS_SEISES'
    };
  }

  // Regla 1: Salida libre (sin salida obligada)
  if (esSalida && !esSalidaObligada) {
    if (ficha.left === ficha.right) {
      const cantidad = contarFichasDePinta(manoAntes, ficha.left);
      if (cantidad >= umbralSalidaLibre) {
        return {
          senalRapida: true,
          tipoSenal: TIPOS_SENAL_RAPIDA.SALIDA_LIBRE_FUERTE,
          pintaReferencia: ficha.left,
          motivoInterno: 'SALIDA_LIBRE_DOBLE_FUERTE'
        };
      }
      return {
        senalRapida: false,
        tipoSenal: null,
        pintaReferencia: null,
        motivoInterno: 'SALIDA_LIBRE_SIN_MAYORIA'
      };
    }

    const cantA = contarFichasDePinta(manoAntes, ficha.left);
    const cantB = contarFichasDePinta(manoAntes, ficha.right);
    if (cantA >= umbralSalidaLibre || cantB >= umbralSalidaLibre) {
      return {
        senalRapida: true,
        tipoSenal: TIPOS_SENAL_RAPIDA.SALIDA_LIBRE_FUERTE,
        pintaReferencia: cantA >= cantB ? ficha.left : ficha.right,
        motivoInterno: 'SALIDA_LIBRE_MIXTA_FUERTE'
      };
    }
    return {
      senalRapida: false,
      tipoSenal: null,
      pintaReferencia: null,
      motivoInterno: 'SALIDA_LIBRE_SIN_MAYORIA'
    };
  }

  // Regla 3: Cualquier otro turno (golpear punta P dejando 0 fichas adicionales de P)
  if (
    typeof pintaGolpeada !== 'number' ||
    (ficha.left !== pintaGolpeada && ficha.right !== pintaGolpeada)
  ) {
    return {
      senalRapida: false,
      tipoSenal: null,
      pintaReferencia: null,
      motivoInterno: 'PINTA_GOLPEADA_INVALIDA'
    };
  }

  const manoDespues = removerUnaFichaDeMano(manoAntes, ficha);
  if (contarFichasDePinta(manoDespues, pintaGolpeada) === 0) {
    return {
      senalRapida: true,
      tipoSenal: TIPOS_SENAL_RAPIDA.FALLA_PINTA_GOLPEADA,
      pintaReferencia: pintaGolpeada,
      motivoInterno: 'SIN_FICHAS_DE_PINTA_GOLPEADA'
    };
  }

  return {
    senalRapida: false,
    tipoSenal: null,
    pintaReferencia: null,
    motivoInterno: 'CONSERVA_PINTA_GOLPEADA'
  };
}

function resolverRangoVelocidad({
  velocidadBots = VELOCIDAD_BOTS_DEFECTO,
  claveRango,
  config = null,
  fallback
}) {
  const velNorm = normalizarVelocidadBots(
    velocidadBots,
    (config && config.velocidadBotsPorDefecto) || VELOCIDAD_BOTS_DEFECTO
  );
  const perfilCatalogo = obtenerPerfilVelocidadBots(velNorm);
  const cfgVelocidades = config && config.velocidadesBot && config.velocidadesBot[velNorm];
  const rangoCfg = cfgVelocidades && cfgVelocidades[claveRango];
  const rango = rangoCfg || (perfilCatalogo && perfilCatalogo[claveRango]) || fallback;
  const rawMin = typeof rango.min === 'number' ? rango.min : fallback.min;
  const rawMax = typeof rango.max === 'number' ? rango.max : fallback.max;
  const piso = Math.max(0, Math.min(rawMin, rawMax));
  const techo = Math.max(piso, rawMax);
  return { minMs: piso, maxMs: techo };
}

/**
 * Calcula el ritmo percibido para cualquier nivel (`N1–N7`) y velocidad de bots
 * (`rapida` | `normal` | `lenta`), distinguiendo rápida `+` vs normal únicamente
 * cuando `usarSenalRapida === true` en `N4–N7`.
 */
function calcularRitmoBotMs({
  nivelBot = 5,
  senalRapida = false,
  usarSenalRapida = USAR_SENAL_RAPIDA_DEFECTO,
  velocidadBots = VELOCIDAD_BOTS_DEFECTO,
  config = null,
  sinTiemposAnimacion = false,
  rng = Math.random
} = {}) {
  const usaSenal = resolverUsoSenalRapida(nivelBot, usarSenalRapida);
  const esRapido = Boolean(usaSenal && senalRapida);
  if (sinTiemposAnimacion) {
    return { minMs: 0, maxMs: 0, objetivoMs: 0, esRapido: false };
  }

  let claveRango = 'ritmoN1N4Ms';
  let fallback = RITMO_N1N4_DEFECTO;
  if (usaSenal) {
    claveRango = esRapido ? 'ritmoRapidoMs' : 'ritmoNormalMs';
    fallback = esRapido ? RITMO_RAPIDO_N5_DEFECTO : RITMO_NORMAL_N5_DEFECTO;
  }

  const { minMs, maxMs } = resolverRangoVelocidad({
    velocidadBots,
    claveRango,
    config,
    fallback
  });
  const objetivoMs = minMs + Math.floor(rng() * (maxMs - minMs + 1));
  return { minMs, maxMs, objetivoMs, esRapido };
}

/**
 * Calcula el ritmo percibido para bots N7 (respeta `usarSenalRapida` por partida).
 */
function calcularRitmoNivel7Ms({
  senalRapida = false,
  usarSenalRapida = USAR_SENAL_RAPIDA_DEFECTO,
  velocidadBots = VELOCIDAD_BOTS_DEFECTO,
  config = null,
  sinTiemposAnimacion = false,
  rng = Math.random
} = {}) {
  return calcularRitmoBotMs({
    nivelBot: 7,
    senalRapida,
    usarSenalRapida,
    velocidadBots,
    config,
    sinTiemposAnimacion,
    rng
  });
}

/**
 * Calcula el ritmo percibido para bots N5 (respeta `usarSenalRapida` por partida).
 */
function calcularRitmoNivel5Ms({
  senalRapida = false,
  usarSenalRapida = USAR_SENAL_RAPIDA_DEFECTO,
  velocidadBots = VELOCIDAD_BOTS_DEFECTO,
  config = null,
  sinTiemposAnimacion = false,
  rng = Math.random
} = {}) {
  return calcularRitmoBotMs({
    nivelBot: 5,
    senalRapida,
    usarSenalRapida,
    velocidadBots,
    config,
    sinTiemposAnimacion,
    rng
  });
}

/**
 * Construye el payload público mínimo del evento `+` para `gameState`.
 * Nunca expone `tipoSenal`, `pintaReferencia`, `motivoInterno` ni deducciones internas.
 */
function construirEventoSenalRapidaPublico({
  seq,
  playerId,
  turno,
  ronda,
  config = null
} = {}) {
  const duracionCfg = config && config.nivel5 && typeof config.nivel5.duracionDestelloNombreMs === 'number'
    ? config.nivel5.duracionDestelloNombreMs
    : DURACION_DESTELLO_NOMBRE_MS_DEFECTO;
  return {
    seq: Number(seq) || 0,
    playerId: playerId || null,
    turno: Number(turno) || 0,
    ronda: Number(ronda) || 1,
    duracionMs: duracionCfg
  };
}

module.exports = {
  NIVEL_MINIMO_SENAL_RAPIDA,
  NIVEL_MAXIMO_SENAL_RAPIDA,
  USAR_SENAL_RAPIDA_DEFECTO,
  UMBRAL_SALIDA_LIBRE_FUERTE,
  RITMO_N1N4_DEFECTO,
  RITMO_N7_DEFECTO,
  DURACION_DESTELLO_NOMBRE_MS_DEFECTO,
  TIPOS_SENAL_RAPIDA,
  esNivelElegibleSenalRapida,
  resolverUsoSenalRapida,
  esNivelConSenalRapida,
  esBotElegibleSenalRapida,
  contarFichasDePinta,
  removerUnaFichaDeMano,
  evaluarSenalRapida,
  normalizarNivelUniforme,
  formatearEtiquetaNivel,
  normalizarVelocidadBots,
  obtenerPerfilVelocidadBots,
  calcularRitmoBotMs,
  calcularRitmoNivel5Ms,
  calcularRitmoNivel7Ms,
  construirEventoSenalRapidaPublico
};
