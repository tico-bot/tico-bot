'use strict';

const { sameWhatsAppIdentity, gerarVariantesTelefone } = require('../../../utils/identity/identity');

const { ADMIN_PHONE, ADMIN_JID, ADMIN_COMMANDS, USER_COMMANDS, SUPPORT_COMMANDS } = require('./config');
const { parseCommand, buildIdentity, getModelSet } = require('./utilidades');
const { sendText, sendBillingCard, plansResponse } = require('./mensagens');
const { handleInviteMessage } = require('./convites');
const { handleRenewal } = require('./renovacao');
const { handlePaymentChoice, handlePaidNotice, handleCancelPayment } = require('./pagamento');
const { handlePaymentStatus, handleMySubscriptions, handleTransferRequest } = require('./assinaturas');
const { handleAdminCommand } = require('./administracao');

function isAdminPhone(phone) {
  const received = gerarVariantesTelefone(String(phone || '').replace(/\D/g, ''));
  const allowed = new Set(gerarVariantesTelefone(ADMIN_PHONE));
  return received.some(variant => allowed.has(variant));
}

async function resolveAdminPermission(senderJid, alternateJids, isPrivate, sock) {
  if (!isPrivate) return false;
  const aliases = Array.isArray(alternateJids) ? alternateJids : [];
  const knownIdentity = buildIdentity(senderJid, aliases);

  // Aceita variantes brasileiras equivalentes (com/sem nono dígito),
  // mas somente quando o WhatsApp fornece um PN explícito.
  if (knownIdentity.phone) return isAdminPhone(knownIdentity.phone);

  // Para remetentes identificados apenas por LID, consulta o vínculo oficial
  // PN/LID persistido. Nunca interpreta os dígitos do LID como telefone.
  try {
    return await sameWhatsAppIdentity(ADMIN_JID, senderJid, sock, [], aliases);
  } catch {
    return false;
  }
}

async function handleBillingMessage(sock, msg, options = {}) {
  const {
    jid, caption, senderJid, alternateJids = [], isPrivate, prefixes,
    messageContent,
    models: modelOverrides,
    vipModels: vipModelOverrides,
  } = options;
  // Em conversas privadas, o JID do chat também identifica o remetente.
  // Isso importa quando o Baileys entrega senderJid como LID, mas mantém o PN
  // no remoteJid da conversa. Em grupos, jid é o identificador do grupo e
  // nunca deve ser usado como identidade do participante.
  const identityAliases = isPrivate && jid && jid !== senderJid
    ? [...alternateJids, jid]
    : alternateJids;
  const identity = buildIdentity(senderJid || jid, identityAliases);
  const models = getModelSet(modelOverrides);
  const prefixList = Array.isArray(prefixes) && prefixes.length ? prefixes : ['!', '.', '/', ',', '#'];
  const command = parseCommand(caption, prefixList);
  const prefix = command?.prefix || prefixList[0] || '/';

  const isBillingCommand = command && (
    ADMIN_COMMANDS.has(command.name) || USER_COMMANDS.has(command.name)
  );
  if (isPrivate && !isBillingCommand) {
    const handledInvite = await handleInviteMessage(
      sock, msg, jid, caption, identity, models, prefix, messageContent || msg?.message
    );
    if (handledInvite) return true;
  }
  if (!isBillingCommand) return false;

  if (ADMIN_COMMANDS.has(command.name)) {
    const authorized = await resolveAdminPermission(senderJid || jid, identityAliases, isPrivate, sock);
    if (!authorized) {
      await sendBillingCard(sock, jid, 'ACESSO RESTRITO', [
        isPrivate
          ? '⛔ Este comando administrativo só pode ser utilizado pelo responsável do Tico, no privado.'
          : '🔒 Os comandos administrativos de cobrança só funcionam no privado do responsável pelo Tico.',
      ], msg, '🔒');
      return true;
    }
    await handleAdminCommand(sock, msg, jid, models, command, vipModelOverrides, options.communityRuntime, options.communityGroupManager);
    return true;
  }

  if (!isPrivate) {
    await sendBillingCard(sock, jid, 'ATENDIMENTO NO PRIVADO', [
      '🔒 Os comandos de planos e pagamentos devem ser utilizados no privado do Tico.',
      'Abra uma conversa privada com o Tico e envie o comando novamente.',
    ], msg, '🔒');
    return true;
  }

  if (command.name === 'planos') {
    const prefix = command.prefix || '/';
    await sendText(sock, jid, plansResponse(prefix), msg);
    return true;
  }
  if (command.name === 'pagamento') {
    await handlePaymentChoice(sock, msg, jid, identity, models, command, options.communityRuntime);
    return true;
  }
  if (command.name === 'renovar') {
    await handleRenewal(sock, msg, jid, identity, models, command, options.communityRuntime);
    return true;
  }
  if (SUPPORT_COMMANDS.has(command.name)) {
    await require('../tico-vip').handlePrivateSupport(
      sock, msg, jid, { ...identity, ownerJid: senderJid || jid }, command.rawArgs, command.prefix,
      { billing: models, vip: vipModelOverrides, category: command.name, communityRuntime: options.communityRuntime }
    );
    return true;
  }
  if (command.name === 'paguei') {
    await handlePaidNotice(sock, msg, jid, identity, models, command);
    return true;
  }
  if (command.name === 'cancelarpagamento') {
    await handleCancelPayment(sock, msg, jid, identity, models, command);
    return true;
  }
  if (command.name === 'statuspagamento') {
    await handlePaymentStatus(sock, msg, jid, identity, models, command);
    return true;
  }
  if (command.name === 'minhamensalidade') {
    await handleMySubscriptions(sock, msg, jid, identity, models, command, options.communityRuntime);
    return true;
  }
  if (command.name === 'transferirgrupo') {
    await handleTransferRequest(sock, msg, jid, identity, models, command, options.communityRuntime, options.communityGroupManager);
    return true;
  }
  return false;
}

module.exports = { handleBillingMessage };
