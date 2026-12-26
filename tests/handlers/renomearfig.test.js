'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
process.env.TICO_SOUND_STICKER_CACHE_FILE = path.join(os.tmpdir(), 'tico-sound-cache-handler-' + process.pid + '.json');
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
const { cacheSoundStickerMessage, clearSoundStickerCache } = require('../../src/services/tico-media/sound-sticker-cache');
test.after(() => {
  try { fs.rmSync(process.env.TICO_SOUND_STICKER_CACHE_FILE, { force: true }); } catch { /* ignore */ }
  delete process.env.TICO_SOUND_STICKER_CACHE_FILE;
});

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
  return { extendedTextMessage: { text: '/rename texto', contextInfo } };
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

function createSoundAudio(length = 256, fill = 7) {
  const audio = Buffer.alloc(length, fill);
  Buffer.from('OggS').copy(audio, 0);
  Buffer.from('OpusHead').copy(audio, 28);
  return audio;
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
    '/rename Minha figurinha especial',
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

test('renomeia figurinha sonora usando o campo nativo sound do Baileys', async () => {
  const sock = makeSocket();
  const msg = makeMessage();
  const sourceSticker = await createSticker();
  const sourceAudio = createSoundAudio(256, 7);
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
      text: '/rename figurinha com som',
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
    '/rename Figurinha sonora renomeada',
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
  assert.deepEqual(payload.sound, sourceAudio);
  assert.equal(payload.stickerAudio, undefined);

  const metadata = await readStickerMetadata(payload.sticker);
  assert.match(metadata['sticker-pack-publisher'], /Descrição: Figurinha sonora renomeada/);
  assert.match(metadata['sticker-pack-publisher'], /Feito por: Fulano/);
  assert.deepEqual(sock.sent[1][1].react.text, '✅');
});

test('exige uma descrição e resposta directa a uma figurinha', async () => {
  const sock = makeSocket();
  const msg = makeMessage();

  const noDescription = await handleRenomearFig(
    sock, msg, makeContent(true), jid, '/rename', 'Fulano', new Map(),
    { async downloadMediaMessage() { throw new Error('não deveria baixar'); } },
  );
  assert.equal(noDescription, false);
  assert.match(sock.sent[0][1].text, /Minha descrição/);

  const noSticker = await handleRenomearFig(
    sock, msg, makeContent(false), jid, '/rename texto', 'Fulano', new Map(),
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
    '/rename ' + 'x'.repeat(MAX_DESCRIPTION_LENGTH + 1),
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
  const sourceAudio = createSoundAudio(256, 9);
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
  assert.deepEqual(payload.sound, sourceAudio);
  assert.equal(payload.stickerAudio, undefined);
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
    '/rename descrição',
    'Fulano',
    new Map(),
    { async downloadMediaMessage() { return Buffer.from('não é WebP'); } },
  );

  assert.equal(result, false);
  assert.equal(sock.sent.some(([, payload]) => Boolean(payload.sticker)), false);
  assert.match(sock.sent[sock.sent.length - 1][1].text, /não consegui renomear/i);
});

test('!rename and !roubarfig preserve sound and the quoted sticker key', async () => {
  const sourceSticker = await createSticker();
  const sourceAudio = createSoundAudio(512, 23);
  const commands = [
    { name: '!rename', handler: handleRenameSticker, caption: '!rename Nome novo' },
    { name: '!roubarfig', handler: handleRoubarFig, caption: '!roubarfig' },
  ];

  for (const command of commands) {
    const sock = makeSocket();
    const msg = makeMessage();
    const content = {
      extendedTextMessage: {
        text: command.caption,
        contextInfo: {
          stanzaId: 'quoted-sound-' + command.name.slice(1),
          participant: sender,
          // Simula uma figurinha enviada pelo próprio bot/usuário.
          fromMe: true,
          quotedMessage: {
            stickerMessage: {
              mimetype: 'image/webp',
              audioMessage: {
                mimetype: 'audio/ogg; codecs=opus',
                seconds: 4,
                ptt: false,
                fileLength: sourceAudio.length,
              },
            },
          },
        },
      },
    };
    const downloadedTypes = [];

    const result = await command.handler(
      sock,
      msg,
      content,
      jid,
      command.caption,
      'Pessoa que usou o comando',
      new Map(),
      {
        async downloadMediaMessage(quotedMsg, mode) {
          assert.equal(mode, 'buffer');
          assert.equal(quotedMsg.key.fromMe, true, command.name + ' deve preservar fromMe da figurinha citada');
          assert.equal(quotedMsg.key.id, 'quoted-sound-' + command.name.slice(1));
          if (quotedMsg.message.stickerMessage) {
            downloadedTypes.push('sticker');
            return sourceSticker;
          }
          if (quotedMsg.message.audioMessage) {
            downloadedTypes.push('audio');
            return sourceAudio;
          }
          throw new Error('Tipo de mídia inesperado.');
        },
      },
    );

    assert.equal(result, true, command.name + ' deve concluir o comando');
    assert.deepEqual(downloadedTypes, ['sticker', 'audio'], command.name + ' deve baixar imagem e áudio');
    const payload = sock.sent[0][1];
    assert.ok(Buffer.isBuffer(payload.sticker), command.name + ' deve reenviar o WebP');
    assert.deepEqual(payload.sound, sourceAudio, command.name + ' deve preservar o áudio original');
    assert.equal(payload.stickerAudio, undefined, command.name + ' deve usar o formato nativo sound');
    assert.equal(payload.isAnimated, true, command.name + ' deve ser enviada como figurinha animada com som');
    assert.equal(payload.width, 512);
    assert.equal(payload.height, 512);
  }
});

test('recupera áudio persistido quando a citação do WhatsApp omite a faixa sonora', async () => {
  clearSoundStickerCache();
  const sock = makeSocket();
  const msg = makeMessage();
  const sourceSticker = await createSticker();
  const sourceAudio = createSoundAudio(384, 19);
  const audioMessage = {
    mimetype: 'audio/ogg; codecs=opus',
    seconds: 5,
    fileLength: sourceAudio.length,
    mediaKey: Buffer.alloc(32, 1),
    directPath: '/sound-sticker/audio',
  };
  const originalMessage = {
    key: {
      remoteJid: jid,
      id: 'original-audio-sticker',
      fromMe: true,
      participant: sender,
    },
    message: {
      audioStickerMessage: {
        message: {
          stickerMessage: {
            mimetype: 'image/webp',
            audioMessage,
          },
        },
      },
    },
  };

  assert.equal(cacheSoundStickerMessage(originalMessage), true);

  const content = {
    extendedTextMessage: {
      text: '!rename Nome actualizado',
      contextInfo: {
        stanzaId: 'original-audio-sticker',
        participant: sender,
        // O WhatsApp omitiu audioMessage na citação, embora o original o tivesse.
        quotedMessage: { stickerMessage: { mimetype: 'image/webp' } },
      },
    },
  };
  const downloaded = [];

  const result = await handleRenomearFig(
    sock,
    msg,
    content,
    jid,
    '!rename Nome actualizado',
    'Fulano',
    new Map(),
    {
      async downloadMediaMessage(quotedMsg, mode) {
        assert.equal(mode, 'buffer');
        if (quotedMsg.message.stickerMessage) {
          downloaded.push('sticker');
          assert.equal(quotedMsg.key.id, 'original-audio-sticker');
          return sourceSticker;
        }
        if (quotedMsg.message.audioMessage) {
          downloaded.push('audio');
          assert.equal(quotedMsg.key.id, 'original-audio-sticker');
          assert.equal(quotedMsg.key.fromMe, true);
          assert.equal(quotedMsg.message.audioMessage, audioMessage);
          return sourceAudio;
        }
        throw new Error('Tipo de mídia inesperado.');
      },
    },
  );

  assert.equal(result, true);
  assert.deepEqual(downloaded, ['sticker', 'audio']);
  assert.deepEqual(sock.sent[0][1].sound, sourceAudio);
  clearSoundStickerCache();
});

test('mantém a referência do áudio em disco para figurinhas citadas após reiniciar o Tico', async () => {
  clearSoundStickerCache({ removePersisted: true });
  const audioMessage = {
    mimetype: 'audio/ogg; codecs=opus',
    seconds: 6,
    mediaKey: Buffer.alloc(32, 3),
    directPath: '/persisted/sound-sticker',
  };
  const original = {
    key: { remoteJid: jid, id: 'persistent-sound-sticker', fromMe: false, participant: sender },
    message: {
      audioStickerMessage: {
        message: { stickerMessage: { audioMessage } },
      },
    },
  };

  assert.equal(cacheSoundStickerMessage(original), true);
  const cacheModulePath = require.resolve('../../src/services/tico-media/sound-sticker-cache');
  delete require.cache[cacheModulePath];
  const restartedCache = require(cacheModulePath);
  const restored = restartedCache.getCachedSoundSticker(jid, 'persistent-sound-sticker');

  assert.ok(restored);
  assert.equal(restored.key.id, 'persistent-sound-sticker');
  assert.deepEqual(restored.audioMessage.mediaKey, audioMessage.mediaKey);
  assert.equal(restored.audioMessage.directPath, audioMessage.directPath);
  restartedCache.clearSoundStickerCache({ removePersisted: true });
});


test('/rename mantém sucesso quando a reacção falha depois do envio', async () => {
  const sock = makeSocket();
  const sendMessage = sock.sendMessage.bind(sock);
  sock.sendMessage = async function (targetJid, payload, options) {
    if (payload?.react) throw new Error('reacção indisponível');
    return sendMessage(targetJid, payload, options);
  };

  const result = await handleRenameSticker(
    sock,
    makeMessage(),
    makeContent(true),
    jid,
    '/rename Nome actualizado',
    'Fulano',
    new Map(),
    {
      async downloadMediaMessage() {
        return createSticker();
      },
    },
  );

  assert.equal(result, true);
  assert.equal(sock.sent.length, 1, 'a figurinha deve ter sido enviada antes da reacção');
  assert.ok(Buffer.isBuffer(sock.sent[0][1].sticker));
  assert.equal(sock.sent.some(([, payload]) => /Não consegui aplicar/.test(payload?.text || '')), false);
});

test('/rename mantém sucesso e tenta a reacção quando o contador falha', async () => {
  const sock = makeSocket();

  const result = await handleRenameSticker(
    sock,
    makeMessage(),
    makeContent(true),
    jid,
    '/rename Nome actualizado',
    'Fulano',
    new Map(),
    {
      async downloadMediaMessage() {
        return createSticker();
      },
      registrarSticker() {
        throw new Error('contador indisponível');
      },
    },
  );

  assert.equal(result, true);
  assert.equal(sock.sent.length, 2, 'figurinha e reacção devem ser enviadas apesar da falha no contador');
  assert.ok(Buffer.isBuffer(sock.sent[0][1].sticker));
  assert.deepEqual(sock.sent[1][1].react.text, '✅');
  assert.equal(sock.sent.some(([, payload]) => /Não consegui aplicar/.test(payload?.text || '')), false);
});
