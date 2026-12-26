'use strict';

const {
  combineModerationModes,
  applyModerationConsequence,
  sendModerationNotification,
} = require('./moderation-consequence');

function collectFilterTitles(requests) {
  const titles = new Set();
  for (const request of requests) {
    const values = [
      ...(Array.isArray(request?.titles) ? request.titles : []),
      request?.filterTitle,
    ];
    for (const value of values) {
      const title = String(value || '').trim();
      if (title) titles.add(title);
    }
  }
  return [...titles];
}

function collectAntiLinkReasons(requests) {
  return [...new Set(requests
    .filter(request => request?.source === 'anti-link')
    .map(request => String(request.reason || '').trim())
    .filter(Boolean))];
}

/**
 * Executa as violações de uma mensagem em conjunto: um único banimento,
 * uma exclusão e/ou uma advertência, mesmo quando vários filtros coincidem.
 */
async function applyCombinedModerationConsequences({
  sock,
  msg,
  jid,
  requests = [],
  resolveDisplayName,
  contactNames = {},
  senderAlternateJids = [],
}) {
  const violations = requests.filter(request => request?.handled === true);
  if (!violations.length) return false;

  const participantJids = [...new Set(violations
    .map(request => request.participantJid || request.participant?.id)
    .filter(Boolean))];

  if (participantJids.length !== 1) {
    console.warn(
      '[GroupModeration] Consequências suspensas: identidade validada ausente ou divergente entre filtros.',
    );
    return { handled: true, skipped: true };
  }

  const participantJid = participantJids[0];
  const participant = violations.find(request =>
    (request.participantJid || request.participant?.id) === participantJid
  )?.participant || null;
  const mode = combineModerationModes(violations.map(request => request.mode));
  if (!mode) return false;

  const titles = collectFilterTitles(violations);
  const reason = titles.length ? titles.join(', ') : 'regras de moderação';
  const antiLinkReasons = collectAntiLinkReasons(violations);
  const reasonDetails = antiLinkReasons.length
    ? '\nMotivo: ' + antiLinkReasons.join('; ') + '.'
    : '';
  const participantTag = '@' + participantJid.split('@')[0].split(':')[0];
  const mentions = [participantJid];
  const singleAntiLink = violations.length === 1 && violations[0].source === 'anti-link';

  const warningText = mode === 'adv_del' && singleAntiLink
    ? '🚫 A mensagem foi removida pelo ' + reason + '. ' + participantTag +
      ' recebeu uma advertência automática.' + reasonDetails
    : mode === 'adv_del'
      ? '🚫 *REGRAS VIOLADAS:* ' + reason + '. A mensagem de ' + participantTag +
        ' foi apagada. Advertência automática.' + reasonDetails
      : singleAntiLink
        ? '⚠️ ' + participantTag + ' recebeu uma advertência automática do *' + reason + '*.' +
          reasonDetails
        : '⚠️ *ADVERTÊNCIA:* ' + participantTag +
          '. Conteúdo proibido: *' + reason + '*.' + reasonDetails;

  const antiLinkRequest = violations.find(request =>
    request?.source === 'anti-link' && request?.auditContext
  ) || violations.find(request => request?.auditContext) || null;
  const antiLinkAudit = antiLinkRequest?.antiLinkAudit || null;
  const auditContext = antiLinkRequest?.auditContext || null;
  const filterSources = violations.flatMap(request => [
    ...(Array.isArray(request.filterSources) ? request.filterSources : []),
    request.source,
  ]).filter(Boolean);

  const result = await applyModerationConsequence({
    sock,
    msg,
    jid,
    mode,
    participantJid,
    participantAlternateJids: participant?.verifiedIdentity?.participantJids || [],
    warningText,
    mentions,
    failureLabel: reason,
    groupStatus: violations.some(request => request.groupStatus === true),
    banOnDeleteFailure: violations.some(request =>
      request.source === 'anti-link' && request.banOnDeleteFailure === true
    ),
    antiLinkAudit,
    auditContext,
    filterSources,
  });

  const banAttempted = mode === 'ban' || result.banFallbackAttempted === true;
  if (!banAttempted) return { handled: true, mode, titles, result };

  let displayName = participantTag;
  if (typeof resolveDisplayName === 'function') {
    try {
      displayName = await resolveDisplayName(participantJid, sock, contactNames, {
        candidateJids: senderAlternateJids,
        preferredName: participant?.notify || participant?.name,
        fallback: participantTag,
      }) || participantTag;
    } catch {
      displayName = participantTag;
    }
  }

  if (result.removed) {
    const text = result.deleted
      ? '🚫 ' + displayName + ' foi removido do grupo pelo *' + reason +
        '*. A mensagem também foi apagada.'
      : '🚫 ' + displayName + ' foi removido do grupo pelo *' + reason +
        '*, mas não consegui apagar a mensagem.';
    const notification = await sendModerationNotification({
      send: () => sock.sendMessage(jid, { text, mentions }, { quoted: msg }),
      antiLinkAudit,
      auditContext,
      mode,
      filterSources,
      participantJid,
      reason: 'notificacao-de-remocao-confirmada',
    });
    if (!notification.sent) {
      console.warn('[GroupModeration] Não consegui informar a remoção:', notification.error?.message || notification.error);
    }
  } else {
    const failureHandler = violations.find(request =>
      typeof request.avisarFalha === 'function'
    )?.avisarFalha;

    if (failureHandler) {
      const notification = await sendModerationNotification({
        send: () => failureHandler(sock, jid, participantJid),
        antiLinkAudit,
        auditContext,
        mode,
        filterSources,
        participantJid,
        reason: 'notificacao-de-falha-na-remocao',
      });
      if (!notification.sent) {
        console.warn('[GroupModeration] Não consegui informar a falha de remoção:', notification.error?.message || notification.error);
      }
    } else {
      const text = '⚠️ Violação de *' + reason + '* por ' + participantTag +
        '. O WhatsApp não confirmou a remoção. ' +
        (result.deleted ? 'Mensagem apagada.' : 'Não foi possível apagar a mensagem.');
      const notification = await sendModerationNotification({
        send: () => sock.sendMessage(jid, { text, mentions }, { quoted: msg }),
        antiLinkAudit,
        auditContext,
        mode,
        filterSources,
        participantJid,
        reason: 'notificacao-de-remocao-nao-confirmada',
      });
      if (!notification.sent) {
        console.warn('[GroupModeration] Não consegui informar a falha de remoção:', notification.error?.message || notification.error);
      }
    }
  }

  return { handled: true, mode, titles, result };
}

module.exports = {
  collectFilterTitles,
  collectAntiLinkReasons,
  applyCombinedModerationConsequences,
};
