'use strict';

const BotLog = require('../models/BotLog');

const EVENTOS_AUDITORIA_MODERADOR = Object.freeze([
  'cargo-concedido',
  'cargo-removido',
  'permissao-utilizada',
]);

const RESULTADOS_AUDITORIA_MODERADOR = Object.freeze([
  'sucesso',
  'autorizada',
  'negada',
  'ignorada',
  'falha',
]);

const OPERACOES_AUDITORIA_MODERADOR = Object.freeze([
  'individual',
  'mass',
  'read',
  'quoted',
  'manage',
]);

function normalizarIdentificador(valor) {
  if (typeof valor !== 'string') return null;
  const identificador = valor.trim();
  return identificador && identificador.length <= 120 ? identificador : null;
}

function criarMensagemAuditoria(evento, resultado, comando) {
  const partes = ['Auditoria de moderadores', evento, resultado];
  if (comando) partes.push(comando);
  return partes.join(' — ').slice(0, 2000);
}

function createGroupModeratorAudit({
  BotLog: LogModel = BotLog,
  logger = console,
  now = () => new Date(),
} = {}) {
  if (!LogModel || typeof LogModel.create !== 'function') {
    throw new TypeError('Auditoria de moderadores exige um modelo BotLog válido.');
  }

  async function registrarAuditoriaModerador({
    evento,
    grupoJid,
    atorJid,
    papelAtor,
    fase = 'autorizacao',
    alvoJids = [],
    comando = null,
    operacao = 'manage',
    resultado,
    motivo = null,
  } = {}) {
    const group = normalizarIdentificador(grupoJid);
    const actor = normalizarIdentificador(atorJid);
    const canonicalCommand = typeof comando === 'string'
      ? comando.trim().replace(/^[!.,/#]+/u, '').slice(0, 80) || null
      : null;

    if (!group || !group.endsWith('@g.us') || !actor) return false;
    if (!EVENTOS_AUDITORIA_MODERADOR.includes(evento)) return false;
    if (!RESULTADOS_AUDITORIA_MODERADOR.includes(resultado)) return false;
    if (!['administrador', 'moderador'].includes(papelAtor)) return false;
    if (!['autorizacao', 'execucao'].includes(fase)) return false;
    if (!OPERACOES_AUDITORIA_MODERADOR.includes(operacao)) return false;

    // Não aguarde operações do MongoDB enquanto a ligação estiver indisponível.
    if (LogModel.db && LogModel.db.readyState !== 1) return false;

    const targets = [...new Set(
      (Array.isArray(alvoJids) ? alvoJids : [alvoJids])
        .map(normalizarIdentificador)
        .filter(Boolean)
    )].slice(0, 10);
    const reason = typeof motivo === 'string' ? motivo.trim().slice(0, 300) : null;

    const audit = {
      versao: 1,
      evento,
      papelAtor,
      fase,
      comando: canonicalCommand,
      operacao,
      resultado,
      motivo: reason || null,
      atorJid: actor,
      alvosJids: targets.length ? targets : undefined,
    };

    try {
      await LogModel.create({
        tipo: resultado === 'negada' || resultado === 'falha' ? 'warn' : 'cmd',
        mensagem: criarMensagemAuditoria(evento, resultado, canonicalCommand),
        comando: canonicalCommand,
        usuario: actor,
        grupo: group,
        origem: 'tico-moderadores',
        timestamp: now(),
        auditoriaModerador: audit,
      });
      return true;
    } catch (error) {
      try {
        logger.error(
          '[TicoModeradoresAudit] Falha ao persistir auditoria:',
          error?.message || error
        );
      } catch {}
      return false;
    }
  }

  return Object.freeze({ registrarAuditoriaModerador });
}

const auditoriaPadrao = createGroupModeratorAudit();

module.exports = {
  EVENTOS_AUDITORIA_MODERADOR,
  RESULTADOS_AUDITORIA_MODERADOR,
  OPERACOES_AUDITORIA_MODERADOR,
  createGroupModeratorAudit,
  ...auditoriaPadrao,
};
