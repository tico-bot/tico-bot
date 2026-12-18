'use strict';

const axios = require('axios');
const {
  isSafeImageUrl,
  downloadImage,
  reagirAoComando,
} = require('./google-images');
const {
  formatarCartaoTico,
  compactarCabecalhoCartaoTico,
} = require('../../services/tico-messages/formatting');

const SERPAPI_URL = 'https://serpapi.com/search.json';
// Mantém candidatos suficientes para alternar imagens, mas o comando envia só um Pin.
const MAX_CANDIDATES = 5;
const MAX_QUERY_LENGTH = 180;
const MAX_RECENT_IMAGES_PER_QUERY = 12;
const MAX_TRACKED_SEARCHES = 300;
const recentImagesBySearch = new Map();

function buildPinterestSearchUrl(query) {
  const term = String(query || '').trim();
  if (!term) return null;
  const url = new URL('https://www.pinterest.com/search/pins/');
  url.searchParams.set('q', term);
  return url.toString();
}

function extractPinterestResults(payload, limit = MAX_CANDIDATES) {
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

function formatPinterestCaption(item, _index, _total, query) {
  const title = String(item?.title || 'Imagem do Pinterest')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  const lines = [`🔎 Pesquisa: ${query}`];
  if (item?.pinUrl) lines.push(`📌 Pin: ${item.pinUrl}`);
  if (item?.websiteUrl) lines.push(`🌐 Site relacionado: ${item.websiteUrl}`);

  const card = formatarCartaoTico(`📌 ${title}`, lines, { margemLargura: 0 });
  return compactarCabecalhoCartaoTico(card).slice(0, 1024);
}

function normalizarChavePesquisa(query, requester) {
  const termo = String(query || '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('pt-BR')
    .replace(/\s+/g, ' ')
    .trim();
  return `${String(requester || 'unknown').trim()}:${termo}`;
}

function ordenarCandidatosPinterest(results, query, requester) {
  const candidates = Array.isArray(results)
    ? results.filter(item => typeof item?.imageUrl === 'string' && item.imageUrl)
    : [];
  if (candidates.length <= 1) return candidates;

  const key = normalizarChavePesquisa(query, requester);
  const recent = recentImagesBySearch.get(key) || [];
  const recentSet = new Set(recent);
  const unseen = candidates.filter(item => !recentSet.has(item.imageUrl));
  const fallback = candidates.filter(item => item.imageUrl !== recent[0]);
  const unseenUrls = new Set(unseen.map(item => item.imageUrl));

  return [...unseen, ...fallback.filter(item => !unseenUrls.has(item.imageUrl))];
}

function registrarImagemPinterest(query, requester, imageUrl, availableCount) {
  const key = normalizarChavePesquisa(query, requester);
  const recent = recentImagesBySearch.get(key) || [];
  const updated = [imageUrl, ...recent.filter(url => url !== imageUrl)]
    .slice(0, Math.max(1, Math.min(MAX_RECENT_IMAGES_PER_QUERY, availableCount)));

  // Reinsere a chave no fim do Map para manter as pesquisas mais recentes.
  recentImagesBySearch.delete(key);
  recentImagesBySearch.set(key, updated);
  while (recentImagesBySearch.size > MAX_TRACKED_SEARCHES) {
    const oldestKey = recentImagesBySearch.keys().next().value;
    recentImagesBySearch.delete(oldestKey);
  }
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

  const items = Array.isArray(results) ? results.slice(0, MAX_CANDIDATES) : [];
  if (!items.length) {
    await sock.sendMessage(jid, {
      text: `🔎 Não encontrei imagens utilizáveis para *${term}*.\n\nPesquisa no Pinterest: ${buildPinterestSearchUrl(term)}`,
    }, { quoted: msg, linkPreview: true });
    await reagirAoComando(sock, jid, msg, '❌');
    return;
  }

  const requester = msg?.key?.participant || msg?.key?.remoteJid || jid;
  const candidates = ordenarCandidatosPinterest(items, term, requester);
  let sent = false;
  for (const item of candidates) {
    try {
      const buffer = await fetchImage(item.imageUrl);
      if (!Buffer.isBuffer(buffer) || buffer.length === 0) continue;
      await sock.sendMessage(jid, {
        image: buffer,
        mimetype: 'image/jpeg',
        caption: formatPinterestCaption(item, 1, 1, term),
      }, { quoted: msg });
      registrarImagemPinterest(term, requester, item.imageUrl, items.length);
      sent = true;
      break;
    } catch {
      // Tenta o próximo Pin sem enviar mais de uma imagem na mesma pesquisa.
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
