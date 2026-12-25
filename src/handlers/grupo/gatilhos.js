'use strict';

const GrupoConfig = require('../../models/GrupoConfig');
const GatilhoGrupo = require('../../models/groups/GatilhoGrupo');
const { somenteGrupo, checkAdmin } = require('./helpers');
const { getSenderJid, normalizarJid, normalizarJidUsuario } = require('../../utils/identity');
const {
  normalizarGatilho,
  invalidarCacheGatilhos,
} = require('../../services/tico-security/gatilhos');

const MAX_GATILHOS_POR_GRUPO = 30;
const MAX_FRASE = 80;
const MAX_RESPOSTA = 500;

function invalidarCacheGrupo(jid) {
  try {
    require('../../router').invalidateGrupoConfigCache(jid);
  } catch {}
}

function obterFraseEResposta(argumentos) {
  const valor = String(argumentos || '').replace(/^add\s+/i, '').trim();
  const separador = valor.indexOf('|');
  if (separador < 0) return null;

  return {
    frase: valor.slice(0, separador).trim(),
    resposta: valor.slice(separador + 1).trim(),
  };
}

async function enviar(sock, jid, msg, text) {
  await sock.sendMessage(jid, { text }, { quoted: msg });
}

async function handleGatilhos(sock, msg, content, jid, argumentos = '', prefixo = '!') {
  if (!somenteGrupo(jid)) {
    await enviar(sock, jid, msg, '⚠️ O sistema de gatilhos só funciona dentro de grupos.');
    return;
  }

  const idGrupo = normalizarJid(jid);
  if (!idGrupo) {
    await enviar(sock, jid, msg, '⚠️ Não consegui identificar este grupo.');
    return;
  }

  const args = String(argumentos || '').trim();
  const acao = (args.split(/\s+/, 1)[0] || '').toLowerCase();
  const somenteLeitura = acao === 'lista' || acao === 'listar' || acao === 'list';

  if (!somenteLeitura && !await checkAdmin(sock, msg, jid, 'gatilho')) return;

  try {
    if (acao === 'on' || acao === 'ativar') {
      const atual = await GrupoConfig.findOne({ idGrupo }).select('gatilhosAtivo').lean();
      if (atual?.gatilhosAtivo === true) {
        await enviar(sock, jid, msg, 'ℹ️ O sistema de gatilhos já está ativado neste grupo.');
        return;
      }

      await GrupoConfig.findOneAndUpdate(
        { idGrupo },
        { $set: { gatilhosAtivo: true } },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
      );
      invalidarCacheGrupo(idGrupo);
      await enviar(sock, jid, msg, '✅ *Sistema de gatilhos ativado!*\nAs frases cadastradas já podem receber respostas automáticas.');
      return;
    }

    if (acao === 'off' || acao === 'desativar') {
      const atual = await GrupoConfig.findOne({ idGrupo }).select('gatilhosAtivo').lean();
      if (atual?.gatilhosAtivo !== true) {
        await enviar(sock, jid, msg, 'ℹ️ O sistema de gatilhos já está desativado neste grupo.');
        return;
      }

      await GrupoConfig.findOneAndUpdate(
        { idGrupo },
        { $set: { gatilhosAtivo: false } },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
      );
      invalidarCacheGrupo(idGrupo);
      await enviar(sock, jid, msg, '❌ *Sistema de gatilhos desativado.*');
      return;
    }

    if (somenteLeitura) {
      const config = await GatilhoGrupo.findOne({ idGrupo }).lean();
      const lista = Array.isArray(config?.gatilhos) ? config.gatilhos : [];
      if (!lista.length) {
        await enviar(sock, jid, msg, '📭 Ainda não há gatilhos cadastrados neste grupo.');
        return;
      }

      const linhas = lista.map((item, index) =>
        (index + 1) + '. *' + item.frase + '*\n   ↳ ' + item.resposta
      );
      await enviar(sock, jid, msg,
        '📌 *GATILHOS CADASTRADOS*\n\n' + linhas.join('\n\n') +
        '\n\nTotal: *' + lista.length + '/' + MAX_GATILHOS_POR_GRUPO + '*'
      );
      return;
    }

    if (acao === 'add') {
      const dados = obterFraseEResposta(args);
      if (!dados || !dados.frase || !dados.resposta) {
        await enviar(sock, jid, msg,
          '⚠️ Formato inválido.\nUse: *' + prefixo + 'gatilho add <frase> | <resposta>*'
        );
        return;
      }
      if (dados.frase.length > MAX_FRASE) {
        await enviar(sock, jid, msg, '⚠️ A frase do gatilho pode ter no máximo ' + MAX_FRASE + ' caracteres.');
        return;
      }
      if (dados.resposta.length > MAX_RESPOSTA) {
        await enviar(sock, jid, msg, '⚠️ A resposta pode ter no máximo ' + MAX_RESPOSTA + ' caracteres.');
        return;
      }

      const fraseNormalizada = normalizarGatilho(dados.frase);
      if (!fraseNormalizada || fraseNormalizada.length < 2) {
        await enviar(sock, jid, msg, '⚠️ A frase precisa conter pelo menos duas letras ou números.');
        return;
      }

      let config = await GatilhoGrupo.findOne({ idGrupo });
      if (!config) config = new GatilhoGrupo({ idGrupo, gatilhos: [] });
      const lista = Array.isArray(config.gatilhos) ? config.gatilhos : [];

      if (lista.some(item => normalizarGatilho(item.fraseNormalizada || item.frase) === fraseNormalizada)) {
        await enviar(sock, jid, msg, 'ℹ️ Esse gatilho já está cadastrado neste grupo.');
        return;
      }
      if (lista.length >= MAX_GATILHOS_POR_GRUPO) {
        await enviar(sock, jid, msg, '⚠️ O limite de ' + MAX_GATILHOS_POR_GRUPO + ' gatilhos por grupo foi atingido.');
        return;
      }

      const criador = normalizarJidUsuario(getSenderJid(msg) || msg?.key?.participant);
      config.gatilhos.push({
        frase: dados.frase,
        fraseNormalizada,
        resposta: dados.resposta,
        criadoPor: criador,
      });
      await config.save();
      invalidarCacheGatilhos(idGrupo);

      await enviar(sock, jid, msg,
        '✅ Gatilho adicionado!\nFrase: *' + dados.frase + '*\nResposta: ' + dados.resposta +
        '\nTotal: *' + config.gatilhos.length + '/' + MAX_GATILHOS_POR_GRUPO + '*'
      );
      return;
    }

    if (/^(?:remover|remove|del|rm)$/.test(acao)) {
      const frase = args.replace(/^(?:remover|remove|del|rm)\s+/i, '').trim();
      const fraseNormalizada = normalizarGatilho(frase);
      if (!fraseNormalizada) {
        await enviar(sock, jid, msg, '⚠️ Informe a frase que deseja remover. Exemplo: *' + prefixo + 'gatilho remover bom dia*');
        return;
      }

      const config = await GatilhoGrupo.findOne({ idGrupo });
      if (!config?.gatilhos?.length) {
        await enviar(sock, jid, msg, 'ℹ️ Este grupo ainda não possui gatilhos cadastrados.');
        return;
      }

      const quantidadeAntes = config.gatilhos.length;
      config.gatilhos = config.gatilhos.filter(item =>
        normalizarGatilho(item.fraseNormalizada || item.frase) !== fraseNormalizada
      );
      if (config.gatilhos.length === quantidadeAntes) {
        await enviar(sock, jid, msg, 'ℹ️ Não encontrei esse gatilho.');
        return;
      }

      await config.save();
      invalidarCacheGatilhos(idGrupo);
      await enviar(sock, jid, msg, '✅ Gatilho *' + frase + '* removido.');
      return;
    }

    const estado = await GrupoConfig.findOne({ idGrupo }).select('gatilhosAtivo').lean();
    const configGatilhos = await GatilhoGrupo.findOne({ idGrupo }).select('gatilhos').lean();
    const total = Array.isArray(configGatilhos?.gatilhos) ? configGatilhos.gatilhos.length : 0;
    await enviar(sock, jid, msg, [
      '🎯 *SISTEMA DE GATILHOS*',
      'Estado: ' + (estado?.gatilhosAtivo === true ? '✅ Ativado' : '❌ Desativado'),
      'Cadastrados: *' + total + '/' + MAX_GATILHOS_POR_GRUPO + '*',
      '',
      'Adicionar: *' + prefixo + 'gatilho add <frase> | <resposta>*',
      'Listar: *' + prefixo + 'gatilho lista*',
      'Remover: *' + prefixo + 'gatilho remover <frase>*',
      'Ativar: *' + prefixo + 'gatilho on*',
      'Desativar: *' + prefixo + 'gatilho off*',
      '',
      'As frases são reconhecidas como palavras/frases inteiras, sem diferenciar maiúsculas ou acentos.',
    ].join('\n'));
  } catch (error) {
    console.error('[Gatilhos] Erro ao administrar gatilhos:', error?.message || error);
    await enviar(sock, jid, msg, '❌ Não consegui concluir essa operação agora. Tente novamente.');
  }
}

module.exports = {
  MAX_GATILHOS_POR_GRUPO,
  MAX_FRASE,
  MAX_RESPOSTA,
  obterFraseEResposta,
  handleGatilhos,
};
