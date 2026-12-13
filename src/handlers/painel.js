'use strict';

const {
  normalizarJidUsuario,
  extrairNumero,
  getAlternateSenderJids,
  resolvePhoneAndJid,
  resolveDisplayName,
} = require('../utils/identity');

const REGISTER_URL = 'https://tico-bot.github.io/tico-bot-site/cadastro.html';

async function handleMeuPainel(sock, msg, jid) {
  try {
    const isGroup = String(jid || '').endsWith('@g.us');
    const remetente = msg?.key?.participant || (!isGroup ? msg?.key?.remoteJid : null);
    const senderJid = normalizarJidUsuario(remetente);
    if (!senderJid) return;

    const alternates = getAlternateSenderJids(msg)
      .map(normalizarJidUsuario)
      .filter(Boolean);
    const identity = await resolvePhoneAndJid(senderJid, sock);
    const pnJid = alternates.find(value => value.endsWith('@s.whatsapp.net'))
      || identity?.pnJid
      || (senderJid.endsWith('@s.whatsapp.net') ? senderJid : null);
    const telefone = pnJid ? extrairNumero(pnJid) : '';
    const nome = await resolveDisplayName(senderJid, sock, {}, {
      candidateJids: alternates,
      preferredName: msg?.pushName,
      fallback: 'Usuário',
    });

    const url = new URL(REGISTER_URL);
    if (nome && nome !== 'Usuário') url.searchParams.set('nome', nome);
    if (telefone) url.searchParams.set('telefone', telefone);

    const destinoPrivado = pnJid || senderJid;
    const texto =
      '*TICO BOT — PRÉ-CADASTRO*\n\n' +
      'Olá, *' + nome + '*!\n' +
      'Preparei o formulário de cadastro com seu nome e número do WhatsApp preenchidos. ' +
      'Confira os dados, complete suas credenciais e finalize o cadastro no site.\n\n' +
      'Para receber o código de verificação, abra o privado do Tico e envie */codigo*. ' +
      'O código será enviado somente na sua conversa privada e expira em 10 minutos.\n\n' +
      'Acesse: ' + url.toString() + '\n\n' +
      '_Este link apenas preenche o formulário. Ele não cria uma conta nem faz login._';

    await sock.sendMessage(destinoPrivado, { text: texto }, isGroup ? {} : { quoted: msg });

    if (isGroup) {
      await sock.sendMessage(jid, {
        text: 'Enviei no seu privado do Tico o link do pré-cadastro. Por segurança, o número e o link não aparecem aqui.',
      }, { quoted: msg });
    }
  } catch (error) {
    console.error('[painel] Erro ao preparar o pré-cadastro:', error?.message || error);
    await sock.sendMessage(jid, {
      text: 'Não consegui preparar seu link de pré-cadastro agora. Tente novamente em instantes.',
    }, { quoted: msg }).catch(() => {});
  }
}

module.exports = { handleMeuPainel };
