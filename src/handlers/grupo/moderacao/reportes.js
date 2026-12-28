'use strict';

const Usuario = require('../../../models/Usuario');
const { normalizarJidUsuario, resolveDisplayName, resolveUsuarioInfo } = require('../../../utils/identity');

const { somenteGrupo, isBotJid, normalizeJidBase } = require('../helpers');
const { prefixoDoComando } = require('../../../utils/tico-help');
const { enviarMensagemSemCartao } = require('../../diversao/tico-ui');

const {
  getContextTargetJids,
  getSenderIdentity,
  resolverAlvoModeracao,
  informarAlvoModeracaoBloqueado,
  formatarCartaoModeracaoCompacto,
  checkAdminModeracao,
  registrarResultadoModeracao,
  enviarAjudaModeracao,
} = require('./acesso');

async function handleReportar(sock, msg, content, jid, contactNames, botJid) {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, { text: '⚠️ Apenas em grupos.' }, { quoted: msg }); return;
  }
  if (!await checkAdminModeracao(sock, msg, jid, 'reportar', 'individual', content)) return;

  const targetValidation = await resolverAlvoModeracao(sock, msg, content, jid);
  const reportedJidRaw = targetValidation.status === 'ok'
    ? targetValidation.targetJid
    : targetValidation.status === 'missing' ? null : targetValidation.targetJid;

  if (!reportedJidRaw) {
    const textoComando = content?.conversation || content?.extendedTextMessage?.text || '';
    await enviarAjudaModeracao(sock, msg, jid, {
      comando: 'reportar',
      prefixo: prefixoDoComando(textoComando, 'reportar'),
      descricao: 'Registre uma advertência para uma pessoa que descumpriu as regras do grupo.',
      formato: '@pessoa',
      exemplos: ['@fulano'],
      observacoes: ['Você também pode responder diretamente à mensagem da pessoa e usar o comando.', 'Ao acumular três advertências, o participante pode ser removido automaticamente.'],
      cabecalhoCompacto: true,
    }, '⚠️ ADVERTIR PARTICIPANTE');
    return;
  }
  if (targetValidation.status !== 'ok') {
    await informarAlvoModeracaoBloqueado(sock, msg, jid, targetValidation);
    return;
  }

  const { resolvedJid, userData: resolvedUserData } = await resolveUsuarioInfo(reportedJidRaw, sock);
  const verifiedTargetIds = new Set(targetValidation.identifiers || []);
  const resolvedStoredJid = normalizarJidUsuario(resolvedUserData?.idWhatsApp);
  const userData = targetValidation.actorIsAdmin ||
    (resolvedStoredJid && verifiedTargetIds.has(resolvedStoredJid))
    ? resolvedUserData
    : null;
  const reportedJid = targetValidation.actorIsAdmin
    ? (resolvedUserData?.idWhatsApp || resolvedJid || reportedJidRaw)
    : (resolvedStoredJid && verifiedTargetIds.has(resolvedStoredJid)
      ? resolvedStoredJid
      : reportedJidRaw || resolvedJid);
  const reportedBase = normalizeJidBase(reportedJid);

  const { senderBases } = getSenderIdentity(msg);
  if (senderBases.has(normalizarJidUsuario(reportedJid))) {
    await sock.sendMessage(jid, { text: '🤡 Você não pode se reportar.' }, { quoted: msg }); return;
  }

  if (isBotJid(reportedJid, botJid)) {
    await sock.sendMessage(jid, { text: '🤖 Não é possível reportar o bot.' }, { quoted: msg }); return;
  }

  // ─── Incrementa advertência no MongoDB ───────────────────────
  const groupKey = jid.replace(/\./g, '_');

  const usuario = await Usuario.findOneAndUpdate(
    { idWhatsApp: reportedJid },
    { $inc: { [`warnings.${groupKey}`]: 1 } },
    { upsert: true, returnDocument: 'after' },
  );

  const current = usuario?.warnings?.get?.(groupKey) ?? usuario?.warnings?.[groupKey] ?? 0;
  await registrarResultadoModeracao(
    sock, msg, jid, 'reportar', 'individual', 'sucesso',
    'advertencia-adicionada-ao-registo-do-grupo', [reportedJid], content,
  );
  const nome    = await resolveDisplayName(reportedJid, sock, contactNames, { candidateJids: getContextTargetJids(content) });

  if (current >= 3) {
    try {
      await sock.groupParticipantsUpdate(jid, [reportedJid], 'remove');
      await registrarResultadoModeracao(
        sock, msg, jid, 'reportar', 'individual', 'sucesso',
        'limite-de-tres-advertencias-atingido-e-remocao-solicitada-sem-erro', [reportedJid], content,
      );

      await Usuario.updateOne(
        { idWhatsApp: reportedJid },
        { $unset: { [`warnings.${groupKey}`]: '' } },
      );

      await enviarMensagemSemCartao(sock, jid, {
        text: formatarCartaoModeracaoCompacto('🚫 PARTICIPANTE REMOVIDO', [
          `👤 *${nome}* foi removido(a)!`,
          '_Motivo: 3 advertências acumuladas. Mereceu!_ 👋',
        ]),
        mentions: [reportedJid],
      });
    } catch (err) {
      await registrarResultadoModeracao(
        sock, msg, jid, 'reportar', 'individual', 'falha',
        'erro-ao-remover-participante-apos-tres-advertencias', [reportedJid], content,
      );
      console.error('[handleReportar] Erro ao remover:', err.message);
      await enviarMensagemSemCartao(sock, jid, {
        text: formatarCartaoModeracaoCompacto('⚠️ FALHA NA REMOÇÃO', [
          `*${nome}* chegou a 3 advertências, mas não consegui removê-lo(a).`,
          '_O Tico Bot precisa ser administrador do grupo para remover participantes._',
        ]),
        mentions: [reportedJid],
      }, { quoted: msg });
    }
  } else {
    const remaining  = 3 - current;
    const nivelEmoji = current === 1 ? '🟡' : '🟠';
    const nivelLabel = current === 1 ? 'PRIMEIRA' : 'SEGUNDA';
    await enviarMensagemSemCartao(sock, jid, {
      text: formatarCartaoModeracaoCompacto(`⚠️ ${nivelLabel} ADVERTÊNCIA`, [
        `👤 Usuário: *@${reportedBase}*`,
        `${nivelEmoji} Advertências: *${current}/3*`,
        `⏳ Mais *${remaining}* para ser removido!`,
        '_Respeite as regras do grupo!_ 📜',
      ]),
      mentions: [reportedJid],
    });
  }
}

// ═══════════════════════════════════════════════════════════════
// ─── !rmreporte ───────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleRemoverReporte(sock, msg, content, jid, contactNames, botJid) {
  if (!somenteGrupo(jid)) {
    return sock.sendMessage(jid, { text: '⚠️ Apenas em grupos.' }, { quoted: msg });
  }

  if (!await checkAdminModeracao(sock, msg, jid, 'rmreporte', 'individual', content)) return;

  const { senderBases } = getSenderIdentity(msg);

  const targetValidation = await resolverAlvoModeracao(sock, msg, content, jid);
  const targetJidRaw = targetValidation.status === 'ok'
    ? targetValidation.targetJid
    : targetValidation.status === 'missing' ? null : targetValidation.targetJid;

  if (!targetJidRaw) {
    const textoComando = content?.conversation || content?.extendedTextMessage?.text || '';
    return enviarAjudaModeracao(sock, msg, jid, {
      comando: 'rmreporte',
      prefixo: prefixoDoComando(textoComando, 'rmreporte'),
      descricao: 'Retire uma advertência registrada para um participante.',
      formato: '@pessoa',
      exemplos: ['@fulano'],
      observacoes: ['Mencione a pessoa ou responda a uma mensagem dela.', 'O comando remove apenas uma advertência por uso.'],
      cabecalhoCompacto: true,
    }, '↩️ REMOVER ADVERTÊNCIA');
  }
  if (targetValidation.status !== 'ok') {
    await informarAlvoModeracaoBloqueado(sock, msg, jid, targetValidation);
    return;
  }

  const { resolvedJid, userData: resolvedUserData } = await resolveUsuarioInfo(targetJidRaw, sock);
  const verifiedTargetIds = new Set(targetValidation.identifiers || []);
  const resolvedStoredJid = normalizarJidUsuario(resolvedUserData?.idWhatsApp);
  const userData = targetValidation.actorIsAdmin ||
    (resolvedStoredJid && verifiedTargetIds.has(resolvedStoredJid))
    ? resolvedUserData
    : null;
  const targetJid = targetValidation.actorIsAdmin
    ? (resolvedUserData?.idWhatsApp || resolvedJid || targetJidRaw)
    : (resolvedStoredJid && verifiedTargetIds.has(resolvedStoredJid)
      ? resolvedStoredJid
      : targetJidRaw || resolvedJid);
  const targetBase = normalizeJidBase(targetJid);

  if (senderBases.has(normalizarJidUsuario(targetJid))) {
    return sock.sendMessage(jid, {
      text: '🤡 Você não pode remover suas próprias advertências. Peça a outro ADM.',
    }, { quoted: msg });
  }

  if (isBotJid(targetJid, botJid)) {
    return sock.sendMessage(jid, {
      text: '🤖 O bot não possui advertências.',
    }, { quoted: msg });
  }

  const groupKey = jid.replace(/\./g, '_');
  const nome     = await resolveDisplayName(targetJid, sock, contactNames, { candidateJids: getContextTargetJids(content) });

  const atual = Number(userData?.warnings?.[groupKey] ?? 0);

  if (!userData || atual <= 0) {
    await registrarResultadoModeracao(
      sock, msg, jid, 'rmreporte', 'individual', 'ignorada',
      'participante-nao-tem-advertencias-registadas-neste-grupo', [targetJid], content,
    );
    return enviarMensagemSemCartao(sock, jid, {
      text: formatarCartaoModeracaoCompacto('✅ SEM ADVERTÊNCIAS', [
        `*${nome}* não possui advertências neste grupo.`,
      ]),
      mentions: [targetJid],
    }, { quoted: msg });
  }

  const novoValor = atual - 1;

  if (novoValor === 0) {
    await Usuario.updateOne(
      { idWhatsApp: targetJid },
      { $unset: { [`warnings.${groupKey}`]: '' } },
    );
  } else {
    await Usuario.updateOne(
      { idWhatsApp: targetJid },
      { $set: { [`warnings.${groupKey}`]: novoValor } },
    );
  }

  await registrarResultadoModeracao(
    sock, msg, jid, 'rmreporte', 'individual', 'sucesso',
    'uma-advertencia-retirada-do-registo-do-grupo', [targetJid], content,
  );

  const nivelEmoji  = novoValor === 0 ? '🟢' : novoValor === 1 ? '🟡' : '🟠';
  const textoStatus = novoValor === 0
    ? `🎉 *${nome}* está limpo(a)! Sem advertências neste grupo.`
    : `${nivelEmoji} *${nome}* agora tem *${novoValor}/3* advertência(s).`;

  await enviarMensagemSemCartao(sock, jid, {
    text: formatarCartaoModeracaoCompacto('✅ ADVERTÊNCIA REMOVIDA', [
      `👤 Usuário: *@${targetBase}*`,
      `📉 Era: *${atual}/3* → Agora: *${novoValor}/3*`,
      textoStatus,
    ]),
    mentions: [targetJid],
  }, { quoted: msg });
}

module.exports = { handleReportar, handleRemoverReporte };
