'use strict';

const {
  generateWAMessage,
  generateWAMessageFromContent,
  proto,
} = require('@whiskeysockets/baileys');
const { isPrivateJid, getJidDomain } = require('../../utils/identity');
const { compactarEstruturaCartaoTico } = require('./formatting');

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

function buildInteractiveRelayNodes(_jid) {
  // relayMessage() não injeta o nó biz automaticamente.
  // Em conversas privadas, não adicionar <bot biz_bot="1">: o WhatsApp passou
  // a rejeitar/descartar mensagens directas que levam esse nó.
  const bizNode = {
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
  };

  return [bizNode];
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
  if (!hasList && buttons.length > 10) {
    throw new RangeError('Menus Native Flow do Tico aceitam até dez botões rápidos.');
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
    body: InteractiveMessage.Body.create({ text: limitarTextoNativo(compactarEstruturaCartaoTico(bodyText), 1024) }),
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

  const isPrivate = isPrivateJid(jid);
  // O cabeçalho com imagem permanece na mesma mensagem Native Flow.
  // generateWAMessage prepara e envia a mídia antes do relay privado.
  const content = buildNativeFlowSendContent(options);

  // relayMessage() não injeta o nó <biz> automaticamente. Native Flow usa
  // apenas <biz> em conversas privadas e grupos; nunca acrescentar o nó <bot>.
  if (isPrivate) {
    if (typeof sock.relayMessage !== 'function') {
      throw new Error('O socket não oferece relayMessage para enviar Native Flow no privado.');
    }

    const generated = await generateWAMessage(jid, content, {
      userJid: sock.user?.id,
      upload: typeof sock.waUploadToServer === 'function'
        ? sock.waUploadToServer
        : undefined,
      logger: sock.logger,
    });

    const messageId = await sock.relayMessage(jid, generated.message, {
      messageId: generated.key.id,
      additionalNodes: buildInteractiveRelayNodes(jid),
      awaitServerAck: true,
    });

    console.info('[Messages] ACK do servidor recebido para Native Flow privado — ' +
      'jidType=' + (getJidDomain(jid) || 'unknown') +
      ' messageId=' + (messageId || generated.key.id));

    // Mantém o mesmo comportamento de emissão local quando habilitado no socket.
    if (sock.config?.emitOwnEvents && typeof sock.ev?.emit === 'function') {
      sock.ev.emit('messages.upsert', { messages: [generated], type: 'append' });
    }
    return true;
  }

  // Grupos continuam a usar sendMessage(), que injeta automaticamente o nó <biz>.
  await sock.sendMessage(jid, content);
  return true;
}

function buildWhatsAppListContent(options = {}) {
  if (options.image || options.imageBuffer) {
    throw new TypeError('Listas clássicas do WhatsApp não aceitam imagem no cabeçalho.');
  }

  // Reutiliza a validação de limites, IDs e secções usada pelo Native Flow.
  const generated = buildNativeFlowMessage('tico-validation@s.whatsapp.net', null, {
    title: options.title,
    subtitle: options.subtitle,
    bodyText: [options.subtitle, compactarEstruturaCartaoTico(options.bodyText ?? '')].filter(Boolean).join('\n'),
    footer: options.footer,
    list: { buttonTitle: options.buttonTitle, sections: options.sections },
  });
  const source = generated.message?.interactiveMessage;
  const nativeButton = source?.nativeFlowMessage?.buttons?.[0];
  if (nativeButton?.name !== 'single_select') {
    throw new Error('Não foi possível preparar a lista do WhatsApp.');
  }

  const params = JSON.parse(nativeButton.buttonParamsJson || '{}');
  return {
    list: {
      title: source.header?.title || '',
      body: source.body?.text || '',
      buttonText: params.title || 'Escolher uma opção',
      footer: source.footer?.text || '',
      sections: (params.sections || []).map(section => ({
        title: section.title,
        rows: (section.rows || []).map(row => ({
          title: row.title,
          ...(row.description ? { description: row.description } : {}),
          id: row.id,
        })),
      })),
    },
  };
}

async function sendWhatsAppList(sock, jid, options = {}) {
  if (typeof sock?.sendMessage !== 'function') return false;

  const isPrivate = isPrivateJid(jid);
  // Valida os limites, secções e IDs no formato de lista legado, mas usa
  // Native Flow quick_reply em todas as conversas. O cliente não precisa
  // alternar entre quick replies no cartão principal e listMessage clássico.
  const content = buildWhatsAppListContent(isPrivate
    ? { ...options, image: null, imageBuffer: null }
    : options);

  const buttons = content.list.sections.flatMap(section =>
    section.rows.map(row => ({ label: row.title, id: row.id }))
  );

  return sendNativeFlowMenu(sock, jid, {
    title: options.title,
    subtitle: options.subtitle,
    bodyText: options.bodyText,
    footer: options.footer,
    image: isPrivate ? options.image : null,
    imageBuffer: isPrivate ? options.imageBuffer : null,
    buttons,
  });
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
  // O formato compacto single_select é igual em grupos e privados.
  // Em JID PN/LID, sendNativeFlowMenu transporta essa lista por relayMessage
  // com o nó <biz> e ACK do servidor, sem convertê-la em vários quick replies.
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
  buildWhatsAppListContent,
  buildPlayInteractiveMessage,
  buildPlayInteractiveRelayNodes: buildInteractiveRelayNodes,
  sendNativeFlowMenu,
  sendNativeFlowList,
  sendWhatsAppList,
  sendPlayInteractiveMenu,
};
