'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { processarFoto, extrairImagem, enviarPerfilPPP } = require('../../../src/handlers/diversao/ppp.detalhes');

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

test('perfil descoberto no modo interativo inclui PEGO, PENSO e PASSO no mesmo cartão', async () => {
  let relayed = null;
  const sock = {
    user: { id: '5511888888888@s.whatsapp.net' },
    async sendMessage(destino, payload) {
      const item = payload.interactive;
      relayed = {
        destino,
        message: {
          interactiveMessage: {
            header: { title: item.header.title, subtitle: item.header.subtitle },
            body: { text: item.body },
            footer: { text: item.footer },
            nativeFlowMessage: {
              buttons: item.nativeFlow.buttons.map(button => ({
                buttonParamsJson: JSON.stringify({ id: button.id, display_text: button.text }),
              })),
            },
          },
        },
        options: {},
      };
    },
  };
  const perfil = {
    _id: 'perfil-ppp-teste',
    codigo: 'A1B2C3D4',
    nome: 'Alex',
    idade: 22,
    faixaEtaria: '18+',
    fotoTipo: 'none',
    bio: 'Gosto de música.',
  };

  assert.equal(await enviarPerfilPPP(sock, '120363000000000000@g.us', perfil, '#', {
    modoInterface: 'interativo',
  }), true);

  const interactive = relayed.message.interactiveMessage;
  assert.match(interactive.body.text, /A1B2C3D4/);
  assert.match(interactive.body.text, /COMO FUNCIONAM AS ESCOLHAS/);
  assert.match(interactive.body.text, /PEGO.*regista interesse/);
  assert.match(interactive.body.text, /PENSO.*pensar melhor/);
  assert.match(interactive.body.text, /PASSO.*não tens interesse/);
  assert.match(interactive.body.text, /uma única vez/);
  assert.match(interactive.body.text, /grupo onde este cartão foi apresentado/);
  assert.deepEqual(
    interactive.nativeFlowMessage.buttons.map(button => {
      const params = JSON.parse(button.buttonParamsJson);
      return { label: params.display_text, id: params.id };
    }),
    [
      { label: 'PEGO', id: 'tico:ppp:pego:A1B2C3D4' },
      { label: 'PENSO', id: 'tico:ppp:penso:A1B2C3D4' },
      { label: 'PASSO', id: 'tico:ppp:passo:A1B2C3D4' },
    ]
  );
  assert.ok(relayed.message.interactiveMessage.nativeFlowMessage.buttons.length === 3);
});

test('perfil PPP continua em formato tradicional quando o modo interativo não está activo', async () => {
  const enviados = [];
  const sock = {
    async sendMessage(destino, payload) { enviados.push({ destino, payload }); },
  };
  const perfil = {
    _id: 'perfil-ppp-tradicional',
    codigo: 'A1B2C3D4',
    nome: 'Alex',
    idade: 22,
    faixaEtaria: '18+',
    fotoTipo: 'none',
    bio: 'Gosto de música.',
  };

  assert.equal(await enviarPerfilPPP(sock, '120363000000000000@g.us', perfil, '#', {
    modoInterface: 'tradicional',
  }), false);
  assert.equal(enviados.length, 1);
  assert.match(enviados[0].payload.text, /#pego A1B2C3D4/);
  assert.match(enviados[0].payload.text, /#penso A1B2C3D4/);
  assert.match(enviados[0].payload.text, /#passo A1B2C3D4/);
});
