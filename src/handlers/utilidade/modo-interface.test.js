'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const stringWidth = require('string-width');
const {
  MODOS_INTERFACE,
  obterModoInterface,
  obterModoInterfaceConversa,
  salvarModoInterface,
  criarTextoModoInterface,
  formatarCartaoModoInterface,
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

test('conversas privadas usam o modo interativo independentemente da configuração de grupo', () => {
  assert.equal(obterModoInterfaceConversa(null, true), MODOS_INTERFACE.INTERATIVO);
  assert.equal(
    obterModoInterfaceConversa({ modoInterface: 'tradicional' }, true),
    MODOS_INTERFACE.INTERATIVO
  );
});

test('grupos continuam a respeitar o modo salvo e o padrão tradicional', () => {
  assert.equal(obterModoInterfaceConversa(null, false), MODOS_INTERFACE.TRADICIONAL);
  assert.equal(
    obterModoInterfaceConversa({ modoInterface: 'interativo' }, false),
    MODOS_INTERFACE.INTERATIVO
  );
  assert.equal(
    obterModoInterfaceConversa({ modoInterface: 'tradicional' }, false),
    MODOS_INTERFACE.TRADICIONAL
  );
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

test('mostra estado e comandos para alternar modos no grupo', () => {
  const tradicional = criarTextoModoInterface('tradicional', '!');
  assert.match(tradicional, /TRADICIONAL/);
  assert.match(tradicional, /!modointerativo/);
  assert.match(tradicional, /!modotradicional/);
  const interativo = criarTextoModoInterface('interativo', '/');
  assert.match(interativo, /INTERATIVO/);
  assert.ok(interativo.includes('PPP'));
  assert.match(interativo, /\/menu/);
  assert.match(interativo, /\/play/);
  assertCabecalhoCompacto(tradicional, '┋✦ 🎛️ MODO MENU ✦');
  assertCabecalhoCompacto(interativo, '┋✦ 🎛️ MODO MENU ✦');
});

test('confirmação de modo interativo usa o cabeçalho compacto aprovado', () => {
  const texto = formatarCartaoModoInterface('✅ MODO INTERATIVO ATIVADO', [
    'O modo interativo está ativo neste grupo. /play, PPP, Quiz, lojas, pedidos de relacionamento e Tico Pets já usam botões e listas.',
    'Consulta */modomenu* para ver a configuração.',
  ]);

  assertCabecalhoCompacto(texto, '┋✦ ✅ MODO INTERATIVO ATIVADO ✦');
  assert.match(texto, /O modo interativo está ativo neste grupo/u);
  assert.match(texto, /modomenu/u);
});

test('confirmação de modo tradicional usa o cabeçalho curto aprovado', () => {
  const texto = formatarCartaoModoInterface('✅ TRADICIONAL ATIVADO', [
    'O Tico voltou ao modo tradicional neste grupo.',
    'Consulta */modomenu* para ver a configuração.',
  ]);

  assertCabecalhoCompacto(texto, '┋✦ ✅ TRADICIONAL ATIVADO ✦');
  assert.match(texto, /voltou ao modo tradicional/u);
  assert.match(texto, /modomenu/u);
});
