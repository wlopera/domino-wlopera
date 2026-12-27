'use strict';

/**
 * Suite de pruebas unitarias y calibración estadística para
 * backend/bot-engine/aperturaDinamica.js (Fase 1).
 *
 * Ejecutar con:
 *   node backend/test/apertura_dinamica.js
 */

const assert = require('assert');
const { MAZO_COMPLETO, claveFicha } = require('../bot-engine/memoriaPublica');
const {
  analizarManoAperturaDinamica,
  evaluarAperturaDinamica
} = require('../bot-engine/aperturaDinamica');

function t(left, right) {
  return { left, right };
}

let pruebasEjecutadas = 0;

function probar(nombre, fn) {
  fn();
  pruebasEjecutadas += 1;
  console.log(`  [OK] ${nombre}`);
}

function verificarContratoBasico(res, longitudEsperada = 7) {
  assert.ok(res && typeof res === 'object', 'Resultado debe ser objeto');
  assert.ok(res.jugadaRecomendada && res.jugadaRecomendada.tile, 'Debe incluir jugadaRecomendada.tile');
  assert.strictEqual(res.jugadaRecomendada.extreme, 'CENTER', 'extreme debe ser CENTER');
  assert.strictEqual(res.jugadaRecomendada.conectaPinta, null, 'conectaPinta debe ser null');
  assert.ok(res.jugadaRecomendada.extremosResultantes, 'Debe incluir extremosResultantes');
  assert.ok(Array.isArray(res.candidatasTop) && res.candidatasTop.length >= 1, 'candidatasTop no vacío');
  assert.strictEqual(typeof res.esAbierta, 'boolean', 'esAbierta debe ser booleano');
  assert.strictEqual(typeof res.reglaId, 'string', 'reglaId debe ser string');
  assert.strictEqual(typeof res.descripcion, 'string', 'descripcion debe ser string');
  assert.strictEqual(typeof res.modoDefensivo, 'boolean', 'modoDefensivo debe ser booleano');
  assert.strictEqual(typeof res.fallas, 'number', 'fallas debe ser número');
  assert.strictEqual(typeof res.totalPips, 'number', 'totalPips debe ser número');
  assert.ok(res.conteoPintas && typeof res.conteoPintas === 'object', 'conteoPintas debe ser objeto');
  assert.ok(Array.isArray(res.puntajes) && res.puntajes.length === longitudEsperada, 'puntajes debe listar todas las fichas');

  for (let i = 0; i < res.puntajes.length; i++) {
    const p = res.puntajes[i];
    assert.ok(p.tile && typeof p.tile.left === 'number' && typeof p.tile.right === 'number');
    assert.strictEqual(typeof p.puntaje, 'number');
    assert.strictEqual(typeof p.categoria, 'string');
    assert.strictEqual(typeof p.motivo, 'string');
    assert.strictEqual(typeof p.pips, 'number');
    assert.strictEqual(typeof p.pipsRestantes, 'number');
  }
}

console.log('=== Pruebas de Apertura Dinámica (Fase 1) ===');

probar('Invariante de conteo: dobles suman UNA sola vez en conteoPintas[0..6]', () => {
  const mano = [t(6, 6), t(6, 3), t(5, 5), t(4, 2), t(3, 1), t(2, 0), t(1, 0)];
  const info = analizarManoAperturaDinamica(mano);

  assert.strictEqual(info.conteoPintas[6], 2, '6 aparece en [6|6] (1) y [6|3] (1) = 2');
  assert.strictEqual(info.conteoPintas[5], 1, '5 aparece solo en [5|5] = 1');
  assert.strictEqual(info.conteoPintas[4], 1);
  assert.strictEqual(info.conteoPintas[3], 2);
  assert.strictEqual(info.conteoPintas[2], 2);
  assert.strictEqual(info.conteoPintas[1], 2);
  assert.strictEqual(info.conteoPintas[0], 2);
  assert.strictEqual(info.fallas, 0);
  assert.strictEqual(info.maxConteo, 2);
  assert.strictEqual(info.totalPips, 12 + 9 + 10 + 6 + 4 + 2 + 1);
});

probar('Salida obligada [6|6] cuando requireDoubleSix === true', () => {
  const mano = [t(6, 6), t(5, 5), t(4, 4), t(6, 1), t(3, 2), t(2, 1), t(1, 0)];
  const res = evaluarAperturaDinamica(mano, { requireDoubleSix: true });

  verificarContratoBasico(res);
  assert.strictEqual(claveFicha(res.jugadaRecomendada.tile), '6-6');
  assert.strictEqual(res.jugadaRecomendada.nuevaPunta, 6);
  assert.strictEqual(res.reglaId, 'APERTURA_DINAMICA_OBLIGADA_6_6');
  assert.strictEqual(res.esAbierta, false);
  assert.strictEqual(res.candidatasTop.length, 1);

  assert.throws(
    () => evaluarAperturaDinamica([t(5, 5), t(4, 4), t(3, 3), t(2, 2), t(1, 1), t(0, 0), t(6, 5)], { requireDoubleSix: true }),
    /requireDoubleSix/
  );
});

probar('Prioridad absoluta: doble alto en pelo (4-4/5-5/6-6) vence a mayoría >= 4 cuando no hay dobles acompañados', () => {
  // 5 fichas del 2 (SIN [2|2]) + [4|4] en pelo
  const mano = [t(4, 4), t(2, 6), t(2, 5), t(2, 3), t(2, 1), t(2, 0), t(1, 0)];
  const res = evaluarAperturaDinamica(mano);

  verificarContratoBasico(res);
  assert.strictEqual(claveFicha(res.jugadaRecomendada.tile), '4-4');
  assert.strictEqual(res.reglaId, 'APERTURA_DINAMICA_DOBLE_ALTO_EN_PELO');
  assert.strictEqual(res.esAbierta, false);
  assert.strictEqual(res.candidatasTop.length, 1);
  assert.strictEqual(res.puntajes[0].puntaje, 1004);
});

probar('Varios dobles (en pelo + acompañado): sale por el doble acompañado incluso frente a doble alto en pelo', () => {
  // [4|4] en pelo + [2|2] acompañado (5 fichas del 2)
  const mano = [t(4, 4), t(2, 2), t(2, 6), t(2, 5), t(2, 3), t(2, 0), t(1, 0)];
  const res = evaluarAperturaDinamica(mano);

  verificarContratoBasico(res);
  assert.strictEqual(claveFicha(res.jugadaRecomendada.tile), '2-2');
  assert.strictEqual(res.reglaId, 'APERTURA_DINAMICA_DOBLE_ACOMPANADO_CON_EN_PELO');
  assert.strictEqual(res.esAbierta, false);
  assert.strictEqual(res.candidatasTop.length, 1);
  assert.strictEqual(res.puntajes[0].puntaje, 1002);
  const entrada44 = res.puntajes.find((p) => claveFicha(p.tile) === '4-4');
  assert.strictEqual(entrada44.categoria, 'DOBLE_EN_PELO_RETENIDO');
  assert.strictEqual(entrada44.puntaje, 204);

  // Varios dobles en pelo ([6|6] y [5|5]) + un solo doble acompañado ([1|1])
  const manoVariosEnPelo = [t(6, 6), t(5, 5), t(1, 1), t(1, 0), t(4, 3), t(4, 2), t(3, 2)];
  const resVarios = evaluarAperturaDinamica(manoVariosEnPelo);

  verificarContratoBasico(resVarios);
  assert.strictEqual(claveFicha(resVarios.jugadaRecomendada.tile), '1-1');
  assert.strictEqual(resVarios.reglaId, 'APERTURA_DINAMICA_DOBLE_ACOMPANADO_CON_EN_PELO');
  assert.strictEqual(resVarios.esAbierta, false);
  assert.strictEqual(resVarios.candidatasTop.length, 1);
});

probar('Varios dobles (en pelo + varios acompañados): sale por el doble acompañado mayor', () => {
  // [6|6] en pelo + [5|5] acompañado (conteo 2) + [4|4] acompañado (conteo 3)
  const mano = [t(6, 6), t(5, 5), t(5, 1), t(4, 4), t(4, 3), t(4, 2), t(3, 0)];
  const res = evaluarAperturaDinamica(mano);

  verificarContratoBasico(res);
  assert.strictEqual(claveFicha(res.jugadaRecomendada.tile), '5-5');
  assert.strictEqual(res.reglaId, 'APERTURA_DINAMICA_DOBLE_ACOMPANADO_CON_EN_PELO');
  assert.strictEqual(res.esAbierta, false);
  assert.strictEqual(res.candidatasTop.length, 1);
  assert.strictEqual(res.puntajes[0].puntaje, 1005);
  const entrada44 = res.puntajes.find((p) => claveFicha(p.tile) === '4-4');
  assert.strictEqual(entrada44.puntaje, 1004);
  const entrada66 = res.puntajes.find((p) => claveFicha(p.tile) === '6-6');
  assert.strictEqual(entrada66.categoria, 'DOBLE_EN_PELO_RETENIDO');

  // [3|3] en pelo (bajo, pipsRestantes <= 32) + [0|0] acompañado -> sale por [0|0]
  const manoBajos = [t(3, 3), t(0, 0), t(0, 1), t(4, 2), t(5, 2), t(4, 1), t(2, 1)];
  const resBajos = evaluarAperturaDinamica(manoBajos);
  verificarContratoBasico(resBajos);
  assert.strictEqual(claveFicha(resBajos.jugadaRecomendada.tile), '0-0');
  assert.strictEqual(resBajos.reglaId, 'APERTURA_DINAMICA_DOBLE_ACOMPANADO_CON_EN_PELO');
});

probar('Prioridad absoluta: múltiples dobles altos en pelo eligen 6-6 > 5-5 > 4-4 y mantienen esAbierta: false', () => {
  const mano = [t(4, 4), t(6, 6), t(5, 5), t(3, 2), t(3, 1), t(2, 0), t(1, 0)];
  const res = evaluarAperturaDinamica(mano);

  verificarContratoBasico(res);
  assert.strictEqual(claveFicha(res.jugadaRecomendada.tile), '6-6');
  assert.strictEqual(res.puntajes[0].puntaje, 1006);
  assert.strictEqual(res.puntajes[1].puntaje, 1005);
  assert.strictEqual(res.puntajes[2].puntaje, 1004);
  assert.strictEqual(res.esAbierta, false, 'Prioridad absoluta nunca debe marcar esAbierta = true');
  assert.strictEqual(res.candidatasTop.length, 1);
});

probar('Dominio de juego: doble alto acompañado (4-4/5-5/6-6 con conteo 2-3) sin dobles en pelo', () => {
  // [5|5] acompañado (conteo 2 con [5|1]), sin dobles en pelo ni mayoría >= 4
  const mano = [t(5, 5), t(5, 1), t(6, 3), t(2, 0), t(1, 0), t(4, 0), t(2, 1)];
  const res = evaluarAperturaDinamica(mano);

  verificarContratoBasico(res);
  assert.strictEqual(claveFicha(res.jugadaRecomendada.tile), '5-5');
  assert.strictEqual(res.reglaId, 'APERTURA_DINAMICA_DOBLE_ALTO_ACOMPANADO');
  assert.strictEqual(res.puntajes[0].puntaje, 600 + 2 * 20 + 5);
});

probar('Dominio de juego: mayoría >= 4 con doble vence a mixtas de mayoría (sin dobles en pelo)', () => {
  // 4 fichas del 4 con [4|4], sin dobles en pelo
  const mano = [t(4, 4), t(4, 6), t(4, 5), t(4, 1), t(2, 0), t(3, 0), t(1, 0)];
  const res = evaluarAperturaDinamica(mano);

  verificarContratoBasico(res);
  assert.strictEqual(claveFicha(res.jugadaRecomendada.tile), '4-4');
  assert.strictEqual(res.reglaId, 'APERTURA_DINAMICA_DOBLE_MAYORIA');
  assert.strictEqual(res.puntajes[0].puntaje, 800 + 4 * 20 + 4);
  assert.strictEqual(res.esAbierta, false);
});

probar('Dominio de juego: mayoría >= 4 sin doble elige la ficha más pesada de la mayoría', () => {
  // 4 fichas del 3 sin [3|3]: [3|6] (9 pts) debe ganar sobre [3|5] (8), [3|2] (5), [3|0] (3)
  const mano = [t(3, 0), t(3, 2), t(3, 6), t(3, 5), t(6, 6), t(6, 1), t(1, 0)];
  const res = evaluarAperturaDinamica(mano);

  verificarContratoBasico(res);
  assert.strictEqual(claveFicha(res.jugadaRecomendada.tile), '6-3');
  assert.strictEqual(res.reglaId, 'APERTURA_DINAMICA_MIXTA_MAYORIA');
  assert.strictEqual(res.puntajes[0].puntaje, 700 + 4 * 20 + 9);
  assert.strictEqual(res.puntajes[1].puntaje, 700 + 4 * 20 + 8);
  assert.strictEqual(res.esAbierta, true, 'Brecha de 1 punto (<= 15) debe marcar esAbierta = true');
});

probar('Doble bajo en pelo con pipsRestantes <= 32 (incluyendo frontera exacta 32) se juega', () => {
  // [2|2] (4 pts) + 6 fichas sin el 2 ni dobles acompañados que suman exactamente 32 pips:
  // [6|5]=11, [6|1]=7, [5|0]=5, [4|0]=4, [3|1]=4, [1|0]=1 -> 11+7+5+4+4+1 = 32
  const mano = [t(2, 2), t(6, 5), t(6, 1), t(5, 0), t(4, 0), t(3, 1), t(1, 0)];
  const res = evaluarAperturaDinamica(mano);

  verificarContratoBasico(res);
  assert.strictEqual(res.totalPips, 36);
  assert.strictEqual(claveFicha(res.jugadaRecomendada.tile), '2-2');
  assert.strictEqual(res.reglaId, 'APERTURA_DINAMICA_DOBLE_BAJO_EN_PELO');
  assert.strictEqual(res.puntajes[0].pipsRestantes, 32);
  assert.strictEqual(res.puntajes[0].puntaje, 502);
});

probar('Doble bajo en pelo con pipsRestantes > 32 (frontera exacta 33) se penaliza y retiene', () => {
  // [2|2] (4 pts) + 6 fichas sin el 2 ni dobles acompañados que suman exactamente 33 pips:
  // [6|4]=10, [6|3]=9, [5|1]=6, [4|0]=4, [3|0]=3, [1|0]=1 -> 10+9+6+4+3+1 = 33
  const mano = [t(2, 2), t(6, 4), t(6, 3), t(5, 1), t(4, 0), t(3, 0), t(1, 0)];
  const res = evaluarAperturaDinamica(mano);

  verificarContratoBasico(res);
  const entrada22 = res.puntajes.find((p) => claveFicha(p.tile) === '2-2');
  assert.strictEqual(entrada22.pipsRestantes, 33);
  assert.strictEqual(entrada22.categoria, 'DOBLE_BAJO_EN_PELO_PENALIZADO');
  assert.strictEqual(entrada22.puntaje, 202);
  assert.notStrictEqual(claveFicha(res.jugadaRecomendada.tile), '2-2', 'Debe retener [2|2] cuando pipsRestantes > 32');
});

probar('Doble bajo acompañado (conteo 2-3) supera a mixta balanceada sin modo defensivo', () => {
  // [3|3] con conteo 2 ([3|1]), sin mayoría >= 4, sin fallas (>=0), sin dobles altos
  const mano = [t(3, 3), t(3, 1), t(6, 4), t(5, 2), t(4, 0), t(2, 0), t(1, 0)];
  const res = evaluarAperturaDinamica(mano);

  verificarContratoBasico(res);
  assert.strictEqual(res.modoDefensivo, false);
  assert.strictEqual(claveFicha(res.jugadaRecomendada.tile), '3-3');
  assert.strictEqual(res.reglaId, 'APERTURA_DINAMICA_DOBLE_BAJO_ACOMPANADO');
  assert.strictEqual(res.puntajes[0].puntaje, 420 + 2 * 15 + 3);
});

probar('Modo defensivo: se activa con fallas >= 3 (o fallas >= 2 y totalPips >= 38) si maxConteo <= 3 y prioriza descarte pesado', () => {
  // Caso A: fallas === 3 (faltan 4, 5, 6), maxConteo === 3 -> activa modo defensivo
  const manoDefFallas3 = [t(0, 0), t(1, 1), t(2, 2), t(3, 3), t(3, 2), t(2, 1), t(1, 0)];
  const infoDef3 = analizarManoAperturaDinamica(manoDefFallas3);
  assert.strictEqual(infoDef3.fallas, 3);
  assert.strictEqual(infoDef3.maxConteo, 3);
  assert.strictEqual(infoDef3.modoDefensivo, true);

  // Caso B: fallas === 2 (faltan 0 y 1), maxConteo === 3, totalPips >= 38, sin dobles
  // Pintas usadas: 2, 3, 4, 5, 6 (fallas = 2: faltan 0 y 1)
  // [6|5]=11, [6|4]=10, [6|3]=9, [5|4]=9, [5|2]=7, [4|2]=6, [3|2]=5 -> totalPips=57, conteo: 6:3,5:3,4:3,3:2,2:3
  const manoDefPips = [t(6, 5), t(6, 4), t(6, 3), t(5, 4), t(5, 2), t(4, 2), t(3, 2)];
  const resDef = evaluarAperturaDinamica(manoDefPips);

  verificarContratoBasico(resDef);
  assert.strictEqual(resDef.fallas, 2);
  assert.strictEqual(resDef.totalPips, 57);
  assert.strictEqual(resDef.modoDefensivo, true);
  assert.strictEqual(claveFicha(resDef.jugadaRecomendada.tile), '6-5');
  assert.strictEqual(resDef.reglaId, 'APERTURA_DINAMICA_MODO_DEFENSIVO');
  assert.strictEqual(resDef.puntajes[0].puntaje, 350 + 11 * 10 + 6);

  // Caso C: fallas === 2 pero totalPips < 38 -> NO activa modo defensivo
  // Faltan 5 y 6 (pintas 0,1,2,3,4): [4|3]=7,[4|2]=6,[4|1]=5,[3|2]=5,[3|0]=3,[2|0]=2,[1|0]=1 -> totalPips=29
  const manoNoDef = [t(4, 3), t(4, 2), t(4, 1), t(3, 2), t(3, 0), t(2, 0), t(1, 0)];
  const resNoDef = evaluarAperturaDinamica(manoNoDef);
  assert.strictEqual(resNoDef.fallas, 2);
  assert.strictEqual(resNoDef.totalPips, 29);
  assert.strictEqual(resNoDef.modoDefensivo, false);
  assert.strictEqual(resNoDef.reglaId, 'APERTURA_DINAMICA_MIXTA_BALANCEADA');

  // Caso D: fallas === 3 pero maxConteo === 4 -> NO activa modo defensivo
  const manoMayoriaConFallas = [t(6, 5), t(6, 4), t(6, 3), t(6, 6), t(5, 4), t(5, 3), t(4, 3)];
  const infoMayoriaFallas = analizarManoAperturaDinamica(manoMayoriaConFallas);
  assert.strictEqual(infoMayoriaFallas.fallas, 3);
  assert.strictEqual(infoMayoriaFallas.maxConteo, 4);
  assert.strictEqual(infoMayoriaFallas.modoDefensivo, false);
});

probar('Desempate determinista: doble vence a mixta en empate exacto de puntaje (466 vs 466)', () => {
  // Construimos mano con modoDefensivo = true (fallas = 2: faltan 0 y 2; totalPips >= 38; maxConteo = 3):
  // [1|1] con conteo 3 ([1|1], [1|4], [1|3]) -> 420 + 3*15 + 1 = 466
  // [6|5] en modo defensivo -> 350 + 11*10 + 6 = 466
  // Resto: [6|4]=10, [5|3]=8, [4|3]=7 -> conteos: 6:2, 5:2, 4:3, 3:3, 1:3, 2:0, 0:0
  // totalPips = 2 + 5 + 4 + 11 + 10 + 8 + 7 = 47 >= 38
  const mano = [t(6, 5), t(1, 1), t(1, 4), t(1, 3), t(6, 4), t(5, 3), t(4, 3)];
  const res = evaluarAperturaDinamica(mano);

  verificarContratoBasico(res);
  assert.strictEqual(res.modoDefensivo, true);
  const score11 = res.puntajes.find((p) => claveFicha(p.tile) === '1-1').puntaje;
  const score65 = res.puntajes.find((p) => claveFicha(p.tile) === '6-5').puntaje;
  assert.strictEqual(score11, 466);
  assert.strictEqual(score65, 466);
  assert.strictEqual(claveFicha(res.jugadaRecomendada.tile), '1-1', 'Doble debe vencer a mixta en empate exacto');
  assert.strictEqual(res.esAbierta, true, 'Empate (diferencia 0 <= 15) debe marcar esAbierta = true');
});

probar('Desempate determinista: entre mixtas empatadas en puntaje gana la de mayor pinta (Math.max)', () => {
  // Dos mayorías simultáneas de 4 sin dobles: pinta 5 (4 fichas) y pinta 4 (4 fichas), compartiendo [5|4]
  // Pero si comparamos [5|1] (6 pts) y [4|2] (6 pts), ambas en mayoría 4 -> puntaje = 700 + 80 + 6 = 786.
  // Para que sean #1 y #2 empatadas, usemos mayoría 4 en pinta 3 y pinta 2 compartiendo [3|2]:
  // 3: [3|2], [3|1], [3|0], [3|?]; mejor: pinta 5 y pinta 4 compartiendo [5|4] -> [5|4] tendría 9 pts (789).
  // Usemos mayoría 4 en pinta 4 y pinta 3 compartiendo [4|3]:
  // Pinta 4 (4): [4|3]=7, [4|2]=6, [4|1]=5, [4|0]=4
  // Pinta 3 (4): [4|3]=7, [3|2]=5, [3|1]=4, [3|0]=3 -> total 7 fichas!
  // Aquí [4|1] (pips=5, puntaje=785) empata exacto con [3|2] (pips=5, puntaje=785) en puestos #3 y #4!
  const mano = [t(3, 2), t(4, 1), t(4, 3), t(4, 2), t(4, 0), t(3, 1), t(3, 0)];
  const res = evaluarAperturaDinamica(mano);

  verificarContratoBasico(res);
  const idx41 = res.puntajes.findIndex((p) => claveFicha(p.tile) === '4-1');
  const idx32 = res.puntajes.findIndex((p) => claveFicha(p.tile) === '3-2');
  assert.strictEqual(res.puntajes[idx41].puntaje, 785);
  assert.strictEqual(res.puntajes[idx32].puntaje, 785);
  assert.ok(idx41 < idx32, '[4|1] (maxPinta 4) debe quedar antes que [3|2] (maxPinta 3) en empate exacto');

  // Verificar independencia del orden de entrada
  const resInvertida = evaluarAperturaDinamica([...mano].reverse());
  assert.deepStrictEqual(
    res.puntajes.map((p) => claveFicha(p.tile)),
    resInvertida.puntajes.map((p) => claveFicha(p.tile)),
    'El ranking debe ser 100% determinista sin importar el orden de las fichas'
  );
});

probar('Mano balanceada sin dobles ni mayoría >= 4 ni modo defensivo evalúa frecuencia combinada y peso', () => {
  // Todas las pintas representadas (fallas = 0), sin dobles, maxConteo = 3
  const mano = [t(6, 5), t(6, 4), t(5, 3), t(4, 2), t(3, 1), t(2, 0), t(1, 0)];
  const res = evaluarAperturaDinamica(mano);

  verificarContratoBasico(res);
  assert.strictEqual(res.fallas, 0);
  assert.strictEqual(res.modoDefensivo, false);
  assert.strictEqual(res.reglaId, 'APERTURA_DINAMICA_MIXTA_BALANCEADA');
  // Conteos: 6:2, 5:2, 4:2, 3:2, 2:2, 1:2, 0:2 -> todas con frecuencia combinada 4; gana [6|5] (11 pts)
  assert.strictEqual(claveFicha(res.jugadaRecomendada.tile), '6-5');
  assert.strictEqual(res.puntajes[0].puntaje, 250 + 4 * 15 + 11 * 5 + 6);
});

probar('Violín de 6 con el doble: sale por la única ficha ajena sin excepciones (mixta o doble)', () => {
  // Caso A: ficha ajena mixta
  const manoMixta = [t(0, 0), t(0, 6), t(0, 5), t(0, 4), t(0, 3), t(0, 2), t(5, 1)];
  const resMixta = evaluarAperturaDinamica(manoMixta);
  verificarContratoBasico(resMixta);
  assert.strictEqual(claveFicha(resMixta.jugadaRecomendada.tile), '5-1');
  assert.strictEqual(resMixta.reglaId, 'APERTURA_DINAMICA_VIOLIN_6_CON_DOBLE_AJENA');
  assert.strictEqual(resMixta.esAbierta, false);
  assert.strictEqual(resMixta.candidatasTop.length, 1);

  // Caso B: ficha ajena doble en pelo ([6|6]) con [0|0] acompañado -> sin excepciones sale por [6|6]
  const manoDobleAjeno = [t(0, 0), t(0, 5), t(0, 4), t(0, 3), t(0, 2), t(0, 1), t(6, 6)];
  const resDoble = evaluarAperturaDinamica(manoDobleAjeno);
  verificarContratoBasico(resDoble);
  assert.strictEqual(claveFicha(resDoble.jugadaRecomendada.tile), '6-6');
  assert.strictEqual(resDoble.reglaId, 'APERTURA_DINAMICA_VIOLIN_6_CON_DOBLE_AJENA');
  assert.strictEqual(resDoble.esAbierta, false);
});

probar('Violín de 6 sin el doble: sale por la mixta más alta del violín con apoyo en la otra pinta', () => {
  // Todas las 6 mixtas del 0 + [3|2]: las únicas con apoyo en el violín son [0|3] y [0|2]; gana [0|3] (NO [0|6] sin apoyo)
  const mano = [t(0, 6), t(0, 5), t(0, 4), t(0, 3), t(0, 2), t(0, 1), t(3, 2)];
  const res = evaluarAperturaDinamica(mano);
  verificarContratoBasico(res);
  assert.strictEqual(claveFicha(res.jugadaRecomendada.tile), '3-0');
  assert.strictEqual(res.reglaId, 'APERTURA_DINAMICA_VIOLIN_6_SIN_DOBLE_MIXTA_APOYADA');
  assert.strictEqual(res.esAbierta, false);
});

probar('Violín de 5 sin el doble + doble ajeno: sale por el doble ajeno', () => {
  // 5 fichas del 1 sin [1|1] + [5|5] acompañado por [1|5] + [4|2]
  const mano = [t(1, 6), t(1, 5), t(1, 4), t(1, 3), t(1, 0), t(5, 5), t(4, 2)];
  const res = evaluarAperturaDinamica(mano);
  verificarContratoBasico(res);
  assert.strictEqual(claveFicha(res.jugadaRecomendada.tile), '5-5');
  assert.strictEqual(res.reglaId, 'APERTURA_DINAMICA_VIOLIN_5_SIN_DOBLE_CON_DOBLE_AJENO');
  assert.strictEqual(res.esAbierta, false);
});

probar('Violín de 5 en pinta pequeña (0/1/2) con o sin doble + ficha grande ajena con doble apoyo en el violín', () => {
  // Con doble [0|0] + [6|5] apoyada en ambas puntas por [0|6] y [0|5] -> sale [6|5]
  const manoConDoble = [t(0, 0), t(0, 6), t(0, 5), t(0, 4), t(0, 3), t(6, 5), t(4, 2)];
  const resCon = evaluarAperturaDinamica(manoConDoble);
  verificarContratoBasico(resCon);
  assert.strictEqual(claveFicha(resCon.jugadaRecomendada.tile), '6-5');
  assert.strictEqual(resCon.reglaId, 'APERTURA_DINAMICA_VIOLIN_5_BAJO_FICHA_GRANDE_APOYADA');

  // Sin doble [0|0] + [6|5] apoyada en ambas puntas por [0|6] y [0|5] -> sale [6|5]
  const manoSinDoble = [t(0, 6), t(0, 5), t(0, 4), t(0, 3), t(0, 2), t(6, 5), t(4, 1)];
  const resSin = evaluarAperturaDinamica(manoSinDoble);
  verificarContratoBasico(resSin);
  assert.strictEqual(claveFicha(resSin.jugadaRecomendada.tile), '6-5');
  assert.strictEqual(resSin.reglaId, 'APERTURA_DINAMICA_VIOLIN_5_BAJO_FICHA_GRANDE_APOYADA');

  // Ficha grande [6|5] SIN apoyo en ambas puntas por el violín (falta [0|5]): NO aplica regla de ficha grande
  const manoSinDobleApoyo = [t(0, 0), t(0, 6), t(0, 4), t(0, 3), t(0, 2), t(6, 5), t(5, 2)];
  const resSinApoyo = evaluarAperturaDinamica(manoSinDobleApoyo);
  verificarContratoBasico(resSinApoyo);
  assert.strictEqual(claveFicha(resSinApoyo.jugadaRecomendada.tile), '6-0');
  assert.strictEqual(resSinApoyo.reglaId, 'APERTURA_DINAMICA_VIOLIN_5_BAJO_MIXTA_APOYADA');
});

probar('Violín de 5 en pinta pequeña (0/1/2) con doble y sin otro doble: sale por la ficha más alta del violín con apoyo', () => {
  // [0|6] NO tiene apoyo (conteo 6 = 1); [0|5] sí tiene apoyo (via [5|2]) y [0|4] via [4|1] -> gana [0|5]
  const mano = [t(0, 0), t(0, 6), t(0, 5), t(0, 4), t(0, 3), t(5, 2), t(4, 1)];
  const res = evaluarAperturaDinamica(mano);
  verificarContratoBasico(res);
  assert.strictEqual(claveFicha(res.jugadaRecomendada.tile), '5-0');
  assert.strictEqual(res.reglaId, 'APERTURA_DINAMICA_VIOLIN_5_BAJO_MIXTA_APOYADA');
  assert.strictEqual(res.esAbierta, false);

  // Con otro doble ajeno acompañado ([6|6] con [0|6]): NO aplica regla de mixta del violín, sale [6|6]
  const manoConOtroDoble = [t(0, 0), t(0, 6), t(0, 5), t(0, 4), t(0, 3), t(6, 6), t(5, 2)];
  const resOtro = evaluarAperturaDinamica(manoConOtroDoble);
  verificarContratoBasico(resOtro);
  assert.strictEqual(claveFicha(resOtro.jugadaRecomendada.tile), '6-6');
  assert.strictEqual(resOtro.reglaId, 'APERTURA_DINAMICA_DOBLE_AJENO_CON_VIOLIN_5');
});

probar('Violín de 5 en pinta alta (3/4/5/6) con doble: sale por el doble si no hay otro doble; con otro doble mayor sale el mayor', () => {
  // Sin otro doble: 5 fichas del 3 con [3|3] -> sale [3|3]
  const manoSinOtro = [t(3, 3), t(3, 6), t(3, 5), t(3, 4), t(3, 1), t(6, 5), t(4, 0)];
  const resSinOtro = evaluarAperturaDinamica(manoSinOtro);
  verificarContratoBasico(resSinOtro);
  assert.strictEqual(claveFicha(resSinOtro.jugadaRecomendada.tile), '3-3');
  assert.strictEqual(resSinOtro.reglaId, 'APERTURA_DINAMICA_DOBLE_MAYORIA');

  // Con otro doble ajeno acompañado mayor ([6|6] con [3|6]): sale [6|6]
  const manoConOtroMayor = [t(3, 3), t(3, 6), t(3, 5), t(3, 4), t(3, 1), t(6, 6), t(5, 0)];
  const resMayor = evaluarAperturaDinamica(manoConOtroMayor);
  verificarContratoBasico(resMayor);
  assert.strictEqual(claveFicha(resMayor.jugadaRecomendada.tile), '6-6');
  assert.strictEqual(resMayor.reglaId, 'APERTURA_DINAMICA_DOBLE_AJENO_CON_VIOLIN_5');
});

probar('Medición empírica de tasa de activación de modo defensivo sobre 20,000 manos aleatorias', () => {
  // PRNG determinista (LCG) para reproducibilidad exacta
  let semilla = 20260412;
  function rand() {
    semilla = (1664525 * semilla + 1013904223) >>> 0;
    return semilla / 4294967296;
  }

  const TOTAL_MUESTRAS = 20000;
  let manosModoDefensivo = 0;
  let ganadorModoDefensivo = 0;
  const conteoCategorias = {};

  for (let m = 0; m < TOTAL_MUESTRAS; m++) {
    const bolsa = MAZO_COMPLETO.slice();
    const mano = [];
    for (let k = 0; k < 7; k++) {
      const idx = Math.floor(rand() * bolsa.length);
      mano.push(bolsa[idx]);
      bolsa.splice(idx, 1);
    }

    const res = evaluarAperturaDinamica(mano);
    if (res.modoDefensivo) {
      manosModoDefensivo += 1;
    }
    const catGanadora = res.puntajes[0].categoria;
    conteoCategorias[catGanadora] = (conteoCategorias[catGanadora] || 0) + 1;
    if (catGanadora === 'MODO_DEFENSIVO') {
      ganadorModoDefensivo += 1;
    }
  }

  const tasaActivacionPct = (manosModoDefensivo / TOTAL_MUESTRAS) * 100;
  const tasaGanadorDefPct = (ganadorModoDefensivo / TOTAL_MUESTRAS) * 100;

  console.log(
    `    [Calibración ${TOTAL_MUESTRAS} manos] modoDefensivo activo: ${manosModoDefensivo} (${tasaActivacionPct.toFixed(2)}%) | ganador MODO_DEFENSIVO: ${ganadorModoDefensivo} (${tasaGanadorDefPct.toFixed(2)}%)`
  );

  assert.ok(tasaActivacionPct > 0.5 && tasaActivacionPct < 20, `Tasa de activación esperada selectiva (0.5%-20%), observada: ${tasaActivacionPct.toFixed(2)}%`);
  assert.ok(ganadorModoDefensivo > 0, 'Debe existir al menos un caso donde MODO_DEFENSIVO sea la categoría ganadora');
});

console.log(`\nTodas las pruebas de apertura dinámica pasaron (${pruebasEjecutadas}/${pruebasEjecutadas}).`);
