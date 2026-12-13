'use strict';

const crypto = require('node:crypto');
const Usuario = require('../models/Usuario');
const OtpCadastro = require('../models/OtpCadastro');
const {
  normalizarJidUsuario,
  extrairNumero,
  resolvePhoneAndJid,
} = require('../utils/identity');
const { hashOtpCode } = require('../utils/otp');

function idsUnicos(...valores) {
  return [...new Set(valores.flat(Infinity)
    .filter(value => typeof value === 'string' && value.trim())
    .map(value => value.trim().toLowerCase()))];
}

async function handleCodigoCadastro(sock, msg, jid, senderJid, senderAliases = [], dependencies = {}) {
  const UserModel = dependencies.Usuario || Usuario;
  const OtpModel = dependencies.OtpCadastro || OtpCadastro;
  const normalizeJid = dependencies.normalizarJidUsuario || normalizarJidUsuario;
  const extractNumber = dependencies.extrairNumero || extrairNumero;
  const resolvePhone = dependencies.resolvePhoneAndJid || resolvePhoneAndJid;
  const hashCode = dependencies.hashOtpCode || hashOtpCode;
  const randomInt = dependencies.randomInt || crypto.randomInt;

  if (String(jid || '').endsWith('@g.us')) {
    await sock.sendMessage(jid, {
      text: 'Por segurança, o comando */codigo* só funciona no privado do Tico. Abra uma conversa com o bot e envie o comando novamente.',
    }, { quoted: msg });
    return true;
  }

  try {
    const senderBase = normalizeJid(senderJid || jid);
    if (!senderBase) {
      await sock.sendMessage(jid, { text: 'Não consegui confirmar sua identidade do WhatsApp. Tente novamente.' }, { quoted: msg });
      return true;
    }

    const identity = await resolvePhone(senderBase, sock);
    const alternates = idsUnicos(senderAliases, senderBase);
    const pnJid = alternates.find(value => value.endsWith('@s.whatsapp.net'))
      || normalizeJid(identity?.pnJid)
      || (senderBase.endsWith('@s.whatsapp.net') ? senderBase : '');
    const lidJid = normalizeJid(identity?.lidJid)
      || (senderBase.endsWith('@lid') ? senderBase : '');
    const phoneDigits = pnJid ? extractNumber(pnJid) : '';

    if (!pnJid || !phoneDigits || phoneDigits.length < 8 || phoneDigits.length > 15) {
      await sock.sendMessage(jid, {
        text: 'Não consegui confirmar seu número do WhatsApp. Envie uma mensagem ao Tico e tente */codigo* novamente.',
      }, { quoted: msg });
      return true;
    }

    const relatedIds = idsUnicos(alternates, pnJid, lidJid);
    const accounts = await UserModel.find({ idWhatsApp: { $in: relatedIds } })
      .select('idWhatsApp username passwordHash')
      .lean();
    const account = (accounts || []).find(item => item?.username && item?.passwordHash)
      || (accounts || []).find(item => item?.idWhatsApp === pnJid)
      || (accounts || [])[0];

    if (!account?.idWhatsApp) {
      await sock.sendMessage(jid, {
        text: 'Não localizei seu cadastro de participante. Envie uma mensagem ao Tico em um grupo onde ele esteja presente e tente novamente.',
      }, { quoted: msg });
      return true;
    }

    if (account.username && account.passwordHash) {
      await sock.sendMessage(jid, {
        text: 'Este número já possui uma conta no site. Para recuperar o acesso, use */recuperar* no privado do Tico.',
      }, { quoted: msg });
      return true;
    }

    const now = new Date();
    const currentOtp = await OtpModel.findOne({
      idWhatsApp: account.idWhatsApp,
      finalidade: 'cadastro',
      usado: false,
      expiresAt: { $gt: now },
    }).select('updatedAt').lean();

    if (currentOtp?.updatedAt
        && now.getTime() - new Date(currentOtp.updatedAt).getTime() < 5 * 60 * 1000) {
      await sock.sendMessage(jid, {
        text: 'Você já solicitou um código de cadastro recentemente. Confira a conversa privada com o Tico; o código continua válido por 10 minutos.',
      }, { quoted: msg });
      return true;
    }

    const code = String(randomInt(100000, 1000000));
    const codeHash = hashCode(code);
    const expiresAt = new Date(now.getTime() + 10 * 60 * 1000);
    const allRelatedIds = idsUnicos(relatedIds, account.idWhatsApp);

    await OtpModel.updateMany(
      { idWhatsApp: { $in: allRelatedIds }, usado: false },
      { $set: { usado: true } },
    );
    await OtpModel.findOneAndUpdate(
      { idWhatsApp: account.idWhatsApp },
      { $set: { codigo: codeHash, finalidade: 'cadastro', expiresAt, usado: false, tentativas: 0 } },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );

    const destination = pnJid.split(':')[0];
    try {
      await sock.sendMessage(destination, {
        text:
          '*TICO BOT — CÓDIGO DE CADASTRO*\n\n' +
          'Seu código de verificação é:\n\n' +
          '*' + code + '*\n\n' +
          'Válido por 10 minutos. Use-o no formulário de cadastro e não o compartilhe com ninguém.',
      });
    } catch (sendError) {
      await OtpModel.updateOne(
        { idWhatsApp: account.idWhatsApp, codigo: codeHash, usado: false },
        { $set: { usado: true } },
      );
      console.warn('[auth] Não foi possível entregar o código de cadastro no privado:', sendError?.message || sendError);
      await sock.sendMessage(jid, {
        text: 'Não consegui entregar o código. Mantenha o privado do Tico aberto, envie uma mensagem ao bot e tente novamente.',
      }, { quoted: msg }).catch(() => {});
    }
    return true;
  } catch (error) {
    console.error('[auth] Falha ao gerar código de cadastro:', error?.message || error);
    await sock.sendMessage(jid, {
      text: 'Não foi possível gerar seu código agora. Tente novamente em instantes.',
    }, { quoted: msg }).catch(() => {});
    return true;
  }
}

module.exports = { handleCodigoCadastro };
