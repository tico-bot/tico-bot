'use strict';

module.exports = async function dispatchPerfilCommands(context, {
  msgCount,
  stickerCount,
  cmdCount,
  groupMsgCount,
  groupStickerCount,
  groupCmdCount,
  relacionamentos,
  getAlternateSenderJids,
  isPnJid,
  isLidJid,
  normalizarJid,
  extrairNumero,
  resolvePhoneAndJid,
  utilidadeHandler,
  authCodigoHandler,
  codigoSenhaHandler,
  contactNames,
  matchCmd,
  matchCmdStart,
}) {
  const { sock, msg, jid, content, caption, senderJid, cmdWord, cmd } = context;

  // ── PERFIL ────────────────────────────────────────────────────
  if (matchCmd(cmdWord, 'perfil'))
    { await utilidadeHandler.handlePerfil(sock, msg, content, jid, contactNames, msgCount, cmdCount, stickerCount, relacionamentos, groupMsgCount, groupCmdCount, groupStickerCount); return true; }
  if (matchCmdStart(cmd, 'bio ') || matchCmd(cmdWord, 'bio'))
    { await utilidadeHandler.handleBio(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'meupainel') || matchCmd(cmdWord, 'painel') || matchCmd(cmdWord, 'site') || matchCmd(cmdWord, 'link'))
    { await require('../../../handlers/painel').handleMeuPainel(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'codigo') || matchCmd(cmdWord, 'código')) {
    await authCodigoHandler.handleCodigoCadastro(sock, msg, jid);
    return true;
  }
  if (matchCmd(cmdWord, 'codigosenha') || matchCmd(cmdWord, 'códigosenha')) {
    await codigoSenhaHandler.handleCodigoSenha(sock, msg, jid);
    return true;
  }
  if (matchCmd(cmdWord, 'recuperar') || matchCmd(cmdWord, 'recuperarsenha') || matchCmd(cmdWord, 'token')) {
    // OTPs are private recovery credentials. Never print them in the group chat.
    const Usuario = require('../../../models/Usuario');
    const OtpCadastro = require('../../../models/OtpCadastro');
    const { hashOtpCode } = require('../../../services/tico-security/otp');
    const senderBase = normalizarJid(senderJid) || '';
    let pnInformado = getAlternateSenderJids(msg).find(isPnJid) || '';

    // A resolução PN/LID é feita exclusivamente pela camada central de identidade.
    const identidadeRemetente = await resolvePhoneAndJid(senderBase, sock);
    const identidadeTelefone = pnInformado
      ? await resolvePhoneAndJid(pnInformado, sock)
      : null;
    pnInformado = pnInformado || identidadeRemetente.pnJid || '';
    const lidRelacionado = isLidJid(senderBase)
      ? senderBase
      : (identidadeRemetente.lidJid || identidadeTelefone?.lidJid || '');

    if (!pnInformado && !isPnJid(senderBase)) {
      await sock.sendMessage(jid, { text: '❌ Não consegui confirmar sua identidade do WhatsApp. Tente novamente após enviar uma mensagem ao bot.' }, { quoted: msg });
      return true;
    }

    const pnJid = pnInformado || senderBase;
    const rawNum = extrairNumero(pnJid);
    if (!rawNum || rawNum.length < 8 || rawNum.length > 15) return true;
    // Prefer the same canonical PN account selected by the website auth routes; only
    // fall back to a legacy LID document when no PN-backed account exists.
    const usuario = await Usuario.findOne({ idWhatsApp: pnJid }).select('idWhatsApp').lean()
      || (lidRelacionado
        ? await Usuario.findOne({ idWhatsApp: lidRelacionado }).select('idWhatsApp').lean()
        : (senderBase !== pnJid
          ? await Usuario.findOne({ idWhatsApp: senderBase }).select('idWhatsApp').lean()
          : null));

    if (!usuario?.idWhatsApp) {
      await sock.sendMessage(jid, { text: '❌ Não consegui localizar um perfil para esse número. Confirme se sua conta está cadastrada no Tico e tente novamente.' }, { quoted: msg });
      return true;
    }

    const idCanonico = String(usuario.idWhatsApp).trim().toLowerCase();
    const agora = new Date();
    const otpRecente = await OtpCadastro.findOne({
      idWhatsApp: idCanonico,
      finalidade: 'recuperacao',
      usado: false,
      expiresAt: { $gt: agora },
      updatedAt: { $gt: new Date(Date.now() - 2 * 60 * 1000) },
    }).select('updatedAt').lean();
    if (otpRecente) {
      await sock.sendMessage(jid, { text: '🔐 Se você solicitou um código há pouco, confira sua conversa privada com o bot ou aguarde 2 minutos para pedir outro.' }, { quoted: msg });
      return true;
    }

    const codigo = String(require('crypto').randomInt(100000, 1000000));
    const codigoHash = hashOtpCode(codigo);
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    const idsRelacionados = [...new Set([idCanonico, senderBase, pnJid, lidRelacionado].filter(Boolean).map(v => String(v).toLowerCase()))];

    // Invalida códigos antigos guardados por identificadores PN/LID e mantém um único OTP canônico.
    await OtpCadastro.updateMany(
      { idWhatsApp: { $in: idsRelacionados }, finalidade: 'recuperacao', usado: false },
      { $set: { usado: true } },
    );
    await OtpCadastro.findOneAndUpdate(
      { idWhatsApp: idCanonico, finalidade: 'recuperacao' },
      { $set: { codigo: codigoHash, finalidade: 'recuperacao', expiresAt, usado: false, tentativas: 0 } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
    );

    try {
      await sock.sendMessage(pnJid, {
        text:
          `┏┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┓\n` +
          `┋✦ 🔐 TICO BOT — RECUPERAÇÃO ✦\n` +
          `┗┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┛\n\n` +
          `┋• Seu código de 6 dígitos é:\n` +
          `┋\n` +
          `┋• 👉 *${codigo}*\n` +
          `┋\n` +
          `┋• ⏰ Válido por 15 minutos. Não compartilhe com ninguém.\n` +
          `┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`,
      });
    } catch (sendError) {
      await OtpCadastro.updateOne(
        { idWhatsApp: idCanonico, codigo: codigoHash, usado: false },
        { $set: { usado: true } },
      );
      console.warn('[auth] Não foi possível enviar OTP por mensagem privada:', sendError.message);
      await sock.sendMessage(jid, {
        text: '❌ Não consegui enviar uma mensagem privada. Abra uma conversa com o bot e envie uma mensagem; depois, solicite outro código.',
      }, { quoted: msg });
    }
    return true;
  }

  if (matchCmd(cmdWord, 'resetsenha'))  {
    await sock.sendMessage(jid, {
      text:
        `🔑 Para redefinir sua senha, acesse o painel e use a opção *"Recuperar conta"* com o código gerado via *!recuperar* no grupo.\n\n` +
        `🌐 Acesse o site oficial do Tico Bot e abra a opção *Recuperar conta*.`,
    }, { quoted: msg });
    return true;
  }

  return false;
};
