'use strict';

const { prefixoDoComando } = require('../../utils/formatting/tico-help');

function obterTextoMensagem(msg) {
  let atual = msg?.message;
  for (let profundidade = 0; profundidade < 8 && atual && typeof atual === 'object'; profundidade++) {
    const textos = [
      atual.conversation,
      atual.extendedTextMessage?.text,
      atual.imageMessage?.caption,
      atual.videoMessage?.caption,
      atual.documentMessage?.caption,
      atual.documentWithCaptionMessage?.message?.documentMessage?.caption,
    ];
    const encontrado = textos.find(valor => typeof valor === 'string' && valor.trim());
    if (encontrado) return encontrado.trim();

    atual = atual.ephemeralMessage?.message ||
      atual.viewOnceMessage?.message ||
      atual.viewOnceMessageV2?.message ||
      atual.viewOnceMessageV2Extension?.message ||
      atual.documentWithCaptionMessage?.message;
  }
  return '';
}

function extrairArgumentos(texto, comando) {
  const bruto = String(texto || '').trim();
  if (!bruto || !'!.,/#'.includes(bruto[0])) return bruto;
  const restante = bruto.slice(1);
  const nome = String(comando || '');
  if (restante.slice(0, nome.length).toLowerCase() !== nome.toLowerCase()) return bruto;
  const proximo = restante[nome.length] || '';
  return proximo && !/\s/u.test(proximo) ? bruto : restante.slice(nome.length).trim();
}

function comandoDoGrupo(msg, nome, argumentos = '') {
  const texto = obterTextoMensagem(msg);
  const prefixo = prefixoDoComando(texto, nome);
  return prefixo + nome + (argumentos ? ' ' + argumentos : '');
}

function obterMencoesMensagem(msg) {
  let atual = msg?.message;
  const mencoes = new Set();

  for (let profundidade = 0; profundidade < 8 && atual && typeof atual === 'object'; profundidade++) {
    const contextos = [
      atual.extendedTextMessage?.contextInfo,
      atual.imageMessage?.contextInfo,
      atual.videoMessage?.contextInfo,
      atual.documentMessage?.contextInfo,
      atual.documentWithCaptionMessage?.message?.extendedTextMessage?.contextInfo,
    ];
    for (const contexto of contextos) {
      for (const jid of Array.isArray(contexto?.mentionedJid) ? contexto.mentionedJid : []) {
        if (typeof jid === 'string' && jid.includes('@')) mencoes.add(jid);
      }
    }

    atual = atual.ephemeralMessage?.message ||
      atual.viewOnceMessage?.message ||
      atual.viewOnceMessageV2?.message ||
      atual.viewOnceMessageV2Extension?.message ||
      atual.documentWithCaptionMessage?.message;
  }

  return [...mencoes];
}

module.exports = {
  obterTextoMensagem,
  extrairArgumentos,
  comandoDoGrupo,
  obterMencoesMensagem,
};
