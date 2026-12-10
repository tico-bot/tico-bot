'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const stringWidth = require('string-width');
const { handleApagarMsg } = require('./moderacao');

const group = '120363333333333333@g.us';
const admin = '5511888888888@s.whatsapp.net';
const target = '5511999999999@s.whatsapp.net';

function makeHarness({ replyToMessage = false, deletionError = null } = {}) {
  global._groupMetadataCache?.delete(group);
  const calls = [];
  const replies = [];
  const sock = {
    async groupMetadata() {
      return { participants: [{ id: admin, admin: 'admin' }, { id: target, admin: null }] };
    },
    async sendMessage(_jid, payload, options) {
      calls.push({ payload, options });
      if (payload.delete && deletionError) throw deletionError;
      replies.push(payload);
    },
  };
  const msg = {
    key: { remoteJid: group, participant: admin, id: 'command-message' },
    message: {},
  };
  const content = {
    extendedTextMessage: {
      text: '/apagarmsg',
      contextInfo: replyToMessage
        ? { stanzaId: 'quoted-message-123', participant: target, mentionedJid: [] }
        : { mentionedJid: [] },
    },
  };
  return { sock, msg, content, calls, replies };
}

function assertCabecalho(texto, titulo) {
  const linhas = texto.split(/\r?\n/u);
  const ornamento = '⋆｡𖦹°⭒✦⭒°𖦹｡⋆';
  const molduraBase = `┏${'┉'.repeat(9)}${ornamento}${'┉'.repeat(9)}┓`;
  const linhaTitulo = `┋✦ ${titulo} ✦`;
  const extensao = Math.ceil(Math.max(0, stringWidth(linhaTitulo) - stringWidth(molduraBase)) / 2);
  const margem = '┉'.repeat(9 + extensao);
  const superior = `┏${margem}${ornamento}${margem}┓`;
  const inferior = `┗${margem}${ornamento}${margem}┛`;

  assert.equal(linhas[0], superior);
  assert.equal(linhas[1], linhaTitulo);
  assert.equal(linhas[2], inferior);
  assert.equal(stringWidth(superior), stringWidth(inferior));
  assert.equal(stringWidth(superior), stringWidth(linhas.at(-1)));
}

test('ajuda de /apagarmsg usa o cabeçalho compacto aprovado', async () => {
  const h = makeHarness();

  await handleApagarMsg(h.sock, h.msg, h.content, group);

  const resposta = h.replies.at(-1).text;
  assertCabecalho(resposta, '🗑️ APAGAR MENSAGEM');
  assert.match(resposta, /COMO USAR/u);
  assert.match(resposta, /responda à mensagem desejada/u);
  assert.match(resposta, /Tico precisa ser administrador/u);
});

test('falha de /apagarmsg apresenta o cartão de erro compacto', async () => {
  const h = makeHarness({
    replyToMessage: true,
    deletionError: new Error('permissão insuficiente'),
  });

  await handleApagarMsg(h.sock, h.msg, h.content, group);

  const resposta = h.replies.at(-1).text;
  assertCabecalho(resposta, '⚠️ FALHA AO APAGAR');
  assert.match(resposta, /Não consegui apagar a mensagem/u);
  assert.match(resposta, /Tico Bot precisa ser administrador do grupo/u);
  assert.deepEqual(h.calls[0].payload.delete, {
    remoteJid: group,
    fromMe: false,
    id: 'quoted-message-123',
    participant: target,
  });
});

test('sucesso de /apagarmsg mantém a reação de confirmação sem enviar cartão extra', async () => {
  const h = makeHarness({ replyToMessage: true });

  await handleApagarMsg(h.sock, h.msg, h.content, group);

  assert.deepEqual(h.calls[0].payload.delete, {
    remoteJid: group,
    fromMe: false,
    id: 'quoted-message-123',
    participant: target,
  });
  assert.deepEqual(h.replies.at(-1).react, { text: '✅', key: h.msg.key });
  assert.equal(h.replies.some(reply => typeof reply.text === 'string'), false);
});
