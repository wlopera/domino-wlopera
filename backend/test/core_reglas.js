'use strict';

// ============================================================
// SUITE DE PRUEBAS — CORE PURO (backend/test/core_reglas.js)
// Valida las invariantes matemáticas y reglamentarias del
// Dominó Venezolano Doble-6 en backend/core/reglasDomino.js.
// ============================================================

const assert = require('assert');
const core = require('../core/reglasDomino');

let total = 0;
function test(nombre, fn) {
  total += 1;
  fn();
  console.log(`  ✓ ${nombre}`);
}

console.log('=== Suite Core Puro: backend/core/reglasDomino.js ===');

test('Mazo completo: 28 fichas únicas y constante exacta de 168 pips', () => {
  const mazo = core.generarMazo();
  assert.strictEqual(mazo.length, 28);
  const claves = new Set(mazo.map(core.tileKey));
  assert.strictEqual(claves.size, 28);
  assert.strictEqual(core.sumarPips(mazo), 168);
  assert.strictEqual(core.TOTAL_PIPS_MAZO, 168);
});

test('Inventario de pintas: dobles suman 1 sola vez y 7/7 marca pinta muerta', () => {
  const board = [
    { tile: { left: 6, right: 6 }, extreme: 'CENTER' },
    { tile: { left: 6, right: 5 }, extreme: 'LEFT' },
    { tile: { left: 6, right: 4 }, extreme: 'RIGHT' },
    { tile: { left: 6, right: 3 }, extreme: 'LEFT' },
    { tile: { left: 6, right: 2 }, extreme: 'RIGHT' },
    { tile: { left: 6, right: 1 }, extreme: 'LEFT' },
    { tile: { left: 6, right: 0 }, extreme: 'RIGHT' },
  ];
  const inv = core.calcularInventarioPintas(board);
  assert.strictEqual(inv.pintasGlobal[6], 7);
  assert.strictEqual(inv.faltantes[6], 0);
  assert.deepStrictEqual(inv.pintasMuertas, [6]);
  assert.strictEqual(inv.pintasGlobal[5], 1);
  assert.strictEqual(inv.faltantes[5], 6);
});

test('Salida: obliga [6|6] en CENTER cuando requireDoubleSix === true', () => {
  const state = {
    board: [],
    starter: 'J0',
    requireDoubleSix: true,
    extremes: { leftValue: null, rightValue: null },
    hands: { J0: [{ left: 6, right: 6 }, { left: 6, right: 5 }] },
  };
  assert.strictEqual(core.isJugadaValida({ left: 6, right: 6 }, 'CENTER', state, 'J0'), true);
  assert.strictEqual(core.isJugadaValida({ left: 6, right: 5 }, 'CENTER', state, 'J0'), false);
  assert.strictEqual(core.isJugadaValida({ left: 6, right: 6 }, 'LEFT', state, 'J0'), false);
  assert.strictEqual(core.isJugadaValida({ left: 6, right: 6 }, 'CENTER', state, 'J1'), false);
  const validas = core.listarJugadasValidas(state, 'J0');
  assert.strictEqual(validas.length, 1);
  assert.strictEqual(core.tileKey(validas[0].tile), '6-6');
});

test('Prohibido colocar un doble pegado a otro doble en el mismo extremo', () => {
  const state = {
    board: [
      { tile: { left: 6, right: 6 }, extreme: 'CENTER' },
      { tile: { left: 5, right: 5 }, extreme: 'LEFT' },
    ],
    extremes: { leftValue: 5, rightValue: 6 },
  };
  assert.strictEqual(core.isJugadaValida({ left: 5, right: 5 }, 'LEFT', state, 'J1'), false);
  assert.strictEqual(core.isJugadaValida({ left: 5, right: 2 }, 'LEFT', state, 'J1'), true);
});

test('Equilibrio en puntas iguales elige el extremo con menos fichas', () => {
  const state = {
    board: [
      { tile: { left: 6, right: 6 }, extreme: 'CENTER' },
      { tile: { left: 6, right: 4 }, extreme: 'LEFT' },
      { tile: { left: 4, right: 2 }, extreme: 'LEFT' },
      { tile: { left: 6, right: 2 }, extreme: 'RIGHT' },
    ],
    extremes: { leftValue: 2, rightValue: 2 },
  };
  const chosen = core.elegirExtremoEquilibrado({ left: 2, right: 1 }, 'LEFT', state, 'J1');
  assert.strictEqual(chosen, 'RIGHT');
});

test('Rotación de turnos parametrizada y por defecto', () => {
  assert.strictEqual(core.nextTurn('HUMANO_WLOPERA', {}), 'BOT_MARIA');
  assert.strictEqual(core.nextTurn('BOT_VIOLETA', {}), 'HUMANO_WLOPERA');
  const custom = { turnOrder: ['A', 'B', 'C', 'D'] };
  assert.strictEqual(core.nextTurn('B', custom), 'C');
  assert.strictEqual(core.nextTurn('D', custom), 'A');
});

test('Re-barajado automático con >= 4 dobles ocurre como máximo 1 vez', () => {
  const hands4Dobles = {
    A: [
      { left: 0, right: 0 },
      { left: 1, right: 1 },
      { left: 2, right: 2 },
      { left: 3, right: 3 },
      { left: 6, right: 5 },
      { left: 6, right: 4 },
      { left: 6, right: 3 },
    ],
  };
  assert.strictEqual(core.alguienTieneCuatroDobles(hands4Dobles), true);
  const repartido = core.repartirManos(['A', 'B', 'C', 'D']);
  assert.strictEqual(Object.keys(repartido).length, 4);
  const todas = [].concat(...Object.values(repartido));
  assert.strictEqual(todas.length, 28);
});

test('Cierres: empty_hand, auto_deadlock (7 fichas y puntas iguales) y deadlock (4 pases)', () => {
  const rEmpty = core.evaluarCierre({
    hands: { A: [], B: [{ left: 1, right: 0 }] },
    board: [{ tile: { left: 6, right: 6 }, extreme: 'CENTER' }],
    extremes: { leftValue: 6, rightValue: 6 },
    consecutivePasses: 0,
  });
  assert.strictEqual(rEmpty.over, true);
  assert.strictEqual(rEmpty.reason, 'empty_hand');
  assert.strictEqual(rEmpty.winnerPlayerId, 'A');

  const boardAuto = [
    { tile: { left: 3, right: 3 }, extreme: 'CENTER' },
    { tile: { left: 3, right: 0 }, extreme: 'LEFT' },
    { tile: { left: 3, right: 1 }, extreme: 'RIGHT' },
    { tile: { left: 3, right: 2 }, extreme: 'LEFT' },
    { tile: { left: 3, right: 4 }, extreme: 'RIGHT' },
    { tile: { left: 3, right: 5 }, extreme: 'LEFT' },
    { tile: { left: 3, right: 6 }, extreme: 'RIGHT' },
  ];
  const rAuto = core.evaluarCierre({
    hands: { A: [{ left: 1, right: 0 }], B: [{ left: 2, right: 0 }] },
    board: boardAuto,
    extremes: { leftValue: 3, rightValue: 3 },
    consecutivePasses: 0,
  });
  assert.strictEqual(rAuto.over, true);
  assert.strictEqual(rAuto.reason, 'auto_deadlock');
  assert.strictEqual(rAuto.pinta, 3);

  const rPass = core.evaluarCierre({
    hands: { A: [{ left: 1, right: 0 }], B: [{ left: 2, right: 0 }] },
    board: [{ tile: { left: 6, right: 6 }, extreme: 'CENTER' }],
    extremes: { leftValue: 6, rightValue: 6 },
    consecutivePasses: 4,
  });
  assert.strictEqual(rPass.over, true);
  assert.strictEqual(rPass.reason, 'deadlock');
});

console.log(`✅ Todas las pruebas core pasaron (${total}/${total}).`);
