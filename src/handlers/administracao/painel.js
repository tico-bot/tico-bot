'use strict';

const Usuario = require('../../models/accounts/Usuario');
const {
  getSenderJid,
  normalizarJidUsuario,
  extrairNumero,
  getAlternateSenderJids,
  resolvePhoneAndJid,
  resolveIdentityAliases,
  resolveDisplayName,
} = require('../../utils/identity/identity');

const { SITE_URLS } = require('../../config/tico-site');
const REGISTER_URL = SITE_URLS.cadastro;

async function handleMeuPainel(sock, msg, jid, dependencies = {}) {
  const UserModel = dependencies.Usuario || Usuario;
  const getSender = dependencies.getSenderJid || getSenderJid;
  const normalizeJid = dependencies.normalizarJidUsuario || normalizarJidUsuario;
  const extractNumber = dependencies.extrairNumero || extrairNumero;
  const getAlternates = dependencies.getAlternateSenderJids || getAlternateSenderJids;
  const resolvePhone = dependencies.resolvePhoneAndJid || resolvePhoneAndJid;
  const resolveAliases = dependencies.resolveIdentityAliases || resolveIdentityAliases;
  const resolveName = dependencies.resolveDisplayName || resolveDisplayName;

  // O comando nunca deve iniciar uma conversa privada a partir de um grupo.
  if (String(jid || '').endsWith('@g.us')) {
    await sock.sendMessage(jid, {
      text: '⚠️ Por segurança, o comando */meupainel* só funciona no privado do Tico. Abra uma conversa com o bot e envie o comando novamente.',
    }, { quoted: msg });
    return true;
  }

  try {
    // A identidade é extraída exclusivamente pelos helpers centralizados.
    const senderJid = normalizeJid(getSender(msg));
    if (!senderJid) {
      await sock.sendMessage(jid, {
        text: 'Não consegui confirmar sua identidade do WhatsApp. Tente novamente.',
      }, { quoted: msg });
      return true;
    }

    const alternates = getAlternates(msg)
      .map(value => normalizeJid(value))
      .filter(Boolean);
    const identity = await resolvePhone(senderJid, sock);

    // Só aceita um PN confirmado. Um LID nunca é convertido em telefone
    // apenas porque seus dígitos se parecem com os de um número.
    const phoneCandidates = new Set([
      ...alternates.filter(value => value.endsWith('@s.whatsapp.net')),
      normalizeJid(identity?.pnJid),
      senderJid.endsWith('@s.whatsapp.net') ? senderJid : null,
    ].filter(value => value?.endsWith('@s.whatsapp.net')));

    if (phoneCandidates.size > 1) {
      await sock.sendMessage(jid, {
        text: 'Não consegui confirmar sua identidade do WhatsApp com segurança. Não iniciei outro cadastro para evitar uma conta duplicada. Envie uma mensagem ao Tico e tente novamente.',
      }, { quoted: msg });
      return true;
    }

    const pnJid = phoneCandidates.size === 1 ? [...phoneCandidates][0] : null;
    const phoneDigits = pnJid ? extractNumber(pnJid) : '';
    const telefone = /^[1-9]\d{6,14}$/.test(phoneDigits) ? phoneDigits : '';

    // Usa a resolução central PN/LID. O número internacional permanece
    // exatamente como o WhatsApp o informa; só são expandidas as variantes
    // brasileiras legadas já previstas no helper, sem inventar variantes locais.
    const relatedIds = await resolveAliases([
      senderJid,
      ...alternates,
      identity?.pnJid,
      identity?.lidJid,
      pnJid,
    ].filter(Boolean), { includeInternationalVariants: true });

    const accountIds = [...new Set((relatedIds || [])
      .map(value => normalizeJid(value))
      .filter(Boolean))];

    if (!accountIds.length) {
      throw new Error('Não foi possível construir os identificadores da conta.');
    }

    const accounts = await UserModel.find({
      idWhatsApp: { $in: accountIds },
    }).select('idWhatsApp username email passwordHash').lean();

    // Dados de perfil social/credenciais indicam conta já criada no site.
    // Perfis legados sem credenciais continuam podendo concluir o cadastro.
    const existingAccount = (accounts || []).find(user =>
      user && (user.username || user.email || user.passwordHash)
    );

    if (existingAccount) {
      await sock.sendMessage(jid, {
        text:
          '┏┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┓\n' +
          '┋✦ TICO • CONTA EXISTENTE ✦\n' +
          '┗┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┛\n\n' +
          'Esta identidade do WhatsApp já possui uma conta no site do Tico Bot.\n\n' +
          'Não é necessário fazer outro cadastro. Entre no site com seu usuário e senha. Caso não se lembre da senha, envie */recuperar* no privado do Tico para solicitar um código de recuperação.\n\n' +
          '🔒 Por segurança, não vou exibir dados privados da sua conta por aqui.',
      }, { quoted: msg });
      return true;
    }

    const nome = await resolveName(senderJid, sock, {}, {
      candidateJids: accountIds,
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
      '┗┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┛\n' +
      'Olá, *' + nome + '*!\n' +
      descricaoCadastro + ' Confira os dados, complete suas credenciais e finalize o cadastro no site.\n\n' +
      'Para receber o código de verificação, abra o privado do Tico e envie */codigo*. O código será enviado somente para a identidade confirmada do seu WhatsApp e expira em 10 minutos.\n\n' +
      'Acesse: ' + url.toString() + '\n\n' +
      '_Este link apenas preenche o formulário. Ele não cria uma conta nem faz login._';

    // Envia somente na conversa privada em que o comando foi recebido.
    await sock.sendMessage(jid, { text: texto }, { quoted: msg });
    return true;
  } catch (error) {
    console.error('[painel] Erro ao verificar/preparar o painel:', error?.message || error);
    await sock.sendMessage(jid, {
      text: 'Não consegui verificar se você já possui uma conta ou preparar seu link agora. Por segurança, não iniciei outro cadastro. Tente novamente em instantes.',
    }, { quoted: msg }).catch(() => {});
    return true;
  }
}

module.exports = { handleMeuPainel };
