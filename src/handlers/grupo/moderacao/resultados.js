'use strict';

const { evaluateParticipantResults } = require('../../../utils/groups/participant-operation-result');

function avaliarResultadoRemocao(resposta, participantes, aliasesByJid = new Map()) {
  return evaluateParticipantResults(resposta, participantes, { aliasesByJid }).map(resultado => ({
    jid: resultado.jid,
    ok: resultado.confirmed,
    status: resultado.status == null ? 'sem confirmação' : String(resultado.status),
    resposta: resultado.response,
  }));
}

function descreverFalhaRemocao(resultado) {
  if (resultado.status === '403' || resultado.status === '401') {
    return 'WhatsApp recusou a remoção (status ' + resultado.status + '). Verifique se o Tico é administrador e se o alvo não é administrador protegido.';
  }
  if (resultado.status === '404') {
    return 'O participante não está mais no grupo ou o identificador não foi reconhecido pelo WhatsApp (status 404).';
  }
  if (resultado.status === 'sem confirmação') {
    return 'O WhatsApp não confirmou a remoção.';
  }
  return 'O WhatsApp retornou status ' + resultado.status + '.';
}

function descreverFalhaCargo(resultado, acao) {
  const nomeAcao = acao === 'promote' ? 'promo\u00e7\u00e3o' : 'rebaixamento';
  if (resultado.status === '403' || resultado.status === '401') {
    return 'O WhatsApp recusou a ' + nomeAcao + ' (status ' + resultado.status + '). Verifique se o Tico Bot \u00e9 administrador e se o participante pode receber esta altera\u00e7\u00e3o.';
  }
  if (resultado.status === '404') {
    return 'O participante n\u00e3o est\u00e1 mais no grupo ou n\u00e3o foi reconhecido pelo WhatsApp (status 404).';
  }
  if (resultado.status === 'sem confirma\u00e7\u00e3o') {
    return 'O WhatsApp n\u00e3o confirmou a ' + nomeAcao + '.';
  }
  return 'O WhatsApp retornou status ' + resultado.status + ' ao tentar realizar a ' + nomeAcao + '.';
}

module.exports = { avaliarResultadoRemocao, descreverFalhaRemocao, descreverFalhaCargo };
