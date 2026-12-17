'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  MAX_ERROS,
  PALAVRAS,
  normalizarPalavraForca,
  forcaState,
  criarEstadoForca,
  desenhoForca,
  handleForca,
  handleLetra,
  handleChutar,
} = require('../../../src/handlers/diversao/jogosExtras');

const GROUP = '120363000000000000@g.us';
const USER = '5511999999999@s.whatsapp.net';
const PREFIX = () => '!';

function criarContexto() {
  const mensagens = [];
  const sock = {
    async sendMessage(jid, payload, options) {
      mensagens.push({ jid, payload, options });
    },
  };
  const msg = {
    key: { remoteJid: GROUP, participant: USER },
    pushName: 'Participante',
  };
  return { sock, msg, mensagens };
}

function iniciarEstado(palavra = 'vulcão') {
  const estado = criarEstadoForca({
    palavra,
    categoria: 'Natureza',
    dica: 'Pode expelir lava.',
  });
  forcaState.set(GROUP, estado);
  return estado;
}

test('o catálogo possui 347 desafios únicos, todos com categoria e dica', () => {
  assert.equal(PALAVRAS.length, 347);
  const palavrasNormalizadas = PALAVRAS.map(item => normalizarPalavraForca(item.palavra));
  assert.equal(new Set(palavrasNormalizadas).size, PALAVRAS.length);
  for (const item of PALAVRAS) {
    assert.ok(item.categoria, 'categoria ausente em ' + item.palavra);
    assert.ok(item.dica, 'dica ausente em ' + item.palavra);
    assert.match(normalizarPalavraForca(item.palavra), /^[a-z]+$/);
  }
});

test('inicia uma partida coletiva com categoria, desenho, chances e instruções', async () => {
  const { sock, msg, mensagens } = criarContexto();
  forcaState.delete(GROUP);

  await handleForca(sock, msg, GROUP, '!forca', PREFIX);

  assert.equal(forcaState.has(GROUP), true);
  assert.match(mensagens[0].payload.text, /JOGO DA FORCA/);
  assert.match(mensagens[0].payload.text, /Categoria:/);
  assert.match(mensagens[0].payload.text, /Chances restantes:\* 6\/6/);
  assert.match(mensagens[0].payload.text, /┌──────┐/);
  assert.match(mensagens[0].payload.text, /└─────────/);
  assert.doesNotMatch(mensagens[0].payload.text, /◯/);
  assert.match(mensagens[0].payload.text, /!forca dica/);
});

test('a estrutura aparece completa desde o início e o boneco ganha uma parte por erro', () => {
  const inicial = desenhoForca(0);
  assert.match(inicial, /┌──────┐/);
  assert.match(inicial, /└─────────/);
  assert.doesNotMatch(inicial, /◯/);

  assert.match(desenhoForca(1), /◯/);
  assert.match(desenhoForca(2), /│      │/);
  assert.match(desenhoForca(3), /╱│/);
  assert.match(desenhoForca(4), /╱│╲/);
  const pernasComUmErro = desenhoForca(5).split('\n')[5];
  assert.match(pernasComUmErro, /╱/);
  assert.doesNotMatch(pernasComUmErro, /╲/);
  assert.match(desenhoForca(6).split('\n')[5], /╱ ╲/);
  assert.equal(desenhoForca(99), desenhoForca(6));
});

test('ajuda e status mostram comandos e o andamento sem reiniciar a partida', async () => {
  const { sock, msg, mensagens } = criarContexto();
  const estado = iniciarEstado();

  await handleForca(sock, msg, GROUP, '!forca ajuda', PREFIX);
  assert.match(mensagens[0].payload.text, /COMO JOGAR/);
  assert.match(mensagens[0].payload.text, /!letra a/);
  assert.match(mensagens[0].payload.text, /!chutar palavra/);
  assert.equal(forcaState.get(GROUP), estado);

  await handleForca(sock, msg, GROUP, '!forca status', PREFIX);
  assert.match(mensagens[1].payload.text, /┋✦ 📋 STATUS DA FORCA ✦/);
  assert.match(mensagens[1].payload.text, /┋✧ Confira o andamento da partida\. ✧/);
  assert.match(mensagens[1].payload.text, /Natureza/);
  assert.equal(forcaState.get(GROUP), estado);
  forcaState.delete(GROUP);
});

test('a dica só pode ser revelada uma vez e não consome chances', async () => {
  const { sock, msg, mensagens } = criarContexto();
  const estado = iniciarEstado();

  await handleForca(sock, msg, GROUP, '!forca dica', PREFIX);
  assert.match(mensagens[0].payload.text, /Pode expelir lava/);
  assert.equal(estado.dicaUsada, true);
  assert.equal(estado.erros.length, 0);

  await handleForca(sock, msg, GROUP, '!forca dica', PREFIX);
  assert.match(mensagens[1].payload.text, /já foi revelada/);
  assert.equal(estado.erros.length, 0);
  forcaState.delete(GROUP);
});

test('entrada inválida e letra repetida não retiram chances', async () => {
  const { sock, msg, mensagens } = criarContexto();
  const estado = iniciarEstado('sol');

  await handleLetra(sock, msg, GROUP, '!letra ab', PREFIX);
  assert.equal(estado.erros.length, 0);

  await handleLetra(sock, msg, GROUP, '!letra z', PREFIX);
  assert.equal(estado.erros.length, 1);
  assert.match(mensagens[1].payload.text, /┋✦ ❌ LETRA NÃO ENCONTRADA ✦/);
  assert.match(mensagens[1].payload.text, /A letra Z não aparece na palavra/);
  await handleLetra(sock, msg, GROUP, '!letra Z', PREFIX);
  assert.equal(estado.erros.length, 1);
  assert.match(mensagens[2].payload.text, /Nenhuma chance foi perdida/);
  forcaState.delete(GROUP);
});

test('reconhece letras acentuadas e revela a letra sem acento digitada', async () => {
  const { sock, msg, mensagens } = criarContexto();
  const estado = iniciarEstado('vulcão');

  await handleLetra(sock, msg, GROUP, '!letra ã', PREFIX);
  assert.equal(estado.acertos.has('a'), true);
  assert.equal(estado.letrasTentadas.has('a'), true);
  assert.match(mensagens[0].payload.text, /┋✦ ✅ LETRA ENCONTRADA ✦/);
  assert.match(mensagens[0].payload.text, /┋✧ Boa! A letra A está na palavra\. ✧/);
  assert.match(mensagens[0].payload.text, /┋✧ 🎯 FORCA — PARTIDA EM ANDAMENTO ✧/);
  assert.match(mensagens[0].payload.text, /Ã/);
  forcaState.delete(GROUP);
});

test('palavra incorreta repetida, mesmo sem acento ou em outra caixa, não gasta vidas', async () => {
  const { sock, msg, mensagens } = criarContexto();
  const estado = iniciarEstado('vulcão');

  await handleChutar(sock, msg, GROUP, '!chutar caminhão', PREFIX);
  assert.equal(estado.erros.length, 1);
  assert.match(mensagens[0].payload.text, /┋✦ ❌ PALPITE INCORRETO ✦/);
  assert.match(mensagens[0].payload.text, /CAMINHÃO não é a palavra secreta/);
  await handleChutar(sock, msg, GROUP, '!chutar CAMINHAO', PREFIX);
  assert.equal(estado.erros.length, 1);
  assert.match(mensagens[1].payload.text, /já foi tentada/);
  forcaState.delete(GROUP);
});

test('palpite correto sem acento encerra a partida e marca quem venceu', async () => {
  const { sock, msg, mensagens } = criarContexto();
  iniciarEstado('vulcão');

  await handleChutar(sock, msg, GROUP, '!chutar vulcao', PREFIX);
  assert.equal(forcaState.has(GROUP), false);
  assert.match(mensagens[0].payload.text, /PALAVRA DESCOBERTA/);
  assert.match(mensagens[0].payload.text, /VULCÃO/);
  assert.deepEqual(mensagens[0].payload.mentions, [USER]);
});

test('seis erros desenham a forca completa, revelam a palavra e encerram o jogo', async () => {
  const { sock, msg, mensagens } = criarContexto();
  const estado = iniciarEstado('sol');
  const letrasErradas = 'abcdefghijklmnopqrstuvwxy'.split('').filter(letra => !estado.palavraNormalizada.includes(letra)).slice(0, MAX_ERROS);

  for (const letra of letrasErradas) {
    await handleLetra(sock, msg, GROUP, '!letra ' + letra, PREFIX);
  }

  assert.equal(forcaState.has(GROUP), false);
  assert.match(mensagens.at(-1).payload.text, /FIM DE JOGO/);
  assert.match(mensagens.at(-1).payload.text, /A palavra era \*SOL\*/);
  assert.match(mensagens.at(-1).payload.text, /╱│╲/);
  assert.match(mensagens.at(-1).payload.text, /╱ ╲/);
});

test('forca parar encerra a partida e informa a palavra secreta', async () => {
  const { sock, msg, mensagens } = criarContexto();
  iniciarEstado('escola');

  await handleForca(sock, msg, GROUP, '!forca parar', PREFIX);

  assert.equal(forcaState.has(GROUP), false);
  assert.match(mensagens[0].payload.text, /PARTIDA ENCERRADA/);
  assert.match(mensagens[0].payload.text, /ESCOLA/);
});
