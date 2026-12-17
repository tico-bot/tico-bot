'use strict';

const {
  normalizarTextoParaDeteccaoLinks,
  extractMessageTextForLinkDetection,
  extrairGruposMencionadosExternos,
  hasNativeGroupInviteMessage,
} = require('./anti-link-message');
const { extrairDominiosDeLinks, todosLinksPermitidos, isGroupMigrationSpam, isPaymentMessageContent } = require('../../utils/links');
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
  getVerifiedGroupParticipant,
  sock,
  jid,
}) {
  if (!senderJid || typeof getVerifiedGroupParticipant !== 'function') return null;
  try {
    return await getVerifiedGroupParticipant(sock, jid, senderJid);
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
}) {
  if (!jid?.endsWith('@g.us')) return false;

  const comandosGestaoLinks = new Set([
    'permlink', 'rmpermlink', 'listlinkbranco', 'antilink', 'antilinkgp', 'gimage',
  ]);
  const comandoGestao = /^[!.,/#]/.test(caption) &&
    comandosGestaoLinks.has(caption.slice(1).trim().split(/\s+/)[0]?.toLowerCase());
  if (comandoGestao) return false;

  const mensagemPagamento = isPaymentMessageContent(content);
  const textoInterno = mensagemPagamento ? extractMessageTextForLinkDetection(content) : '';
  const textoDetectavel = normalizarTextoParaDeteccaoLinks(
    [caption, textoInterno].filter(Boolean).join(' '),
  );
  const dominios = extrairDominiosDeLinks(textoDetectavel);
  const conviteGrupoNativo = hasNativeGroupInviteMessage(content);
  const gruposMencionadosExternos = extrairGruposMencionadosExternos(content, jid);
  const linkConviteWhatsApp = contemLinkConviteWhatsApp(textoDetectavel);
  const spamMigracaoGrupo = dominios.length > 0 && isGroupMigrationSpam(textoDetectavel);
  const violacaoAntiLinkGp = conviteGrupoNativo ||
    gruposMencionadosExternos.length > 0 ||
    linkConviteWhatsApp ||
    spamMigracaoGrupo;

  if (!dominios.length && !violacaoAntiLinkGp) return false;

  const cfg = cfgGrupo || (typeof getCachedGrupoConfig === 'function'
    ? await getCachedGrupoConfig(jid)
    : null);
  const antiLinkAtivo = cfg?.antiLink === true;
  const antiLinkGpAtivo = cfg?.antiLinkGp == null
    ? antiLinkAtivo
    : cfg.antiLinkGp === true;

  if (!antiLinkAtivo && !antiLinkGpAtivo) return false;

  let ehAdmin = true;
  if (typeof isAdmin === 'function' && senderJid) {
    try {
      ehAdmin = await isAdmin(sock, jid, senderJid, senderAlternateJids);
    } catch {
      return false;
    }
  }
  if (ehAdmin) return false;

  // A identidade precisa existir na metadata atual do grupo antes de qualquer punição.
  // Se a consulta falhar ou não localizar exatamente um participante, liberamos a mensagem.
  const participanteVerificado = await resolverParticipante({
    senderJid,
    getVerifiedGroupParticipant,
    sock,
    jid,
  });
  if (!participanteVerificado) return false;
  const cargo = String(participanteVerificado.admin || '').toLowerCase();
  if (
    participanteVerificado.admin === true ||
    participanteVerificado.isAdmin === true ||
    cargo === 'admin' ||
    cargo === 'superadmin'
  ) return false;

  if (violacaoAntiLinkGp && antiLinkGpAtivo) {
    const mode = normalizeModerationMode(cfg?.antiLinkGpMode, 'ban');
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

  if (!antiLinkAtivo || !dominios.length) return false;

  // Convites de grupos pertencem ao !antilinkgp. Se esse filtro estiver desligado,
  // esses endereços não são reclassificados como links comuns pelo Anti-Link.
  const textoSemConvites = removerLinksDeGrupoDaAnalise(
    textoDetectavel,
    spamMigracaoGrupo,
  );
  const dominiosComuns = extrairDominiosDeLinks(textoSemConvites);
  if (!dominiosComuns.length) return false;

  const linksPermitidos = [
    ...(Array.isArray(cfg?.linksPermitidos) ? cfg.linksPermitidos : []),
    'tiktok.com',
    'instagram.com',
    'ngl.link',
  ];
  const linkBloqueado = isTikTokShopOrInviteLink(textoSemConvites) ||
    isInstagramShopOrInviteLink(textoSemConvites) ||
    !todosLinksPermitidos(textoSemConvites, linksPermitidos);

  if (!linkBloqueado) return false;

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
