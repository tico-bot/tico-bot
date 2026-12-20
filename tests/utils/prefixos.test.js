'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const GrupoConfig = require('../../src/models/groups/GrupoConfig');
const {
  getGroupPrefix,
  isValidGroupPrefix,
  setGroupPrefix,
} = require('../../src/utils/config/prefixos');

test('aceita apenas um número ou símbolo como prefixo', () => {
  for (const prefixo of ['!', '.', '/', ',', '#', '$', '?', '7', '0', '⚡']) {
    assert.equal(isValidGroupPrefix(prefixo), true, prefixo + ' deve ser válido');
  }

  for (const prefixo of ['a', 'Z', 'á', 'abc', '12', '!!', ' ', '\n', '💥🔥', '👨‍👩‍👧‍👦']) {
    assert.equal(isValidGroupPrefix(prefixo), false, JSON.stringify(prefixo) + ' deve ser inválido');
  }
});

test('o schema do grupo rejeita letras e prefixos com mais de um caractere', async () => {
  for (const prefixo of ['a', 'ab', '12', '!!', ' ']) {
    const grupo = new GrupoConfig({ idGrupo: '120363000000000001@g.us', prefixo });
    const erro = await grupo.validate().then(() => null, error => error);
    assert.ok(erro?.errors?.prefixo, JSON.stringify(prefixo) + ' deve falhar na validação');
  }

  const grupoValido = new GrupoConfig({ idGrupo: '120363000000000001@g.us', prefixo: '⚡' });
  const erro = await grupoValido.validate().then(() => null, error => error);
  assert.equal(erro, null);
});

test('persiste e activa imediatamente o novo prefixo sem reiniciar o processo', async () => {
  const jid = '120363000000000002@g.us';
  const original = GrupoConfig.findOneAndUpdate;
  let chamada;
  GrupoConfig.findOneAndUpdate = async (...args) => { chamada = args; return {}; };

  try {
    await setGroupPrefix(jid, '$');
    assert.equal(chamada[0].idGrupo, jid);
    assert.equal(chamada[1].$set.prefixo, '$');
    assert.equal(chamada[2].runValidators, true);
    assert.equal(getGroupPrefix(jid), '$');
    await assert.rejects(setGroupPrefix(jid, 'a'), /Prefixo inválido/u);
  } finally {
    GrupoConfig.findOneAndUpdate = original;
  }
});


test('identifica e extrai comandos com o prefixo efetivamente utilizado', async () => {
  const jid = '120363000000000003@g.us';
  const original = GrupoConfig.findOneAndUpdate;
  GrupoConfig.findOneAndUpdate = async () => ({});

  try {
    await setGroupPrefix(jid, '$');
    const { getCommandPrefix, matchCmd, extractArgs } = require('../../src/utils/config/prefixos');

    assert.equal(getCommandPrefix('$permlink example.com', 'permlink', jid), '$');
    assert.equal(matchCmd('$permlink example.com', 'permlink', jid), true);
    assert.equal(extractArgs('$permlink example.com', 'permlink', jid), 'example.com');
    assert.equal(getCommandPrefix('!permlink example.com', 'permlink', jid), '!');
    assert.equal(getCommandPrefix('§permlink example.com', 'permlink', jid), null);
    assert.equal(matchCmd('$permalink example.com', 'permlink', jid), false);
    assert.equal(extractArgs('$permlinkish example.com', 'permlink', jid), '$permlinkish example.com');
  } finally {
    await setGroupPrefix(jid, '!');
    GrupoConfig.findOneAndUpdate = original;
  }
});
