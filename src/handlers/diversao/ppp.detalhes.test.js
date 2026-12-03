'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { processarFoto, extrairImagem } = require('./ppp.detalhes');

test('foto personalizada é normalizada em WebP quadrado e comprimido', async () => {
  const original = await sharp({
    create: {
      width: 1200,
      height: 800,
      channels: 3,
      background: { r: 40, g: 120, b: 200 },
    },
  }).jpeg().toBuffer();

  const resultado = await processarFoto(original);
  const metadata = await sharp(resultado).metadata();

  assert.equal(metadata.format, 'webp');
  assert.equal(metadata.width, 640);
  assert.equal(metadata.height, 640);
  assert.ok(resultado.length <= 360 * 1024);
});

test('foto personalizada recusa buffer vazio ou acima do limite', async () => {
  await assert.rejects(() => processarFoto(Buffer.alloc(0)), /até 8 MB/);
  await assert.rejects(() => processarFoto(Buffer.alloc(8 * 1024 * 1024 + 1)), /até 8 MB/);
});


test('reconhece imagem respondida mesmo com envelopes aninhados do WhatsApp', () => {
  const quotedMessage = {
    ephemeralMessage: {
      message: {
        viewOnceMessageV2: {
          message: {
            imageMessage: { mimetype: 'image/jpeg', fileLength: 123 },
          },
        },
      },
    },
  };
  const msg = { key: { remoteJid: 'grupo@g.us', participant: 'quem-respondeu@s.whatsapp.net' } };
  const content = {
    extendedTextMessage: {
      text: '/fotoppp',
      contextInfo: {
        stanzaId: 'imagem-original-123',
        participant: 'dono-da-foto@s.whatsapp.net',
        quotedMessage,
      },
    },
  };

  const resultado = extrairImagem(msg, content, 'grupo@g.us');
  assert.equal(resultado.imageMsg.fileLength, 123);
  assert.equal(resultado.sourceMsg.key.remoteJid, 'grupo@g.us');
  assert.equal(resultado.sourceMsg.key.id, 'imagem-original-123');
  assert.equal(resultado.sourceMsg.key.participant, 'dono-da-foto@s.whatsapp.net');
  assert.equal(resultado.sourceMsg.message.imageMessage.fileLength, 123);
});

test('n?o tenta baixar uma mensagem respondida que n?o cont?m imagem', () => {
  const resultado = extrairImagem(
    {},
    { extendedTextMessage: { contextInfo: { stanzaId: 'texto-123', quotedMessage: { conversation: 'ol?' } } } },
    'grupo@g.us'
  );
  assert.deepEqual(resultado, { imageMsg: null, sourceMsg: null });
});
