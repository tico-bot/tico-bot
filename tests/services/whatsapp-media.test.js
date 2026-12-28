'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable, PassThrough } = require('node:stream');
const { downloadWhatsappMedia, withVideoConversion } = require('../../src/services/tico-media/whatsapp-media');

test('rejeita o tamanho declarado antes de baixar e interrompe um arquivo maior que o declarado', async () => {
  let downloads = 0;
  const download = async () => { downloads++; return new PassThrough(); };
  await assert.rejects(downloadWhatsappMedia({}, { media: { fileLength: 9 }, maxBytes: 8, download }), /limite/);
  assert.equal(downloads, 0);

  const stream = Readable.from([Buffer.alloc(6), Buffer.alloc(4)]);
  await assert.rejects(downloadWhatsappMedia({}, { maxBytes: 8, download: async () => stream }), /limite/);
  assert.equal(stream.destroyed, true);
});

test('cancelamento fecha o stream e libera a vaga de download', async () => {
  const stream = new PassThrough();
  const controller = new AbortController();
  const reading = downloadWhatsappMedia({}, {
    signal: controller.signal,
    download: async (_, type, options) => {
      assert.equal(type, 'stream');
      assert.equal(options.options.signal, controller.signal);
      return stream;
    },
  });
  await Promise.resolve();
  controller.abort();
  await assert.rejects(reading, /Tempo limite/);
  assert.equal(stream.destroyed, true);
  const valid = await downloadWhatsappMedia({}, { download: async () => Readable.from([Buffer.from('abc')]) });
  assert.equal(valid.toString(), 'abc');
});

test('não enfileira conversões de vídeo acima da capacidade e libera as vagas após erro', async () => {
  const task = Promise.withResolvers();
  const first = withVideoConversion(() => task.promise);
  const second = withVideoConversion(() => task.promise);
  await assert.rejects(withVideoConversion(() => assert.fail()), /andamento/);
  task.reject(new Error('falha'));
  await Promise.allSettled([first, second]);
  assert.equal(await withVideoConversion(() => 1), 1);
});
