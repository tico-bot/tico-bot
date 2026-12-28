'use strict';

const { getAlternateSenderJids } = require('../../utils/identity');
const {
  getGroupCommandPermissionStatus,
} = require('../../services/tico-group-moderators');
const {
  registrarAuditoriaModerador,
} = require('../../services/tico-group-moderator-audit');

function createFigurinhaPermissionGuard({
  getGroupCommandPermissionStatus: getPermissionStatus = getGroupCommandPermissionStatus,
  registerAudit = registrarAuditoriaModerador,
  getAlternates = getAlternateSenderJids,
} = {}) {
  return async function verificarPermissaoGestaoFigurinhas({
    sock,
    msg,
    jid,
    command,
    operation,
  } = {}) {
    if (typeof jid !== 'string' || !jid.endsWith('@g.us')) {
      return { permitido: false, motivo: 'grupo', isAdmin: false, isModerator: false };
    }

    const atorJid = msg?.key?.participant || msg?.key?.remoteJid;
    const alternateJids = getAlternates(msg);
    const status = await getPermissionStatus({
      sock,
      groupJid: jid,
      userJid: atorJid,
      alternateJids,
      command,
      operation,
    });

    if (status.isModerator) {
      await registerAudit({
        evento: 'permissao-utilizada',
        grupoJid: jid,
        atorJid,
        papelAtor: 'moderador',
        comando: command,
        operacao: operation,
        resultado: status.allowed ? 'autorizada' : 'negada',
        motivo: status.allowed
          ? 'permissao-de-gestao-de-figurinhas-validada'
          : 'comando-ou-operacao-fora-da-matriz-de-permissoes',
      });
    }

    return {
      permitido: status.allowed === true,
      motivo: status.allowed === true ? null : 'permissao',
      isAdmin: status.isAdmin === true,
      isModerator: status.isModerator === true,
    };
  };
}

const verificarPermissaoGestaoFigurinhas = createFigurinhaPermissionGuard();

module.exports = {
  createFigurinhaPermissionGuard,
  verificarPermissaoGestaoFigurinhas,
};
