'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const policy = require('../../src/utils/anti-flood-policy');

const groupA = '120363000000000000@g.us';
const groupB = '120363000000000001@g.us';
const user = '5511999999999@s.whatsapp.net';

test('classifica figurinhas, mídias e mensagens de texto', () => {
  assert.equal(policy.classificarTipoMensagem({ stickerMessage: {} }), 'figurinha');
  assert.equal(policy.classificarTipoMensagem({ imageMessage: {} }), 'midia');
  assert.equal(policy.classificarTipoMensagem({ conversation: 'olá' }), 'texto');
});

test('primeira violação avisa e a reincidência aplica restrição temporária', () => {
  const now = 1000;
  assert.deepEqual(policy.registrarViolacao(groupA, user, [], now), {
    acao: 'aviso',
    strikes: 1,
    restanteMs: 0,
  });

  const result = policy.registrarViolacao(groupA, user, [], now + 30_000);
  assert.equal(result.acao, 'restricao');
  assert.equal(result.strikes, 2);
  assert.equal(result.restanteMs, 60_000);
  assert.equal(policy.temRestricao(groupA, user, [], now + 31_000), true);
  assert.equal(policy.temRestricao(groupA, user, [], now + 91_000), false);
});

test('a remoção só é reivindicada se o membro continuar a enviar mensagens durante a restrição', () => {
  const now = 50_000;
  policy.limpar(groupA, user);
  policy.registrarViolacao(groupA, user, [], now);
  policy.registrarViolacao(groupA, user, [], now + 1);

  const one = policy.verificarRestricao(groupA, user, [], now + 2);
  const two = policy.verificarRestricao(groupA, user, [], now + 3);
  const three = policy.verificarRestricao(groupA, user, [], now + 4);
  const four = policy.verificarRestricao(groupA, user, [], now + 5);

  assert.equal(one.ativo, true);
  assert.equal(one.remover, false);
  assert.equal(two.remover, false);
  assert.equal(three.remover, true);
  assert.equal(four.remover, false);
});

test('limparGrupo remove apenas as sanções do grupo indicado', () => {
  const now = 200_000;
  policy.limpar(groupA, user);
  policy.limpar(groupB, user);
  policy.registrarViolacao(groupA, user, [], now);
  policy.registrarViolacao(groupA, user, [], now + 1);
  policy.registrarViolacao(groupB, user, [], now);
  policy.registrarViolacao(groupB, user, [], now + 1);

  policy.limparGrupo(groupA);
  assert.equal(policy.verificarRestricao(groupA, user, [], now + 2).ativo, false);
  assert.equal(policy.verificarRestricao(groupB, user, [], now + 2).ativo, true);
});

test('a restrição expira depois de 60 segundos e o estado é isolado por grupo', () => {
  const now = 100_000;
  policy.limpar(groupA, user);
  policy.limpar(groupB, user);
  policy.registrarViolacao(groupA, user, [], now);
  policy.registrarViolacao(groupA, user, [], now + 1);

  assert.equal(policy.verificarRestricao(groupB, user, [], now + 2).ativo, false);
  assert.equal(policy.verificarRestricao(groupA, user, [], now + 60_002).ativo, false);
});
