'use strict';

const GatilhoGrupo = require('../../models/groups/GatilhoGrupo');
const { isGroupJid, normalizarJid, normalizarJidUsuario } = require('../../utils/identity');
const { createAsyncTtlCache } = require('../tico-cache');
const { normalizarPalavraProibida } = require('./message-filter-moderation');

const GATILHOS_CACHE_TTL_MS = 30_000;
const gatilhosCache = createAsyncTtlCache({ ttlMs: GATILHOS_CACHE_TTL_MS });

function getGatilhosGrupo(idGrupo) {
  return gatilhosCache.getOrLoad(
    idGrupo,
    () => GatilhoGrupo.findOne({ idGrupo }).lean(),
  );
}

function invalidarCacheGatilhos(idGrupo) {
  if (idGrupo) return gatilhosCache.invalidate(normalizarJid(idGrupo) || idGrupo);
  return gatilhosCache.clear();
}

const COOLDOWN_MS = 10_000;
const MAX_COOLDOWN_ENTRIES = 2_000;
const cooldowns = new Map();

function normalizarGatilho(value) {
  return normalizarPalavraProibida(value);
}

function correspondeGatilho(texto, fraseNormalizada) {
  const textoNormalizado = normalizarGatilho(texto);
  const frase = normalizarGatilho(fraseNormalizada);
  if (!textoNormalizado || !frase) return false;

  return (' ' + textoNormalizado + ' ').includes(' ' + frase + ' ');
}

function selecionarGatilho(texto, gatilhos = []) {
  if (!Array.isArray(gatilhos) || !gatilhos.length) return null;

  const candidatos = gatilhos
    .map(gatilho => ({
      ...gatilho,
      fraseNormalizada: normalizarGatilho(gatilho?.fraseNormalizada || gatilho?.frase),
    }))
    .filter(gatilho =>
      gatilho.fraseNormalizada &&
      typeof gatilho.resposta === 'string' &&
      gatilho.resposta.trim() &&
      correspondeGatilho(texto, gatilho.fraseNormalizada)
    )
    .sort((a, b) => b.fraseNormalizada.length - a.fraseNormalizada.length);

  return candidatos[0] || null;
}

function deveProcessarMensagem({
  jid,
  enabled,
  text,
  senderJid,
  isCommand = false,
  fromMe = false,
} = {}) {
  return isGroupJid(jid) &&
    enabled === true &&
    typeof text === 'string' &&
    text.trim().length > 0 &&
    Boolean(normalizarJidUsuario(senderJid)) &&
    !isCommand &&
    !fromMe;
}

function adquirirCooldown(key, now = Date.now(), cooldownMs = COOLDOWN_MS) {
  if (typeof key !== 'string' || !key) return false;

  const expiresAt = cooldowns.get(key) || 0;
  if (expiresAt > now) return false;

  cooldowns.set(key, now + cooldownMs);

  if (cooldowns.size > MAX_COOLDOWN_ENTRIES) {
    for (const [entryKey, expiry] of cooldowns) {
      if (expiry <= now || cooldowns.size > MAX_COOLDOWN_ENTRIES) {
        cooldowns.delete(entryKey);
      }
      if (cooldowns.size <= MAX_COOLDOWN_ENTRIES) break;
    }
  }

  return true;
}

function liberarCooldown(key) {
  return cooldowns.delete(key);
}

function limparCooldowns() {
  cooldowns.clear();
}

async function processarMensagemGatilho({
  sock,
  msg,
  jid,
  texto,
  cfgGrupo,
  senderJid,
  isCommand = false,
} = {}) {
  if (!deveProcessarMensagem({
    jid,
    enabled: cfgGrupo?.gatilhosAtivo === true,
    text: texto,
    senderJid,
    isCommand,
    fromMe: msg?.key?.fromMe === true,
  })) return false;

  const idGrupo = normalizarJid(jid);
  if (!idGrupo) return false;

  try {
    const config = await getGatilhosGrupo(idGrupo);
    const gatilho = selecionarGatilho(texto, config?.gatilhos);
    if (!gatilho) return false;

    const cooldownKey = idGrupo + ':' + gatilho.fraseNormalizada;
    if (!adquirirCooldown(cooldownKey)) return false;

    try {
      await sock.sendMessage(jid, { text: gatilho.resposta }, { quoted: msg });
      return true;
    } catch (error) {
      liberarCooldown(cooldownKey);
      console.warn('[Gatilhos] Não foi possível enviar a resposta:', error?.message || error);
      return false;
    }
  } catch (error) {
    console.warn('[Gatilhos] Não foi possível consultar os gatilhos do grupo:', error?.message || error);
    return false;
  }
}

const MAX_GATILHOS_POR_GRUPO = 30;
const MAX_FRASE = 80;
const MAX_RESPOSTA = 500;

// The WhatsApp command and group panel edit the same document. Optimistic
// concurrency, including initial unique-index conflicts, prevents lost edits.
function createGatilhoManager({ Model = GatilhoGrupo, invalidate = invalidarCacheGatilhos } = {}) {
  const normal = item => normalizarGatilho(item.fraseNormalizada || item.frase);
  function validate(frase, resposta) {
    if (typeof frase !== 'string' || typeof resposta !== 'string') return null;
    frase = frase.trim(); resposta = resposta.trim();
    const fraseNormalizada = normalizarGatilho(frase);
    if (!fraseNormalizada || frase.length > MAX_FRASE || fraseNormalizada.length > MAX_FRASE ||
        !resposta || resposta.length > MAX_RESPOSTA) return null;
    return { frase, fraseNormalizada, resposta };
  }
  async function list(idGrupo) {
    const result = await Model.findOne({ idGrupo }).lean();
    return Array.isArray(result?.gatilhos) ? result.gatilhos : [];
  }
  async function change(idGrupo, { action, frase, resposta, previous, actor } = {}) {
    if (!isGroupJid(idGrupo) || !['add', 'edit', 'remove'].includes(action)) return { ok: false, reason: 'invalid' };
    const data = action === 'remove' ? null : validate(frase, resposta);
    const old = typeof previous === 'string' ? normalizarGatilho(previous) : '';
    if ((action !== 'remove' && !data) || (action !== 'add' && !old)) return { ok: false, reason: 'invalid' };
    for (let attempt = 0; attempt < 4; attempt++) {
      let config = await Model.findOne({ idGrupo });
      if (!config) config = new Model({ idGrupo, gatilhos: [] });
      const items = config.gatilhos;
      const index = items.findIndex(item => normal(item) === old);
      if (action !== 'add' && index < 0) return { ok: false, reason: 'missing' };
      if (data && items.some((item, i) => (action === 'add' || i !== index) && normal(item) === data.fraseNormalizada)) {
        return { ok: false, reason: 'duplicate' };
      }
      if (action === 'add' && items.length >= MAX_GATILHOS_POR_GRUPO) return { ok: false, reason: 'limit' };
      if (action === 'add') items.push({ ...data, criadoPor: normalizarJidUsuario(actor) || null });
      else if (action === 'edit') Object.assign(items[index], data);
      else items.splice(index, 1);
      try {
        await config.save();
        invalidate(idGrupo);
        return { ok: true, total: items.length };
      } catch (error) {
        if (error?.name !== 'VersionError' && error?.code !== 11000) throw error;
      }
    }
    return { ok: false, reason: 'conflict' };
  }
  return { list, change };
}

module.exports = {
  createGatilhoManager, MAX_GATILHOS_POR_GRUPO, MAX_FRASE, MAX_RESPOSTA,
  GATILHOS_CACHE_TTL_MS,
  getGatilhosGrupo,
  invalidarCacheGatilhos,
  COOLDOWN_MS,
  normalizarGatilho,
  correspondeGatilho,
  selecionarGatilho,
  deveProcessarMensagem,
  adquirirCooldown,
  liberarCooldown,
  limparCooldowns,
  processarMensagemGatilho,
};
