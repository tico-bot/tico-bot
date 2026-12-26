'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const stringWidth = require('string-width');
const { handleApagarMsg } = require('../../../src/handlers/grupo/moderacao');

const group = '120363333333333333@g.us';
const admin = '5511888888888@s.whatsapp.net';
const target = '5511999999999@s.whatsapp.net';

function makeHarness({ replyToMessage = false, deletionError = null, command = '/delete' } = {}) {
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
      text: command,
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
  const molduraBase = `┏┉${ornamento}┉┓`;
  const linhaTitulo = `┋✦ ${titulo} ✦`;
  const extensao = Math.ceil(Math.max(0, stringWidth(linhaTitulo) - stringWidth(molduraBase)) / 2);
  const margem = '┉'.repeat(1 + extensao);
  const superior = `┏${margem}${ornamento}${margem}┓`;
  const inferior = `┗${margem}${ornamento}${margem}┛`;

  assert.equal(linhas[0], superior);
  assert.equal(linhas[1], linhaTitulo);
  assert.equal(linhas[2], inferior);
  assert.equal(stringWidth(superior), stringWidth(inferior));
  assert.equal(stringWidth(superior), stringWidth(linhas.at(-1)));
}

test('ajuda de /delete usa o nome principal e o cabeçalho compacto aprovado', async () => {
  const h = makeHarness();

  await handleApagarMsg(h.sock, h.msg, h.content, group);

  const resposta = h.replies.at(-1).text;
  const textoSemQuebras = resposta.split(String.fromCharCode(10)).map(linha => linha.replace(/^┋[ ]*/u, '')).join(' ');
  assertCabecalho(resposta, '🗑️ APAGAR MENSAGEM');
  assert.match(textoSemQuebras, /COMO USAR/u);
  assert.ok(textoSemQuebras.includes('/delete (responder à mensagem)'));
  assert.match(textoSemQuebras, /responda à mensagem desejada/u);
  assert.match(textoSemQuebras, /Tico precisa ser administrador/u);
});

test('falha de /delete apresenta o cartão de erro compacto', async () => {
  const h = makeHarness({
    replyToMessage: true,
    deletionError: new Error('permissão insuficiente'),
  });

  await handleApagarMsg(h.sock, h.msg, h.content, group);

  const resposta = h.replies.at(-1).text;
  const textoSemQuebras = resposta.split(String.fromCharCode(10)).map(linha => linha.replace(/^┋[ ]*/u, '')).join(' ');
  assertCabecalho(resposta, '⚠️ FALHA AO APAGAR');
  assert.match(textoSemQuebras, /Não consegui apagar a mensagem/u);
  assert.match(textoSemQuebras, /Tico Bot precisa ser administrador do grupo/u);
  assert.deepEqual(h.calls[0].payload.delete, {
    remoteJid: group,
    fromMe: false,
    id: 'quoted-message-123',
    participant: target,
  });
});

test('ajuda do atalho /d apresenta o comando principal /delete', async () => {
  const h = makeHarness({ command: '/d' });

  await handleApagarMsg(h.sock, h.msg, h.content, group);

  const resposta = h.replies.at(-1).text;
  const textoSemQuebras = resposta.split(String.fromCharCode(10)).map(linha => linha.replace(/^┋[ ]*/u, '')).join(' ');
  assert.ok(textoSemQuebras.includes('/delete (responder à mensagem)'));
  assert.equal(textoSemQuebras.includes('/apagarmsg'), false);
});

test('sucesso de /delete mantém a reação de confirmação sem enviar cartão extra', async () => {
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
