'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { juntarContinuacoesVisuais } = require('../../helpers/texto-formatado');

const {
  buildPinterestSearchUrl,
  extractPinterestResults,
  searchPinterestImages,
  formatPinterestCaption,
  handlePinterestImageSearch,
} = require('../../../src/handlers/utilidade/pinterest-search');
const downloads = require('../../../src/handlers/utilidade/downloads');
const utilidade = require('../../../src/handlers/utilidade');

test('buildPinterestSearchUrl cria pesquisa do Pinterest e rejeita termo vazio', () => {
  const url = new URL(buildPinterestSearchUrl('Vinicius Junior & Real Madrid'));
  assert.equal(url.origin, 'https://www.pinterest.com');
  assert.equal(url.pathname, '/search/pins/');
  assert.equal(url.searchParams.get('q'), 'Vinicius Junior & Real Madrid');
  assert.equal(buildPinterestSearchUrl('  '), null);
});

test('extractPinterestResults filtra URLs inseguras, remove duplicados e usa links do Pin', () => {
  const results = extractPinterestResults({ pins: [
    {
      original: 'https://i.pinimg.com/originals/1.jpg',
      title: 'Vinicius Junior',
      pin_link: 'https://www.pinterest.com/pin/123/',
      link: 'https://example.com/foto',
    },
    { original: 'https://i.pinimg.com/originals/1.jpg', title: 'Duplicada' },
    { original: 'http://127.0.0.1/private.jpg', thumbnail: 'https://i.pinimg.com/236x/2.jpg' },
    { original: 'https://i.pinimg.com/originals/3.jpg', board: { link: 'https://www.pinterest.com/user/board/' } },
  ] });

  assert.equal(results.length, 3);
  assert.equal(results[0].title, 'Vinicius Junior');
  assert.equal(results[0].pinUrl, 'https://www.pinterest.com/pin/123/');
  assert.equal(results[0].websiteUrl, 'https://example.com/foto');
  assert.equal(results[1].imageUrl, 'https://i.pinimg.com/236x/2.jpg');
  assert.equal(results[2].pinUrl, 'https://www.pinterest.com/user/board/');
});

test('searchPinterestImages chama SerpApi com engine pinterest', async () => {
  let request;
  const client = {
    get: async (...args) => {
      request = args;
      return { data: { pins: [{ original: 'https://i.pinimg.com/photo.jpg', title: 'Pin' }] } };
    },
  };

  const results = await searchPinterestImages('Vinicius Junior', 'test-key', client);
  assert.equal(request[0], 'https://serpapi.com/search.json');
  assert.equal(request[1].params.engine, 'pinterest');
  assert.equal(request[1].params.q, 'Vinicius Junior');
  assert.equal(request[1].params.api_key, 'test-key');
  assert.equal(results.length, 1);
});

test('searchPinterestImages informa quando SERPAPI_KEY não está configurada', async () => {
  await assert.rejects(
    () => searchPinterestImages('gatos', ''),
    error => error.code === 'MISSING_SERPAPI_KEY'
  );
});

test('handlePinterestImageSearch envia uma imagem por pesquisa e alterna o Pin em consultas repetidas', async () => {
  const messages = [];
  const sock = { sendMessage: async (...args) => messages.push(args) };
  const msg = { key: { participant: '5511999999999@s.whatsapp.net', remoteJid: 'grupo@g.us' } };
  const search = async () => Array.from({ length: 7 }, (_, index) => ({
    imageUrl: `https://i.pinimg.com/${index}.jpg`,
    title: `Vinicius ${index + 1}`,
    pinUrl: `https://www.pinterest.com/pin/${index}/`,
  }));
  const dependencies = {
    search,
    downloadImage: async url => Buffer.from(url),
  };

  await handlePinterestImageSearch(sock, msg, 'grupo@g.us', 'Vinicius Junior', dependencies);
  await handlePinterestImageSearch(sock, msg, 'grupo@g.us', 'Vinicius Junior', dependencies);

  const sentImages = messages.filter(item => item[1].image);
  assert.equal(sentImages.length, 2);
  assert.notEqual(sentImages[0][1].image.toString(), sentImages[1][1].image.toString());
  assert.match(juntarContinuacoesVisuais(sentImages[0][1].caption), /Vinicius 1/);
  assert.match(juntarContinuacoesVisuais(sentImages[0][1].caption), /┏━ 📌 Vinicius 1 ━┓/);
  assert.match(juntarContinuacoesVisuais(sentImages[1][1].caption), /Vinicius 2/);
  assert.equal(messages.filter(item => item[1].react?.text === '⏳').length, 2);
  assert.equal(messages.filter(item => item[1].react?.text === '✅').length, 2);
});

test('formatPinterestCaption usa um cabeçalho compacto e mantém os dados do Pin', () => {
  const caption = formatPinterestCaption({
    title: 'Neymar Jr Brazil x Serbia World Cup 2022',
    pinUrl: 'https://www.pinterest.com/pin/123/',
    websiteUrl: 'https://example.com/photo',
  }, 1, 1, 'Neymar Jr');

  assert.match(juntarContinuacoesVisuais(caption), /^┏━ 📌 Neymar Jr Brazil x Serbia World Cup 2022 ━┓/);
  assert.match(juntarContinuacoesVisuais(caption), /Pesquisa: Neymar Jr/);
  assert.match(juntarContinuacoesVisuais(caption), /Pin: https:\/\/www\.pinterest\.com\/pin\/123\//);
  assert.match(juntarContinuacoesVisuais(caption), /Site relacionado: https:\/\/example\.com\/photo/);
});

test('handlePinterestImageSearch informa quando a pesquisa não retorna Pins', async () => {
  const messages = [];
  await handlePinterestImageSearch({
    sendMessage: async (...args) => messages.push(args),
  }, { key: {} }, 'grupo@g.us', 'termo inexistente', {
    search: async () => [],
  });

  assert.match(messages.find(item => item[1].text)?.[1].text, /Não encontrei imagens/);
  assert.match(messages.find(item => item[1].text)?.[1].text, /pinterest.com\/search/);
});

test('!pinterest com termo pesquisa; !pinterest2 continua exigindo link', async () => {
  const messages = [];
  const searches = [];
  const sock = { sendMessage: async (...args) => messages.push(args) };

  await downloads.handlePinterest(sock, { key: {} }, 'grupo@g.us', '!pinterest Vinicius Junior', {
    searchHandler: async (_sock, _msg, _jid, query) => searches.push(query),
  });
  assert.deepEqual(searches, ['Vinicius Junior']);

  await downloads.handlePinterest(sock, { key: {} }, 'grupo@g.us', '!pinterest2 Vinicius Junior', {
    searchHandler: async () => assert.fail('pinterest2 não deve pesquisar termos'),
  });
  assert.match(messages.at(-1)[1].text, /continua reservado para baixar/);
});


test('menu de downloads documenta pesquisa, download por link e alias', async () => {
  const messages = [];
  await utilidade.handleMenuBaixar({
    sendMessage: async (...args) => messages.push(args),
  }, { key: {} }, 'grupo@g.us', () => '!');

  const menu = messages.find(item => typeof item[1]?.text === 'string')?.[1].text || '';
  assert.ok(menu.includes('!pinterest <termo>'));
  assert.ok(menu.includes('!pinterest <link>'));
  assert.ok(menu.includes('!pinterest2 <link>'));
});
