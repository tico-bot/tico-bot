'use strict';

const GrupoConfig = require('../../models/GrupoConfig');
const { somenteGrupo, checkAdmin } = require('./helpers');
const { obterTextoComando, obterArgumentos } = require('./moderacao-filtros');
const { prefixoDoComando } = require('../../utils/tico-help');
const { invalidateGrupoConfigCache } = require('../../services/tico-router/group-config-cache');
const antiDeleteService = require('../../services/tico-security/anti-delete');

async function handleAntiDelete(sock, msg, content, jid) {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, {
      text: '⚠️ Este comando só funciona em grupos.',
    }, { quoted: msg });
    return;
  }

  if (!await checkAdmin(sock, msg, jid, 'antidelete')) return;

  const texto = obterTextoComando(content);
  const prefixo = prefixoDoComando(texto, 'antidelete') || '!';
  const argumentos = obterArgumentos(texto, 'antidelete', prefixo);

  let config;
  try {
    config = await GrupoConfig.findOne({ idGrupo: jid }).lean();
  } catch (error) {
    console.error('[AntiDelete] Falha ao consultar a configuração:', error?.message || error);
    await sock.sendMessage(jid, {
      text: '❌ Não foi possível consultar a configuração do Anti-Delete.',
    }, { quoted: msg });
    return;
  }

  const ativo = config?.antiDeleteAtivo === true;

  if (!argumentos) {
    await sock.sendMessage(jid, {
      text: [
        '🛡️ *ANTI-DELETE*',
        'Estado: ' + (ativo ? '✅ Activado' : '❌ Desactivado'),
        '',
        'Activar: *' + prefixo + 'antidelete on*',
        'Desactivar: *' + prefixo + 'antidelete off*',
        '',
        '_Recupera apenas mensagens de texto. Imagens e vídeos são completamente ignorados._',
      ].join('\n'),
    }, { quoted: msg });
    return;
  }

  if (['on', 'ativar', 'ativado'].includes(argumentos)) {
    if (ativo) {
      await sock.sendMessage(jid, {
        text: 'ℹ️ O Anti-Delete já está activado neste grupo.',
      }, { quoted: msg });
      return;
    }

    try {
      await GrupoConfig.findOneAndUpdate(
        { idGrupo: jid },
        { $set: { antiDeleteAtivo: true } },
        { upsert: true, returnDocument: 'after' },
      );
      invalidateGrupoConfigCache(jid);
      await sock.sendMessage(jid, {
        text: '✅ *Anti-Delete activado!* O Tico recuperará mensagens de texto apagadas enquanto o recurso estiver activo.',
      }, { quoted: msg });
    } catch (error) {
      console.error('[AntiDelete] Falha ao activar:', error?.message || error);
      await sock.sendMessage(jid, {
        text: '❌ Não foi possível activar o Anti-Delete.',
      }, { quoted: msg });
    }
    return;
  }

  if (['off', 'desativar', 'desativado'].includes(argumentos)) {
    if (!ativo) {
      await sock.sendMessage(jid, {
        text: 'ℹ️ O Anti-Delete já está desactivado neste grupo.',
      }, { quoted: msg });
      return;
    }

    try {
      await GrupoConfig.findOneAndUpdate(
        { idGrupo: jid },
        { $set: { antiDeleteAtivo: false } },
        { upsert: true, returnDocument: 'after' },
      );
      invalidateGrupoConfigCache(jid);
      antiDeleteService.clearGroup(jid);
      await sock.sendMessage(jid, {
        text: '❌ *Anti-Delete desactivado.* O cache temporário deste grupo foi apagado.',
      }, { quoted: msg });
    } catch (error) {
      console.error('[AntiDelete] Falha ao desactivar:', error?.message || error);
      await sock.sendMessage(jid, {
        text: '❌ Não foi possível desactivar o Anti-Delete.',
      }, { quoted: msg });
    }
    return;
  }

  await sock.sendMessage(jid, {
    text: '⚠️ Opção inválida. Use *' + prefixo + 'antidelete* para consultar, *on* para activar ou *off* para desactivar.',
  }, { quoted: msg });
}

module.exports = { handleAntiDelete };
