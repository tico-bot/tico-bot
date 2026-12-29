'use strict';

const { normalizarJidUsuario, getParticipantJids, getAlternateSenderJids } = require('../../../utils/identity');

const { isAdmin, resolveTargetJid, getVerifiedGroupParticipant } = require('../helpers');

const { getGroupCommandPermissionStatus, getModeratorRoleStatusForJids } = require('../../../services/tico-group-moderators');
const { registrarAuditoriaModerador } = require('../../../services/tico-group-moderator-audit');
const { enviarMensagemSemCartao } = require('../../diversao/tico-ui');
const { formatarCartaoTicoOrnamentado, compactarCabecalhoCartaoTico } = require('../../../utils/mensagens');
const { enviarMensagemTico } = require('../../../services/tico-messages');

function getContextTargetJids(content) {
  const context = content?.extendedTextMessage?.contextInfo;
  return [...(context?.mentionedJid || []), context?.participant]
    .filter(value => typeof value === 'string' && value.trim());
}

function getSenderIdentity(msg) {
  const rawSender = msg?.key?.participant || msg?.key?.remoteJid;
  const senderJids = [...new Set([rawSender, ...getAlternateSenderJids(msg)]
    .filter(Boolean)
    .map(jid => normalizarJidUsuario(jid) || jid))];
  const senderBases = new Set(senderJids.map(normalizarJidUsuario).filter(Boolean));
  return { senderJids, senderBases };
}

function participanteEhAdministrador(participant) {
  const cargo = String(participant?.admin || '').toLowerCase();
  return participant?.admin === true || participant?.isAdmin === true ||
    cargo === 'admin' || cargo === 'superadmin';
}

async function resolverAlvoModeracao(sock, msg, content, jid, options = {}) {
  const senderJid = msg?.key?.participant || msg?.key?.remoteJid;
  const senderAlternateJids = getAlternateSenderJids(msg);
  const actorIsAdmin = await isAdmin(sock, jid, senderJid, senderAlternateJids).catch(() => false);

  let contentForResolution = content;
  if (options.quotedOnly === true) {
    const quotedContext = content?.extendedTextMessage?.contextInfo
      || msg?.message?.extendedTextMessage?.contextInfo
      || null;
    contentForResolution = quotedContext
      ? { extendedTextMessage: { contextInfo: { ...quotedContext, mentionedJid: [] } } }
      : {};
  }

  const targetJid = await resolveTargetJid(
    sock,
    msg,
    contentForResolution,
    jid,
    actorIsAdmin ? {} : { resolveStoredLidMapping: false },
  );

  if (!targetJid) return { status: 'missing', actorIsAdmin };
  const { participantRole, participantFor } = require('../../../services/tico-group-panel-access');
  const { verifiedIds, hasCustomRole } = require('../../../services/tico-group-governance');
  const botIds = [options.botJid, sock.user?.id, sock.user?.lid].flat().map(normalizarJidUsuario).filter(Boolean);
  if (botIds.includes(normalizarJidUsuario(targetJid))) return { status: 'bot', actorIsAdmin, targetJid };
  if (actorIsAdmin && !options.protectElevated) return { status: 'ok', actorIsAdmin, targetJid, participant: null };

  let participant, identifiers;
  try {
    // Para punir, a metadata atual é obrigatória; não use cache stale-on-error.
    const metadata = await sock.groupMetadata(jid);
    participant = participantFor(metadata, targetJid);
    if (!participant) return { status: 'unverified', actorIsAdmin, targetJid };
    identifiers = verifiedIds(metadata, participant);
    if (identifiers.some(id => botIds.includes(id))) return { status: 'bot', actorIsAdmin, targetJid, participant, identifiers };
    if (participantRole(participant, metadata) !== 'member' || participanteEhAdministrador(participant)) {
      return { status: 'admin', actorIsAdmin, targetJid, participant, identifiers };
    }
    if (actorIsAdmin) return { status: 'ok', actorIsAdmin, targetJid, participant, identifiers };
    if (await hasCustomRole(jid, identifiers)) return { status: 'moderator', actorIsAdmin, targetJid, participant, identifiers };
  } catch {
    return { status: 'unverified', actorIsAdmin, targetJid };
  }
  const moderatorRoleStatus = await getModeratorRoleStatusForJids(jid, identifiers, sock);
  if (moderatorRoleStatus === 'active') {
    return { status: 'moderator', actorIsAdmin, targetJid, participant, identifiers };
  }
  if (moderatorRoleStatus === 'ambiguous' || moderatorRoleStatus === 'unverified') {
    return { status: 'unverified', actorIsAdmin, targetJid, participant, identifiers };
  }

  const canonicalJid = identifiers.find(value => value.endsWith('@s.whatsapp.net'))
    || normalizarJidUsuario(participant.id)
    || identifiers[0]
    || targetJid;
  return {
    status: 'ok',
    actorIsAdmin,
    targetJid: canonicalJid,
    participant,
    identifiers,
  };
}

async function informarAlvoModeracaoBloqueado(sock, msg, jid, result, usarFormatadorGeral = false) {
  const enviarCartao = usarFormatadorGeral ? enviarCartaoModeracaoGeral : enviarCartaoModeracao;
  if (result?.status === 'bot') {
    await enviarCartao(sock, jid, msg, '🤖 BOT PROTEGIDO', ['Não é possível silenciar o próprio Tico.']);
    return;
  }
  if (result?.status === 'admin') {
    await enviarCartao(sock, jid, msg, '🛡️ ADMINISTRADOR PROTEGIDO', [
      'Moderadores do Tico não podem moderar administradores do grupo.',
    ]);
    return;
  }
  if (result?.status === 'moderator') {
    await enviarCartao(sock, jid, msg, '🔰 MODERADOR PROTEGIDO', [
      'Moderadores do Tico não podem moderar outros moderadores nem a si próprios.',
    ]);
    return;
  }
  await enviarCartao(sock, jid, msg, '⚠️ ALVO NÃO CONFIRMADO', [
    'Não consegui confirmar esse participante na metadata actual do grupo.',
    'A acção foi cancelada para evitar moderar a pessoa errada.',
  ]);
}

// ═══════════════════════════════════════════════════════════════
// ─── !reportar ─────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

function formatarCartaoModeracao(titulo, linhas = []) {
  return formatarCartaoTicoOrnamentado(titulo, linhas);
}

function formatarCartaoModeracaoCompacto(titulo, linhas = []) {
  return compactarCabecalhoCartaoTico(formatarCartaoTicoOrnamentado(titulo, linhas));
}

async function enviarCartaoModeracaoGeral(sock, jid, msg, titulo, linhas = [], metadados = {}) {
  // Mantém sempre o cartão oficial, mesmo quando o corpo é curto e o
  // formatador geral escolheria um feedback de uma só linha.
  const texto = formatarCartaoModeracao(titulo, linhas);
  await enviarMensagemTico(sock, jid, { ...metadados, text: texto }, msg ? { quoted: msg } : {});
  return texto;
}

async function enviarCartaoModeracao(sock, jid, msg, titulo, linhas = [], metadados = {}) {
  const texto = formatarCartaoModeracaoCompacto(titulo, linhas);
  const payload = { ...metadados, text: texto };
  await enviarMensagemSemCartao(sock, jid, payload, msg ? { quoted: msg } : {});
  return texto;
}

async function checkAdminModeracao(sock, msg, jid, comando, operation = 'individual', content = null, usarFormatadorGeral = false) {
  const remetente = msg?.key?.participant || msg?.key?.remoteJid;
  const alternateJids = getAlternateSenderJids(msg);
  const permissionStatus = await getGroupCommandPermissionStatus({
    sock,
    groupJid: jid,
    userJid: remetente,
    alternateJids,
    command: comando,
    operation,
  });
  const administradorReal = permissionStatus.isAdmin;
  const moderadorTico = permissionStatus.isModerator;
  const permitido = permissionStatus.allowed;

  // Regista apenas utilizações feitas por moderadores Tico, sem transformar
  // esta verificação numa autorização para administradores do WhatsApp.
  if (moderadorTico) {
    await registrarAuditoriaModerador({
      evento: 'permissao-utilizada',
      grupoJid: jid,
      atorJid: remetente,
      papelAtor: 'moderador',
      alvoJids: getContextTargetJids(content || msg?.message || {}),
      comando,
      operacao: operation,
      resultado: permitido ? 'autorizada' : 'negada',
      motivo: permitido
        ? 'permissao-do-cargo-validada'
        : operation === 'mass'
          ? 'operacao-em-massa-exclusiva-de-administradores'
          : 'comando-ou-operacao-fora-da-matriz-de-permissoes',
    });
  }

  if (permitido) return true;

  const somenteAdmin = operation === 'mass';
  const enviarCartao = usarFormatadorGeral ? enviarCartaoModeracaoGeral : enviarCartaoModeracao;
  await enviarCartao(sock, jid, msg, '🔒 ACESSO RESTRITO', [
    somenteAdmin
      ? 'Operações em massa continuam exclusivas dos administradores.'
      : `Apenas administradores ou moderadores autorizados podem usar ${comando}.`,
  ]);
  return false;
}

async function registrarResultadoModeracao(
  sock,
  msg,
  jid,
  comando,
  operation,
  resultado,
  motivo,
  alvoJids = [],
  content = null,
) {
  const atorJid = msg?.key?.participant || msg?.key?.remoteJid;
  if (!atorJid) return false;

  const alternateJids = getAlternateSenderJids(msg);
  const permissionStatus = await getGroupCommandPermissionStatus({
    sock,
    groupJid: jid,
    userJid: atorJid,
    alternateJids,
    command: comando,
    operation,
  });
  if (comando === 'ban' && permissionStatus.allowed && ['sucesso', 'falha'].includes(resultado)) {
    await require('../../../services/tico-group-governance').recordOutcome(jid, 'ban', resultado === 'sucesso',
      Array.isArray(alvoJids) ? alvoJids : [alvoJids], { actor: atorJid, reason: motivo }).catch(error =>
      console.warn('[Moderação] Histórico indisponível:', error.message));
  }
  if (!permissionStatus.isModerator) return false;

  return registrarAuditoriaModerador({
    evento: 'permissao-utilizada',
    grupoJid: jid,
    atorJid,
    papelAtor: 'moderador',
    fase: 'execucao',
    alvoJids: [
      ...getContextTargetJids(content || msg?.message || {}),
      ...(Array.isArray(alvoJids) ? alvoJids : [alvoJids]),
    ],
    comando,
    operacao: operation,
    resultado,
    motivo,
  });
}

async function enviarAjudaModeracao(sock, msg, jid, opcoes, tituloCartao) {
  const {
    comando,
    prefixo = '!',
    descricao = '',
    formato = '',
    exemplos = [],
    observacoes = [],
    relacionados = [],
    cabecalhoCompacto = false,
    formatacaoGeral = false,
  } = opcoes;
  const linhas = [];

  if (descricao) linhas.push(descricao);
  linhas.push('', '*COMO USAR*');
  if (formato) linhas.push(prefixo + comando + ' ' + formato);
  if (exemplos.length) {
    linhas.push('', '*EXEMPLOS*');
    for (const exemplo of exemplos) {
      linhas.push(String(exemplo).startsWith(prefixo) ? exemplo : prefixo + comando + ' ' + exemplo);
    }
  }
  if (observacoes.length) linhas.push('', '*OBSERVAÇÕES*', ...observacoes);
  if (relacionados.length) linhas.push('', '*COMANDOS RELACIONADOS*', ...relacionados);

  if (formatacaoGeral) {
    return enviarCartaoModeracaoGeral(sock, jid, msg, tituloCartao, linhas);
  }

  const texto = cabecalhoCompacto
    ? formatarCartaoModeracaoCompacto(tituloCartao, linhas)
    : formatarCartaoModeracao(tituloCartao, linhas);
  // Os cartões de moderação com identidade própria não passam pelo formatador global.
  await enviarMensagemSemCartao(sock, jid, { text: texto }, msg ? { quoted: msg } : {});
  return texto;
}

module.exports = {
  getContextTargetJids,
  getSenderIdentity,
  resolverAlvoModeracao,
  informarAlvoModeracaoBloqueado,
  formatarCartaoModeracao,
  formatarCartaoModeracaoCompacto,
  enviarCartaoModeracaoGeral,
  enviarCartaoModeracao,
  checkAdminModeracao,
  registrarResultadoModeracao,
  enviarAjudaModeracao,
};
