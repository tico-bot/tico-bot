'use strict';

const crypto = require('node:crypto');
const Usuario = require('../../models/accounts/Usuario');
const OtpCadastro = require('../../models/accounts/OtpCadastro');
const {
  getSenderJid,
  getAlternateSenderJids,
  normalizarJidUsuario,
  extrairNumero,
  resolvePhoneAndJid,
} = require('../../utils/identity/identity');
const { hashOtpCode } = require('../../services/tico-security/otp');

function idsUnicos(...valores) {
  return [...new Set(valores.flat(Infinity)
    .filter(value => typeof value === 'string' && value.trim())
    .map(value => value.trim().toLowerCase()))];
}

async function handleCodigoSenha(sock, msg, jid, dependencies = {}) {
  const remoteJid = String(msg?.key?.remoteJid || jid || '');
  const isPrivateChat = remoteJid.endsWith('@s.whatsapp.net') || remoteJid.endsWith('@lid');
  if (!isPrivateChat) {
    if (remoteJid.endsWith('@g.us') || String(jid || '').endsWith('@g.us')) {
      await sock.sendMessage(jid, {
        text: '🔒 O comando */codigosenha* só funciona no privado do Tico. Abra uma conversa individual com o bot e envie o comando novamente.',
      }, { quoted: msg });
    }
    return true;
  }

  if (msg?.key?.fromMe === true) return true;

  const UserModel = dependencies.Usuario || Usuario;
  const OtpModel = dependencies.OtpCadastro || OtpCadastro;
  const getSender = dependencies.getSenderJid || getSenderJid;
  const getAlternates = dependencies.getAlternateSenderJids || getAlternateSenderJids;
  const normalizeJid = dependencies.normalizarJidUsuario || normalizarJidUsuario;
  const extractNumber = dependencies.extrairNumero || extrairNumero;
  const resolvePhone = dependencies.resolvePhoneAndJid || resolvePhoneAndJid;
  const hashCode = dependencies.hashOtpCode || hashOtpCode;
  const randomInt = dependencies.randomInt || crypto.randomInt;

  try {
    const senderBase = normalizeJid(getSender(msg) || remoteJid);
    if (!senderBase) {
      await sock.sendMessage(jid, { text: 'Não consegui confirmar sua identidade do WhatsApp. Tente novamente.' }, { quoted: msg });
      return true;
    }

    const alternates = idsUnicos(getAlternates(msg), senderBase);
    const identity = await resolvePhone(senderBase, sock);
    const pnCandidates = idsUnicos(
      alternates.filter(value => value.endsWith('@s.whatsapp.net')),
      normalizeJid(identity?.pnJid),
      senderBase.endsWith('@s.whatsapp.net') ? senderBase : '',
    ).filter(value => value.endsWith('@s.whatsapp.net'));
    const lidCandidates = idsUnicos(
      alternates.filter(value => value.endsWith('@lid')),
      normalizeJid(identity?.lidJid),
      senderBase.endsWith('@lid') ? senderBase : '',
    ).filter(value => value.endsWith('@lid'));

    if (pnCandidates.length !== 1 || lidCandidates.length > 1) {
      await sock.sendMessage(jid, {
        text: 'Não consegui confirmar seu número do WhatsApp com segurança. Envie uma mensagem ao Tico e tente novamente.',
      }, { quoted: msg });
      return true;
    }

    const pnJid = pnCandidates[0];
    const phoneDigits = extractNumber(pnJid);
    if (!phoneDigits || phoneDigits.length < 8 || phoneDigits.length > 15) {
      await sock.sendMessage(jid, { text: 'Não consegui confirmar seu número do WhatsApp. Tente novamente.' }, { quoted: msg });
      return true;
    }

    const relatedIds = idsUnicos(senderBase, pnJid, lidCandidates, alternates);
    const accounts = await UserModel.find({ idWhatsApp: { $in: relatedIds } })
      .select('idWhatsApp username passwordHash contaBloqueada')
      .lean();
    // Espelha a escolha canônica do login: prefere o PN quando ele já possui
    // credenciais; se não, usa a conta legada vinculada ao LID.
    const hasCredentials = item => Boolean(item?.username && item?.passwordHash);
    const account = (accounts || []).find(item => item?.idWhatsApp === pnJid && hasCredentials(item))
      || (accounts || []).find(hasCredentials)
      || null;

    if (!account?.idWhatsApp || account.contaBloqueada === true) {
      await sock.sendMessage(jid, {
        text: 'Não encontrei uma conta Tico Bot ativa associada a este WhatsApp. Confirme se está usando o mesmo número cadastrado no site.',
      }, { quoted: msg });
      return true;
    }

    const now = new Date();
    const currentOtp = await OtpModel.findOne({
      idWhatsApp: account.idWhatsApp,
      finalidade: 'alteracao_senha',
      usado: false,
      expiresAt: { $gt: now },
    }).select('updatedAt').lean();

    if (currentOtp?.updatedAt && now.getTime() - new Date(currentOtp.updatedAt).getTime() < 2 * 60 * 1000) {
      await sock.sendMessage(jid, {
        text: '🔐 Você já solicitou um código recentemente. Confira a mensagem enviada pelo Tico ou aguarde 2 minutos para pedir outro.',
      }, { quoted: msg });
      return true;
    }

    const codigo = String(randomInt(100000, 1000000));
    const codigoHash = hashCode(codigo);
    const expiresAt = new Date(now.getTime() + 15 * 60 * 1000);
    const allRelatedIds = idsUnicos(relatedIds, account.idWhatsApp);

    await OtpModel.updateMany(
      { idWhatsApp: { $in: allRelatedIds }, finalidade: 'alteracao_senha', usado: false },
      { $set: { usado: true } },
    );
    await OtpModel.findOneAndUpdate(
      { idWhatsApp: account.idWhatsApp, finalidade: 'alteracao_senha' },
      { $set: { codigo: codigoHash, finalidade: 'alteracao_senha', expiresAt, usado: false, tentativas: 0 } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
    );

    const destination = pnJid.split(':')[0];
    try {
      await sock.sendMessage(destination, {
        text:
          '*TICO BOT — CÓDIGO PARA ALTERAÇÃO DE SENHA*\n\n' +
          'Seu código de segurança é:\n\n' +
          '*' + codigo + '*\n\n' +
          '⏰ Válido por 15 minutos. Você poderá usá-lo uma única vez. Não compartilhe este código com ninguém.',
      });
      if (destination !== jid) {
        await sock.sendMessage(jid, {
          text: '🔐 Enviei o código no privado associado ao seu número. Digite-o na janela *Editar perfil → Informações da conta* para cadastrar a nova senha.',
        }, { quoted: msg });
      }
    } catch (sendError) {
      await OtpModel.updateOne(
        { idWhatsApp: account.idWhatsApp, finalidade: 'alteracao_senha', codigo: codigoHash, usado: false },
        { $set: { usado: true } },
      );
      console.warn('[auth] Não foi possível entregar o código de alteração de senha:', sendError?.message || sendError);
      await sock.sendMessage(jid, {
        text: 'Não consegui entregar o código no privado. Verifique se consegue receber mensagens do Tico e tente novamente.',
      }, { quoted: msg }).catch(() => {});
    }
    return true;
  } catch (error) {
    console.error('[auth] Falha ao gerar código para alteração de senha:', error?.stack || error?.message || error);
    await sock.sendMessage(jid, {
      text: 'Não foi possível gerar seu código agora. Tente novamente em instantes.',
    }, { quoted: msg }).catch(() => {});
    return true;
  }
}

module.exports = { handleCodigoSenha };
