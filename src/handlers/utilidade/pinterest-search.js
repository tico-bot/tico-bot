'use strict';

const axios = require('axios');
const {
  isSafeImageUrl,
  downloadImage,
  reagirAoComando,
} = require('./google-images');

const SERPAPI_URL = 'https://serpapi.com/search.json';
const MAX_RESULTS = 5;
const MAX_QUERY_LENGTH = 180;

function buildPinterestSearchUrl(query) {
  const term = String(query || '').trim();
  if (!term) return null;
  const url = new URL('https://www.pinterest.com/search/pins/');
  url.searchParams.set('q', term);
  return url.toString();
}

function extractPinterestResults(payload, limit = MAX_RESULTS) {
  const pins = Array.isArray(payload?.pins) ? payload.pins : [];
  const seen = new Set();
  const results = [];

  for (const pin of pins) {
    const imageUrl = [pin?.original, pin?.thumbnail]
      .find(value => typeof value === 'string' && isSafeImageUrl(value));
    if (!imageUrl || seen.has(imageUrl)) continue;
    seen.add(imageUrl);

    const pinUrl = [pin?.pin_link, pin?.board?.link]
      .find(value => typeof value === 'string' && isSafeImageUrl(value)) || null;
    const websiteUrl = isSafeImageUrl(pin?.link) ? pin.link : null;
    const title = String(pin?.title || pin?.alt_text || pin?.description || 'Imagem do Pinterest')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 100);

    results.push({ imageUrl, title, pinUrl, websiteUrl });
    if (results.length >= limit) break;
  }

  return results;
}

async function searchPinterestImages(query, apiKey = process.env.SERPAPI_KEY, client = axios) {
  if (!apiKey) {
    const error = new Error('SERPAPI_KEY ausente');
    error.code = 'MISSING_SERPAPI_KEY';
    throw error;
  }

  const response = await client.get(SERPAPI_URL, {
    params: { engine: 'pinterest', q: query, api_key: apiKey },
    timeout: 15000,
    maxContentLength: 2 * 1024 * 1024,
  });

  if (response.data?.error || response.data?.search_metadata?.status === 'Error') {
    const error = new Error('SerpApi recusou a pesquisa no Pinterest');
    error.code = 'SERPAPI_ERROR';
    throw error;
  }

  return extractPinterestResults(response.data);
}

function formatPinterestCaption(item, index, total, query) {
  const title = String(item?.title || 'Imagem do Pinterest').slice(0, 100);
  const pin = item?.pinUrl ? `\n📌 *Pin:* ${item.pinUrl}` : '';
  const website = item?.websiteUrl ? `\n🌐 *Site relacionado:* ${item.websiteUrl}` : '';
  return `📌 *${title}*\n🔎 *Pesquisa:* ${query}\n📷 *Resultado:* ${index}/${total}${pin}${website}`.slice(0, 1024);
}

async function handlePinterestImageSearch(sock, msg, jid, query, dependencies = {}) {
  await reagirAoComando(sock, jid, msg, '⏳');

  const term = String(query || '').trim().slice(0, MAX_QUERY_LENGTH);
  if (!term) {
    await sock.sendMessage(jid, {
      text: '📌 Digite o que deseja pesquisar no Pinterest.\n\nExemplo: *!pinterest Vinicius Junior*',
    }, { quoted: msg });
    await reagirAoComando(sock, jid, msg, '❌');
    return;
  }

  const search = dependencies.search || searchPinterestImages;
  const fetchImage = dependencies.downloadImage || downloadImage;
  let results;

  try {
    results = await search(term, dependencies.apiKey);
  } catch (error) {
    const text = error?.code === 'MISSING_SERPAPI_KEY'
      ? '⚙️ A pesquisa do Pinterest ainda não está configurada. Adicione *SERPAPI_KEY* às variáveis de ambiente do serviço no Render.'
      : '❌ Não consegui pesquisar no Pinterest agora. Verifique a chave e a cota da SerpApi e tente novamente.';
    await sock.sendMessage(jid, { text }, { quoted: msg });
    await reagirAoComando(sock, jid, msg, '❌');
    return;
  }

  const items = Array.isArray(results) ? results.slice(0, MAX_RESULTS) : [];
  if (!items.length) {
    await sock.sendMessage(jid, {
      text: `🔎 Não encontrei imagens utilizáveis para *${term}*.\n\nPesquisa no Pinterest: ${buildPinterestSearchUrl(term)}`,
    }, { quoted: msg, linkPreview: true });
    await reagirAoComando(sock, jid, msg, '❌');
    return;
  }

  let sent = 0;
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    try {
      const buffer = await fetchImage(item.imageUrl);
      if (!Buffer.isBuffer(buffer) || buffer.length === 0) continue;
      await sock.sendMessage(jid, {
        image: buffer,
        mimetype: 'image/jpeg',
        caption: formatPinterestCaption(item, index + 1, items.length, term),
      }, { quoted: msg });
      sent += 1;
    } catch {
      // Um Pin indisponível não impede o envio dos demais resultados.
    }
  }

  if (!sent) {
    await sock.sendMessage(jid, {
      text: `⚠️ Encontrei Pins, mas não consegui baixar as imagens. Abra a pesquisa: ${buildPinterestSearchUrl(term)}`,
    }, { quoted: msg, linkPreview: true });
  }

  await reagirAoComando(sock, jid, msg, sent ? '✅' : '❌');
}

module.exports = {
  buildPinterestSearchUrl,
  extractPinterestResults,
  searchPinterestImages,
  formatPinterestCaption,
  handlePinterestImageSearch,
};
