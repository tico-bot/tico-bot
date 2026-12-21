'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createHtmlImageRenderer,
  MAX_HTML_BYTES,
} = require('../../../src/services/tico-media/html-image-renderer');
const {
  createHtmlImageMessageSender,
} = require('../../../src/services/tico-messages/html-image');

function createMockChromium() {
  const state = { launch: 0, context: 0, page: 0, contextClose: 0, browserClose: 0, calls: [] };
  const chromium = {
    async launch(options) {
      state.launch += 1;
      state.launchOptions = options;
      return {
        async newContext(options) {
          state.context += 1;
          state.contextOptions = options;
          return {
            async newPage() {
              state.page += 1;
              return {
                async route(pattern, handler) {
                  state.routePattern = pattern;
                  state.routeHandler = handler;
                },
                async setContent(html, options) {
                  state.html = html;
                  state.setContentOptions = options;
                },
                async evaluate() {
                  return 440;
                },
                async setViewportSize(size) {
                  state.viewport = size;
                },
                async screenshot(options) {
                  state.screenshotOptions = options;
                  return Buffer.from('png-image');
                },
              };
            },
            async close() {
              state.contextClose += 1;
            },
          };
        },
        async close() {
          state.browserClose += 1;
        },
      };
    },
  };
  return { chromium, state };
}

test('renderizador HTML devolve PNG em Buffer, reutiliza Chromium e limita a altura', async () => {
  const { chromium, state } = createMockChromium();
  const renderer = createHtmlImageRenderer({ chromium, logger: { error() {} } });

  const first = await renderer.renderHtmlToImage('<main>Olá</main>', {
    width: 900,
    maxHeight: 400,
  });
  const second = await renderer.renderHtmlToImage('<main>Outra mensagem</main>', {
    width: 900,
    maxHeight: 400,
  });

  assert.deepEqual(first, Buffer.from('png-image'));
  assert.deepEqual(second, Buffer.from('png-image'));
  assert.equal(state.launch, 1);
  assert.equal(state.context, 2);
  assert.deepEqual(state.viewport, { width: 900, height: 400 });
  assert.equal(state.screenshotOptions.type, 'png');
  assert.equal(state.contextClose, 2);
  assert.deepEqual(state.launchOptions.args.includes('--no-sandbox'), true);

  await renderer.close();
  assert.equal(state.browserClose, 1);
});

test('renderizador HTML bloqueia recursos externos e permite recursos incorporados', async () => {
  const { chromium, state } = createMockChromium();
  const renderer = createHtmlImageRenderer({ chromium, logger: { error() {} } });
  await renderer.renderHtmlToImage('<img src="data:image/png;base64,AA==" />');

  let externalAction = '';
  await state.routeHandler({
    request: () => ({ url: () => 'https://example.com/image.png' }),
    abort: async () => { externalAction = 'abort'; },
    continue: async () => { externalAction = 'continue'; },
  });
  assert.equal(externalAction, 'abort');

  let inlineAction = '';
  await state.routeHandler({
    request: () => ({ url: () => 'data:image/png;base64,AA==' }),
    abort: async () => { inlineAction = 'abort'; },
    continue: async () => { inlineAction = 'continue'; },
  });
  assert.equal(inlineAction, 'continue');
  assert.match(state.html, /<html lang="pt-BR">/u);
  await renderer.close();
});

test('renderizador rejeita HTML vazio, HTML excessivo e dimensões inválidas', async () => {
  const { chromium } = createMockChromium();
  const renderer = createHtmlImageRenderer({ chromium, logger: { error() {} } });

  await assert.rejects(renderer.renderHtmlToImage('  '), TypeError);
  await assert.rejects(renderer.renderHtmlToImage('x'.repeat(MAX_HTML_BYTES + 1)), RangeError);
  await assert.rejects(renderer.renderHtmlToImage('<p>ok</p>', { width: 200 }), RangeError);
});

test('envio HTML reutiliza a camada central de mensagens e mantém legenda, menções e citação', async () => {
  const image = Buffer.from('rendered-png');
  const calls = [];
  const enviar = createHtmlImageMessageSender({
    render: async (html, options) => {
      assert.equal(html, '<h1>Tico</h1>');
      assert.deepEqual(options, { width: 800 });
      return image;
    },
    sendMessage: async (...args) => {
      calls.push(args);
      return { key: { id: 'sent-image' } };
    },
  });
  const sock = { async sendMessage() {} };
  const quoted = { key: { id: 'quoted-message' } };

  const result = await enviar(sock, '120363000000000001@g.us', '<h1>Tico</h1>', {
    caption: 'Mensagem de teste',
    mentions: ['5511999999999@s.whatsapp.net', '5511999999999@s.whatsapp.net', '5511888888888@s.whatsapp.net'],
    quoted,
    renderOptions: { width: 800 },
  });

  assert.deepEqual(result, { key: { id: 'sent-image' } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], sock);
  assert.equal(calls[0][1], '120363000000000001@g.us');
  assert.equal(calls[0][2].image, image);
  assert.equal(calls[0][2].mimetype, 'image/png');
  assert.equal(calls[0][2].caption, 'Mensagem de teste');
  assert.deepEqual(calls[0][2].mentions, [
    '5511999999999@s.whatsapp.net',
    '5511888888888@s.whatsapp.net',
  ]);
  assert.deepEqual(calls[0][3], { quoted });
});
