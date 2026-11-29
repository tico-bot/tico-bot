'use strict';

const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const { unwrapMessageContent } = require('../utils/message-content');
const { createTicoStickerMessage } = require('../utils/sticker-metadata');
const { contarSticker: registrarSticker } = require('../utils/persistence');
const { logError } = require('../utils/logging');

const logger = { level: 'silent' };
const MAX_DESCRIPTION_LENGTH = 120;

function buildQuotedMessage(jid, contextInfo, quoted) {
  return {
    key: {
      remoteJid: jid,
      id: contextInfo.stanzaId,
      fromMe: false,
      participant: contextInfo.participant,
    },
    message: quoted,
  };
}

/**
 * Aplica uma descrição personalizada a uma figurinha citada.
 * O identificador Tico e o telefone oficial são sempre preservados no EXIF.
 */
async function handleRenomearFig(sock, msg, content, jid, caption, author, stickerCount, dependencies = {}) {
  const description = String(caption || '')
    .trim()
    .replace(/^[!.,/]*renomearfig\b/i, '')
    .trim();

  if (!description) {
    await sock.sendMessage(jid, {
      text: '✏️ Responda a uma figurinha com:\n/renomearfig Minha descrição\n\nO nome e o número do Tico serão preservados. Também será incluído: Feito por: seu nome.',
    }, { quoted: msg });
    return false;
  }

  if (Array.from(description).length > MAX_DESCRIPTION_LENGTH) {
    await sock.sendMessage(jid, {
      text: '⚠️ A descrição deve ter no máximo *120 caracteres*. Tente novamente.',
    }, { quoted: msg });
    return false;
  }

  const messageContent = unwrapMessageContent(content || {});
  const originalContent = unwrapMessageContent(msg && msg.message ? msg.message : {});
  const contextInfo = (messageContent.extendedTextMessage && messageContent.extendedTextMessage.contextInfo)
    || (originalContent.extendedTextMessage && originalContent.extendedTextMessage.contextInfo);
  const quoted = contextInfo && contextInfo.quotedMessage;
  const quotedContent = quoted ? unwrapMessageContent(quoted) : null;

  if (!quotedContent || !quotedContent.stickerMessage) {
    await sock.sendMessage(jid, {
      text: '⚠️ Responda directamente à *figurinha* com /renomearfig e a descrição desejada.',
    }, { quoted: msg });
    return false;
  }

  try {
    const downloader = dependencies.downloadMediaMessage || downloadMediaMessage;
    const quotedMsg = buildQuotedMessage(jid, contextInfo, quoted);
    const downloaded = await downloader(
      quotedMsg,
      'buffer',
      {},
      { logger, reuploadRequest: sock.updateMediaMessage },
    );
    const sticker = Buffer.isBuffer(downloaded) ? downloaded : Buffer.from(downloaded || []);

    if (
      sticker.length < 100 ||
      sticker.toString('ascii', 0, 4) !== 'RIFF' ||
      sticker.toString('ascii', 8, 12) !== 'WEBP'
    ) {
      throw new Error('A mídia respondida não é uma figurinha WebP válida.');
    }

    const senderJid = msg && msg.key && (msg.key.participant || msg.key.remoteJid);
    const creatorName = String(author || (msg && msg.pushName) || '').trim() || 'Participante';

    await sock.sendMessage(jid, createTicoStickerMessage(sticker, {
      description,
      creatorName,
    }));

    if (senderJid) registrarSticker(senderJid, jid, stickerCount);
    await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } });
    return true;
  } catch (error) {
    logError('handleRenomearFig', error, 'Falha ao actualizar os metadados da figurinha');
    await sock.sendMessage(jid, {
      text: '❌ Não consegui renomear essa figurinha. Tente responder novamente a uma figurinha válida.',
    }, { quoted: msg });
    return false;
  }
}

module.exports = {
  MAX_DESCRIPTION_LENGTH,
  buildQuotedMessage,
  handleRenomearFig,
};
