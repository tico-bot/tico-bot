'use strict';

const path = require('path');
const dispatchMediaCommands = require('./services/tico-router/dispatch/media');
const dispatchAtividadeCommands = require('./services/tico-router/dispatch/atividade');
const dispatchPerfilCommands = require('./services/tico-router/dispatch/perfil');
const dispatchMenusCommands = require('./services/tico-router/dispatch/menus');
const dispatchGrupoCommands = require('./services/tico-router/dispatch/grupo');
const dispatchEconomiaCommands = require('./services/tico-router/dispatch/economia');
const dispatchRepublicaMedievalCommands = require('./services/tico-router/dispatch/republica-medieval');
const dispatchPetsCommands = require('./services/tico-router/dispatch/pets');
const dispatchMercadoTrabalhoCommands = require('./services/tico-router/dispatch/mercado-trabalho');
const dispatchUtilidadesCommands = require('./services/tico-router/dispatch/utilidades');
const dispatchFigurinhasCommands = require('./services/tico-router/dispatch/figurinhas');
const dispatchRelacionamentosCommands = require('./services/tico-router/dispatch/relacionamentos');
const dispatchDiversaoCommands = require('./services/tico-router/dispatch/diversao');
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
const {
  extractInteractiveCommand,
  enviarMensagemTico,
} = require('./services/tico-messages');
const { obterModoInterfaceConversa, salvarModoInterface, formatarCartaoModoInterface, criarTextoModoInterface } = require('./handlers/utilidade/modo-interface');

// Fix #1: unmuteUser agora é corretamente re-exportado por handlers/grupo/index.js!
const { isMuted, unmuteUser } = require('./handlers/grupo');
const {
  getGroupMetadataCached,
  getVerifiedGroupParticipant,
  normalizeJidBase,
} = require('./handlers/grupo/helpers');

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
  const isPaymentEvent = isPaymentMessageContent(msg.message);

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
  if (conteudoContavel && isPrefixOnly(caption) && !isPaymentEvent) return false;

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

  if (isPaymentEvent && cfgGrupo?.antiLink === true) {
    return processGroupMessageModeration(
      adminSock, msg, content, jid, caption, senderJid, senderAlternateJids,
      cfgGrupo, false, {
        antiLinkOnly: true,
        antiLinkAudit: runtimeContext.antiLinkAudit || null,
        auditContext: runtimeContext.auditContext || null,
      },
    );
  }
  if (isPaymentEvent && conteudoContavel && isPrefixOnly(caption)) return false;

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

async function handleMessage(sock,msg,runtimeContext={}){
  const metrics={track:null};
  try{return await handleMessageCore(sock,msg,runtimeContext,metrics);}
  catch(error){metrics.track?.failed();throw error;}
  finally{if(metrics.track)await metrics.track.finish();}
}
async function handleMessageCore(sock, msg, runtimeContext = {}, metrics) {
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
  const isGroupPaymentEvent = isGroupJid(jid) && isPaymentMessageContent(msg?.message || content);
  const isPaymentForDiagnostics = paymentDiagnosticsEnabled && isGroupPaymentEvent;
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
  if (!messageIsCountable && !isGroupStatusMentionEvent && !isGroupStatusPostEvent && !isGroupPaymentEvent) {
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
  if (isPrefixOnly(caption) && !isGroupStatusPostEvent && !isGroupPaymentEvent) return;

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

  const senderAlternateJids = getAlternateSenderJids(msg);
  if (isGroupPaymentEvent && !isGroupStatusPostEvent) {
    const paymentConfig = await getCachedGrupoConfig(jid);
    if (paymentConfig?.antiLink === true) {
      await processGroupMessageModeration(
        sock, msg, content, jid, caption, senderJid, senderAlternateJids,
        paymentConfig, false, {
          antiLinkOnly: true,
          antiLinkAudit: runtimeContext.antiLinkAudit || null,
          auditContext: runtimeContext.auditContext || null,
        },
      );
      return;
    }
    if (!messageIsCountable || isPrefixOnly(caption)) return;
  }

  const author = await getSenderName(msg, sock, contactNames);
  const identidadeTelefone = senderAlternateJids.find(id =>
    isPnJid(id) || getJidDomain(id) === 'c.us'
  );
  const identidadeContador = normalizarJidUsuario(identidadeTelefone || senderJid) || senderJid;

  const raw     = caption.toLowerCase();
  const cmdWord = raw.split(/\s+/)[0];
  const cmd     = raw;
  // Apenas um registro por evento de grupo, após a deduplicação existente.
  if(isGroup&&mensagemContavel&&!isGroupStatusPostEvent&&!isGroupStatusMentionEvent&&!isGroupPaymentEvent){
    try{const {makeRouterTracker}=require('./services/tico-group-statistics');
      metrics.track=makeRouterTracker({group:jid,eventId:msg.key.id,time:msg.messageTimestamp,sender:senderJid,token:isAnyCmd(raw)?cmdWord:'',prefixes:VALID_PREFIXES,interactive:!!interactivePlayCommand,category:classificarCategoriaAtividade(content)},runtimeContext.statisticsRecorder?{submit:runtimeContext.statisticsRecorder}:{});
    }catch(error){logError('router',error,'Estatísticas indisponíveis; processamento preservado');}
  }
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
        metrics.track?.blocked();return;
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
    metrics.track?.blocked();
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
        metrics.track?.blocked();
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
      if(isAdm)metrics.track?.handled(true);else metrics.track?.blocked();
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
      metrics.track?.blocked();
      await sock.sendMessage(jid, {
        text: formatarMensagemPrefixo('⛔ *ACESSO RESTRITO*', [
          'Apenas administradores do grupo podem alterar o prefixo.',
        ]),
      }, { quoted: msg });
      return;
    }

    if (senderJid) contarCmd(senderJid, jid, identidadeContador);
    metrics.track?.handled(true);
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
      metrics.track?.failed();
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

  // Bloqueios de comandos não podem interromper filtros de conteúdo ou contagem de violações.
  if (isGroup && cfgGrupo?.botAtivo !== false && senderJid && isAnyCmd(caption)) {
    const governance = require('./services/tico-group-governance');
    let blocked = false;
    if (!governance.isProtectedCommand(cmdWord)) {
      try {
        const policy = await governance.readCached(jid);
        if (governance.hasPolicy(policy)) {
          const metadata = await sock.groupMetadata(jid);
          const { participantFor, participantRole } = require('./services/tico-group-panel-access');
          const participant = participantFor(metadata, senderJid);
          if (participant && participantRole(participant, metadata) === 'member') {
            const ids = governance.verifiedIds(metadata, participant);
            blocked = await governance.blocked(jid, ids, cmdWord);
          }
        }
      } catch (error) { logError('router', error, 'Não foi possível consultar bloqueio de comandos do grupo'); }
    }
    if (blocked) {
      metrics.track?.blocked();
      if (await processGroupRateLimits(sock, msg, content, jid, senderJid, senderAlternateJids,
        botJid, author, raw, mensagemContavel, cfgGrupo)) return;
      if (await processGroupMessageModeration(sock, msg, content, jid, caption, senderJid, senderAlternateJids, cfgGrupo, isAnyCmd(raw),
        { antiLinkAudit: runtimeContext.antiLinkAudit || null, auditContext: runtimeContext.auditContext || null })) return;
      await enviarMensagemTico(sock, jid, { text: 'Este comando está bloqueado pela administração do grupo.' });
      return;
    }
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
    metrics.track?.handled(true);return;
  }

  if (matchCmd(cmdWord, 'modomenu')) {
    if (!isGroup) {
      await sock.sendMessage(jid, { text: '⚙️ A configuração de modo é feita dentro de cada grupo. Usa /modomenu num grupo do Tico.' }, { quoted: msg });
      return;
    }
    await sock.sendMessage(jid, { text: criarTextoModoInterface(modoInterfaceAtual, getPrefix(jid)) }, { quoted: msg });
    metrics.track?.handled(true);return;
  }

  if (matchCmd(cmdWord, 'modotradicional')) {
    metrics.track?.handled(true);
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
      metrics.track?.blocked();
      await sock.sendMessage(jid, { text: '⛔ Apenas administradores do grupo podem reafirmar a configuração de interface.' }, { quoted: msg });
      return;
    }
    try {
      const GrupoConfig = require('./models/GrupoConfig');
      await salvarModoInterface(GrupoConfig, jid, modoSolicitado);
      metrics.track?.handled(true);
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
      metrics.track?.failed();
      logError('router', error, 'Não foi possível guardar o modo de interface do grupo');
      await sock.sendMessage(jid, { text: '❌ Não consegui guardar o modo de interface agora. Tenta novamente.' }, { quoted: msg });
    }
    return;
  }

  // ── BLOQUEIO DE FIGURINHAS POR GRUPO ──────────────────────────
  // Figurinhas são permitidas por padrão; somente hashes banidos recebem consequência.
  if (isGroup && await grupoHandler.moderarFigurinhaBanida(sock, msg, content, jid)) {metrics.track?.blocked();return;}

  // Gestão das figurinhas e da consequência permanece disponível com os comandos gerais desligados.
  if (matchPrefixCmd(caption, 'rmfig', jid)) {
    await grupoHandler.handleFigBanir(sock, msg, content, jid, getPrefix(jid));
    metrics.track?.handled(true);
    return;
  }
  if (matchPrefixCmd(caption, 'permfig', jid)) {
    await grupoHandler.handleFigDesbanir(
      sock, msg, content, jid, extractPrefixArgs(caption, 'permfig', jid), getPrefix(jid),
    );
    metrics.track?.handled(true);
    return;
  }
  if (matchPrefixCmd(caption, 'fig', jid)) {
    const acaoFigurinhas = extractPrefixArgs(caption, 'fig', jid).trim().toLowerCase();
    if (acaoFigurinhas === 'off' || acaoFigurinhas === 'on') {
      await grupoHandler.configurarSistemaFigurinhas(
        sock, msg, jid, acaoFigurinhas === 'on', getPrefix(jid),
      );
    metrics.track?.handled(true);
      return;
    }
  }
  if (matchPrefixCmd(caption, 'figadv', jid)) {
    await grupoHandler.configurarConsequencia(sock, msg, jid, 'advertencia', getPrefix(jid));
    metrics.track?.handled(true);
    return;
  }
  if (matchPrefixCmd(caption, 'figban', jid)) {
    await grupoHandler.configurarConsequencia(sock, msg, jid, 'banimento', getPrefix(jid));
    metrics.track?.handled(true);
    return;
  }
  if (matchPrefixCmd(caption, 'figbanidas', jid)) {
    await grupoHandler.handleFigBanidas(
      sock, msg, jid, extractPrefixArgs(caption, 'figbanidas', jid), getPrefix(jid), modoInterfaceAtual,
    );
    metrics.track?.handled(true);
    return;
  }

  if (cfgGrupo?.botAtivo === false) {
    metrics.track?.blocked();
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

  // Apenas mensagens de um participante confirmado podem iniciar a remoção por mute.
  if (isGroup && senderJid && !isReactionMessageContent(msg)) {
    const governance = require('./services/tico-group-governance');
    const { participantFor, participantRole } = require('./services/tico-group-panel-access');
    const senderNorm = normalizarJidUsuario(senderJid);
    let restriction = null;
    try {
      if (senderNorm && await governance.mayHave(jid, [senderNorm, ...senderAlternateJids])) {
        const metadata = await sock.groupMetadata(jid);
        const participant = participantFor(metadata, senderNorm);
        if (participant) {
          const verified = governance.verifiedIds(metadata, participant);
          const botIds = [sock.user?.id, sock.user?.lid].map(normalizarJidUsuario).filter(Boolean);
          if (participantRole(participant, metadata) === 'member' && !verified.some(id => botIds.includes(id)) &&
              await governance.has(jid, verified)) restriction = { verified, participant };
          // Metadata ambígua, falta de participante ou promoção nunca revogam automaticamente outro registro.
        }
      }
    } catch (error) { logError('router', error, 'Não foi possível consultar o mute persistente'); }
    if (restriction) {
      metrics.track?.blocked();
      const { verified } = restriction;
      const chaveTimer = 'mute:' + jid + ':' + (verified.find(id => id.endsWith('@lid')) || verified[0]);
      if (!global._muteTimers) global._muteTimers = new Map();
      if (!global._muteTimers.has(chaveTimer)) {
        const timer = setTimeout(async () => {
          const timers = global._muteTimers;
          if (timers?.get(chaveTimer) !== timer) return;
          let confirmed = false, attempted = false;
          try {
            const metadata = await sock.groupMetadata(jid);
            const participant = participantFor(metadata, senderNorm);
            if (!participant || participantRole(participant, metadata) !== 'member') return;
            const ids = governance.verifiedIds(metadata, participant);
            const botIds = [sock.user?.id, sock.user?.lid].map(normalizarJidUsuario).filter(Boolean);
            if (ids.some(id => botIds.includes(id)) || !governance.matchesIdentity(verified, ids) ||
                timers.get(chaveTimer) !== timer || !await governance.has(jid, ids)) return;
            const target = participant.id || senderJid;
            attempted = true;
            const response = await sock.groupParticipantsUpdate(jid, [target], 'remove');
            const { avaliarResultadoRemocao } = require('./handlers/grupo/moderacao/resultados');
            const { verifiedAliasesByTarget } = require('./utils/groups/participant-operation-result');
            confirmed = avaliarResultadoRemocao(response, [target], verifiedAliasesByTarget(metadata, [target]))[0]?.ok === true;
            if (!confirmed) throw new Error('O WhatsApp não confirmou a remoção.');
            await unmuteUser(jid, ids[0], ids).catch(error => logError('router', error, 'Remoção confirmada; limpeza do mute indisponível'));
          } catch (error) {
            logError('router', error, 'Falha ao verificar ou remover participante mutado');
            if (attempted && !confirmed) await enviarMensagemTico(sock, jid, {
              text: formatarCartaoTicoOrnamentado('⚠️ FALHA AO REMOVER PARTICIPANTE MUTADO', [
                'Não consegui confirmar a remoção de *' + author + '*. Verifique as permissões do Tico.',
              ]),
            }).catch(() => {});
          } finally {
            if (attempted) await governance.recordOutcome(jid, 'mute-removal', confirmed, verified).catch(error => logError('router', error, 'Auditoria de mute indisponível'));
            if (timers.get(chaveTimer) === timer) timers.delete(chaveTimer);
          }
        }, 20 * 1000);
        global._muteTimers.set(chaveTimer, timer);
        await enviarMensagemTico(sock, jid, {
          text: formatarCartaoTicoOrnamentado('🔇 PARTICIPANTE MUTADO', [
            author + ' está mutado! Será removido em *20 segundos* se a restrição continuar ativa.',
          ]),
        }).catch(() => {});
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
  )) {metrics.track?.blocked();return;}

  if (senderJid && mensagemContavel) {
    metrics.track?.counted();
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
    metrics.track?.handled(true);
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
  )) {metrics.track?.blocked();return;}

  // AFK só observa conversas ao vivo já aprovadas pelos filtros do grupo.
  if (isGroup && mensagemContavel && !isGroupPaymentEvent && !isGroupStatusMentionEvent &&
      !isGroupStatusPostEvent && !isAnyCmd(raw) && !interactivePlayCommand && !grupoAcessoLimitado) {
    await require('./services/tico-afk').handleAfk({sock,msg,content,upsertType:runtimeContext.upsertType});
  }

  // O mural guarda somente digest de textos elegíveis, nunca uma cópia do chat.
  if(isGroup&&cfgGrupo?.muralDestaquesAtivo&&mensagemContavel&&!isAnyCmd(raw)&&!isGroupPaymentEvent){
    require('./services/tico-community-board').communityBoard.capture(msg,cfgGrupo);
  }
  // Pontuação cosmética: somente mensagens elegíveis que passaram por todos os filtros.
  // Não altera os contadores centrais, carteira, XP ou classificação global.
  if(isGroup&&cfgGrupo?.temporadaAtivaId&&mensagemContavel&&!isAnyCmd(raw)&&!isGroupPaymentEvent){
    try{await require('./services/tico-season-service').seasons.record({group:jid,seasonId:cfgGrupo.temporadaAtivaId,actor:senderJid,time:msg.messageTimestamp,category:classificarCategoriaAtividade(content),text:textMsg,isCommand:false});}
    catch(error){logError('router',error,'Falha ao registrar participação sazonal');}
  }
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
  if (communityHandled) {metrics.track?.handled(true);return;}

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
  if (billingHandled) {metrics.track?.handled(true);return;}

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

  const interfaceOptions = { modoInterface: modoInterfaceAtual };
  const contextoComando = {
    upsertType: runtimeContext.upsertType,
    sock,
    msg,
    jid,
    caption,
    cmdWord,
    senderJid,
    senderAlternateJids,
    modoInterfaceAtual,
    content,
    cmd,
    jidType,
    isPrivate,
    author,
    botJid,
    identidadeContador,
    interfaceOptions,
    isGroup,
    interactivePlayCommand,
    imageMsg,
    videoMsg,
  };

  for (const dispatch of commandDispatchers) {
    if (await dispatch(contextoComando)) {metrics.track?.handled(true);return;}
  }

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
  if (await dispatchFootballCommand(commandDispatchContext)) {metrics.track?.handled();return;}
  if (await dispatchQuizCommand(commandDispatchContext)) {metrics.track?.handled();return;}
}

function bindDispatcher(dispatch, dependencies) {
  return context => dispatch(context, dependencies);
}

// A ordem é intencional. O primeiro domínio que tratar o comando encerra o fluxo.
const commandDispatchers = [
  bindDispatcher(dispatchMediaCommands, { matchPrefixCmd, extractPrefixArgs, alteradoresHandler, botPingHandler, matchCmd }),
  bindDispatcher(dispatchAtividadeCommands, {
    path,
    groupActivityCount,
    getPrefix,
    grupoHandler,
    atividadeSemanalHandler,
    contactNames,
    matchCmd,
  }),
  bindDispatcher(dispatchPerfilCommands, {
    msgCount,
    stickerCount,
    cmdCount,
    groupMsgCount,
    groupStickerCount,
    groupCmdCount,
    relacionamentos,
    getAlternateSenderJids,
    isPnJid,
    isLidJid,
    normalizarJid,
    extrairNumero,
    resolvePhoneAndJid,
    utilidadeHandler,
    authCodigoHandler,
    codigoSenhaHandler,
    contactNames,
    matchCmd,
    matchCmdStart,
  }),
  bindDispatcher(dispatchMenusCommands, {
    matchPrefixCmd,
    extractPrefixArgs,
    getPrefix,
    menuHandler,
    figurinhaHandler,
    diversaoHandler,
    pppHandler,
    grupoHandler,
    imagemHandler,
    utilidadeHandler,
    aniversarioHandler,
    matchCmd,
    matchCmdStart,
  }),
  bindDispatcher(dispatchGrupoCommands, {
    groupActivityCount,
    autoStickerGroups,
    contarCmd,
    saveData,
    matchPrefixCmd,
    extractPrefixArgs,
    getPrefix,
    grupoHandler,
    contactNames,
    matchCmd,
    matchCmdStart,
  }),
  bindDispatcher(dispatchEconomiaCommands, {
    getPrefix,
    diversaoHandler,
    handleRankGold,
    handleGive,
    handleEmprestimo,
    handlePayEmprestimo,
    handleDivida,
    contactNames,
    matchCmd,
    matchCmdStart,
  }),
  bindDispatcher(dispatchRepublicaMedievalCommands, {
    getPrefix,
    diversaoHandler,
    grupoHandler,
    medievalHandler,
    republicaHandler,
    matchCmd,
    matchCmdStart,
  }),
  bindDispatcher(dispatchPetsCommands, {
    extractPrefixArgs,
    getPrefix,
    resolveMessageIdentity,
    diversaoHandler,
    grupoHandler,
    contactNames,
    matchCmd,
    matchCmdStart,
  }),
  bindDispatcher(dispatchMercadoTrabalhoCommands, {
    getPrefix,
    diversaoHandler,
    trabalhoHandler,
    pescaHandler,
    contactNames,
    matchCmd,
    matchCmdStart,
  }),
  bindDispatcher(dispatchUtilidadesCommands, {
    extractPrefixArgs,
    getPrefix,
    diversaoHandler,
    grupoHandler,
    utilidadeHandler,
    downloadsHandler,
    contactNames,
    pendingMusic,
    matchCmd,
    matchCmdStart,
  }),
  bindDispatcher(dispatchFigurinhasCommands, {
    stickerCount,
    getPrefix,
    figurinhaHandler,
    gifHandler,
    renomearFigHandler,
    audioStickerHandler,
    matchCmd,
    matchCmdStart,
  }),
  bindDispatcher(dispatchRelacionamentosCommands, {
    relacionamentos,
    getPrefix,
    diversaoHandler,
    relacionamentoHandler,
    grupoHandler,
    aniversarioHandler,
    pinnedHandler,
    natalHandler,
    contactNames,
    pedidosPendentes,
    matchCmd,
    matchCmdStart,
  }),
  bindDispatcher(dispatchDiversaoCommands, { getPrefix, diversaoHandler, contactNames, matchCmd, matchCmdStart }),
];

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
