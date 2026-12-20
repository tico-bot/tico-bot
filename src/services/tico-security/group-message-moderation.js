'use strict';

const {
  combineModerationModes,
  applyModerationConsequence,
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

  const result = await applyModerationConsequence({
    sock,
    msg,
    jid,
    mode,
    participantJid,
    warningText,
    mentions,
    failureLabel: reason,
    groupStatus: violations.some(request => request.groupStatus === true),
  });

  if (mode !== 'ban') return { handled: true, mode, titles, result };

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
    await sock.sendMessage(jid, { text, mentions }, { quoted: msg }).catch(error => {
      console.warn('[GroupModeration] Não consegui informar a remoção:', error?.message || error);
    });
  } else {
    const failureHandler = violations.find(request =>
      typeof request.avisarFalha === 'function'
    )?.avisarFalha;

    if (failureHandler) {
      await failureHandler(sock, jid, participantJid);
    } else {
      const text = '⚠️ Violação de *' + reason + '* por ' + participantTag +
        '. O WhatsApp não confirmou a remoção. ' +
        (result.deleted ? 'Mensagem apagada.' : 'Não foi possível apagar a mensagem.');
      await sock.sendMessage(jid, { text, mentions }, { quoted: msg }).catch(error => {
        console.warn('[GroupModeration] Não consegui informar a falha de remoção:', error?.message || error);
      });
    }
  }

  return { handled: true, mode, titles, result };
}

module.exports = {
  collectFilterTitles,
  collectAntiLinkReasons,
  applyCombinedModerationConsequences,
};
