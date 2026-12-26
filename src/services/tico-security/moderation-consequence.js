'use strict';

const crypto = require('node:crypto');
const { normalizarJidUsuario } = require('../../utils/jid');

const MODES = Object.freeze(['del', 'adv', 'ban', 'adv_del']);

const MODE_ALIASES = new Map([
  ['del', 'del'],
  ['delete', 'del'],
  ['apagar', 'del'],
  ['adv', 'adv'],
  ['advertir', 'adv'],
  ['ban', 'ban'],
  ['banir', 'ban'],
  ['adv del', 'adv_del'],
  ['del adv', 'adv_del'],
  ['adv_del', 'adv_del'],
  ['advertir apagar', 'adv_del'],
  ['apagar advertir', 'adv_del'],
]);

const AUDIT_OPERATION = Object.freeze({
  delete: { etapa: 'exclusao', acao: 'excluiu-mensagem', operacao: 'excluir-mensagem' },
  remove: { etapa: 'remocao', acao: 'removeu-participante', operacao: 'remover-participante' },
  warn: { etapa: 'notificacao', acao: 'enviou-notificacao', operacao: 'advertir' },
  notify: { etapa: 'notificacao', acao: 'enviou-notificacao', operacao: 'notificar' },
});

function normalizarArgumentoModo(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
}

function normalizeModerationMode(value, fallback = 'adv_del') {
  const mode = MODE_ALIASES.get(normalizarArgumentoModo(value));
  return mode || (MODES.includes(fallback) ? fallback : 'adv_del');
}

/**
 * Une os modos de vários filtros numa única consequência para a mesma mensagem.
 * Banimento prevalece; advertência e exclusão são combinadas sem duplicação.
 */
function combineModerationModes(modes = []) {
  const actions = { delete: false, warn: false, ban: false };
  for (const rawMode of modes) {
    const mode = normalizeModerationMode(rawMode);
    if (mode === 'ban') actions.ban = true;
    else if (mode === 'del') actions.delete = true;
    else if (mode === 'adv') actions.warn = true;
    else if (mode === 'adv_del') {
      actions.delete = true;
      actions.warn = true;
    }
  }

  if (actions.ban) return 'ban';
  if (actions.delete && actions.warn) return 'adv_del';
  if (actions.warn) return 'adv';
  return actions.delete ? 'del' : null;
}

function parseModerationModeArgument(value) {
  return MODE_ALIASES.get(normalizarArgumentoModo(value)) || null;
}

function describeModerationMode(value) {
  const mode = normalizeModerationMode(value);
  return ({
    del: 'Somente apagar a mensagem',
    adv: 'Somente advertir o participante',
    ban: 'Remover o participante e apagar a mensagem',
    adv_del: 'Advertir e apagar a mensagem',
  })[mode];
}

function obterDetalhesRespostaRemocao(response, participantJid, participantAlternateJids = []) {
  const entries = Array.isArray(response)
    ? response
    : response && typeof response === 'object'
      ? [response]
      : [];
  const expectedIdentities = new Set([
    participantJid,
    ...(Array.isArray(participantAlternateJids)
      ? participantAlternateJids
      : [participantAlternateJids]),
  ].map(normalizarJidUsuario).filter(Boolean));

  let primeiroStatus = null;
  let primeiraCorrespondencia = null;

  for (const entry of entries) {
    const status = Number(entry?.status);
    const statusValido = Number.isFinite(status) && status >= 200 && status < 300;
    const identity = entry?.jid || entry?.id || entry?.participant;
    const identityPresent = typeof identity === 'string' && identity.length > 0;
    const identityMatches = !identityPresent ||
      expectedIdentities.has(normalizarJidUsuario(identity));

    if (Number.isFinite(status) && primeiroStatus === null) {
      primeiroStatus = String(Math.trunc(status));
      primeiraCorrespondencia = identityPresent ? identityMatches : null;
    }

    // Mantém a compatibilidade com respostas Baileys sem JID, desde que a
    // operação enviada tenha um único participante validado como destino.
    if (statusValido && identityMatches) {
      return {
        confirmado: true,
        codigoResposta: String(Math.trunc(status)),
        alvoCorrespondenteResposta: identityPresent ? true : null,
      };
    }
  }

  return {
    confirmado: false,
    codigoResposta: primeiroStatus,
    alvoCorrespondenteResposta: primeiraCorrespondencia,
  };
}

function responseConfirmsRemoval(response, participantJid, participantAlternateJids = []) {
  return obterDetalhesRespostaRemocao(
    response,
    participantJid,
    participantAlternateJids,
  ).confirmado;
}

function obterCodigoResposta(response) {
  const entries = Array.isArray(response)
    ? response
    : response && typeof response === 'object'
      ? [response]
      : [];
  for (const entry of entries) {
    const status = Number(entry?.status);
    if (Number.isFinite(status) && status >= 0 && status <= 999) {
      return String(Math.trunc(status));
    }
  }
  return null;
}

function obterHashIdResposta(response) {
  const candidate = response?.key?.id || response?.messageId || response?.requestId;
  if (typeof candidate !== 'string' || !candidate.trim()) return null;
  return crypto.createHash('sha256').update(candidate.trim()).digest('hex').slice(0, 32);
}

function tipoIdentidadeAlvo(jid) {
  const domain = String(jid || '').split('@')[1]?.toLowerCase();
  if (domain === 's.whatsapp.net') return 'pn';
  if (domain === 'lid') return 'lid';
  return 'nao-aplicavel';
}

function normalizarFontesFiltros(values = []) {
  return [...new Set((Array.isArray(values) ? values : [values])
    .map(value => String(value || '').trim().toLowerCase())
    .filter(value => /^[a-z][a-z0-9_-]{0,47}$/u.test(value)))].slice(0, 12);
}

function registrarAuditoriaModeracao({
  antiLinkAudit,
  auditContext,
  etapa,
  acao,
  resultado,
  motivo,
  moderacao,
}) {
  if (!antiLinkAudit || !auditContext ||
      typeof antiLinkAudit.registrarModeracao !== 'function') return false;
  try {
    return antiLinkAudit.registrarModeracao({
      contexto: auditContext,
      etapa,
      acao,
      resultado,
      motivo,
      moderacao,
    });
  } catch {
    return false;
  }
}

function criarDadosAuditoria({
  operacao,
  estado,
  modoSolicitado,
  modoExecutado,
  fontesFiltros,
  tentativa,
  contingencia = false,
  alvoTipo = 'nao-aplicavel',
  codigoResposta = null,
  idRespostaHash = null,
  respostaRecebida = null,
  alvoCorrespondenteResposta = null,
  confirmadoPeloWhatsapp = null,
  consequenciaFinal = null,
}) {
  return {
    operacao,
    estado,
    modoSolicitado,
    modoExecutado,
    fontesFiltros: normalizarFontesFiltros(fontesFiltros),
    tentativa,
    contingencia,
    alvoTipo,
    codigoResposta,
    idRespostaHash,
    respostaRecebida,
    alvoCorrespondenteResposta,
    confirmadoPeloWhatsapp,
    consequenciaFinal,
  };
}

function registrarTentativaOperacao(audit, detalhes) {
  const meta = AUDIT_OPERATION[detalhes.tipo];
  if (!meta) return;
  registrarAuditoriaModeracao({
    ...audit,
    etapa: meta.etapa,
    acao: meta.acao,
    resultado: 'iniciado',
    motivo: detalhes.motivoTentativa,
    moderacao: criarDadosAuditoria({
      ...detalhes,
      operacao: meta.operacao,
      estado: 'solicitada',
      tentativa: true,
      respostaRecebida: false,
      codigoResposta: null,
      idRespostaHash: null,
      alvoCorrespondenteResposta: null,
      confirmadoPeloWhatsapp: null,
    }),
  });
}

function registrarResultadoOperacao(audit, detalhes) {
  const meta = AUDIT_OPERATION[detalhes.tipo];
  if (!meta) return;
  registrarAuditoriaModeracao({
    ...audit,
    etapa: meta.etapa,
    acao: meta.acao,
    resultado: detalhes.resultado,
    motivo: detalhes.motivo,
    moderacao: criarDadosAuditoria({
      ...detalhes,
      operacao: meta.operacao,
      estado: detalhes.estado,
      tentativa: true,
    }),
  });
}

function determinarConsequenciaFinal(result) {
  if (result.removed) {
    return result.deleted
      ? 'participante-removido-mensagem-apagada'
      : 'participante-removido-mensagem-nao-apagada';
  }
  if (result.warned && result.deleted) return 'mensagem-apagada-e-advertencia-enviada';
  if (result.warned && result.mode === 'adv_del') {
    return 'advertencia-enviada-sem-exclusao-confirmada';
  }
  if (result.warned) return 'advertencia-enviada';
  if (result.banFallbackAttempted || result.mode === 'ban') {
    return 'remocao-nao-confirmada';
  }
  if (result.deleted) return 'mensagem-apagada';
  if (result.failures.length) return 'falha';
  return 'nenhuma';
}

/**
 * Envia notificações ligadas a uma consequência já executada e audita a chamada.
 * O texto e os JIDs presentes no payload nunca são copiados para o BotLog.
 */
async function sendModerationNotification({
  send,
  antiLinkAudit = null,
  auditContext = null,
  mode = null,
  filterSources = [],
  participantJid = null,
  contingency = false,
  reason = 'notificacao-de-moderacao',
} = {}) {
  if (typeof send !== 'function') {
    throw new TypeError('A função de envio da notificação é obrigatória.');
  }

  const audit = { antiLinkAudit, auditContext };
  const shared = {
    modoSolicitado: MODES.includes(mode) ? mode : null,
    modoExecutado: MODES.includes(mode) ? mode : null,
    fontesFiltros: filterSources,
    alvoTipo: tipoIdentidadeAlvo(participantJid),
    contingencia: contingency,
  };
  registrarTentativaOperacao(audit, {
    tipo: 'notify',
    ...shared,
    motivoTentativa: reason,
  });

  try {
    const response = await send();
    registrarResultadoOperacao(audit, {
      tipo: 'notify',
      ...shared,
      estado: 'concluida',
      resultado: 'sucesso',
      motivo: 'notificacao-enviada',
      respostaRecebida: true,
      codigoResposta: obterCodigoResposta(response),
      idRespostaHash: obterHashIdResposta(response),
    });
    return { sent: true, response };
  } catch (error) {
    registrarResultadoOperacao(audit, {
      tipo: 'notify',
      ...shared,
      estado: 'falhou',
      resultado: 'falha',
      motivo: 'falha-ao-enviar-notificacao',
      respostaRecebida: false,
      codigoResposta: null,
      idRespostaHash: null,
    });
    return { sent: false, error };
  }
}

async function applyModerationConsequence({
  sock,
  msg,
  jid,
  mode = 'adv_del',
  participantJid = null,
  participantAlternateJids = [],
  warningText = '⚠️ Esta mensagem violou uma regra de moderação do grupo.',
  mentions = [],
  failureLabel = 'moderação',
  groupStatus = false,
  banOnDeleteFailure = false,
  antiLinkAudit = null,
  auditContext = null,
  filterSources = [],
}) {
  if (!sock || typeof sock.sendMessage !== 'function') {
    throw new TypeError('Socket inválido para executar a consequência de moderação.');
  }
  if (!msg?.key || !jid) {
    throw new TypeError('Mensagem ou grupo inválido para executar a consequência de moderação.');
  }

  const selectedMode = normalizeModerationMode(mode);
  const audit = { antiLinkAudit, auditContext };
  const fontes = normalizarFontesFiltros(filterSources);
  const alvoTipo = tipoIdentidadeAlvo(participantJid);
  const result = {
    mode: selectedMode,
    removed: false,
    deleted: false,
    warned: false,
    banFallbackAttempted: false,
    failures: [],
  };

  registrarAuditoriaModeracao({
    ...audit,
    etapa: 'decisao',
    acao: 'decidiu',
    resultado: 'iniciado',
    motivo: 'pedido-de-moderacao-registado',
    moderacao: criarDadosAuditoria({
      operacao: 'nenhuma',
      estado: 'solicitada',
      modoSolicitado: selectedMode,
      modoExecutado: selectedMode,
      fontesFiltros: fontes,
      tentativa: false,
      alvoTipo,
    }),
  });

  async function removerParticipante(contingencia) {
    const shared = {
      modoSolicitado: selectedMode,
      modoExecutado: 'ban',
      fontesFiltros: fontes,
      contingencia,
      alvoTipo,
    };
    registrarTentativaOperacao(audit, {
      tipo: 'remove',
      ...shared,
      motivoTentativa: contingencia
        ? 'remocao-de-contingencia-solicitada'
        : 'remocao-solicitada',
    });

    if (!participantJid || typeof sock.groupParticipantsUpdate !== 'function') {
      result.failures.push('Não foi possível identificar o participante para remoção.');
      registrarResultadoOperacao(audit, {
        tipo: 'remove',
        ...shared,
        estado: 'falhou',
        resultado: 'falha',
        motivo: 'alvo-validado-ou-api-de-remocao-indisponivel',
        respostaRecebida: false,
        confirmadoPeloWhatsapp: false,
        alvoCorrespondenteResposta: false,
      });
      return;
    }

    try {
      const response = await sock.groupParticipantsUpdate(jid, [participantJid], 'remove');
      const confirmation = obterDetalhesRespostaRemocao(
        response,
        participantJid,
        participantAlternateJids,
      );
      result.removed = confirmation.confirmado;
      if (!result.removed) {
        result.failures.push(contingencia
          ? 'O WhatsApp não confirmou o banimento após falha ao apagar a mensagem.'
          : 'O WhatsApp não confirmou a remoção do participante.');
      }
      registrarResultadoOperacao(audit, {
        tipo: 'remove',
        ...shared,
        estado: result.removed ? 'confirmada' : 'nao-confirmada',
        resultado: result.removed ? 'sucesso' : 'nao-confirmado',
        motivo: result.removed
          ? 'remocao-confirmada-pela-resposta'
          : 'resposta-nao-confirmou-remocao-do-alvo',
        respostaRecebida: true,
        codigoResposta: confirmation.codigoResposta,
        alvoCorrespondenteResposta: confirmation.alvoCorrespondenteResposta,
        confirmadoPeloWhatsapp: result.removed,
      });
    } catch (error) {
      result.failures.push(error?.message || 'Falha ao remover o participante.');
      registrarResultadoOperacao(audit, {
        tipo: 'remove',
        ...shared,
        estado: 'falhou',
        resultado: 'falha',
        motivo: 'chamada-de-remocao-falhou',
        respostaRecebida: false,
        confirmadoPeloWhatsapp: false,
      });
    }
  }

  if (selectedMode === 'ban') {
    await removerParticipante(false);
  }

  if (selectedMode === 'del' || selectedMode === 'ban' || selectedMode === 'adv_del') {
    const shared = {
      modoSolicitado: selectedMode,
      modoExecutado: selectedMode,
      fontesFiltros: fontes,
      contingencia: false,
      alvoTipo,
    };
    registrarTentativaOperacao(audit, {
      tipo: 'delete',
      ...shared,
      motivoTentativa: 'exclusao-de-mensagem-solicitada',
    });

    try {
      let response;
      if (groupStatus === true) {
        if (!jid.endsWith('@g.us') || msg.key.remoteJid !== jid) {
          throw new TypeError('O Status de grupo não corresponde ao grupo de destino.');
        }
        response = await sock.sendMessage(jid, { delete: msg.key }, { groupStatus: true });
      } else {
        response = await sock.sendMessage(jid, { delete: msg.key });
      }
      result.deleted = true;
      registrarResultadoOperacao(audit, {
        tipo: 'delete',
        ...shared,
        estado: 'concluida',
        resultado: 'sucesso',
        motivo: 'chamada-de-exclusao-concluida',
        respostaRecebida: true,
        codigoResposta: obterCodigoResposta(response),
        idRespostaHash: obterHashIdResposta(response),
      });
    } catch (error) {
      result.failures.push(error?.message || 'Falha ao apagar a mensagem.');
      registrarResultadoOperacao(audit, {
        tipo: 'delete',
        ...shared,
        estado: 'falhou',
        resultado: 'falha',
        motivo: 'chamada-de-exclusao-falhou',
        respostaRecebida: false,
      });
    }
  }

  // Quando o Anti-Link não consegue apagar a mensagem, a identidade do autor
  // já foi validada pela metadata do grupo. A remoção de contingência também
  // cobre o caso em que o evento principal chega antes da Sentinela e é deduplicado.
  if (
    banOnDeleteFailure === true &&
    selectedMode !== 'ban' &&
    selectedMode !== 'adv' &&
    result.deleted === false
  ) {
    result.banFallbackAttempted = true;
    await removerParticipante(true);
  }

  if ((selectedMode === 'adv' || selectedMode === 'adv_del') && !result.removed) {
    const shared = {
      modoSolicitado: selectedMode,
      modoExecutado: selectedMode,
      fontesFiltros: fontes,
      contingencia: false,
      alvoTipo,
    };
    registrarTentativaOperacao(audit, {
      tipo: 'warn',
      ...shared,
      motivoTentativa: 'advertencia-solicitada',
    });
    try {
      const response = await sock.sendMessage(jid, {
        text: warningText,
        ...(Array.isArray(mentions) && mentions.length ? { mentions } : {}),
      }, { quoted: msg });
      result.warned = true;
      registrarResultadoOperacao(audit, {
        tipo: 'warn',
        ...shared,
        estado: 'concluida',
        resultado: 'sucesso',
        motivo: 'advertencia-enviada',
        respostaRecebida: true,
        codigoResposta: obterCodigoResposta(response),
        idRespostaHash: obterHashIdResposta(response),
      });
    } catch (error) {
      result.failures.push(error?.message || 'Falha ao enviar a advertência.');
      registrarResultadoOperacao(audit, {
        tipo: 'warn',
        ...shared,
        estado: 'falhou',
        resultado: 'falha',
        motivo: 'falha-ao-enviar-advertencia',
        respostaRecebida: false,
      });
    }
  }

  const consequence = determinarConsequenciaFinal(result);
  const finalResult = consequence === 'nenhuma'
    ? 'ignorado'
    : consequence.includes('nao-confirmada')
      ? 'nao-confirmado'
      : consequence === 'falha'
        ? 'falha'
        : 'sucesso';
  registrarAuditoriaModeracao({
    ...audit,
    etapa: 'decisao',
    acao: 'decidiu',
    resultado: finalResult,
    motivo: 'resultado-final-da-moderacao',
    moderacao: criarDadosAuditoria({
      operacao: 'nenhuma',
      estado: 'nao-aplicavel',
      modoSolicitado: selectedMode,
      modoExecutado: selectedMode,
      fontesFiltros: fontes,
      tentativa: false,
      alvoTipo,
      consequenciaFinal: consequence,
    }),
  });

  if (result.failures.length) {
    console.warn(
      '[ModerationConsequence] Falha ao executar ' + failureLabel + ':',
      result.failures.join(' '),
    );
  }

  return result;
}

module.exports = {
  MODES,
  normalizeModerationMode,
  combineModerationModes,
  parseModerationModeArgument,
  describeModerationMode,
  obterDetalhesRespostaRemocao,
  responseConfirmsRemoval,
  sendModerationNotification,
  applyModerationConsequence,
};
