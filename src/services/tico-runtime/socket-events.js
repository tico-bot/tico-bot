'use strict';

const { cacheSoundStickerMessage } = require('../tico-media/sound-sticker-cache');

/**
 * Registers the WhatsApp message stream and delegates message processing.
 * Eligibility is evaluated per message so historical append batches cannot
 * make unrelated messages eligible.
 */
function registerMessageUpsertEvent(sock, {
  shouldProcessMessageUpsert,
  isDuplicateMessageUpsert,
  handleMessage,
  logger = console,
} = {}) {
  if (!sock?.ev || typeof sock.ev.on !== 'function') {
    throw new TypeError('Tico Runtime exige um socket com event emitter.');
  }
  if (typeof shouldProcessMessageUpsert !== 'function' ||
      typeof isDuplicateMessageUpsert !== 'function' ||
      typeof handleMessage !== 'function') {
    throw new TypeError('Tico Runtime recebeu dependências inválidas para messages.upsert.');
  }

  async function onMessagesUpsert({ messages, type } = {}) {
    const batch = Array.isArray(messages) ? messages : [];
    // Index sound stickers even when the original event is not a command.
    // WhatsApp can omit the embedded audio from a later quotedMessage payload.
    for (const message of batch) {
      if (cacheSoundStickerMessage(message)) {
        logger.log(`[SoundSticker] áudio indexado — id=${message.key?.id || 'unknown'}`);
      }
    }

    const eligible = batch.filter(message => shouldProcessMessageUpsert(type, message));
    logger.log(`[Messages] upsert recebido — type=${type} count=${batch.length} elegíveis=${eligible.length}`);

    if (!eligible.length) {
      if (type === 'append' && batch.length) {
        logger.log(`[Messages] append histórico ignorado — ${batch.length} mensagem(ns) sem comando recente ou resposta interactiva válida.`);
      }
      return;
    }

    for (const message of eligible) {
      if (message?.key?.fromMe) continue;
      if (!message?.message) {
        logger.warn('[Messages] Mensagem elegível recebida sem payload descodificado.');
        continue;
      }
      if (isDuplicateMessageUpsert(message)) {
        logger.log('[Messages] Mensagem duplicada ignorada pelo ID do WhatsApp.');
        continue;
      }

      logger.log(`[Messages] Encaminhando ao roteador — jidType=${message.key?.remoteJid?.split('@')[1] || 'unknown'}`);
      try {
        await handleMessage(sock, message);
      } catch (error) {
        logger.error('[MessageHandler] Erro no processamento da mensagem:', error?.stack || error?.message || error);
      }
    }
  }

  sock.ev.on('messages.upsert', onMessagesUpsert);
  let disposed = false;
  return () => {
    if (disposed) return false;
    disposed = true;
    sock.ev.off?.('messages.upsert', onMessagesUpsert);
    return true;
  };
}

module.exports = { registerMessageUpsertEvent };
