'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  handleMiniGame,
  handleShip,
  handleCrush,
  handleCompatibilidade,
  handleSexo,
  handleRoletaRussa2,
  handleRoletaRussa3,
  handleBaterFalta,
  handleEuNunca,
  handleConfissao,
  handleAnagrama,
} = require('./brincadeiras');

const PRIVATE = '5511999999999@s.whatsapp.net';
const GROUP = '120363000000000099@g.us';
const SENDER = '5511999999999@s.whatsapp.net';

function criarContexto(jid = PRIVATE) {
  const enviados = [];
  const sock = {
    sendMessage: async (...args) => enviados.push(args),
    groupMetadata: async () => ({ participants: [{ id: SENDER }] }),
  };
  const msg = {
    key: {
      remoteJid: jid,
      ...(jid.endsWith('@g.us') ? { participant: SENDER } : {}),
    },
  };
  const content = { extendedTextMessage: { contextInfo: { mentionedJid: [] } } };
  return { sock, msg, content, enviados };
}

const brincadeirasSomenteGrupo = [
  ['/ship', (ctx, jid) => handleShip(ctx.sock, ctx.msg, ctx.content, jid, {})],
  ['/crush', (ctx, jid) => handleCrush(ctx.sock, ctx.msg, ctx.content, jid, 'Teste', {})],
  ['/compatibilidade', (ctx, jid) => handleCompatibilidade(ctx.sock, ctx.msg, ctx.content, jid, 'Teste', {})],
  ['/sexo', (ctx, jid) => handleSexo(ctx.sock, ctx.msg, ctx.content, jid, 'Teste', {})],
  ['/roletarussa2', (ctx, jid) => handleRoletaRussa2(ctx.sock, ctx.msg, ctx.content, jid, 'Teste', {})],
  ['/roletarussa3', (ctx, jid) => handleRoletaRussa3(ctx.sock, ctx.msg, jid, 'Teste', SENDER)],
  ['/baterfalta', (ctx, jid) => handleBaterFalta(ctx.sock, ctx.msg, ctx.content, jid, 'Teste', {})],
  ['/mimica', (ctx, jid) => handleMiniGame(ctx.sock, ctx.msg, jid, 'mimica', 'Teste')],
];

for (const [comando, executar] of brincadeirasSomenteGrupo) {
  test(`${comando} avisa claramente quando chamado no privado`, async () => {
    const ctx = criarContexto(PRIVATE);
    await executar(ctx, PRIVATE);

    assert.equal(ctx.enviados.length, 1);
    assert.match(ctx.enviados[0][1].text, /disponível apenas em grupos/i);
    assert.match(ctx.enviados[0][1].text, /Adicione o Tico a um grupo/i);
    assert.equal(ctx.enviados[0][2].quoted, ctx.msg);
  });

  test(`${comando} não bloqueia a execução em grupo`, async () => {
    const ctx = criarContexto(GROUP);
    await executar(ctx, GROUP);

    assert.equal(ctx.enviados.length, 1);
    assert.doesNotMatch(ctx.enviados[0][1].text, /disponível apenas em grupos/i);
  });
}

test('/animal adapta a instrução de resposta para privado e grupo', async () => {
  const privado = criarContexto(PRIVATE);
  await handleMiniGame(privado.sock, privado.msg, PRIVATE, 'animal', 'Teste');
  assert.match(privado.enviados[0][1].text, /Tente adivinhar antes de abrir o gabarito/i);
  assert.doesNotMatch(privado.enviados[0][1].text, /palpites no grupo/i);

  const grupo = criarContexto(GROUP);
  await handleMiniGame(grupo.sock, grupo.msg, GROUP, 'animal', 'Teste');
  assert.match(grupo.enviados[0][1].text, /palpites no grupo/i);
});

test('/numero adapta a instrução de resposta para privado e grupo', async () => {
  const privado = criarContexto(PRIVATE);
  await handleMiniGame(privado.sock, privado.msg, PRIVATE, 'numero', 'Teste');
  assert.match(privado.enviados[0][1].text, /Tente adivinhar antes de abrir o gabarito/i);

  const grupo = criarContexto(GROUP);
  await handleMiniGame(grupo.sock, grupo.msg, GROUP, 'numero', 'Teste');
  assert.match(grupo.enviados[0][1].text, /Cada pessoa pode mandar um palpite no grupo/i);
});

test('/sobrevivencia e /campeonato funcionam com instruções adequadas nos dois contextos', async () => {
  const privado = criarContexto(PRIVATE);
  await handleMiniGame(privado.sock, privado.msg, PRIVATE, 'sobrevivencia', 'Teste');
  assert.match(privado.enviados[0][1].text, /aqui na conversa/i);

  const grupo = criarContexto(GROUP);
  await handleMiniGame(grupo.sock, grupo.msg, GROUP, 'campeonato', 'Teste');
  assert.match(grupo.enviados[0][1].text, /O grupo decide/i);
});

test('/eununca e /confissao oferecem instruções individuais no privado', async t => {
  const originalRandom = Math.random;
  Math.random = () => 0;
  t.after(() => { Math.random = originalRandom; });

  const euNunca = criarContexto(PRIVATE);
  await handleEuNunca(euNunca.sock, euNunca.msg, euNunca.content, PRIVATE);
  assert.match(euNunca.enviados[0][1].text, /marque um ponto para si/i);
  assert.doesNotMatch(euNunca.enviados[0][1].text, /bebe|grupo inteiro/i);

  const confissao = criarContexto(PRIVATE);
  await handleConfissao(confissao.sock, confissao.msg, PRIVATE);
  assert.match(confissao.enviados[0][1].text, /sem julgamentos/i);
  assert.doesNotMatch(confissao.enviados[0][1].text, /grupo inteiro/i);
});

test('/anagrama não revela a resposta fora do spoiler', async () => {
  const ctx = criarContexto(PRIVATE);
  await handleAnagrama(ctx.sock, ctx.msg, PRIVATE, 'banana');

  const texto = ctx.enviados[0][1].text;
  assert.match(texto, /\*Gabarito:\* \|\|BANANA\|\|/);
  assert.doesNotMatch(texto, /Palavra original:\s*\*BANANA\*/i);
});

test('/anagrama rejeita entradas curtas ou longas demais', async () => {
  const curto = criarContexto(PRIVATE);
  await handleAnagrama(curto.sock, curto.msg, PRIVATE, 'a');
  assert.match(curto.enviados[0][1].text, /2 a 30 caracteres/i);
});
