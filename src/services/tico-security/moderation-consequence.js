'use strict';

const MODES = Object.freeze(['del', 'adv', 'ban', 'adv_del']);

const MODE_ALIASES = new Map([
  ['del', 'del'],
  ['delete', 'del'],
  ['apagar', 'del'],
  ['adv', 'adv'],
  ['advertir', 'adv'],
  ['ban', 'ban'],
  ['banir', 'ban'],
  ['adv del', 'adv_del'],
  ['del adv', 'adv_del'],
  ['adv_del', 'adv_del'],
  ['advertir apagar', 'adv_del'],
  ['apagar advertir', 'adv_del'],
]);

function normalizarArgumentoModo(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
}

function normalizeModerationMode(value, fallback = 'adv_del') {
  const mode = MODE_ALIASES.get(normalizarArgumentoModo(value));
  return mode || (MODES.includes(fallback) ? fallback : 'adv_del');
}


/**
 * Une os modos de v?rios filtros numa ?nica consequ?ncia para a mesma mensagem.
 * Banimento prevalece; advert?ncia e exclus?o s?o combinadas sem duplica??o.
 */
function combineModerationModes(modes = []) {
  const actions = { delete: false, warn: false, ban: false };
  for (const rawMode of modes) {
    const mode = normalizeModerationMode(rawMode);
    if (mode === 'ban') actions.ban = true;
    else if (mode === 'del') actions.delete = true;
    else if (mode === 'adv') actions.warn = true;
    else if (mode === 'adv_del') {
      actions.delete = true;
      actions.warn = true;
    }
  }

  if (actions.ban) return 'ban';
  if (actions.delete && actions.warn) return 'adv_del';
  if (actions.warn) return 'adv';
  return actions.delete ? 'del' : null;
}

function parseModerationModeArgument(value) {
  return MODE_ALIASES.get(normalizarArgumentoModo(value)) || null;
}

function describeModerationMode(value) {
  const mode = normalizeModerationMode(value);
  return ({
    del: 'Somente apagar a mensagem',
    adv: 'Somente advertir o participante',
    ban: 'Remover o participante e apagar a mensagem',
    adv_del: 'Advertir e apagar a mensagem',
  })[mode];
}

function responseConfirmsRemoval(response, participantJid) {
  const entries = Array.isArray(response)
    ? response
    : response && typeof response === 'object'
      ? [response]
      : [];

  return entries.some(entry => {
    const status = Number(entry?.status);
    const identity = entry?.jid || entry?.id || entry?.participant;
    return status >= 200 && status < 300 &&
      (!identity || identity === participantJid);
  });
}

async function applyModerationConsequence({
  sock,
  msg,
  jid,
  mode = 'adv_del',
  participantJid = null,
  warningText = '⚠️ Esta mensagem violou uma regra de moderação do grupo.',
  mentions = [],
  failureLabel = 'moderação',
  groupStatus = false,
}) {
  if (!sock || typeof sock.sendMessage !== 'function') {
    throw new TypeError('Socket inválido para executar a consequência de moderação.');
  }
  if (!msg?.key || !jid) {
    throw new TypeError('Mensagem ou grupo inválido para executar a consequência de moderação.');
  }

  const selectedMode = normalizeModerationMode(mode);
  const result = {
    mode: selectedMode,
    removed: false,
    deleted: false,
    warned: false,
    failures: [],
  };

  if (selectedMode === 'ban') {
    if (!participantJid || typeof sock.groupParticipantsUpdate !== 'function') {
      result.failures.push('Não foi possível identificar o participante para remoção.');
    } else {
      try {
        const response = await sock.groupParticipantsUpdate(jid, [participantJid], 'remove');
        result.removed = responseConfirmsRemoval(response, participantJid);
        if (!result.removed) result.failures.push('O WhatsApp não confirmou a remoção do participante.');
      } catch (error) {
        result.failures.push(error?.message || 'Falha ao remover o participante.');
      }
    }
  }

  if (selectedMode === 'del' || selectedMode === 'ban' || selectedMode === 'adv_del') {
    try {
      if (groupStatus === true) {
        if (!jid.endsWith('@g.us') || msg.key.remoteJid !== jid) {
          throw new TypeError('O Status de grupo não corresponde ao grupo de destino.');
        }
        await sock.sendMessage(jid, { delete: msg.key }, { groupStatus: true });
      } else {
        await sock.sendMessage(jid, { delete: msg.key });
      }
      result.deleted = true;
    } catch (error) {
      result.failures.push(error?.message || 'Falha ao apagar a mensagem.');
    }
  }

  if (selectedMode === 'adv' || selectedMode === 'adv_del') {
    try {
      await sock.sendMessage(jid, {
        text: warningText,
        ...(Array.isArray(mentions) && mentions.length ? { mentions } : {}),
      }, { quoted: msg });
      result.warned = true;
    } catch (error) {
      result.failures.push(error?.message || 'Falha ao enviar a advertência.');
    }
  }

  if (result.failures.length) {
    console.warn(
      '[ModerationConsequence] Falha ao executar ' + failureLabel + ':',
      result.failures.join(' '),
    );
  }

  return result;
}

module.exports = {
  MODES,
  normalizeModerationMode,
  combineModerationModes,
  parseModerationModeArgument,
  describeModerationMode,
  responseConfirmsRemoval,
  applyModerationConsequence,
};
