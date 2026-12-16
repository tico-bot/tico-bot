'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { criarGerenciadorNumero } = require('../../../src/handlers/diversao/numero');

const PRIVADO = '5511999999999@s.whatsapp.net';
const GRUPO = '120363000000000001@g.us';
const OUTRO_GRUPO = '120363000000000002@g.us';

function contexto(jid = PRIVADO, participante = PRIVADO) {
  const enviados = [];
  const sock = {
    sendMessage: async (...args) => enviados.push(args),
  };
  const msg = {
    key: {
      remoteJid: jid,
      ...(jid.endsWith('@g.us') ? { participant: participante } : {}),
    },
    pushName: 'Jogador',
  };
  return { sock, msg, enviados };
}

function criarJogo(opcoes = {}) {
  return criarGerenciadorNumero({
    random: () => 0.49,
    now: () => 1_000,
    ...opcoes,
  });
}

test('inicia uma partida normal com intervalo, tentativas e comandos claros', async () => {
  const jogo = criarJogo();
  const ctx = contexto();

  await jogo.handleNumero(ctx.sock, ctx.msg, PRIVADO, '!numero', () => '!', 'Ana');

  const texto = ctx.enviados[0][1].text;
  assert.match(texto, /DESAFIO DO NÚMERO INICIADO/);
  assert.match(texto, /NORMAL/);
  assert.match(texto, /1 a 100/);
  assert.match(texto, /8/);
  assert.match(texto, /!numero 42/);
  assert.equal(jogo.obterPartida(PRIVADO).secreto, 50);
});

test('aceita dificuldade fácil, normal e difícil com os limites corretos', async () => {
  const jogo = criarJogo();

  for (const [jid, comando, maximo, tentativas, secreto] of [
    [PRIVADO, '!numero fácil', 50, 10, 25],
    [GRUPO, '!numero normal', 100, 8, 50],
    [OUTRO_GRUPO, '!numero dificil', 200, 7, 99],
  ]) {
    const ctx = contexto(jid);
    await jogo.handleNumero(ctx.sock, ctx.msg, jid, comando, () => '!', 'Ana');

    const partida = jogo.obterPartida(jid);
    assert.equal(partida.dificuldade.maximo, maximo);
    assert.equal(partida.restantes, tentativas);
    assert.equal(partida.secreto, secreto);
  }
});

test('não substitui uma partida ativa quando alguém envia o comando inicial novamente', async () => {
  const jogo = criarJogo();
  const ctx = contexto();

  await jogo.handleNumero(ctx.sock, ctx.msg, PRIVADO, '!numero', () => '!', 'Ana');
  await jogo.handleNumero(ctx.sock, ctx.msg, PRIVADO, '!numero dificil', () => '!', 'Ana');

  assert.equal(jogo.obterPartida(PRIVADO).dificuldade.nome, 'NORMAL');
  assert.match(ctx.enviados[1][1].text, /JÁ EXISTE UMA PARTIDA EM ANDAMENTO/);
});

test('palpites incorretos informam direção, proximidade e tentativas restantes', async () => {
  const jogo = criarJogo();
  const ctx = contexto();

  await jogo.handleNumero(ctx.sock, ctx.msg, PRIVADO, '!numero', () => '!', 'Ana');
  await jogo.handleNumero(ctx.sock, ctx.msg, PRIVADO, '!numero 30', () => '!', 'Ana');

  assert.match(ctx.enviados[1][1].text, /é \*maior\* que \*30\*/);
  assert.match(ctx.enviados[1][1].text, /Tentativas restantes: \*7\/8\*/);

  await jogo.handleNumero(ctx.sock, ctx.msg, PRIVADO, '!numero 48', () => '!', 'Ana');
  assert.match(ctx.enviados[2][1].text, /Muito quente/);
  assert.match(ctx.enviados[2][1].text, /é \*maior\* que \*48\*/);
});

test('palpites duplicados e inválidos não consomem tentativas', async () => {
  const jogo = criarJogo();
  const ctx = contexto();

  await jogo.handleNumero(ctx.sock, ctx.msg, PRIVADO, '!numero', () => '!', 'Ana');
  await jogo.handleNumero(ctx.sock, ctx.msg, PRIVADO, '!numero 120', () => '!', 'Ana');
  await jogo.handleNumero(ctx.sock, ctx.msg, PRIVADO, '!numero abc', () => '!', 'Ana');
  await jogo.handleNumero(ctx.sock, ctx.msg, PRIVADO, '!numero 10', () => '!', 'Ana');
  await jogo.handleNumero(ctx.sock, ctx.msg, PRIVADO, '!numero 10', () => '!', 'Ana');

  assert.equal(jogo.obterPartida(PRIVADO).restantes, 7);
  assert.match(ctx.enviados[1][1].text, /Escolha um número entre/);
  assert.match(ctx.enviados[2][1].text, /Palpite inválido/);
  assert.match(ctx.enviados[4][1].text, /já foi tentado/);
});

test('a pista extra informa paridade e metade do intervalo, sem gastar tentativa', async () => {
  const jogo = criarJogo();
  const ctx = contexto();

  await jogo.handleNumero(ctx.sock, ctx.msg, PRIVADO, '!numero', () => '!', 'Ana');
  await jogo.handleNumero(ctx.sock, ctx.msg, PRIVADO, '!numero dica', () => '!', 'Ana');
  assert.match(ctx.enviados[1][1].text, /par/);
  assert.match(ctx.enviados[1][1].text, /metade inferior/);
  assert.equal(jogo.obterPartida(PRIVADO).restantes, 8);

  await jogo.handleNumero(ctx.sock, ctx.msg, PRIVADO, '!numero dica', () => '!', 'Ana');
  assert.match(ctx.enviados[2][1].text, /já foi utilizada/);
  assert.equal(jogo.obterPartida(PRIVADO).restantes, 8);
});

test('status apresenta dificuldade, tentativas, histórico e participantes', async () => {
  const jogo = criarJogo();
  const ctx = contexto(GRUPO, '5511888888888@s.whatsapp.net');

  await jogo.handleNumero(ctx.sock, ctx.msg, GRUPO, '!numero', () => '!', 'Ana');
  await jogo.handleNumero(ctx.sock, ctx.msg, GRUPO, '!numero 30', () => '!', 'Ana');
  await jogo.handleNumero(ctx.sock, ctx.msg, GRUPO, '!numero status', () => '!', 'Ana');

  const texto = ctx.enviados[2][1].text;
  assert.match(texto, /STATUS — DESAFIO DO NÚMERO/);
  assert.match(texto, /NORMAL/);
  assert.match(texto, /30 \(Ana\)/);
  assert.match(texto, /Ana: 1/);
});

test('acertar o número encerra a rodada e menciona o vencedor', async () => {
  const jogo = criarJogo();
  const ctx = contexto(GRUPO, '5511888888888@s.whatsapp.net');

  await jogo.handleNumero(ctx.sock, ctx.msg, GRUPO, '!numero', () => '!', 'Ana');
  await jogo.handleNumero(ctx.sock, ctx.msg, GRUPO, '!numero 50', () => '!', 'Ana');

  assert.match(ctx.enviados[1][1].text, /NÚMERO DESCOBERTO/);
  assert.match(ctx.enviados[1][1].text, /Ana/);
  assert.deepEqual(ctx.enviados[1][1].mentions, ['5511888888888@s.whatsapp.net']);
  assert.equal(jogo.obterPartida(GRUPO), null);
});

test('esgotar as tentativas encerra a partida e revela o número secreto', async () => {
  const jogo = criarJogo();
  const ctx = contexto();

  await jogo.handleNumero(ctx.sock, ctx.msg, PRIVADO, '!numero', () => '!', 'Ana');
  for (let palpite = 1; palpite <= 8; palpite += 1) {
    await jogo.handleNumero(ctx.sock, ctx.msg, PRIVADO, '!numero ' + palpite, () => '!', 'Ana');
  }

  const fim = ctx.enviados.at(-1)[1].text;
  assert.match(fim, /FIM DAS TENTATIVAS/);
  assert.match(fim, /número secreto era \*50\*/);
  assert.equal(jogo.obterPartida(PRIVADO), null);
});

test('partidas são isoladas por conversa e aceitam participantes diferentes no grupo', async () => {
  const jogo = criarJogo();
  const privado = contexto(PRIVADO);
  const grupo = contexto(GRUPO, '5511888888888@s.whatsapp.net');

  await jogo.handleNumero(privado.sock, privado.msg, PRIVADO, '!numero', () => '!', 'Ana');
  await jogo.handleNumero(grupo.sock, grupo.msg, GRUPO, '!numero', () => '!', 'Bia');
  await jogo.handleNumero(grupo.sock, grupo.msg, GRUPO, '!numero 30', () => '!', 'Carlos');

  assert.equal(jogo.quantidade(), 2);
  assert.equal(jogo.obterPartida(GRUPO).jogadores.size, 1);
  assert.equal(jogo.obterPartida(PRIVADO).restantes, 8);
  assert.match(grupo.enviados[1][1].text, /Tentativas restantes/);
});

test('desistir encerra a rodada e revela o número', async () => {
  const jogo = criarJogo();
  const ctx = contexto();

  await jogo.handleNumero(ctx.sock, ctx.msg, PRIVADO, '!numero', () => '!', 'Ana');
  await jogo.handleNumero(ctx.sock, ctx.msg, PRIVADO, '!numero desistir', () => '!', 'Ana');

  assert.match(ctx.enviados[1][1].text, /PARTIDA ENCERRADA/);
  assert.match(ctx.enviados[1][1].text, /50/);
  assert.equal(jogo.obterPartida(PRIVADO), null);
});

test('partida expira após o TTL de inatividade', async () => {
  let instante = 100;
  const jogo = criarJogo({ now: () => instante, ttlMs: 500 });
  const ctx = contexto();

  await jogo.handleNumero(ctx.sock, ctx.msg, PRIVADO, '!numero', () => '!', 'Ana');
  instante = 601;
  await jogo.handleNumero(ctx.sock, ctx.msg, PRIVADO, '!numero status', () => '!', 'Ana');

  assert.equal(jogo.obterPartida(PRIVADO), null);
  assert.match(ctx.enviados[1][1].text, /Não há uma partida ativa/);
});

test('ajuda lista as dificuldades e todos os comandos do jogo', async () => {
  const jogo = criarJogo();
  const ctx = contexto();

  await jogo.handleNumero(ctx.sock, ctx.msg, PRIVADO, '!numero ajuda', () => '!', 'Ana');

  const texto = ctx.enviados[0][1].text;
  assert.match(texto, /numero facil/);
  assert.match(texto, /numero normal/);
  assert.match(texto, /numero dificil/);
  assert.match(texto, /numero dica/);
  assert.match(texto, /numero status/);
  assert.match(texto, /numero desistir/);
});

test('não permite palpitar sem uma partida ativa', async () => {
  const jogo = criarJogo();
  const ctx = contexto();

  await jogo.handleNumero(ctx.sock, ctx.msg, PRIVADO, '!numero 42', () => '!', 'Ana');

  assert.match(ctx.enviados[0][1].text, /Não há uma partida ativa/);
});
