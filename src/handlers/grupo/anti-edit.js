'use strict';

const GrupoConfig = require('../../models/GrupoConfig');
const { somenteGrupo, checkAdmin } = require('./helpers');
const { obterTextoComando, obterArgumentos } = require('./moderacao-filtros');
const { prefixoDoComando } = require('../../utils/tico-help');
const { invalidateGrupoConfigCache } = require('../../services/tico-router/group-config-cache');
const antiEditService = require('../../services/tico-security/anti-edit');

async function handleAntiEdit(sock, msg, content, jid) {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, {
      text: '⚠️ Este comando só funciona em grupos.',
    }, { quoted: msg });
    return;
  }

  if (!await checkAdmin(sock, msg, jid, 'antiedit')) return;

  const texto = obterTextoComando(content);
  const prefixo = prefixoDoComando(texto, 'antiedit') || '!';
  const argumentos = obterArgumentos(texto, 'antiedit', prefixo);

  let config;
  try {
    config = await GrupoConfig.findOne({ idGrupo: jid }).lean();
  } catch (error) {
    console.error('[AntiEdit] Falha ao consultar a configuração:', error?.message || error);
    await sock.sendMessage(jid, {
      text: '❌ Não foi possível consultar a configuração do Anti-Edit.',
    }, { quoted: msg });
    return;
  }

  const ativo = config?.antiEditAtivo === true;

  if (!argumentos) {
    await sock.sendMessage(jid, {
      text: [
        '✏️ *ANTI-EDIT*',
        'Estado: ' + (ativo ? '✅ Activado' : '❌ Desactivado'),
        '',
        'Activar: *' + prefixo + 'antiedit on*',
        'Desactivar: *' + prefixo + 'antiedit off*',
        '',
        '_Identifica alterações em mensagens de texto enviadas enquanto o filtro estiver activo._',
      ].join('\n'),
    }, { quoted: msg });
    return;
  }

  if (['on', 'ativar', 'ativado'].includes(argumentos)) {
    if (ativo) {
      await sock.sendMessage(jid, {
        text: 'ℹ️ O Anti-Edit já está activado neste grupo.',
      }, { quoted: msg });
      return;
    }

    try {
      await GrupoConfig.findOneAndUpdate(
        { idGrupo: jid },
        { $set: { antiEditAtivo: true } },
        { upsert: true, returnDocument: 'after' },
      );
      invalidateGrupoConfigCache(jid);
      await sock.sendMessage(jid, {
        text: '✅ *Anti-Edit activado!* O Tico identificará alterações em mensagens de texto novas deste grupo.',
      }, { quoted: msg });
    } catch (error) {
      console.error('[AntiEdit] Falha ao activar:', error?.message || error);
      await sock.sendMessage(jid, {
        text: '❌ Não foi possível activar o Anti-Edit.',
      }, { quoted: msg });
    }
    return;
  }

  if (['off', 'desativar', 'desativado'].includes(argumentos)) {
    if (!ativo) {
      await sock.sendMessage(jid, {
        text: 'ℹ️ O Anti-Edit já está desactivado neste grupo.',
      }, { quoted: msg });
      return;
    }

    try {
      await GrupoConfig.findOneAndUpdate(
        { idGrupo: jid },
        { $set: { antiEditAtivo: false } },
        { upsert: true, returnDocument: 'after' },
      );
      invalidateGrupoConfigCache(jid);
      antiEditService.clearGroup(jid);
      await sock.sendMessage(jid, {
        text: '❌ *Anti-Edit desactivado.* O cache temporário deste grupo foi apagado.',
      }, { quoted: msg });
    } catch (error) {
      console.error('[AntiEdit] Falha ao desactivar:', error?.message || error);
      await sock.sendMessage(jid, {
        text: '❌ Não foi possível desactivar o Anti-Edit.',
      }, { quoted: msg });
    }
    return;
  }

  await sock.sendMessage(jid, {
    text: '⚠️ Opção inválida. Use *' + prefixo + 'antiedit* para consultar, *on* para activar ou *off* para desactivar.',
  }, { quoted: msg });
}

module.exports = { handleAntiEdit };
