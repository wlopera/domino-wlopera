'use strict';

/**
 * Catálogo Único Oficial de Niveles de Bots (`N1–N7`) — Backend.
 *
 * Fuente única de verdad para:
 * - Etiquetas oficiales en selectores/modales (`N1: Básico` … `N7: Dios (Rayos X)`).
 * - Badges minimalistas de cabecera (`N1 · Básico` … `N7 · Dios`).
 * - Compuertas de aislamiento por canal (`N1–N6` en los 4 canales; `N7` solo en
 *   `BOTS_IA` y salas privadas `HUMANO` con aviso obligatorio).
 * - Nivel por defecto uniforme (`N5: Gran Maestro`).
 */

const NIVEL_MINIMO = 1;
const NIVEL_MAXIMO = 7;
const NIVEL_DEFECTO = 5;
const USAR_SENAL_RAPIDA_DEFECTO = false;

const CANALES_BOTS = Object.freeze({
  BOTS_IA: 'BOTS_IA',
  HUMANO: 'HUMANO',
  TORNEO_IA: 'TORNEO_IA',
  GUEST: 'GUEST',
});

const NIVELES_PERMITIDOS_POR_CANAL = Object.freeze({
  [CANALES_BOTS.BOTS_IA]: Object.freeze([1, 2, 3, 4, 5, 6, 7]),
  [CANALES_BOTS.HUMANO]: Object.freeze([1, 2, 3, 4, 5, 6, 7]),
  [CANALES_BOTS.TORNEO_IA]: Object.freeze([1, 2, 3, 4, 5, 6]),
  [CANALES_BOTS.GUEST]: Object.freeze([1, 2, 3, 4, 5, 6]),
});

const NIVELES_DEFECTO_SEGURO = Object.freeze([1, 2, 3, 4, 5, 6]);

const CATALOGO_NIVELES_BOT = Object.freeze([
  Object.freeze({
    nivel: 1,
    codigo: 'N1',
    nombreCorto: 'Básico',
    etiqueta: 'N1: Básico',
    badge: 'N1 · Básico',
    tooltip: null,
    esRayosX: false,
    usaSenalRapida: false,
  }),
  Object.freeze({
    nivel: 2,
    codigo: 'N2',
    nombreCorto: 'Táctico',
    etiqueta: 'N2: Táctico',
    badge: 'N2 · Táctico',
    tooltip: null,
    esRayosX: false,
    usaSenalRapida: false,
  }),
  Object.freeze({
    nivel: 3,
    codigo: 'N3',
    nombreCorto: 'Estratega',
    etiqueta: 'N3: Estratega',
    badge: 'N3 · Estratega',
    tooltip: null,
    esRayosX: false,
    usaSenalRapida: false,
  }),
  Object.freeze({
    nivel: 4,
    codigo: 'N4',
    nombreCorto: 'Experto',
    etiqueta: 'N4: Experto',
    badge: 'N4 · Experto',
    tooltip: null,
    esRayosX: false,
    usaSenalRapida: true,
  }),
  Object.freeze({
    nivel: 5,
    codigo: 'N5',
    nombreCorto: 'Gran Maestro',
    etiqueta: 'N5: Gran Maestro',
    badge: 'N5 · Gran Maestro',
    tooltip: null,
    esRayosX: false,
    usaSenalRapida: true,
  }),
  Object.freeze({
    nivel: 6,
    codigo: 'N6',
    nombreCorto: 'Leyenda',
    etiqueta: 'N6: Leyenda',
    badge: 'N6 · Leyenda',
    tooltip: null,
    esRayosX: false,
    usaSenalRapida: true,
  }),
  Object.freeze({
    nivel: 7,
    codigo: 'N7',
    nombreCorto: 'Dios (Rayos X)',
    etiqueta: 'N7: Dios (Rayos X)',
    badge: 'N7 · Dios',
    tooltip: 'Rayos X — Solo servidor',
    esRayosX: true,
    usaSenalRapida: true,
  }),
]);

const VELOCIDAD_BOTS_DEFECTO = 'normal';

const CATALOGO_VELOCIDADES_BOT = Object.freeze([
  Object.freeze({
    id: 'rapida',
    etiqueta: 'Rápida',
    ritmoN1N4Ms: Object.freeze({ min: 3000, max: 4000 }),
    ritmoRapidoMs: Object.freeze({ min: 1500, max: 2500 }),
    ritmoNormalMs: Object.freeze({ min: 3500, max: 4500 }),
  }),
  Object.freeze({
    id: 'normal',
    etiqueta: 'Normal',
    ritmoN1N4Ms: Object.freeze({ min: 4000, max: 5500 }),
    ritmoRapidoMs: Object.freeze({ min: 2000, max: 3500 }),
    ritmoNormalMs: Object.freeze({ min: 5500, max: 7500 }),
  }),
  Object.freeze({
    id: 'lenta',
    etiqueta: 'Lenta',
    ritmoN1N4Ms: Object.freeze({ min: 6500, max: 8500 }),
    ritmoRapidoMs: Object.freeze({ min: 3500, max: 5000 }),
    ritmoNormalMs: Object.freeze({ min: 8000, max: 10500 }),
  }),
]);

const MAPA_VELOCIDADES_BOT = Object.freeze(
  CATALOGO_VELOCIDADES_BOT.reduce((acc, item) => {
    acc[item.id] = item;
    return acc;
  }, {})
);

function normalizarVelocidadBots(valor, defecto = VELOCIDAD_BOTS_DEFECTO) {
  const def = typeof defecto === 'string' && MAPA_VELOCIDADES_BOT[defecto.trim().toLowerCase()]
    ? defecto.trim().toLowerCase()
    : VELOCIDAD_BOTS_DEFECTO;
  if (typeof valor !== 'string') {
    return def;
  }
  const clave = valor.trim().toLowerCase();
  if (clave === 'rápida') return 'rapida';
  return MAPA_VELOCIDADES_BOT[clave] ? clave : def;
}

function obtenerPerfilVelocidadBots(velocidad, defecto = VELOCIDAD_BOTS_DEFECTO) {
  return MAPA_VELOCIDADES_BOT[normalizarVelocidadBots(velocidad, defecto)];
}

const MAPA_NIVELES_BOT = Object.freeze(
  CATALOGO_NIVELES_BOT.reduce((acc, item) => {
    acc[item.nivel] = item;
    return acc;
  }, {})
);

/**
 * Parsea un nivel de bot (`1..7`, `'1'..'7'`, `'N1'..'N7'`).
 * Retorna el entero `1..7` o `null` si el valor es inválido.
 */
function parsearNivelBot(valor) {
  if (valor === null || valor === undefined || typeof valor === 'boolean') {
    return null;
  }

  if (typeof valor === 'string') {
    const limpio = valor.trim().toUpperCase();
    if (!limpio) {
      return null;
    }
    const coincidencia = /^N?([1-7])$/.exec(limpio);
    if (!coincidencia) {
      return null;
    }
    return Number(coincidencia[1]);
  }

  if (typeof valor === 'number') {
    if (!Number.isInteger(valor) || valor < NIVEL_MINIMO || valor > NIVEL_MAXIMO) {
      return null;
    }
    return valor;
  }

  return null;
}

/**
 * Retorna la lista congelada de niveles enteros permitidos para un canal dado.
 * Si el canal es desconocido, aplica el tope seguro `N1–N6`.
 */
function obtenerNivelesPermitidosCanal(canal) {
  if (typeof canal === 'string') {
    const clave = canal.trim().toUpperCase();
    if (NIVELES_PERMITIDOS_POR_CANAL[clave]) {
      return NIVELES_PERMITIDOS_POR_CANAL[clave];
    }
  }
  return NIVELES_DEFECTO_SEGURO;
}

/**
 * Indica si un nivel dado está permitido dentro del canal especificado.
 */
function esNivelPermitidoEnCanal(nivel, canal) {
  const parsed = parsearNivelBot(nivel);
  if (parsed === null) {
    return false;
  }
  const permitidos = obtenerNivelesPermitidosCanal(canal);
  return permitidos.includes(parsed);
}

/**
 * Normaliza un nivel de bot uniforme (`N1–N7`), respetando `opciones.canal` si se indica.
 * Conserva fallback al valor por defecto para compatibilidad con llamadores legados.
 */
function normalizarNivelUniforme(nivel, defecto = NIVEL_DEFECTO, opciones = null) {
  const canal = opciones && opciones.canal ? opciones.canal : null;
  let defectoNorm = parsearNivelBot(defecto);
  if (defectoNorm === null) {
    defectoNorm = NIVEL_DEFECTO;
  }
  if (canal && !esNivelPermitidoEnCanal(defectoNorm, canal)) {
    defectoNorm = NIVEL_DEFECTO;
  }

  const parsed = parsearNivelBot(nivel);
  if (parsed === null) {
    return defectoNorm;
  }
  if (canal && !esNivelPermitidoEnCanal(parsed, canal)) {
    return defectoNorm;
  }
  return parsed;
}

/**
 * Valida estrictamente un nivel solicitado para un canal específico.
 * Permite rechazar explícitamente niveles inválidos o bloqueados (ej. `N7` en `TORNEO_IA`/`GUEST`).
 */
function validarNivelParaCanal(nivelSolicitado, canal, defecto = NIVEL_DEFECTO) {
  const canalNorm = typeof canal === 'string' ? canal.trim().toUpperCase() : '';
  let defectoNorm = parsearNivelBot(defecto);
  if (defectoNorm === null || !esNivelPermitidoEnCanal(defectoNorm, canalNorm)) {
    defectoNorm = NIVEL_DEFECTO;
  }

  const estaAusente =
    nivelSolicitado === undefined ||
    nivelSolicitado === null ||
    (typeof nivelSolicitado === 'string' && nivelSolicitado.trim() === '');

  if (estaAusente) {
    const metaDef = MAPA_NIVELES_BOT[defectoNorm];
    return {
      ok: true,
      nivel: defectoNorm,
      codigo: metaDef.codigo,
      meta: metaDef,
      esRayosX: metaDef.esRayosX,
      requiereAvisoRayosX: canalNorm === CANALES_BOTS.HUMANO && defectoNorm === 7,
    };
  }

  const parsed = parsearNivelBot(nivelSolicitado);
  if (parsed === null) {
    return {
      ok: false,
      code: 'INVALID_BOT_LEVEL',
      error: 'Nivel de bot inválido. Selecciona un nivel válido.',
    };
  }

  if (!esNivelPermitidoEnCanal(parsed, canalNorm)) {
    return {
      ok: false,
      code: 'BOT_LEVEL_NOT_ALLOWED',
      error: 'El nivel N7: Dios (Rayos X) no está permitido en este modo. Niveles permitidos: N1 a N6.',
    };
  }

  const meta = MAPA_NIVELES_BOT[parsed];
  return {
    ok: true,
    nivel: parsed,
    codigo: meta.codigo,
    meta,
    esRayosX: meta.esRayosX,
    requiereAvisoRayosX: canalNorm === CANALES_BOTS.HUMANO && parsed === 7,
  };
}

/**
 * Devuelve las entradas del catálogo oficial permitidas para el canal indicado.
 */
function obtenerCatalogoParaCanal(canal) {
  const permitidos = obtenerNivelesPermitidosCanal(canal);
  return CATALOGO_NIVELES_BOT.filter((item) => permitidos.includes(item.nivel));
}

/**
 * Devuelve los metadatos oficiales de un nivel (`1..7`), con fallback al defecto.
 */
function obtenerMetaNivelBot(nivel, defecto = NIVEL_DEFECTO) {
  const norm = normalizarNivelUniforme(nivel, defecto);
  return MAPA_NIVELES_BOT[norm];
}

/**
 * Formatea un nivel de bot como código compacto `N1`..`N7`.
 */
function formatearEtiquetaNivel(nivel, defecto = NIVEL_DEFECTO) {
  return `N${normalizarNivelUniforme(nivel, defecto)}`;
}

/**
 * Formatea un nivel de bot con su etiqueta oficial completa (`N1: Básico` … `N7: Dios (Rayos X)`).
 */
function formatearNombreOficialNivel(nivel, defecto = NIVEL_DEFECTO) {
  return obtenerMetaNivelBot(nivel, defecto).etiqueta;
}

module.exports = {
  NIVEL_MINIMO,
  NIVEL_MAXIMO,
  NIVEL_DEFECTO,
  USAR_SENAL_RAPIDA_DEFECTO,
  CANALES_BOTS,
  NIVELES_PERMITIDOS_POR_CANAL,
  CATALOGO_NIVELES_BOT,
  MAPA_NIVELES_BOT,
  VELOCIDAD_BOTS_DEFECTO,
  CATALOGO_VELOCIDADES_BOT,
  MAPA_VELOCIDADES_BOT,
  parsearNivelBot,
  normalizarVelocidadBots,
  obtenerPerfilVelocidadBots,
  obtenerNivelesPermitidosCanal,
  esNivelPermitidoEnCanal,
  normalizarNivelUniforme,
  validarNivelParaCanal,
  obtenerCatalogoParaCanal,
  obtenerMetaNivelBot,
  formatearEtiquetaNivel,
  formatearNombreOficialNivel,
};
