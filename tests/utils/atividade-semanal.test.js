'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  obterSemanaAtual,
  obterSemanaAnterior,
  extrairMensagemAtividade,
  avaliarAntiFloodAtividade,
  ANTI_FLOOD_LIMITE_VOLUME,
  ANTI_FLOOD_LIMITE_REPETICAO,
  ANTI_FLOOD_LIMITE_FIGURINHAS,
} = require('../../src/utils/atividade-semanal');

test('a semana começa domingo às 20h no horário de Brasília', () => {
  const antesDoInicio = obterSemanaAtual(new Date('2026-12-06T22:59:00.000Z'));
  const depoisDoInicio = obterSemanaAtual(new Date('2026-12-06T23:01:00.000Z'));

  assert.equal(antesDoInicio.id, '2026-11-29');
  assert.equal(depoisDoInicio.id, '2026-12-06');
  assert.equal(depoisDoInicio.inicio.toISOString(), '2026-12-06T23:00:00.000Z');
  assert.equal(depoisDoInicio.fim.toISOString(), '2026-12-13T23:00:00.000Z');
});

test('domingo antes das 20h ainda pertence à semana que está a terminar', () => {
  const semana = obterSemanaAtual(new Date('2026-12-06T22:30:00.000Z'));
  assert.equal(semana.id, '2026-11-29');
});

test('a semana anterior corresponde ao último ciclo concluído', () => {
  const semana = obterSemanaAnterior(new Date('2026-12-10T12:00:00.000Z'));
  assert.equal(semana.id, '2026-11-29');
});

test('conta texto e mídia, mas ignora reações e eventos internos', () => {
  assert.equal(extrairMensagemAtividade({ conversation: 'Olá!' }).contabilizavel, true);
  assert.equal(extrairMensagemAtividade({ imageMessage: {} }).contabilizavel, true);
  assert.equal(extrairMensagemAtividade({ stickerMessage: {} }).figurinha, true);
  assert.equal(extrairMensagemAtividade({ contactMessage: {} }).contabilizavel, true);
  assert.equal(extrairMensagemAtividade({ locationMessage: {} }).contabilizavel, true);
  assert.equal(extrairMensagemAtividade({ pollCreationMessage: {} }).contabilizavel, true);
  assert.equal(extrairMensagemAtividade({ reactionMessage: {} }).contabilizavel, false);
  assert.equal(extrairMensagemAtividade({ pollUpdateMessage: {} }).contabilizavel, false);
  assert.equal(extrairMensagemAtividade({ protocolMessage: {} }).contabilizavel, false);
});

test('normaliza texto antes de gerar a assinatura anti-flood', () => {
  const a = extrairMensagemAtividade({ conversation: '  BOM   DIA ' });
  const b = extrairMensagemAtividade({ conversation: 'bom dia' });
  assert.equal(a.hash, b.hash);
});

test('detecta mídia repetida pelo hash SHA-256 sem confundir anexos diferentes', () => {
  const primeira = extrairMensagemAtividade({ imageMessage: { fileSha256: Buffer.from('imagem-a') } });
  const mesma = extrairMensagemAtividade({ imageMessage: { fileSha256: Buffer.from('imagem-a') } });
  const outra = extrairMensagemAtividade({ imageMessage: { fileSha256: Buffer.from('imagem-b') } });
  assert.equal(primeira.hash, mesma.hash);
  assert.notEqual(primeira.hash, outra.hash);
});

test('remove imediatamente quando a sexta mensagem chega dentro de cinco segundos', () => {
  const agora = 5_000;
  const eventos = Array.from({ length: ANTI_FLOOD_LIMITE_VOLUME - 1 }, (_, indice) => ({
    em: new Date(agora - 4_000 + indice * 500),
    hash: 'mensagem-' + indice,
    figurinha: false,
  }));
  const resultado = avaliarAntiFloodAtividade(eventos, {
    hash: 'mensagem-final',
    figurinha: false,
  }, agora);

  assert.equal(resultado.violacao, true);
  assert.equal(resultado.motivo, 'volume');
  assert.equal(resultado.quantidade, ANTI_FLOOD_LIMITE_VOLUME);
});

test('não trata cinco mensagens em cinco segundos como flood', () => {
  const agora = 5_000;
  const eventos = Array.from({ length: 4 }, (_, indice) => ({
    em: new Date(agora - 4_000 + indice * 500),
    hash: 'mensagem-' + indice,
    figurinha: false,
  }));
  const resultado = avaliarAntiFloodAtividade(eventos, {
    hash: 'mensagem-final',
    figurinha: false,
  }, agora);

  assert.equal(resultado.violacao, false);
});

test('detecta a terceira repetição exacta em até 30 segundos', () => {
  const hash = extrairMensagemAtividade({ conversation: 'mesma mensagem' }).hash;
  const resultado = avaliarAntiFloodAtividade([
    { em: new Date(1_000), hash, figurinha: false },
    { em: new Date(2_000), hash, figurinha: false },
  ], { hash, figurinha: false }, 3_000);

  assert.equal(resultado.violacao, true);
  assert.equal(resultado.motivo, 'repeticao');
  assert.equal(resultado.quantidade, ANTI_FLOOD_LIMITE_REPETICAO);
});

test('repetições separadas por mais de 30 segundos não provocam remoção', () => {
  const hash = extrairMensagemAtividade({ conversation: 'mesma mensagem' }).hash;
  const resultado = avaliarAntiFloodAtividade([
    { em: new Date(1_000), hash, figurinha: false },
    { em: new Date(2_000), hash, figurinha: false },
  ], { hash, figurinha: false }, 40_000);

  assert.equal(resultado.violacao, false);
});

test('oito figurinhas dentro de dez minutos não são consideradas flood', () => {
  const agora = 600_000;
  const eventos = Array.from({ length: 7 }, (_, indice) => ({
    em: new Date(agora - 9 * 60_000 + indice * 1000),
    hash: null,
    figurinha: true,
  }));
  const resultado = avaliarAntiFloodAtividade(eventos, { hash: null, figurinha: true }, agora);

  assert.equal(resultado.violacao, false);
  assert.equal(resultado.motivo, null);
  assert.equal(resultado.quantidade, 0);
});

test('quinze figurinhas em dez minutos são permitidas; a décima sexta caracteriza flood', () => {
  const agora = 600_000;
  const eventos = Array.from({ length: ANTI_FLOOD_LIMITE_FIGURINHAS }, (_, indice) => ({
    em: new Date(agora - 9 * 60_000 + indice * 1000),
    hash: null,
    figurinha: true,
  }));
  const resultado = avaliarAntiFloodAtividade(eventos, { hash: null, figurinha: true }, agora);

  assert.equal(resultado.violacao, true);
  assert.equal(resultado.motivo, 'figurinhas');
  assert.equal(resultado.quantidade, ANTI_FLOOD_LIMITE_FIGURINHAS + 1);
});

test('eventos antigos não participam das janelas anti-flood', () => {
  const resultado = avaliarAntiFloodAtividade([
    { em: new Date(1_000), hash: 'antiga', figurinha: true },
  ], { hash: 'nova', figurinha: false }, 2_000_000);

  assert.equal(resultado.violacao, false);
  assert.equal(resultado.eventos.length, 1);
});

test('a assinatura da mensagem é retida no estado persistente por participante', () => {
  const mensagem = extrairMensagemAtividade({ conversation: 'estado' });
  const resultado = avaliarAntiFloodAtividade([], mensagem, 1_000_000);
  assert.equal(resultado.eventos.length, 1);
  assert.equal(resultado.eventos[0].hash, mensagem.hash);
  assert.equal(resultado.eventos[0].em.getTime(), 1_000_000);
});
