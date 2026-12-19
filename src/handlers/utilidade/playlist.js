'use strict';

const crypto = require('node:crypto');
const { ticoPlaylistService } = require('../../services/tico-vip-comunidade/playlist');
const { sendNativeFlowMenu } = require('../../services/tico-messages/native-flow');
const {
  getSenderJid,
  getAlternateSenderJids,
  normalizarJidUsuario,
} = require('../../utils/identity');

const CLEAR_CONFIRMATION_TTL_MS = 2 * 60 * 1000;
const pendingClearConfirmations = new Map();

function getUserIdentityKeys(msg) {
  return [...new Set([
    getSenderJid(msg),
    ...getAlternateSenderJids(msg),
  ].map(normalizarJidUsuario).filter(Boolean))];
}

function getDurationLabel(seconds) {
  if (seconds === null || seconds === undefined || seconds === '') return '';
  const duration = Number(seconds);
  if (!Number.isFinite(duration) || duration < 0) return '';
  const total = Math.floor(duration);
  return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0');
}

function cleanDisplayText(value, fallback = '') {
  const text = String(value || fallback)
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return text;
}

function buildPlaylistMessages(tracks, limit) {
  const header = '🎧 *PLAYLIST* · ' + tracks.length + '/' + limit + '\n\n';
  if (!tracks.length) {
    return [header + 'Nenhuma música salva.\nUse /play e toque em *💾 Salvar playlist*.'];
  }

  const messages = [];
  let current = header;
  tracks.forEach((track, index) => {
    const title = cleanDisplayText(track.title, 'Faixa sem título');
    const artist = cleanDisplayText(track.artist);
    const duration = getDurationLabel(track.duration);
    const lines = [
      (index + 1) + '. *' + title + '*',
      artist ? '   👤 ' + artist : '',
      duration ? '   ⏱️ ' + duration : '',
      '',
    ].filter(Boolean);
    const entry = lines.join('\n') + '\n';
    if (current.length + entry.length > 3500 && current !== header) {
      messages.push(current.trimEnd());
      current = '';
    }
    current += entry;
  });
  if (current.trim()) messages.push(current.trimEnd());
  return messages;
}

function getUnavailableMessage(reason) {
  const messages = {
    COMMUNITY_ONLY: '🎧 O Tico Playlist é um benefício exclusivo do Tico VIP Comunidade.',
    LOCAL_ONLY: '⚠️ O Tico Playlist não está disponível no momento.',
    SUBSCRIPTION_UNAVAILABLE: '⚠️ Não consegui confirmar sua assinatura comunitária agora. Tente novamente.',
    INACTIVE_SUBSCRIPTION: '🔒 O Tico Playlist exige uma assinatura ativa do Tico VIP Comunidade.',
    DEDICATED_NUMBER_NOT_CONFIGURED: '⏳ O Tico Playlist será liberado após configurar o número dedicado desta assinatura.',
    GROUP_NOT_LINKED: '🔒 Este grupo não está vinculado à assinatura do Tico VIP Comunidade.',
    PLAYLIST_CHANGED: '⚠️ Sua playlist mudou desde o pedido de confirmação. Nada foi removido; envie /playlist limpar novamente.',
    INVALID_USER: '⚠️ Não consegui identificar sua conta do WhatsApp.',
  };
  return messages[reason] || '⚠️ Não foi possível acessar sua playlist agora.';
}

async function sendPlaylistUnavailable(sock, msg, jid, reason) {
  return sock.sendMessage(jid, {
    text: getUnavailableMessage(reason),
  }, { quoted: msg });
}

async function handlePlaylist(sock, msg, jid, caption) {
  const parts = String(caption || '').trim().split(/\s+/).filter(Boolean);
  const action = String(parts[1] || '').toLowerCase();
  const senderJid = getSenderJid(msg);

  if (!['', 'tocar', 'remover', 'limpar'].includes(action)) {
    return sock.sendMessage(jid, {
      text: '🎧 *PLAYLIST*\n/playlist · tocar 3 · remover 3 · limpar',
    }, { quoted: msg });
  }

  if (action === '') {
    const result = await ticoPlaylistService.listPlaylist(senderJid, jid);
    if (!result.ok) return sendPlaylistUnavailable(sock, msg, jid, result.reason);

    const messages = buildPlaylistMessages(result.tracks, result.limit);
    for (let index = 0; index < messages.length; index++) {
      await sock.sendMessage(jid, { text: messages[index] }, index === 0 ? { quoted: msg } : {});
    }
    return;
  }

  if (action === 'tocar' || action === 'remover') {
    const position = Number(parts[2]);
    if (!Number.isInteger(position) || position < 1) {
      return sock.sendMessage(jid, {
        text: '⚠️ Informe a posição da música. Exemplo: /playlist ' + action + ' 3.',
      }, { quoted: msg });
    }

    if (action === 'tocar') {
      const result = await ticoPlaylistService.getAudioByPosition(senderJid, position, jid);
      if (!result.ok) {
        const text = result.reason === 'AUDIO_MISSING'
          ? '⚠️ O arquivo desta música não está mais disponível no armazenamento permanente.'
          : result.reason === 'TRACK_NOT_FOUND'
            ? '🔎 Não existe uma música nessa posição da sua playlist.'
            : getUnavailableMessage(result.reason);
        return sock.sendMessage(jid, { text }, { quoted: msg });
      }
      await sock.sendMessage(jid, {
        audio: result.audioBuffer,
        mimetype: 'audio/mpeg',
        ptt: false,
      }, { quoted: msg });
      return;
    }

    const result = await ticoPlaylistService.removeTrack(senderJid, position, jid);
    if (!result.ok) {
      const text = result.reason === 'TRACK_NOT_FOUND'
        ? '🔎 Não existe uma música nessa posição da sua playlist.'
        : getUnavailableMessage(result.reason);
      return sock.sendMessage(jid, { text }, { quoted: msg });
    }
    const remaining = await ticoPlaylistService.listPlaylist(senderJid, jid);
    return sock.sendMessage(jid, {
      text: '🗑️ *REMOVIDA*\n' +
        cleanDisplayText(result.removedTrack.title) + '\n' +
        '📚 ' + (remaining.count || 0) + '/' + (remaining.limit || 20) + ' · áudio preservado.',
    }, { quoted: msg });
  }

  const current = await ticoPlaylistService.listPlaylist(senderJid, jid);
  if (!current.ok) return sendPlaylistUnavailable(sock, msg, jid, current.reason);
  if (!current.count) {
    return sock.sendMessage(jid, {
      text: 'ℹ️ Playlist vazia.',
    }, { quoted: msg });
  }

  const ownerKeys = getUserIdentityKeys(msg);
  if (!ownerKeys.length) {
    return sock.sendMessage(jid, {
      text: '⚠️ Não consegui confirmar sua identidade para esta operação.',
    }, { quoted: msg });
  }

  const token = crypto.randomBytes(8).toString('hex');
  const now = Date.now();
  for (const [key, confirmation] of pendingClearConfirmations) {
    if (confirmation.expiresAt <= now) pendingClearConfirmations.delete(key);
  }
  pendingClearConfirmations.set(token, {
    ownerKeys: new Set(ownerKeys),
    chatJid: jid,
    expiresAt: now + CLEAR_CONFIRMATION_TTL_MS,
    expectedAssetIds: current.tracks.map(track => track.assetId),
  });

  const sent = await sendNativeFlowMenu(sock, jid, {
    title: '🧹 LIMPAR PLAYLIST',
    subtitle: 'Confirmar limpeza?',
    bodyText: 'Remover ' + current.count + ' músicas? Os áudios compartilhados serão mantidos.',
    footer: 'Expira em 2 min.',
    buttons: [
      { label: '🗑️ Sim, limpar', id: 'tico:playlist:clear:confirm:' + token },
      { label: 'Cancelar', id: 'tico:playlist:clear:cancel:' + token },
    ],
  });
  if (!sent) {
    pendingClearConfirmations.delete(token);
    return sock.sendMessage(jid, {
      text: '⚠️ Não foi possível abrir a confirmação. Tente novamente.',
    }, { quoted: msg });
  }
}

async function handlePlaylistClearConfirmation(sock, msg, jid, token, decision) {
  const normalizedToken = String(token || '').trim().toLowerCase();
  const confirmation = pendingClearConfirmations.get(normalizedToken);
  if (!/^[a-f0-9]{16}$/.test(normalizedToken) || !confirmation ||
      confirmation.expiresAt <= Date.now()) {
    pendingClearConfirmations.delete(normalizedToken);
    return sock.sendMessage(jid, {
      text: '⌛ Confirmação expirada. Envie /playlist limpar novamente.',
    }, { quoted: msg });
  }

  const senderKeys = getUserIdentityKeys(msg);
  if (!senderKeys.some(key => confirmation.ownerKeys.has(key))) {
    return sock.sendMessage(jid, {
      text: '🔒 Esta confirmação pertence a outro usuário.',
    }, { quoted: msg });
  }
  if (confirmation.chatJid !== jid) {
    return sock.sendMessage(jid, {
      text: '🔒 Confirmação válida apenas na conversa original.',
    }, { quoted: msg });
  }

  pendingClearConfirmations.delete(normalizedToken);
  if (decision === 'cancel') {
    return sock.sendMessage(jid, {
      text: '✅ Limpeza cancelada. Playlist mantida.',
    }, { quoted: msg });
  }
  if (decision !== 'confirm') return;

  const result = await ticoPlaylistService.clearPlaylist(
    getSenderJid(msg),
    jid,
    confirmation.expectedAssetIds
  );
  if (!result.ok) return sendPlaylistUnavailable(sock, msg, jid, result.reason);
  return sock.sendMessage(jid, {
    text: '🧹 *PLAYLIST LIMPA*\n' + result.removedCount +
      ' faixas removidas · áudios compartilhados mantidos.',
  }, { quoted: msg });
}

module.exports = {
  CLEAR_CONFIRMATION_TTL_MS,
  buildPlaylistMessages,
  getDurationLabel,
  getUnavailableMessage,
  handlePlaylist,
  handlePlaylistClearConfirmation,
};
