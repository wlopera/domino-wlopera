'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const configTorneoIA = require('../torneo-ia/config/torneo_ia_config.json');
const { generarEquiposTorneoIA, validarEsquemaEquiposIA } = require('../torneo-ia/equiposService');
const {
  TIPO_TORNEO,
  TORNEOS_IA_SAVES_DIR,
  validarSnapshotTorneoIA,
  guardarSnapshotRondaIA,
  listarSavesIA,
  limpiarSavesIA,
} = require('../torneo-ia/persistenciaService');
const {
  META_PUNTOS_PARTIDO,
  RONDAS_GRUPO,
  RONDA_DESEMPATE,
  crearTorneoIA,
  puedeEjecutarPartidoIA,
  registrarResultadoPartidoIA,
  obtenerPartidosRondaActualIA,
  obtenerResumenGrupoIA,
  obtenerHistorialEquipoIA,
} = require('../torneo-ia/torneoEngine');
const {
  simularPartidoHeadlessIA,
  simularLoteSecuencialIA,
} = require('../torneo-ia/runnerHeadlessIA');
const {
  obtenerConfigModoIA,
  calcularRitmoJugadaMs,
  calcularDemoraRestanteMs,
  crearSesionTorneoIA,
} = require('../torneo-ia/sesionTorneoIA');
const { crearBotDecisionService } = require('../bot-engine/botDecisionService');

async function crearTorneoBaseIA(nombre = 'Torneo Bots IA Test') {
  const eq = await generarEquiposTorneoIA({ nombreHumano: 'William', usarGemini: false });
  return crearTorneoIA({
    name: nombre,
    teams: eq.teams,
    source: eq.source,
    preserveOrder: true,
  });
}

function jugarRondaDeterminista(torneo, resolverResultado, autoSave = false) {
  const partidos = obtenerPartidosRondaActualIA(torneo, { soloPendientes: true });
  let ultimo = null;
  for (let i = 0; i < partidos.length; i += 1) {
    const p = partidos[i];
    const res = resolverResultado(p);
    ultimo = registrarResultadoPartidoIA(
      torneo,
      {
        matchId: p.matchId,
        winnerTeamId: res.winnerTeamId,
        scoreA: res.scoreA,
        scoreB: res.scoreB,
        executionMode: 'BOTS_HEADLESS',
      },
      { autoSave }
    );
  }
  return ultimo;
}

function clavePareja(a, b) {
  return [a, b].sort().join('__');
}

async function testConfiguracionYEquiposIA() {
  assert.strictEqual(configTorneoIA.tipoTorneo, 'BOTS_AVANZADOS');
  assert.strictEqual(TIPO_TORNEO, 'BOTS_AVANZADOS');
  assert.strictEqual(configTorneoIA.puntosMeta, 100);
  assert.strictEqual(META_PUNTOS_PARTIDO, 100);
  assert.strictEqual(RONDAS_GRUPO, 6);
  assert.strictEqual(RONDA_DESEMPATE, 7);

  // Matriz de ejecución diferenciada
  assert.strictEqual(configTorneoIA.modos.BOTS_HEADLESS.botLevel, 'N1');
  assert.strictEqual(configTorneoIA.modos.BOTS_HEADLESS.geminiMaxLlamadasPorMano, 0);
  assert.strictEqual(configTorneoIA.modos.BOTS_HEADLESS.delayJugadaMinMs, 0);

  assert.strictEqual(configTorneoIA.nivelVivoPorDefecto, 'N5');
  assert.deepStrictEqual(configTorneoIA.nivelesPermitidosVivo, ['N1', 'N2', 'N3', 'N4', 'N5', 'N6']);
  assert.deepStrictEqual(configTorneoIA.nivelesBloqueados, ['N7']);

  assert.strictEqual(configTorneoIA.modos.BOTS_VISIBLE.botLevel, 'N5');
  assert.strictEqual(configTorneoIA.modos.BOTS_VISIBLE.geminiMaxLlamadasPorMano, 0);
  assert.strictEqual(configTorneoIA.modos.BOTS_VISIBLE.delayJugadaMinMs, 4000);
  assert.strictEqual(configTorneoIA.modos.BOTS_VISIBLE.delayJugadaMaxMs, 5000);
  assert.strictEqual(configTorneoIA.modos.BOTS_VISIBLE.delayPaseMs, 3000);

  assert.strictEqual(configTorneoIA.modos.HUMAN_VS_BOTS.botLevel, 'N5');
  assert.strictEqual(configTorneoIA.modos.HUMAN_VS_BOTS.geminiMaxLlamadasPorMano, 21);
  assert.strictEqual(configTorneoIA.modos.HUMAN_VS_BOTS.delayJugadaMinMs, 6000);
  assert.strictEqual(configTorneoIA.modos.HUMAN_VS_BOTS.delayJugadaMaxMs, 8000);
  assert.strictEqual(configTorneoIA.modos.HUMAN_VS_BOTS.delayPaseMs, 4000);

  assert.strictEqual(configTorneoIA.guardiasHeadless.maxRebarajadosPorMano, 10);
  assert.strictEqual(configTorneoIA.guardiasHeadless.maxJugadasPorMano, 60);
  assert.strictEqual(configTorneoIA.guardiasHeadless.maxManosPorPartido, 40);

  const eq = await generarEquiposTorneoIA({ nombreHumano: 'William', usarGemini: false });
  assert.strictEqual(eq.ok, true);
  assert.strictEqual(eq.source, 'fallback');
  assert.strictEqual(eq.teams.length, 16);
  const validacion = validarEsquemaEquiposIA(eq.teams, 16);
  assert.strictEqual(validacion.valid, true);
  assert.strictEqual(eq.teams[0].id, 'VEN');
  assert.strictEqual(eq.teams[0].isHumanTeam, true);
  assert.strictEqual(eq.teams[0].players[0].isHuman, true);
  assert.strictEqual(eq.teams[0].players[1].isHuman, false);
}

async function testCalendario6RondasBloqueoYFlujoCompleto() {
  const torneo = await crearTorneoBaseIA('Copa Bots IA Completa');
  assert.strictEqual(torneo.tipoTorneo, 'BOTS_AVANZADOS');
  assert.strictEqual(torneo.currentPhase, 1);
  assert.strictEqual(torneo.currentRound, 1);
  assert.strictEqual(torneo.phases[1].groups.length, 4);

  // Verificar por cada grupo: 12 partidos (6 rondas), 6 pares únicos x2 y sin cruces consecutivos
  for (const grp of torneo.phases[1].groups) {
    assert.strictEqual(grp.matches.length, 12);
    const conteoParejas = new Map();
    let paresRondaAnterior = new Set();

    for (let r = 1; r <= 6; r += 1) {
      const enRonda = grp.matches.filter((m) => m.round === r);
      assert.strictEqual(enRonda.length, 2, `Grupo ${grp.id} ronda ${r} debe tener 2 partidos`);
      const paresRondaActual = new Set();

      for (const m of enRonda) {
        const k = clavePareja(m.teamAId, m.teamBId);
        assert.strictEqual(
          paresRondaAnterior.has(k),
          false,
          `Grupo ${grp.id} repitió enfrentamiento consecutivo en ronda ${r}: ${k}`
        );
        paresRondaActual.add(k);
        conteoParejas.set(k, (conteoParejas.get(k) || 0) + 1);
      }
      paresRondaAnterior = paresRondaActual;
    }

    assert.strictEqual(conteoParejas.size, 6);
    for (const [, veces] of conteoParejas.entries()) {
      assert.strictEqual(veces, 2);
    }
  }

  // Bloqueo estricto: Ronda 2 bloqueada mientras Ronda 1 está pendiente
  const permisoR2 = puedeEjecutarPartidoIA(torneo, 'F1_A_R2_M1');
  assert.strictEqual(permisoR2.ok, false, 'Ronda 2 debe estar bloqueada mientras Ronda 1 no termina');

  const ganarPorJerarquia = (p) => {
    const grp = torneo.phases[torneo.currentPhase].groups.find((g) => g.id === p.groupId);
    const idxA = grp.teamIds.indexOf(p.teamAId);
    const idxB = grp.teamIds.indexOf(p.teamBId);
    return idxA < idxB
      ? { winnerTeamId: p.teamAId, scoreA: 105, scoreB: 40 }
      : { winnerTeamId: p.teamBId, scoreA: 40, scoreB: 105 };
  };

  // Jugar R1 con autoguardado real en backend/torneos_ia_saves/
  const r1 = jugarRondaDeterminista(torneo, ganarPorJerarquia, true);
  assert.strictEqual(r1.roundCompleted, true);
  assert.strictEqual(torneo.currentRound, 2);
  assert.strictEqual(torneo.autosaves.length, 1);
  assert.ok(torneo.autosaves[0].fileName.startsWith('torneo_ia_'));
  assert.ok(torneo.autosaves[0].fileName.endsWith('_fase1_ronda1_completa.json'));

  for (let r = 2; r <= 5; r += 1) {
    jugarRondaDeterminista(torneo, ganarPorJerarquia, false);
    assert.strictEqual(torneo.currentRound, r + 1);
  }
  const r6 = jugarRondaDeterminista(torneo, ganarPorJerarquia, false);
  assert.strictEqual(r6.phaseAdvanced, true);
  assert.strictEqual(torneo.currentPhase, 2);
  assert.strictEqual(torneo.currentRound, 1);

  // Cruces exactos Fase 1 -> Fase 2: E = [1°A, 2°B, 1°C, 2°D], F = [2°A, 1°B, 2°C, 1°D]
  const [gA, gB, gC, gD] = torneo.phases[1].groups;
  const [gE, gF] = torneo.phases[2].groups;
  assert.deepStrictEqual(gE.teamIds, [
    gA.qualifiedTeamIds[0],
    gB.qualifiedTeamIds[1],
    gC.qualifiedTeamIds[0],
    gD.qualifiedTeamIds[1],
  ]);
  assert.deepStrictEqual(gF.teamIds, [
    gA.qualifiedTeamIds[1],
    gB.qualifiedTeamIds[0],
    gC.qualifiedTeamIds[1],
    gD.qualifiedTeamIds[0],
  ]);

  // Fase 2 (6 rondas) -> Fase 3 (Mesa Final)
  for (let r = 1; r <= 6; r += 1) {
    jugarRondaDeterminista(torneo, ganarPorJerarquia, false);
  }
  assert.strictEqual(torneo.currentPhase, 3);
  assert.strictEqual(torneo.phases[3].groups.length, 1);

  // Mesa Final (6 rondas) -> Campeón
  for (let r = 1; r <= 6; r += 1) {
    jugarRondaDeterminista(torneo, ganarPorJerarquia, false);
  }
  assert.strictEqual(torneo.status, 'FINALIZADO');
  assert.ok(torneo.championTeamId);

  const validacion = validarSnapshotTorneoIA(torneo);
  assert.strictEqual(validacion.valid, true, `Snapshot inválido: ${validacion.errors.join(', ')}`);

  const resumenFinal = obtenerResumenGrupoIA(torneo, 3, 'FINAL');
  assert.strictEqual(resumenFinal.championTeamId, torneo.championTeamId);
  assert.strictEqual(Object.keys(resumenFinal.rondas).length, 6);

  const histCampeon = obtenerHistorialEquipoIA(torneo, torneo.championTeamId);
  assert.strictEqual(histCampeon.stats.PJ, 18);
  assert.strictEqual(histCampeon.stats.PG, 18);
}

async function testDesempatesFase1VariantesPrincipales() {
  const torneo = await crearTorneoBaseIA('Test Desempates F1 Parte 1');

  // Grupo A: Triple cima (4,4,4,0) con DIF distintos
  // Grupo B: Cuádruple empate (3,3,3,3) -> 1° vs 4° y 2° vs 3° por DIF
  // Grupo C: Doble empate por 2° cupo (5,3,3,1)
  // Grupo D: Doble empate en cima con empate total en PG y DIF (4,4,2,2) -> SEED_1_2
  const resolver = (p) => {
    const grp = torneo.phases[1].groups.find((g) => g.id === p.groupId);
    const [t0, t1, t2, t3] = grp.teamIds;
    const par = clavePareja(p.teamAId, p.teamBId);
    const esIda = p.round <= 3;

    const resultado = (ganadorId, ptsGan, ptsPer) => {
      if (ganadorId === p.teamAId) return { winnerTeamId: p.teamAId, scoreA: ptsGan, scoreB: ptsPer };
      return { winnerTeamId: p.teamBId, scoreA: ptsPer, scoreB: ptsGan };
    };

    if (p.groupId === 'A') {
      if (par === clavePareja(t0, t3)) return resultado(t0, 100, 30);
      if (par === clavePareja(t1, t3)) return resultado(t1, 100, 50);
      if (par === clavePareja(t2, t3)) return resultado(t2, 100, 70);
      if (par === clavePareja(t0, t1)) return resultado(t0, 100, 20);
      if (par === clavePareja(t1, t2)) return resultado(t1, 100, 40);
      if (par === clavePareja(t0, t2)) return resultado(t2, 100, 80);
    }

    if (p.groupId === 'B') {
      if (par === clavePareja(t0, t1)) return esIda ? resultado(t0, 100, 10) : resultado(t1, 100, 90);
      if (par === clavePareja(t0, t2)) return esIda ? resultado(t0, 100, 20) : resultado(t2, 100, 90);
      if (par === clavePareja(t0, t3)) return esIda ? resultado(t0, 100, 20) : resultado(t3, 100, 90);
      if (par === clavePareja(t1, t2)) return esIda ? resultado(t1, 100, 40) : resultado(t2, 100, 80);
      if (par === clavePareja(t1, t3)) return esIda ? resultado(t1, 100, 40) : resultado(t3, 100, 80);
      if (par === clavePareja(t2, t3)) return esIda ? resultado(t2, 100, 50) : resultado(t3, 100, 70);
    }

    if (p.groupId === 'C') {
      if (par === clavePareja(t0, t1)) return esIda ? resultado(t0, 100, 40) : resultado(t1, 100, 60);
      if (par === clavePareja(t0, t2)) return resultado(t0, 100, 40);
      if (par === clavePareja(t0, t3)) return resultado(t0, 100, 40);
      if (par === clavePareja(t1, t2)) return esIda ? resultado(t1, 100, 50) : resultado(t2, 100, 50);
      if (par === clavePareja(t1, t3)) return esIda ? resultado(t1, 100, 50) : resultado(t3, 100, 50);
      if (par === clavePareja(t2, t3)) return resultado(t2, 100, 50);
    }

    if (par === clavePareja(t0, t1)) return esIda ? resultado(t0, 100, 70) : resultado(t1, 100, 70);
    if (par === clavePareja(t2, t3)) return esIda ? resultado(t2, 100, 70) : resultado(t3, 100, 70);
    if (par === clavePareja(t0, t2)) return resultado(t0, 100, 60);
    if (par === clavePareja(t1, t3)) return resultado(t1, 100, 60);
    if (par === clavePareja(t0, t3)) return esIda ? resultado(t0, 100, 60) : resultado(t3, 100, 60);
    return esIda ? resultado(t1, 100, 60) : resultado(t2, 100, 60);
  };

  for (let r = 1; r <= 6; r += 1) {
    jugarRondaDeterminista(torneo, resolver, false);
  }

  assert.strictEqual(torneo.currentPhase, 1);
  assert.strictEqual(torneo.currentRound, RONDA_DESEMPATE);

  const [gA, gB, gC, gD] = torneo.phases[1].groups;
  assert.strictEqual(gA.status, 'DESEMPATE');
  assert.strictEqual(gA.qualifiedTeamIds.length, 1);
  assert.strictEqual(gA.tiebreakMatches[0].tiebreakStage, 'TRIPLE_CIMA_PLAYOFF');

  assert.strictEqual(gB.status, 'DESEMPATE');
  assert.strictEqual(gB.tiebreakMatches.length, 2);
  assert.strictEqual(gB.tiebreakMatches[0].tiebreakStage, 'CUADRUPLE_SEMI_A');
  assert.strictEqual(gB.tiebreakMatches[1].tiebreakStage, 'CUADRUPLE_SEMI_B');

  assert.strictEqual(gC.status, 'DESEMPATE');
  assert.strictEqual(gC.qualifiedTeamIds.length, 1);
  assert.strictEqual(gC.tiebreakMatches[0].tiebreakStage, 'CUP2_FINAL');

  assert.strictEqual(gD.status, 'DESEMPATE');
  assert.strictEqual(gD.tiebreakMatches[0].tiebreakStage, 'SEED_1_2');

  const resTB = jugarRondaDeterminista(
    torneo,
    (p) => ({ winnerTeamId: p.teamAId, scoreA: 104, scoreB: 68 }),
    false
  );
  assert.strictEqual(resTB.phaseAdvanced, true);
  assert.strictEqual(torneo.currentPhase, 2);
}

async function testDesempatesTripleCup2YEmpateTotalDIF() {
  const torneo = await crearTorneoBaseIA('Test Desempates Triple Cup2 y Empate DIF');

  // Grupo A: Triple cima (4,4,4,0) con EMPATE TOTAL en DIF -> TRIPLE_DIF_R1 -> TRIPLE_DIF_R2
  // Grupo B: Triple por 2° cupo (6,2,2,2) con 2 mejores DIF claros -> CUP2_FINAL
  // Grupo C: Triple por 2° cupo (6,2,2,2) con s2 y s3 empatados en DIF -> CUP2_PRE -> CUP2_FINAL
  // Grupo D: Triple por 2° cupo (6,2,2,2) con s1, s2, s3 empatados en DIF -> CUP2_ALL_R1 -> CUP2_ALL_R2
  const resolver = (p) => {
    const grp = torneo.phases[1].groups.find((g) => g.id === p.groupId);
    const [t0, t1, t2, t3] = grp.teamIds;
    const par = clavePareja(p.teamAId, p.teamBId);
    const esIda = p.round <= 3;

    const resultado = (ganadorId, ptsGan, ptsPer) => {
      if (ganadorId === p.teamAId) return { winnerTeamId: p.teamAId, scoreA: ptsGan, scoreB: ptsPer };
      return { winnerTeamId: p.teamBId, scoreA: ptsPer, scoreB: ptsGan };
    };

    if (p.groupId === 'A') {
      // t0, t1, t2 vencen ambos a t3 (100-50) y ciclo simétrico entre ellos (100-50) -> todos 4 PG y mismo DIF
      if (par === clavePareja(t0, t3)) return resultado(t0, 100, 50);
      if (par === clavePareja(t1, t3)) return resultado(t1, 100, 50);
      if (par === clavePareja(t2, t3)) return resultado(t2, 100, 50);
      if (par === clavePareja(t0, t1)) return resultado(t0, 100, 50);
      if (par === clavePareja(t1, t2)) return resultado(t1, 100, 50);
      return resultado(t2, 100, 50);
    }

    if (p.groupId === 'B') {
      // t0 gana 6; t1, t2, t3 ganan 2 cada uno con DIF distintos: t1 > t2 > t3
      if (par === clavePareja(t0, t1)) return resultado(t0, 100, 80);
      if (par === clavePareja(t0, t2)) return resultado(t0, 100, 50);
      if (par === clavePareja(t0, t3)) return resultado(t0, 100, 20);
      if (par === clavePareja(t1, t2)) return resultado(t1, 100, 50);
      if (par === clavePareja(t2, t3)) return resultado(t2, 100, 50);
      return resultado(t3, 100, 50);
    }

    if (p.groupId === 'C') {
      // t0 gana 6; t1 lidera en DIF; t2 y t3 empatados exactamente en DIF
      if (par === clavePareja(t0, t1)) return resultado(t0, 100, 80);
      if (par === clavePareja(t0, t2)) return resultado(t0, 100, 40);
      if (par === clavePareja(t0, t3)) return resultado(t0, 100, 40);
      if (par === clavePareja(t1, t2)) return esIda ? resultado(t1, 100, 50) : resultado(t2, 100, 50);
      if (par === clavePareja(t1, t3)) return esIda ? resultado(t1, 100, 50) : resultado(t3, 100, 50);
      return esIda ? resultado(t2, 100, 50) : resultado(t3, 100, 50);
    }

    // Grupo D: t0 gana 6; t1, t2, t3 empatados exactamente en PG (2) y DIF
    if (par === clavePareja(t0, t1)) return resultado(t0, 100, 50);
    if (par === clavePareja(t0, t2)) return resultado(t0, 100, 50);
    if (par === clavePareja(t0, t3)) return resultado(t0, 100, 50);
    if (par === clavePareja(t1, t2)) return resultado(t1, 100, 50);
    if (par === clavePareja(t2, t3)) return resultado(t2, 100, 50);
    return resultado(t3, 100, 50);
  };

  for (let r = 1; r <= 6; r += 1) {
    jugarRondaDeterminista(torneo, resolver, false);
  }

  const [gA, gB, gC, gD] = torneo.phases[1].groups;
  assert.strictEqual(gA.tiebreakMatches[0].tiebreakStage, 'TRIPLE_DIF_R1');
  assert.strictEqual(gB.tiebreakMatches[0].tiebreakStage, 'CUP2_FINAL');
  assert.strictEqual(gC.tiebreakMatches[0].tiebreakStage, 'CUP2_PRE');
  assert.strictEqual(gD.tiebreakMatches[0].tiebreakStage, 'CUP2_ALL_R1');

  // Primera tanda de Ronda 7: dispara los segundos partidos en A, C y D; B completa
  jugarRondaDeterminista(torneo, (p) => ({ winnerTeamId: p.teamAId, scoreA: 100, scoreB: 60 }), false);
  assert.strictEqual(torneo.currentPhase, 1);
  assert.strictEqual(gB.status, 'COMPLETADO');
  assert.strictEqual(gA.tiebreakMatches[1].tiebreakStage, 'TRIPLE_DIF_R2');
  assert.strictEqual(gC.tiebreakMatches[1].tiebreakStage, 'CUP2_FINAL');
  assert.strictEqual(gD.tiebreakMatches[1].tiebreakStage, 'CUP2_ALL_R2');

  // Segunda tanda de Ronda 7: resuelve todos y avanza a Fase 2
  const resFinal = jugarRondaDeterminista(
    torneo,
    (p) => ({ winnerTeamId: p.teamBId, scoreA: 70, scoreB: 102 }),
    false
  );
  assert.strictEqual(resFinal.phaseAdvanced, true);
  assert.strictEqual(torneo.currentPhase, 2);
}

async function testMesaFinalDesempates() {
  const avanzarAFase3 = async (nombre) => {
    const torneo = await crearTorneoBaseIA(nombre);
    const ganarPorIndice = (p) => {
      const grp = torneo.phases[torneo.currentPhase].groups.find((g) => g.id === p.groupId);
      const idxA = grp.teamIds.indexOf(p.teamAId);
      const idxB = grp.teamIds.indexOf(p.teamBId);
      return idxA < idxB
        ? { winnerTeamId: p.teamAId, scoreA: 100, scoreB: 50 }
        : { winnerTeamId: p.teamBId, scoreA: 50, scoreB: 100 };
    };
    for (let i = 0; i < 12; i += 1) {
      jugarRondaDeterminista(torneo, ganarPorIndice, false);
    }
    assert.strictEqual(torneo.currentPhase, 3);
    return torneo;
  };

  // 1) Cuádruple empate en Mesa Final -> 2 semis -> Gran Final
  const tCuad = await avanzarAFase3('Final Cuadruple IA');
  const mesaCuad = tCuad.phases[3].groups[0];
  const [c0, c1, c2, c3] = mesaCuad.teamIds;
  for (let r = 1; r <= 6; r += 1) {
    jugarRondaDeterminista(
      tCuad,
      (p) => {
        const par = clavePareja(p.teamAId, p.teamBId);
        const esIda = p.round <= 3;
        const res = (gId, a, b) =>
          gId === p.teamAId
            ? { winnerTeamId: p.teamAId, scoreA: a, scoreB: b }
            : { winnerTeamId: p.teamBId, scoreA: b, scoreB: a };
        if (par === clavePareja(c0, c1)) return esIda ? res(c0, 100, 10) : res(c1, 100, 90);
        if (par === clavePareja(c0, c2)) return esIda ? res(c0, 100, 20) : res(c2, 100, 90);
        if (par === clavePareja(c0, c3)) return esIda ? res(c0, 100, 20) : res(c3, 100, 90);
        if (par === clavePareja(c1, c2)) return esIda ? res(c1, 100, 40) : res(c2, 100, 80);
        if (par === clavePareja(c1, c3)) return esIda ? res(c1, 100, 40) : res(c3, 100, 80);
        return esIda ? res(c2, 100, 50) : res(c3, 100, 70);
      },
      false
    );
  }
  assert.strictEqual(mesaCuad.status, 'DESEMPATE');
  assert.strictEqual(mesaCuad.tiebreakMatches.length, 2);
  jugarRondaDeterminista(tCuad, (p) => ({ winnerTeamId: p.teamAId, scoreA: 105, scoreB: 60 }), false);
  assert.strictEqual(mesaCuad.tiebreakMatches[2].tiebreakStage, 'GRAN_FINAL');
  jugarRondaDeterminista(tCuad, (p) => ({ winnerTeamId: p.teamBId, scoreA: 82, scoreB: 104 }), false);
  assert.strictEqual(tCuad.status, 'FINALIZADO');
  assert.strictEqual(tCuad.championTeamId, mesaCuad.tiebreakMatches[2].teamBId);

  // 2) Doble empate cima en Mesa Final -> FINAL_DIRECTA
  const tDoble = await avanzarAFase3('Final Doble IA');
  const mesaDoble = tDoble.phases[3].groups[0];
  const [d0, d1, d2, d3] = mesaDoble.teamIds;
  for (let r = 1; r <= 6; r += 1) {
    jugarRondaDeterminista(
      tDoble,
      (p) => {
        const par = clavePareja(p.teamAId, p.teamBId);
        const esIda = p.round <= 3;
        const res = (gId, a, b) =>
          gId === p.teamAId
            ? { winnerTeamId: p.teamAId, scoreA: a, scoreB: b }
            : { winnerTeamId: p.teamBId, scoreA: b, scoreB: a };
        if (par === clavePareja(d0, d1)) return esIda ? res(d0, 100, 60) : res(d1, 100, 60);
        if (par === clavePareja(d0, d2)) return res(d0, 100, 40);
        if (par === clavePareja(d0, d3)) return res(d0, 100, 40);
        if (par === clavePareja(d1, d2)) return res(d1, 100, 40);
        if (par === clavePareja(d1, d3)) return res(d1, 100, 40);
        return res(d2, 100, 40);
      },
      false
    );
  }
  assert.strictEqual(mesaDoble.tiebreakMatches.length, 1);
  assert.strictEqual(mesaDoble.tiebreakMatches[0].tiebreakStage, 'FINAL_DIRECTA');
  jugarRondaDeterminista(tDoble, (p) => ({ winnerTeamId: p.teamAId, scoreA: 100, scoreB: 88 }), false);
  assert.strictEqual(tDoble.status, 'FINALIZADO');
}

async function testValidacionImportacionYLimpiezaSegura() {
  const torneo = await crearTorneoBaseIA('Test Persistencia IA');

  // 1) Snapshot válido de Torneo Bots IA
  const okVal = validarSnapshotTorneoIA(torneo);
  assert.strictEqual(okVal.valid, true);

  // 2) Rechazar snapshot de Torneo Clásico (sin tipoTorneo)
  const snapshotClasico = JSON.parse(JSON.stringify(torneo));
  delete snapshotClasico.tipoTorneo;
  const rechazoSinTipo = validarSnapshotTorneoIA(snapshotClasico);
  assert.strictEqual(rechazoSinTipo.valid, false);
  assert.ok(rechazoSinTipo.errors.some((e) => e.includes('BOTS_AVANZADOS')));

  // 3) Rechazar tipoTorneo incorrecto
  const snapshotOtroTipo = { ...snapshotClasico, tipoTorneo: 'CLASICO' };
  const rechazoOtroTipo = validarSnapshotTorneoIA(snapshotOtroTipo);
  assert.strictEqual(rechazoOtroTipo.valid, false);

  // 4) Rechazar matchId duplicado
  const snapshotDup = JSON.parse(JSON.stringify(torneo));
  snapshotDup.phases[1].groups[1].matches[0].matchId = snapshotDup.phases[1].groups[0].matches[0].matchId;
  const rechazoDup = validarSnapshotTorneoIA(snapshotDup);
  assert.strictEqual(rechazoDup.valid, false);
  assert.ok(rechazoDup.errors.some((e) => e.includes('matchId duplicado')));

  // 5) Guardar, listar y limpiar únicamente .json regulares en backend/torneos_ia_saves/
  const archivoNoJson = path.join(TORNEOS_IA_SAVES_DIR, 'nota_prueba.txt');
  const subDirPrueba = path.join(TORNEOS_IA_SAVES_DIR, 'subdir_prueba.json');
  try {
    const guardado = guardarSnapshotRondaIA(torneo, { fase: 1, ronda: 1 });
    assert.strictEqual(guardado.ok, true);
    assert.ok(guardado.filePath.startsWith(TORNEOS_IA_SAVES_DIR));
    assert.ok(guardado.fileName.startsWith('torneo_ia_'));

    fs.writeFileSync(archivoNoJson, 'no borrar', 'utf8');
    fs.mkdirSync(subDirPrueba, { recursive: true });

    const lista = listarSavesIA();
    assert.ok(lista.some((f) => f.fileName === guardado.fileName));
    assert.strictEqual(lista.some((f) => f.fileName === 'nota_prueba.txt'), false);
    assert.strictEqual(lista.some((f) => f.fileName === 'subdir_prueba.json'), false);

    const limpieza = limpiarSavesIA();
    assert.strictEqual(limpieza.ok, true);
    assert.ok(limpieza.deletedCount >= 1);
    assert.strictEqual(fs.existsSync(guardado.filePath), false);
    assert.strictEqual(fs.existsSync(archivoNoJson), true, 'No debe borrar archivos no-.json');
    assert.strictEqual(fs.existsSync(subDirPrueba), true, 'No debe borrar subdirectorios');
  } finally {
    if (fs.existsSync(archivoNoJson)) fs.unlinkSync(archivoNoJson);
    if (fs.existsSync(subDirPrueba)) fs.rmdirSync(subDirPrueba);
    limpiarSavesIA();
  }
}

async function testRunnerHeadlessIAN1YMemoriaPublica() {
  const torneo = await crearTorneoBaseIA('Test Headless IA N1');
  const teamA = torneo.teams[0];
  const teamB = torneo.teams[1];

  const baseService = crearBotDecisionService({
    consultarGeminiBot: null,
    consultarGeminiNivel4: null,
  });
  let llamadasGetMove = 0;
  const spyService = {
    getMove: async (memoria, botId, manoBot, perfil) => {
      llamadasGetMove += 1;
      assert.strictEqual(perfil.nivel, 'N1', 'BOTS_HEADLESS debe ejecutar siempre en nivel N1');
      assert.strictEqual(perfil.permitirGemini, false, 'BOTS_HEADLESS debe tener Gemini deshabilitado');
      assert.strictEqual(perfil.maxLlamadasPorMano, 0, 'BOTS_HEADLESS debe tener cupo Gemini = 0');
      const res = await baseService.getMove(memoria, botId, manoBot, perfil);
      assert.strictEqual(Boolean(res.decisionMeta && res.decisionMeta.usoGemini), false);
      return res;
    },
  };

  const eventosMemoria = [];
  let memoriaRef = null;

  const resultado = await simularPartidoHeadlessIA({
    matchId: 'F1_A_R1_M1',
    teamA,
    teamB,
    targetPoints: 100,
    decisionService: spyService,
    onMemoriaLifecycle: (evento, mem) => {
      eventosMemoria.push(evento);
      if (evento === 'created') memoriaRef = mem;
    },
  });

  assert.strictEqual(resultado.matchId, 'F1_A_R1_M1');
  assert.strictEqual(resultado.executionMode, 'BOTS_HEADLESS');
  assert.strictEqual(resultado.botLevel, 'N1');
  assert.ok(llamadasGetMove > 0, 'Debe invocar BotDecisionService en N1');
  assert.ok(
    resultado.scoreA >= 100 || resultado.scoreB >= 100,
    `Alguno debe llegar a 100 pts (A=${resultado.scoreA}, B=${resultado.scoreB})`
  );
  assert.strictEqual(
    resultado.winnerTeamId,
    resultado.scoreA >= resultado.scoreB ? teamA.id : teamB.id
  );

  // Validación de gameLog compatible con useReproductor.js / LaboratorioEstudio.jsx
  assert.ok(resultado.gameLog && Array.isArray(resultado.gameLog.rounds));
  assert.ok(resultado.gameLog.rounds.length >= 1);
  assert.strictEqual(resultado.gameLog.teamAId, teamA.id);
  assert.strictEqual(resultado.gameLog.teamBId, teamB.id);
  const jsonLog = JSON.stringify(resultado.gameLog);
  assert.strictEqual(jsonLog.includes('inventarioPintas'), false, 'gameLog no debe incrustar MemoriaPublica');

  for (const ronda of resultado.gameLog.rounds) {
    assert.strictEqual(ronda.version, '1.0');
    assert.strictEqual(ronda.jugadores.length, 4);
    const claves28 = new Set();
    for (const j of ronda.jugadores) {
      assert.strictEqual(j.fichasIniciales.length, 7);
      for (const f of j.fichasIniciales) {
        assert.strictEqual(typeof f.left, 'number');
        assert.strictEqual(typeof f.right, 'number');
        claves28.add(`${Math.min(f.left, f.right)}-${Math.max(f.left, f.right)}`);
      }
    }
    assert.strictEqual(claves28.size, 28, 'Cada mano debe repartir las 28 fichas únicas');
    assert.ok(Array.isArray(ronda.acciones) && ronda.acciones.length >= 1);
    assert.strictEqual(ronda.acciones[0].tipo, 'jugar');
    assert.strictEqual(ronda.acciones[0].extremo, 'CENTER');
  }

  // Verificar ciclo de vida y liberación explícita de MemoriaPublica
  assert.strictEqual(eventosMemoria[0], 'created');
  assert.ok(eventosMemoria.includes('hand_reset'));
  assert.strictEqual(eventosMemoria[eventosMemoria.length - 1], 'destroyed');
  assert.ok(memoriaRef && memoriaRef.__liberada === true);
  assert.strictEqual(memoriaRef.tablero.fichasJugadas.length, 0);
  assert.strictEqual(memoriaRef.tablero.historialCompleto.length, 0);
  assert.strictEqual(Object.keys(memoriaRef.jugadores).length, 0);

  // Lote secuencial (2 partidos de Ronda 1 Grupo A)
  const partidosLote = obtenerPartidosRondaActualIA(torneo, { soloPendientes: true }).slice(0, 2);
  const progreso = [];
  let completados = 0;
  const resLote = await simularLoteSecuencialIA(torneo, partidosLote, {
    decisionService: baseService,
    onProgress: (p) => progreso.push(p),
    onMatchComplete: async () => {
      completados += 1;
    },
  });
  assert.strictEqual(resLote.length, 2);
  assert.strictEqual(completados, 2);
  assert.strictEqual(progreso[progreso.length - 1].completed, 2);
}

async function testSesionTorneoIAConfigRitmosEnmascaramientoYMemoria() {
  // 1) Matriz de configuración (default vivo N5 + overrides N4/N2) y ritmos percibidos
  const cfgHumanoDef = obtenerConfigModoIA('HUMAN_VS_BOTS');
  assert.strictEqual(cfgHumanoDef.botLevel, 'N5');
  assert.strictEqual(cfgHumanoDef.botLevelNum, 5);
  assert.strictEqual(cfgHumanoDef.geminiMaxLlamadasPorMano, 21);
  assert.strictEqual(cfgHumanoDef.permitirGemini, true);
  assert.strictEqual(cfgHumanoDef.delayJugadaMinMs, 6000);
  assert.strictEqual(cfgHumanoDef.delayJugadaMaxMs, 8000);
  assert.strictEqual(cfgHumanoDef.delayPaseMs, 4000);
  assert.strictEqual(cfgHumanoDef.manosVisibles, false);

  const cfgVisibleDef = obtenerConfigModoIA('BOTS_VISIBLE');
  assert.strictEqual(cfgVisibleDef.botLevel, 'N5');
  assert.strictEqual(cfgVisibleDef.botLevelNum, 5);
  assert.strictEqual(cfgVisibleDef.geminiMaxLlamadasPorMano, 0);
  assert.strictEqual(cfgVisibleDef.permitirGemini, false);
  assert.strictEqual(cfgVisibleDef.delayJugadaMinMs, 4000);
  assert.strictEqual(cfgVisibleDef.delayJugadaMaxMs, 5000);
  assert.strictEqual(cfgVisibleDef.delayPaseMs, 3000);
  assert.strictEqual(cfgVisibleDef.manosVisibles, true);

  const cfgHumanoN4 = obtenerConfigModoIA('HUMAN_VS_BOTS', 'N4');
  assert.strictEqual(cfgHumanoN4.botLevel, 'N4');
  assert.strictEqual(cfgHumanoN4.botLevelNum, 4);
  const cfgVisibleN2 = obtenerConfigModoIA('BOTS_VISIBLE', 'N2');
  assert.strictEqual(cfgVisibleN2.botLevel, 'N2');
  assert.strictEqual(cfgVisibleN2.botLevelNum, 2);

  // Bordes de ritmo percibido (velocidad normal por defecto):
  // - Sin pensada (`usarSenalRapida: false`, default): ritmo uniforme 4-5.5s incluso en N5
  assert.strictEqual(calcularRitmoJugadaMs('HUMAN_VS_BOTS', false, () => 0, { nivelBots: 5, senalRapida: true }).objetivoMs, 4000);
  assert.strictEqual(calcularRitmoJugadaMs('HUMAN_VS_BOTS', false, () => 0.9999, { nivelBots: 5, senalRapida: false }).objetivoMs, 5500);
  // - Con pensada activa (`usarSenalRapida: true`) en N4-N6: 2-3.5s rápido / 5.5-7.5s normal
  assert.strictEqual(calcularRitmoJugadaMs('HUMAN_VS_BOTS', false, () => 0, { nivelBots: 5, senalRapida: true, usarSenalRapida: true }).objetivoMs, 2000);
  assert.strictEqual(calcularRitmoJugadaMs('HUMAN_VS_BOTS', false, () => 0.9999, { nivelBots: 5, senalRapida: true, usarSenalRapida: true }).objetivoMs, 3500);
  assert.strictEqual(calcularRitmoJugadaMs('HUMAN_VS_BOTS', false, () => 0, { nivelBots: 5, senalRapida: false, usarSenalRapida: true }).objetivoMs, 5500);
  assert.strictEqual(calcularRitmoJugadaMs('HUMAN_VS_BOTS', false, () => 0.9999, { nivelBots: 5, senalRapida: false, usarSenalRapida: true }).objetivoMs, 7500);
  assert.strictEqual(calcularRitmoJugadaMs('HUMAN_VS_BOTS', false, () => 0, { nivelBots: 4, senalRapida: true, usarSenalRapida: true }).objetivoMs, 2000);
  assert.strictEqual(calcularRitmoJugadaMs('HUMAN_VS_BOTS', false, () => 0, { nivelBots: 4 }).objetivoMs, 4000);
  assert.strictEqual(calcularRitmoJugadaMs('HUMAN_VS_BOTS', false, () => 0.9999, { nivelBots: 4 }).objetivoMs, 5500);
  assert.strictEqual(calcularRitmoJugadaMs('HUMAN_VS_BOTS', false, () => 0.5, { nivelBots: 4 }).paseMs, 4000);
  assert.strictEqual(calcularRitmoJugadaMs('BOTS_VISIBLE', false, () => 0, { nivelBots: 2, senalRapida: true, usarSenalRapida: true }).objetivoMs, 4000);
  assert.strictEqual(calcularRitmoJugadaMs('BOTS_VISIBLE', false, () => 0.9999, { nivelBots: 2 }).objetivoMs, 5500);
  assert.strictEqual(calcularRitmoJugadaMs('BOTS_VISIBLE', false, () => 0.5, { nivelBots: 2 }).paseMs, 3000);
  assert.strictEqual(calcularRitmoJugadaMs('HUMAN_VS_BOTS', false, () => 0, { nivelBots: 5, senalRapida: true, usarSenalRapida: true, velocidadBots: 'rapida' }).objetivoMs, 1500);
  assert.strictEqual(calcularRitmoJugadaMs('HUMAN_VS_BOTS', false, () => 0.9999, { nivelBots: 5, senalRapida: false, usarSenalRapida: true, velocidadBots: 'lenta' }).objetivoMs, 10500);
  assert.strictEqual(calcularDemoraRestanteMs(7000, 1850, false), 5150);
  assert.strictEqual(calcularDemoraRestanteMs(7000, 8200, false), 0);

  const torneo = await crearTorneoBaseIA('Test Sesion IA');
  const teamVen = torneo.teams[0]; // Venezuela (1 humano + 1 bot)
  const teamRival = torneo.teams[1];
  const matchBase = {
    matchId: 'F1_A_R1_M1',
    phase: 1,
    round: 1,
    groupId: 'A',
    isTiebreak: false,
    tiebreakLabel: null,
  };

  // 2) Enmascaramiento estricto en HUMAN_VS_BOTS y liberación en stop()
  const eventosHumano = [];
  let memHumanoRef = null;
  const sesionHumano = crearSesionTorneoIA({
    torneoId: torneo.id,
    match: matchBase,
    teamA: teamVen,
    teamB: teamRival,
    executionMode: 'HUMAN_VS_BOTS',
    nivelBots: 'N4',
    targetPoints: 100,
    emitir: (ev, payload) => eventosHumano.push({ ev, payload }),
    onMemoriaLifecycle: (ev, mem) => {
      if (ev === 'created') memHumanoRef = mem;
    },
  });

  try {
    assert.strictEqual(sesionHumano.isMemoriaActiva(), true);
    const stHumano = sesionHumano.getState();
    assert.strictEqual(stHumano.gameOver, false);
    assert.strictEqual(stHumano.turnOrder.length, 4);
    assert.strictEqual(stHumano.torneoIaMeta.executionMode, 'HUMAN_VS_BOTS');
    assert.strictEqual(stHumano.torneoIaMeta.botLevel, 'N4');
    assert.strictEqual(stHumano.torneoIaMeta.puntosMeta, 100);
    assert.strictEqual(stHumano.torneoIaMeta.geminiMaxLlamadasPorMano, 21);
    assert.strictEqual(stHumano.historialDecisiones, undefined, 'No debe incluir estado de Coach/Analizador');

    const humanId = stHumano.torneoIaMeta.humanPlayerId;
    assert.strictEqual(humanId, teamVen.players[0].id);

    for (const pid of stHumano.turnOrder) {
      if (pid === humanId) {
        assert.strictEqual(stHumano.hands[pid].length, 7);
        assert.ok(stHumano.hands[pid].every((t) => typeof t.left === 'number' && typeof t.right === 'number'));
      } else {
        assert.strictEqual(stHumano.hands[pid].length, 7);
        assert.ok(
          stHumano.hands[pid].every((t) => t.left === null && t.right === null && t.masked === true),
          `Mano de ${pid} debe llegar estrictamente enmascarada en HUMAN_VS_BOTS`
        );
        assert.ok(
          stHumano.dealtHands[pid].every((t) => t.left === null && t.right === null && t.masked === true),
          `dealtHands de ${pid} debe llegar estrictamente enmascarada en HUMAN_VS_BOTS`
        );
      }
    }
    assert.ok(eventosHumano.some((e) => e.ev === 'torneo_ia_gameState'));
  } finally {
    sesionHumano.stop();
  }

  assert.strictEqual(sesionHumano.isMemoriaActiva(), false, 'stop() debe destruir MemoriaPublica');
  assert.ok(memHumanoRef && memHumanoRef.__liberada === true);

  // 3) BOTS_VISIBLE: 4 manos descubiertas, N2 sin Gemini, partido completo y liberación automática al finalizar
  const baseService = crearBotDecisionService({
    consultarGeminiBot: null,
    consultarGeminiNivel4: null,
  });
  let llamadasVisible = 0;
  const spyVisibleService = {
    getMove: async (memoria, botId, manoBot, perfil) => {
      llamadasVisible += 1;
      assert.strictEqual(perfil.nivel, 'N2', 'BOTS_VISIBLE debe solicitar nivel N2');
      assert.strictEqual(perfil.permitirGemini, false, 'BOTS_VISIBLE debe tener Gemini deshabilitado');
      assert.strictEqual(perfil.maxLlamadasPorMano, 0, 'BOTS_VISIBLE debe tener cupo Gemini = 0');
      // Para mantener la prueba determinista y veloz, resolvemos el movimiento real usando N1 local
      return baseService.getMove(memoria, botId, manoBot, { ...perfil, nivel: 'N1' });
    },
  };

  let memVisibleRef = null;
  let sesionVisible = null;
  const eventosVisible = [];

  const resultadoVisible = await new Promise((resolve, reject) => {
    const timerSeguridad = setTimeout(() => {
      if (sesionVisible) sesionVisible.stop();
      reject(new Error('Timeout esperando cierre de partido BOTS_VISIBLE'));
    }, 10000);

    sesionVisible = crearSesionTorneoIA({
      torneoId: torneo.id,
      match: { ...matchBase, matchId: 'F1_A_R1_M2' },
      teamA: torneo.teams[2],
      teamB: torneo.teams[3],
      executionMode: 'BOTS_VISIBLE',
      nivelBots: 'N2',
      targetPoints: 100,
      sinTiemposAnimacion: true,
      decisionService: spyVisibleService,
      emitir: (ev, payload) => eventosVisible.push({ ev, payload }),
      onMemoriaLifecycle: (ev, mem) => {
        if (ev === 'created') memVisibleRef = mem;
      },
      onMatchComplete: (res) => {
        clearTimeout(timerSeguridad);
        resolve(res);
      },
    });

    // Verificar en la primera emisión que las 4 manos están abiertas
    const primerEstado = eventosVisible.find((e) => e.ev === 'torneo_ia_gameState');
    assert.ok(primerEstado, 'Debe emitir torneo_ia_gameState al iniciar');
    assert.strictEqual(primerEstado.payload.torneoIaMeta.executionMode, 'BOTS_VISIBLE');
    assert.strictEqual(primerEstado.payload.torneoIaMeta.botLevel, 'N2');
    for (const pid of primerEstado.payload.turnOrder) {
      assert.ok(
        primerEstado.payload.hands[pid].every((t) => typeof t.left === 'number' && typeof t.right === 'number'),
        `BOTS_VISIBLE debe mostrar todas las manos abiertas (${pid})`
      );
    }
  });

  sesionVisible.stop();
  assert.ok(llamadasVisible > 0);
  assert.strictEqual(resultadoVisible.executionMode, 'BOTS_VISIBLE');
  assert.strictEqual(resultadoVisible.botLevel, 'N2');
  assert.ok(resultadoVisible.scoreA >= 100 || resultadoVisible.scoreB >= 100);
  assert.ok(resultadoVisible.gameLog && resultadoVisible.gameLog.rounds.length >= 1);
  assert.strictEqual(sesionVisible.isMemoriaActiva(), false, 'Al finalizar el partido debe destruirse MemoriaPublica');
  assert.ok(memVisibleRef && memVisibleRef.__liberada === true);
  assert.ok(eventosVisible.some((e) => e.ev === 'torneo_ia_gameOver'));

  // Verificar que metricasBots se emite con contadores por bot (jugadas/MC/Gemini/Heurística) sin filtrar manos
  const ultimoEstadoVisible = [...eventosVisible].reverse().find((e) => e.ev === 'torneo_ia_gameState');
  assert.ok(ultimoEstadoVisible && ultimoEstadoVisible.payload.torneoIaMeta.metricasBots);
  const porBotVisible = ultimoEstadoVisible.payload.torneoIaMeta.metricasBots.porBot;
  const totalJugadasBots = Object.values(porBotVisible).reduce((acc, m) => acc + (m.jugadas || 0), 0);
  assert.ok(totalJugadasBots > 0, 'metricasBots debe contabilizar jugadas por bot en la mano');
}

(async () => {
  await testConfiguracionYEquiposIA();
  await testCalendario6RondasBloqueoYFlujoCompleto();
  await testDesempatesFase1VariantesPrincipales();
  await testDesempatesTripleCup2YEmpateTotalDIF();
  await testMesaFinalDesempates();
  await testValidacionImportacionYLimpiezaSegura();
  await testRunnerHeadlessIAN1YMemoriaPublica();
  await testSesionTorneoIAConfigRitmosEnmascaramientoYMemoria();
  console.log('TORNEO IA ENGINE TESTS OK (8/8 suites Fases 1 y 2 pasadas)');
})().catch((err) => {
  console.error('TORNEO IA ENGINE TESTS FAILED:', err);
  process.exit(1);
});
