/**
 * Catálogo Único Oficial de Niveles de Bots (`N1–N7`) — Frontend.
 *
 * Espejo puro ESM (sin dependencias de React) de `backend/bot-engine/catalogoNivelesBot.js`.
 */

export const NIVEL_DEFECTO_BOT = 5;

export const CANALES_BOTS = Object.freeze({
  BOTS_IA: 'BOTS_IA',
  HUMANO: 'HUMANO',
  TORNEO_IA: 'TORNEO_IA',
  GUEST: 'GUEST',
});

export const NIVELES_PERMITIDOS_POR_CANAL = Object.freeze({
  [CANALES_BOTS.BOTS_IA]: Object.freeze([1, 2, 3, 4, 5, 6, 7]),
  [CANALES_BOTS.HUMANO]: Object.freeze([1, 2, 3, 4, 5, 6, 7]),
  [CANALES_BOTS.TORNEO_IA]: Object.freeze([1, 2, 3, 4, 5, 6]),
  [CANALES_BOTS.GUEST]: Object.freeze([1, 2, 3, 4, 5, 6]),
});

export const CATALOGO_NIVELES_BOT = Object.freeze([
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

function parsearNivelLocal(valor) {
  if (valor === null || valor === undefined || typeof valor === 'boolean') {
    return null;
  }
  if (typeof valor === 'string') {
    const limpio = valor.trim().toUpperCase();
    const coincidencia = /^N?([1-7])$/.exec(limpio);
    return coincidencia ? Number(coincidencia[1]) : null;
  }
  if (typeof valor === 'number' && Number.isInteger(valor) && valor >= 1 && valor <= 7) {
    return valor;
  }
  return null;
}

export function obtenerNivelesPorCanal(canal) {
  const clave = typeof canal === 'string' ? canal.trim().toUpperCase() : '';
  const permitidos = NIVELES_PERMITIDOS_POR_CANAL[clave] || [1, 2, 3, 4, 5, 6];
  return CATALOGO_NIVELES_BOT.filter((item) => permitidos.includes(item.nivel));
}

export function obtenerMetaNivelBot(nivel, defecto = NIVEL_DEFECTO_BOT) {
  const defNorm = parsearNivelLocal(defecto) || NIVEL_DEFECTO_BOT;
  const num = parsearNivelLocal(nivel) || defNorm;
  return CATALOGO_NIVELES_BOT.find((item) => item.nivel === num) || CATALOGO_NIVELES_BOT[NIVEL_DEFECTO_BOT - 1];
}

export function formatearEtiquetaNivelBot(nivel, defecto = NIVEL_DEFECTO_BOT) {
  return obtenerMetaNivelBot(nivel, defecto).etiqueta;
}

export function formatearBadgeNivelBot(nivel, defecto = NIVEL_DEFECTO_BOT) {
  return obtenerMetaNivelBot(nivel, defecto).badge;
}
