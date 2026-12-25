'use strict';

const {
  normalizarTextoParaDeteccaoLinks,
  extractMessageTextForLinkDetection,
  getPaymentLinkMetadataDiagnostics,
  extrairGruposMencionadosExternos,
  hasNativeGroupInviteMessage,
} = require('./anti-link-message');
const { extrairDominiosDeLinks, todosLinksPermitidos, isGroupMigrationSpam, isPaymentMessageContent } = require('../../utils/links');
const { matchCmd } = require('../../utils/prefixos');
const {
  normalizeModerationMode,
  applyModerationConsequence,
} = require('./moderation-consequence');

function contemLinkConviteWhatsApp(texto) {
  return /(?:chat\.whatsapp\.com\/|whatsapp\.com\/channel\/)/i.test(String(texto || ''));
}

function removerLinksDeGrupoDaAnalise(texto, incluirTelegram = false) {
  let resultado = String(texto || '')
    .replace(/(?:https?:\/\/)?(?:www\.)?chat\.whatsapp\.com\/[^\s<>()]+/gi, ' ')
    .replace(/(?:https?:\/\/)?(?:www\.)?whatsapp\.com\/channel\/[^\s<>()]+/gi, ' ');

  if (incluirTelegram) {
    resultado = resultado.replace(
      /(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\/[^\s<>()]+/gi,
      ' ',
    );
  }
  return resultado;
}

async function resolverParticipante({
  senderJid,
  senderAlternateJids = [],
  getVerifiedGroupParticipant,
  sock,
  jid,
}) {
  if (!senderJid || typeof getVerifiedGroupParticipant !== 'function') return null;
  try {
    return await getVerifiedGroupParticipant(sock, jid, senderJid, senderAlternateJids);
  } catch {
    return null;
  }
}

async function aplicarConsequencia({
  sock,
  msg,
  jid,
  senderJid,
  alternateJids,
  mode,
  filterTitle,
  reason,
  participant = null,
  resolveDisplayName,
  contactNames,
  avisarFalha,
}) {
  const normalizedMode = normalizeModerationMode(mode);
  const participantJid = participant?.id || null;
  const mentionJid = participantJid || senderJid || null;
  const nome = mentionJid && typeof resolveDisplayName === 'function'
    ? await resolveDisplayName(mentionJid, sock, contactNames, {
        candidateJids: alternateJids,
        preferredName: participant?.notify || participant?.name,
        fallback: 'participante',
      }).catch(() => 'participante')
    : 'participante';
  const mention = mentionJid ? [mentionJid] : [];

  const result = await applyModerationConsequence({
    sock,
    msg,
    jid,
    mode: normalizedMode,
    participantJid,
    warningText: normalizedMode === 'adv_del'
      ? '🚫 A mensagem foi removida pelo ' + filterTitle + '. ' +
        '@' + (mentionJid ? mentionJid.split('@')[0].split(':')[0] : nome) +
        ' recebeu uma advertência automática.' +
        (reason ? '\nMotivo: ' + reason + '.' : '')
      : '⚠️ @' + (mentionJid ? mentionJid.split('@')[0].split(':')[0] : nome) +
        ' recebeu uma advertência automática do *' + filterTitle + '*.' +
        (reason ? '\nMotivo: ' + reason + '.' : ''),
    mentions: mention,
    failureLabel: filterTitle,
  });

  if (normalizedMode === 'ban' && result.removed) {
    const tag = participantJid
      ? '@' + participantJid.split('@')[0].split(':')[0]
      : nome;
    const texto = result.deleted
      ? '🚫 ' + tag + ' foi removido do grupo pelo ' + filterTitle + '. A mensagem também foi apagada.'
      : '🚫 ' + tag + ' foi removido do grupo pelo ' + filterTitle + ', mas não consegui apagar a mensagem.';
    await sock.sendMessage(jid, {
      text: texto,
      ...(mention.length ? { mentions: mention } : {}),
    }, { quoted: msg }).catch(error => {
      console.warn('[AntiLink] Não consegui informar a consequência aplicada:', error?.message || error);
    });
  } else if (normalizedMode === 'ban' && !result.removed && typeof avisarFalha === 'function') {
    await avisarFalha(sock, jid, participantJid || senderJid);
  }
  return result;
}

async function processAntiLinkMessage({
  sock,
  msg,
  content,
  jid,
  caption,
  senderJid,
  senderAlternateJids = [],
  cfgGrupo = null,
  getCachedGrupoConfig,
  isAdmin,
  getVerifiedGroupParticipant,
  resolveDisplayName,
  contactNames = {},
  isTikTokShopOrInviteLink = () => false,
  isInstagramShopOrInviteLink = () => false,
  avisarFalha,
  deferConsequences = false,
}) {
  if (!jid?.endsWith('@g.us')) return false;

  const comandosGestaoLinks = [
    'permlink', 'rmpermlink', 'listlinkbranco', 'antilink', 'antilinkgp', 'gimage',
  ];
  // O parser central reconhece os prefixos padrão e o prefixo personalizado do grupo.
  if (comandosGestaoLinks.some(comando => matchCmd(caption, comando, jid))) return false;

  const mensagemPagamento = isPaymentMessageContent(content);
  // Analisa campos textuais estruturados de qualquer tipo de mensagem, não apenas
  // pagamentos. O extrator ignora mídia binária, thumbnails e mensagens citadas.
  const textoInterno = extractMessageTextForLinkDetection(content);
  const textoDetectavel = normalizarTextoParaDeteccaoLinks(
    [caption, textoInterno].filter(Boolean).join(' '),
  );
  const dominios = extrairDominiosDeLinks(textoDetectavel);
  const conviteGrupoNativo = hasNativeGroupInviteMessage(content, jid);
  const gruposMencionadosExternos = extrairGruposMencionadosExternos(content, jid);
  const linkConviteWhatsApp = contemLinkConviteWhatsApp(textoDetectavel);
  const spamMigracaoGrupo = dominios.length > 0 && isGroupMigrationSpam(textoDetectavel);
  const violacaoAntiLinkGp = conviteGrupoNativo ||
    gruposMencionadosExternos.length > 0 ||
    linkConviteWhatsApp ||
    spamMigracaoGrupo;

  // Diagnóstico opcional e sanitizado: não regista links, texto, valores,
  // tokens, JIDs, IDs de mensagem ou identificadores de participantes.
  const paymentDiagnosticsEnabled =
    String(process.env.TICO_ANTILINK_PAYMENT_DIAGNOSTICS || '').toLowerCase() === 'true';
  const paymentMetadataDiagnostics = getPaymentLinkMetadataDiagnostics(content);
  const hasPaymentDiagnosticContext = mensagemPagamento ||
    paymentMetadataDiagnostics.hasPaymentLinkMetadata ||
    paymentMetadataDiagnostics.hasPaymentExtendedMetadata;
  const jidDomain = value => {
    if (typeof value !== 'string' || !value.includes('@')) return 'unknown';
    const domain = value.split('@').pop().toLowerCase();
    return ['s.whatsapp.net', 'lid'].includes(domain) ? domain : 'other';
  };
  const registrarDiagnosticoPagamento = (stage, details = {}) => {
    if (!paymentDiagnosticsEnabled || !hasPaymentDiagnosticContext) return;
    console.info('[AntiLink][payment-diagnostic]', JSON.stringify({
      stage,
      messageTypes: Object.keys(content || {}).filter(type =>
        type.endsWith('Message') || type === 'conversation'
      ),
      isPaymentMessage: mensagemPagamento,
      detectedDomainCount: dominios.length,
      detectedGroupInvite: linkConviteWhatsApp || conviteGrupoNativo || gruposMencionadosExternos.length > 0,
      senderDomain: jidDomain(senderJid),
      alternateSenderDomains: [...new Set(senderAlternateJids.map(jidDomain))].sort(),
      metadata: paymentMetadataDiagnostics,
      ...details,
    }));
  };
  registrarDiagnosticoPagamento('received_by_anti_link');

  if (!dominios.length && !violacaoAntiLinkGp) {
    registrarDiagnosticoPagamento('ignored_no_detectable_link');
    return false;
  }

  const cfg = cfgGrupo || (typeof getCachedGrupoConfig === 'function'
    ? await getCachedGrupoConfig(jid)
    : null);
  const antiLinkAtivo = cfg?.antiLink === true;
  const antiLinkGpAtivo = cfg?.antiLinkGp == null
    ? antiLinkAtivo
    : cfg.antiLinkGp === true;

  if (!antiLinkAtivo && !antiLinkGpAtivo) {
    registrarDiagnosticoPagamento('skipped_filters_disabled');
    return false;
  }
  registrarDiagnosticoPagamento('filters_enabled', {
    antiLinkEnabled: antiLinkAtivo,
    antiLinkGroupsEnabled: antiLinkGpAtivo,
  });

  let ehAdmin = true;
  if (typeof isAdmin === 'function' && senderJid) {
    try {
      ehAdmin = await isAdmin(sock, jid, senderJid, senderAlternateJids);
    } catch {
      registrarDiagnosticoPagamento('admin_check_failed');
      return false;
    }
  }
  if (ehAdmin) {
    registrarDiagnosticoPagamento('skipped_group_admin');
    return false;
  }

  // A identidade precisa existir na metadata atual do grupo antes de qualquer punição.
  // PN/LID alternativos só são aceites se convergirem para o mesmo registo do grupo.
  const participanteVerificado = await resolverParticipante({
    senderJid,
    senderAlternateJids,
    getVerifiedGroupParticipant,
    sock,
    jid,
  });
  if (!participanteVerificado) {
    registrarDiagnosticoPagamento('skipped_identity_unverified', {
      alternateIdentityCount: senderAlternateJids.length,
    });
    return false;
  }
  const cargo = String(participanteVerificado.admin || '').toLowerCase();
  const participanteEhAdmin = participanteVerificado.admin === true ||
    participanteVerificado.isAdmin === true ||
    cargo === 'admin' ||
    cargo === 'superadmin';
  registrarDiagnosticoPagamento('identity_verified', {
    participantDomain: jidDomain(participanteVerificado.id),
    participantRole: participanteEhAdmin ? 'admin' : 'member',
    alternateIdentityCount: senderAlternateJids.length,
  });
  if (participanteEhAdmin) {
    registrarDiagnosticoPagamento('skipped_verified_admin');
    return false;
  }

  const deferredRequests = [];

  if (violacaoAntiLinkGp && antiLinkGpAtivo) {
    const mode = normalizeModerationMode(cfg?.antiLinkGpMode, 'ban');
    if (deferConsequences) {
      deferredRequests.push({
        handled: true,
        source: 'anti-link',
        mode,
        filterTitle: 'Anti-Link de Grupos',
        reason: conviteGrupoNativo
          ? 'convite nativo de outro grupo'
          : gruposMencionadosExternos.length
            ? 'refer?ncia clic?vel a outro grupo'
            : 'divulga??o de convite ou migra??o de grupo',
        participant: participanteVerificado,
        participantJid: participanteVerificado.id,
        avisarFalha,
      });
    } else {
      await aplicarConsequencia({
        sock,
        msg,
        jid,
        senderJid,
        alternateJids: senderAlternateJids,
        mode,
        filterTitle: 'Anti-Link de Grupos',
        reason: conviteGrupoNativo
          ? 'convite nativo de outro grupo'
        : gruposMencionadosExternos.length
          ? 'referência clicável a outro grupo'
          : 'divulgação de convite ou migração de grupo',
        participant: participanteVerificado,
        resolveDisplayName,
        contactNames,
        avisarFalha,
      });
      return true;
    }
  }

  if (!antiLinkAtivo || !dominios.length) return deferredRequests.length ? deferredRequests : false;

  // Convites de grupos pertencem ao !antilinkgp. Se esse filtro estiver desligado,
  // esses endereços não são reclassificados como links comuns pelo Anti-Link.
  const textoSemConvites = removerLinksDeGrupoDaAnalise(
    textoDetectavel,
    spamMigracaoGrupo,
  );
  const dominiosComuns = extrairDominiosDeLinks(textoSemConvites);
  if (!dominiosComuns.length) return deferredRequests.length ? deferredRequests : false;

  const linksPermitidos = [
    ...(Array.isArray(cfg?.linksPermitidos) ? cfg.linksPermitidos : []),
    'tiktok.com',
    'instagram.com',
    'ngl.link',
  ];
  const linkBloqueado = isTikTokShopOrInviteLink(textoSemConvites) ||
    isInstagramShopOrInviteLink(textoSemConvites) ||
    !todosLinksPermitidos(textoSemConvites, linksPermitidos);

  if (!linkBloqueado) return deferredRequests.length ? deferredRequests : false;

  const reason = mensagemPagamento
    ? 'link n?o autorizado em mensagem de pagamento'
    : 'link fora da lista branca';
  const mode = normalizeModerationMode(cfg?.antiLinkMode);
  if (deferConsequences) {
    deferredRequests.push({
      handled: true,
      source: 'anti-link',
      mode,
      filterTitle: 'Anti-Link',
      reason,
      participant: participanteVerificado,
      participantJid: participanteVerificado.id,
      avisarFalha,
    });
    return deferredRequests;
  }

  await aplicarConsequencia({
    sock,
    msg,
    jid,
    senderJid,
    alternateJids: senderAlternateJids,
    mode: cfg?.antiLinkMode,
    filterTitle: 'Anti-Link',
    reason: mensagemPagamento
      ? 'link não autorizado em mensagem de pagamento'
      : 'link fora da lista branca',
    participant: participanteVerificado,
    resolveDisplayName,
    contactNames,
    avisarFalha,
  });
  return true;
}

module.exports = {
  contemLinkConviteWhatsApp,
  removerLinksDeGrupoDaAnalise,
  processAntiLinkMessage,
};
