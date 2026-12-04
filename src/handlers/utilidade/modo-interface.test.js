'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  MODOS_INTERFACE,
  obterModoInterface,
  salvarModoInterface,
  criarTextoModoInterface,
} = require('./modo-interface');

test('modo tradicional é o padrão inclusive para configurações antigas sem o novo campo', () => {
  assert.equal(obterModoInterface(null), MODOS_INTERFACE.TRADICIONAL);
  assert.equal(obterModoInterface({}), MODOS_INTERFACE.TRADICIONAL);
  assert.equal(obterModoInterface({ modoInterface: 'desconhecido' }), MODOS_INTERFACE.TRADICIONAL);
});

test('reconhece o modo interativo apenas quando explicitamente configurado', () => {
  assert.equal(obterModoInterface({ modoInterface: 'interativo' }), MODOS_INTERFACE.INTERATIVO);
  assert.equal(obterModoInterface({ modoInterface: 'tradicional' }), MODOS_INTERFACE.TRADICIONAL);
});

test('persiste modo por grupo com upsert e validação', async () => {
  let received = null;
  const model = { async updateOne(...args) { received = args; return { acknowledged: true }; } };
  const result = await salvarModoInterface(model, '120363000000000000@g.us', 'interativo');
  assert.deepEqual(result, { acknowledged: true });
  assert.deepEqual(received, [
    { idGrupo: '120363000000000000@g.us' },
    { $set: { modoInterface: 'interativo' } },
    { upsert: true, setDefaultsOnInsert: true, runValidators: true },
  ]);
});

test('recusa salvar modo com grupo inválido ou opção desconhecida', async () => {
  const model = { updateOne: async () => ({}) };
  await assert.rejects(salvarModoInterface(model, '5511999999999@s.whatsapp.net', 'interativo'), /grupo válido/);
  await assert.rejects(salvarModoInterface(model, '120363000000000000@g.us', 'automatico'), /Modo de interface inválido/);
});

test('mostra estado e comandos para alternar modos no grupo', () => {
  const tradicional = criarTextoModoInterface('tradicional', '!');
  assert.match(tradicional, /TRADICIONAL/);
  assert.match(tradicional, /!modointerativo/);
  assert.match(tradicional, /!modotradicional/);
  const interativo = criarTextoModoInterface('interativo', '/');
  assert.match(interativo, /INTERATIVO/);
  assert.ok(interativo.includes('PPP'));
  assert.match(interativo, /\/play/);
});
