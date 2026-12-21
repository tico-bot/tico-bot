'use strict';

const {
  generateWAMessage,
  generateWAMessageFromContent,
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
  // A camada relay do Baileys 7.2.4 acrescenta o nó "biz" do Native Flow.
  // Em conversas 1:1, o WhatsApp também exige a marcação bot/biz_bot.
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

  if (typeof jid === 'string' &&
      (jid.endsWith('@lid') || jid.endsWith('@s.whatsapp.net'))) {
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

function buildNativeFlowSendContent({
  title,
  subtitle,
  bodyText,
  footer,
  buttons,
  list = null,
  image = null,
  imageBuffer = null,
} = {}) {
  // Reutiliza a validação e a normalização de limites já aplicada pelo Tico.
  const generated = buildNativeFlowMessage('tico-validation@s.whatsapp.net', null, {
    title,
    subtitle,
    bodyText,
    footer,
    buttons,
    list,
  });
  const message = generated.message?.viewOnceMessageV2?.message
    || generated.message?.viewOnceMessage?.message
    || generated.message;
  const source = message?.interactiveMessage;
  if (!source?.nativeFlowMessage?.buttons?.length) {
    throw new Error('O Baileys não gerou uma mensagem Native Flow válida.');
  }

  const nativeButtons = source.nativeFlowMessage.buttons.map(button => {
    const params = JSON.parse(button.buttonParamsJson || '{}');
    if (button.name === 'quick_reply') {
      return {
        type: 'quick_reply',
        id: params.id,
        text: params.display_text,
      };
    }
    if (button.name === 'single_select') {
      return {
        type: 'single_select',
        title: params.title,
        sections: params.sections,
      };
    }
    return { type: button.name, ...params };
  });

  const sourceImage = imageBuffer || image;
  return {
    interactive: {
      header: {
        title: source.header?.title || '',
        subtitle: source.header?.subtitle || '',
        ...(sourceImage ? { image: sourceImage } : {}),
      },
      body: source.body?.text || '',
      footer: source.footer?.text || '',
      nativeFlow: { buttons: nativeButtons },
    },
  };
}

async function sendNativeFlowMenu(sock, jid, options = {}) {
  if (typeof sock?.sendMessage !== 'function') return false;

  const content = buildNativeFlowSendContent(options);
  const isPrivate = typeof jid === 'string' &&
    (jid.endsWith('@lid') || jid.endsWith('@s.whatsapp.net'));

  // Baileys 7.2.4 injecta o nó <biz> Native Flow ao usar relayMessage,
  // mas não acrescenta <bot biz_bot="1">. O WhatsApp precisa desse nó
  // adicional em conversas privadas para apresentar mensagens interativas.
  if (isPrivate && typeof sock.relayMessage === 'function') {
    const generated = await generateWAMessage(jid, content, {
      userJid: sock.user?.id,
      upload: typeof sock.waUploadToServer === 'function'
        ? sock.waUploadToServer
        : undefined,
      logger: sock.logger,
    });

    const privateBotNode = buildInteractiveRelayNodes(jid)
      .filter(node => node.tag === 'bot');

    await sock.relayMessage(jid, generated.message, {
      messageId: generated.key.id,
      additionalNodes: privateBotNode,
    });

    // Mantém o mesmo comportamento de emissão local quando habilitado no socket.
    if (sock.config?.emitOwnEvents && typeof sock.ev?.emit === 'function') {
      sock.ev.emit('messages.upsert', { messages: [generated], type: 'append' });
    }
    return true;
  }

  // Grupos continuam a usar a API oficial, que já acrescenta o nó <biz>.
  await sock.sendMessage(jid, content);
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
