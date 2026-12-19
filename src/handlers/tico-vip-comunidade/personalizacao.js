'use strict';

const sharp = require('sharp');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const {
  COMMUNITY_ID_PATTERN,
  commandCard,
} = require('./consultas');
const defaultProfileManager = require('../../services/tico-vip-comunidade/gestao-identidade');
const { TICO_VIP_COMUNIDADE_COMMANDS } = require('../../config/tico-vip-comunidade');
const {
  getLifetimeCommunityGrantsForOwner,
} = require('../../config/tico-vip-comunidade-vitalicio');

const MAX_INPUT_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 24_000_000;

function unwrapMessage(message) {
  let current = message;
  for (let index = 0; index < 5 && current; index += 1) {
    const nested = current.ephemeralMessage?.message
      || current.viewOnceMessage?.message
      || current.viewOnceMessageV2?.message
      || current.viewOnceMessageV2Extension?.message;
    if (!nested) break;
    current = nested;
  }
  return current;
}

function extractImageSource(msg, jid) {
  const current = unwrapMessage(msg?.message);
  if (current?.imageMessage) {
    return {
      imageMessage: current.imageMessage,
      message: { ...msg, message: current },
    };
  }

  const context = current?.extendedTextMessage?.contextInfo
    || current?.imageMessage?.contextInfo;
  const quoted = unwrapMessage(context?.quotedMessage);
  if (!quoted?.imageMessage || !context?.stanzaId) return null;

  return {
    imageMessage: quoted.imageMessage,
    message: {
      key: {
        remoteJid: jid,
        id: context.stanzaId,
        fromMe: false,
        participant: context.participant || null,
      },
      message: quoted,
    },
  };
}

async function normalizeProfileImage(buffer, sharpFactory = sharp) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0 ||
      buffer.length > MAX_INPUT_IMAGE_BYTES) {
    throw new Error('A imagem está vazia ou ultrapassa o limite de 12 MB.');
  }

  const pipeline = sharpFactory(buffer, { limitInputPixels: MAX_IMAGE_PIXELS });
  const metadata = await pipeline.metadata();
  if (!['jpeg', 'png', 'webp'].includes(String(metadata.format || '').toLowerCase()) ||
      !metadata.width || !metadata.height ||
      metadata.width * metadata.height > MAX_IMAGE_PIXELS) {
    throw new Error('A imagem tem dimensões inválidas ou demasiado grandes.');
  }

  const normalized = await sharpFactory(buffer, { limitInputPixels: MAX_IMAGE_PIXELS })
    .rotate()
    .resize(640, 640, { fit: 'cover', position: 'attention' })
    .jpeg({ quality: 86, mozjpeg: true })
    .toBuffer();

  if (!normalized.length || normalized.length > 1024 * 1024) {
    throw new Error('Não foi possível reduzir a foto para o limite de 1 MB.');
  }
  return normalized;
}

function maskPhoneNumber(value) {
  const digits = String(value || '').replace(/\D/g, '');
  return digits ? '••••' + digits.slice(-4) : 'Não cadastrado';
}

function messageForReason(reason) {
  const messages = {
    IDENTITY_REQUIRED: 'Não consegui confirmar sua identidade pelo WhatsApp.',
    INSTANCE_REQUIRED: 'Esta configuração só pode ser alterada pelo número dedicado da sua assinatura.',
    INSTANCE_NOT_FOUND: 'Não encontrei a assinatura vinculada a este número.',
    NOT_OWNER: 'Esta assinatura não pertence à sua conta.',
    SUBSCRIPTION_NOT_FOUND: 'Não encontrei essa assinatura comunitária.',
    SUBSCRIPTION_INACTIVE: 'A assinatura está vencida ou inativa. Renove antes de personalizar o bot.',
    DEDICATED_NUMBER_REQUIRED: 'O número dedicado ainda não foi cadastrado. A personalização ficará disponível após essa etapa.',
    INVALID_NUMBER: 'O número precisa estar no formato internacional, com DDI e DDD. Exemplo: +5511999999999.',
    NUMBER_ALREADY_REGISTERED: 'Esta assinatura já possui outro número cadastrado. A troca exige uma intervenção operacional segura.',
    NUMBER_ALREADY_IN_USE: 'Esse número já está associado a outra assinatura comunitária.',
    INVALID_NAME: 'O nome deve ter entre 1 e 25 caracteres.',
    INVALID_IMAGE: 'A foto é inválida ou ultrapassa o limite de 1 MB após a conversão.',
    CONCURRENT_UPDATE: 'Outra alteração foi feita ao mesmo tempo. Consulte a configuração e tente novamente.',
  };
  return messages[reason] || 'Não foi possível concluir a configuração. Tente novamente ou acione o suporte.';
}

async function applyIdentityToCurrentInstance(sock, instanceId, override) {
  if (typeof override === 'function') {
    return override(instanceId, sock);
  }
  try {
    const manager = require('../../services/tico-vip-comunidade/gestao-identidade');
    const result = await manager.applyCommunityBotIdentity(sock, { instanceId });
    return {
      sent: result.ok === true && !(result.warnings || []).length,
      reason: result.reason || null,
    };
  } catch {
    return { sent: false, reason: 'IDENTITY_APPLY_FAILED' };
  }
}



async function handleCommunityProfileCommand(sock, msg, command, context = {}, overrides = {}) {
  const {
    jid,
    isPrivate = false,
    senderJid,
    alternateJids = [],
    identity = { aliases: [] },
    instanceId = process.env.TICO_INSTANCE_ID || null,
  } = context;
  const profileManager = overrides.profileManager || defaultProfileManager;
  const send = async (title, lines, icon = '🤖') => sock.sendMessage(
    jid,
    { text: commandCard(title, lines, icon) },
    { quoted: msg },
  );

  if (!isPrivate) {
    await send('CONFIGURAÇÃO NO PRIVADO', [
      'Os comandos de número e personalização devem ser usados no privado do Tico.',
      'Assim, os dados da assinatura não ficam expostos no grupo.',
    ], '🔒');
    return true;
  }

  const commandNames = {
    registerNumber: TICO_VIP_COMUNIDADE_COMMANDS.community.registerNumber,
    config: TICO_VIP_COMUNIDADE_COMMANDS.bot.config,
    name: TICO_VIP_COMUNIDADE_COMMANDS.bot.name,
    photo: TICO_VIP_COMUNIDADE_COMMANDS.bot.photo,
  };

  if (command.name === commandNames.registerNumber) {
    const isAuthorizedAdminSender = overrides.isAuthorizedAdminSender
      || require('../financeiro/cobranca').isAuthorizedAdminSender;
    if (!isAuthorizedAdminSender({ isPrivate, senderJid, alternateJids })) {
      await send('ACESSO RESTRITO', [
        'Somente a conta administrativa pode registrar o número dedicado.',
      ], '🔐');
      return true;
    }

    const communityId = String(command.args[0] || '').toUpperCase();
    const lifetimeGrant = getLifetimeCommunityGrantsForOwner(identity)
      .find(grant => grant.grantId === communityId);
    if (lifetimeGrant) {
      await send('NÚMERO DEDICADO DISPENSADO', [
        'A concessão vitalícia de *' + lifetimeGrant.groupName + '* utiliza o número principal do Tico.',
        'Não é necessário adquirir, cadastrar ou autenticar outra linha.',
      ], '✅');
      return true;
    }

    const phoneNumber = command.args[1];
    if (!COMMUNITY_ID_PATTERN.test(communityId) || !phoneNumber || command.args.length !== 2) {
      await send('CADASTRAR NÚMERO DEDICADO', [
        'Use: *' + command.prefix + 'comnumero COM-XXXXXXXX +5511999999999*.',
        'Execute somente depois de adquirir e ativar o chip/linha exclusiva da comunidade.',
        'O cadastro autoriza o provisionamento da sessão secundária e a geração do QR Code.',
      ], '📱');
      return true;
    }

    const result = await profileManager.registerCommunityDedicatedNumber({
      communityId,
      phoneNumber,
    });
    if (!result.ok) {
      await send('NÃO FOI POSSÍVEL CADASTRAR', [messageForReason(result.reason)], '⚠️');
      return true;
    }

    await send('NÚMERO DEDICADO REGISTRADO', [
      'Comunidade: *' + communityId + '*.',
      'Número: *' + maskPhoneNumber(result.subscription?.dedicatedNumber || phoneNumber) + '*.',
      result.alreadyConfigured
        ? 'Este número já estava cadastrado; nenhuma alteração foi feita.'
        : 'O provisionador poderá iniciar a instância secundária na próxima sincronização.',
      'A autenticação ainda dependerá da leitura do QR Code com este número.',
    ], '✅');
    return true;
  }

  if (![commandNames.config, commandNames.name, commandNames.photo].includes(command.name)) {
    return false;
  }

  if (!instanceId) {
    const lifetimeGrants = getLifetimeCommunityGrantsForOwner(identity);
    if (lifetimeGrants.length) {
      await send('PERFIL DO TICO', [
        'A concessão vitalícia funciona no número principal, sem linha adicional.',
        'Nome e foto do perfil do WhatsApp pertencem ao número inteiro do Tico e afetariam todos os grupos.',
        'Por isso, essa personalização global não é alterada por uma concessão limitada a um único grupo.',
      ], 'ℹ️');
      return true;
    }
    await send('USE SEU NÚMERO DEDICADO', [
      'Cada assinatura possui seu próprio número e sua própria instância do Tico.',
      'Abra uma conversa privada com o número dedicado da sua assinatura para consultar ou personalizar o perfil.',
      'Não é necessário informar código de assinatura nem escolher entre clientes.',
    ], '📱');
    return true;
  }

  if (command.name === commandNames.config) {
    const result = await profileManager.getCommunityBotIdentityForInstance({
      instanceId,
      identity,
    });
    if (!result.ok) {
      await send('CONFIGURAÇÃO INDISPONÍVEL', [messageForReason(result.reason)], '⚠️');
      return true;
    }
    const botIdentity = result.subscription.botIdentity || {};
    await send('IDENTIDADE DO BOT', [
      'Comunidade: *' + (result.subscription.whatsappCommunityName || 'Sua comunidade') + '*.',
      'Número dedicado: *' + maskPhoneNumber(result.subscription.dedicatedNumber) + '*.',
      'Nome personalizado: *' + (botIdentity.displayName || 'Nome padrão do Tico') + '*.',
      'Foto personalizada: *' + (botIdentity.hasProfileImage ? 'Configurada' : 'Não configurada') + '*.',
      'Alterar nome: *' + command.prefix + 'botnome Novo nome*.',
      'Alterar foto: envie ou responda a uma imagem com *' + command.prefix + 'botfoto*.',
    ], '🎨');
    return true;
  }

  if (command.name === commandNames.name) {
    const displayName = command.args.join(' ');
    if (!displayName) {
      await send('ALTERAR NOME DO BOT', [
        'Use: *' + command.prefix + 'botnome Novo nome*.',
        'O limite é de 25 caracteres.',
      ], '✏️');
      return true;
    }
    const result = await profileManager.updateCommunityBotNameForInstance({
      instanceId,
      identity,
      displayName,
    });
    if (!result.ok) {
      await send('NÃO FOI POSSÍVEL ALTERAR O NOME', [messageForReason(result.reason)], '⚠️');
      return true;
    }
    const notification = await applyIdentityToCurrentInstance(
      sock,
      instanceId,
      overrides.applyIdentityToCurrentInstance || overrides.notifyIdentityUpdated,
    );
    await send('NOME PERSONALIZADO SALVO', [
      'Novo nome: *' + result.subscription.botIdentity?.displayName + '*.',
      notification?.sent
        ? 'O novo nome foi aplicado ao número dedicado.'
        : 'A alteração foi salva; o WhatsApp poderá aplicá-la na próxima conexão.',
    ], '✅');
    return true;
  }

  const currentConfiguration = await profileManager.getCommunityBotIdentityForInstance({
    instanceId,
    identity,
  });
  if (!currentConfiguration.ok) {
    await send('NÃO FOI POSSÍVEL ALTERAR A FOTO', [messageForReason(currentConfiguration.reason)], '⚠️');
    return true;
  }

  const source = extractImageSource(msg, jid);
  if (!source) {
    await send('ALTERAR FOTO DO BOT', [
      'Envie uma imagem com a legenda *' + command.prefix + 'botfoto*.',
      'Ou responda a uma imagem com *' + command.prefix + 'botfoto*.',
      'A foto será ajustada automaticamente para o perfil do WhatsApp.',
    ], '🖼️');
    return true;
  }

  const declaredImageSize = Number(source.imageMessage?.fileLength || 0);
  if (Number.isFinite(declaredImageSize) && declaredImageSize > MAX_INPUT_IMAGE_BYTES) {
    await send('IMAGEM MUITO GRANDE', [
      'O limite antes do processamento é de 12 MB.',
      'Envie uma imagem menor e tente novamente.',
    ], '⚠️');
    return true;
  }

  try {
    const buffer = await (overrides.downloadImage || (message => downloadMediaMessage(
      message,
      'buffer',
      {},
      { logger: { level: 'silent' }, reuploadRequest: sock.updateMediaMessage },
    )))(source.message);
    const imageBuffer = await (overrides.normalizeImage || normalizeProfileImage)(buffer);
    const result = await profileManager.updateCommunityBotPhotoForInstance({
      instanceId,
      identity,
      imageBuffer,
    });
    if (!result.ok) {
      await send('NÃO FOI POSSÍVEL ALTERAR A FOTO', [messageForReason(result.reason)], '⚠️');
      return true;
    }
    const notification = await applyIdentityToCurrentInstance(
      sock,
      instanceId,
      overrides.applyIdentityToCurrentInstance || overrides.notifyIdentityUpdated,
    );
    await send('FOTO PERSONALIZADA SALVA', [
      'A imagem foi armazenada na assinatura comunitária.',
      notification?.sent
        ? 'A nova foto foi aplicada ao número dedicado.'
        : 'A alteração foi salva; o WhatsApp poderá aplicá-la na próxima conexão.',
    ], '✅');
  } catch (error) {
    await send('ERRO AO PROCESSAR A FOTO', [
      error?.message || 'Não foi possível processar esta imagem.',
      'Tente com uma imagem JPG, PNG ou WebP menor.',
    ], '⚠️');
  }

  return true;
}

module.exports = {
  MAX_INPUT_IMAGE_BYTES,
  MAX_IMAGE_PIXELS,
  unwrapMessage,
  extractImageSource,
  normalizeProfileImage,
  maskPhoneNumber,
  messageForReason,
  handleCommunityProfileCommand,
};
