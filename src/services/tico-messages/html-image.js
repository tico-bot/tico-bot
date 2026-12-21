'use strict';

const { renderHtmlToImage } = require('../tico-media/html-image-renderer');
const { enviarMensagemTico } = require('./socket');

function createHtmlImageMessageSender({
  render = renderHtmlToImage,
  sendMessage = enviarMensagemTico,
} = {}) {
  return async function enviarImagemHtmlTico(sock, jid, html, options = {}) {
    if (!sock || typeof sock.sendMessage !== 'function') {
      throw new TypeError('Socket inválido para enviar a imagem HTML.');
    }
    if (typeof jid !== 'string' || !jid.trim()) {
      throw new TypeError('O destino da imagem HTML é inválido.');
    }

    const {
      caption,
      mentions,
      quoted,
      renderOptions = {},
      sendOptions = {},
    } = options && typeof options === 'object' ? options : {};

    const image = await render(html, renderOptions);
    const payload = {
      image,
      mimetype: 'image/png',
    };
    if (typeof caption === 'string' && caption.trim()) payload.caption = caption;
    if (Array.isArray(mentions)) {
      payload.mentions = [...new Set(mentions.filter(item => typeof item === 'string' && item.trim()))];
    }

    const messageOptions = { ...sendOptions };
    if (quoted) messageOptions.quoted = quoted;
    return sendMessage(
      sock,
      jid,
      payload,
      Object.keys(messageOptions).length ? messageOptions : undefined,
    );
  };
}

const enviarImagemHtmlTico = createHtmlImageMessageSender();

module.exports = {
  createHtmlImageMessageSender,
  enviarImagemHtmlTico,
};
