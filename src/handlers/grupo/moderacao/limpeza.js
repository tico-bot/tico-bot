'use strict';

const Usuario = require('../../../models/Usuario');
const { normalizarJidUsuario, resolveUsuarioInfo } = require('../../../utils/identity');

const { somenteGrupo, checkAdmin, normalizeJidBase, resolveTargetJid } = require('../helpers');
const { prefixoDoComando } = require('../../../utils/tico-help');
const { enviarMensagemSemCartao } = require('../../diversao/tico-ui');

const {
  getSenderIdentity,
  resolverAlvoModeracao,
  informarAlvoModeracaoBloqueado,
  formatarCartaoModeracao,
  formatarCartaoModeracaoCompacto,
  checkAdminModeracao,
  registrarResultadoModeracao,
  enviarAjudaModeracao,
} = require('./acesso');

// ═══════════════════════════════════════════════════════════════
// ─── !delete (atalho: !d; não listado no menu) ────────────────
// ═══════════════════════════════════════════════════════════════

async function handleApagarMsg(sock, msg, content, jid) {
  if (!jid.endsWith('@g.us')) {
    await sock.sendMessage(jid, { text: '⚠️ Este comando só funciona em grupos.' }, { quoted: msg });
    return;
  }
  if (!await checkAdminModeracao(sock, msg, jid, 'delete', 'quoted', content)) return;

  const contextInfo = content?.extendedTextMessage?.contextInfo
                   || msg?.message?.extendedTextMessage?.contextInfo;

  const quotedKey  = contextInfo?.stanzaId;
  const quotedUser = contextInfo?.participant;

  if (!quotedKey) {
    const textoComando = content?.conversation || content?.extendedTextMessage?.text || '';
    const tokenComando = textoComando.trim().split(' ')[0] || '';
    const comandoDigitado = tokenComando.slice(1) || 'delete';
    await enviarAjudaModeracao(sock, msg, jid, {
      comando: 'delete',
      prefixo: prefixoDoComando(textoComando, comandoDigitado),
      descricao: 'Apague uma mensagem enviada no grupo.',
      formato: '(responder à mensagem)',
      exemplos: ['responda à mensagem desejada e envie o comando'],
      observacoes: ['O Tico precisa ser administrador para apagar mensagens de outros participantes.'],
    }, '🗑️ APAGAR MENSAGEM');
    return;
  }

  const targetValidation = await resolverAlvoModeracao(
    sock,
    msg,
    content,
    jid,
    { quotedOnly: true },
  );
  if (!targetValidation.actorIsAdmin && targetValidation.status !== 'ok') {
    await informarAlvoModeracaoBloqueado(sock, msg, jid, targetValidation);
    return;
  }

  let pedidoEliminacaoEnviado = false;
  try {
    await sock.sendMessage(jid, {
      delete: {
        remoteJid:   jid,
        fromMe:      false,
        id:          quotedKey,
        participant: quotedUser,
      },
    });
    pedidoEliminacaoEnviado = true;
    await registrarResultadoModeracao(
      sock, msg, jid, 'delete', 'quoted', 'sucesso',
      'pedido-de-eliminacao-enviado-ao-whatsapp-sem-erro', [targetValidation.targetJid], content,
    );
    await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } });
  } catch (err) {
    if (!pedidoEliminacaoEnviado) {
      await registrarResultadoModeracao(
        sock, msg, jid, 'delete', 'quoted', 'falha',
        'whatsapp-recusou-ou-falhou-ao-processar-a-eliminacao', [targetValidation.targetJid], content,
      );
    }
    console.error('[handleApagarMsg] Erro ao apagar mensagem:', err.message);
    await enviarMensagemSemCartao(sock, jid, {
      text: formatarCartaoModeracao('⚠️ FALHA AO APAGAR', [
        'Não consegui apagar a mensagem.',
        'O *Tico Bot precisa ser administrador do grupo* para apagar mensagens de outros participantes.',
      ]),
    }, { quoted: msg });
  }
}

// ═══════════════════════════════════════════════════════════════
// ─── !limparwarns / !clearwarns (NOVA FUNÇÃO) ──────────────────
// ═══════════════════════════════════════════════════════════════

async function clearParticipantWarnings(model, jid, targetJid) {
  return model.updateOne({ idWhatsApp: targetJid }, { $unset: { ['warnings.' + jid.replace(/\./g, '_')]: '' } });
}

async function handleLimparWarns(sock, msg, content, jid, botJid) {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, { text: '⚠️ Apenas em grupos.' }, { quoted: msg }); return;
  }
  if (!await checkAdmin(sock, msg, jid, 'limparwarns')) return;

  const groupKey = jid.replace(/\./g, '_');
  const warningsKey = 'warnings.' + groupKey;
  const textCmd  = (content?.conversation || content?.extendedTextMessage?.text || '').toLowerCase();
  const { senderJids, senderBases } = getSenderIdentity(msg);

  if (/@all\b/i.test(textCmd)) {
    await Usuario.updateMany(
      {
        [warningsKey]: { $exists: true },
        idWhatsApp: { $nin: senderJids },
      },
      { $unset: { [warningsKey]: '' } }
    );
    await enviarMensagemSemCartao(sock, jid, {
      text: formatarCartaoModeracaoCompacto('🧹 ADVERTÊNCIAS ZERADAS', [
        'Advertências dos demais membros foram zeradas!',
        'As suas foram preservadas.',
      ]),
    }, { quoted: msg });
    return;
  }

  const targetJidRaw = await resolveTargetJid(sock, msg, content, jid);
  if (!targetJidRaw) {
    const textoComando = content?.conversation || content?.extendedTextMessage?.text || '';
    await enviarAjudaModeracao(sock, msg, jid, {
      comando: 'limparwarns',
      prefixo: prefixoDoComando(textoComando, 'limparwarns'),
      descricao: 'Zere as advertências de um participante ou dos demais membros do grupo.',
      formato: '@pessoa',
      exemplos: ['@fulano', '@all'],
      observacoes: ['Mencione a pessoa ou responda à mensagem dela.', 'Use @all para limpar as advertências dos demais participantes, preservando as suas.'],
      cabecalhoCompacto: true,
    }, '🧹 LIMPAR ADVERTÊNCIAS');
    return;
  }

  const { resolvedJid, userData } = await resolveUsuarioInfo(targetJidRaw, sock);
  const targetJid  = userData?.idWhatsApp || resolvedJid || targetJidRaw;
  const targetBase = normalizeJidBase(targetJid);

  if (senderBases.has(normalizarJidUsuario(targetJid))) {
    await sock.sendMessage(jid, {
      text: '🤡 Você não pode limpar suas próprias advertências. Peça a outro ADM.',
    }, { quoted: msg });
    return;
  }

  await clearParticipantWarnings(Usuario, jid, targetJid);

  await enviarMensagemSemCartao(sock, jid, {
    text: formatarCartaoModeracaoCompacto('🧹 ADVERTÊNCIAS ZERADAS', [
      `Advertências de *@${targetBase}* foram totalmente zeradas!`,
    ]),
    mentions: [targetJid],
  }, { quoted: msg });
}

module.exports = { handleApagarMsg, handleLimparWarns, clearParticipantWarnings };
