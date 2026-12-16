'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  handlePesquisaFig,
  handleFigCategoria,
  parsePesquisaFigInput,
  setPesquisaFigDependencies,
  resetPesquisaFigDependencies,
} = require('../../src/handlers/figurinha');

const JID = 'pesquisa-fig-test@g.us';
const MSG = {
  key: {
    remoteJid: JID,
    participant: '5511999999999@s.whatsapp.net',
    id: 'PESQUISA-FIG-TEST',
  },
};

function makeSock() {
  const sent = [];
  return {
    sent,
    sock: {
      sendMessage: async (jid, payload, options) => {
        sent.push({ jid, payload, options });
        return { key: { id: String(sent.length) } };
      },
    },
  };
}

function restoreEnvironment(t) {
  const originalKey = process.env.GIPHY_KEY;
  t.after(() => {
    if (originalKey === undefined) delete process.env.GIPHY_KEY;
    else process.env.GIPHY_KEY = originalKey;
    resetPesquisaFigDependencies();
  });
}

test('interpreta o tema e a quantidade opcional sem perder espaços', () => {
  assert.deepEqual(parsePesquisaFigInput('!pesquisafig   gato fofo   3'), {
    query: 'gato fofo',
    quantity: 3,
    invalidQuantity: false,
    tooLong: false,
  });

  assert.deepEqual(parsePesquisaFigInput('/pesquisafig gatos'), {
    query: 'gatos',
    quantity: 1,
    invalidQuantity: false,
    tooLong: false,
  });
  assert.equal(parsePesquisaFigInput('?pesquisafig gatos', '?').query, 'gatos');
  assert.equal(parsePesquisaFigInput('!pesquisafig gatos 10').invalidQuantity, true);
});

test('valida quantidade e limite de 50 caracteres antes de chamar a API', async t => {
  restoreEnvironment(t);
  const { sock, sent } = makeSock();

  await handlePesquisaFig(sock, MSG, JID, '!pesquisafig gatos 8', () => '!', new Map(), 'Teste');
  assert.match(sent.at(-1).payload.text, /entre 1 e 5/);

  sent.length = 0;
  await handlePesquisaFig(sock, MSG, JID, '!pesquisafig ' + 'a'.repeat(51), () => '!', new Map(), 'Teste');
  assert.match(sent.at(-1).payload.text, /até 50 caracteres/);
});

test('explica quando a chave GIPHY não está configurada', async t => {
  restoreEnvironment(t);
  delete process.env.GIPHY_KEY;

  const { sock, sent } = makeSock();
  await handlePesquisaFig(sock, MSG, JID, '!pesquisafig cachorro', () => '!', new Map(), 'Teste');

  assert.match(sent.find(item => item.payload.text)?.payload.text || '', /temporariamente indisponível/i);
  assert.deepEqual(
    sent.filter(item => item.payload.react).map(item => item.payload.react.text),
    ['⏳', '❌']
  );
});

test('pesquisa, baixa renditions pequenas e envia a quantidade pedida', async t => {
  restoreEnvironment(t);
  process.env.GIPHY_KEY = 'test-giphy-key';

  const { sock, sent } = makeSock();
  const media = Buffer.alloc(160);
  media.write('ftyp', 4, 'ascii');
  const sticker = Buffer.alloc(220, 7);
  const apiCalls = [];
  const mediaCalls = [];
  const registrations = [];
  let delays = 0;

  setPesquisaFigDependencies({
    fetchJson: async (url, options) => {
      apiCalls.push({ url, options });
      return {
        meta: { status: 200 },
        data: [
          { id: 'one', duration: 2, images: { downsized_small: { mp4: 'https://media1.giphy.com/media/one/giphy.mp4' } } },
          { id: 'two', duration: 3, images: { downsized_small: { mp4: 'https://media2.giphy.com/media/two/giphy.mp4' } } },
        ],
      };
    },
    fetchBuffer: async (url, options) => {
      mediaCalls.push({ url, options });
      return media;
    },
    videoToStickerBuffer: async () => sticker,
    convertVideoToSticker: async () => {
      throw new Error('O fallback não deveria ser usado.');
    },
    registrarSticker: (...args) => registrations.push(args),
    delay: async () => { delays++; },
  });

  await handlePesquisaFig(sock, MSG, JID, '!pesquisafig gatos fofos 2', () => '!', new Map(), 'Teste');

  assert.equal(apiCalls.length, 1);
  const request = new URL(apiCalls[0].url);
  assert.equal(request.searchParams.get('q'), 'gatos fofos');
  assert.equal(request.searchParams.get('limit'), '20');
  assert.equal(request.searchParams.get('rating'), 'pg');
  assert.equal(request.searchParams.get('lang'), 'pt');
  assert.equal(request.searchParams.get('bundle'), 'messaging_non_clips');
  assert.equal(request.searchParams.get('api_key'), 'test-giphy-key');
  assert.equal(apiCalls[0].options.timeout, 12_000);

  assert.equal(mediaCalls.length, 2);
  for (const call of mediaCalls) {
    assert.equal(call.options.maxBytes, 12 * 1024 * 1024);
    assert.deepEqual(call.options.allowedHosts, ['giphy.com', '.giphy.com']);
  }

  assert.equal(sent.filter(item => Buffer.isBuffer(item.payload.sticker)).length, 2);
  assert.deepEqual(sent.filter(item => item.payload.react).map(item => item.payload.react.text), ['⏳', '✅']);
  assert.equal(registrations.length, 2);
  assert.equal(delays, 1);
});

test('mostra aviso específico quando o GIPHY limita os pedidos', async t => {
  restoreEnvironment(t);
  process.env.GIPHY_KEY = 'test-giphy-key';
  const { sock, sent } = makeSock();

  setPesquisaFigDependencies({
    fetchJson: async () => ({ meta: { status: 429, msg: 'rate limit' }, data: [] }),
  });

  await handlePesquisaFig(sock, MSG, JID, '!pesquisafig gatos', () => '!', new Map(), 'Teste');

  assert.match(sent.find(item => item.payload.text)?.payload.text || '', /limite temporário/i);
  assert.deepEqual(
    sent.filter(item => item.payload.react).map(item => item.payload.react.text),
    ['⏳', '❌']
  );
});

test('informa quando a pesquisa não encontra resultados', async t => {
  restoreEnvironment(t);
  process.env.GIPHY_KEY = 'test-giphy-key';
  const { sock, sent } = makeSock();

  setPesquisaFigDependencies({
    fetchJson: async () => ({ meta: { status: 200 }, data: [] }),
  });

  await handlePesquisaFig(sock, MSG, JID, '!pesquisafig tema inexistente', () => '!', new Map(), 'Teste');

  assert.match(sent.find(item => item.payload.text)?.payload.text || '', /não encontrei resultados/i);
  assert.deepEqual(
    sent.filter(item => item.payload.react).map(item => item.payload.react.text),
    ['⏳', '❌']
  );
});

test('categorias escolhem figurinhas variadas e evitam repetir as últimas dez', async t => {
  restoreEnvironment(t);
  process.env.GIPHY_KEY = 'test-giphy-key';

  const { sock, sent } = makeSock();
  const media = Buffer.alloc(160);
  media.write('ftyp', 4, 'ascii');
  const sticker = Buffer.alloc(220, 7);
  const apiCalls = [];
  const mediaCalls = [];

  setPesquisaFigDependencies({
    fetchJson: async url => {
      apiCalls.push(url);
      return {
        meta: { status: 200 },
        data: ['one', 'two', 'three'].map(id => ({
          id,
          duration: 2,
          images: { downsized_small: { mp4: `https://media.giphy.com/media/${id}/giphy.mp4` } },
        })),
      };
    },
    fetchBuffer: async url => {
      mediaCalls.push(url);
      return media;
    },
    videoToStickerBuffer: async () => sticker,
    convertVideoToSticker: async () => {
      throw new Error('O fallback não deveria ser usado.');
    },
    registrarSticker: () => {},
    random: () => 0,
    delay: async () => {},
  });

  for (let index = 0; index < 3; index++) {
    await handleFigCategoria(
      sock, MSG, JID, '!figengracada', 'figengracada', 'funny laugh', new Map(), 'Teste'
    );
  }

  assert.equal(apiCalls.length, 3);
  assert.equal(new URL(apiCalls[0]).searchParams.get('limit'), '20');
  assert.equal(mediaCalls.length, 3);
  assert.equal(new Set(mediaCalls).size, 3);
  assert.equal(sent.filter(item => Buffer.isBuffer(item.payload.sticker)).length, 3);
});

test('/pesquisafig também evita repetir resultados recentes do mesmo tema', async t => {
  restoreEnvironment(t);
  process.env.GIPHY_KEY = 'test-giphy-key';

  const { sock, sent } = makeSock();
  const media = Buffer.alloc(160);
  media.write('ftyp', 4, 'ascii');
  const sticker = Buffer.alloc(220, 7);
  const apiCalls = [];
  const mediaCalls = [];

  setPesquisaFigDependencies({
    fetchJson: async url => {
      apiCalls.push(url);
      return {
        meta: { status: 200 },
        data: ['one', 'two', 'three'].map(id => ({
          id,
          duration: 2,
          images: { downsized_small: { mp4: `https://media.giphy.com/media/${id}/giphy.mp4` } },
        })),
      };
    },
    fetchBuffer: async url => {
      mediaCalls.push(url);
      return media;
    },
    videoToStickerBuffer: async () => sticker,
    convertVideoToSticker: async () => {
      throw new Error('O fallback não deveria ser usado.');
    },
    registrarSticker: () => {},
    random: () => 0,
    delay: async () => {},
  });

  await handlePesquisaFig(sock, MSG, JID, '!pesquisafig gatos fofos', () => '!', new Map(), 'Teste');
  await handlePesquisaFig(sock, MSG, JID, '!pesquisafig gatos fofos', () => '!', new Map(), 'Teste');

  assert.equal(apiCalls.length, 2);
  for (const url of apiCalls) {
    assert.equal(new URL(url).searchParams.get('q'), 'gatos fofos');
    assert.equal(new URL(url).searchParams.get('limit'), '20');
  }
  assert.equal(mediaCalls.length, 2);
  assert.notEqual(mediaCalls[0], mediaCalls[1]);
  assert.equal(sent.filter(item => Buffer.isBuffer(item.payload.sticker)).length, 2);
});
