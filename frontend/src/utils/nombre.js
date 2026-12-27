// Normalización de nombres de jugador.
//
// UNA SOLA FUENTE DE VERDAD para los dos trabajos que comparten todos los
// campos de nombre del proyecto:
//
//   1. CAMEL CASE OBLIGATORIO. Da igual cómo llegue el texto —del input del
//      usuario, del backend, de games_config.json o de una partida vieja— el
//      rótulo se muestra SIEMPRE con la primera letra en mayúscula y el resto
//      en minúscula: "juan perez" -> "Juan perez", "MARIA" -> "Maria". Antes
//      esto lo resolvía `text-transform: uppercase` en .player-name
//      (PlayerHand.css), que es una regla de PRESENTACIÓN: no toca el dato y
//      además desaparecía en cuanto el nombre se usaba para otra cosa (title,
//      tooltip, PDFs, el backend). Normalizar el dato es más honesto que
//      maquillar el CSS.
//
//   2. TOPE DE LONGITUD. `MAX_NOMBRE` es el contrato de los campos de entrada:
//      un nombre más largo que esto NO entra por la interfaz, aunque el
//      `maxLength` del <input> se pueda saltar con pegado o scripts.
//
// NOTA DE DISEÑO IMPORTANTE (ancho real, no teórico):
//   El rótulo de la mesa tiene 84px de texto (98px de rótulo − 12 de padding
//   de la cápsula − 2 de borde), y ahí caben 8-9 letras a 16px. Los 25
//   caracteres se refiere al DATO que se guarda y se muestra en menus, listas,
//   resultados y PDFs; en el rótulo de la mesa el exceso se recorta con
//   elipsis y el nombre completo se lee en el hover (`title`/tooltip).
//   Ver la nota de MAX_NOMBRE más abajo.

export const MAX_NOMBRE = 25;

const capitalizarPalabra = (palabra) => {
  if (!palabra) return '';
  return palabra.charAt(0).toUpperCase() + palabra.slice(1).toLowerCase();
};

/**
 * Primera letra de cada palabra (nombre y apellido) en mayúscula.
 * Colapsa espacios redundantes pero permite escribir espacios intermedios y finales mientras se teclea.
 * @param {unknown} valor
 * @param {boolean} [estricto=false] Si es true, recorta espacios al final (al enviar)
 * @returns {string}
 */
export const nombreCamelCase = (valor, estricto = false) => {
  if (valor == null) return '';
  let texto = String(valor).replace(/\s+/g, ' ');
  texto = texto.replace(/^\s+/, '');
  if (!texto) return '';
  if (estricto) {
    texto = texto.trim();
  }
  return texto
    .split(' ')
    .map((palabra) => capitalizarPalabra(palabra))
    .join(' ');
};

/**
 * Normalización con tope de longitud (MAX_NOMBRE = 25).
 * Permite espacios mientras se escribe.
 * @param {unknown} valor
 * @param {number} [maximo]
 * @param {boolean} [estricto]
 * @returns {string}
 */
export const normalizarNombre = (valor, maximo = MAX_NOMBRE, estricto = false) =>
  nombreCamelCase(valor, estricto).slice(0, maximo);

const SUFIJO_NIVEL_BOT_RE = /^N[1-4]$/i;
const CONECTORES_APELLIDO = new Set(['de', 'del', 'la', 'las', 'los', 'da', 'do', 'dos', 'das', 'van', 'von', 'y']);

/**
 * Genera candidatos progresivos para abreviar el apellido con su primera letra y punto
 * (ej. "Carlos Aristeguite" -> ["Carlos A."]; "Juan Carlos Aristeguite" -> ["Juan Carlos A.", "Juan A."]).
 * Preserva sufijos de nivel de bot (ej. "Huracán N4" no se abrevia como "Huracán N.").
 *
 * @param {unknown} valor
 * @returns {string[]}
 */
export const candidatosAbreviacionNombre = (valor) => {
  const completo = nombreCamelCase(valor, true);
  if (!completo) return [];

  const partesRaw = completo.split(' ').filter(Boolean);
  if (partesRaw.length < 2) return [];

  let sufijoNivel = '';
  let partes = partesRaw;
  if (SUFIJO_NIVEL_BOT_RE.test(partesRaw[partesRaw.length - 1])) {
    if (partesRaw.length <= 2) {
      return [];
    }
    sufijoNivel = ` ${partesRaw[partesRaw.length - 1]}`;
    partes = partesRaw.slice(0, -1);
  }

  const ultimo = partes[partes.length - 1];
  const inicialUltimo = `${ultimo.charAt(0).toUpperCase()}.`;
  const candidatos = [];

  const agregarSiAporta = (texto) => {
    if (texto && texto !== completo && texto.length < completo.length && !candidatos.includes(texto)) {
      candidatos.push(texto);
    }
  };

  if (partes.length === 2) {
    agregarSiAporta(`${partes[0]} ${inicialUltimo}${sufijoNivel}`);
    return candidatos;
  }

  // 3+ palabras: primero abrevia solo el último apellido; si aún no cabe, primer nombre + inicial del apellido
  agregarSiAporta(`${partes.slice(0, -1).join(' ')} ${inicialUltimo}${sufijoNivel}`);

  const segundoSignificativo = partes
    .slice(1)
    .find((p) => !CONECTORES_APELLIDO.has(p.toLowerCase())) || ultimo;
  const inicialSegundo = `${segundoSignificativo.charAt(0).toUpperCase()}.`;
  agregarSiAporta(`${partes[0]} ${inicialSegundo}${sufijoNivel}`);
  agregarSiAporta(`${partes[0]} ${inicialUltimo}${sufijoNivel}`);

  return candidatos;
};

/**
 * Abreviación directa de apellido con inicial y punto ("Carlos Aristeguite" -> "Carlos A.").
 * @param {unknown} valor
 * @returns {string}
 */
export const abreviarApellidoNombre = (valor) => {
  const completo = nombreCamelCase(valor, true);
  const candidatos = candidatosAbreviacionNombre(completo);
  return candidatos[0] || completo;
};

/**
 * Formatea un nombre de jugador para el área de totales:
 *   - Primer nombre (máx. 12 caracteres) con inicial mayúscula
 *   - Letra inicial en mayúscula del apellido (si tiene apellido)
 *   Ej.: "william Lopera" -> "William L", "carlos Ortega" -> "Carlos O", "Huracán" -> "Huracán".
 *
 * @param {unknown} valor
 * @param {number} [maxNombre=12]
 * @returns {string}
 */
export const formatearJugadorTotales = (valor, maxNombre = 12) => {
  const completo = nombreCamelCase(valor, true);
  if (!completo) return '';

  const partes = completo.split(' ').filter(Boolean);
  if (partes.length === 0) return '';

  const primerNombre = partes[0].slice(0, maxNombre);
  if (partes.length === 1) return primerNombre;

  const ultimo = partes[partes.length - 1];
  if (partes.length === 2 && SUFIJO_NIVEL_BOT_RE.test(ultimo)) {
    return `${primerNombre} ${ultimo.toUpperCase()}`;
  }

  const partesSinNivel = SUFIJO_NIVEL_BOT_RE.test(ultimo) ? partes.slice(0, -1) : partes;
  const apellido = partesSinNivel[partesSinNivel.length - 1];
  if (!apellido || partesSinNivel.length < 2) return primerNombre;

  return `${primerNombre} ${apellido.charAt(0).toUpperCase()}`;
};

/**
 * Formatea el nombre compuesto de un equipo para el área de totales:
 *   "william Lopera-carlos Ortega" -> "William L - Carlos O"
 *   "Huracán-Halcón" -> "Huracán - Halcón"
 *
 * @param {unknown} nombreEquipo
 * @param {number} [maxNombre=12]
 * @returns {string}
 */
export const formatearEquipoTotales = (nombreEquipo, maxNombre = 12) => {
  if (nombreEquipo == null) return '';
  const texto = String(nombreEquipo).trim();
  if (!texto) return '';
  return texto
    .split('-')
    .map((parte) => formatearJugadorTotales(parte, maxNombre))
    .filter(Boolean)
    .join(' - ');
};

/**
 * Devuelve el nombre completo normalizado del jugador que inicia la ronda actual (`gameState.starter`).
 * @param {object|null|undefined} gameState
 * @returns {string}
 */
export const obtenerNombreSalidor = (gameState) => {
  if (!gameState || !gameState.starter) return '';
  const jugadores = Array.isArray(gameState.players) ? gameState.players : [];
  const salidor = jugadores.find((j) => j && j.id === gameState.starter);
  if (!salidor || !salidor.name) return '';
  return nombreCamelCase(salidor.name, true);
};
