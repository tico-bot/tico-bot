'use strict';

const crypto = require('node:crypto');

const ORIGENS_SOCKET = Object.freeze({
  'tico-principal': 'Tico principal',
  sentinela: 'Tico Sentinela',
});

const WRAPPERS_MENSAGEM = new Set([
  'ephemeralMessage',
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  'documentWithCaptionMessage',
  'deviceSentMessage',
  'editedMessage',
  'associatedChildMessage',
]);

function classificarJid(jid) {
  const dominio = String(jid || '').split('@')[1] || '';
  if (dominio === 'g.us') return 'g.us';
  if (dominio === 's.whatsapp.net') return 's.whatsapp.net';
  if (dominio === 'lid') return 'lid';
  if (dominio === 'broadcast') return 'broadcast';
  return dominio ? 'outro' : 'unknown';
}

function extrairTiposMensagem(message) {
  const encontrados = new Set();
  const visitados = new Set();

  function visitar(conteudo, profundidade = 0) {
    if (!conteudo || typeof conteudo !== 'object' || profundidade > 6 || visitados.has(conteudo)) {
      return;
    }
    visitados.add(conteudo);

    for (const [campo, valor] of Object.entries(conteudo)) {
      if (campo === 'conversation' || campo === 'messageContextInfo' || /^[A-Za-z][A-Za-z0-9_]{0,79}Message$/u.test(campo)) {
        encontrados.add(campo);
      }
      if (WRAPPERS_MENSAGEM.has(campo) && valor && typeof valor === 'object') {
        visitar(valor.message, profundidade + 1);
      }
    }
  }

  visitar(message?.message);
  return [...encontrados].slice(0, 20);
}

function criarContextoAuditoria(message, now = () => new Date()) {
  const grupoJid = String(message?.key?.remoteJid || '').trim();
  if (!grupoJid.endsWith('@g.us')) return null;

  const mensagemId = String(message?.key?.id || '').trim() || null;
  const recebidoEm = now();
  const seed = mensagemId
    ? grupoJid + '\u0000' + mensagemId
    : grupoJid + '\u0000sem-id\u0000' + crypto.randomUUID();
  const digest = crypto.createHash('sha256').update(seed).digest('hex');

  return {
    incidenteId: 'al-' + digest.slice(0, 61),
    correlacaoId: (mensagemId ? 'wa' : 'wa-sem-id') + '-' + digest,
    mensagemId,
    grupoJid,
    recebidoEm,
    tiposMensagem: extrairTiposMensagem(message),
    correlacaoConfiavel: Boolean(mensagemId),
  };
}

function createAntiLinkAuditLogger({
  BotLog = require('../../models/BotLog'),
  logger = console,
  now = () => new Date(),
  enabled = false,
} = {}) {
  if (!BotLog || typeof BotLog.create !== 'function') {
    throw new TypeError('Auditoria Anti-Link exige um modelo BotLog válido.');
  }

  let enabledState = Boolean(enabled);
  let ordemRecepcaoProcesso = 0;
  let warnedDbUnavailable = false;

  function isEnabled() {
    return enabledState;
  }

  function setEnabled(value) {
    enabledState = Boolean(value);
    return enabledState;
  }

  function persistir({
    contexto,
    ator,
    origemSocket,
    etapa,
    acao,
    resultado,
    motivo,
    recepcao,
    analise,
    deteccao,
    configuracao,
    identidade,
    moderacao,
    timestampEvento = null,
  }) {
    if (!enabledState || !contexto) return false;

    const connectionState = BotLog.db?.readyState;
    if (connectionState !== undefined && connectionState !== 1) {
      if (!warnedDbUnavailable) {
        warnedDbUnavailable = true;
        logger.warn?.('[Anti-Link/Auditoria] MongoDB indisponível; eventos de investigação não serão persistidos enquanto a ligação não recuperar.');
      }
      return false;
    }
    warnedDbUnavailable = false;

    const timestamp = timestampEvento || now();
    const record = {
      tipo: resultado === 'falha' ? 'erro' : 'info',
      mensagem: '[Anti-Link/Auditoria] ' +
        (ORIGENS_SOCKET[origemSocket] || 'Sistema') + ' — ' + etapa,
      grupo: contexto.grupoJid,
      origem: ORIGENS_SOCKET[origemSocket] || 'Anti-Link',
      timestamp,
      auditoriaAntiLink: {
        incidenteId: contexto.incidenteId,
        correlacaoId: contexto.correlacaoId,
        mensagemId: contexto.mensagemId,
        etapa,
        ator,
        origemSocket,
        sentinelaId: origemSocket==='sentinela'?(contexto.sentinelaId||null):null,
        acao,
        resultado,
        motivo: motivo || null,
        tiposMensagem: contexto.tiposMensagem,
        recepcao,
        analise,
        deteccao,
        configuracao,
        identidade,
        moderacao,
      },
    };

    try {
      Promise.resolve(BotLog.create(record)).catch(error => {
        logger.warn?.(
          '[Anti-Link/Auditoria] Falha ao guardar evento:',
          error?.code || error?.name || 'erro',
        );
      });
      return true;
    } catch (error) {
      logger.warn?.(
        '[Anti-Link/Auditoria] Falha ao preparar evento:',
        error?.code || error?.name || 'erro',
      );
      return false;
    }
  }

  function registrarRecepcaoSocket({
    origemSocket,
    sentinelaId=null,
    tipoUpsert,
    message,
    elegivelPorPolitica = false,
    elegivelParaProcessamento = false,
    motivoElegibilidade = null,
    socketPrincipalDisponivel = null,
    recebidoEm = null,
  } = {}) {
    if (!enabledState || !Object.hasOwn(ORIGENS_SOCKET, origemSocket)) return null;

    const contexto = criarContextoAuditoria(message, () => recebidoEm || now());
    if (!contexto) return null;
    contexto.origemSocket = origemSocket;
    contexto.sentinelaId=origemSocket==='sentinela'&&['sentinela-1','sentinela-2'].includes(sentinelaId)?sentinelaId:null;

    const recepcao = {
      ordemRecepcaoProcesso: ++ordemRecepcaoProcesso,
      tipoUpsert: String(tipoUpsert || 'unknown').slice(0, 32),
      elegivelPorPolitica: Boolean(elegivelPorPolitica),
      elegivelParaProcessamento: Boolean(elegivelParaProcessamento),
      motivoElegibilidade: motivoElegibilidade || null,
      payloadDisponivel: Boolean(message?.message),
      fromMe: typeof message?.key?.fromMe === 'boolean' ? message.key.fromMe : null,
      tipoJidConversa: classificarJid(message?.key?.remoteJid),
      idMensagemDisponivel: Boolean(contexto.mensagemId),
      correlacaoConfiavel: contexto.correlacaoConfiavel,
      socketPrincipalDisponivel:
        typeof socketPrincipalDisponivel === 'boolean' ? socketPrincipalDisponivel : null,
      receivedAt: contexto.recebidoEm,
    };

    persistir({
      contexto,
      ator: origemSocket,
      origemSocket,
      etapa: 'recepcao',
      acao: 'recebeu-mensagem',
      resultado: elegivelParaProcessamento ? 'iniciado' : 'ignorado',
      motivo: motivoElegibilidade,
      recepcao,
      timestampEvento: contexto.recebidoEm,
    });

    return contexto;
  }

  function registrarEncaminhamento({ contexto, sucesso = true, motivo = null } = {}) {
    if (!contexto) return false;
    return persistir({
      contexto,
      ator: 'sentinela',
      origemSocket: 'sentinela',
      etapa: 'encaminhamento',
      acao: 'encaminhou',
      resultado: sucesso ? 'sucesso' : 'falha',
      motivo: motivo || (sucesso ? 'chamada-concluida' : 'falha-no-encaminhamento'),
    });
  }

  function registrarEtapaAntiLink({
    contexto,
    etapa,
    acao = 'analisou',
    resultado = 'sucesso',
    motivo = null,
    analise = undefined,
    deteccao = undefined,
    configuracao = undefined,
    identidade = undefined,
  } = {}) {
    if (!contexto) return false;
    return persistir({
      contexto,
      ator: 'anti-link',
      origemSocket: contexto.origemSocket || null,
      etapa,
      acao,
      resultado,
      motivo,
      analise,
      deteccao,
      configuracao,
      identidade,
    });
  }

  function registrarModeracao({ contexto, etapa, acao, resultado, motivo = null, moderacao } = {}) {
    if (!contexto || !moderacao || typeof moderacao !== 'object') return false;
    return persistir({
      contexto,
      ator: 'tico-principal',
      origemSocket: contexto.origemSocket || 'tico-principal',
      etapa,
      acao,
      resultado,
      motivo,
      moderacao,
    });
  }

  return Object.freeze({
    registrarRecepcaoSocket,
    registrarEncaminhamento,
    registrarEtapaAntiLink,
    registrarModeracao,
    isEnabled,
    setEnabled,
  });
}

module.exports = {
  ORIGENS_SOCKET,
  classificarJid,
  extrairTiposMensagem,
  criarContextoAuditoria,
  createAntiLinkAuditLogger,
};
