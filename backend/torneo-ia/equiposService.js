'use strict';

const fs = require('fs');
const path = require('path');

const configTorneoIA = require('./config/torneo_ia_config.json');

const TOTAL_EQUIPOS = Number(configTorneoIA.equiposTotal) || 16;
const JUGADORES_POR_EQUIPO = Number(configTorneoIA.jugadoresPorEquipo) || 2;
const MAX_NOMBRE_JUGADOR = 25;
const MAX_NOMBRE_PAIS = 40;
const GEMINI_TIMEOUT_MS = 15000;
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.6-flash';
const GEMINI_URL_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';

const INITIAL_TEAMS_PATH = path.resolve(__dirname, 'data', 'initial_teams.json');
const FALLBACK_TEAMS_PATH = path.resolve(__dirname, 'data', 'fallback_teams.json');

function normalizarClavePais(texto) {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

function normalizarCodigoPais(codigo, pais, indice) {
  const limpio = String(codigo || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase()
    .slice(0, 4);

  if (limpio.length >= 2) {
    return limpio;
  }

  const desdePais = String(pais || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z]/g, '')
    .toUpperCase()
    .slice(0, 3);

  return desdePais.length >= 2 ? desdePais : `EQ${String(indice + 1).padStart(2, '0')}`;
}

function limpiarTexto(texto, maxLen) {
  return String(texto || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function leerJsonArchivo(rutaArchivo) {
  const contenido = fs.readFileSync(rutaArchivo, 'utf8');
  return JSON.parse(contenido);
}

function cargarEquiposInicialesIA() {
  const data = leerJsonArchivo(INITIAL_TEAMS_PATH);
  return Array.isArray(data.teams) ? data.teams : [];
}

function cargarEquiposFallbackIA() {
  const data = leerJsonArchivo(FALLBACK_TEAMS_PATH);
  return Array.isArray(data.teams) ? data.teams : [];
}

function normalizarEquipo(raw, indice, opciones = {}) {
  if (!raw || typeof raw !== 'object') {
    return null;
  }

  const country = limpiarTexto(raw.country || raw.pais || raw.name, MAX_NOMBRE_PAIS);
  if (!country) {
    return null;
  }

  const code = normalizarCodigoPais(raw.code || raw.id, country, indice);
  const id = normalizarCodigoPais(raw.id || code, country, indice);
  const flag = limpiarTexto(raw.flag || '🏳️', 8) || '🏳️';
  const isHumanTeam = Boolean(opciones.forceHumanTeam ?? raw.isHumanTeam);

  const rawPlayers = Array.isArray(raw.players) ? raw.players : [];
  if (rawPlayers.length < JUGADORES_POR_EQUIPO) {
    return null;
  }

  const players = [];
  for (let i = 0; i < JUGADORES_POR_EQUIPO; i += 1) {
    const jugador = rawPlayers[i];
    const nombreBruto = typeof jugador === 'string' ? jugador : jugador && jugador.name;
    const name = limpiarTexto(nombreBruto, MAX_NOMBRE_JUGADOR);
    if (!name) {
      return null;
    }

    const isHuman = isHumanTeam && i === 0 ? true : Boolean(isHumanTeam && jugador && jugador.isHuman);
    const role = i === 0 ? 'CAPITAN' : 'COMPANERO';
    const playerId = limpiarTexto(jugador && jugador.id, 24) || `${id}_P${i + 1}`;

    players.push({
      id: playerId,
      name,
      isHuman,
      role,
    });
  }

  return {
    id,
    code,
    country,
    flag,
    isHumanTeam,
    players,
  };
}

function validarEsquemaEquiposIA(teams, esperadoTotal = TOTAL_EQUIPOS) {
  const errors = [];

  if (!Array.isArray(teams)) {
    return { valid: false, errors: ['El listado de equipos debe ser un arreglo.'] };
  }

  if (teams.length !== esperadoTotal) {
    errors.push(`Se requieren exactamente ${esperadoTotal} equipos y se recibieron ${teams.length}.`);
  }

  const idsVistos = new Set();
  const paisesVistos = new Set();
  let equiposHumanos = 0;

  const limite = Math.min(teams.length, 64);
  for (let i = 0; i < limite; i += 1) {
    const team = teams[i];
    if (!team || typeof team !== 'object') {
      errors.push(`Equipo en índice ${i} es inválido.`);
      continue;
    }

    if (!team.id || typeof team.id !== 'string') {
      errors.push(`Equipo en índice ${i} no tiene id válido.`);
    } else if (idsVistos.has(team.id)) {
      errors.push(`ID de equipo duplicado: ${team.id}.`);
    } else {
      idsVistos.add(team.id);
    }

    const clavePais = normalizarClavePais(team.country);
    if (!clavePais) {
      errors.push(`Equipo ${team.id || i} no tiene país válido.`);
    } else if (paisesVistos.has(clavePais)) {
      errors.push(`País duplicado: ${team.country}.`);
    } else {
      paisesVistos.add(clavePais);
    }

    if (team.isHumanTeam) {
      equiposHumanos += 1;
    }

    if (!Array.isArray(team.players) || team.players.length !== JUGADORES_POR_EQUIPO) {
      errors.push(`Equipo ${team.id || i} debe tener exactamente ${JUGADORES_POR_EQUIPO} jugadores.`);
      continue;
    }

    for (let j = 0; j < JUGADORES_POR_EQUIPO; j += 1) {
      const player = team.players[j];
      if (!player || typeof player !== 'object' || !limpiarTexto(player.name, MAX_NOMBRE_JUGADOR)) {
        errors.push(`Jugador ${j + 1} inválido en equipo ${team.id || i}.`);
      }
    }
  }

  if (equiposHumanos !== 1) {
    errors.push(`Debe existir exactamente 1 equipo humano (encontrados: ${equiposHumanos}).`);
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

function extraerJsonDeTexto(texto) {
  const limpio = String(texto || '').trim();
  if (!limpio) {
    throw new Error('Respuesta vacía de Gemini.');
  }

  const sinCercas = limpio
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  return JSON.parse(sinCercas);
}

function construirPromptGemini(faltantes, paisesExistentes) {
  const listaExistentes = paisesExistentes.join(', ');
  return [
    `Genera exactamente ${faltantes} selecciones nacionales para un Torneo Mundial de Dominó Bots IA (parejas de 2 jugadores por país).`,
    `NO incluyas ninguno de estos países ya registrados: ${listaExistentes}.`,
    'Prioriza países con tradición en torneos internacionales de dominó (América, Caribe y Europa).',
    'Para cada país asigna exactamente 2 jugadores con nombres y apellidos realistas acordes a su nacionalidad.',
    'Devuelve EXCLUSIVAMENTE un JSON válido con la siguiente estructura exacta:',
    '{',
    '  "teams": [',
    '    {',
    '      "code": "DOM",',
    '      "country": "República Dominicana",',
    '      "flag": "🇩🇴",',
    '      "players": [',
    '        { "name": "Nombre Apellido" },',
    '        { "name": "Nombre Apellido" }',
    '      ]',
    '    }',
    '  ]',
    '}',
  ].join('\n');
}

async function solicitarEquiposGemini(faltantes, paisesExistentes) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return { ok: false, reason: 'GEMINI_API_KEY no configurada.' };
  }

  const cuerpo = {
    contents: [
      {
        role: 'user',
        parts: [{ text: construirPromptGemini(faltantes, paisesExistentes) }],
      },
    ],
    generationConfig: {
      temperature: 0.4,
      maxOutputTokens: 2048,
      responseMimeType: 'application/json',
    },
  };

  const url = `${GEMINI_URL_BASE}${encodeURIComponent(GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cuerpo),
    signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
  });

  if (!resp.ok) {
    let detalle = '';
    try {
      const err = await resp.json();
      detalle = (err.error && err.error.message) || (err.error && err.error.status) || '';
    } catch {
      detalle = resp.statusText || '';
    }
    throw new Error(`HTTP ${resp.status} ${detalle}`.trim());
  }

  const data = await resp.json();
  const texto =
    data.candidates &&
    data.candidates[0] &&
    data.candidates[0].content &&
    data.candidates[0].content.parts &&
    data.candidates[0].content.parts[0] &&
    data.candidates[0].content.parts[0].text;

  const parsed = extraerJsonDeTexto(texto);
  const lista = Array.isArray(parsed) ? parsed : parsed && parsed.teams;
  if (!Array.isArray(lista)) {
    throw new Error('Formato JSON inesperado en respuesta de Gemini (falta arreglo teams).');
  }

  return { ok: true, teams: lista };
}

function agregarEquiposSinDuplicados(destino, candidatos, idsUsados, paisesUsados, limiteTotal) {
  let agregados = 0;
  const maxIter = Math.min(candidatos.length, 64);

  for (let i = 0; i < maxIter; i += 1) {
    if (destino.length >= limiteTotal) {
      break;
    }

    const normalizado = normalizarEquipo(candidatos[i], destino.length, { forceHumanTeam: false });
    if (!normalizado) {
      continue;
    }

    const clavePais = normalizarClavePais(normalizado.country);
    if (paisesUsados.has(clavePais)) {
      continue;
    }

    let idFinal = normalizado.id;
    let sufijo = 2;
    while (idsUsados.has(idFinal) && sufijo <= 20) {
      idFinal = `${normalizado.code.slice(0, 2)}${sufijo}`;
      sufijo += 1;
    }
    if (idsUsados.has(idFinal)) {
      continue;
    }

    normalizado.id = idFinal;
    normalizado.players = normalizado.players.map((player, idx) => ({
      ...player,
      id: `${idFinal}_P${idx + 1}`,
      isHuman: false,
    }));

    idsUsados.add(idFinal);
    paisesUsados.add(clavePais);
    destino.push(normalizado);
    agregados += 1;
  }

  return agregados;
}

async function generarEquiposTorneoIA(opciones = {}) {
  const { nombreHumano = '', usarGemini = true } = opciones;
  const inicialesRaw = cargarEquiposInicialesIA();
  const fallbackRaw = cargarEquiposFallbackIA();

  const equipos = [];
  const idsUsados = new Set();
  const paisesUsados = new Set();

  const maxIniciales = Math.min(inicialesRaw.length, TOTAL_EQUIPOS);
  for (let i = 0; i < maxIniciales; i += 1) {
    if (equipos.length >= TOTAL_EQUIPOS) {
      break;
    }

    const normalizado = normalizarEquipo(inicialesRaw[i], i);
    if (!normalizado) {
      continue;
    }

    if (normalizado.isHumanTeam) {
      const nombreLimpio = limpiarTexto(nombreHumano, MAX_NOMBRE_JUGADOR);
      if (nombreLimpio) {
        normalizado.players[0].name = nombreLimpio;
      }
    }

    const clavePais = normalizarClavePais(normalizado.country);
    if (paisesUsados.has(clavePais) || idsUsados.has(normalizado.id)) {
      continue;
    }

    idsUsados.add(normalizado.id);
    paisesUsados.add(clavePais);
    equipos.push(normalizado);
  }

  const faltantesAntes = TOTAL_EQUIPOS - equipos.length;
  let agregadosGemini = 0;
  let warning = null;

  if (faltantesAntes > 0 && usarGemini) {
    try {
      const paisesExistentes = equipos.map((t) => t.country);
      const respuesta = await solicitarEquiposGemini(faltantesAntes, paisesExistentes);
      if (respuesta.ok) {
        agregadosGemini = agregarEquiposSinDuplicados(
          equipos,
          respuesta.teams,
          idsUsados,
          paisesUsados,
          TOTAL_EQUIPOS
        );
      } else {
        warning = respuesta.reason;
      }
    } catch (err) {
      warning = `Gemini no disponible (${err.message}); se usó respaldo local.`;
    }
  }

  if (equipos.length < TOTAL_EQUIPOS) {
    agregarEquiposSinDuplicados(equipos, fallbackRaw, idsUsados, paisesUsados, TOTAL_EQUIPOS);
  }

  const validacion = validarEsquemaEquiposIA(equipos, TOTAL_EQUIPOS);
  if (!validacion.valid) {
    throw new Error(`No se pudieron ensamblar ${TOTAL_EQUIPOS} equipos válidos: ${validacion.errors.join(' ')}`);
  }

  let source = 'fallback';
  if (agregadosGemini === faltantesAntes && faltantesAntes > 0) {
    source = 'gemini';
  } else if (agregadosGemini > 0) {
    source = 'gemini_parcial';
  }

  return {
    ok: true,
    source,
    model: GEMINI_MODEL,
    warning,
    teams: equipos,
  };
}

module.exports = {
  TOTAL_EQUIPOS,
  JUGADORES_POR_EQUIPO,
  GEMINI_MODEL,
  cargarEquiposInicialesIA,
  cargarEquiposFallbackIA,
  validarEsquemaEquiposIA,
  generarEquiposTorneoIA,
};
