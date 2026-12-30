'use strict';

const crypto = require('crypto');

const configTorneoIA = require('./config/torneo_ia_config.json');
const { TOTAL_EQUIPOS, validarEsquemaEquiposIA } = require('./equiposService');
const { SCHEMA_VERSION, TIPO_TORNEO, guardarSnapshotRondaIA } = require('./persistenciaService');
const {
  CANALES_BOTS,
  VELOCIDAD_BOTS_DEFECTO,
  USAR_SENAL_RAPIDA_DEFECTO,
  normalizarVelocidadBots,
  validarNivelParaCanal,
  formatearEtiquetaNivel,
  formatearNombreOficialNivel,
} = require('../bot-engine/catalogoNivelesBot');
const { resolverUsoSenalRapida } = require('../bot-engine/protocoloSenalRapida');

const META_PUNTOS_PARTIDO = Number(configTorneoIA.puntosMeta) || 100;
const RONDAS_GRUPO = Number(configTorneoIA.rondasGrupo) || 6;
const RONDA_DESEMPATE = Number(configTorneoIA.rondaDesempate) || 7;

const NOMBRES_FASE = {
  1: 'Fase 1 — Grupos',
  2: 'Fase 2 — Semifinales',
  3: 'Fase 3 — Mesa Final',
};

function generarIdTorneoIA() {
  const ts = Date.now().toString(36);
  const rand = crypto.randomBytes(3).toString('hex');
  return `tia_${ts}_${rand}`;
}

function mezclarArreglo(lista) {
  const copia = [...lista];
  for (let i = copia.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = copia[i];
    copia[i] = copia[j];
    copia[j] = tmp;
  }
  return copia;
}

function crearPartido({
  matchId,
  phase,
  groupId,
  round,
  teamAId,
  teamBId,
  isTiebreak = false,
  tiebreakLabel = null,
  tiebreakStage = null,
}) {
  return {
    matchId,
    phase,
    groupId,
    round,
    isTiebreak,
    tiebreakLabel,
    tiebreakStage,
    teamAId,
    teamBId,
    status: 'PENDIENTE',
    executionMode: null,
    scoreA: null,
    scoreB: null,
    winnerTeamId: null,
    playedAt: null,
    gameLog: null,
  };
}

function generarPartidosRoundRobin(phase, groupId, teamIds) {
  const [t0, t1, t2, t3] = teamIds;
  // Doble Round Robin (ida y vuelta = 6 rondas, 12 partidos por grupo):
  // Vuelta 1 (R1-R3): cada pareja juega una vez contra los 3 rivales.
  // Vuelta 2 (R4-R6): repite el orden R1 -> R2 -> R3 invirtiendo localía,
  // garantizando que nunca dos equipos se enfrenten en rondas consecutivas.
  const calendario = [
    // Vuelta 1 (Ida)
    { round: 1, slot: 1, teamAId: t0, teamBId: t1 },
    { round: 1, slot: 2, teamAId: t2, teamBId: t3 },
    { round: 2, slot: 1, teamAId: t0, teamBId: t2 },
    { round: 2, slot: 2, teamAId: t1, teamBId: t3 },
    { round: 3, slot: 1, teamAId: t0, teamBId: t3 },
    { round: 3, slot: 2, teamAId: t1, teamBId: t2 },
    // Vuelta 2 (Vuelta — repite R1, R2, R3)
    { round: 4, slot: 1, teamAId: t1, teamBId: t0 },
    { round: 4, slot: 2, teamAId: t3, teamBId: t2 },
    { round: 5, slot: 1, teamAId: t2, teamBId: t0 },
    { round: 5, slot: 2, teamAId: t3, teamBId: t1 },
    { round: 6, slot: 1, teamAId: t3, teamBId: t0 },
    { round: 6, slot: 2, teamAId: t2, teamBId: t1 },
  ];

  return calendario.map((item) =>
    crearPartido({
      matchId: `F${phase}_${groupId}_R${item.round}_M${item.slot}`,
      phase,
      groupId,
      round: item.round,
      teamAId: item.teamAId,
      teamBId: item.teamBId,
    })
  );
}

function calcularTablaGrupoIA(grupo, phase) {
  const mapa = new Map();
  const ordenBase = new Map();

  for (let i = 0; i < grupo.teamIds.length; i += 1) {
    const tid = grupo.teamIds[i];
    ordenBase.set(tid, i);
    mapa.set(tid, {
      teamId: tid,
      PJ: 0,
      PG: 0,
      PP: 0,
      PF: 0,
      PC: 0,
      DIF: 0,
      zone: 'EN_JUEGO',
    });
  }

  // Las estadísticas oficiales de fase se calculan sobre los partidos regulares del grupo
  const partidos = Array.isArray(grupo.matches) ? grupo.matches : [];
  for (let i = 0; i < partidos.length; i += 1) {
    const m = partidos[i];
    if (!m || m.status !== 'FINALIZADO') {
      continue;
    }
    const statA = mapa.get(m.teamAId);
    const statB = mapa.get(m.teamBId);
    if (!statA || !statB) {
      continue;
    }

    const scoreA = Number(m.scoreA) || 0;
    const scoreB = Number(m.scoreB) || 0;

    statA.PJ += 1;
    statB.PJ += 1;
    statA.PF += scoreA;
    statA.PC += scoreB;
    statB.PF += scoreB;
    statB.PC += scoreA;

    if (m.winnerTeamId === m.teamAId) {
      statA.PG += 1;
      statB.PP += 1;
    } else if (m.winnerTeamId === m.teamBId) {
      statB.PG += 1;
      statA.PP += 1;
    }
  }

  const tabla = Array.from(mapa.values()).map((row) => ({
    ...row,
    DIF: row.PF - row.PC,
  }));

  tabla.sort((a, b) => {
    if (b.PG !== a.PG) return b.PG - a.PG;
    if (b.DIF !== a.DIF) return b.DIF - a.DIF;
    if (b.PF !== a.PF) return b.PF - a.PF;
    return (ordenBase.get(a.teamId) || 0) - (ordenBase.get(b.teamId) || 0);
  });

  // Si el grupo ya está resuelto, ordenar clasificados/campeón en los primeros puestos visibles
  if (grupo.status === 'COMPLETADO') {
    if (phase === 3 && grupo.championTeamId) {
      tabla.sort((a, b) => {
        if (a.teamId === grupo.championTeamId) return -1;
        if (b.teamId === grupo.championTeamId) return 1;
        return 0;
      });
    } else if (Array.isArray(grupo.qualifiedTeamIds) && grupo.qualifiedTeamIds.length > 0) {
      const rankClas = (tid) => {
        const idx = grupo.qualifiedTeamIds.indexOf(tid);
        return idx === -1 ? 99 : idx;
      };
      tabla.sort((a, b) => rankClas(a.teamId) - rankClas(b.teamId));
    }
  }

  for (let i = 0; i < tabla.length; i += 1) {
    const row = tabla[i];
    if (grupo.status === 'COMPLETADO') {
      if (phase === 3) {
        row.zone = row.teamId === grupo.championTeamId ? 'CAMPEON' : 'ELIMINADO';
      } else {
        row.zone = grupo.qualifiedTeamIds.includes(row.teamId) ? 'CLASIFICADO' : 'ELIMINADO';
      }
    } else if (grupo.status === 'DESEMPATE') {
      const enDesempate =
        grupo.tiebreakState && Array.isArray(grupo.tiebreakState.involvedTeamIds)
          ? grupo.tiebreakState.involvedTeamIds.includes(row.teamId)
          : false;
      const yaClasificado = Array.isArray(grupo.qualifiedTeamIds) && grupo.qualifiedTeamIds.includes(row.teamId);
      if (yaClasificado) {
        row.zone = 'CLASIFICADO';
      } else if (enDesempate) {
        row.zone = 'DESEMPATE';
      } else {
        row.zone = 'ELIMINADO';
      }
    } else if (phase === 3) {
      row.zone = i === 0 ? 'CLASIFICADO' : 'EN_JUEGO';
    } else {
      row.zone = i < 2 ? 'CLASIFICADO' : 'EN_JUEGO';
    }
  }

  return tabla;
}

function crearGrupo(phase, groupId, nombreGrupo, teamIds) {
  const grupo = {
    id: groupId,
    name: nombreGrupo,
    teamIds: [...teamIds],
    matches: generarPartidosRoundRobin(phase, groupId, teamIds),
    tiebreakMatches: [],
    tiebreakState: null,
    standings: [],
    qualifiedTeamIds: [],
    championTeamId: null,
    status: 'EN_CURSO',
  };
  grupo.standings = calcularTablaGrupoIA(grupo, phase);
  return grupo;
}

function crearTorneoIA(opciones = {}) {
  const {
    id = generarIdTorneoIA(),
    name = 'Torneo Mundial Bots IA',
    teams = [],
    source = 'fallback',
    model = null,
    warning = null,
    preserveOrder = false,
    nivelBotsVivo = null,
    botLevelVivo = null,
    velocidadBotsVivo = VELOCIDAD_BOTS_DEFECTO,
    usarSenalRapidaVivo = USAR_SENAL_RAPIDA_DEFECTO,
  } = opciones;

  const nivelDefectoVivo = configTorneoIA.nivelVivoPorDefecto || 'N5';
  const nivelSolicitado = nivelBotsVivo !== null && nivelBotsVivo !== undefined
    ? nivelBotsVivo
    : botLevelVivo;
  const validacionNivel = validarNivelParaCanal(
    nivelSolicitado,
    CANALES_BOTS.TORNEO_IA,
    nivelDefectoVivo
  );
  if (!validacionNivel.ok) {
    const err = new Error(validacionNivel.error);
    err.code = validacionNivel.code;
    throw err;
  }
  const nivelBotsVivoNorm = validacionNivel.nivel;
  const botLevelVivoNorm = formatearEtiquetaNivel(nivelBotsVivoNorm);
  const botLevelEtiquetaVivo = formatearNombreOficialNivel(nivelBotsVivoNorm);

  const validacion = validarEsquemaEquiposIA(teams, TOTAL_EQUIPOS);
  if (!validacion.valid) {
    throw new Error(`No se puede crear Torneo Bots IA: ${validacion.errors.join(' ')}`);
  }

  const ordenEquipos = preserveOrder ? [...teams] : mezclarArreglo(teams);
  const nombresGrupos = ['A', 'B', 'C', 'D'];
  const gruposFase1 = nombresGrupos.map((letra, idx) => {
    const slice = ordenEquipos.slice(idx * 4, idx * 4 + 4).map((t) => t.id);
    return crearGrupo(1, letra, `Grupo ${letra}`, slice);
  });

  const ahora = new Date().toISOString();
  return {
    schemaVersion: SCHEMA_VERSION,
    tipoTorneo: TIPO_TORNEO,
    id: String(id).trim(),
    name: String(name || 'Torneo Mundial Bots IA').trim().slice(0, 60),
    createdAt: ahora,
    updatedAt: ahora,
    status: 'ACTIVO',
    currentPhase: 1,
    currentRound: 1,
    meta: {
      tipoTorneo: TIPO_TORNEO,
      source,
      model,
      warning,
      targetPoints: META_PUNTOS_PARTIDO,
      roundsPerGroup: RONDAS_GRUPO,
      tiebreakRound: RONDA_DESEMPATE,
      nivelBotsVivo: nivelBotsVivoNorm,
      botLevelVivo: botLevelVivoNorm,
      botLevelEtiquetaVivo,
      velocidadBotsVivo: normalizarVelocidadBots(velocidadBotsVivo, VELOCIDAD_BOTS_DEFECTO),
      usarSenalRapidaVivo: resolverUsoSenalRapida(nivelBotsVivoNorm, usarSenalRapidaVivo === true),
    },
    teams: teams.map((t) => ({
      ...t,
      players: t.players.map((p) => ({ ...p })),
    })),
    phases: {
      1: {
        phase: 1,
        name: NOMBRES_FASE[1],
        status: 'EN_CURSO',
        groups: gruposFase1,
      },
    },
    championTeamId: null,
    autosaves: [],
  };
}

function crearPartidoDesempate(grupo, phase, teamAId, teamBId, tiebreakStage, tiebreakLabel) {
  const consecutivo = grupo.tiebreakMatches.length + 1;
  const match = crearPartido({
    matchId: `F${phase}_${grupo.id}_TB${consecutivo}`,
    phase,
    groupId: grupo.id,
    round: RONDA_DESEMPATE,
    teamAId,
    teamBId,
    isTiebreak: true,
    tiebreakStage,
    tiebreakLabel,
  });
  grupo.tiebreakMatches.push(match);
  return match;
}

function evaluarDesempatesGrupo(grupo, phase) {
  const tabla = calcularTablaGrupoIA(grupo, phase);
  grupo.standings = tabla;

  const [s0, s1, s2, s3] = tabla;

  // Caso 0: Cuádruple empate en victorias (ej. 3-3-3-3)
  if (s0.PG === s1.PG && s1.PG === s2.PG && s2.PG === s3.PG) {
    grupo.status = 'DESEMPATE';
    grupo.tiebreakState = {
      type: phase === 3 ? 'FINAL_CUADRUPLE_EMPATE' : 'CUADRUPLE_EMPATE',
      involvedTeamIds: [s0.teamId, s1.teamId, s2.teamId, s3.teamId],
      winnerA: null,
      winnerB: null,
    };
    crearPartidoDesempate(
      grupo,
      phase,
      s0.teamId,
      s3.teamId,
      'CUADRUPLE_SEMI_A',
      'Desempate Cuádruple A (1° DIF vs 4° DIF)'
    );
    crearPartidoDesempate(
      grupo,
      phase,
      s1.teamId,
      s2.teamId,
      'CUADRUPLE_SEMI_B',
      'Desempate Cuádruple B (2° DIF vs 3° DIF)'
    );
    grupo.standings = calcularTablaGrupoIA(grupo, phase);
    return;
  }

  // Caso 1: Sin empate en puestos relevantes (ej. 6,4,2,0 o 5,4,2,1)
  if (s0.PG > s1.PG && s1.PG > s2.PG) {
    if (phase === 3) {
      grupo.championTeamId = s0.teamId;
      grupo.qualifiedTeamIds = [s0.teamId];
    } else {
      grupo.qualifiedTeamIds = [s0.teamId, s1.teamId];
    }
    grupo.status = 'COMPLETADO';
    grupo.standings = calcularTablaGrupoIA(grupo, phase);
    return;
  }

  // Caso 2: Doble empate en la cima (ej. 4,4,2,2 o 5,5,1,1)
  if (s0.PG === s1.PG && s1.PG > s2.PG) {
    if (phase === 3) {
      grupo.status = 'DESEMPATE';
      grupo.tiebreakState = {
        type: 'FINAL_DOBLE_EMPATE',
        involvedTeamIds: [s0.teamId, s1.teamId],
      };
      crearPartidoDesempate(grupo, phase, s0.teamId, s1.teamId, 'FINAL_DIRECTA', 'Desempate Gran Final (1° vs 2°)');
      grupo.standings = calcularTablaGrupoIA(grupo, phase);
      return;
    }

    // Fase 1 y Fase 2: ambos clasifican; en Fase 1 si empatan también en DIF, juego extra para fijar 1° vs 2°
    if (phase === 1 && s0.DIF === s1.DIF) {
      grupo.status = 'DESEMPATE';
      grupo.qualifiedTeamIds = [s0.teamId, s1.teamId];
      grupo.tiebreakState = {
        type: 'F1_SEED_EMPATE_TOTAL',
        involvedTeamIds: [s0.teamId, s1.teamId],
      };
      crearPartidoDesempate(
        grupo,
        phase,
        s0.teamId,
        s1.teamId,
        'SEED_1_2',
        'Juego extra por 1° puesto (empate total en PG y DIF)'
      );
      grupo.standings = calcularTablaGrupoIA(grupo, phase);
      return;
    }

    grupo.qualifiedTeamIds = [s0.teamId, s1.teamId];
    grupo.status = 'COMPLETADO';
    grupo.standings = calcularTablaGrupoIA(grupo, phase);
    return;
  }

  // Caso 3: Triple empate en la cima (ej. 4,4,4,0)
  if (s0.PG === s1.PG && s1.PG === s2.PG && s2.PG > s3.PG) {
    grupo.status = 'DESEMPATE';

    if (s0.DIF > s1.DIF) {
      if (phase === 3) {
        grupo.tiebreakState = {
          type: 'FINAL_TRIPLE_CON_LIDER',
          leaderTeamId: s0.teamId,
          involvedTeamIds: [s0.teamId, s1.teamId, s2.teamId],
        };
        crearPartidoDesempate(grupo, phase, s1.teamId, s2.teamId, 'FINAL_TRIPLE_SEMI', 'Semifinal de desempate (Mesa Final)');
      } else {
        grupo.qualifiedTeamIds = [s0.teamId];
        grupo.tiebreakState = {
          type: 'TRIPLE_CIMA_CUP2',
          leaderTeamId: s0.teamId,
          involvedTeamIds: [s1.teamId, s2.teamId],
        };
        crearPartidoDesempate(
          grupo,
          phase,
          s1.teamId,
          s2.teamId,
          'TRIPLE_CIMA_PLAYOFF',
          'Desempate por 2° cupo (triple empate en cima)'
        );
      }
      grupo.standings = calcularTablaGrupoIA(grupo, phase);
      return;
    }

    // Empate total en DIF entre al menos s0 y s1 (o los 3): juego extra sin moneda al aire
    grupo.tiebreakState = {
      type: phase === 3 ? 'FINAL_TRIPLE_EMPATE_DIF' : 'TRIPLE_CIMA_EMPATE_DIF',
      waitingTeamId: s2.teamId,
      involvedTeamIds: [s0.teamId, s1.teamId, s2.teamId],
    };
    crearPartidoDesempate(
      grupo,
      phase,
      s0.teamId,
      s1.teamId,
      'TRIPLE_DIF_R1',
      'Desempate 1 (empate total en PG y DIF)'
    );
    grupo.standings = calcularTablaGrupoIA(grupo, phase);
    return;
  }

  // Caso 4: Líder claro y triple empate por el 2° cupo (ej. 6,2,2,2)
  if (s0.PG > s1.PG && s1.PG === s2.PG && s2.PG === s3.PG) {
    if (phase === 3) {
      grupo.championTeamId = s0.teamId;
      grupo.qualifiedTeamIds = [s0.teamId];
      grupo.status = 'COMPLETADO';
      grupo.standings = calcularTablaGrupoIA(grupo, phase);
      return;
    }

    grupo.status = 'DESEMPATE';
    grupo.qualifiedTeamIds = [s0.teamId];

    if (s2.DIF > s3.DIF) {
      grupo.tiebreakState = {
        type: 'TRIPLE_CUP2_DIRECTO',
        leaderTeamId: s0.teamId,
        involvedTeamIds: [s1.teamId, s2.teamId],
      };
      crearPartidoDesempate(grupo, phase, s1.teamId, s2.teamId, 'CUP2_FINAL', 'Desempate por 2° cupo (2 mejores DIF)');
      grupo.standings = calcularTablaGrupoIA(grupo, phase);
      return;
    }

    if (s1.DIF > s2.DIF) {
      grupo.tiebreakState = {
        type: 'TRIPLE_CUP2_EMPATE_2_3',
        leaderTeamId: s0.teamId,
        waitingTeamId: s1.teamId,
        involvedTeamIds: [s1.teamId, s2.teamId, s3.teamId],
      };
      crearPartidoDesempate(
        grupo,
        phase,
        s2.teamId,
        s3.teamId,
        'CUP2_PRE',
        'Preliminar de desempate por 2° cupo (empate en DIF)'
      );
      grupo.standings = calcularTablaGrupoIA(grupo, phase);
      return;
    }

    grupo.tiebreakState = {
      type: 'TRIPLE_CUP2_EMPATE_TODOS',
      leaderTeamId: s0.teamId,
      waitingTeamId: s3.teamId,
      involvedTeamIds: [s1.teamId, s2.teamId, s3.teamId],
    };
    crearPartidoDesempate(
      grupo,
      phase,
      s1.teamId,
      s2.teamId,
      'CUP2_ALL_R1',
      'Preliminar de desempate por 2° cupo (triple empate en DIF)'
    );
    grupo.standings = calcularTablaGrupoIA(grupo, phase);
    return;
  }

  // Caso 5: Líder claro (1°) y doble empate por el 2° cupo (ej. 5,3,3,1 o 4,3,3,2)
  if (s0.PG > s1.PG && s1.PG === s2.PG && s2.PG > s3.PG) {
    if (phase === 3) {
      grupo.championTeamId = s0.teamId;
      grupo.qualifiedTeamIds = [s0.teamId];
      grupo.status = 'COMPLETADO';
      grupo.standings = calcularTablaGrupoIA(grupo, phase);
      return;
    }

    grupo.status = 'DESEMPATE';
    grupo.qualifiedTeamIds = [s0.teamId];
    grupo.tiebreakState = {
      type: 'DOBLE_EMPATE_CUP2',
      leaderTeamId: s0.teamId,
      involvedTeamIds: [s1.teamId, s2.teamId],
    };
    crearPartidoDesempate(
      grupo,
      phase,
      s1.teamId,
      s2.teamId,
      'CUP2_FINAL',
      'Desempate por 2° cupo (doble empate en PG)'
    );
    grupo.standings = calcularTablaGrupoIA(grupo, phase);
    return;
  }

  // Respaldo defensivo para cualquier otro escenario
  if (phase === 3) {
    grupo.championTeamId = s0.teamId;
    grupo.qualifiedTeamIds = [s0.teamId];
    grupo.status = 'COMPLETADO';
  } else {
    grupo.qualifiedTeamIds = [s0.teamId, s1.teamId];
    grupo.status = 'COMPLETADO';
  }
  grupo.standings = calcularTablaGrupoIA(grupo, phase);
}

function verificarYAplicarDesempatesIA(fase) {
  if (!fase || !Array.isArray(fase.groups)) {
    return false;
  }

  for (let g = 0; g < fase.groups.length; g += 1) {
    evaluarDesempatesGrupo(fase.groups[g], fase.phase);
  }

  return fase.groups.some((g) => g.status === 'DESEMPATE');
}

function resolverAvanceDesempateGrupo(grupo, phase, partidoRecienTerminado) {
  const st = grupo.tiebreakState;
  if (!st) {
    return;
  }

  const ganador = partidoRecienTerminado.winnerTeamId;
  const perdedor =
    ganador === partidoRecienTerminado.teamAId
      ? partidoRecienTerminado.teamBId
      : partidoRecienTerminado.teamAId;
  const stage = partidoRecienTerminado.tiebreakStage;

  if (stage === 'FINAL_DIRECTA' || stage === 'GRAN_FINAL') {
    grupo.championTeamId = ganador;
    grupo.qualifiedTeamIds = [ganador];
    grupo.status = 'COMPLETADO';
    grupo.tiebreakState = null;
    grupo.standings = calcularTablaGrupoIA(grupo, phase);
    return;
  }

  if (stage === 'CUADRUPLE_SEMI_A' || stage === 'CUADRUPLE_SEMI_B') {
    if (stage === 'CUADRUPLE_SEMI_A') st.winnerA = ganador;
    if (stage === 'CUADRUPLE_SEMI_B') st.winnerB = ganador;

    if (st.winnerA && st.winnerB) {
      if (phase === 3) {
        crearPartidoDesempate(
          grupo,
          phase,
          st.winnerA,
          st.winnerB,
          'GRAN_FINAL',
          'Gran Final — Desempate Cuádruple (Mesa Final)'
        );
      } else {
        grupo.qualifiedTeamIds = [st.winnerA, st.winnerB];
        grupo.status = 'COMPLETADO';
        grupo.tiebreakState = null;
      }
    }
    grupo.standings = calcularTablaGrupoIA(grupo, phase);
    return;
  }

  if (stage === 'SEED_1_2') {
    grupo.qualifiedTeamIds = [ganador, perdedor];
    grupo.status = 'COMPLETADO';
    grupo.tiebreakState = null;
    grupo.standings = calcularTablaGrupoIA(grupo, phase);
    return;
  }

  if (stage === 'TRIPLE_CIMA_PLAYOFF' || stage === 'CUP2_FINAL' || stage === 'CUP2_ALL_R2' || stage === 'TRIPLE_DIF_R2') {
    const primero = grupo.qualifiedTeamIds[0] || st.leaderTeamId;
    grupo.qualifiedTeamIds = [primero, ganador];
    grupo.status = 'COMPLETADO';
    grupo.tiebreakState = null;
    grupo.standings = calcularTablaGrupoIA(grupo, phase);
    return;
  }

  if (stage === 'FINAL_TRIPLE_SEMI') {
    crearPartidoDesempate(
      grupo,
      phase,
      st.leaderTeamId,
      ganador,
      'GRAN_FINAL',
      'Gran Final — Definición del Campeón'
    );
    grupo.standings = calcularTablaGrupoIA(grupo, phase);
    return;
  }

  if (stage === 'TRIPLE_DIF_R1') {
    if (phase === 3) {
      st.leaderTeamId = ganador;
      crearPartidoDesempate(
        grupo,
        phase,
        perdedor,
        st.waitingTeamId,
        'FINAL_TRIPLE_SEMI',
        'Semifinal de desempate (Mesa Final)'
      );
    } else {
      grupo.qualifiedTeamIds = [ganador];
      st.leaderTeamId = ganador;
      crearPartidoDesempate(
        grupo,
        phase,
        perdedor,
        st.waitingTeamId,
        'TRIPLE_DIF_R2',
        'Desempate 2 por el 2° cupo'
      );
    }
    grupo.standings = calcularTablaGrupoIA(grupo, phase);
    return;
  }

  if (stage === 'CUP2_PRE') {
    crearPartidoDesempate(
      grupo,
      phase,
      st.waitingTeamId,
      ganador,
      'CUP2_FINAL',
      'Desempate definitivo por 2° cupo'
    );
    grupo.standings = calcularTablaGrupoIA(grupo, phase);
    return;
  }

  if (stage === 'CUP2_ALL_R1') {
    crearPartidoDesempate(
      grupo,
      phase,
      ganador,
      st.waitingTeamId,
      'CUP2_ALL_R2',
      'Desempate definitivo por 2° cupo'
    );
    grupo.standings = calcularTablaGrupoIA(grupo, phase);
  }
}

function buscarPartidoEnTorneoIA(torneo, matchId) {
  const claves = Object.keys((torneo && torneo.phases) || {}).slice(0, 6);
  for (let f = 0; f < claves.length; f += 1) {
    const fase = torneo.phases[claves[f]];
    if (!fase || !Array.isArray(fase.groups)) continue;

    for (let g = 0; g < fase.groups.length; g += 1) {
      const grupo = fase.groups[g];
      const regulares = Array.isArray(grupo.matches) ? grupo.matches : [];
      for (let m = 0; m < regulares.length; m += 1) {
        if (regulares[m].matchId === matchId) {
          return { phase: fase.phase, fase, grupo, match: regulares[m] };
        }
      }

      const extras = Array.isArray(grupo.tiebreakMatches) ? grupo.tiebreakMatches : [];
      for (let m = 0; m < extras.length; m += 1) {
        if (extras[m].matchId === matchId) {
          return { phase: fase.phase, fase, grupo, match: extras[m] };
        }
      }
    }
  }
  return null;
}

function puedeEjecutarPartidoIA(torneo, matchId) {
  if (!torneo || torneo.status !== 'ACTIVO') {
    return { ok: false, reason: 'El torneo ya ha finalizado.' };
  }

  const hallado = buscarPartidoEnTorneoIA(torneo, matchId);
  if (!hallado) {
    return { ok: false, reason: `Partido no encontrado: ${matchId}.` };
  }

  const { phase, match } = hallado;
  if (phase !== torneo.currentPhase) {
    return {
      ok: false,
      reason: `El partido pertenece a la Fase ${phase}; la fase activa es la Fase ${torneo.currentPhase}.`,
    };
  }

  if (match.status === 'FINALIZADO') {
    return { ok: false, reason: 'Este partido ya fue finalizado.' };
  }

  if (match.round !== torneo.currentRound) {
    return {
      ok: false,
      reason: `La Ronda ${match.round} está bloqueada hasta completar todos los partidos de la Ronda ${torneo.currentRound}.`,
    };
  }

  return { ok: true, ...hallado };
}

function crearSiguienteFaseSiCorresponde(torneo) {
  const faseActual = torneo.phases[torneo.currentPhase];
  const todosCompletos = faseActual.groups.every((g) => g.status === 'COMPLETADO');
  if (!todosCompletos) {
    return false;
  }

  faseActual.status = 'COMPLETADO';

  if (torneo.currentPhase === 1) {
    const porId = new Map(faseActual.groups.map((g) => [g.id, g]));
    const gA = porId.get('A');
    const gB = porId.get('B');
    const gC = porId.get('C');
    const gD = porId.get('D');

    // Cruces fijos aprobados: E = [1°A, 2°B, 1°C, 2°D] y F = [2°A, 1°B, 2°C, 1°D]
    const equiposE = [gA.qualifiedTeamIds[0], gB.qualifiedTeamIds[1], gC.qualifiedTeamIds[0], gD.qualifiedTeamIds[1]];
    const equiposF = [gA.qualifiedTeamIds[1], gB.qualifiedTeamIds[0], gC.qualifiedTeamIds[1], gD.qualifiedTeamIds[0]];

    torneo.phases[2] = {
      phase: 2,
      name: NOMBRES_FASE[2],
      status: 'EN_CURSO',
      groups: [
        crearGrupo(2, 'E', 'Grupo E', equiposE),
        crearGrupo(2, 'F', 'Grupo F', equiposF),
      ],
    };
    torneo.currentPhase = 2;
    torneo.currentRound = 1;
    return true;
  }

  if (torneo.currentPhase === 2) {
    const porId = new Map(faseActual.groups.map((g) => [g.id, g]));
    const gE = porId.get('E');
    const gF = porId.get('F');

    const finalistas = [
      gE.qualifiedTeamIds[0],
      gE.qualifiedTeamIds[1],
      gF.qualifiedTeamIds[0],
      gF.qualifiedTeamIds[1],
    ];

    torneo.phases[3] = {
      phase: 3,
      name: NOMBRES_FASE[3],
      status: 'EN_CURSO',
      groups: [crearGrupo(3, 'FINAL', 'Mesa Final', finalistas)],
    };
    torneo.currentPhase = 3;
    torneo.currentRound = 1;
    return true;
  }

  if (torneo.currentPhase === 3) {
    const mesaFinal = faseActual.groups[0];
    torneo.championTeamId = mesaFinal.championTeamId;
    torneo.status = 'FINALIZADO';
    return true;
  }

  return false;
}

function guardarAutoguardadoSeguroIA(torneo, faseGuardada, rondaGuardada) {
  const resultado = guardarSnapshotRondaIA(torneo, {
    nombreTorneo: torneo.name,
    torneoId: torneo.id,
    fase: faseGuardada,
    ronda: rondaGuardada,
  });

  torneo.autosaves.push({
    phase: faseGuardada,
    round: rondaGuardada,
    fileName: resultado.fileName,
    sizeBytes: resultado.sizeBytes,
    savedAt: resultado.savedAt,
  });

  return resultado;
}

function avanzarRondaOFaseIA(torneo, opciones = {}) {
  const { autoSave = true, isTiebreak = null } = opciones;
  const fase = torneo && torneo.phases && torneo.phases[torneo.currentPhase];
  if (!fase) {
    return { roundCompleted: false, phaseAdvanced: false, autosave: null };
  }

  const faseAntes = torneo.currentPhase;
  const rondaAntes = torneo.currentRound;
  const rondasGrupo = (torneo.meta && torneo.meta.roundsPerGroup) || RONDAS_GRUPO;
  const rondaDesempate = (torneo.meta && torneo.meta.tiebreakRound) || (rondasGrupo + 1);
  const esRondaDesempate = isTiebreak !== null ? Boolean(isTiebreak) : rondaAntes === rondaDesempate;

  let roundCompleted = false;
  let phaseAdvanced = false;
  let autosaveResult = null;

  if (esRondaDesempate) {
    const hayDesempatesPendientes = fase.groups.some((g) =>
      g.tiebreakMatches.some((tm) => tm.status !== 'FINALIZADO')
    );

    if (!hayDesempatesPendientes) {
      roundCompleted = true;
      phaseAdvanced = crearSiguienteFaseSiCorresponde(torneo);
      if (autoSave) {
        autosaveResult = guardarAutoguardadoSeguroIA(torneo, faseAntes, rondaAntes);
      }
    }
  } else {
    let pendientesRonda = 0;
    for (let g = 0; g < fase.groups.length; g += 1) {
      const grp = fase.groups[g];
      for (let m = 0; m < grp.matches.length; m += 1) {
        const partido = grp.matches[m];
        if (partido.round === torneo.currentRound && partido.status !== 'FINALIZADO') {
          pendientesRonda += 1;
        }
      }
    }

    if (pendientesRonda === 0) {
      roundCompleted = true;

      if (torneo.currentRound < rondasGrupo) {
        // Autoguardado obligatorio al cerrar la ronda antes de desbloquear la siguiente
        if (autoSave) {
          autosaveResult = guardarAutoguardadoSeguroIA(torneo, faseAntes, rondaAntes);
        }
        torneo.currentRound += 1;
      } else {
        const requiereDesempate = verificarYAplicarDesempatesIA(fase);
        if (requiereDesempate) {
          torneo.currentRound = rondaDesempate;
        } else {
          phaseAdvanced = crearSiguienteFaseSiCorresponde(torneo);
        }

        if (autoSave) {
          autosaveResult = guardarAutoguardadoSeguroIA(torneo, faseAntes, rondaAntes);
        }
      }
    }
  }

  return {
    roundCompleted,
    phaseAdvanced,
    autosave: autosaveResult,
  };
}

function registrarResultadoPartidoIA(torneo, resultado, opciones = {}) {
  const { autoSave = true } = opciones;
  const {
    matchId,
    winnerTeamId,
    scoreA,
    scoreB,
    executionMode = 'BOTS_HEADLESS',
    gameLog = null,
  } = resultado || {};

  const permiso = puedeEjecutarPartidoIA(torneo, matchId);
  if (!permiso.ok) {
    throw new Error(permiso.reason);
  }

  const { fase, grupo, match } = permiso;

  if (winnerTeamId !== match.teamAId && winnerTeamId !== match.teamBId) {
    throw new Error(`winnerTeamId inválido (${winnerTeamId}) para el partido ${matchId}.`);
  }

  const numA = Number(scoreA);
  const numB = Number(scoreB);
  if (!Number.isFinite(numA) || !Number.isFinite(numB) || numA < 0 || numB < 0) {
    throw new Error(`Marcador inválido (${scoreA} - ${scoreB}) para el partido ${matchId}.`);
  }

  match.status = 'FINALIZADO';
  match.executionMode = executionMode;
  match.scoreA = numA;
  match.scoreB = numB;
  match.winnerTeamId = winnerTeamId;
  match.playedAt = new Date().toISOString();
  match.gameLog = gameLog || null;

  grupo.standings = calcularTablaGrupoIA(grupo, fase.phase);
  torneo.updatedAt = new Date().toISOString();

  if (match.isTiebreak) {
    resolverAvanceDesempateGrupo(grupo, fase.phase, match);
  }

  const avance = avanzarRondaOFaseIA(torneo, {
    autoSave,
    isTiebreak: match.isTiebreak,
  });

  torneo.updatedAt = new Date().toISOString();

  return {
    ok: true,
    matchId,
    roundCompleted: avance.roundCompleted,
    phaseAdvanced: avance.phaseAdvanced,
    autosave: avance.autosave,
    currentPhase: torneo.currentPhase,
    currentRound: torneo.currentRound,
    status: torneo.status,
    championTeamId: torneo.championTeamId,
  };
}

function obtenerPartidosRondaActualIA(torneo, filtros = {}) {
  if (!torneo || torneo.status !== 'ACTIVO') {
    return [];
  }

  const fase = torneo.phases && torneo.phases[torneo.currentPhase];
  if (!fase || !Array.isArray(fase.groups)) {
    return [];
  }

  const { groupId = null, matchId = null, soloPendientes = false, soloBots = false } = filtros;
  const equipoHumano = torneo.teams.find((t) => t.isHumanTeam);
  const idHumano = equipoHumano ? equipoHumano.id : null;
  const rondasGrupo = (torneo.meta && torneo.meta.roundsPerGroup) || RONDAS_GRUPO;
  const rondaDesempate = (torneo.meta && torneo.meta.tiebreakRound) || (rondasGrupo + 1);

  const salida = [];
  for (let g = 0; g < fase.groups.length; g += 1) {
    const grp = fase.groups[g];
    if (groupId && grp.id !== groupId) continue;

    const lista = torneo.currentRound === rondaDesempate ? grp.tiebreakMatches : grp.matches;
    for (let m = 0; m < lista.length; m += 1) {
      const partido = lista[m];
      if (partido.round !== torneo.currentRound) continue;
      if (matchId && partido.matchId !== matchId) continue;
      if (soloPendientes && partido.status === 'FINALIZADO') continue;
      if (soloBots && idHumano && (partido.teamAId === idHumano || partido.teamBId === idHumano)) {
        continue;
      }
      salida.push(partido);
    }
  }

  return salida;
}

function obtenerResumenGrupoIA(torneo, phaseNum, groupId) {
  const fase = torneo && torneo.phases && torneo.phases[phaseNum];
  if (!fase) return null;

  const grupo = fase.groups.find((g) => g.id === groupId);
  if (!grupo) return null;

  const equiposMap = new Map(torneo.teams.map((t) => [t.id, t]));
  const totalRondas = (torneo.meta && torneo.meta.roundsPerGroup) || RONDAS_GRUPO;
  const rondas = {};
  for (let r = 1; r <= totalRondas; r += 1) {
    rondas[r] = [];
  }

  for (let i = 0; i < grupo.matches.length; i += 1) {
    const m = grupo.matches[i];
    if (rondas[m.round]) {
      rondas[m.round].push({
        ...m,
        teamA: equiposMap.get(m.teamAId) || null,
        teamB: equiposMap.get(m.teamBId) || null,
        hasReplay: Boolean(m.gameLog && Array.isArray(m.gameLog.rounds) && m.gameLog.rounds.length > 0),
      });
    }
  }

  const desempates = (grupo.tiebreakMatches || []).map((m) => ({
    ...m,
    teamA: equiposMap.get(m.teamAId) || null,
    teamB: equiposMap.get(m.teamBId) || null,
    hasReplay: Boolean(m.gameLog && Array.isArray(m.gameLog.rounds) && m.gameLog.rounds.length > 0),
  }));

  return {
    phase: phaseNum,
    phaseName: fase.name,
    groupId: grupo.id,
    groupName: grupo.name,
    status: grupo.status,
    qualifiedTeamIds: grupo.qualifiedTeamIds,
    championTeamId: grupo.championTeamId,
    standings: grupo.standings.map((row) => ({
      ...row,
      team: equiposMap.get(row.teamId) || null,
    })),
    rondas,
    desempates,
  };
}

function obtenerHistorialEquipoIA(torneo, teamId) {
  if (!torneo) return null;
  const equipo = torneo.teams.find((t) => t.id === teamId);
  if (!equipo) return null;

  const equiposMap = new Map(torneo.teams.map((t) => [t.id, t]));
  const stats = { PJ: 0, PG: 0, PP: 0, PF: 0, PC: 0, DIF: 0 };
  const historial = [];

  const claves = Object.keys(torneo.phases || {}).sort((a, b) => Number(a) - Number(b));
  for (let f = 0; f < claves.length; f += 1) {
    const fase = torneo.phases[claves[f]];
    for (let g = 0; g < fase.groups.length; g += 1) {
      const grp = fase.groups[g];
      const todos = [...(grp.matches || []), ...(grp.tiebreakMatches || [])];

      for (let m = 0; m < todos.length; m += 1) {
        const partido = todos[m];
        if (partido.teamAId !== teamId && partido.teamBId !== teamId) continue;

        const esA = partido.teamAId === teamId;
        const rivalId = esA ? partido.teamBId : partido.teamAId;
        const puntosFavor = esA ? partido.scoreA : partido.scoreB;
        const puntosContra = esA ? partido.scoreB : partido.scoreA;

        if (partido.status === 'FINALIZADO') {
          stats.PJ += 1;
          stats.PF += Number(puntosFavor) || 0;
          stats.PC += Number(puntosContra) || 0;
          if (partido.winnerTeamId === teamId) {
            stats.PG += 1;
          } else {
            stats.PP += 1;
          }
        }

        historial.push({
          matchId: partido.matchId,
          phase: fase.phase,
          phaseName: fase.name,
          groupId: grp.id,
          groupName: grp.name,
          round: partido.round,
          isTiebreak: partido.isTiebreak,
          tiebreakLabel: partido.tiebreakLabel,
          status: partido.status,
          executionMode: partido.executionMode,
          rival: equiposMap.get(rivalId) || null,
          puntosFavor,
          puntosContra,
          gano: partido.status === 'FINALIZADO' ? partido.winnerTeamId === teamId : null,
          playedAt: partido.playedAt,
          hasReplay: Boolean(partido.gameLog && Array.isArray(partido.gameLog.rounds) && partido.gameLog.rounds.length > 0),
        });
      }
    }
  }

  stats.DIF = stats.PF - stats.PC;

  return {
    team: equipo,
    stats,
    historial,
  };
}

module.exports = {
  META_PUNTOS_PARTIDO,
  RONDAS_GRUPO,
  RONDA_DESEMPATE,
  TIPO_TORNEO,
  NOMBRES_FASE,
  crearTorneoIA,
  calcularTablaGrupoIA,
  buscarPartidoEnTorneoIA,
  puedeEjecutarPartidoIA,
  verificarYAplicarDesempatesIA,
  avanzarRondaOFaseIA,
  registrarResultadoPartidoIA,
  obtenerPartidosRondaActualIA,
  obtenerResumenGrupoIA,
  obtenerHistorialEquipoIA,
};
