'use strict';

const { normalizarJidUsuario } = require('../../../utils/identity');

function avaliarResultadoRemocao(resposta, participantes) {
  const entradas = Array.isArray(resposta)
    ? resposta
    : resposta && typeof resposta === 'object'
      ? [resposta]
      : [];

  return participantes.map((jid, indice) => {
    const alvo = normalizarJidUsuario(jid);
    let entrada = entradas.find(item => {
      const ids = [item?.jid, item?.id, item?.participant]
        .filter(value => typeof value === 'string')
        .map(normalizarJidUsuario)
        .filter(Boolean);
      return alvo && ids.includes(alvo);
    });

    // A resposta do Baileys costuma preservar a ordem do lote. Usa o índice
    // apenas quando a resposta não inclui o JID e o tamanho coincide.
    const porIndice = entradas[indice];
    const temIdentificador = porIndice?.jid || porIndice?.id || porIndice?.participant;
    if (!entrada && !temIdentificador && entradas.length === participantes.length) {
      entrada = entradas[indice];
    }

    const status = entrada?.status === undefined || entrada?.status === null
      ? ''
      : String(entrada.status);
    return {
      jid,
      ok: status === '200',
      status: status || 'sem confirmação',
      resposta: entrada,
    };
  });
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
