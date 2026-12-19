'use strict';

const {
  generateWAMessageFromContent,
  prepareWAMessageMedia,
  proto,
} = require('@whiskeysockets/baileys');

function buildPlayInteractiveMessage(jid, userJid, {
  bodyText,
  imageMessage = null,
  interactiveToken = null,
  playlistEnabled = false,
} = {}) {
  const buttons = [
    { label: '🎬 Vídeo MP4', id: interactiveToken ? 'tico:play:mp4:' + interactiveToken : 'tico:play:mp4' },
    { label: '📄 Áudio MP3', id: interactiveToken ? 'tico:play:doc:' + interactiveToken : 'tico:play:doc' },
  ];
  if (playlistEnabled && interactiveToken) {
    buttons.push({
      label: '💾 Salvar playlist',
      id: 'tico:play:save:' + interactiveToken,
    });
  }

  return buildNativeFlowMessage(jid, userJid, {
    title: '🎧 /PLAY',
    subtitle: 'Escolha o formato',
    bodyText: bodyText || 'O que deseja fazer com esta música?',
    footer: 'Tico · Opções disponíveis por 10 minutos',
    imageMessage,
    buttons,
  });
}

function buildInteractiveRelayNodes(jid) {
  const nodes = [{
    tag: 'biz',
    attrs: {},
    content: [{
      tag: 'interactive',
      attrs: { type: 'native_flow', v: '1' },
      content: [{
        tag: 'native_flow',
        attrs: { v: '9', name: 'mixed' },
      }],
    }],
  }];

  if (!String(jid || '').endsWith('@g.us')) {
    nodes.push({ tag: 'bot', attrs: { biz_bot: '1' } });
  }
  return nodes;
}

// Respeita os limites de listas/botões do WhatsApp sem cortar emojis a meio.
function limitarTextoNativo(valor, limite) {
  const texto = String(valor ?? '').trim();
  if (texto.length <= limite) return texto;

  const segmentos = typeof Intl.Segmenter === 'function'
    ? Array.from(new Intl.Segmenter('pt-BR', { granularity: 'grapheme' }).segment(texto), item => item.segment)
    : Array.from(texto);
  const limiteConteudo = Math.max(0, limite - 1);
  let resultado = '';

  for (const segmento of segmentos) {
    if (resultado.length + segmento.length > limiteConteudo) break;
    resultado += segmento;
  }

  return resultado.trimEnd() + '…';
}

function buildNativeFlowMessage(jid, userJid, {
  title = 'Tico',
  subtitle = '',
  bodyText = '',
  footer = 'Tico',
  buttons = [],
  list = null,
  imageMessage = null,
} = {}) {
  const hasList = Boolean(list);
  if (hasList && buttons.length) {
    throw new TypeError('Escolha botões rápidos ou uma lista Native Flow, não ambos.');
  }
  if (!hasList && (!Array.isArray(buttons) || buttons.length === 0)) {
    throw new TypeError('Um menu interativo precisa de pelo menos um botão ou lista.');
  }
  if (!hasList && buttons.length > 3) {
    throw new RangeError('Menus Native Flow do Tico aceitam até três botões rápidos.');
  }

  let nativeButtons;
  if (hasList) {
    const sections = Array.isArray(list.sections) ? list.sections : [];
    if (!sections.length || sections.length > 10) {
      throw new RangeError('Uma lista Native Flow do Tico precisa de 1 a 10 secções.');
    }

    const totalRows = sections.reduce((total, section) =>
      total + (Array.isArray(section.rows) ? section.rows.length : 0), 0);
    if (!totalRows || totalRows > 10) {
      throw new RangeError('Uma lista Native Flow do Tico precisa de 1 a 10 opções no total.');
    }

    const ids = new Set();
    const sectionsNormalizadas = sections.map(section => {
      if (!Array.isArray(section.rows) || !section.rows.length) {
        throw new TypeError('Cada secção Native Flow precisa de pelo menos uma opção.');
      }

      return {
        title: limitarTextoNativo(section.title || 'Opções', 24),
        rows: section.rows.map(row => {
          if (!row?.id || !row?.title) {
            throw new TypeError('Cada opção da lista precisa de título e id.');
          }

          const id = String(row.id).trim();
          if (!id || id.length > 200) {
            throw new RangeError('O identificador de cada opção deve ter até 200 caracteres.');
          }
          if (ids.has(id)) {
            throw new TypeError('Os identificadores das opções de uma lista devem ser únicos.');
          }
          ids.add(id);

          return {
            title: limitarTextoNativo(row.title, 24),
            ...(row.description ? { description: limitarTextoNativo(row.description, 72) } : {}),
            id,
          };
        }),
      };
    });

    nativeButtons = [{
      name: 'single_select',
      buttonParamsJson: JSON.stringify({
        title: limitarTextoNativo(list.buttonTitle || 'Escolher uma opção', 20),
        sections: sectionsNormalizadas,
      }),
    }];
  } else {
    nativeButtons = buttons.map(button => {
      if (!button?.id || !button?.label) {
        throw new TypeError('Cada botão precisa de label e id.');
      }
      return {
        name: 'quick_reply',
        buttonParamsJson: JSON.stringify({
          display_text: limitarTextoNativo(button.label, 20),
          id: button.id,
        }),
      };
    });
  }

  const InteractiveMessage = proto.Message.InteractiveMessage;
  const hasImage = Boolean(imageMessage);
  const interactiveMessage = InteractiveMessage.create({
    header: InteractiveMessage.Header.create({
      title: limitarTextoNativo(title, 60),
      subtitle: limitarTextoNativo(subtitle, 60),
      hasMediaAttachment: hasImage,
      ...(hasImage ? { imageMessage } : {}),
    }),
    body: InteractiveMessage.Body.create({ text: limitarTextoNativo(bodyText, 1024) }),
    footer: InteractiveMessage.Footer.create({ text: limitarTextoNativo(footer, 60) }),
    nativeFlowMessage: InteractiveMessage.NativeFlowMessage.create({
      buttons: nativeButtons,
      messageParamsJson: '{}',
      messageVersion: 1,
    }),
  });

  return generateWAMessageFromContent(jid, {
    messageContextInfo: {
      deviceListMetadata: {},
      deviceListMetadataVersion: 2,
    },
    interactiveMessage,
  }, userJid ? { userJid } : {});
}

async function sendNativeFlowMenu(sock, jid, {
  title,
  subtitle,
  bodyText,
  footer,
  buttons,
  list = null,
  image = null,
  imageBuffer = null,
} = {}) {
  if (typeof sock?.relayMessage !== 'function') return false;

  const sourceImage = imageBuffer || image;
  let imageMessage = null;
  if (sourceImage && typeof sock.waUploadToServer === 'function') {
    try {
      const media = await prepareWAMessageMedia(
        { image: sourceImage },
        { upload: sock.waUploadToServer }
      );
      imageMessage = media?.imageMessage || null;
    } catch (error) {
      console.warn('[interactive] Não foi possível anexar a imagem ao cartão:', error.message);
    }
  }

  const message = buildNativeFlowMessage(jid, sock.user?.id, {
    title,
    subtitle,
    bodyText,
    footer,
    buttons,
    list,
    imageMessage,
  });

  await sock.relayMessage(jid, message.message, {
    messageId: message.key.id,
    additionalNodes: buildInteractiveRelayNodes(jid),
  });
  return true;
}

async function sendNativeFlowList(sock, jid, {
  title,
  subtitle,
  bodyText,
  footer,
  buttonTitle,
  sections,
  image = null,
  imageBuffer = null,
} = {}) {
  return sendNativeFlowMenu(sock, jid, {
    title,
    subtitle,
    bodyText,
    footer,
    image,
    imageBuffer,
    list: { buttonTitle, sections },
  });
}

async function sendPlayInteractiveMenu(sock, jid, {
  bodyText,
  imageBuffer = null,
  interactiveToken = null,
  playlistEnabled = false,
} = {}) {
  const buttons = [
    { label: '🎬 Vídeo MP4', id: interactiveToken ? 'tico:play:mp4:' + interactiveToken : 'tico:play:mp4' },
    { label: '📄 Áudio MP3', id: interactiveToken ? 'tico:play:doc:' + interactiveToken : 'tico:play:doc' },
  ];
  if (playlistEnabled && interactiveToken) {
    buttons.push({
      label: '💾 Salvar playlist',
      id: 'tico:play:save:' + interactiveToken,
    });
  }

  return sendNativeFlowMenu(sock, jid, {
    title: '🎧 /PLAY',
    subtitle: 'Escolha o formato',
    bodyText,
    footer: 'Tico · Opções disponíveis por 10 minutos',
    imageBuffer,
    buttons,
  });
}

module.exports = {
  buildNativeFlowMessage,
  buildInteractiveRelayNodes,
  buildPlayInteractiveMessage,
  buildPlayInteractiveRelayNodes: buildInteractiveRelayNodes,
  sendNativeFlowMenu,
  sendNativeFlowList,
  sendPlayInteractiveMenu,
};
