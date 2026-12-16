'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { isBotNumberBlocked, clearBotAccessCache } = require('../../src/utils/bot-access-policy');

test('bloqueia a identidade se qualquer alias PN/LID estiver marcado para uso do bot', async () => {
  clearBotAccessCache();
  let query;
  const Usuario = {
    findOne(value) {
      query = value;
      return {
        select() { return this; },
        async lean() { return { idWhatsApp: '5511999999999@s.whatsapp.net' }; },
      };
    },
  };

  const blocked = await isBotNumberBlocked(Usuario, [
    '5511999999999@s.whatsapp.net',
    '123456789@lid',
    '5511999999999@s.whatsapp.net',
  ]);

  assert.equal(blocked, true);
  assert.deepEqual(query.idWhatsApp.$in, [
    '123456789@lid',
    '5511999999999@s.whatsapp.net',
  ]);
  assert.equal(query.botBloqueado, true);
});

test('usa cache curto para evitar consulta MongoDB em cada mensagem', async () => {
  clearBotAccessCache();
  let calls = 0;
  const Usuario = {
    findOne() {
      calls += 1;
      return { select() { return this; }, async lean() { return null; } };
    },
  };

  assert.equal(await isBotNumberBlocked(Usuario, ['5511999999999@s.whatsapp.net']), false);
  assert.equal(await isBotNumberBlocked(Usuario, ['5511999999999@s.whatsapp.net']), false);
  assert.equal(calls, 1);
});

test('não consulta o banco quando não existe identificador utilizável', async () => {
  clearBotAccessCache();
  const Usuario = { findOne() { throw new Error('não deveria consultar'); } };
  assert.equal(await isBotNumberBlocked(Usuario, [null, '', 'texto']), false);
});

test('propaga falhas do banco para que o roteador possa registrar o problema', async () => {
  clearBotAccessCache();
  const Usuario = {
    findOne() {
      return { select() { return this; }, async lean() { throw new Error('database unavailable'); } };
    },
  };
  await assert.rejects(
    isBotNumberBlocked(Usuario, ['5511999999999@s.whatsapp.net']),
    /database unavailable/
  );
});
