'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const WebP = require('node-webpmux');
const {
  STICKER_PACK_NAME,
  STICKER_PACK_PHONE,
  installTicoStickerMetadata,
} = require('../../src/utils/sticker-metadata');
const {
  handleRenomearFig,
  handleRoubarFig,
  handleRenameSticker,
  MAX_DESCRIPTION_LENGTH,
} = require('../../src/handlers/renomearfig');

const jid = 'renomearfig-test@g.us';
const sender = '5565990000000@s.whatsapp.net';

function makeMessage() {
  return {
    key: { remoteJid: jid, participant: sender, id: 'command-1' },
    message: {},
  };
}

function makeContent(withSticker = true) {
  const contextInfo = {
    stanzaId: 'quoted-sticker-1',
    participant: sender,
    quotedMessage: withSticker ? { stickerMessage: { mimetype: 'image/webp' } } : { imageMessage: {} },
  };
  return { extendedTextMessage: { text: '/renomearfig texto', contextInfo } };
}

function makeSocket() {
  const sock = {
    sent: [],
    async sendMessage(...args) {
      this.sent.push(args);
      return { key: { id: 'sent-' + this.sent.length } };
    },
  };
  installTicoStickerMetadata(sock);
  return sock;
}

async function readStickerMetadata(buffer) {
  const image = new WebP.Image();
  await image.load(buffer);
  const length = image.exif.readUIntLE(14, 4);
  return JSON.parse(image.exif.subarray(22, 22 + length).toString('utf8'));
}

async function createSticker() {
  return sharp({
    create: {
      width: 160,
      height: 160,
      channels: 4,
      background: { r: 70, g: 130, b: 190, alpha: 1 },
    },
  }).webp().toBuffer();
}

test('renomeia uma figurinha citada, mantendo o Tico, o telefone e adicionando descrição e autor', async () => {
  const sock = makeSocket();
  const msg = makeMessage();
  const content = makeContent(true);
  const sourceSticker = await createSticker();
  let downloaderCalled = false;

  const result = await handleRenomearFig(
    sock,
    msg,
    content,
    jid,
    '/renomearfig Minha figurinha especial',
    'Fulano',
    new Map(),
    {
      async downloadMediaMessage(quotedMsg, mode) {
        downloaderCalled = true;
        assert.equal(mode, 'buffer');
        assert.equal(quotedMsg.message.stickerMessage.mimetype, 'image/webp');
        assert.equal(quotedMsg.key.id, 'quoted-sticker-1');
        return sourceSticker;
      },
    },
  );

  assert.equal(result, true);
  assert.equal(downloaderCalled, true);
  assert.equal(sock.sent.length, 2);

  const metadata = await readStickerMetadata(sock.sent[0][1].sticker);
  assert.equal(metadata['sticker-pack-name'], STICKER_PACK_NAME);
  assert.ok(metadata['sticker-pack-name'].includes(STICKER_PACK_PHONE));
  assert.match(metadata['sticker-pack-publisher'], /Descrição: Minha figurinha especial/);
  assert.match(metadata['sticker-pack-publisher'], /Feito por: Fulano/);
  assert.deepEqual(sock.sent[1][1].react.text, '✅');
});

test('renomeia figurinha sonora preservando o áudio incorporado', async () => {
  const sock = makeSocket();
  const msg = makeMessage();
  const sourceSticker = await createSticker();
  const sourceAudio = Buffer.alloc(256, 7);
  const quotedSticker = {
    stickerMessage: {
      mimetype: 'image/webp',
      audioMessage: {
        mimetype: 'audio/ogg; codecs=opus',
        seconds: 3,
        ptt: false,
        fileLength: 256,
      },
    },
  };
  const content = {
    extendedTextMessage: {
      text: '/renomearfig figurinha com som',
      contextInfo: {
        stanzaId: 'quoted-sound-sticker',
        participant: sender,
        quotedMessage: quotedSticker,
      },
    },
  };
  const downloadedTypes = [];

  const result = await handleRenomearFig(
    sock,
    msg,
    content,
    jid,
    '/renomearfig Figurinha sonora renomeada',
    'Fulano',
    new Map(),
    {
      async downloadMediaMessage(quotedMsg, mode) {
        assert.equal(mode, 'buffer');
        if (quotedMsg.message.stickerMessage) {
          downloadedTypes.push('sticker');
          return sourceSticker;
        }
        if (quotedMsg.message.audioMessage) {
          downloadedTypes.push('audio');
          assert.equal(quotedMsg.message.audioMessage.mimetype, 'audio/ogg; codecs=opus');
          return sourceAudio;
        }
        throw new Error('Tipo de mídia inesperado.');
      },
    },
  );

  assert.equal(result, true);
  assert.deepEqual(downloadedTypes, ['sticker', 'audio']);
  assert.equal(sock.sent.length, 2);

  const payload = sock.sent[0][1];
  assert.ok(Buffer.isBuffer(payload.sticker));
  assert.deepEqual(payload.stickerAudio.audio, sourceAudio);
  assert.equal(payload.stickerAudio.seconds, 3);
  assert.equal(payload.stickerAudio.mimetype, 'audio/ogg; codecs=opus');

  const metadata = await readStickerMetadata(payload.sticker);
  assert.match(metadata['sticker-pack-publisher'], /Descrição: Figurinha sonora renomeada/);
  assert.match(metadata['sticker-pack-publisher'], /Feito por: Fulano/);
  assert.deepEqual(sock.sent[1][1].react.text, '✅');
});

test('exige uma descrição e resposta directa a uma figurinha', async () => {
  const sock = makeSocket();
  const msg = makeMessage();

  const noDescription = await handleRenomearFig(
    sock, msg, makeContent(true), jid, '/renamefig', 'Fulano', new Map(),
    { async downloadMediaMessage() { throw new Error('não deveria baixar'); } },
  );
  assert.equal(noDescription, false);
  assert.match(sock.sent[0][1].text, /Minha descrição/);

  const noSticker = await handleRenomearFig(
    sock, msg, makeContent(false), jid, '/renamefig texto', 'Fulano', new Map(),
    { async downloadMediaMessage() { throw new Error('não deveria baixar'); } },
  );
  assert.equal(noSticker, false);
  assert.match(sock.sent[1][1].text, /Responda directamente/);
});

test('recusa descrições acima de 120 caracteres sem baixar a mídia', async () => {
  const sock = makeSocket();
  const msg = makeMessage();
  const result = await handleRenomearFig(
    sock,
    msg,
    makeContent(true),
    jid,
    '/renomearfig ' + 'x'.repeat(MAX_DESCRIPTION_LENGTH + 1),
    'Fulano',
    new Map(),
    { async downloadMediaMessage() { throw new Error('não deveria baixar'); } },
  );

  assert.equal(result, false);
  assert.match(sock.sent[0][1].text, /120 caracteres/);
});

test('/roubarfig copia a figurinha e registra o autor do comando sem descrição adicional', async () => {
  const sock = makeSocket();
  const msg = makeMessage();
  msg.pushName = 'Nome original da mensagem';
  const content = makeContent(true);
  const sourceSticker = await createSticker();
  let downloaderCalled = false;

  const result = await handleRoubarFig(
    sock,
    msg,
    content,
    jid,
    '/roubarfig',
    'Pessoa que usou o comando',
    new Map(),
    {
      async downloadMediaMessage(quotedMsg, mode) {
        downloaderCalled = true;
        assert.equal(mode, 'buffer');
        assert.equal(quotedMsg.key.id, 'quoted-sticker-1');
        return sourceSticker;
      },
    },
  );

  assert.equal(result, true);
  assert.equal(downloaderCalled, true);
  assert.equal(sock.sent.length, 2);

  const payload = sock.sent[0][1];
  assert.ok(Buffer.isBuffer(payload.sticker));
  const metadata = await readStickerMetadata(payload.sticker);
  assert.equal(metadata['sticker-pack-name'], STICKER_PACK_NAME);
  assert.ok(metadata['sticker-pack-name'].includes(STICKER_PACK_PHONE));
  assert.doesNotMatch(metadata['sticker-pack-publisher'], /Descrição:/);
  assert.match(metadata['sticker-pack-publisher'], /Feito por: Pessoa que usou o comando/);
  assert.doesNotMatch(metadata['sticker-pack-publisher'], /Nome original da mensagem/);
  assert.equal(sock.sent[1][1].react.text, '✅');
});

test('/roubarfig informa que deve responder diretamente a uma figurinha', async () => {
  const sock = makeSocket();
  const result = await handleRoubarFig(
    sock,
    makeMessage(),
    makeContent(false),
    jid,
    '/roubarfig',
    'Pessoa Teste',
    new Map(),
    { async downloadMediaMessage() { throw new Error('não deveria baixar'); } },
  );

  assert.equal(result, false);
  assert.match(sock.sent[0][1].text, /Responda diretamente à \*figurinha\*/);
});

test('!rename coloca o texto em destaque e deixa somente Tico Bot como publicador', async () => {
  const sock = makeSocket();
  const msg = makeMessage();
  const sourceSticker = await createSticker();

  const result = await handleRenameSticker(
    sock,
    msg,
    makeContent(true),
    jid,
    '!rename lipe strick',
    'Nome de quem enviou o comando',
    new Map(),
    {
      async downloadMediaMessage(quotedMsg, mode) {
        assert.equal(mode, 'buffer');
        assert.equal(quotedMsg.key.id, 'quoted-sticker-1');
        return sourceSticker;
      },
    },
  );

  assert.equal(result, true);
  const metadata = await readStickerMetadata(sock.sent[0][1].sticker);
  assert.equal(metadata['sticker-pack-name'], 'lipe strick');
  assert.equal(metadata['sticker-pack-publisher'], 'Tico Bot');
  assert.equal(metadata['sticker-pack-id'], 'com.tico.whatsapp.stickers');
  assert.equal(sock.sent[1][1].react.text, '✅');
});

test('!rename preserva o áudio incorporado na figurinha sonora', async () => {
  const sock = makeSocket();
  const msg = makeMessage();
  const sourceSticker = await createSticker();
  const sourceAudio = Buffer.alloc(256, 9);
  const quotedSticker = {
    stickerMessage: {
      mimetype: 'image/webp',
      audioMessage: {
        mimetype: 'audio/ogg; codecs=opus',
        seconds: 4,
        ptt: false,
        fileLength: 256,
      },
    },
  };
  const content = {
    extendedTextMessage: {
      text: '!rename tema novo',
      contextInfo: {
        stanzaId: 'quoted-rename-sound',
        participant: sender,
        quotedMessage: quotedSticker,
      },
    },
  };

  const result = await handleRenameSticker(
    sock,
    msg,
    content,
    jid,
    '!rename tema novo',
    'Participante',
    new Map(),
    {
      async downloadMediaMessage(quotedMsg, mode) {
        assert.equal(mode, 'buffer');
        if (quotedMsg.message.stickerMessage) return sourceSticker;
        if (quotedMsg.message.audioMessage) return sourceAudio;
        throw new Error('Tipo de mídia inesperado.');
      },
    },
  );

  assert.equal(result, true);
  const payload = sock.sent[0][1];
  assert.deepEqual(payload.stickerAudio.audio, sourceAudio);
  assert.equal(payload.stickerAudio.seconds, 4);
  const metadata = await readStickerMetadata(payload.sticker);
  assert.equal(metadata['sticker-pack-name'], 'tema novo');
  assert.equal(metadata['sticker-pack-publisher'], 'Tico Bot');
});

test('!rename exige texto e resposta directa a uma figurinha', async () => {
  const sock = makeSocket();
  const msg = makeMessage();

  const noText = await handleRenameSticker(
    sock, msg, makeContent(true), jid, '!rename', 'Pessoa', new Map(),
    { async downloadMediaMessage() { throw new Error('não deveria baixar'); } },
  );
  assert.equal(noText, false);
  assert.match(sock.sent[0][1].text, /!rename Seu texto/);

  const noSticker = await handleRenameSticker(
    sock, msg, makeContent(false), jid, '!rename título', 'Pessoa', new Map(),
    { async downloadMediaMessage() { throw new Error('não deveria baixar'); } },
  );
  assert.equal(noSticker, false);
  assert.match(sock.sent[1][1].text, /figurinha.*rename/i);
});

test('router e menu de figurinhas documentam o /rename e o /roubarfig', () => {
  const router = fs.readFileSync(path.resolve(__dirname, '../../src/router.js'), 'utf8');
  const menu = fs.readFileSync(path.resolve(__dirname, '../../src/handlers/midia/figurinha.js'), 'utf8');

  assert.match(router, /matchCmd\(cmdWord, 'rename'\)[\s\S]{0,180}handleRenameSticker/);
  assert.match(router, /matchCmd\(cmdWord, 'roubarfig'\)[\s\S]{0,180}handleRoubarFig/);
  assert.match(menu, /\$\{P\}rename <texto> — destaca o texto nos metadados/);
  assert.match(menu, /\$\{P\}roubarfig — responde a uma figurinha/);
});

test('não envia dados inválidos como figurinha', async () => {
  const sock = makeSocket();
  const result = await handleRenomearFig(
    sock,
    makeMessage(),
    makeContent(true),
    jid,
    '/renomearfig descrição',
    'Fulano',
    new Map(),
    { async downloadMediaMessage() { return Buffer.from('não é WebP'); } },
  );

  assert.equal(result, false);
  assert.equal(sock.sent.some(([, payload]) => Boolean(payload.sticker)), false);
  assert.match(sock.sent[sock.sent.length - 1][1].text, /não consegui renomear/i);
});
