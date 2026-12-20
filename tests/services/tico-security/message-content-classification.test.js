'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyMessageTypes } = require('../../../src/utils/message-content');
const { obterViolacoesConteudo } = require('../../../src/services/tico-security/message-filter-moderation');

const imageConfig = { antiImgAtivo: true, antiImgMode: 'del' };
const videoConfig = { antiVideoAtivo: true, antiVideoMode: 'del' };

test('Anti-Imagem reconhece instantImageMessage', () => {
  const content = { instantImageMessage: { mimetype: 'image/jpeg' } };
  assert.equal(classifyMessageTypes(content).has('image'), true);
  assert.deepEqual(
    obterViolacoesConteudo(imageConfig, content).map(item => item.command),
    ['antiimg'],
  );
});

test('Anti-Vídeo reconhece instantVideoMessage', () => {
  const content = { instantVideoMessage: { mimetype: 'video/mp4' } };
  assert.equal(classifyMessageTypes(content).has('video'), true);
  assert.deepEqual(
    obterViolacoesConteudo(videoConfig, content).map(item => item.command),
    ['antivideo'],
  );
});

test('figurinha com som ativa Anti-Figurinha, mas não Anti-Áudio', () => {
  const content = {
    audioStickerMessage: {
      message: {
        stickerMessage: {
          mimetype: 'image/webp',
          audioMessage: { mimetype: 'audio/ogg; codecs=opus' },
        },
      },
    },
  };
  const config = {
    antiStickerAtivo: true,
    antiStickerMode: 'del',
    antiAudioAtivo: true,
    antiAudioMode: 'del',
  };

  const categories = classifyMessageTypes(content);
  assert.equal(categories.has('sticker'), true);
  assert.equal(categories.has('audio'), false);
  assert.deepEqual(
    obterViolacoesConteudo(config, content).map(item => item.command),
    ['antisticker'],
  );
});


test('Anti-Áudio reconhece musicMessage e pacotes sonoros não viram áudio avulso', () => {
  const audioConfig = { antiAudioAtivo: true, antiAudioMode: 'del' };
  const music = { musicMessage: { title: 'Faixa compartilhada' } };
  assert.equal(classifyMessageTypes(music).has('audio'), true);
  assert.deepEqual(
    obterViolacoesConteudo(audioConfig, music).map(item => item.command),
    ['antiaudio'],
  );

  const audioStickerPack = { audioStickerPackMessage: { packId: 'sound-pack' } };
  const stickerConfig = {
    antiStickerAtivo: true,
    antiStickerMode: 'del',
    antiAudioAtivo: true,
    antiAudioMode: 'del',
  };
  const categories = classifyMessageTypes(audioStickerPack);
  assert.equal(categories.has('sticker'), true);
  assert.equal(categories.has('audio'), false);
  assert.deepEqual(
    obterViolacoesConteudo(stickerConfig, audioStickerPack).map(item => item.command),
    ['antisticker'],
  );
});

test('Anti-Localização reconhece local em evento, mas não evento sem ponto geográfico', () => {
  const config = { antiLocAtivo: true, antiLocMode: 'del' };
  const eventWithLocation = {
    eventMessage: {
      name: 'Encontro do grupo',
      location: { degreesLatitude: -15.6, degreesLongitude: -56.1 },
    },
  };
  const eventWithoutLocation = {
    eventMessage: { name: 'Encontro online' },
  };

  assert.equal(classifyMessageTypes(eventWithLocation).has('location'), true);
  assert.deepEqual(
    obterViolacoesConteudo(config, eventWithLocation).map(item => item.command),
    ['antiloc'],
  );
  assert.equal(classifyMessageTypes(eventWithoutLocation).has('location'), false);
  assert.deepEqual(obterViolacoesConteudo(config, eventWithoutLocation), []);
});

test('classifica mídia nos cabeçalhos e cartões de um carrossel interativo', () => {
  const content = {
    ephemeralMessage: {
      message: {
        interactiveMessage: {
          header: {
            imageMessage: { mimetype: 'image/jpeg' },
          },
          carouselMessage: {
            cards: [
              { header: { videoMessage: { mimetype: 'video/mp4' } } },
              { header: { documentMessage: { mimetype: 'application/pdf', fileName: 'regras.pdf' } } },
              { header: { locationMessage: { degreesLatitude: -15.6, degreesLongitude: -56.1 } } },
              { header: { productMessage: {} }, productMessage: {} },
            ],
          },
        },
      },
    },
  };

  const categories = classifyMessageTypes(content);
  for (const category of ['image', 'video', 'document', 'location', 'catalog']) {
    assert.equal(categories.has(category), true, 'carrossel deve reconhecer ' + category);
  }
});


test('cada filtro de mídia identifica sua mensagem nativa correspondente', () => {
  const cases = [
    { category: 'image', command: 'antiimg', activeField: 'antiImgAtivo', modeField: 'antiImgMode', content: { imageMessage: {} } },
    { category: 'video', command: 'antivideo', activeField: 'antiVideoAtivo', modeField: 'antiVideoMode', content: { videoMessage: {} } },
    { category: 'audio', command: 'antiaudio', activeField: 'antiAudioAtivo', modeField: 'antiAudioMode', content: { audioMessage: { ptt: true } } },
    { category: 'document', command: 'antidoc', activeField: 'antiDocAtivo', modeField: 'antiDocMode', content: { documentMessage: { mimetype: 'application/pdf', fileName: 'regra.pdf' } } },
    { category: 'contact', command: 'anticontato', activeField: 'antiContatoAtivo', modeField: 'antiContatoMode', content: { contactsArrayMessage: { contacts: [{ displayName: 'Pessoa' }] } } },
    { category: 'sticker', command: 'antisticker', activeField: 'antiStickerAtivo', modeField: 'antiStickerMode', content: { lottieStickerMessage: { message: { stickerMessage: {} } } } },
    { category: 'location', command: 'antiloc', activeField: 'antiLocAtivo', modeField: 'antiLocMode', content: { liveLocationMessage: { degreesLatitude: -15.6, degreesLongitude: -56.1 } } },
    { category: 'catalog', command: 'anticatalogo', activeField: 'antiCatalogoAtivo', modeField: 'antiCatalogoMode', content: { productListMessage: { title: 'Produtos' } } },
  ];

  for (const item of cases) {
    const config = { [item.activeField]: true, [item.modeField]: 'del' };
    assert.equal(classifyMessageTypes(item.content).has(item.category), true,
      item.command + ' deve reconhecer a categoria ' + item.category);
    assert.deepEqual(
      obterViolacoesConteudo(config, item.content).map(violation => violation.command),
      [item.command],
      item.command + ' deve gerar a sua própria violação',
    );
  }
});

test('documentos com conteúdo reconhecível ativam também os filtros específicos da mídia', () => {
  const documentVideo = {
    documentMessage: { mimetype: 'application/octet-stream', fileName: 'video.mp4' },
  };
  const documentVcard = {
    documentMessage: { mimetype: 'text/vcard', fileName: 'contato.vcf' },
  };

  assert.deepEqual(
    obterViolacoesConteudo({
      antiDocAtivo: true,
      antiDocMode: 'del',
      antiVideoAtivo: true,
      antiVideoMode: 'adv',
    }, documentVideo).map(item => item.command).sort(),
    ['antidoc', 'antivideo'],
  );
  assert.deepEqual(
    obterViolacoesConteudo({
      antiDocAtivo: true,
      antiDocMode: 'del',
      antiContatoAtivo: true,
      antiContatoMode: 'adv',
    }, documentVcard).map(item => item.command).sort(),
    ['anticontato', 'antidoc'],
  );
});


test('aplica Anti-Vídeo a mídia dentro dos envelopes adicionais do Baileys', () => {
  const config = { antiVideoAtivo: true, antiVideoMode: 'del' };

  for (const field of ['questionMessage', 'questionReplyMessage', 'newsletterAdminProfileMessage']) {
    const content = { [field]: { message: { ptvMessage: { mimetype: 'video/mp4' } } } };
    assert.equal(classifyMessageTypes(content).has('video'), true, field);
    assert.deepEqual(
      obterViolacoesConteudo(config, content).map(item => item.command),
      ['antivideo'],
      field,
    );
  }
});
