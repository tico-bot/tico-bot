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

module.exports = {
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
