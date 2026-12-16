'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  criarEstadoRateLimitGrupo,
  escolherChaveParticipante,
} = require('../../src/utils/group-rate-limits');

const grupoA = '120363000000000000@g.us';
const grupoB = '120363000000000001@g.us';
const usuario = '5511999999999@s.whatsapp.net';

function normalizar(jid) {
  return typeof jid === 'string' ? jid.split(':')[0].toLowerCase() : null;
}

test('Slow Mode libera a primeira mensagem e aplica o intervalo exato por grupo e usuário', () => {
  let agora = 1000;
  const state = criarEstadoRateLimitGrupo({ now: () => agora });

  assert.deepEqual(state.verificarSlowMode(grupoA, usuario, 5000), {
    permitido: true, restanteMs: 0,
  });
  agora += 4999;
  assert.deepEqual(state.verificarSlowMode(grupoA, usuario, 5000), {
    permitido: false, restanteMs: 1,
  });
  agora += 1;
  assert.equal(state.verificarSlowMode(grupoA, usuario, 5000).permitido, true);
  assert.equal(state.verificarSlowMode(grupoB, usuario, 5000).permitido, true);
  assert.equal(state.verificarSlowMode(grupoA, '5511888888888@s.whatsapp.net', 5000).permitido, true);
});

test('tentativas bloqueadas não renovam o prazo do Slow Mode', () => {
  let agora = 10_000;
  const state = criarEstadoRateLimitGrupo({ now: () => agora });
  state.verificarSlowMode(grupoA, usuario, 10_000);

  agora += 9000;
  assert.equal(state.verificarSlowMode(grupoA, usuario, 10_000).permitido, false);
  agora += 1000;
  assert.equal(state.verificarSlowMode(grupoA, usuario, 10_000).permitido, true);
});

test('Slow Mode recupera-se de relógio do sistema ajustado para trás', () => {
  let agora = 50_000;
  const state = criarEstadoRateLimitGrupo({ now: () => agora });
  state.verificarSlowMode(grupoA, usuario, 10_000);
  agora = 1000;
  assert.equal(state.verificarSlowMode(grupoA, usuario, 10_000).permitido, true);
});

test('Anti-Flood usa janela deslizante e só excede depois do limite configurado', () => {
  let agora = 1000;
  const state = criarEstadoRateLimitGrupo({ now: () => agora });
  for (let i = 0; i < 5; i += 1) {
    assert.equal(state.verificarAntiFlood(grupoA, usuario, 5, 10_000).excedido, false);
    agora += 1000;
  }
  const excesso = state.verificarAntiFlood(grupoA, usuario, 5, 10_000);
  assert.equal(excesso.excedido, true);
  assert.equal(excesso.quantidade, 6);
  agora += 5000;
  const aindaAcima = state.verificarAntiFlood(grupoA, usuario, 5, 10_000);
  assert.equal(aindaAcima.excedido, true);
  agora += 5000;
  const janelaRenovada = state.verificarAntiFlood(grupoA, usuario, 5, 10_000);
  assert.equal(janelaRenovada.excedido, false);
});

test('oito mensagens distribuídas por dez minutos não caracterizam flood', () => {
  let agora = 1000;
  const state = criarEstadoRateLimitGrupo({ now: () => agora });

  for (let i = 0; i < 8; i += 1) {
    const resultado = state.verificarAntiFlood(grupoA, usuario, 10, 60_000);
    assert.equal(resultado.excedido, false);
    agora += 75_000;
  }
});

test('Anti-Flood não mistura grupos nem participantes diferentes', () => {
  let agora = 1000;
  const state = criarEstadoRateLimitGrupo({ now: () => agora });
  for (let i = 0; i < 6; i += 1) {
    state.verificarAntiFlood(grupoA, usuario, 5, 10_000);
    agora += 100;
  }
  assert.equal(state.verificarAntiFlood(grupoB, usuario, 5, 10_000).excedido, false);
  assert.equal(state.verificarAntiFlood(grupoA, '5511888888888@s.whatsapp.net', 5, 10_000).excedido, false);
});

test('a ação de remoção por flood é reivindicada apenas uma vez durante o cooldown', () => {
  let agora = 1000;
  const state = criarEstadoRateLimitGrupo({ now: () => agora, actionCooldownMs: 30_000 });
  assert.equal(state.reivindicarAcaoAntiFlood(grupoA, usuario), true);
  assert.equal(state.reivindicarAcaoAntiFlood(grupoA, usuario), false);
  agora += 29_999;
  assert.equal(state.reivindicarAcaoAntiFlood(grupoA, usuario), false);
  agora += 1;
  assert.equal(state.reivindicarAcaoAntiFlood(grupoA, usuario), true);
});

test('limparGrupo remove estados e travas somente do grupo indicado', () => {
  let agora = 1000;
  const state = criarEstadoRateLimitGrupo({ now: () => agora });
  state.verificarSlowMode(grupoA, usuario, 5000);
  state.verificarAntiFlood(grupoA, usuario, 2, 10_000);
  state.reivindicarAcaoAntiFlood(grupoA, usuario);
  state.verificarSlowMode(grupoB, usuario, 5000);

  state.limparGrupo(grupoA);
  assert.equal(state.verificarSlowMode(grupoA, usuario, 5000).permitido, true);
  assert.equal(state.verificarSlowMode(grupoB, usuario, 5000).permitido, false);
  assert.equal(state.reivindicarAcaoAntiFlood(grupoA, usuario), true);
});

test('identidade PN prevalece sobre LID para impedir contorno do limite', () => {
  const pn = '5511999999999@s.whatsapp.net';
  const lid = '123456789@lid';
  assert.equal(escolherChaveParticipante(lid, [pn], normalizar), pn);
  assert.equal(escolherChaveParticipante(pn, [lid], normalizar), pn);
  assert.equal(escolherChaveParticipante(lid, [], normalizar), lid);
});

test('só confirma remoção quando o WhatsApp responde com status 200 para o alvo', () => {
  const { avaliarResultadoRemocaoGrupo } = require('../../src/utils/group-rate-limits');
  const resposta = [
    { jid: usuario, status: '200' },
    { jid: '5511888888888@s.whatsapp.net', status: '403' },
  ];
  assert.deepEqual(
    avaliarResultadoRemocaoGrupo(resposta, usuario, normalizar),
    { confirmado: true, status: '200' },
  );
  assert.deepEqual(
    avaliarResultadoRemocaoGrupo([{ jid: usuario, status: 403 }], usuario, normalizar),
    { confirmado: false, status: 403 },
  );
  assert.deepEqual(
    avaliarResultadoRemocaoGrupo(undefined, usuario, normalizar),
    { confirmado: false, status: null },
  );
  assert.deepEqual(
    avaliarResultadoRemocaoGrupo([{ status: 200 }, { status: 200 }], usuario, normalizar),
    { confirmado: false, status: null },
  );
});
