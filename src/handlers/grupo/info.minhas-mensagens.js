'use strict';

const {
  normalizarJidUsuario,
  resolveDisplayName,
  resolveIdentityMappings,
} = require('../../utils/identity');
const { countGroupCounter } = require('../../utils/group-activity');
const { enviarMensagemSemCartao } = require('../diversao/tico-ui');

async function handleMinhaContagem(
  sock,
  msg,
  jid,
  groupMsgCount = new Map(),
  senderJid,
  senderAlternateJids = [],
  contactNames = {},
) {
  if (!jid?.endsWith('@g.us')) {
    await enviarMensagemSemCartao(sock, jid, {
      text: '⚠️ O comando /msg só pode ser usado dentro de um grupo.',
    }, { quoted: msg });
    return;
  }

  const senderNorm = normalizarJidUsuario(senderJid);
  if (!senderNorm) {
    await enviarMensagemSemCartao(sock, jid, {
      text: '⚠️ Não consegui identificar sua conta para consultar as mensagens.',
    }, { quoted: msg });
    return;
  }

  try {
    // Mantém a mesma identidade escolhida pelo contador do router.
    const identidadeContador = normalizarJidUsuario(
      (Array.isArray(senderAlternateJids) ? senderAlternateJids : [])
        .find(id => typeof id === 'string' && (id.endsWith('@s.whatsapp.net') || id.endsWith('@c.us')))
      || senderNorm,
    ) || senderNorm;

    const identidades = new Set([identidadeContador]);
    const mapeamentos = await resolveIdentityMappings([identidadeContador], { verifiedOnly: true });
    for (const mapping of mapeamentos) {
      if (mapping?.pn === identidadeContador || mapping?.lid === identidadeContador) {
        if (mapping.pn) identidades.add(mapping.pn);
        if (mapping.lid) identidades.add(mapping.lid);
      }
    }

    const total = countGroupCounter(groupMsgCount, jid, identidades, normalizarJidUsuario);
    const nome = await resolveDisplayName(identidadeContador, sock, contactNames, {
      preferredName: msg?.pushName,
      fallback: 'Você',
    });
    const rotulo = total === 1 ? 'mensagem' : 'mensagens';
    const texto = [
      '┏━ 💬 SUAS MENSAGENS ━┓',
      `┋👤 *${nome}*`,
      `┋📊 Neste grupo: *${total} ${rotulo}*`,
      '┋',
      '_A contagem considera somente as mensagens registradas neste grupo._',
    ].join('\n');

    await enviarMensagemSemCartao(sock, jid, { text: texto }, { quoted: msg });
  } catch (error) {
    console.error('[Grupo] handleMinhaContagem:', error?.message || error);
    await enviarMensagemSemCartao(sock, jid, {
      text: '⚠️ Não consegui consultar sua quantidade de mensagens agora. Tente novamente!',
    }, { quoted: msg });
  }
}

module.exports = { handleMinhaContagem };