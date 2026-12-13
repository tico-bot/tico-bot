'use strict';

const {
  getSenderJid,
  normalizarJidUsuario,
  extrairNumero,
  getAlternateSenderJids,
  resolvePhoneAndJid,
  resolveDisplayName,
} = require('../utils/identity');

const REGISTER_URL = 'https://tico-bot.github.io/tico-bot-site/cadastro.html';

async function handleMeuPainel(sock, msg, jid) {
  // O comando nunca deve iniciar uma conversa privada a partir de um grupo.
  if (String(jid || '').endsWith('@g.us')) {
    await sock.sendMessage(jid, {
      text: '🔒 Por segurança, o comando */meupainel* só funciona no privado do Tico. Abra uma conversa com o bot e envie o comando novamente.',
    }, { quoted: msg });
    return true;
  }

  try {
    // A identidade é extraída exclusivamente pelos helpers centralizados.
    const senderJid = normalizarJidUsuario(getSenderJid(msg));
    if (!senderJid) {
      await sock.sendMessage(jid, {
        text: 'Não consegui confirmar sua identidade do WhatsApp. Tente novamente.',
      }, { quoted: msg });
      return true;
    }

    const alternates = getAlternateSenderJids(msg);
    const identity = await resolvePhoneAndJid(senderJid, sock);

    // Só preenche o telefone quando há um único PN confirmado. Em caso de
    // conflito entre os dados do Baileys e o vínculo PN/LID, não adivinha.
    const phoneCandidates = new Set([
      ...alternates.filter(value => value.endsWith('@s.whatsapp.net')),
      normalizarJidUsuario(identity?.pnJid),
      senderJid.endsWith('@s.whatsapp.net') ? senderJid : null,
    ].filter(value => value?.endsWith('@s.whatsapp.net')));

    const pnJid = phoneCandidates.size === 1 ? [...phoneCandidates][0] : null;
    const phoneDigits = pnJid ? extrairNumero(pnJid) : '';
    const telefone = /^\d{7,15}$/.test(phoneDigits) ? phoneDigits : '';

    const nome = await resolveDisplayName(senderJid, sock, {}, {
      candidateJids: alternates,
      preferredName: msg?.pushName,
      fallback: 'Usuário',
    });

    const url = new URL(REGISTER_URL);
    if (nome && nome !== 'Usuário') url.searchParams.set('nome', nome);
    if (telefone) url.searchParams.set('telefone', telefone);

    const descricaoCadastro = telefone
      ? 'Preparei o formulário de cadastro com seu nome e número do WhatsApp preenchidos.'
      : 'Preparei o formulário de cadastro com seu nome preenchido.';
    const texto =
      '┏┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┓\n' +
      '┋✦ TICO • PRÉ-CADASTRO ✦\n' +
      '┗┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┛\n' +
      '┋• Olá, *' + nome + '*!\n' +
      '┋• ' + descricaoCadastro + ' Confira os dados, complete suas credenciais e finalize o cadastro no site.\n' +
      '┋\n' +
      '┋• Para receber o código de verificação, abra o privado do Tico e envie */codigo*. ' +
      'O código será enviado somente para a identidade confirmada do seu WhatsApp e expira em 10 minutos.\n' +
      '┋\n' +
      '┋• Acesse: ' + url.toString() + '\n' +
      '┋\n' +
      '┋• _Este link apenas preenche o formulário. Ele não cria uma conta nem faz login._\n' +
      '┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━';

    // Envia somente na conversa privada em que o comando foi recebido.
    await sock.sendMessage(jid, { text: texto }, { quoted: msg });
    return true;
  } catch (error) {
    console.error('[painel] Erro ao preparar o pré-cadastro:', error?.message || error);
    await sock.sendMessage(jid, {
      text: 'Não consegui preparar seu link de pré-cadastro agora. Tente novamente em instantes.',
    }, { quoted: msg }).catch(() => {});
    return true;
  }
}

module.exports = { handleMeuPainel };
