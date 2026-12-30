/**
 * Catálogo Único Oficial de Niveles de Bots (`N1–N7`) — Frontend.
 *
 * Espejo exacto de `backend/bot-engine/catalogoNivelesBot.js`:
 * - Etiquetas oficiales en selectores/modales (`N1: Básico` … `N7: Dios (Rayos X)`).
 * - Badges minimalistas de cabecera (`N1 · Básico` … `N7 · Dios`).
 * - Compuertas de aislamiento por canal (`N1–N6` en los 4 canales; `N7` solo en
 *   `BOTS_IA` y salas privadas `HUMANO` con aviso obligatorio).
 * - Nivel por defecto uniforme (`N5: Gran Maestro`).
 */

export const NIVEL_MINIMO = 1;
export const NIVEL_MAXIMO = 7;
export const NIVEL_DEFECTO = 5;
export const USAR_SENAL_RAPIDA_DEFECTO = false;

export function esNivelElegibleSenalRapida(nivel) {
  const num = Number(nivel);
  return Number.isInteger(num) && num >= 4 && num <= 7;
}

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

const NIVELES_DEFECTO_SEGURO = Object.freeze([1, 2, 3, 4, 5, 6]);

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

export const VELOCIDAD_BOTS_DEFECTO = 'normal';

export const CATALOGO_VELOCIDADES_BOT = Object.freeze([
  Object.freeze({
    id: 'rapida',
    etiqueta: 'Rápida',
    descripcion: '3–4 s (con pensada + en N4–N7: 1.5–2.5 s rápida / 3.5–4.5 s normal)',
  }),
  Object.freeze({
    id: 'normal',
    etiqueta: 'Normal',
    descripcion: '4–5.5 s (con pensada + en N4–N7: 2–3.5 s rápida / 5.5–7.5 s normal)',
  }),
  Object.freeze({
    id: 'lenta',
    etiqueta: 'Lenta',
    descripcion: '6.5–8.5 s (con pensada + en N4–N7: 3.5–5 s rápida / 8–10.5 s normal)',
  }),
]);

export function normalizarVelocidadBots(valor, defecto = VELOCIDAD_BOTS_DEFECTO) {
  if (typeof valor !== 'string') return defecto;
  const clave = valor.trim().toLowerCase();
  if (clave === 'rápida') return 'rapida';
  if (clave === 'rapida' || clave === 'normal' || clave === 'lenta') return clave;
  return defecto;
}

export const MAPA_NIVELES_BOT = Object.freeze(
  CATALOGO_NIVELES_BOT.reduce((acc, item) => {
    acc[item.nivel] = item;
    return acc;
  }, {})
);

export const AVISO_RAYOS_X_N7 = Object.freeze({
  titulo: 'Aviso obligatorio — N7: Dios (Rayos X)',
  textoCorto: 'Rayos X — Solo servidor',
  textoSala:
    'Los bots de esta sala ven todas las fichas únicamente en el servidor (sin exponerlas a ningún jugador). No usan Monte Carlo ni Gemini.',
});

/**
 * Parsea un nivel de bot (`1..7`, `'1'..'7'`, `'N1'..'N7'`).
 * Retorna el entero `1..7` o `null` si el valor es inválido.
 */
export function parsearNivelBot(valor) {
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
export function obtenerNivelesPermitidosCanal(canal) {
  if (typeof canal === 'string') {
    const clave = canal.trim().toUpperCase();
    if (NIVELES_PERMITIDOS_POR_CANAL[clave]) {
      return NIVELES_PERMITIDOS_POR_CANAL[clave];
    }
  }
  return NIVELES_DEFECTO_SEGURO;
}

/**
 * Devuelve las entradas del catálogo oficial permitidas para el canal indicado.
 */
export function obtenerCatalogoParaCanal(canal) {
  const permitidos = obtenerNivelesPermitidosCanal(canal);
  return CATALOGO_NIVELES_BOT.filter((item) => permitidos.includes(item.nivel));
}

/**
 * Normaliza un nivel de bot uniforme (`N1–N7`), respetando `opciones.canal` si se indica.
 */
export function normalizarNivelUniforme(nivel, defecto = NIVEL_DEFECTO, opciones = null) {
  const canal = opciones && opciones.canal ? opciones.canal : null;
  const permitidos = canal ? obtenerNivelesPermitidosCanal(canal) : null;

  let defectoNorm = parsearNivelBot(defecto);
  if (defectoNorm === null) {
    defectoNorm = NIVEL_DEFECTO;
  }
  if (permitidos && !permitidos.includes(defectoNorm)) {
    defectoNorm = NIVEL_DEFECTO;
  }

  const parsed = parsearNivelBot(nivel);
  if (parsed === null) {
    return defectoNorm;
  }
  if (permitidos && !permitidos.includes(parsed)) {
    return defectoNorm;
  }
  return parsed;
}

/**
 * Devuelve los metadatos oficiales de un nivel (`1..7`), con fallback al defecto.
 */
export function obtenerMetaNivelBot(nivel, defecto = NIVEL_DEFECTO) {
  const norm = normalizarNivelUniforme(nivel, defecto);
  return MAPA_NIVELES_BOT[norm];
}

/**
 * Formatea un nivel de bot como código compacto `N1`..`N7`.
 */
export function formatearCodigoNivel(nivel, defecto = NIVEL_DEFECTO) {
  return `N${normalizarNivelUniforme(nivel, defecto)}`;
}
