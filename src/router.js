'use strict';

const path = require('path');
const { unwrapMessageContent, isCountableMessageContent, isReactionMessageContent, classificarCategoriaAtividade } = require('./utils/message-content');
const {
  isPaymentMessageContent,
  processAntiLinkMessage,
} = require('./services/tico-security/anti-link');
const { avaliarResultadoRemocaoGrupo } = require('./utils/group-rate-limits');
const antiFloodPolicy = require('./services/tico-security/anti-flood-policy');
const {
  processContentModerationMessage,
  isGroupStatusMention,
  isGroupStatusPost,
} = require('./services/tico-security').messageFilters;
const { applyCombinedModerationConsequences } = require('./services/tico-security/group-message-moderation');
const { processGroupRateLimitPipeline } = require('./services/tico-security/group-rate-limit-pipeline');
const { createMessageProcessingMemo } = require('./utils/messaging/message-processing-memo');
const { groupStatusWatch } = require('./services/tico-security/group-status-watch');
const { processarMensagemGatilho } = require('./services/tico-security/gatilhos');

// ─── Estado persistido (data.json — cache local; Mongo é a fonte de verdade) ─
const {
  msgCount,
  stickerCount,
  cmdCount,
  groupMsgCount,
  groupStickerCount,
  groupCmdCount,
  groupActivityCount,
  pinnedMessages,
  autoStickerGroups,
  getPrefix: getLegacyPrefix,
  contarMensagem,
  registrarAtividadeGrupo,
  registrarEventoMensagemUnico,
  contarCmd,
  contarSticker,
  relacionamentos,
  saveData,
} = require('./utils/persistence');

// ─── Gerenciador de Prefixos Centralizado ─────────────────────────
const {
  DEFAULT_PREFIXES,
  getGroupPrefix,
  setGroupPrefix,
  isValidGroupPrefix,
  matchCmd: matchPrefixCmd,
  extractArgs: extractPrefixArgs,
} = require('./utils/prefixos');

function getPrefix(jid) {
  const prefixoGrupo = getGroupPrefix(jid);
  return prefixoGrupo !== '!' ? prefixoGrupo : (getLegacyPrefix(jid) || '!');
}

// ─── Identidade / JID ─────────────────────────────────────────────────────
const {
  getSenderJid,
  getAlternateSenderJids,
  getParticipantJids,
  getJidDomain,
  isGroupJid,
  isPrivateJid,
  isPnJid,
  isLidJid,
  isBroadcastJid,
  normalizarJid,
  normalizarJidUsuario,
  normalizarJidComDominio,
  extrairNumero,
  registrarLidEMapping,
  resolveDisplayName,
  resolvePhoneAndJid,
  resolveMessageIdentity,
} = require('./utils/identity');
const { logError } = require('./utils/logging');
const { formatarCartaoTicoOrnamentado, compactarCabecalhoCartaoTico, formatarMensagemPrefixo } = require('./services/tico-messages/formatting');

// ─── Models ───────────────────────────────────────────────────────────────
const CarteiraGrupo = require(path.join(__dirname, 'models', 'CarteiraGrupo'));
const Usuario = require(path.join(__dirname, 'models', 'Usuario'));
const { isBotNumberBlocked } = require('./services/tico-security/bot-access-policy');
const {
  getGroupAccessStatus,
  buildLimitedGroupAccessNotice,
  isFreeGroupCommandAllowed,
} = require('./services/tico-group-access-policy');
const { hasUnrestrictedTicoAccess } = require('./config/tico-access-users');

// ─── Handlers ─────────────────────────────────────────────────────────────
const menuHandler           = require('./handlers/menus');
const figurinhaHandler      = require('./handlers/figurinha');
const gifHandler             = require('./handlers/gif');
const renomearFigHandler    = require('./handlers/renomearfig');
const audioStickerHandler   = require('./handlers/audio-sticker');
const diversaoHandler       = require('./handlers/diversao');
const trabalhoHandler       = require('./handlers/trabalho');
const pppHandler            = require('./handlers/diversao/ppp');
const futebolApiHandler     = require('./handlers/futebol-api');
const relacionamentoHandler = require('./handlers/relacionamento');
const grupoHandler          = require('./handlers/grupo');
const medievalHandler       = require('./handlers/medieval');
const republicaHandler       = require('./handlers/republica');
const imagemHandler         = require('./handlers/imagem');
const textoHandler          = require('./handlers/texto');
const utilidadeHandler      = require('./handlers/utilidade');
const authCodigoHandler      = require('./handlers/auth-codigo');
const codigoSenhaHandler     = require('./handlers/auth-codigosenha');
const aniversarioHandler    = require('./handlers/aniversario');
const alteradoresHandler    = require('./handlers/alteradores');
const downloadsHandler      = require('./handlers/utilidade/downloads');
const botPingHandler         = require('./handlers/extras/ping');
const pinnedHandler         = require('./handlers/diversao/pinned');
const pescaHandler          = require('./handlers/diversao/pesca');
const atividadeSemanalHandler = require('./handlers/grupo/atividade-semanal');
const natalHandler = require('./handlers/extras/natal');

// A leitura e invalidação do cache de configuração de grupos pertencem ao Tico Router.


async function avisarAdminsFalhaAntiLink(sock, jid, participanteJid) {
  let admins = [];
  try {
    const meta = await getGroupMetadataCached(sock, jid, true);
    admins = (meta?.participants || []).filter(p => p?.admin && p?.id);
  } catch (err) {
    console.error('[AntiLink] Não consegui consultar administradores para o alerta:', err.message);
  }

  const autorTag = participanteJid
    ? await resolveDisplayName(participanteJid, sock, contactNames, { fallback: 'um membro' })
    : 'autor não identificado';
  const tagsAdmins = (await Promise.all(admins.map(p => resolveDisplayName(
    p.id, sock, contactNames, { candidateJids: getParticipantJids(p), preferredName: p.notify || p.name, fallback: 'Administrador' }
  )))).map(nome => '*' + nome + '*').join(' · ');

  const texto =
    '🚨 *ANTI-LINK — AÇÃO NECESSÁRIA DOS ADMINISTRADORES* 🚨\n\n' +
    `O membro *${autorTag}* enviou uma mensagem de pagamento/convite com link suspeito.\n\n` +
    '⚠️ Não consegui remover o participante. O Tico Bot pode estar sem cargo de administrador ou sem permissão para remover membros.\n\n' +
    (tagsAdmins
      ? `🛡️ *Administradores:* ${tagsAdmins}\n\nRemovam esse membro manualmente e verifiquem as permissões do bot.`
      : '⚠️ Não consegui consultar a lista de administradores. Verifiquem as permissões do bot e removam o autor manualmente.');

  // A chamada propaga falhas para a camada de moderação, que regista o
  // resultado real da notificação sem guardar o texto enviado.
  await sock.sendMessage(jid, { text: texto });
}

const { handleRankGold, handleGive }                                 = require('./handlers/diversao/economia');
const { handleEmprestimo, handlePayEmprestimo, handleDivida }        = require('./handlers/diversao/emprestimo');
const { registerActiveGroup }                                       = require('./handlers/diversao');

const { prepareDailyMissionState, incrementMission } = require('./handlers/diversao/missoes');
const { addUserXp, addUserMessageCount, getBonusHorario, isXpEnabledForMessage } = require('./utils/xp');

const { identificarQuizDesconhecido } = require('./utils/quiz-commands');
const { envolverSocketTico } = require('./services/tico-messages/socket');
const { extractInteractiveCommand } = require('./services/tico-messages');
const { obterModoInterfaceConversa, salvarModoInterface, formatarCartaoModoInterface, criarTextoModoInterface } = require('./handlers/utilidade/modo-interface');

// Fix #1: unmuteUser agora é corretamente re-exportado por handlers/grupo/index.js!
const { isMuted, unmuteUser } = require('./handlers/grupo');
const { getGroupMetadataCached, normalizeJidBase } = require('./handlers/grupo/helpers');

// ═══════════════════════════════════════════════════════════════
// ─── Tico Router: estado partilhado e interpretação de comandos ─
// ═══════════════════════════════════════════════════════════════

const {
  contactNames,
  pendingMusic,
  activeGroups,
  pedidosPendentes,
  lastTexts,
  setBotJid,
  getBotJid,
  getCachedGrupoConfig,
  invalidateGrupoConfigCache,
  createCommandTextTools,
  createFootballCommandDispatcher,
  createQuizCommandDispatcher,
} = require('./services/tico-router');

const {
  VALID_PREFIXES,
  isAnyCmd,
  isPrefixOnly,
  normalizeCommandCaption,
  matchCmd,
  matchCmdStart,
} = createCommandTextTools(DEFAULT_PREFIXES);

const dispatchFootballCommand = createFootballCommandDispatcher({
  matchCmd,
  resolveFootballAlias: (command, prefixes) => futebolApiHandler.resolveFootballAlias(command, prefixes),
  VALID_PREFIXES,
  futebolApiHandler,
  diversaoHandler,
});

const dispatchQuizCommand = createQuizCommandDispatcher({
  matchCmd,
  identificarQuizDesconhecido,
  formatarCartaoTicoOrnamentado,
  compactarCabecalhoCartaoTico,
  diversaoHandler,
});

async function getSenderName(msg, sock, names = contactNames) {
  const senderJid = msg.key.participant || msg.key.remoteJid;
  return resolveDisplayName(senderJid, sock, names, {
    candidateJids: getAlternateSenderJids(msg),
    preferredName: msg.pushName,
    fallback: 'Usuário',
  });
}

/**
 * Obtém o registro PN/LID do participante diretamente da metadata actual do grupo.
 * Os aliases PN/LID vindos do evento só são aceites quando convergem para um único
 * registo de participante. Conflitos entre pessoas diferentes falham fechados.
 */
async function getVerifiedGroupParticipant(sock, groupJid, senderJid, senderAlternateJids = []) {
  if (!isGroupJid(groupJid) || typeof senderJid !== 'string') return null;
  const primaryJid = normalizarJidUsuario(senderJid);
  if (!primaryJid) return null;

  const candidateJids = new Set([
    primaryJid,
    ...(Array.isArray(senderAlternateJids) ? senderAlternateJids : [senderAlternateJids]),
  ].map(normalizarJidUsuario).filter(Boolean));

  function findMatchingParticipants(participants) {
    if (!Array.isArray(participants)) return [];
    return participants.filter(participant =>
      getParticipantJids(participant).some(jid => candidateJids.has(jid))
    );
  }

  try {
    let metadata = await getGroupMetadataCached(sock, groupJid);
    if (!Array.isArray(metadata?.participants)) return null;

    let matches = findMatchingParticipants(metadata.participants);

    // Cache sem correspondência ou com aliases ambíguos pode estar desactualizado.
    // Uma única leitura actualizada tenta resolver o caso; conflitos persistentes
    // continuam a falhar fechados.
    if (matches.length !== 1) {
      metadata = await getGroupMetadataCached(sock, groupJid, true);
      if (!Array.isArray(metadata?.participants)) return null;
      matches = findMatchingParticipants(metadata.participants);
    }

    return matches.length === 1 ? matches[0] : null;
  } catch (error) {
    logError('router', error, 'Não foi possível validar o participante pela metadata do grupo');
    return null;
  }
}

// Identifica Instagram Shop, convites/recompensas e o redirecionador externo l.instagram.com.
// Publicações, Reels, Stories e perfis normais continuam liberados.
function isInstagramShopOrInviteLink(texto) {
  const regex = /(?:https?:\/\/)?(?:[a-z0-9-]+\.)*instagram\.com(?::\d+)?(?:\/[^\s<>()]*)?/gi;
  const links = String(texto || '').match(regex) || [];

  return links.some(link => {
    try {
      const url = new URL(/^https?:\/\//i.test(link) ? link : 'https://' + link);
      const host = url.hostname.toLowerCase();
      const pathname = decodeURIComponent(url.pathname).toLowerCase();
      const isInstagramHost = host === 'instagram.com' || host.endsWith('.instagram.com');
      if (!isInstagramHost) return false;

      // Este subdomínio redireciona para destinos externos; não o tratamos como link de conteúdo Instagram.
      if (host === 'l.instagram.com') return true;

      const isShopHost = host === 'shop.instagram.com' || host.endsWith('.shop.instagram.com');
      const isShopPath = /\/(?:shop|shopping|product|products|checkout|store)(?:\/|$)/i.test(pathname) ||
        /\/[^/]+\/shop(?:\/|$)/i.test(pathname);
      const isInvitePath = /\/(?:invite|invites|invitation|invitations|referral|rewards|join)(?:\/|$)/i.test(pathname) ||
        /\/accounts\/(?:emailsignup|signup)(?:\/|$)/i.test(pathname);
      const inviteParams = ['invite', 'invite_code', 'invitecode', 'invite_token', 'referral', 'referral_code', 'referralcode'];
      const hasInviteParam = inviteParams.some(name => url.searchParams.has(name)) ||
        url.searchParams.get('template')?.toLowerCase() === 'referral';

      return isShopHost || isShopPath || isInvitePath || hasInviteParam;
    } catch {
      return false;
    }
  });
}

// Identifica links comerciais do TikTok Shop e links de convite/recompensa.
// Links normais de vídeos, perfis e fotos continuam liberados.
function isTikTokShopOrInviteLink(texto) {
  const regex = /(?:https?:\/\/)?(?:[a-z0-9-]+\.)*tiktok\.com(?::\d+)?(?:\/[^\s<>()]*)?/gi;
  const links = String(texto || '').match(regex) || [];

  return links.some(link => {
    try {
      const url = new URL(/^https?:\/\//i.test(link) ? link : 'https://' + link);
      const host = url.hostname.toLowerCase();
      const pathname = decodeURIComponent(url.pathname).toLowerCase();
      const isTikTokHost = host === 'tiktok.com' || host.endsWith('.tiktok.com');
      if (!isTikTokHost) return false;

      const isShopHost = host === 'shop.tiktok.com' || host.endsWith('.shop.tiktok.com');
      const isShopPath = /\/(?:shop|tiktok-shop|view\/product|product)(?:\/|$)/i.test(pathname);
      const isInviteHost = host === 't.tiktok.com';
      const isInvitePath = /\/(?:activity\/referral|referral|invite|invitation|tiktok-rewards|rewards)(?:\/|$)/i.test(pathname);
      const inviteParams = ['invite', 'invite_code', 'invitecode', 'invite_token', 'referral', 'referral_code', 'referralcode'];
      const hasInviteParam = inviteParams.some(name => url.searchParams.has(name)) ||
        url.searchParams.get('template')?.toLowerCase() === 'referral';

      return isShopHost || isShopPath || isInviteHost || isInvitePath || hasInviteParam;
    } catch {
      return false;
    }
  });
}

// A proteção Anti-Link é uma exceção ao estado /bot off: ela deve continuar
// moderando mensagens mesmo quando os demais comandos e recursos estão desligados.
async function handleAntiLinkMessage(sock, msg, content, jid, caption, senderJid, senderAlternateJids, cfgGrupo = null, options = {}) {
  return processAntiLinkMessage({
    sock,
    msg,
    content,
    rawMessage: msg?.message,
    jid,
    caption,
    senderJid,
    senderAlternateJids,
    cfgGrupo,
    getCachedGrupoConfig,
    isAdmin: (...args) => grupoHandler.isAdmin(...args),
    getVerifiedGroupParticipant,
    resolveDisplayName,
    contactNames,
    isTikTokShopOrInviteLink,
    isInstagramShopOrInviteLink,
    avisarFalha: avisarAdminsFalhaAntiLink,
    deferConsequences: options.deferConsequences === true,
    banOnDeleteFailure: options.banOnDeleteFailure === true,
    antiLinkAudit: options.antiLinkAudit || null,
    auditContext: options.auditContext || null,
  });
}

// ═══════════════════════════════════════════════════════════════
// ─── HANDLER PRINCIPAL (ROTEADOR DE COMANDOS) ──────────────────
// ═══════════════════════════════════════════════════════════════

const runGroupRateFiltersOnce = createMessageProcessingMemo();
const runGroupContentFiltersOnce = createMessageProcessingMemo();
// O Status de grupo expira após 24h. Mantemos a chave por 26h para impedir
// que notify, append ou os dois sockets repitam consequências para a mesma publicação.
const runGroupStatusModerationOnce = createMessageProcessingMemo({
  ttlMs: 26 * 60 * 60 * 1000,
  maxEntries: 20_000,
});
const runInvisibleStatusLookupOnce = createMessageProcessingMemo({
  ttlMs: 26 * 60 * 60 * 1000,
  maxEntries: 20_000,
});

async function processGroupMessageModeration(
  sock, msg, content, jid, caption, senderJid, senderAlternateJids,
  cfgGrupo, isCommand, options = {},
) {
  return runGroupContentFiltersOnce(msg, async () => {
    const requests = [];
    const antiLinkRequest = await handleAntiLinkMessage(
      sock, msg, content, jid, caption, senderJid, senderAlternateJids, cfgGrupo,
      {
        deferConsequences: true,
        // O fallback também precisa funcionar se o socket principal receber
        // primeiro a mensagem e a Sentinela for deduplicada depois.
        banOnDeleteFailure: options.banOnDeleteFailure !== false,
        antiLinkAudit: options.antiLinkAudit || null,
        auditContext: options.auditContext || null,
      },
    );
    if (Array.isArray(antiLinkRequest)) {
      requests.push(...antiLinkRequest.filter(request => request?.handled === true));
    } else if (antiLinkRequest && typeof antiLinkRequest === 'object') {
      requests.push(antiLinkRequest);
    }

    // Mensagens observadas pela Sentinela que n?o s?o classific?veis como
    // conte?do comum seguem exclusivamente pelo Anti-Link j? existente.
    if (options.antiLinkOnly !== true) {
      const contentRequest = await processContentModerationMessage({
        sock, msg, content, jid, senderJid, senderAlternateJids, cfgGrupo,
        isCommand,
        isAdmin: (...args) => grupoHandler.isAdmin(...args),
        getVerifiedGroupParticipant,
        resolveDisplayName,
        contactNames,
        deferConsequences: true,
      });
      if (contentRequest && typeof contentRequest === 'object') {
        // Mesmo quando o Anti-Link não detecta uma violação, os demais filtros
        // que partilham esta mensagem herdam a correlação do socket de origem.
        if (options.antiLinkAudit && !contentRequest.antiLinkAudit) {
          contentRequest.antiLinkAudit = options.antiLinkAudit;
        }
        if (options.auditContext && !contentRequest.auditContext) {
          contentRequest.auditContext = options.auditContext;
        }
        if (!Array.isArray(contentRequest.filterSources)) {
          contentRequest.filterSources = [contentRequest.source || 'content-filters'];
        }
        requests.push(contentRequest);
      }
    }

    return applyCombinedModerationConsequences({
      sock, msg, jid, requests, resolveDisplayName, contactNames, senderAlternateJids,
    });
  });
}

async function processGroupStatusModeration(
  sock, msg, content, jid, caption, senderJid, senderAlternateJids, runtimeContext = {},
) {
  if (!jid?.endsWith('@g.us') || !isGroupStatusPost(msg)) return false;

  const messageId = String(msg?.key?.id || '').trim();
  if (!messageId) {
    console.warn('[Anti-Status] Publicação ignorada: não há ID estável para deduplicação.');
    return false;
  }

  return runGroupStatusModerationOnce(msg, async () => {
    try {
      const cfgGrupo = await getCachedGrupoConfig(jid);
      return await processGroupMessageModeration(
        sock, msg, content, jid, caption, senderJid, senderAlternateJids, cfgGrupo, false,
        {
          banOnDeleteFailure: true,
          antiLinkAudit: runtimeContext.antiLinkAudit || null,
          auditContext: runtimeContext.auditContext || null,
        },
      );
    } catch (error) {
      // Mantém a reserva mesmo perante uma falha parcial: o segundo socket
      // nunca deve repetir uma exclusão/advertência/remoção potencialmente iniciada.
      console.error(
        '[Anti-Status] Falha ao processar a publicação; evento reservado para evitar consequências duplicadas:',
        error?.message || error,
      );
      return { handled: false, failed: true, deduplicated: true };
    }
  });
}

async function processGroupRateLimits(
  sock, msg, content, jid, senderJid, senderAlternateJids,
  botJid, author, raw, mensagemContavel, cfgGrupo,
) {
  return runGroupRateFiltersOnce(msg, () => processGroupRateLimitPipeline({
    sock, msg, content, jid, senderJid, senderAlternateJids, botJid, author,
    isCommand: isAnyCmd(raw),
    messageCountable: mensagemContavel,
    cfgGrupo,
    antiFloodPolicy,
    verificarSlowMode: (...args) => grupoHandler.verificarSlowMode(...args),
    verificarAntiFlood: (...args) => grupoHandler.verificarAntiFlood(...args),
    reivindicarAcaoAntiFlood: (...args) => grupoHandler.reivindicarAcaoAntiFlood(...args),
    processarMensagemAtividade: (...args) => atividadeSemanalHandler.processarMensagemAtividade(...args),
    isAdmin: (...args) => grupoHandler.isAdmin(...args),
    normalizarJid,
    avaliarResultadoRemocaoGrupo,
    logError,
  }));
}

/**
 * Entrada exclusiva da Sentinela. Reutiliza os filtros reais do Tico, mas
 * nunca chama o dispatcher de comandos, XP, boas-vindas ou funcionalidades.
 * Todas as consequências recebem o socket administrativo do Tico principal.
 */
async function processObservedMessageForFilters(adminSock, msg, runtimeContext = {}) {
  const jid = msg?.key?.remoteJid;
  if (!adminSock?.user || !jid?.endsWith('@g.us') ||
      msg?.key?.fromMe === true || !msg?.message) return false;

  const content = unwrapMessageContent(msg.message);
  const statusMention = isGroupStatusMention(msg);
  const conteudoContavel = isCountableMessageContent(content);

  const documentContent = content.documentWithCaptionMessage?.message;
  const imageMsg = content.imageMessage || documentContent?.imageMessage;
  const videoMsg = content.videoMessage || documentContent?.videoMessage;
  const audioMsg = content.audioMessage || documentContent?.audioMessage;
  const documentMsg = content.documentMessage || documentContent?.documentMessage;
  const interactivePlayCommand = extractInteractiveCommand(content);
  const textMsg = content.conversation ||
    content.extendedTextMessage?.text ||
    documentContent?.extendedTextMessage?.text ||
    '';
  const caption = normalizeCommandCaption(
    (
      interactivePlayCommand ||
      imageMsg?.caption ||
      videoMsg?.caption ||
      audioMsg?.caption ||
      documentMsg?.caption ||
      textMsg ||
      ''
    ).trim(),
    getGroupPrefix(jid),
  );

  const senderJid = getSenderJid(msg);
  const senderAlternateJids = getAlternateSenderJids(msg);

  // Status de grupo não é uma mensagem comum: encaminha directamente para
  // o pipeline de segurança, sem comandos, limites, XP ou actividade.
  if (isGroupStatusPost(msg)) {
    return processGroupStatusModeration(
      adminSock, msg, content, jid,
      caption, senderJid, senderAlternateJids, runtimeContext,
    );
  }

  // An isolated prefix must not prevent Anti-Link from inspecting structured metadata
  // that is absent from the ordinary caption/text fields.
  if (conteudoContavel && isPrefixOnly(caption)) return false;

  const possuiIdMensagem = typeof msg.key.id === 'string' && msg.key.id.trim().length > 0;
  const mensagemContavel = Boolean(
    possuiIdMensagem &&
    senderJid &&
    Boolean(msg.key.participant) &&
    conteudoContavel
  );
  const author = senderJid
    ? await getSenderName(msg, adminSock, contactNames)
    : 'participante não identificado';
  const cfgGrupo = await getCachedGrupoConfig(jid);
  const raw = caption.toLowerCase();

  if (!statusMention && senderJid && mensagemContavel) {
    const rateHandled = await processGroupRateLimits(
      adminSock,
      msg,
      content,
      jid,
      senderJid,
      senderAlternateJids,
      getBotJid(),
      author,
      raw,
      mensagemContavel,
      cfgGrupo,
    );
    if (rateHandled) return true;
  }

  return processGroupMessageModeration(
    adminSock,
    msg,
    content,
    jid,
    caption,
    senderJid,
    senderAlternateJids,
    cfgGrupo,
    isAnyCmd(raw),
    {
      banOnDeleteFailure: true,
      antiLinkOnly: !conteudoContavel && !statusMention,
      antiLinkAudit: runtimeContext.antiLinkAudit || null,
      auditContext: runtimeContext.auditContext || null,
    },
  );
}

async function consultRecentGroupStatusesForInvisibleMessage(adminSock, triggerMessage) {
  const jid = triggerMessage?.key?.remoteJid;
  if (!adminSock?.user || !jid?.endsWith('@g.us') ||
      triggerMessage?.key?.fromMe === true) {
    return { consulted: 0, reason: 'contexto-invalido' };
  }

  return runInvisibleStatusLookupOnce(triggerMessage, async () => {
    const recentStatuses = groupStatusWatch.getRecentGroupStatuses(jid);
    let processed = 0;

    // Reutiliza integralmente a entrada observadora e o memo de moderação.
    // Se o Status já tiver sido tratado quando chegou, não haverá nova consequência.
    for (const statusMessage of recentStatuses) {
      await processObservedMessageForFilters(adminSock, statusMessage, {
        statusLookupSource: 'sentinela-message-not-visible-to-admin',
      });
      processed += 1;
    }

    return { consulted: recentStatuses.length, processed };
  });
}

async function handleMessage(sock, msg, runtimeContext = {}) {
  const jid = msg?.key?.remoteJid;
  if (!jid || msg?.key?.fromMe === true || isBroadcastJid(jid)) return;
  const jidType = getJidDomain(jid) || 'unknown';

  // Reutiliza as identidades do próprio bot registadas pelo Runtime ao conectar.
  // O valor pode conter PN e LID, conforme getParticipantJids(sock.user).
  const botJid = getBotJid();

  const content = unwrapMessageContent(msg.message);
  const isGroupStatusMentionEvent = isGroupJid(jid) && isGroupStatusMention(msg);
  const isGroupStatusPostEvent = isGroupJid(jid) && isGroupStatusPost(msg);
  const paymentDiagnosticsEnabled =
    String(process.env.TICO_ANTILINK_PAYMENT_DIAGNOSTICS || '').toLowerCase() === 'true';
  const isPaymentForDiagnostics =
    paymentDiagnosticsEnabled && isGroupJid(jid) && isPaymentMessageContent(msg?.message || content);
  const messageIsCountable = isCountableMessageContent(content);

  if (isPaymentForDiagnostics) {
    console.info('[AntiLink][payment-diagnostic]', JSON.stringify({
      stage: 'router_received_payment',
      messageTypes: Object.keys(content || {}),
      messageCountable: messageIsCountable,
    }));
  }
  // Notificações de menção de status não são mensagens contabilizáveis, mas
  // precisam atravessar o roteador para que o Anti-Status possa moderá-las.
  if (!messageIsCountable && !isGroupStatusMentionEvent && !isGroupStatusPostEvent) {
    if (isPaymentForDiagnostics) {
      console.info('[AntiLink][payment-diagnostic]', JSON.stringify({
        stage: 'router_filtered_before_classification',
      }));
    }
    console.log(
      `[Router] Mensagem privada/grupo ignorada antes da classificação — jidType=${jidType} tipos=${Object.keys(content || {}).join(',') || 'none'}`
    );
    return;
  }

  const documentContent = content.documentWithCaptionMessage?.message;
  const imageMsg  = content.imageMessage || documentContent?.imageMessage;
  const videoMsg  = content.videoMessage || documentContent?.videoMessage;
  const audioMsg  = content.audioMessage || documentContent?.audioMessage;
  const documentMsg = content.documentMessage || documentContent?.documentMessage;
  const interactivePlayCommand = extractInteractiveCommand(content);
  const interactiveReplyType = [
    'interactiveResponseMessage',
    'templateButtonReplyMessage',
    'buttonsResponseMessage',
    'listResponseMessage',
  ].find(type => content?.[type]);
  if (interactiveReplyType && !interactivePlayCommand) {
    console.warn(
      '[Router] Resposta interativa não reconhecida — ' +
      'jidType=' + jidType +
      ' tipo=' + interactiveReplyType +
      ' campos=' + Object.keys(content[interactiveReplyType] || {}).join(',')
    );
  }
  const textMsg   = content.conversation ||
    content.extendedTextMessage?.text ||
    documentContent?.extendedTextMessage?.text ||
    '';
  const captionOriginal = (
    interactivePlayCommand ||
    imageMsg?.caption ||
    videoMsg?.caption ||
    audioMsg?.caption ||
    documentMsg?.caption ||
    textMsg ||
    ''
  ).trim();
  const caption = normalizeCommandCaption(captionOriginal, getGroupPrefix(jid));

  // Prefixo sem nome de comando não deve activar handlers nem gerar respostas.
  // Uma publicação de Status, mesmo que comece por "!", nunca é um comando.
  if (isPrefixOnly(caption) && !isGroupStatusPostEvent) return;

  const isGroup = isGroupJid(jid);
  const isPrivate = isPrivateJid(jid);
  const senderJid = getSenderJid(msg);
  const possuiIdMensagem = typeof msg.key.id === 'string' && msg.key.id.trim().length > 0;
  const mensagemContavel = Boolean(
    possuiIdMensagem &&
    senderJid &&
    (!isGroup || Boolean(msg.key.participant)) &&
    isCountableMessageContent(content)
  );

  // Um ID do WhatsApp identifica o evento original. Reentregas do mesmo evento
  // não podem repetir comandos, XP, missões ou estatísticas.
  if (possuiIdMensagem && senderJid) {
    // O ID é único no contexto do chat; não incluir o PN/LID evita
    // duplicação caso a identificação do remetente seja apresentada em outro formato.
    const chaveEvento = JSON.stringify([jid, msg.key.id]);
    if (!registrarEventoMensagemUnico(chaveEvento)) {
      console.log(`[Router] Mensagem duplicada ignorada — jidType=${jidType}`);
      return;
    }
  }

  const author = await getSenderName(msg, sock, contactNames);
  const senderAlternateJids = getAlternateSenderJids(msg);
  const identidadeTelefone = senderAlternateJids.find(id =>
    isPnJid(id) || getJidDomain(id) === 'c.us'
  );
  const identidadeContador = normalizarJidUsuario(identidadeTelefone || senderJid) || senderJid;

  const raw     = caption.toLowerCase();
  const cmdWord = raw.split(/\s+/)[0];
  const cmd     = raw;
  console.log(
    `[Router] Mensagem interpretada — jidType=${jidType} privado=${isPrivate} comando=${!isGroupStatusPostEvent && isAnyCmd(raw) ? cmdWord : 'none'} interativo=${Boolean(interactivePlayCommand)} tipos=${Object.keys(content || {}).join(',') || 'none'}`
  );

  // Respostas de comandos usam o cartão visual do Tico. A camada apenas intercepta
  // sendMessage e mantém os demais métodos do socket intactos.
  if (!isGroupStatusPostEvent && isAnyCmd(caption)) sock = envolverSocketTico(sock);

  if (isGroup) {
    registerActiveGroup(jid);
    activeGroups.add(jid);
  }

  // Registra PN ↔ LID antes dos comandos que retornam cedo (ex.: /bot off).
  // O par só é aceito quando o remetente principal corresponde a uma linha
  // da metadata do grupo; campos PN/LID vindos apenas da mensagem não bastam.
  const temIdentidadeLid = isLidJid(senderJid) || senderAlternateJids.some(isLidJid);
  const participanteMetadataVerificado = isGroup && senderJid && temIdentidadeLid
    ? await getVerifiedGroupParticipant(sock, jid, senderJid)
    : null;
  if (senderJid && temIdentidadeLid) {
    await registrarLidEMapping(
      msg,
      msg.pushName || author,
      participanteMetadataVerificado
    ).catch(error => logError('router', error, 'Falha ao salvar vínculo PN/LID validado antes do comando'));
  }

  // Identidades PN/LID resolvidas são reutilizadas pelo bloqueio global e
  // pela exceção individual de acesso completo ao Tico.
  let identidadesRemetente = [];
  if (senderJid) {
    const identidadePersistida = isLidJid(senderJid)
      ? await resolvePhoneAndJid(senderJid, sock).catch(() => null)
      : null;
    identidadesRemetente = [...new Set([
      senderJid,
      ...senderAlternateJids,
      identidadePersistida?.pnJid,
      identidadePersistida?.lidJid,
      identidadePersistida?.resolvedJid,
    ]
      .filter(id => typeof id === 'string')
      .map(id => normalizarJidUsuario(id) || id.trim().toLowerCase())
      .filter(id => id.includes('@')))];
    try {
      if (await isBotNumberBlocked(Usuario, identidadesRemetente)) {
        console.log(`[Router] Remetente bloqueado — jidType=${jidType}`);
        return;
      }
    } catch (error) {
      // A indisponibilidade da consulta não deve interromper o roteador inteiro.
      logError('router', error, 'Não foi possível consultar o bloqueio global do número');
    }
  }

  // Uma publicação de Status segue apenas pela moderação central. Esta reserva
  // partilhada é feita antes da consulta de configuração e de qualquer acção,
  // impedindo que principal e Sentinela apliquem consequências em duplicado.
  if (isGroupStatusPostEvent) {
    await processGroupStatusModeration(
      sock, msg, content, jid, caption, senderJid, senderAlternateJids, runtimeContext,
    );
    return;
  }

  // A exceção individual usa o remetente normalizado e, quando aplicável,
  // todos os JIDs extraídos do participante já confirmado pela metadata do grupo.
  // Não usa senderPn/participantPn isolados do payload como prova de identidade.
  const usuarioComAcessoCompleto = hasUnrestrictedTicoAccess([
    normalizarJidUsuario(senderJid),
    ...(participanteMetadataVerificado
      ? getParticipantJids(participanteMetadataVerificado)
      : []),
  ]);

  if (isGroup && (
    matchCmd(cmdWord, 'recuperar')
    || matchCmd(cmdWord, 'recuperarsenha')
    || matchCmd(cmdWord, 'token')
  )) {
    await sock.sendMessage(jid, {
      text: '🔐 Por segurança, solicite o código de recuperação diretamente na conversa privada com o Tico. Este comando não pode ser usado em grupos.',
    }, { quoted: msg });
    return;
  }

  // Free groups can execute only the centrally listed commands and view-only menus.
  let grupoAcessoLimitado = false;
  const mensagemComMidia = Boolean(imageMsg || videoMsg || audioMsg || documentMsg);
  if (isGroup && (isAnyCmd(caption) || mensagemComMidia)) {
    const statusAcesso = usuarioComAcessoCompleto
      ? 'full'
      : await getGroupAccessStatus(jid);
    grupoAcessoLimitado = statusAcesso === 'limited';

    if (grupoAcessoLimitado && isAnyCmd(caption)) {
      const comandoPermitido = isFreeGroupCommandAllowed(caption, {
        interactiveCommand: interactivePlayCommand,
      });
      if (!comandoPermitido) {
        await sock.sendMessage(jid, {
          text: buildLimitedGroupAccessNotice(getPrefix(jid)),
        }, { quoted: msg });
        return;
      }
    }
  }

  // ── Guard bot on/off (funciona com qualquer prefixo !, ., /, ,, # ou customizado) ──
  if (isGroup && matchPrefixCmd(caption, 'bot', jid)) {
    const args = extractPrefixArgs(caption, 'bot', jid);
    if (args.trim()) {
      if (senderJid) contarCmd(senderJid, jid, identidadeContador);
      const isAdm = await grupoHandler.isAdmin(sock, jid, senderJid, senderAlternateJids).catch(() => false);
      await grupoHandler.handleBotToggle(sock, msg, jid, args, isAdm);
      return;
    }
  }

  // ── Guard bot ativo no grupo ──────────────────────────────────
  let cfgGrupo = null;
  if (isGroup) cfgGrupo = await getCachedGrupoConfig(jid);

  // Notificações de menção de status seguem apenas pelo pipeline de moderação;
  // não entram em comandos, XP, atividade ou contadores comuns do grupo.
  if (isGroupStatusMentionEvent) {
    await processGroupMessageModeration(
      sock, msg, content, jid, caption, senderJid, senderAlternateJids, cfgGrupo, false,
      {
        antiLinkAudit: runtimeContext.antiLinkAudit || null,
        auditContext: runtimeContext.auditContext || null,
      },
    );
    return;
  }

  // ── Prefixo personalizado por grupo ──────────────────────────
  if (matchPrefixCmd(caption, 'prefixo', jid)) {
    if (!isGroup) {
      await sock.sendMessage(jid, {
        text: formatarMensagemPrefixo('⚠️ *USO EM GRUPO*', [
          'O prefixo só pode ser configurado dentro de um grupo.',
        ]),
      }, { quoted: msg });
      return;
    }

    const ehAdmin = await grupoHandler.isAdmin(sock, jid, senderJid, senderAlternateJids).catch(() => false);
    if (!ehAdmin) {
      await sock.sendMessage(jid, {
        text: formatarMensagemPrefixo('⛔ *ACESSO RESTRITO*', [
          'Apenas administradores do grupo podem alterar o prefixo.',
        ]),
      }, { quoted: msg });
      return;
    }

    if (senderJid) contarCmd(senderJid, jid, identidadeContador);
    const argumento = extractPrefixArgs(caption, 'prefixo', jid).trim();
    const prefixoAtual = getPrefix(jid);

    if (!argumento) {
      await sock.sendMessage(jid, {
        text: formatarMensagemPrefixo('🔤 *PREFIXO DO GRUPO*', [
          `Prefixo atual: *${prefixoAtual}*`,
          '',
          `Para alterar: *${prefixoAtual}prefixo <número ou símbolo>*`,
          'Use exatamente um número ou símbolo, sem letras, espaços ou caracteres repetidos.',
        ]),
      }, { quoted: msg });
      return;
    }

    if (!isValidGroupPrefix(argumento)) {
      await sock.sendMessage(jid, {
        text: formatarMensagemPrefixo('⚠️ *PREFIXO INVÁLIDO*', [
          'Informe exatamente um único número ou símbolo.',
          'Letras, espaços e mais de um caractere não são permitidos.',
        ]),
      }, { quoted: msg });
      return;
    }

    try {
      await setGroupPrefix(jid, argumento);
      invalidateGrupoConfigCache(jid);
      await sock.sendMessage(jid, {
        text: formatarMensagemPrefixo('✅ *PREFIXO ATUALIZADO!*', [
          `Novo prefixo: *${argumento}*`,
          `Exemplo: *${argumento}menu*`,
          'Os prefixos padrão continuam disponíveis como alternativa.',
        ]),
      }, { quoted: msg });
    } catch (error) {
      logError('router', error, 'Não foi possível atualizar o prefixo do grupo');
      await sock.sendMessage(jid, {
        text: formatarMensagemPrefixo('❌ *FALHA AO ATUALIZAR*', [
          'Não consegui salvar o novo prefixo agora.',
          'Tenta novamente em instantes.',
        ]),
      }, { quoted: msg });
    }
    return;
  }

  const modoInterfaceAtual = obterModoInterfaceConversa(cfgGrupo, isPrivate);

  // Evento de Natal: os comandos públicos continuam sendo !arvore, !enfeite e !presente.
  // A gestão do período é uma subopção administrativa de !arvore, não um comando separado.
  const comandoNatal = matchPrefixCmd(caption, 'arvore', jid)
    ? 'arvore'
    : (matchPrefixCmd(caption, 'enfeite', jid) ? 'enfeite' : null);
  if (comandoNatal) {
    if (senderJid) contarCmd(senderJid, jid, identidadeContador);
    const argumentosNatal = comandoNatal === 'arvore'
      ? extractPrefixArgs(caption, 'arvore', jid).trim()
      : '';
    const isAdminNatal = argumentosNatal && isGroup
      ? await grupoHandler.isAdmin(sock, jid, senderJid, senderAlternateJids).catch(() => false)
      : false;
    await natalHandler.handleCommand(
      sock,
      msg,
      jid,
      senderJid,
      senderAlternateJids,
      author,
      comandoNatal,
      argumentosNatal,
      isAdminNatal,
      getPrefix(jid),
    );
    return;
  }

  if (matchCmd(cmdWord, 'modomenu')) {
    if (!isGroup) {
      await sock.sendMessage(jid, { text: '⚙️ A configuração de modo é feita dentro de cada grupo. Usa /modomenu num grupo do Tico.' }, { quoted: msg });
      return;
    }
    await sock.sendMessage(jid, { text: criarTextoModoInterface(modoInterfaceAtual, getPrefix(jid)) }, { quoted: msg });
    return;
  }

  if (matchCmd(cmdWord, 'modotradicional')) {
    await sock.sendMessage(jid, {
      text: '🚫 O modo tradicional foi descontinuado. A interface interativa é o padrão obrigatório do Tico.',
    }, { quoted: msg });
    return;
  }

  const modoSolicitado = matchCmd(cmdWord, 'modointerativo') ? 'interativo' : null;
  if (modoSolicitado) {
    if (!isGroup) {
      await sock.sendMessage(jid, { text: '⚙️ Usa este comando dentro do grupo em que desejas reafirmar a interface interativa.' }, { quoted: msg });
      return;
    }
    const isAdm = await grupoHandler.isAdmin(sock, jid, senderJid, senderAlternateJids).catch(() => false);
    if (!isAdm) {
      await sock.sendMessage(jid, { text: '⛔ Apenas administradores do grupo podem reafirmar a configuração de interface.' }, { quoted: msg });
      return;
    }
    try {
      const GrupoConfig = require('./models/GrupoConfig');
      await salvarModoInterface(GrupoConfig, jid, modoSolicitado);
      invalidateGrupoConfigCache(jid);
      const descricao = 'A interface interativa é obrigatória e está ativa neste grupo. /menu, /play, PPP, Quiz, lojas, pedidos de relacionamento e Tico Pets usam botões e listas.';
      const tituloModo = '✅ MODO INTERATIVO ATIVO';
      await sock.sendMessage(jid, {
        text: formatarCartaoModoInterface(tituloModo, [
          descricao,
          'Consulta *' + getPrefix(jid) + 'modomenu* para ver a configuração.',
        ]),
      }, { quoted: msg });
    } catch (error) {
      logError('router', error, 'Não foi possível guardar o modo de interface do grupo');
      await sock.sendMessage(jid, { text: '❌ Não consegui guardar o modo de interface agora. Tenta novamente.' }, { quoted: msg });
    }
    return;
  }

  // ── BLOQUEIO DE FIGURINHAS POR GRUPO ──────────────────────────
  // Figurinhas são permitidas por padrão; somente hashes banidos recebem consequência.
  if (isGroup && await grupoHandler.moderarFigurinhaBanida(sock, msg, content, jid)) return;

  // Gestão das figurinhas e da consequência permanece disponível com os comandos gerais desligados.
  if (matchPrefixCmd(caption, 'rmfig', jid)) {
    await grupoHandler.handleFigBanir(sock, msg, content, jid, getPrefix(jid));
    return;
  }
  if (matchPrefixCmd(caption, 'permfig', jid)) {
    await grupoHandler.handleFigDesbanir(
      sock, msg, content, jid, extractPrefixArgs(caption, 'permfig', jid), getPrefix(jid),
    );
    return;
  }
  if (matchPrefixCmd(caption, 'fig', jid)) {
    const acaoFigurinhas = extractPrefixArgs(caption, 'fig', jid).trim().toLowerCase();
    if (acaoFigurinhas === 'off' || acaoFigurinhas === 'on') {
      await grupoHandler.configurarSistemaFigurinhas(
        sock, msg, jid, acaoFigurinhas === 'on', getPrefix(jid),
      );
      return;
    }
  }
  if (matchPrefixCmd(caption, 'figadv', jid)) {
    await grupoHandler.configurarConsequencia(sock, msg, jid, 'advertencia', getPrefix(jid));
    return;
  }
  if (matchPrefixCmd(caption, 'figban', jid)) {
    await grupoHandler.configurarConsequencia(sock, msg, jid, 'banimento', getPrefix(jid));
    return;
  }
  if (matchPrefixCmd(caption, 'figbanidas', jid)) {
    await grupoHandler.handleFigBanidas(
      sock, msg, jid, extractPrefixArgs(caption, 'figbanidas', jid), getPrefix(jid), modoInterfaceAtual,
    );
    return;
  }

  if (cfgGrupo?.botAtivo === false) {
    // A ordem é a mesma do fluxo normal: Slow Mode/Anti-Flood antes dos filtros
    // de conteúdo, para que uma violação de Anti-Link não os interrompa.
    if (await processGroupRateLimits(
      sock, msg, content, jid, senderJid, senderAlternateJids,
      botJid, author, raw, mensagemContavel, cfgGrupo,
    )) return;
    await processGroupMessageModeration(
      sock, msg, content, jid, caption, senderJid, senderAlternateJids, cfgGrupo, isAnyCmd(raw),
      {
        antiLinkAudit: runtimeContext.antiLinkAudit || null,
        auditContext: runtimeContext.auditContext || null,
      },
    );
    return;
  }

  // Reacções não contam como reincidência de mute: apenas mensagens enviadas
  // pelo participante podem iniciar o temporizador de remoção.
  if (isGroup && senderJid && !isReactionMessageContent(msg)) {
    const senderNorm = normalizarJid(senderJid);
    if (senderNorm && isMuted(jid, senderNorm, senderAlternateJids)) {
      const chaveTimer = `mute:${jid}:${senderNorm}`;

      if (!global._muteTimers) global._muteTimers = new Map();

      if (!global._muteTimers.has(chaveTimer)) {
        await sock.sendMessage(jid, {
          text: `🔇 *${author}* está mutado! Será removido em *20 segundos* se falar novamente.`,
        }).catch(() => {});

        const timer = setTimeout(async () => {
          // O desmute pode ter acontecido depois da mensagem que iniciou o timer.
          // Só remove se este ainda for o timer activo e o participante continuar mutado.
          const timersAtivos = global._muteTimers;
          if (timersAtivos?.get(chaveTimer) !== timer) return;
          if (!isMuted(jid, senderNorm, senderAlternateJids)) {
            timersAtivos.delete(chaveTimer);
            return;
          }

          try {
            await sock.groupParticipantsUpdate(jid, [senderJid], 'remove');
          } catch (e) {
            console.error('❌ Erro ao remover mutado após cooldown:', e.message);
            await sock.sendMessage(jid, {
              text: `⚠️ Não consegui remover *${author}*. O *Tico Bot precisa ser administrador do grupo* para remover participantes.`,
            }).catch(() => {});
          }
          unmuteUser(jid, senderNorm, senderAlternateJids);
          global._muteTimers.delete(chaveTimer);
        }, 20 * 1000);

        global._muteTimers.set(chaveTimer, timer);
      }

      return;
    }
  }

  if (senderJid && !temIdentidadeLid) {
    registrarLidEMapping(msg, msg.pushName || author)
      .catch(error => logError('router', error, 'Falha ao salvar vínculo PN/LID em segundo plano'));
  }

  // ── Restrição temporária do Anti-Flood ───────────────────────
  // Mensagens posteriores à reincidência são apagadas por 60 segundos.
  // Protecoes de frequencia: Slow Mode, Anti-Flood e Atividade Semanal.
  if (await processGroupRateLimits(
    sock, msg, content, jid, senderJid, senderAlternateJids,
    botJid, author, raw, mensagemContavel, cfgGrupo,
  )) return;

  if (senderJid && mensagemContavel) {
    contarMensagem(identidadeContador, author, isGroup ? jid : null);
    if (isGroup && !isAnyCmd(raw)) {
      registrarAtividadeGrupo(identidadeContador, jid, classificarCategoriaAtividade(content));
    }

    // XP/níveis dos grupos só avançam se um administrador ativar a opção.
    // A contagem de mensagens permanece ativa mesmo quando o XP está desligado.
    if (isXpEnabledForMessage(isGroup, cfgGrupo)) {
      const bonusInfo = getBonusHorario();
      const xpGanho = bonusInfo.xp;

      addUserXp(senderJid, xpGanho, msg.pushName || author).catch(() => {});

      if (isGroup) {
        CarteiraGrupo.incrementXp(normalizarJid(senderJid), jid, xpGanho)
          .then(resGroup => {
            if (resGroup?.levelUp) {
              sock.sendMessage(jid, {
                text: [
                  '╔══════════════════════╗',
                  '       🔥 Tico 🔥',
                  '╚══════════════════════╝',
                  '',
                  '🎉 *VOCÊ SUBIU DE NÍVEL!*',
                  '━━━━━━━━━━━━━━━━━━━━━━━━',
                  '',
                  `🏅 Parabéns, *${author}*!`,
                  `Você alcançou o *Nível ${resGroup.level}*!`,
                  '',
                  '📈 *BÔNUS DE EXPERIÊNCIA*',
                  `${bonusInfo.emoji} ${bonusInfo.bonusName}`,
                  `+ ${xpGanho} XP por mensagem`,
                  '',
                  '🚀 Continue participando para avançar ainda mais!',
                  '',
                  '━━━━━━━━━━━━━━━━━━━━━━━━',
                ].join('\n'),
              }).catch(() => {});
            }
          })
          .catch(() => {});
      }
    } else {
      // O XP pode estar desligado, mas os dois contadores persistentes continuam a avançar.
      addUserMessageCount(senderJid, msg.pushName || author).catch(() => {});
      if (isGroup) {
        CarteiraGrupo.incrementarMensagem(normalizarJid(senderJid), jid, msg.pushName || author)
          .catch(error => logError('router', error, 'Falha ao registrar mensagem na carteira do grupo'));
      }
    }
  }

  // Convites nativos também são mensagens recebidas e entram nas estatísticas.
  if (isPrivate) {
    const billingHandler = require('./handlers/cobranca');
    if (billingHandler.extractGroupInviteDetails(caption, msg.message || content)) {
      const handledInvite = await billingHandler.handleBillingMessage(sock, msg, {
        jid,
        caption,
        senderJid,
        alternateJids: senderAlternateJids,
        isPrivate,
        prefixes: VALID_PREFIXES,
        messageContent: msg.message || content,
      });
      if (handledInvite) return;
    }
  }

  // ── Substituição estilo vim (s/antigo/novo/) ─────────────────
  const subMatch = caption.match(/^[!.]s\/([^\/]+)\/([^\/]+)\/?/i);
  if (subMatch && (isPrivate || content.extendedTextMessage?.contextInfo?.quotedMessage)) {
    if (senderJid) contarCmd(senderJid, isGroup ? jid : null, identidadeContador);
    const pattern     = subMatch[1];
    const replacement = subMatch[2];
    const targetText  =
      content.extendedTextMessage?.contextInfo?.quotedMessage?.conversation ||
      lastTexts.get(jid) ||
      '';

    if (!targetText) {
      await sock.sendMessage(jid, { text: '⚠️ Nenhuma mensagem para corrigir.' }, { quoted: msg });
    } else {
      try {
        const newText = targetText.replace(new RegExp(pattern, 'g'), replacement);
        await sock.sendMessage(jid, {
          text: newText === targetText ? '⚠️ Nada foi alterado.' : newText,
        }, { quoted: msg });
      } catch {
        await sock.sendMessage(jid, { text: '⚠️ Padrão inválido.' }, { quoted: msg });
      }
    }
    return;
  }

  if (isPrivate && textMsg && !isAnyCmd(raw)) lastTexts.set(jid, textMsg);

  // ── Anti-Link com lista branca e bloqueio de mensagens de pagamento ──
  if (await processGroupMessageModeration(
    sock, msg, content, jid, caption, senderJid, senderAlternateJids, cfgGrupo, isAnyCmd(raw),
    {
      antiLinkAudit: runtimeContext.antiLinkAudit || null,
      auditContext: runtimeContext.auditContext || null,
    },
  )) return;

  // Gatilhos personalizados: apenas texto normal, depois dos filtros de moderação.
  if (isGroup && cfgGrupo?.gatilhosAtivo === true && textMsg && !isAnyCmd(raw) && senderJid) {
    const gatilhoRespondido = await processarMensagemGatilho({
      sock,
      msg,
      jid,
      texto: textMsg,
      cfgGrupo,
      senderJid,
      isCommand: isAnyCmd(raw),
    });
    if (gatilhoRespondido) return;
  }

  // ── Gestão do Tico VIP Comunidade ──
  const communityHandled = await require('./handlers/tico-vip-comunidade')
    .handleCommunityMessage(sock, msg, {
      jid,
      caption,
      senderJid,
      alternateJids: senderAlternateJids,
      isPrivate,
      prefixes: VALID_PREFIXES,
      instanceId: process.env.TICO_INSTANCE_ID || null,
    });
  if (communityHandled) return;

  // ── Planos, pagamentos e convites para adicionar o Tico a grupos ──
  const billingHandled = await require('./handlers/cobranca').handleBillingMessage(sock, msg, {
    jid,
    caption,
    senderJid,
    alternateJids: senderAlternateJids,
    isPrivate,
    prefixes: VALID_PREFIXES,
    messageContent: content,
  });
  if (billingHandled) return;

  // A continuação de /saudio é desactivada no acesso gratuito; apenas !sa e !s ficam disponíveis.
  if (!grupoAcessoLimitado) {
    const soundStickerVisualHandled = await audioStickerHandler.handlePendingVisual(
      sock, msg, content, jid, author, senderJid, stickerCount
    );
    if (soundStickerVisualHandled) return;

    if (content.audioMessage) {
      const soundStickerHandled = await audioStickerHandler.handlePendingAudio(
        sock, msg, content, jid, author, senderJid, stickerCount
      );
      if (soundStickerHandled) return;
    }
  }

  // ── Auto-Sticker ─────────────────────────────────────────────
  if (isGroup && !grupoAcessoLimitado && autoStickerGroups.has(jid) && !isAnyCmd(raw)) {
    if (imageMsg || videoMsg) {
      try { await figurinhaHandler.processMedia(sock, msg, content, jid, author, stickerCount); } catch (error) { logError('AutoSticker', error, 'Falha ao processar mídia automaticamente'); }
      return;
    }
  }

  // ── Respostas por texto a pedidos de relacionamento ─────────
  // A chave pendente pode ser PN enquanto a resposta chega como LID (ou vice-versa).
  // Reutiliza a resolução central de identidades antes de decidir se "sim/não"
  // pertence a um pedido, em vez de exigir igualdade literal entre as chaves.
  const respostaPedidoTexto = raw.trim().toLocaleLowerCase('pt-BR');
  if (senderJid && ['sim', 'nao', 'não'].includes(respostaPedidoTexto)) {
    const temPedidoPendente = await relacionamentoHandler.hasPendingRequestForMessage(
      senderJid, msg, pedidosPendentes,
    );
    if (temPedidoPendente && respostaPedidoTexto === 'sim') {
      await relacionamentoHandler.handleEuAceito(sock, msg, jid, senderJid, relacionamentos, pedidosPendentes, contactNames);
      return;
    }
    if (temPedidoPendente) {
      await relacionamentoHandler.handleEuRecuso(sock, msg, jid, senderJid, pedidosPendentes, contactNames);
      return;
    }
  }

  // ── Quiz ativo ───────────────────────────────────────────────
  // Só mensagens sem prefixo são respostas. Comandos como /quizhelp e /menu
  // devem continuar pelo roteador normal, mesmo enquanto houver quiz ativo.
  const respostaQuizInterativa = /^\/quizresposta [a-d] [a-f0-9]{16}$/i.test(interactivePlayCommand)
    && modoInterfaceAtual === 'interativo';
  const quizInterativoExiste = respostaQuizInterativa
    && diversaoHandler.hasInteractiveQuizToken?.(interactivePlayCommand.split(/\s+/)[2], jid);
  if ((diversaoHandler.hasActiveQuizForMessage?.(msg, senderJid) && (!isAnyCmd(raw) || respostaQuizInterativa)) || quizInterativoExiste) {
    await diversaoHandler.handleQuiz(
      sock, msg, jid, author, senderJid, caption,
      { modoInterface: modoInterfaceAtual }
    );
    return;
  }

  // ── Resposta pendente de !saquear ─────────────────────────────
  if (isGroup && medievalHandler.saqueState.has(`${jid}:${senderJid}`)) {
    const tratado = await medievalHandler.handleRespostaSaque(sock, msg, jid, senderJid, caption);
    if (tratado) return;
  }

  // ── Anagrama ativo ───────────────────────────────────────────
  if (diversaoHandler.anagramaState?.has(senderJid)) {
    await diversaoHandler.handleAnagrama(sock, msg, jid, author, senderJid, caption);
    return;
  }

  // Respostas em texto do cadastro PPP são processadas antes do filtro de comandos.
  // O fluxo só consome mensagens privadas de identidades com um cadastro pendente.
  if (!isAnyCmd(raw) && await pppHandler.handlePendingMessage(
    sock, msg, jid, senderJid, senderAlternateJids, caption, content
  )) return;

  if (!isAnyCmd(raw)) {
    if (isPrivate) console.log('[Router] Mensagem privada chegou ao fim sem ser reconhecida como comando.');
    return;
  }
  if (senderJid) contarCmd(senderJid, isGroup ? jid : null, identidadeContador);

  // ── PING E DIAGNÓSTICO DO BOT ─────────────────────────────────
  if (matchPrefixCmd(caption, 'ping', jid) && !extractPrefixArgs(caption, 'ping', jid)) {
    await botPingHandler.handleBotPing(sock, msg, jid);
    return;
  }

  // ── ALTERADORES DE MÍDIA (voz/vídeo) ───────────────────────────
  // Precisa vir ANTES do intercept de acessórios de casal logo abaixo —
  // como esses comandos usam prefixo "." e não estavam em nenhuma lista de
  // exclusão, o intercept os capturava primeiro e eles nunca chegavam a
  // ser processados de verdade (por isso pareciam simplesmente não funcionar).
  if (matchCmd(cmdWord, 'videolento'))      { await alteradoresHandler.handleVideoLento(sock, msg, jid);     return; }
  if (matchCmd(cmdWord, 'videorapido'))     { await alteradoresHandler.handleVideoRapido(sock, msg, jid);    return; }
  if (matchCmd(cmdWord, 'videocontrario'))  { await alteradoresHandler.handleVideoContrario(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'reversevideo'))    { await alteradoresHandler.handleReverseVideo(sock, msg, jid);   return; }
  if (matchCmd(cmdWord, 'audiolento'))      { await alteradoresHandler.handleAudioLento(sock, msg, jid);     return; }
  if (matchCmd(cmdWord, 'audiorapido'))     { await alteradoresHandler.handleAudioRapido(sock, msg, jid);    return; }
  if (matchCmd(cmdWord, 'grave'))           { await alteradoresHandler.handleGrave(sock, msg, jid);          return; }
  if (matchCmd(cmdWord, 'esquilo'))         { await alteradoresHandler.handleEsquilo(sock, msg, jid);        return; }
  if (matchCmd(cmdWord, 'bass'))            { await alteradoresHandler.handleBass(sock, msg, jid);           return; }
  if (matchCmd(cmdWord, 'vozmenino'))       { await alteradoresHandler.handleVozMenino(sock, msg, jid);      return; }
  if (matchCmd(cmdWord, 'vozgrossa'))       { await alteradoresHandler.handleVozGrossa(sock, msg, jid);      return; }
  if (matchCmd(cmdWord, 'vozmulher'))       { await alteradoresHandler.handleVozMulher(sock, msg, jid);      return; }
  if (matchCmd(cmdWord, 'audioreverse'))    { await alteradoresHandler.handleAudioReverse(sock, msg, jid);   return; }
  if (matchCmd(cmdWord, 'vozrobo'))         { await alteradoresHandler.handleVozRobo(sock, msg, jid);        return; }
  if (matchCmd(cmdWord, 'vozalien'))        { await alteradoresHandler.handleVozAlien(sock, msg, jid);       return; }
  if (matchCmd(cmdWord, 'vozvelho'))        { await alteradoresHandler.handleVozVelho(sock, msg, jid);       return; }
  if (matchCmd(cmdWord, 'vozcrianca'))      { await alteradoresHandler.handleVozCrianca(sock, msg, jid);     return; }
  if (matchCmd(cmdWord, 'vozdemonio'))      { await alteradoresHandler.handleVozDemonio(sock, msg, jid);     return; }
  if (matchCmd(cmdWord, 'eco'))             { await alteradoresHandler.handleEco(sock, msg, jid);            return; }
  if (matchCmd(cmdWord, 'caverna'))         { await alteradoresHandler.handleCaverna(sock, msg, jid);        return; }
  if (matchCmd(cmdWord, 'telefone'))        { await alteradoresHandler.handleTelefone(sock, msg, jid);       return; }
  if (matchCmd(cmdWord, 'radio'))           { await alteradoresHandler.handleRadio(sock, msg, jid);          return; }
  if (matchCmd(cmdWord, 'megafone'))        { await alteradoresHandler.handleMegafone(sock, msg, jid);       return; }
  if (matchCmd(cmdWord, 'underwater'))      { await alteradoresHandler.handleUnderwater(sock, msg, jid);     return; }
  if (matchCmd(cmdWord, 'videosemaudio'))  { await alteradoresHandler.handleVideoSemAudio(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'normalizaraudio')) { await alteradoresHandler.handleAudioNormalizar(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'limparaudio'))     { await alteradoresHandler.handleAudioLimpar(sock, msg, jid);     return; }
  if (matchCmd(cmdWord, 'audiovolume'))     { await alteradoresHandler.handleAudioVolume(sock, msg, jid);     return; }
  if (matchCmd(cmdWord, 'reverb'))          { await alteradoresHandler.handleAudioReverb(sock, msg, jid);     return; }
  if (matchCmd(cmdWord, 'nightcore'))       { await alteradoresHandler.handleVozNightcore(sock, msg, jid);    return; }
  if (matchCmd(cmdWord, 'graveprofundo'))   { await alteradoresHandler.handleGraveProfundo(sock, msg, jid); return; }

  // ── ACESSÓRIOS DE CASAL ───────────────────────────────────────
  const CMDS_MEDIEVAIS = ['invmed', 'sellmed', 'givemed', 'saquear', 'lojamedieval', 'lojamed', 'ficha', 'atacar', 'magia', 'missaomed', 'recargamana', 'historico', 'rankmedieval', 'menumediev', 'comprar', 'equipar', 'desequipar', 'usarpocao', 'medieval', 'sistemmedieval', 'republica'];
  if (!CMDS_MEDIEVAIS.includes(cmdWord.slice(1)) && cmdWord.startsWith('.')) {
    const itemKey = cmdWord.slice(1);
    const { handleEquiparAcessorio } = require(path.join(__dirname, 'handlers', 'diversao', 'acessoriosCasal'));
    const tratado = await handleEquiparAcessorio(sock, msg, jid, senderJid, itemKey);
    if (tratado) return;
  }

  // ── ACTIVIDADE SEMANAL E DECISÕES ADMINISTRATIVAS ────────────────
  const comandoDecisaoAtividade = matchCmd(cmdWord, 'remover') || matchCmd(cmdWord, 'manter');
  const comandoPendenciaAtividade = matchCmd(cmdWord, 'atvpendente');
  const comandoVerificarAtividade = matchCmd(cmdWord, 'atvverificar') || matchCmd(cmdWord, 'atverificar');
  const comandoMetaAtividade = matchCmd(cmdWord, 'atvmeta');
  const comandoConsultaAtividade = matchCmd(cmdWord, 'atividade') || matchCmd(cmdWord, 'actividade');
  const argumentosComandoAtividade = caption.trim().split(/\s+/u).slice(1).join(' ').trim();
  if (comandoConsultaAtividade && !argumentosComandoAtividade) {
    await grupoHandler.handleMinhaAtividade(
      sock, msg, jid, groupActivityCount, senderJid, senderAlternateJids, contactNames,
    );
    return;
  }
  if (comandoConsultaAtividade || comandoDecisaoAtividade || comandoPendenciaAtividade || comandoVerificarAtividade || comandoMetaAtividade) {
    const argumentos = caption.trim().split(/\s+/u).slice(1).join(' ');
    const argumentosAtividade = comandoPendenciaAtividade
      ? 'pendente' + (argumentos ? ' ' + argumentos : '')
      : comandoVerificarAtividade
        ? 'verificar' + (argumentos ? ' ' + argumentos : '')
        : comandoMetaAtividade
          ? 'meta' + (argumentos ? ' ' + argumentos : '')
          : comandoDecisaoAtividade
        ? cmdWord.replace(/^[^a-z0-9]+/iu, '').toLowerCase() + (argumentos ? ' ' + argumentos : '')
        : argumentos;
    await atividadeSemanalHandler.handleAtividade(
      sock, msg, jid, senderJid, argumentosAtividade,
      getPrefix(jid), contactNames, modoInterfaceAtual,
    );
    return;
  }

  // ── PERFIL ────────────────────────────────────────────────────
  if (matchCmd(cmdWord, 'perfil'))
    { await utilidadeHandler.handlePerfil(sock, msg, content, jid, contactNames, msgCount, cmdCount, stickerCount, relacionamentos, groupMsgCount, groupCmdCount, groupStickerCount); return; }
  if (matchCmdStart(cmd, 'bio ') || matchCmd(cmdWord, 'bio'))
    { await utilidadeHandler.handleBio(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'meupainel') || matchCmd(cmdWord, 'painel') || matchCmd(cmdWord, 'site') || matchCmd(cmdWord, 'link'))
    { await require('./handlers/painel').handleMeuPainel(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'codigo') || matchCmd(cmdWord, 'código')) {
    await authCodigoHandler.handleCodigoCadastro(sock, msg, jid);
    return;
  }
  if (matchCmd(cmdWord, 'codigosenha') || matchCmd(cmdWord, 'códigosenha')) {
    await codigoSenhaHandler.handleCodigoSenha(sock, msg, jid);
    return;
  }
  if (matchCmd(cmdWord, 'recuperar') || matchCmd(cmdWord, 'recuperarsenha') || matchCmd(cmdWord, 'token')) {
    // OTPs are private recovery credentials. Never print them in the group chat.
    const Usuario = require('./models/Usuario');
    const OtpCadastro = require('./models/OtpCadastro');
    const { hashOtpCode } = require('./services/tico-security/otp');
    const senderBase = normalizarJid(senderJid) || '';
    let pnInformado = getAlternateSenderJids(msg).find(isPnJid) || '';

    // A resolução PN/LID é feita exclusivamente pela camada central de identidade.
    const identidadeRemetente = await resolvePhoneAndJid(senderBase, sock);
    const identidadeTelefone = pnInformado
      ? await resolvePhoneAndJid(pnInformado, sock)
      : null;
    pnInformado = pnInformado || identidadeRemetente.pnJid || '';
    const lidRelacionado = isLidJid(senderBase)
      ? senderBase
      : (identidadeRemetente.lidJid || identidadeTelefone?.lidJid || '');

    if (!pnInformado && !isPnJid(senderBase)) {
      await sock.sendMessage(jid, { text: '❌ Não consegui confirmar sua identidade do WhatsApp. Tente novamente após enviar uma mensagem ao bot.' }, { quoted: msg });
      return;
    }

    const pnJid = pnInformado || senderBase;
    const rawNum = extrairNumero(pnJid);
    if (!rawNum || rawNum.length < 8 || rawNum.length > 15) return;
    // Prefer the same canonical PN account selected by the website auth routes; only
    // fall back to a legacy LID document when no PN-backed account exists.
    const usuario = await Usuario.findOne({ idWhatsApp: pnJid }).select('idWhatsApp').lean()
      || (lidRelacionado
        ? await Usuario.findOne({ idWhatsApp: lidRelacionado }).select('idWhatsApp').lean()
        : (senderBase !== pnJid
          ? await Usuario.findOne({ idWhatsApp: senderBase }).select('idWhatsApp').lean()
          : null));

    if (!usuario?.idWhatsApp) {
      await sock.sendMessage(jid, { text: '❌ Não consegui localizar um perfil para esse número. Confirme se sua conta está cadastrada no Tico e tente novamente.' }, { quoted: msg });
      return;
    }

    const idCanonico = String(usuario.idWhatsApp).trim().toLowerCase();
    const agora = new Date();
    const otpRecente = await OtpCadastro.findOne({
      idWhatsApp: idCanonico,
      finalidade: 'recuperacao',
      usado: false,
      expiresAt: { $gt: agora },
      updatedAt: { $gt: new Date(Date.now() - 2 * 60 * 1000) },
    }).select('updatedAt').lean();
    if (otpRecente) {
      await sock.sendMessage(jid, { text: '🔐 Se você solicitou um código há pouco, confira sua conversa privada com o bot ou aguarde 2 minutos para pedir outro.' }, { quoted: msg });
      return;
    }

    const codigo = String(require('crypto').randomInt(100000, 1000000));
    const codigoHash = hashOtpCode(codigo);
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    const idsRelacionados = [...new Set([idCanonico, senderBase, pnJid, lidRelacionado].filter(Boolean).map(v => String(v).toLowerCase()))];

    // Invalida códigos antigos guardados por identificadores PN/LID e mantém um único OTP canônico.
    await OtpCadastro.updateMany(
      { idWhatsApp: { $in: idsRelacionados }, finalidade: 'recuperacao', usado: false },
      { $set: { usado: true } },
    );
    await OtpCadastro.findOneAndUpdate(
      { idWhatsApp: idCanonico, finalidade: 'recuperacao' },
      { $set: { codigo: codigoHash, finalidade: 'recuperacao', expiresAt, usado: false, tentativas: 0 } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
    );

    try {
      await sock.sendMessage(pnJid, {
        text:
          `┏┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┓\n` +
          `┋✦ 🔐 TICO BOT — RECUPERAÇÃO ✦\n` +
          `┗┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┛\n\n` +
          `┋• Seu código de 6 dígitos é:\n` +
          `┋\n` +
          `┋• 👉 *${codigo}*\n` +
          `┋\n` +
          `┋• ⏰ Válido por 15 minutos. Não compartilhe com ninguém.\n` +
          `┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`,
      });
    } catch (sendError) {
      await OtpCadastro.updateOne(
        { idWhatsApp: idCanonico, codigo: codigoHash, usado: false },
        { $set: { usado: true } },
      );
      console.warn('[auth] Não foi possível enviar OTP por mensagem privada:', sendError.message);
      await sock.sendMessage(jid, {
        text: '❌ Não consegui enviar uma mensagem privada. Abra uma conversa com o bot e envie uma mensagem; depois, solicite outro código.',
      }, { quoted: msg });
    }
    return;
  }

  if (matchCmd(cmdWord, 'resetsenha'))  {
    await sock.sendMessage(jid, {
      text:
        `🔑 Para redefinir sua senha, acesse o painel e use a opção *"Recuperar conta"* com o código gerado via *!recuperar* no grupo.\n\n` +
        `🌐 Acesse o site oficial do Tico Bot e abra a opção *Recuperar conta*.`,
    }, { quoted: msg });
    return;
  }

  // ── MENUS ─────────────────────────────────────────────────────
  if (matchCmd(cmdWord, 'menu') || matchCmdStart(cmd, 'menu ')) {
    console.log(`[Router] A executar /menu — jidType=${jidType} privado=${isPrivate}`);
    await utilidadeHandler.handleMenu(sock, msg, jid, caption, getPrefix, author, { modoInterface: modoInterfaceAtual });
    console.log(`[Router] /menu concluído — jidType=${jidType}`);
    return;
  }
  if (matchCmd(cmdWord, 'menuutil'))
    { await utilidadeHandler.handleMenuUtil(sock, msg, jid, getPrefix); return; }
  if (matchCmd(cmdWord, 'menujogos'))
    { await utilidadeHandler.handleMenuJogos(sock, msg, jid, getPrefix); return; }
  if (matchCmd(cmdWord, 'menubaixar'))
    { await utilidadeHandler.handleMenuBaixar(sock, msg, jid, getPrefix); return; }
  if (matchCmd(cmdWord, 'menucasal') || matchCmd(cmdWord, 'menurelacionamento') || matchCmd(cmdWord, 'menurelacionamentos'))
    { await utilidadeHandler.handleMenuRelacionamento(sock, msg, jid, getPrefix); return; }
  if (matchCmd(cmdWord, 'menufilho'))
    { await utilidadeHandler.handleMenuFilho(sock, msg, jid, getPrefix); return; }
  if (matchCmd(cmdWord, 'menuadm'))
    { await grupoHandler.handleMenuAdm(sock, msg, jid, getPrefix); return; }
  if (matchCmd(cmdWord, 'menuvip'))
    { await menuHandler.handleMenuVip(sock, msg, jid, getPrefix); return; }
  if (matchCmd(cmdWord, 'menufig'))
    { await figurinhaHandler.handleMenuFig(sock, msg, jid, getPrefix); return; }
  if (matchCmd(cmdWord, 'menuefeitos'))
    { await imagemHandler.handleMenuEfeitos(sock, msg, jid, getPrefix(jid)); return; }
  if (matchPrefixCmd(caption, 'gimage', jid)) {
    await utilidadeHandler.handleGoogleImageSearch(sock, msg, jid, extractPrefixArgs(caption, 'gimage', jid));
    return;
  }

  if (matchPrefixCmd(caption, 'sfundo', jid)) {
    await imagemHandler.handleSfundo(sock, msg, content, jid);
    return;
  }
  const imageCommandAliases = { espelho: 'espelho', cinemaimg: 'cinema' };
  // 'cinema' pertence ao menu de casal; o filtro de imagem é chamado como 'cinemaimg'.
  // Excluir a chave interna 'cinema' evita que o filtro capture o comando romântico antes do handler de relacionamento.
  const imageCommand = Object.keys(imagemHandler.FILTROS).filter(name => name !== 'cinema').find(name => matchPrefixCmd(caption, name, jid))
    || Object.keys(imageCommandAliases).find(name => matchPrefixCmd(caption, name, jid));
  if (imageCommand && imageCommand !== 'cinema') {
    const filterName = imageCommandAliases[imageCommand] || imageCommand;
    await imagemHandler.handleImageFilter(sock, msg, content, jid, filterName, getPrefix(jid));
    return;
  }
  if (matchCmd(cmdWord, 'menuaniversario'))
    { await aniversarioHandler.handleMenuAniversario(sock, msg, jid, getPrefix); return; }
  // Compatibilidade: /brincadeiras agora abre o menu completo consolidado.
  if (matchCmd(cmdWord, 'brincadeiras'))
    { await utilidadeHandler.handleMenuJogos(sock, msg, jid, getPrefix); return; }
  if (matchCmd(cmdWord, 'sistemaprata') || matchCmd(cmdWord, 'sistemprata') || matchCmd(cmdWord, 'sistemgold'))
    { await diversaoHandler.handleSistemaPrata(sock, msg, jid, getPrefix); return; }
  if (matchCmd(cmdWord, 'sistempet'))
  { await diversaoHandler.handleSistemaPet(sock, msg, jid, getPrefix); return; }
  if (matchCmd(cmdWord, 'menuprata') || matchCmd(cmdWord, 'menugold'))
    { await diversaoHandler.handleMenuPrata(sock, msg, jid, getPrefix); return; }
  if (matchCmd(cmdWord, 'menupet'))
    {
      const opcaoMenuPet = caption.trim().split(/\s+/).slice(1)[0] || '';
      await diversaoHandler.handleMenuPet(
        sock, msg, jid, getPrefix, opcaoMenuPet,
        { modoInterface: modoInterfaceAtual }
      );
      return;
    }
  if (matchPrefixCmd(caption, 'menuppp', jid))
    { await menuHandler.handleMenuPPP(sock, msg, jid, getPrefix, extractPrefixArgs(caption, 'menuppp', jid), { modoInterface: modoInterfaceAtual }); return; }
  if (await pppHandler.handleCommand(sock, msg, jid, senderJid, senderAlternateJids, author, caption, getPrefix, content, { modoInterface: modoInterfaceAtual })) return;

  // ── Benefícios exclusivos do Tico VIP ──────────────────────────
  const vipGroupCommandHandled = await require('./handlers/tico-vip').handleGroupCommand(
    sock, msg, jid, caption, senderJid, senderAlternateJids
  );
  if (vipGroupCommandHandled) return;

  // ── GRUPO & MODERAÇÃO ──────────────────────────────────────────
  if (matchCmd(cmdWord, 'aceitar') || matchCmdStart(cmd, 'aceitar '))
    { await grupoHandler.handleAceitar(sock, msg, content, jid); return; }
  if (matchCmd(cmdWord, 'recusar') || matchCmdStart(cmd, 'recusar '))
    { await grupoHandler.handleRecusar(sock, msg, content, jid); return; }
  if (matchCmd(cmdWord, 'legendaban') || matchCmdStart(cmd, 'legendaban '))
    { await grupoHandler.handleLegendaBan(sock, msg, content, jid, caption); return; }
  if (matchCmd(cmdWord, 'fundoban') || matchCmdStart(cmd, 'fundoban '))
    { await grupoHandler.handleFundoBan(sock, msg, content, jid, caption); return; }
  if (matchCmd(cmdWord, 'banconfig'))
    { await grupoHandler.handleBanConfig(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'banpadrao'))
    { await grupoHandler.handleBanPadrao(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'ban') || matchCmdStart(cmd, 'ban ')) {
    const configBanLoader = () => grupoHandler.obterConfigBan(jid).catch(error => {
      console.warn('[router] Não consegui carregar a personalização do /ban:', error?.message || error);
      return null;
    });
    await grupoHandler.handleBan(sock, msg, content, jid, botJid, contactNames, configBanLoader);
    return;
  }
  if (matchCmd(cmdWord, 'idgrupo'))
    { await grupoHandler.handleIdGrupo(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'mutados'))
    { await grupoHandler.handleMutados(sock, msg, jid, contactNames); return; }
  if (matchCmd(cmdWord, 'mute') || matchCmdStart(cmd, 'mute '))
    { await grupoHandler.handleMute(sock, msg, content, jid, botJid, contactNames); return; }
  if (matchCmd(cmdWord, 'desmute') || matchCmdStart(cmd, 'desmute '))
    { await grupoHandler.handleDesmute(sock, msg, content, jid, botJid, contactNames); return; }
  if (matchCmd(cmdWord, 'promover') || matchCmdStart(cmd, 'promover '))
    { await grupoHandler.handlePromoverRebaixar(sock, msg, content, jid, 'promote', botJid, contactNames); return; }
  if (matchCmd(cmdWord, 'rebaixar') || matchCmdStart(cmd, 'rebaixar '))
    { await grupoHandler.handlePromoverRebaixar(sock, msg, content, jid, 'demote', botJid, contactNames); return; }
  if (matchCmd(cmdWord, 'grupinfo') || matchCmd(cmdWord, 'grupoinfo'))
    { await grupoHandler.handleGrupInfo(sock, msg, jid, contactNames); return; }
  if (matchCmd(cmdWord, 'listaadm'))
    { await grupoHandler.handleListaAdm(sock, msg, jid, contactNames); return; }
  if (matchCmd(cmdWord, 'listamembros'))
    { await grupoHandler.handleListaMembros(sock, msg, jid, contactNames); return; }
  if (matchCmd(cmdWord, 'tempo') || matchCmdStart(cmd, 'tempo '))
    { await grupoHandler.handleTempo(sock, msg, content, jid, author, contactNames); return; }
  if (matchCmd(cmdWord, 'adv') || matchCmd(cmdWord, 'advertencia'))
    { await grupoHandler.handleAdvertencia(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'reportar') || matchCmdStart(cmd, 'reportar '))
    { await grupoHandler.handleReportar(sock, msg, content, jid, contactNames, botJid); return; }
  if (matchCmd(cmdWord, 'rmreporte') || matchCmdStart(cmd, 'rmreporte '))
    { await grupoHandler.handleRemoverReporte(sock, msg, content, jid, contactNames, botJid); return; }
  if (matchCmd(cmdWord, 'limparwarns') || matchCmd(cmdWord, 'clearwarns') || matchCmdStart(cmd, 'limparwarns ') || matchCmdStart(cmd, 'clearwarns '))
    { await grupoHandler.handleLimparWarns(sock, msg, content, jid, botJid); return; }
  if (matchCmd(cmdWord, 'delete') || matchCmd(cmdWord, 'd'))
    { await grupoHandler.handleApagarMsg(sock, msg, content, jid); return; }
  if (matchCmd(cmdWord, 'todos') || matchCmdStart(cmd, 'todos '))
    { await grupoHandler.handleTodos(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'avisar') || matchCmdStart(cmd, 'avisar '))
    { await grupoHandler.handleAvisar(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'fixargrupo') || matchCmdStart(cmd, 'fixargrupo '))
    { await grupoHandler.handleFixarGrupo(sock, msg, content, jid, caption); return; }
  if (matchCmd(cmdWord, 'sorteio') || matchCmdStart(cmd, 'sorteio '))
    { await grupoHandler.handleSorteio(sock, msg, content, jid, botJid, contactNames, caption); return; }
  if (matchCmd(cmdWord, 'enquete') || matchCmdStart(cmd, 'enquete '))
    { await grupoHandler.handleEnquete(sock, msg, jid, caption); return; }
  if (matchPrefixCmd(caption, 'fotogp', jid) || matchPrefixCmd(caption, 'setfotogp', jid))
    { await grupoHandler.handleFotoGrupo(sock, msg, content, jid); return; }
  if (matchCmd(cmdWord, 'antilink') || matchCmdStart(cmd, 'antilink '))
    { await grupoHandler.handleAntiLink(sock, msg, content, jid); return; }
  if (matchCmd(cmdWord, 'antidelete') || matchCmdStart(cmd, 'antidelete '))
    { await grupoHandler.handleAntiDelete(sock, msg, content, jid); return; }
  if (matchCmd(cmdWord, 'antiedit') || matchCmdStart(cmd, 'antiedit '))
    { await grupoHandler.handleAntiEdit(sock, msg, content, jid); return; }
  if (matchPrefixCmd(caption, 'gatilho', jid)) {
    await grupoHandler.handleGatilhos(
      sock, msg, content, jid,
      extractPrefixArgs(caption, 'gatilho', jid),
      getPrefix(jid),
    );
    return;
  }
  if (matchCmd(cmdWord, 'antilinkgp') || matchCmdStart(cmd, 'antilinkgp '))
    { await grupoHandler.handleAntiLinkGp(sock, msg, content, jid); return; }
  const contentFilterCommand = grupoHandler.CONTENT_FILTER_COMMANDS.find(command =>
    matchCmd(cmdWord, command) || matchCmdStart(cmd, command + ' ')
  );
  if (contentFilterCommand) {
    await grupoHandler.handleContentFilter(sock, msg, content, jid, contentFilterCommand);
    return;
  }
  if (matchCmd(cmdWord, 'permlink') || matchCmdStart(cmd, 'permlink '))
    { await grupoHandler.handlePermLink(sock, msg, content, jid); return; }
  if (matchCmd(cmdWord, 'rmpermlink') || matchCmdStart(cmd, 'rmpermlink '))
    { await grupoHandler.handleRemovePermLink(sock, msg, content, jid); return; }
  if (matchCmd(cmdWord, 'listlinkbranco'))
    { await grupoHandler.handleListLinkBranco(sock, msg, jid, getPrefix(jid)); return; }
  if (matchCmd(cmdWord, 'autosticker') || matchCmdStart(cmd, 'autosticker '))
    { await grupoHandler.handleAutoSticker(sock, msg, content, jid, autoStickerGroups, saveData); return; }
  if (matchCmd(cmdWord, 'slowmode') || matchCmdStart(cmd, 'slowmode '))
    { await grupoHandler.handleSlowMode(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'antiflood') || matchCmdStart(cmd, 'antiflood '))
    { await grupoHandler.handleAntiFlood(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'bvpadrao'))
    { await grupoHandler.handleRestaurarBoasVindasPadrao(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'fundobv') || matchCmdStart(cmd, 'fundobv ') ||
      matchCmd(cmdWord, 'fundoboasvindas') || matchCmdStart(cmd, 'fundoboasvindas '))
    { await grupoHandler.handleFundoBoasVindas(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'legendabvtexto') || matchCmdStart(cmd, 'legendabvtexto '))
    { await grupoHandler.handleLegendaBoasVindasTexto(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'legendabv') || matchCmdStart(cmd, 'legendabv ') ||
      matchCmd(cmdWord, 'legendaboasvindas') || matchCmdStart(cmd, 'legendaboasvindas '))
    { await grupoHandler.handleLegendaBoasVindasFoto(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'bvtexto') || matchCmdStart(cmd, 'bvtexto ') ||
      matchCmd(cmdWord, 'boasvindastexto') || matchCmdStart(cmd, 'boasvindastexto '))
    { await grupoHandler.handleBoasVindasTexto(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'bv') || matchCmdStart(cmd, 'bv ') ||
      matchCmd(cmdWord, 'boasvindas') || matchCmdStart(cmd, 'boasvindas '))
    { await grupoHandler.handleBoasVindasFoto(sock, msg, jid, caption); return; }
  if (matchPrefixCmd(caption, 'autofechar', jid)) {
    if (senderJid) contarCmd(senderJid, jid, identidadeContador);
    const args = extractPrefixArgs(caption, 'autofechar', jid);
    await grupoHandler.handleAutoFecharToggle(sock, msg, jid, args);
    return;
  }
  if (matchPrefixCmd(caption, 'horarios', jid)) {
    if (senderJid) contarCmd(senderJid, jid, identidadeContador);
    await grupoHandler.handleHorariosAutoFechar(sock, msg, jid);
    return;
  }
  if (matchPrefixCmd(caption, 'limparhorarios', jid)) {
    if (senderJid) contarCmd(senderJid, jid, identidadeContador);
    await grupoHandler.handleLimparHorariosAutoFechar(sock, msg, jid);
    return;
  }
  if (matchPrefixCmd(caption, 'fechar', jid)) {
    if (senderJid) contarCmd(senderJid, jid, identidadeContador);
    const args = extractPrefixArgs(caption, 'fechar', jid);
    await grupoHandler.handleFecharAbrir(sock, msg, jid, true, args);
    return;
  }
  if (matchPrefixCmd(caption, 'abrir', jid)) {
    if (senderJid) contarCmd(senderJid, jid, identidadeContador);
    const args = extractPrefixArgs(caption, 'abrir', jid);
    await grupoHandler.handleFecharAbrir(sock, msg, jid, false, args);
    return;
  }
  if (matchCmd(cmdWord, 'linkgrupo') || matchCmd(cmdWord, 'linkgp'))
    { await grupoHandler.handleLinkGrupo(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'regras') || matchCmd(cmdWord, 'regrasgrupo'))
    { await grupoHandler.handleRegras(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'setregras') || matchCmdStart(cmd, 'setregras '))
    { await grupoHandler.handleSetRegras(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'adms') || matchCmd(cmdWord, 'marcaradms') || matchCmd(cmdWord, 'chamaradms') || matchCmdStart(cmd, 'adms '))
    { await grupoHandler.handleAdms(sock, msg, jid, caption, contactNames); return; }
  if (matchCmd(cmdWord, 'rankativo'))
    { await grupoHandler.handleRankingAtividade(sock, msg, jid, groupActivityCount, contactNames); return; }
  if (matchCmd(cmdWord, 'filtros'))
    { await grupoHandler.handleFiltros(sock, msg, jid); return; }

  // ── ECONOMIA ──────────────────────────────────────────────────
  if (matchCmd(cmdWord, 'prata') || matchCmd(cmdWord, 'reais') || matchCmd(cmdWord, 'real') || matchCmd(cmdWord, 'gold'))
    { await diversaoHandler.handleGold(sock, msg, jid, getPrefix, contactNames); return; }
  const interfaceOptions = { modoInterface: modoInterfaceAtual };
  if (matchCmd(cmdWord, 'lojasementes')) {
    const argumentosLojaSementes = caption.trim().split(/\s+/u).slice(1).join(' ');
    await diversaoHandler.handleLojaSementes(
      sock, msg, jid, getPrefix(jid), argumentosLojaSementes
    );
    return;
  }
  if (matchCmd(cmdWord, 'fazenda')) {
    await diversaoHandler.handleFazenda(sock, msg, jid, getPrefix(jid));
    return;
  }
  if (matchCmd(cmdWord, 'invfazenda')) {
    await diversaoHandler.handleInvFazenda(sock, msg, jid, getPrefix(jid));
    return;
  }
  if (matchCmd(cmdWord, 'plantar') || matchCmdStart(cmd, 'plantar ')) {
    const argumentosPlantio = caption.trim().split(/\s+/u).slice(1).join(' ');
    await diversaoHandler.handlePlantar(sock, msg, jid, argumentosPlantio, getPrefix(jid));
    return;
  }
  if (matchCmd(cmdWord, 'colher')) {
    await diversaoHandler.handleColher(sock, msg, jid, getPrefix(jid));
    return;
  }
  if (matchCmd(cmdWord, 'ticoloja-categoria')) {
    const [, categoria, paginaRaw] = caption.trim().split(/\s+/);
    await diversaoHandler.handleLojaCategoria(
      sock, msg, jid, categoria, Number(paginaRaw) || 1, getPrefix, interfaceOptions
    );
    return;
  }
  if (matchCmd(cmdWord, 'ticoloja-item')) {
    await diversaoHandler.handleSelecionarItemLoja(
      sock, msg, jid, caption.trim().split(/\s+/).slice(1)[0], interfaceOptions
    );
    return;
  }
  if (matchCmd(cmdWord, 'ticoloja-confirm')) {
    await diversaoHandler.handleConfirmarCompraInterativa(
      sock, msg, jid, caption.trim().split(/\s+/).slice(1)[0], interfaceOptions
    );
    return;
  }
  if (matchCmd(cmdWord, 'ticoloja-cancel')) {
    await diversaoHandler.handleCancelarCompraInterativa(
      sock, msg, jid, caption.trim().split(/\s+/).slice(1)[0], interfaceOptions
    );
    return;
  }
  if (matchCmd(cmdWord, 'loja'))
    { await diversaoHandler.handleLoja(sock, msg, jid, getPrefix, interfaceOptions); return; }
  if (matchCmd(cmdWord, 'lojafood'))
    { await diversaoHandler.handleLojaFood(sock, msg, jid, getPrefix, interfaceOptions); return; }
  if (matchCmd(cmdWord, 'lojapet'))
    { await diversaoHandler.handleLojaPet(sock, msg, jid, getPrefix, interfaceOptions); return; }
  if (matchCmd(cmdWord, 'lojafamilia'))
    { await diversaoHandler.handleLojaFamilia(sock, msg, jid, getPrefix, interfaceOptions); return; }
  if (matchCmd(cmdWord, 'lojatec'))
    { await diversaoHandler.handleLojaTec(sock, msg, jid, getPrefix, interfaceOptions); return; }
  if (matchCmd(cmdWord, 'lojacasal'))
    { await diversaoHandler.handleLojaCasal(sock, msg, jid, getPrefix, interfaceOptions); return; }
  if (matchCmdStart(cmd, 'buy ') || matchCmd(cmdWord, 'buy'))
    { await diversaoHandler.handleComprar(sock, msg, jid, caption); return; }
  if (matchCmdStart(cmd, 'give ') || matchCmd(cmdWord, 'give'))
    { await handleGive(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'vender') || matchCmdStart(cmd, 'vender '))
    { await diversaoHandler.handleVender(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'inventario') || matchCmd(cmdWord, 'inv'))
    { await diversaoHandler.handleInventario(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'pixmulti') || matchCmd(cmdWord, 'pixtodos') || matchCmdStart(cmd, 'pixmulti ') || matchCmdStart(cmd, 'pixtodos '))
    { await diversaoHandler.handlePixMulti(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'doarprata') || matchCmd(cmdWord, 'pixdoar') || matchCmdStart(cmd, 'doarprata ') || matchCmdStart(cmd, 'pixdoar '))
    { await diversaoHandler.handlePixDoar(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'pix') || matchCmd(cmdWord, 'transferir') || matchCmdStart(cmd, 'pix ') || matchCmdStart(cmd, 'transferir '))
    { await diversaoHandler.handlePix(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'apostar') || matchCmdStart(cmd, 'apostar '))
  { await diversaoHandler.handleApostar(sock, msg, jid, senderJid, caption); return; }
  if (matchCmd(cmdWord, 'slots') || matchCmdStart(cmd, 'slots '))
    { await diversaoHandler.handleSlots(sock, msg, jid, senderJid, caption); return; }
  if (matchCmd(cmdWord, 'corrida') || matchCmdStart(cmd, 'corrida '))
    { await diversaoHandler.handleCorrida(sock, msg, jid, senderJid, caption); return; }
  if (matchCmd(cmdWord, 'extrato'))
    { await diversaoHandler.handleExtrato(sock, msg, jid, contactNames); return; }
  if (matchCmd(cmdWord, 'rankprata') || matchCmd(cmdWord, 'rankgold'))
    { await handleRankGold(sock, msg, jid, contactNames); return; }
  if (matchCmd(cmdWord, 'garimpar') || matchCmd(cmdWord, 'minerar') || matchCmd(cmdWord, 'explorar') || matchCmd(cmdWord, 'pesquisar'))
    {
      const tituloResultado = matchCmd(cmdWord, 'minerar') ? '⛏️ GARIMPAR ⛏️' : undefined;
      await diversaoHandler.handleGarimpar(sock, msg, jid, getPrefix, { tituloResultado });
      return;
    }
  if (matchCmd(cmdWord, 'minerios') || matchCmd(cmdWord, 'minérios') || matchCmd(cmdWord, 'catalogominerios'))
    { await diversaoHandler.handleMinerios(sock, msg, jid, getPrefix); return; }
  if (matchCmd(cmdWord, 'emprestimo') || matchCmdStart(cmd, 'emprestimo '))
    { await handleEmprestimo(sock, msg, jid, caption); return; }
  if (matchCmdStart(cmd, 'pay emprestimo'))
    { await handlePayEmprestimo(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'divida'))
    { await handleDivida(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'banco') || matchCmdStart(cmd, 'banco '))
    { await diversaoHandler.handleBanco(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'historicobanco'))
    { await diversaoHandler.handleHistoricoBanco(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'resgatar'))
    { await diversaoHandler.handleResgatar(sock, msg, jid); return; }

  // ── MISSÕES ───────────────────────────────────────────────────
  if (matchCmd(cmdWord, 'missao') || matchCmd(cmdWord, 'missoes'))
    { await diversaoHandler.handleMissao(sock, msg, jid, caption, getPrefix); return; }

  // ── MODO REPÚBLICA ────────────────────────────────────────────
  if (matchCmd(cmdWord, 'republica') || matchCmdStart(cmd, 'republica ')) {
    const mentionsRepublica = content?.extendedTextMessage?.contextInfo?.mentionedJid || [];
    const adminRepublica = isGroup ? await grupoHandler.isAdmin(sock, jid, senderJid, senderAlternateJids) : false;
    await republicaHandler.handleRepublica(
      sock, msg, jid, caption, senderJid, senderAlternateJids,
      mentionsRepublica, adminRepublica, author, getPrefix(jid)
    );
    return;
  }

  // ── MEDIEVAL ──────────────────────────────────────────────────
  if (matchCmd(cmdWord, 'medieval') || matchCmdStart(cmd, 'medieval '))
    { await medievalHandler.handleMedievalToggle(sock, msg, jid, caption.replace(/^[!.,\/]medieval\s*/i, ''), await grupoHandler.isAdmin(sock, jid, senderJid, senderAlternateJids)); return; }
  if (matchCmd(cmdWord, 'ficha'))
    { await medievalHandler.handleFicha(sock, msg, jid, senderJid, author); return; }
  if (matchCmd(cmdWord, 'atacar') || matchCmdStart(cmd, 'atacar ')) {
    const targetAtacar = content?.extendedTextMessage?.contextInfo?.mentionedJid?.[0] || null;
    await medievalHandler.handleAtacar(sock, msg, jid, senderJid, author, targetAtacar); return;
  }
  if (matchCmd(cmdWord, 'magia') || matchCmdStart(cmd, 'magia ')) {
    const targetMagia = content?.extendedTextMessage?.contextInfo?.mentionedJid?.[0] || null;
    await medievalHandler.handleMagia(sock, msg, jid, senderJid, author, targetMagia); return;
  }
  if (matchCmd(cmdWord, 'missaomed'))
    { await medievalHandler.handleMissao(sock, msg, jid, senderJid, author); return; }
  if (matchCmd(cmdWord, 'saquear') || matchCmdStart(cmd, 'saquear ')) {
    const targetSaque = content?.extendedTextMessage?.contextInfo?.mentionedJid?.[0] || null;
    await medievalHandler.handleSaquear(sock, msg, jid, senderJid, targetSaque);
    return;
  }
  if (matchCmd(cmdWord, 'recargamana'))
    { await medievalHandler.handleRecargaMana(sock, msg, jid, senderJid, author); return; }
  if (matchCmd(cmdWord, 'historico'))
    { await medievalHandler.handleHistorico(sock, msg, jid, senderJid, author); return; }
  if (matchCmd(cmdWord, 'lojamedieval') || matchCmdStart(cmd, 'lojamedieval ') ||
      matchCmd(cmdWord, 'lojamed')      || matchCmdStart(cmd, 'lojamed ')) {
    const argsLoja = caption.replace(/^[!.,\/](lojamedieval|lojamed)\s*/i, '').trim();
    await medievalHandler.handleLojaMedieval(sock, msg, jid, senderJid, author, argsLoja);
    return;
  }
  if (matchCmd(cmdWord, 'comprar') || matchCmdStart(cmd, 'comprar '))
    { await medievalHandler.handleComprarMedieval(sock, msg, jid, senderJid, author, caption.replace(/^[!.,\/]comprar\s*/i, '')); return; }
  if (matchCmd(cmdWord, 'equipar') || matchCmdStart(cmd, 'equipar '))
    { await medievalHandler.handleEquipar(sock, msg, jid, senderJid, author, caption.replace(/^[!.,\/]equipar\s*/i, '')); return; }
  if (matchCmd(cmdWord, 'desequipar') || matchCmdStart(cmd, 'desequipar '))
    { await medievalHandler.handleDesequipar(sock, msg, jid, senderJid, author, caption.replace(/^[!.,\/]desequipar\s*/i, '')); return; }
  if (matchCmd(cmdWord, 'invmed'))
    { await medievalHandler.handleInvMed(sock, msg, jid, senderJid, author); return; }
  if (matchCmd(cmdWord, 'sellmed') || matchCmdStart(cmd, 'sellmed '))
    { await medievalHandler.handleSellMed(sock, msg, jid, senderJid, author, caption.replace(/^[!.,\/]sellmed\s*/i, '')); return; }
  if (matchCmd(cmdWord, 'givemed') || matchCmdStart(cmd, 'givemed ')) {
    const targetGive = content?.extendedTextMessage?.contextInfo?.mentionedJid?.[0] || null;
    const argsGive    = caption.replace(/^[!.,\/]givemed\s*/i, '').replace(/@\d+/g, '').trim();
    await medievalHandler.handleGiveMed(sock, msg, jid, senderJid, author, targetGive, argsGive);
    return;
  }
  if (matchCmd(cmdWord, 'usarpocao') || matchCmdStart(cmd, 'usarpocao '))
    { await medievalHandler.handleUsarPocao(sock, msg, jid, senderJid, author, caption.replace(/^[!.,\/]usarpocao\s*/i, '')); return; }
  if (matchCmd(cmdWord, 'rankmedieval'))
    { await medievalHandler.handleRankMedieval(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'menumediev'))
    { await medievalHandler.handleMenuMedieval(sock, msg, jid, getPrefix); return; }
  if (matchCmd(cmdWord, 'sistemmedieval') || matchCmd(cmdWord, 'comomediev'))
    { await diversaoHandler.handleSistemaMedieval(sock, msg, jid, getPrefix); return; }

  // Menus pessoais da coleção de Pets: o token impede que outro participante
  // active um personagem usando o cartão aberto por alguém diferente.
  if (matchCmd(cmdWord, 'ticopet-collection-page') || matchCmd(cmdWord, 'ticopet-collection-activate')) {
    const [, tokenColecao, valorColecao] = caption.trim().split(/\s+/);
    const acaoColecao = matchCmd(cmdWord, 'ticopet-collection-page') ? 'page' : 'activate';
    await diversaoHandler.handleInteracaoColecaoPet(sock, msg, jid, acaoColecao, tokenColecao, valorColecao);
    return;
  }

  // ── TICO CREATURES — consultas isoladas e somente de leitura ──
  if (matchCmd(cmdWord, 'bestiario') || matchCmd(cmdWord, 'dex')) {
    await diversaoHandler.handleBestiario(
      sock, msg, jid, extractPrefixArgs(caption, cmdWord, jid), getPrefix(jid)
    );
    return;
  }
  if (matchCmd(cmdWord, 'criaturas')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleListarCriaturas(
      sock, msg, jid, extractPrefixArgs(caption, 'criaturas', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return;
  }
  if (matchCmd(cmdWord, 'criatura') || matchCmd(cmdWord, 'ver')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleVerCriatura(
      sock, msg, jid, extractPrefixArgs(caption, cmdWord, jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return;
  }

  // ── PETS ──────────────────────────────────────────────────────
  // TICO CREATURES — exploração, encontros e sintonia persistente.
  // !explorar continua reservado ao comando legado de garimpo/mineração.
  if (matchCmd(cmdWord, 'terralume') || matchCmd(cmdWord, 'encontro')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleVerEncontro(
      sock, msg, jid, getPrefix(jid), { identityContext: identidadeExplorador }
    );
    return;
  }
  if (matchCmd(cmdWord, 'sintonizar')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleSintonizar(
      sock, msg, jid, extractPrefixArgs(caption, 'sintonizar', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return;
  }
  if (matchCmd(cmdWord, 'expedicao')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    const autorizado = isGroup && senderJid
      ? await grupoHandler.isAdmin(sock, jid, senderJid, senderAlternateJids).catch(() => false)
      : false;
    await diversaoHandler.handleCriarExpedicao(
      sock, msg, jid, getPrefix(jid),
      { identityContext: identidadeExplorador, autorizado }
    );
    return;
  }
  // TICO CREATURES — progressão, treino e distribuição de atributos.
  if (matchCmd(cmdWord, 'treinocriatura')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleIniciarTreinoCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'treinocriatura', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return;
  }
  if (matchCmd(cmdWord, 'resgatartreinocriatura')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleResgatarTreinoCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'resgatartreinocriatura', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return;
  }
  if (matchCmd(cmdWord, 'distribuirpontoscriatura')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleDistribuirPontosCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'distribuirpontoscriatura', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return;
  }
  if (matchCmd(cmdWord, 'progressocriatura') || matchCmd(cmdWord, 'progresso')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleProgressoCriatura(
      sock, msg, jid, extractPrefixArgs(caption, cmdWord, jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return;
  }
  if (matchCmd(cmdWord, 'atributos')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleDistribuirPontosCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'atributos', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return;
  }
  if (matchCmd(cmdWord, 'treino')) {
    const argumentosTreino = extractPrefixArgs(caption, 'treino', jid).trim();
    const pedidoResgate = argumentosTreino.match(/^(\d{1,5})\s+resgatar$/iu);
    const identidadeExplorador = await resolveMessageIdentity(msg);
    if (pedidoResgate) {
      await diversaoHandler.handleResgatarTreinoCriatura(
        sock, msg, jid, pedidoResgate[1], getPrefix(jid),
        { identityContext: identidadeExplorador }
      );
    } else {
      await diversaoHandler.handleIniciarTreinoCriatura(
        sock, msg, jid, argumentosTreino, getPrefix(jid),
        { identityContext: identidadeExplorador }
      );
    }
    return;
  }
  if (matchCmd(cmdWord, 'equipe')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleEquipeCriaturas(
      sock, msg, jid, extractPrefixArgs(caption, 'equipe', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return;
  }
  if (matchCmd(cmdWord, 'companheiro')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleCompanheiroCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'companheiro', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return;
  }
  if (matchCmd(cmdWord, 'tecnicas')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleTecnicasCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'tecnicas', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return;
  }
  // TICO CREATURES — batalha PvP persistente (sem interferir no duelo legado).
  if (matchCmd(cmdWord, 'desafiocriatura')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleDesafiarCriatura(
      sock, msg, jid, getPrefix(jid), { identityContext: identidadeExplorador }
    );
    return;
  }
  if (matchCmd(cmdWord, 'aceitarbatalha')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleAceitarBatalhaCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'aceitarbatalha', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return;
  }
  if (matchCmd(cmdWord, 'recusarbatalha')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleRecusarBatalhaCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'recusarbatalha', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return;
  }
  if (matchCmd(cmdWord, 'batalha')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleConsultarBatalhaCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'batalha', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return;
  }
  if (matchCmd(cmdWord, 'tecnica')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleTecnicaBatalhaCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'tecnica', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return;
  }
  if (matchCmd(cmdWord, 'guardar')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleGuardarBatalhaCriatura(
      sock, msg, jid, getPrefix(jid), { identityContext: identidadeExplorador }
    );
    return;
  }
  if (matchCmd(cmdWord, 'trocarcriatura')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleTrocarBatalhaCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'trocarcriatura', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return;
  }
  if (matchCmd(cmdWord, 'desistirbatalha')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleDesistirBatalhaCriatura(
      sock, msg, jid, getPrefix(jid), { identityContext: identidadeExplorador }
    );
    return;
  }
  if (matchCmd(cmdWord, 'historicojogos')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleHistoricoBatalhaCriatura(
      sock, msg, jid, getPrefix(jid), { identityContext: identidadeExplorador }
    );
    return;
  }
  if (matchCmd(cmdWord, 'capturapet') || matchCmd(cmdWord, 'capturar'))
    { await diversaoHandler.handleCapturarPet(sock, msg, jid, caption, { modoInterface: modoInterfaceAtual }); return; }
  if (matchCmd(cmdWord, 'alimentar') || matchCmd(cmdWord, 'alimentarpet'))
    { await diversaoHandler.handleAlimentarPet(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'brincar'))
    { await diversaoHandler.handleBrincarPet(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'curar') || matchCmd(cmdWord, 'curarpet'))
    { await diversaoHandler.handleCurarPet(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'pet') && /\s+(on|off|status|spawn)\s*$/i.test(cmd))
    { await diversaoHandler.handlePetToggle(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'statuspet') || matchCmd(cmdWord, 'pet'))
    { await diversaoHandler.handleStatusPet(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'petrank') || matchCmd(cmdWord, 'rankpet'))
    { await diversaoHandler.handlePetRank(sock, msg, jid, contactNames); return; }
  if (matchCmd(cmdWord, 'colecaopet') || matchCmd(cmdWord, 'pets'))
    { await diversaoHandler.handlePets(sock, msg, jid, caption, { modoInterface: modoInterfaceAtual }); return; }
  if (matchCmd(cmdWord, 'catalogopet') || matchCmd(cmdWord, 'personagens'))
    { await diversaoHandler.handleCatalogoPersonagens(sock, msg, jid, caption); return; }
  if (matchCmdStart(cmd, 'ativarpet ') || matchCmd(cmdWord, 'ativarpet') || matchCmdStart(cmd, 'petselecionar ') || matchCmd(cmdWord, 'petselecionar'))
    { await diversaoHandler.handleSelecionarPet(sock, msg, jid, caption); return; }
  if (matchCmdStart(cmd, 'verpet ') || matchCmd(cmdWord, 'verpet'))
    { await diversaoHandler.handleVerPetColecao(sock, msg, jid, caption); return; }
  if (matchCmdStart(cmd, 'buscarpet ') || matchCmd(cmdWord, 'buscarpet'))
    { await diversaoHandler.handleBuscarPetColecao(sock, msg, jid, caption); return; }
  if (matchCmdStart(cmd, 'enviartreino ') || matchCmd(cmdWord, 'enviartreino'))
    { await diversaoHandler.handleIniciarTreinoPet(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'treinoativo'))
    { await diversaoHandler.handleStatusTreinoPet(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'resgatartreino'))
    { await diversaoHandler.handleColetarTreinoPet(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'banhar'))
    { await diversaoHandler.handleBanharPet(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'vacinar'))
    { await diversaoHandler.handleVacinarPet(sock, msg, jid); return; }
  if (matchCmdStart(cmd, 'equiparpet ') || matchCmd(cmdWord, 'equiparpet'))
    { await diversaoHandler.handleEquiparPet(sock, msg, jid, caption); return; }
  if (matchCmdStart(cmd, 'desequiparpet ') || matchCmd(cmdWord, 'desequiparpet'))
    { await diversaoHandler.handleDesequiparPet(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'passear'))
    { await diversaoHandler.handlePassearPet(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'treinar'))
    { await diversaoHandler.handleTreinarPet(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'visitarpet'))
    { await diversaoHandler.handleVisitarPet(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'desafiapet') || matchCmd(cmdWord, 'duelopet'))
    { await diversaoHandler.handleDueloPet(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'corridapet'))
    { await diversaoHandler.handleCorridaPet(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'abrigo') || matchCmd(cmdWord, 'shelter'))
    { await diversaoHandler.handleAbrigo(sock, msg, jid, caption); return; }
  if (matchCmdStart(cmd, 'renomearpet ') || matchCmd(cmdWord, 'renomearpet') ||
      matchCmdStart(cmd, 'nomearpet ')   || matchCmd(cmdWord, 'nomearpet'))
    { await diversaoHandler.handleRenomearPet(sock, msg, jid, caption); return; }

  // ── MARKETPLACE ───────────────────────────────────────────────
  if (matchCmd(cmdWord, 'avenda') || matchCmdStart(cmd, 'avenda '))
    { await diversaoHandler.handleAvenda(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'buscaroferta') || matchCmd(cmdWord, 'buscaoferta') || matchCmdStart(cmd, 'buscaroferta ') || matchCmdStart(cmd, 'buscaoferta '))
    { await diversaoHandler.handleBuscarOferta(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'ofertar') || matchCmdStart(cmd, 'ofertar '))
    { await diversaoHandler.handleOfertar(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'buyoferta') || matchCmdStart(cmd, 'buyoferta '))
    { await diversaoHandler.handleBuy(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'cancelaroferta') || matchCmd(cmdWord, 'canceloferta') || matchCmdStart(cmd, 'cancelaroferta ') || matchCmdStart(cmd, 'canceloferta '))
    { await diversaoHandler.handleCancelarOferta(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'minhasofertas') || matchCmd(cmdWord, 'mesofertas'))
    { await diversaoHandler.handleMinhasOfertas(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'historicomarket') || matchCmd(cmdWord, 'mercadohistorico') || matchCmdStart(cmd, 'historicomarket ') || matchCmdStart(cmd, 'mercadohistorico '))
    { await diversaoHandler.handleHistoricoMarket(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'aceitarofferta') || matchCmd(cmdWord, 'aceitaroferta'))
    { await diversaoHandler.handleAceitarOfferta(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'menumarket') || matchCmd(cmdWord, 'menumercado'))
    { await diversaoHandler.handleMenuMarket(sock, msg, jid, getPrefix); return; }

  // ── PESCA ─────────────────────────────────────────────────────
  if (matchCmd(cmdWord, 'pescar') || matchCmd(cmdWord, 'pesca'))
    { await pescaHandler.handlePescar(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'varas') || matchCmd(cmdWord, 'lojavara') || matchCmd(cmdWord, 'varapesca'))
    { await pescaHandler.handleVaras(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'iscas') || matchCmd(cmdWord, 'lojaisca') || matchCmd(cmdWord, 'isca'))
    { await pescaHandler.handleIscas(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'buypesca') || matchCmdStart(cmd, 'buypesca '))
    { await pescaHandler.handleComprarPesca(sock, msg, jid, caption.replace(/^[!.,/]buypesca\s*/i, '')); return; }
  if (matchCmd(cmdWord, 'inventariopesca') || matchCmd(cmdWord, 'invpesca') || matchCmd(cmdWord, 'minhapesca'))
    { await pescaHandler.handleInventarioPesca(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'sellpesca') || matchCmdStart(cmd, 'sellpesca '))
    { await pescaHandler.handleVenderPesca(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'givepesca') || matchCmdStart(cmd, 'givepesca '))
    { await pescaHandler.handleGivePesca(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'rankingpesca'))
    { await pescaHandler.handleRankingPesca(sock, msg, jid, contactNames); return; }
  if (matchCmd(cmdWord, 'statspesca'))
    { await pescaHandler.handleStatsPesca(sock, msg, jid); return; }

  // ── TICO CLT ───────────────────────────────────────────────────
  if (matchCmd(cmdWord, 'bolsa') || matchCmdStart(cmd, 'bolsa '))
    { await trabalhoHandler.handleBolsaTico(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'empregos'))
    { await trabalhoHandler.handleEmpregos(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'candidatar') || matchCmdStart(cmd, 'candidatar '))
    { await trabalhoHandler.handleCandidatar(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'empresa') || matchCmdStart(cmd, 'empresa '))
    { await trabalhoHandler.handleEmpresa(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'vaga') || matchCmdStart(cmd, 'vaga '))
    { await trabalhoHandler.handleVaga(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'proporvaga') || matchCmdStart(cmd, 'proporvaga '))
    { await trabalhoHandler.handleProporVaga(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'cargos') || matchCmdStart(cmd, 'cargos '))
    { await trabalhoHandler.handleCargos(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'vagas') || matchCmd(cmdWord, 'propostas'))
    { await trabalhoHandler.handlePropostas(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'aceitarproposta') || matchCmdStart(cmd, 'aceitarproposta '))
    { await trabalhoHandler.handleAceitarProposta(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'recusarproposta') || matchCmdStart(cmd, 'recusarproposta '))
    { await trabalhoHandler.handleRecusarProposta(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'demitirfuncionario') || matchCmdStart(cmd, 'demitirfuncionario '))
    { await trabalhoHandler.handleDemitirFuncionario(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'ferias') || matchCmdStart(cmd, 'ferias '))
    { await trabalhoHandler.handleFerias(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'ben') || matchCmd(cmdWord, 'beneficios'))
    { await trabalhoHandler.handleBeneficios(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'folha') || matchCmd(cmdWord, 'holerite'))
    { await trabalhoHandler.handleFolha(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'work') || matchCmd(cmdWord, 'trabalhar'))
    { await trabalhoHandler.handleWork(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'contrato') || matchCmd(cmdWord, 'emprego') || matchCmd(cmdWord, 'meuemprego'))
    { await trabalhoHandler.handleMeuContrato(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'procuraremprego') || matchCmd(cmdWord, 'buscaemprego') || matchCmdStart(cmd, 'procuraremprego '))
    { await trabalhoHandler.handleProcurarEmprego(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'promocao') || matchCmd(cmdWord, 'promcao'))
    { await trabalhoHandler.handlePromocao(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'demissao') || matchCmd(cmdWord, 'demitir') || matchCmd(cmdWord, 'pedirdemissao'))
    { await trabalhoHandler.handlePedirDemissao(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'clt') || matchCmd(cmdWord, 'menuwork') || matchCmd(cmdWord, 'menuemprego'))
    { await trabalhoHandler.handleMenuWork(sock, msg, jid, getPrefix); return; }

  // ── ROUBO ─────────────────────────────────────────────────────
  if (matchCmd(cmdWord, 'menuroubar'))   { await diversaoHandler.handleMenuRoubo(sock, msg, jid, getPrefix); return; }
  if (matchCmd(cmdWord, 'menusec'))      { await diversaoHandler.handleMenuSec(sock, msg, jid, getPrefix);   return; }
  if (matchCmd(cmdWord, 'buyroubo'))     { await diversaoHandler.handleComprarRoubo(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'buysec'))       { await diversaoHandler.handleComprarSec(sock, msg, jid, caption);   return; }
  if (matchCmd(cmdWord, 'equiparroubo')) { await diversaoHandler.handleEquiparRoubo(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'equiparsec'))   { await diversaoHandler.handleEquiparSec(sock, msg, jid, caption);   return; }
  if (matchCmd(cmdWord, 'meiosec'))      { await diversaoHandler.handleMeioSec(sock, msg, jid);               return; }
  if (matchCmd(cmdWord, 'roubar'))       { await diversaoHandler.handleRoubar(sock, msg, jid, caption);       return; }
  if (matchCmd(cmdWord, 'roubarbanco'))  { await diversaoHandler.handleRoubarBanco(sock, msg, jid);           return; }
  if (matchCmd(cmdWord, 'invroubo'))     { await diversaoHandler.handleInvRoubo(sock, msg, jid);              return; }
  if (matchCmd(cmdWord, 'invsec'))       { await diversaoHandler.handleInvSec(sock, msg, jid);                return; }
  if (matchCmd(cmdWord, 'policia'))      { await diversaoHandler.handlePolicia(sock, msg, jid);               return; }

  // ── UTILITÁRIOS ────────────────────────────────────────────────
  if (matchCmd(cmdWord, 'level') || matchCmd(cmdWord, 'nivel') || matchCmd(cmdWord, 'mylevel') || matchCmd(cmdWord, 'meunivel')) {
    const levelArgs = caption.trim().split(/\s+/).slice(1).join(' ').trim();
    if (levelArgs) {
      const isAdminLevel = await grupoHandler.isAdmin(sock, jid, senderJid, senderAlternateJids).catch(() => false);
      await utilidadeHandler.handleLevelToggle(sock, msg, jid, levelArgs, isAdminLevel);
    } else {
      await utilidadeHandler.handleLevel(sock, msg, jid);
    }
    return;
  }
  if (matchCmd(cmdWord, 'ranklevel') || matchCmd(cmdWord, 'ranknivel') || matchCmd(cmdWord, 'rankxp') || matchCmd(cmdWord, 'toplevel') || matchCmd(cmdWord, 'topnivel'))
    { await utilidadeHandler.handleRankLevel(sock, msg, jid, contactNames); return; }
  if (matchCmd(cmdWord, 'alteradores'))  { await utilidadeHandler.handleAlteradores(sock, msg, jid, getPrefix); return; }
  if (matchCmdStart(cmd, 'qrcode ')      || matchCmd(cmdWord, 'qrcode'))      { await utilidadeHandler.handleQrcode(sock, msg, jid, caption);       return; }
  if (matchCmdStart(cmd, 'encurtar ')    || matchCmd(cmdWord, 'encurtar'))    { await utilidadeHandler.handleEncurtar(sock, msg, jid, caption);     return; }
  if (matchCmdStart(cmd, 'cep ')         || matchCmd(cmdWord, 'cep'))         { await utilidadeHandler.handleCep(sock, msg, jid, caption);          return; }
  if (matchCmdStart(cmd, 'clima ')       || matchCmd(cmdWord, 'clima'))       { await utilidadeHandler.handleClima(sock, msg, jid, caption);        return; }
  if (matchCmd(cmdWord, 'moedas'))       { await utilidadeHandler.handleCotacoes(sock, msg, jid);                    return; }
  if (matchCmdStart(cmd, 'calcular ')    || matchCmd(cmdWord, 'calcular'))    { await utilidadeHandler.handleCalcular(sock, msg, jid, caption);     return; }
  if (matchCmdStart(cmd, 'traduzir ')    || matchCmd(cmdWord, 'traduzir'))    { await utilidadeHandler.handleTraduzir(sock, msg, jid, caption);     return; }
  if (matchCmdStart(cmd, 'tts ') || matchCmd(cmdWord, 'tts')) {
    await utilidadeHandler.handleTts(
      sock, msg, jid, extractPrefixArgs(caption, 'tts', jid), content,
    );
    return;
  }
  if (matchCmd(cmdWord, 'piada'))                                             { await utilidadeHandler.handlePiada(sock, msg, jid);                 return; }
  if (matchCmd(cmdWord, 'fato'))                                              { await utilidadeHandler.handleFato(sock, msg, jid);                  return; }

  if (matchCmdStart(cmd, 'codigomorse ') || matchCmd(cmdWord, 'codigomorse') ||
      matchCmdStart(cmd, 'morse ')        || matchCmd(cmdWord, 'morse'))
    { await utilidadeHandler.handleCodigoMorse(sock, msg, jid, caption); return; }

  if (matchCmdStart(cmd, 'decodificarmorse ') || matchCmd(cmdWord, 'decodificarmorse') ||
      matchCmdStart(cmd, 'demorse ')           || matchCmd(cmdWord, 'demorse'))
    { await utilidadeHandler.handleDecodificarMorse(sock, msg, jid, caption); return; }

  if (matchCmdStart(cmd, 'inverter ') || matchCmd(cmdWord, 'inverter'))
    { await utilidadeHandler.handleReverseText(sock, msg, jid, caption); return; }

  if (matchCmdStart(cmd, 'fofoca ') || matchCmd(cmdWord, 'fofoca'))
    { await utilidadeHandler.handleSayFofoca(sock, msg, content, jid, author, contactNames); return; }

  if (matchCmdStart(cmd, 'gerarnome ') || matchCmd(cmdWord, 'gerarnome'))
    { await utilidadeHandler.handleGerarNome(sock, msg, jid, caption); return; }

  if (matchCmdStart(cmd, 'moeda ')) {
    const args = caption.replace(/^[!.,\/]moeda\s*/i, '').trim().split(/\s+/);
    if (args.length >= 3 && !isNaN(parseFloat(args[0])))
      { await utilidadeHandler.handleMoeda(sock, msg, jid, caption); }
    else
      { await diversaoHandler.handleMoeda(sock, msg, jid); }
    return;
  }
  if (matchCmd(cmdWord, 'moeda')) { await diversaoHandler.handleMoeda(sock, msg, jid); return; }

  // ── DOWNLOADS ─────────────────────────────────────────────────
  if (matchCmdStart(cmd, 'tiktok'))
    { await utilidadeHandler.handleTiktok(sock, msg, jid, caption, getPrefix); return; }
  if (matchCmd(cmdWord, 'mediafire') || matchCmdStart(cmd, 'mediafire '))
    { await utilidadeHandler.handleMediafire(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'googledriver') || matchCmdStart(cmd, 'googledriver '))
    { await utilidadeHandler.handleGoogleDrive(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'save') || matchCmdStart(cmd, 'save '))
    { await utilidadeHandler.handleSave(sock, msg, jid, caption); return; }
  if (matchCmdStart(cmd, 'saverec'))
    { await utilidadeHandler.handleSaveRec(sock, msg, jid, caption, author); return; }
  if (matchCmdStart(cmd, 'audio'))
    { await utilidadeHandler.handleAudioDownload(sock, msg, jid, caption); return; }
  const isPlayCommand = matchCmdStart(cmd, 'play ');
  if (matchCmdStart(cmd, 'som ') || matchCmd(cmdWord, 'som') || isPlayCommand)
    { await utilidadeHandler.handleSom(sock, msg, jid, caption, getPrefix, pendingMusic, { modoInterface: modoInterfaceAtual }); return; }
  if (matchCmd(cmdWord, 'playmp4')) {
    const tokenPlay = interactivePlayCommand.match(/^\/playmp4 ([a-f0-9]{16})$/i)?.[1] || null;
    await utilidadeHandler.handlePlayMp4(sock, msg, jid, getPrefix, pendingMusic, tokenPlay);
    return;
  }
  if (matchCmd(cmdWord, 'playdoc')) {
    const tokenPlay = interactivePlayCommand.match(/^\/playdoc ([a-f0-9]{16})$/i)?.[1] || null;
    await utilidadeHandler.handlePlayDoc(sock, msg, jid, getPrefix, pendingMusic, tokenPlay);
    return;
  }
  if (matchCmd(cmdWord, 'playlist-add')) {
    const tokenPlaylist = interactivePlayCommand.match(/^\/playlist-add ([a-f0-9]{16})$/i)?.[1] || null;
    await downloadsHandler.handlePlaylistSave(sock, msg, jid, pendingMusic, tokenPlaylist);
    return;
  }
  if (matchCmd(cmdWord, 'playlist-clear-confirm') || matchCmd(cmdWord, 'playlist-clear-cancel')) {
    const tokenPlaylist = interactivePlayCommand.match(/^\/playlist-clear-(?:confirm|cancel) ([a-f0-9]{16})$/i)?.[1] || null;
    const decision = matchCmd(cmdWord, 'playlist-clear-confirm') ? 'confirm' : 'cancel';
    await utilidadeHandler.handlePlaylistClearConfirmation(sock, msg, jid, tokenPlaylist, decision);
    return;
  }
  if (matchCmd(cmdWord, 'playlist')) {
    await utilidadeHandler.handlePlaylist(sock, msg, jid, caption);
    return;
  }
  if (['letramúsica', 'letramusica', 'letramsc'].some((name) => matchCmd(cmdWord, name)))
    { await utilidadeHandler.handleLetraMusica(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'pinterest') || matchCmd(cmdWord, 'pinterest2'))
    { await downloadsHandler.handlePinterest(sock, msg, jid, caption); return; }

  // ── FIGURINHAS COM ÁUDIO ──────────────────────────────────────
  if (matchCmd(cmdWord, 'sa25')) {
    await audioStickerHandler.handleVideoSoundSticker(sock, msg, content, jid, author, stickerCount, 'long25');
    return;
  }
  if (matchCmd(cmdWord, 'sa20')) {
    await audioStickerHandler.handleVideoSoundSticker(sock, msg, content, jid, author, stickerCount, 'long');
    return;
  }
  if (matchCmd(cmdWord, 'sahd')) {
    await audioStickerHandler.handleVideoSoundSticker(sock, msg, content, jid, author, stickerCount, 'hd');
    return;
  }
  if (matchCmd(cmdWord, 'sa')) {
    await audioStickerHandler.handleVideoSoundSticker(sock, msg, content, jid, author, stickerCount, 'standard');
    return;
  }
  if (matchCmd(cmdWord, 'saudio')) {
    await audioStickerHandler.handleSoundStickerImage(sock, msg, content, jid, author);
    return;
  }
  if (matchCmd(cmdWord, 'cortaraudio')) {
    await audioStickerHandler.handleCutAudio(sock, msg, content, jid, caption);
    return;
  }
  if (matchCmd(cmdWord, 'splay') || matchCmdStart(cmd, 'splay ')) {
    await audioStickerHandler.handleYoutubeSoundSticker(sock, msg, content, jid, author, stickerCount, caption);
    return;
  }

  // ── FIGURINHAS ────────────────────────────────────────────────
  if (matchCmd(cmdWord, 'gif')) { await gifHandler.handleGif(sock, msg, content, jid); return; }
  if (matchCmd(cmdWord, 'roubarfig') || matchCmdStart(cmd, 'roubarfig ')) {
    await renomearFigHandler.handleRoubarFig(sock, msg, content, jid, caption, author, stickerCount);
    return;
  }

  if (matchCmd(cmdWord, 'rename') || matchCmdStart(cmd, 'rename ')) {
    await renomearFigHandler.handleRenameSticker(sock, msg, content, jid, caption, author, stickerCount);
    return;
  }

  if (
    (matchCmd(cmd, 's') || matchCmdStart(cmd, 's ')) &&
    (imageMsg || videoMsg || content.extendedTextMessage?.contextInfo?.quotedMessage)
  ) { await figurinhaHandler.handleSticker(sock, msg, content, jid, author, stickerCount); return; }

  if (
    matchCmd(cmdWord, 'f') &&
    (imageMsg || videoMsg || content.extendedTextMessage?.contextInfo?.quotedMessage)
  ) { await figurinhaHandler.handleSticker(sock, msg, content, jid, author, stickerCount); return; }

  if (matchCmdStart(cmd, 'desfig'))       { await figurinhaHandler.handleDesfig(sock, msg, content, jid); return; }
  if (matchCmdStart(cmd, 'estourar'))     { await figurinhaHandler.handleEstourar(sock, msg, content, jid); return; }
  if (matchCmdStart(cmd, 'brat '))        { await figurinhaHandler.handleBrat(sock, msg, jid, caption, getPrefix, stickerCount, author); return; }
  if (matchCmdStart(cmd, 'figtexto '))    { await figurinhaHandler.handleFigtexto(sock, msg, jid, caption, getPrefix, stickerCount, author); return; }
  if (matchCmd(cmdWord, 'attp') || matchCmdStart(cmd, 'attp '))   { await figurinhaHandler.handleAttp(sock, msg, jid, caption, getPrefix, stickerCount, 1, author); return; }
  if (matchCmd(cmdWord, 'attp2') || matchCmdStart(cmd, 'attp2 ')) { await figurinhaHandler.handleAttp(sock, msg, jid, caption, getPrefix, stickerCount, 2, author); return; }
  if (matchCmd(cmdWord, 'attp3') || matchCmdStart(cmd, 'attp3 ')) { await figurinhaHandler.handleAttp(sock, msg, jid, caption, getPrefix, stickerCount, 3, author); return; }
  if (matchCmdStart(cmd, 'qc '))          { await figurinhaHandler.handleQc(sock, msg, jid, caption, getPrefix, stickerCount, 1, author); return; }
  if (matchCmdStart(cmd, 'qc2 '))         { await figurinhaHandler.handleQc(sock, msg, jid, caption, getPrefix, stickerCount, 2, author); return; }
  if (matchCmdStart(cmd, 'emojimix'))     { await figurinhaHandler.handleEmojiMix(sock, msg, jid, caption, getPrefix, stickerCount, author); return; }
  if (matchCmdStart(cmd, 'emoji'))        { await figurinhaHandler.handleEmoji(sock, msg, jid, caption, getPrefix, stickerCount, author); return; }
  if (matchCmdStart(cmd, 'toimg'))        { await figurinhaHandler.handleToImg(sock, msg, content, jid); return; }
  if (matchCmdStart(cmd, 'togif'))        { await figurinhaHandler.handleToGif(sock, msg, content, jid); return; }
  if (matchCmdStart(cmd, 'figemoji'))     { await figurinhaHandler.handleFigCategoria(sock, msg, jid, caption, 'figemoji',    'emoji meme',      stickerCount, author); return; }
  if (matchCmdStart(cmd, 'figroblox'))    { await figurinhaHandler.handleFigCategoria(sock, msg, jid, caption, 'figroblox',   'roblox meme',     stickerCount, author); return; }
  if (matchCmdStart(cmd, 'figmeme'))      { await figurinhaHandler.handleFigCategoria(sock, msg, jid, caption, 'figmeme',     'funny meme',      stickerCount, author); return; }
  if (matchCmdStart(cmd, 'figcoreana'))   { await figurinhaHandler.handleFigCategoria(sock, msg, jid, caption, 'figcoreana',  'kpop cute',       stickerCount, author); return; }
  if (matchCmdStart(cmd, 'figraiva'))     { await figurinhaHandler.handleFigCategoria(sock, msg, jid, caption, 'figraiva',    'angry reaction',  stickerCount, author); return; }
  if (matchCmdStart(cmd, 'figengracada')) { await figurinhaHandler.handleFigCategoria(sock, msg, jid, caption, 'figengracada','funny laugh',     stickerCount, author); return; }
  if (matchCmdStart(cmd, 'figdesenho'))   { await figurinhaHandler.handleFigCategoria(sock, msg, jid, caption, 'figdesenho',  'cartoon sticker', stickerCount, author); return; }
  if (matchCmdStart(cmd, 'fig '))         { await figurinhaHandler.handleFigCategoria(sock, msg, jid, caption, 'fig',         'sticker',         stickerCount, author); return; }
  if (matchCmdStart(cmd, 'pesquisafig'))  { await figurinhaHandler.handlePesquisaFig(sock, msg, jid, caption, getPrefix, stickerCount, author); return; }

  // ── RELACIONAMENTO ─────────────────────────────────────────────
  if (matchCmdStart(cmd, 'casar'))
    { await relacionamentoHandler.handleRelacionamento(sock, msg, content, jid, author, 'casamento', relacionamentos, pedidosPendentes, contactNames, interfaceOptions); return; }
  if (matchCmdStart(cmd, 'namorar'))
    { await relacionamentoHandler.handleRelacionamento(sock, msg, content, jid, author, 'namoro', relacionamentos, pedidosPendentes, contactNames, interfaceOptions); return; }
  if (matchCmd(cmdWord, 'terminar'))
    { await relacionamentoHandler.handleCancelarCasamento(sock, msg, jid, senderJid, relacionamentos); return; }
  if (matchCmd(cmdWord, 'cancelarpedido'))
    { await relacionamentoHandler.handleCancelarPedido(sock, msg, jid, senderJid, pedidosPendentes); return; }
  if (matchCmd(cmdWord, 'euaceito')) {
    const tokenPedido = interactivePlayCommand.match(/^\/euaceito ([a-f0-9]{16})$/i)?.[1];
    if (tokenPedido) {
      await relacionamentoHandler.handleRespostaPedidoInterativa(
        sock, msg, jid, senderJid, 'accept', tokenPedido, relacionamentos, pedidosPendentes, contactNames
      );
    } else {
      await relacionamentoHandler.handleEuAceito(sock, msg, jid, senderJid, relacionamentos, pedidosPendentes, contactNames);
    }
    return;
  }
  if (matchCmd(cmdWord, 'eurecuso')) {
    const tokenPedido = interactivePlayCommand.match(/^\/eurecuso ([a-f0-9]{16})$/i)?.[1];
    if (tokenPedido) {
      await relacionamentoHandler.handleRespostaPedidoInterativa(
        sock, msg, jid, senderJid, 'reject', tokenPedido, relacionamentos, pedidosPendentes, contactNames
      );
    } else {
      await relacionamentoHandler.handleEuRecuso(sock, msg, jid, senderJid, pedidosPendentes, contactNames);
    }
    return;
  }
  if (matchCmd(cmdWord, 'flores'))           { await relacionamentoHandler.handleFlores(sock, msg, jid, author, senderJid, relacionamentos); return; }
  if (matchCmd(cmdWord, 'doces'))            { await relacionamentoHandler.handleDoces(sock, msg, jid, author, senderJid, relacionamentos); return; }
  if (matchCmd(cmdWord, 'carta'))            { await relacionamentoHandler.handleCarta(sock, msg, jid, author, senderJid, relacionamentos); return; }
  if (matchCmd(cmdWord, 'mimo'))             { await relacionamentoHandler.handleMimo(sock, msg, jid, author, senderJid, relacionamentos); return; }
  if (matchCmd(cmdWord, 'beijo'))            { await relacionamentoHandler.handleBeijo(sock, msg, jid, author, senderJid, relacionamentos); return; }
  if (matchCmd(cmdWord, 'abraco') || matchCmd(cmdWord, 'abraço')) { await relacionamentoHandler.handleAbraco(sock, msg, jid, author, senderJid, relacionamentos); return; }
  if (matchCmd(cmdWord, 'anel'))             { await relacionamentoHandler.handleAnel(sock, msg, jid, author, senderJid, relacionamentos); return; }
  if (matchCmd(cmdWord, 'presente')) {
    await natalHandler.handlePresente(
      sock,
      msg,
      jid,
      senderJid,
      senderAlternateJids,
      author,
      getPrefix(jid),
      () => relacionamentoHandler.handlePresente(sock, msg, jid, author, senderJid, relacionamentos, caption),
    );
    return;
  }
  if (matchCmd(cmdWord, 'jantar'))           { await relacionamentoHandler.handleJantar(sock, msg, jid, author, senderJid, relacionamentos); return; }
  if (matchCmd(cmdWord, 'cinematel') || matchCmd(cmdWord, 'cinema'))
    { await relacionamentoHandler.handleCinema(sock, msg, jid, author, senderJid, relacionamentos); return; }
  if (matchCmd(cmdWord, 'viajar'))           { await relacionamentoHandler.handleViajar(sock, msg, jid, author, senderJid, relacionamentos); return; }
  if (matchCmd(cmdWord, 'serenata'))         { await relacionamentoHandler.handleSerenata(sock, msg, jid, author, senderJid, relacionamentos); return; }
  if (matchCmd(cmdWord, 'declarar'))         { await relacionamentoHandler.handleDeclarar(sock, msg, content, jid, author, senderJid, relacionamentos); return; }
  if (matchCmdStart(cmd, 'ciumento'))        { await relacionamentoHandler.handleCiumento(sock, msg, jid, senderJid, relacionamentos); return; }
  if (matchCmd(cmdWord, 'status'))
    { await relacionamentoHandler.handleStatus(sock, msg, jid, senderJid, relacionamentos); return; }
  if (matchCmd(cmdWord, 'meupar'))           { await relacionamentoHandler.handleMeuPar(sock, msg, jid, senderJid, relacionamentos); return; }
  if (matchCmd(cmdWord, 'xpdobro'))          { await relacionamentoHandler.handleXpDobro(sock, msg, jid, senderJid, relacionamentos); return; }
  if (matchCmd(cmdWord, 'aniversario_casal') || matchCmd(cmdWord, 'aniversariocasal'))
    { await relacionamentoHandler.handleAniversarioCasal(sock, msg, jid, senderJid, relacionamentos); return; }
  if (matchCmdStart(cmd, 'duelodecasais'))   { await relacionamentoHandler.handleDueloCasais(sock, msg, content, jid, senderJid, relacionamentos); return; }
  if (matchCmd(cmdWord, 'rankcasais'))       { await relacionamentoHandler.handleRankCasais(sock, msg, jid, relacionamentos); return; }
  if (matchCmd(cmdWord, 'surpresa'))
    { await relacionamentoHandler.handleSurpresa(sock, msg, jid, author, senderJid, relacionamentos); return; }
  if (matchCmd(cmdWord, 'cuidarfilhos')) {
    await diversaoHandler.handleCuidarFilhosLegado(sock, msg, jid);
    return;
  }
  if (matchCmd(cmdWord, 'adotarfilho')) { await diversaoHandler.handleAdotarFilho(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'tentarfilho'))  { await diversaoHandler.handleTentarFilho(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'filho'))        { await diversaoHandler.handleVerFilho(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'familia') || matchCmd(cmdWord, 'família')) {
    await diversaoHandler.handleFamilia(sock, msg, jid);
    return;
  }
  if (matchCmdStart(cmd, 'alimentarfilho')) {
    await diversaoHandler.handleAlimentarFilho(sock, msg, jid, caption);
    return;
  }
  if (matchCmdStart(cmd, 'dormirfilho')) {
    await diversaoHandler.handleDormirFilho(sock, msg, jid, caption);
    return;
  }
  if (matchCmdStart(cmd, 'carinhofilho')) {
    await diversaoHandler.handleCarinhoFilho(sock, msg, jid, caption);
    return;
  }
  if (matchCmdStart(cmd, 'brincarfilho')) {
    await diversaoHandler.handleBrincarFilho(sock, msg, jid, caption);
    return;
  }
  if (matchCmdStart(cmd, 'remediofil')) {
    await diversaoHandler.handleRemedioFilho(sock, msg, jid, caption);
    return;
  }
  if (matchCmd(cmdWord, 'renomearfilho') || matchCmdStart(cmd, 'renomearfilho ')) {
    const argsRenomear = caption.replace(/^[!.,\/]renomearfilho\s*/i, '');
    await diversaoHandler.handleRenomearFilho(sock, msg, jid, argsRenomear);
    return;
  }

  // ── PINNED ──────────────────────────────────────────────────────
  if (matchCmd(cmdWord, 'fixarinfo') || matchCmd(cmdWord, 'ajudafixar'))
    { await pinnedHandler.handleFixarInfo(sock, msg, jid); return; }
  if (matchCmdStart(cmd, 'fixar'))
    { await pinnedHandler.handleFixar(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'desfixar'))
    { await pinnedHandler.handleDesfixar(sock, msg, jid); return; }
  if (matchCmd(cmdWord, 'pinned') || matchCmd(cmdWord, 'mensagemfixada'))
    { await pinnedHandler.handlePinned(sock, msg, jid); return; }

  // ── ANIVERSÁRIOS ──────────────────────────────────────────────
  if (matchCmdStart(cmd, 'reganiversario'))
    { await aniversarioHandler.handleRegAniversario(sock, msg, jid, caption, author, senderJid); return; }
  if (matchCmd(cmdWord, 'excluiraniversario'))
    { await aniversarioHandler.handleExcluirAniversario(sock, msg, jid, author, senderJid); return; }
  if (matchCmd(cmdWord, 'meuaniversario'))
    { await aniversarioHandler.handleMeuAniversario(sock, msg, jid, author, senderJid); return; }
  if (matchCmd(cmdWord, 'listaniversarios'))
    { await aniversarioHandler.handleListAniversarios(sock, msg, jid, contactNames); return; }
  if (matchCmd(cmdWord, 'sistemaniversario')) {
    const isAdm = await grupoHandler.isAdmin(sock, jid, senderJid, senderAlternateJids).catch(() => false);
    await aniversarioHandler.handleSistemaAniversario(sock, msg, jid, isAdm);
    return;
  }

  // ── JOGOS EXTRAS ──────────────────────────────────────────────
  if (matchCmd(cmdWord, 'forca'))     { await diversaoHandler.handleForca(sock, msg, jid, caption, getPrefix); return; }
  if (matchCmd(cmdWord, 'letra'))     { await diversaoHandler.handleLetra(sock, msg, jid, caption, getPrefix); return; }
  if (matchCmd(cmdWord, 'chutar'))    { await diversaoHandler.handleChutar(sock, msg, jid, caption, getPrefix); return; }
  if (matchCmd(cmdWord, 'adivinha'))  { await diversaoHandler.handleAdivinha(sock, msg, jid, getPrefix); return; }
  if (matchCmd(cmdWord, 'palpite'))   { await diversaoHandler.handlePalpite(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'velha'))     { await diversaoHandler.handleVelha(sock, msg, content, jid, caption, getPrefix); return; }
  if (matchCmd(cmdWord, 'jogar'))     { await diversaoHandler.handleJogar(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'contas'))    { await diversaoHandler.handleContas(sock, msg, jid, getPrefix); return; }
  if (matchCmd(cmdWord, 'resp'))      { await diversaoHandler.handleResp(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'charada') || matchCmd(cmdWord, 'charadas')) { await diversaoHandler.handleCharada(sock, msg, jid, getPrefix); return; }
  if (matchCmd(cmdWord, 'termo'))     { await diversaoHandler.handleTermo(sock, msg, jid, caption, getPrefix); return; }
  if (matchCmd(cmdWord, 'tentar'))    { await diversaoHandler.handleTentar(sock, msg, jid, caption); return; }
  if (matchCmd(cmdWord, 'batata'))    { await diversaoHandler.handleBatata(sock, msg, jid, caption, getPrefix); return; }
  if (matchCmd(cmdWord, 'passar'))    { await diversaoHandler.handlePassar(sock, msg, content, jid); return; }
  if (matchCmd(cmdWord, 'duelo'))     { await diversaoHandler.handleDuelo(sock, msg, content, jid); return; }

  // ── MINI-JOGOS NOVOS ──────────────────────────────────────────
  if (matchCmdStart(cmd, 'sorte'))          { await diversaoHandler.handleMiniGame(sock, msg, jid, 'sorte', author, caption); return; }
  if (matchCmdStart(cmd, 'mimica'))         { await diversaoHandler.handleMiniGame(sock, msg, jid, 'mimica', author, caption); return; }
  if (matchCmdStart(cmd, 'animal'))         { await diversaoHandler.handleMiniGame(sock, msg, jid, 'animal', author, caption); return; }
  if (matchCmdStart(cmd, 'superpoder'))     { await diversaoHandler.handleMiniGame(sock, msg, jid, 'superpoder', author, caption); return; }
  if (matchCmdStart(cmd, 'vilao'))          { await diversaoHandler.handleMiniGame(sock, msg, jid, 'vilao', author, caption); return; }
  if (matchCmdStart(cmd, 'heroi'))          { await diversaoHandler.handleMiniGame(sock, msg, jid, 'heroi', author, caption); return; }
  if (matchCmdStart(cmd, 'previsao'))       { await diversaoHandler.handleMiniGame(sock, msg, jid, 'previsao', author, caption); return; }
  if (matchCmdStart(cmd, 'segredo'))        { await diversaoHandler.handleMiniGame(sock, msg, jid, 'segredo', author, caption); return; }
  if (matchCmdStart(cmd, 'detetive'))       { await diversaoHandler.handleMiniGame(sock, msg, jid, 'detetive', author, caption); return; }
  if (matchCmdStart(cmd, 'sobrevivencia'))  { await diversaoHandler.handleMiniGame(sock, msg, jid, 'sobrevivencia', author, caption); return; }
  if (matchCmdStart(cmd, 'campeonatozoeira')) { await diversaoHandler.handleMiniGame(sock, msg, jid, 'campeonato', author, caption); return; }
  if (matchCmdStart(cmd, 'dilema'))         { await diversaoHandler.handleMiniGame(sock, msg, jid, 'dilema', author, caption); return; }
  if (matchCmdStart(cmd, 'palavra'))        { await diversaoHandler.handleMiniGame(sock, msg, jid, 'palavra', author, caption); return; }
  if (matchCmdStart(cmd, 'memoria'))        { await diversaoHandler.handleMiniGame(sock, msg, jid, 'memoria', author, caption); return; }
  if (matchCmdStart(cmd, 'numero'))         { await diversaoHandler.handleNumero(sock, msg, jid, caption, getPrefix, author); return; }

  // ── DIVERSÃO ──────────────────────────────────────────────────
  if (matchCmdStart(cmd, 'tapa'))          { await diversaoHandler.handleTapa(sock, msg, content, jid, author, contactNames); return; }
  if (matchCmdStart(cmd, 'matar'))         { await diversaoHandler.handleMatar(sock, msg, content, jid, author); return; }
  if (matchCmdStart(cmd, 'gay'))           { await diversaoHandler.handleGay(sock, msg, content, jid, author, contactNames); return; }
  if (matchCmdStart(cmd, 'hetero') || matchCmdStart(cmd, 'hétero')) { await diversaoHandler.handleHetero(sock, msg, content, jid, author, contactNames); return; }
  if (matchCmdStart(cmd, 'sexo'))          { await diversaoHandler.handleSexo(sock, msg, content, jid, author, contactNames); return; }
  if (matchCmdStart(cmd, 'lesbica'))       { await diversaoHandler.handleLesbica(sock, msg, content, jid, author, contactNames); return; }
  if (matchCmdStart(cmd, 'aura'))          { await diversaoHandler.handleAura(sock, msg, content, jid, author, contactNames); return; }
  if (matchCmdStart(cmd, 'podre'))         { await diversaoHandler.handlePodre(sock, msg, jid, author, content, contactNames); return; }
  if (matchCmdStart(cmd, 'frango'))        { await diversaoHandler.handleFrango(sock, msg, jid, author, content, contactNames); return; }
  if (matchCmdStart(cmd, 'dado'))          { await diversaoHandler.handleDado(sock, msg, jid, caption); return; }
  if (matchCmdStart(cmd, '8ball'))         { await diversaoHandler.handle8ball(sock, msg, jid, caption); return; }
  if (matchCmdStart(cmd, 'ship'))          { await diversaoHandler.handleShip(sock, msg, content, jid, contactNames); return; }
  if (matchCmdStart(cmd, 'compatibilidade')) { await diversaoHandler.handleCompatibilidade(sock, msg, content, jid, author, contactNames); return; }
  if (matchCmdStart(cmd, 'rolar'))         { await diversaoHandler.handleRolar(sock, msg, content, jid, author); return; }
  if (matchCmdStart(cmd, 'xingar'))        { await diversaoHandler.handleXingar(sock, msg, content, jid, author, contactNames); return; }
  if (matchCmdStart(cmd, 'elogio'))        { await diversaoHandler.handleElogio(sock, msg, content, jid, author, contactNames); return; }
  if (matchCmdStart(cmd, 'crush'))         { await diversaoHandler.handleCrush(sock, msg, content, jid, author, contactNames); return; }
  if (matchCmdStart(cmd, 'cantada'))       { await diversaoHandler.handleCantada(sock, msg, content, jid, author, contactNames); return; }
  if (matchCmdStart(cmd, 'safadeza'))      { await diversaoHandler.handleSafadeza(sock, msg, content, jid, author, contactNames); return; }
  if (matchCmdStart(cmd, 'trans'))         { await diversaoHandler.handleTrans(sock, msg, content, jid, author, contactNames); return; }
  if (matchCmdStart(cmd, 'corno'))         { await diversaoHandler.handleCorno(sock, msg, content, jid, author, contactNames); return; }
  if (matchCmdStart(cmd, 'gado'))          { await diversaoHandler.handleGado(sock, msg, content, jid, author, contactNames); return; }
  if (matchCmdStart(cmd, 'peitudo'))       { await diversaoHandler.handlePeitudo(sock, msg, content, jid, author, contactNames); return; }
  if (matchCmdStart(cmd, 'pauzudo'))       { await diversaoHandler.handlePauzudo(sock, msg, content, jid, author, contactNames); return; }
  if (matchCmdStart(cmd, 'bundudo'))       { await diversaoHandler.handleBundudo(sock, msg, content, jid, author, contactNames); return; }
  if (matchCmdStart(cmd, 'gordo'))         { await diversaoHandler.handleGordo(sock, msg, content, jid, author, contactNames); return; }
  if (matchCmdStart(cmd, 'cuzudo'))        { await diversaoHandler.handleCuzudo(sock, msg, content, jid, author, contactNames); return; }
  if (matchCmdStart(cmd, 'bucetudo'))      { await diversaoHandler.handleBucetudo(sock, msg, content, jid, author, contactNames); return; }
  if (matchCmdStart(cmd, 'tiro'))          { await diversaoHandler.handleTiro(sock, msg, content, jid, author, contactNames); return; }
  if (matchCmdStart(cmd, 'morte'))         { await diversaoHandler.handleMorte(sock, msg, content, jid, author, contactNames); return; }
  if (matchCmd(cmdWord, 'roletarussa'))    { await diversaoHandler.handleRoletaRussa(sock, msg, content, jid, author); return; }
  if (matchCmd(cmdWord, 'roletarussa2'))   { await diversaoHandler.handleRoletaRussa2(sock, msg, content, jid, author, contactNames); return; }
  if (matchCmd(cmdWord, 'roletarussa3'))   { await diversaoHandler.handleRoletaRussa3(sock, msg, jid, author, senderJid); return; }
  if (matchCmdStart(cmd, 'baterfalta'))    { await diversaoHandler.handleBaterFalta(sock, msg, content, jid, author, contactNames); return; }
  if (matchCmdStart(cmd, 'falta'))         { await diversaoHandler.handleFalta(sock, msg, content, jid); return; }
  if (matchCmdStart(cmd, 'eununca'))       { await diversaoHandler.handleEuNunca(sock, msg, content, jid); return; }
  if (matchCmdStart(cmd, 'anagrama'))      { await diversaoHandler.handleAnagrama(sock, msg, jid, author, senderJid, caption.replace(/^[!.,\/]anagrama\s*/i, '').trim()); return; }
  if (matchCmdStart(cmd, 'ppt'))           { await diversaoHandler.handlePpt(sock, msg, jid, caption.replace(/^[!.,\/]ppt\s*/i, '').trim()); return; }
  if (matchCmdStart(cmd, 'verdadeoudesafio')) { await diversaoHandler.handleVerdadeOuDesafio(sock, msg, jid); return; }
  if (matchCmdStart(cmd, 'confissao'))     { await diversaoHandler.handleConfissao(sock, msg, jid); return; }
  if (matchCmdStart(cmd, 'julgamento'))    { await diversaoHandler.handleJulgamento(sock, msg, jid, author, content, contactNames); return; }
  if (matchCmdStart(cmd, 'maldizer'))      { await diversaoHandler.handleMaldizer(sock, msg, jid, author, content, contactNames); return; }
  if (matchCmdStart(cmd, 'fortuna'))       { await diversaoHandler.handleFortuna(sock, msg, jid, author, content, contactNames); return; }
  const commandDispatchContext = {
    sock,
    msg,
    jid,
    cmdWord,
    caption,
    getPrefix,
    VALID_PREFIXES,
    author,
    senderJid,
    modoInterfaceAtual,
    contactNames,
  };
  if (await dispatchFootballCommand(commandDispatchContext)) return;
  if (await dispatchQuizCommand(commandDispatchContext)) return;
}

module.exports = {
  handleMessage,
  processObservedMessageForFilters,
  consultRecentGroupStatusesForInvisibleMessage,
  setBotJid,
  getBotJid,
  contactNames, // exportado para bot.js poder popular via contacts.upsert/update
  invalidateGrupoConfigCache,
  normalizeCommandCaption,
};
