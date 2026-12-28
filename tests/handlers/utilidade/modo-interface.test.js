'use strict';

const assert = require('node:assert/strict');
const { juntarContinuacoesVisuais } = require('../../helpers/texto-formatado');
const test = require('node:test');
const stringWidth = require('string-width');
const {
  MODOS_INTERFACE,
  obterModoInterface,
  obterModoInterfaceConversa,
  salvarModoInterface,
  criarTextoModoInterface,
  formatarCartaoModoInterface,
} = require('../../../src/handlers/utilidade/modo-interface');

test('a interface interativa é o padrão em qualquer configuração ou conversa', () => {
  assert.equal(obterModoInterface(null), MODOS_INTERFACE.INTERATIVO);
  assert.equal(obterModoInterface({}), MODOS_INTERFACE.INTERATIVO);
  assert.equal(obterModoInterface({ modoInterface: 'desconhecido' }), MODOS_INTERFACE.INTERATIVO);
  assert.equal(obterModoInterface({ modoInterface: 'tradicional' }), MODOS_INTERFACE.INTERATIVO);
  assert.equal(obterModoInterface({ modoInterface: 'interativo' }), MODOS_INTERFACE.INTERATIVO);
  assert.equal(obterModoInterfaceConversa(null, true), MODOS_INTERFACE.INTERATIVO);
  assert.equal(obterModoInterfaceConversa({ modoInterface: 'tradicional' }, false), MODOS_INTERFACE.INTERATIVO);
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

test('recusa salvar modo tradicional e grupos inválidos', async () => {
  const model = { updateOne: async () => ({}) };
  await assert.rejects(salvarModoInterface(model, '5511999999999@s.whatsapp.net', 'interativo'), /grupo válido/);
  await assert.rejects(salvarModoInterface(model, '120363000000000000@g.us', 'tradicional'), /modo tradicional foi removido/iu);
  await assert.rejects(salvarModoInterface(model, '120363000000000000@g.us', 'automatico'), /modo tradicional foi removido/iu);
});

function assertCabecalhoCompacto(texto, titulo) {
  const linhas = texto.split(/\r?\n/u);
  const ornamento = '⋆｡𖦹°⭒✦⭒°𖦹｡⋆';
  const margemMinima = 1;
  const molduraBase = `┏${'┉'.repeat(margemMinima)}${ornamento}${'┉'.repeat(margemMinima)}┓`;
  const extensao = titulo.includes('🎛️ MODO MENU')
    ? 0
    : Math.ceil(Math.max(0, stringWidth(titulo) - stringWidth(molduraBase)) / 2);
  const margem = '┉'.repeat(margemMinima + extensao);
  const molduraSuperior = `┏${margem}${ornamento}${margem}┓`;
  const molduraInferior = `┗${margem}${ornamento}${margem}┛`;

  assert.equal(linhas[0], molduraSuperior);
  assert.equal(linhas[1], titulo);
  assert.equal(linhas[2], molduraInferior);
  if (!titulo.includes('🎛️ MODO MENU')) {
    assert.ok(stringWidth(linhas[0]) >= stringWidth(linhas[1]));
  }
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas[2]));
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas.at(-1)));
}

test('mostra apenas a interface interativa e não oferece alternância tradicional', () => {
  const texto = criarTextoModoInterface('tradicional', '!');
  assert.match(juntarContinuacoesVisuais(texto), /INTERATIVO/);
  assert.doesNotMatch(juntarContinuacoesVisuais(texto), /TRADICIONAL|modotradicional/u);
  assert.match(juntarContinuacoesVisuais(texto), /!modointerativo/);
  assert.match(juntarContinuacoesVisuais(texto), /!modomenu/);
  assert.match(juntarContinuacoesVisuais(texto), /botões e listas/u);
  assertCabecalhoCompacto(texto, '┋✦ 🎛️ MODO MENU ✦');
});

test('confirmação de modo interativo usa o cabeçalho compacto aprovado', () => {
  const texto = formatarCartaoModoInterface('✅ MODO INTERATIVO ATIVADO', [
    'O modo interativo está ativo neste grupo. /play, PPP, Quiz, lojas, pedidos de relacionamento e Tico Pets já usam botões e listas.',
    'Consulta */modomenu* para ver a configuração.',
  ]);

  assertCabecalhoCompacto(texto, '┋✦ ✅ MODO INTERATIVO ATIVADO ✦');
  assert.match(juntarContinuacoesVisuais(texto), /O modo interativo está ativo neste grupo/u);
  assert.match(juntarContinuacoesVisuais(texto), /modomenu/u);
});

test('configurações legadas nunca são descritas como modo tradicional', () => {
  const texto = criarTextoModoInterface('tradicional', '/');
  assert.match(juntarContinuacoesVisuais(texto), /Modo atual: \*INTERATIVO\*/u);
  assert.doesNotMatch(juntarContinuacoesVisuais(texto), /MODO TRADICIONAL|modotradicional/u);
});
