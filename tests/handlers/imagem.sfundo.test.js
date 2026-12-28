'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { EventEmitter } = require('node:events');
const { handleSfundo } = require('../../src/handlers/imagem');
const { validarImagemComFundoRemovido } = require('../../src/services/tico-media/background-removal');

const jid = '5511999999999@s.whatsapp.net';
const invoke = (sock, msg, content, target, overrides = {}) =>
  handleSfundo(sock, msg, content, target, {
    removerFundoComIA: async () => { throw Error('mock local model unavailable'); },
    removeBgKey: '',
    ...overrides,
  });
const setup = content => {
  const sent = [];
  const msg = { key: { remoteJid: jid, id: 'sfundo-test' }, message: content };
  return { sent, msg, sock: { sendMessage: async (_jid, payload) => sent.push(payload) } };
};

test('/sfundo remove fundo uniforme localmente e envia PNG transparente', async () => {
  const subject = await sharp({
    create: { width: 20, height: 20, channels: 3, background: '#ff0000' },
  }).png().toBuffer();
  const image = await sharp({
    create: { width: 64, height: 64, channels: 3, background: '#ffffff' },
  }).composite([{ input: subject, left: 22, top: 22 }]).png().toBuffer();
  const content = { imageMessage: { mimetype: 'image/png', caption: '/sfundo' } };
  const { sent, msg, sock } = setup(content);
  let downloads = 0;
  await invoke(sock, msg, content, jid, {
    downloadMediaMessage: async source => {
      downloads += 1;
      assert.equal(source, msg);
      return image;
    },
  });
  assert.equal(downloads, 1);
  const result = sent.find(event => event.image);
  assert.ok(result);
  assert.equal(result.mimetype, 'image/png');
  await validarImagemComFundoRemovido(result.image);
  assert.notDeepEqual(result.image, image);
});

test('/sfundo recusa fundo sem objeto e explica limitacao sem reenviar imagem', async () => {
  const image = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#ffffff' } }).png().toBuffer();
  const content = { extendedTextMessage: { contextInfo: { stanzaId: 'quoted-img',
    quotedMessage: { imageMessage: { mimetype: 'image/png' } } } } };
  const { sent, msg, sock } = setup(content);
  await invoke(sock, msg, content, jid, {
    downloadMediaMessage: async source => {
      assert.equal(source.key.id, 'quoted-img');
      return image;
    },
  });
  assert.equal(sent.some(event => event.image), false);
  assert.match(sent.find(event => event.text).text, /cor uniforme/);
});

test('/sfundo valida tamanho e erros de download, sem envio de resultado falso', async () => {
  for (const [download, expected] of [
    [async () => Buffer.alloc(20 * 1024 * 1024 + 1), /20 MB/],
    [async () => { throw Error('download test'); }, /baixar a imagem/],
    [async () => Buffer.from('not an image'), /cor uniforme/],
  ]) {
    const content = { imageMessage: {} };
    const { sent, msg, sock } = setup(content);
    await invoke(sock, msg, content, jid, { downloadMediaMessage: download });
    assert.equal(sent.some(event => event.image), false);
    assert.match(sent.find(event => event.text).text, expected);
  }
});

test('/sfundo sem imagem nao baixa video e orienta uso', async () => {
  const content = { videoMessage: {} };
  const { sent, msg, sock } = setup(content);
  await invoke(sock, msg, content, jid, {
    downloadMediaMessage: async () => assert.fail('nao deve baixar video'),
  });
  assert.match(sent.find(event => event.text).text, /imagem/);
});

test('/sfundo explica o limite de resolucao de imagem descompactada', async () => {
  const image = await sharp({
    create: { width: 3000, height: 3000, channels: 3, background: '#ffffff' },
  }).png().toBuffer();
  const content = { imageMessage: {} };
  const { sent, msg, sock } = setup(content);
  await invoke(sock, msg, content, jid, { downloadMediaMessage: async () => image });
  assert.equal(sent.some(event => event.image), false);
  assert.match(sent.find(event => event.text).text, /8 megapixels/);
});

test('/sfundo prioriza o modelo local e preserva o resultado em fundos complexos', async () => {
  const image = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#cccccc' } }).png().toBuffer();
  const result = await sharp({
    create: { width: 64, height: 64, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  }).composite([{ input: await sharp({ create: { width: 20, height: 20, channels: 3, background: '#ff0000' } }).png().toBuffer(), left: 22, top: 22 }]).png().toBuffer();
  const content = { imageMessage: {} };
  const { sent, msg, sock } = setup(content);
  let calls = 0;
  await invoke(sock, msg, content, jid, {
    downloadMediaMessage: async () => image,
    removerFundoComIA: async input => { calls += 1; assert.equal(input, image); return result; },
    removeBgKey: 'test-key',
    https: { request: () => assert.fail('provedor externo nao utilizado apos sucesso local') },
  });
  assert.equal(calls, 1);
  assert.deepEqual(sent.find(event => event.image).image, result);
});

test('/sfundo usa provedor opcional quando modelo local falha (sem rede real)', async () => {
  const image = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#cccccc' } }).png().toBuffer();
  const result = await sharp({
    create: { width: 64, height: 64, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  }).composite([{ input: await sharp({ create: { width: 20, height: 20, channels: 3, background: '#ff0000' } }).png().toBuffer(), left: 22, top: 22 }]).png().toBuffer();
  const content = { imageMessage: {} };
  const { sent, msg, sock } = setup(content);
  let requests = 0;
  await invoke(sock, msg, content, jid, {
    downloadMediaMessage: async () => image,
    removeBgKey: 'mock-key',
    https: { request(options, callback) {
      requests += 1;
      assert.equal(options.hostname, 'api.remove.bg');
      assert.equal(options.headers['X-Api-Key'], 'mock-key');
      assert.equal(options.method, 'POST');
      const req = new EventEmitter();
      req.setTimeout = () => {};
      req.write = body => assert.ok(body.includes(Buffer.from('image_file')));
      req.end = () => {
        const res = new EventEmitter();
        res.statusCode = 200;
        callback(res);
        res.emit('data', result);
        res.emit('end');
      };
      return req;
    } },
  });
  assert.equal(requests, 1);
  assert.deepEqual(sent.find(event => event.image).image, result);
});
