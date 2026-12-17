'use strict';

const GrupoConfig = require('../../models/GrupoConfig');
const { somenteGrupo, checkAdmin } = require('./helpers');
const {
  parseModerationModeArgument,
  normalizeModerationMode,
  describeModerationMode,
} = require('../../services/tico-security/moderation-consequence');
const {
  CONTENT_FILTERS,
  normalizarPalavraProibida,
} = require('../../services/tico-security/message-filter-moderation');
const { prefixoDoComando } = require('../../utils/tico-help');

const CONTENT_FILTER_COMMANDS = CONTENT_FILTERS.map(filter => filter.command);

function obterTextoComando(content = {}) {
  const documentContent = content.documentWithCaptionMessage?.message;
  return content.conversation ||
    content.extendedTextMessage?.text ||
    content.imageMessage?.caption ||
    content.videoMessage?.caption ||
    content.documentMessage?.caption ||
    documentContent?.extendedTextMessage?.text ||
    documentContent?.imageMessage?.caption ||
    documentContent?.videoMessage?.caption ||
    '';
}

function escaparRegex(value) {
  const especiais = '\\.^$|?*+()[]{}';
  return String(value).split('').map(char =>
    especiais.includes(char) ? '\\' + char : char
  ).join('');
}

function obterArgumentos(texto, comando, prefixo) {
  const pattern = new RegExp('^' + escaparRegex(prefixo) + escaparRegex(comando) + '(?:\\s+|$)', 'i');
  return texto.replace(pattern, '').trim().toLowerCase();
}

function obterEstadoFiltro(config, filtro) {
  const valor = config?.[filtro.activeField];
  if (valor == null && filtro.legacyActiveField) {
    return {
      ativo: config?.[filtro.legacyActiveField] === true,
      herdado: true,
    };
  }
  return { ativo: valor === true, herdado: false };
}

function getContentFilterDefinition(command) {
  return CONTENT_FILTERS.find(filter => filter.command === command) || null;
}

function invalidarCacheGrupo(jid) {
  try { require('../../router').invalidateGrupoConfigCache(jid); } catch {}
}

async function handleGerenciarPalavras(sock, msg, jid, filtro, argumentos, prefixo, config = null) {
  const atual = config || await GrupoConfig.findOne({ idGrupo: jid }).lean();
  const listaAtual = Array.isArray(atual?.[filtro.wordsField]) ? atual[filtro.wordsField] : [];

  if (argumentos === 'lista' || argumentos === 'list') {
    const linhas = listaAtual.length
      ? listaAtual.map((palavra, index) => (index + 1) + '. ' + palavra)
      : ['Nenhuma palavra proibida cadastrada.'];
    await sock.sendMessage(jid, {
      text: '🤬 *ANTI-PALAVRÃO — PALAVRAS PROIBIDAS*\n\n' + linhas.join('\n') +
        '\n\nTotal: *' + listaAtual.length + '*',
    }, { quoted: msg });
    return true;
  }

  const adicionar = argumentos.match(/^add\s+(.+)$/i);
  if (adicionar) {
    const palavra = normalizarPalavraProibida(adicionar[1]);
    if (!palavra || palavra.length > 80) {
      await sock.sendMessage(jid, {
        text: '⚠️ Informe uma palavra ou expressão de até 80 caracteres. Exemplo: *' + prefixo + 'antipalavra add palavra*.',
      }, { quoted: msg });
      return true;
    }
    if (listaAtual.some(item => normalizarPalavraProibida(item) === palavra)) {
      await sock.sendMessage(jid, { text: 'ℹ️ *' + palavra + '* já está na lista proibida.' }, { quoted: msg });
      return true;
    }
    if (listaAtual.length >= 100) {
      await sock.sendMessage(jid, { text: '⚠️ O limite de 100 palavras proibidas por grupo foi atingido.' }, { quoted: msg });
      return true;
    }
    await GrupoConfig.findOneAndUpdate(
      { idGrupo: jid },
      { $addToSet: { [filtro.wordsField]: palavra } },
      { upsert: true, returnDocument: 'after' },
    );
    invalidarCacheGrupo(jid);
    await sock.sendMessage(jid, {
      text: '✅ *' + palavra + '* foi adicionada à lista do Anti-Palavrão.\nTotal: *' + (listaAtual.length + 1) + '*.',
    }, { quoted: msg });
    return true;
  }

  const remover = argumentos.match(/^del\s+(.+)$/i);
  if (remover) {
    const palavra = normalizarPalavraProibida(remover[1]);
    if (!palavra) {
      await sock.sendMessage(jid, { text: '⚠️ Informe a palavra que deseja remover.' }, { quoted: msg });
      return true;
    }
    const novaLista = listaAtual.filter(item => normalizarPalavraProibida(item) !== palavra);
    if (novaLista.length === listaAtual.length) {
      await sock.sendMessage(jid, { text: 'ℹ️ *' + palavra + '* não está na lista proibida.' }, { quoted: msg });
      return true;
    }
    await GrupoConfig.findOneAndUpdate(
      { idGrupo: jid },
      { $set: { [filtro.wordsField]: novaLista } },
      { upsert: true, returnDocument: 'after' },
    );
    invalidarCacheGrupo(jid);
    await sock.sendMessage(jid, {
      text: '✅ *' + palavra + '* foi removida da lista do Anti-Palavrão.',
    }, { quoted: msg });
    return true;
  }

  return false;
}

async function handleModerationFilterConfig(sock, msg, content, jid, filtro) {
  const comando = filtro.command;
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, { text: '⚠️ Este comando só funciona em grupos.' }, { quoted: msg });
    return;
  }
  if (!await checkAdmin(sock, msg, jid, comando)) return;

  const texto = obterTextoComando(content);
  const prefixo = prefixoDoComando(texto, comando) || '!';
  const argumentos = obterArgumentos(texto, comando, prefixo);
  const config = await GrupoConfig.findOne({ idGrupo: jid }).lean();
  const estado = obterEstadoFiltro(config, filtro);
  const modo = normalizeModerationMode(config?.[filtro.modeField], filtro.defaultMode || 'adv_del');

  if (filtro.wordsField && argumentos) {
    const gerenciou = await handleGerenciarPalavras(sock, msg, jid, filtro, argumentos, prefixo, config);
    if (gerenciou) return;
  }

  if (!argumentos) {
    const herdado = estado.herdado
      ? '\n_Compatibilidade: o estado é herdado do Anti-Link principal._'
      : '';
    const palavras = filtro.wordsField
      ? '\nPalavras cadastradas: *' + (config?.[filtro.wordsField]?.length || 0) + '*'
      : '';
    const gestaoPalavras = filtro.wordsField
      ? '\nAdicionar: *' + prefixo + comando + ' add <palavra>*' +
        '\nRemover: *' + prefixo + comando + ' del <palavra>*' +
        '\nListar: *' + prefixo + comando + ' lista*'
      : '';
    await sock.sendMessage(jid, {
      text:
        (filtro.icone || filtro.icon || '🛡️') + ' *' + filtro.title + '*\n' +
        'Estado: ' + (estado.ativo ? '✅ Ativado' : '❌ Desativado') + '\n' +
        'Consequência: *' + describeModerationMode(modo) + '*\n' +
        palavras + herdado + '\n\n' +
        'Ativar: *' + prefixo + comando + ' on*\n' +
        'Desativar: *' + prefixo + comando + ' off*\n' +
        'Modos: *del*, *adv*, *ban* ou *adv del*.' + gestaoPalavras,
    }, { quoted: msg });
    return;
  }

  if (['on', 'ativar', 'ativado'].includes(argumentos)) {
    if (estado.ativo && !estado.herdado) {
      await sock.sendMessage(jid, { text: 'ℹ️ ' + filtro.title + ' já está ativado.' }, { quoted: msg });
      return;
    }
    await GrupoConfig.findOneAndUpdate(
      { idGrupo: jid },
      { $set: { [filtro.activeField]: true } },
      { upsert: true, returnDocument: 'after' },
    );
    invalidarCacheGrupo(jid);
    const avisoPalavras = filtro.wordsField && !(config?.[filtro.wordsField] || []).length
      ? '\n⚠️ Ainda não há palavras cadastradas. Use *' + prefixo + comando + ' add <palavra>*.'
      : '';
    await sock.sendMessage(jid, { text: '✅ *' + filtro.title + ' ativado!*' + avisoPalavras }, { quoted: msg });
    return;
  }

  if (['off', 'desativar', 'desativado'].includes(argumentos)) {
    if (!estado.ativo && !estado.herdado) {
      await sock.sendMessage(jid, { text: 'ℹ️ ' + filtro.title + ' já está desativado.' }, { quoted: msg });
      return;
    }
    await GrupoConfig.findOneAndUpdate(
      { idGrupo: jid },
      { $set: { [filtro.activeField]: false } },
      { upsert: true, returnDocument: 'after' },
    );
    invalidarCacheGrupo(jid);
    await sock.sendMessage(jid, { text: '❌ *' + filtro.title + ' desativado.*' }, { quoted: msg });
    return;
  }

  const novoModo = parseModerationModeArgument(argumentos);
  if (novoModo) {
    await GrupoConfig.findOneAndUpdate(
      { idGrupo: jid },
      { $set: { [filtro.modeField]: novoModo } },
      { upsert: true, returnDocument: 'after' },
    );
    invalidarCacheGrupo(jid);
    await sock.sendMessage(jid, {
      text:
        '✅ Consequência do *' + filtro.title + '* definida: *' +
        describeModerationMode(novoModo) + '*.' +
        '\nEstado atual: ' + (estado.ativo ? '✅ Ativado' : '❌ Desativado') + '.',
    }, { quoted: msg });
    return;
  }

  await sock.sendMessage(jid, {
    text:
      '⚠️ Opção inválida para *' + filtro.title + '*.' +
      '\nUse *' + prefixo + comando + ' on*, *off*, *del*, *adv*, *ban* ou *adv del*.' +
      (filtro.wordsField ? '\nPalavras: *add <palavra>*, *del <palavra>* ou *lista*.' : ''),
  }, { quoted: msg });
}

module.exports = {
  CONTENT_FILTER_COMMANDS,
  getContentFilterDefinition,
  obterTextoComando,
  obterArgumentos,
  obterEstadoFiltro,
  handleModerationFilterConfig,
};
