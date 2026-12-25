'use strict';

const { synthesizeSpeech, MAX_TEXT_LENGTH } = require('../../services/tico-media/tts');
const {
  getSenderJid,
  getAlternateSenderJids,
  normalizarJid,
  normalizarJidUsuario,
} = require('../../utils/identity');

const TTS_COOLDOWN_MS = 8_000;
const MAX_TTS_COOLDOWN_ENTRIES = 2_000;
const ttsCooldowns = new Map();

function adquirirTtsCooldown(msg, jid, now = Date.now()) {
  const chatId = normalizarJid(jid) || String(jid || '').trim().toLowerCase();
  const senderIds = [getSenderJid(msg), ...getAlternateSenderJids(msg)]
    .map(normalizarJidUsuario)
    .filter(Boolean);
  const keys = [...new Set(senderIds)].map(senderId => chatId + ':' + senderId);

  if (!keys.length || !chatId) return { allowed: true, keys: [], retryAfterMs: 0 };

  const expiresAt = keys.reduce((latest, key) => Math.max(latest, ttsCooldowns.get(key) || 0), 0);
  if (expiresAt > now) {
    return { allowed: false, keys, retryAfterMs: expiresAt - now };
  }

  for (const key of keys) ttsCooldowns.set(key, now + TTS_COOLDOWN_MS);

  if (ttsCooldowns.size > MAX_TTS_COOLDOWN_ENTRIES) {
    for (const [key, expiry] of ttsCooldowns) {
      if (expiry <= now) ttsCooldowns.delete(key);
      if (ttsCooldowns.size <= MAX_TTS_COOLDOWN_ENTRIES) break;
    }
    while (ttsCooldowns.size > MAX_TTS_COOLDOWN_ENTRIES) {
      ttsCooldowns.delete(ttsCooldowns.keys().next().value);
    }
  }

  return { allowed: true, keys, retryAfterMs: 0 };
}

function liberarTtsCooldown(keys = []) {
  let removed = false;
  for (const key of Array.isArray(keys) ? keys : []) removed = ttsCooldowns.delete(key) || removed;
  return removed;
}

function limparTtsCooldowns() {
  ttsCooldowns.clear();
}

function unwrapQuotedMessage(message) {
  let current = message;
  for (let depth = 0; depth < 5 && current; depth++) {
    if (current.ephemeralMessage?.message) current = current.ephemeralMessage.message;
    else if (current.viewOnceMessage?.message) current = current.viewOnceMessage.message;
    else if (current.viewOnceMessageV2?.message) current = current.viewOnceMessageV2.message;
    else if (current.documentWithCaptionMessage?.message) current = current.documentWithCaptionMessage.message;
    else break;
  }
  return current;
}

function extractQuotedText(content = {}) {
  const contextInfo =
    content.extendedTextMessage?.contextInfo ||
    content.imageMessage?.contextInfo ||
    content.videoMessage?.contextInfo ||
    content.documentMessage?.contextInfo ||
    content.audioMessage?.contextInfo ||
    content.stickerMessage?.contextInfo;
  const quoted = unwrapQuotedMessage(contextInfo?.quotedMessage);
  if (!quoted || typeof quoted !== 'object') return '';

  const text = quoted.conversation || quoted.extendedTextMessage?.text || '';
  return typeof text === 'string' ? text.trim() : '';
}

function resolveTtsText(argumentos, content = {}) {
  const directText = typeof argumentos === 'string' ? argumentos.trim() : '';
  return directText || extractQuotedText(content);
}

async function handleTts(sock, msg, jid, argumentos = '', content = {}) {
  const texto = resolveTtsText(argumentos, content);
  if (!texto) {
    await sock.sendMessage(jid, {
      text:
        '🗣️ *TEXTO PARA VOZ*\n\n' +
        'Use: *!tts <texto>*\n' +
        'Ou responda a uma mensagem de texto com *!tts*.\n\n' +
        'Limite: *' + MAX_TEXT_LENGTH + ' caracteres*.',
    }, { quoted: msg });
    return;
  }

  if (texto.length > MAX_TEXT_LENGTH) {
    await sock.sendMessage(jid, {
      text: '⚠️ O texto pode ter no máximo *' + MAX_TEXT_LENGTH + ' caracteres*. Atual: *' + texto.length + '*.',
    }, { quoted: msg });
    return;
  }

  const cooldown = adquirirTtsCooldown(msg, jid);
  if (!cooldown.allowed) {
    const segundos = Math.max(1, Math.ceil(cooldown.retryAfterMs / 1000));
    await sock.sendMessage(jid, {
      text: '⏳ Aguarde *' + segundos + ' segundo(s)* antes de solicitar outra voz.',
    }, { quoted: msg });
    return;
  }

  try {
    const audio = await synthesizeSpeech(texto);
    await sock.sendMessage(jid, {
      audio,
      mimetype: 'audio/ogg; codecs=opus',
      ptt: true,
    }, { quoted: msg });
  } catch (error) {
    liberarTtsCooldown(cooldown.keys);
    console.error('[TTS] Não foi possível gerar a voz:', error?.message || error);

    let aviso = '❌ Não consegui transformar o texto em voz agora. Tente novamente.';
    if (error?.code === 'TTS_BINARY_NOT_FOUND') {
      aviso = '⚠️ O sintetizador de voz não está instalado ou configurado neste servidor.';
    } else if (error?.code === 'TTS_BUSY') {
      aviso = '⏳ O sintetizador está ocupado. Aguarde alguns segundos e tente novamente.';
    } else if (error?.code === 'TTS_TIMEOUT') {
      aviso = '⌛ A síntese demorou demais e foi interrompida. Tente um texto menor.';
    }

    await sock.sendMessage(jid, { text: aviso }, { quoted: msg }).catch(() => {});
  }
}

module.exports = {
  TTS_COOLDOWN_MS,
  adquirirTtsCooldown,
  liberarTtsCooldown,
  limparTtsCooldowns,
  unwrapQuotedMessage,
  extractQuotedText,
  resolveTtsText,
  handleTts,
};
