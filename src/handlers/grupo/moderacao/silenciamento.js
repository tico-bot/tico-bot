'use strict';

const {
  normalizarJid,
  normalizarJidUsuario,
  resolveDisplayName,
  getParticipantJids,
  getAlternateSenderJids,
} = require('../../../utils/identity');

const {
  somenteGrupo,
  isBotJid,
  normalizeJidBase,
  muteUser,
  unmuteUser,
  isMuted,
  mutedCount,
  clearMuted,
  getMutedSet,
  getGroupMetadataCached,
} = require('../helpers');

const antiFloodPolicy = require('../../../services/tico-security').antiFlood;
const { prefixoDoComando } = require('../../../utils/tico-help');

const {
  getContextTargetJids,
  resolverAlvoModeracao,
  informarAlvoModeracaoBloqueado,
  enviarCartaoModeracaoGeral,
  checkAdminModeracao,
  registrarResultadoModeracao,
  enviarAjudaModeracao,
} = require('./acesso');

// ═══════════════════════════════════════════════════════════════
// ─── !mute ────────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleMute(sock, msg, content, jid, botJid, contactNames) {
  if (!somenteGrupo(jid)) {
    await enviarCartaoModeracaoGeral(sock, jid, msg, '⚠️ COMANDO APENAS EM GRUPOS', [
      'O comando de mute só pode ser usado em grupos.',
    ]);
    return;
  }
  const senderJid  = msg.key.participant || msg.key.remoteJid;
  const senderBases = new Set([senderJid, ...getAlternateSenderJids(msg)].map(normalizarJidUsuario).filter(Boolean));
  const textCmd    = (content.conversation || content.extendedTextMessage?.text || '').toLowerCase();
  const isAll      = /@all/.test(textCmd);
  if (!await checkAdminModeracao(sock, msg, jid, 'mute', isAll ? 'mass' : 'individual', content, true)) return;

  // ── Mute em massa (@all) — Proteção aos admins do grupo ──────
  if (isAll) {
    let meta;
    try {
      meta = await sock.groupMetadata(jid);
    } catch (err) {
      console.error('[handleMute @all] Erro:', err.message);
      await enviarCartaoModeracaoGeral(sock, jid, msg, '❌ FALHA AO BUSCAR MEMBROS', [
        'Não consegui consultar os participantes deste grupo.',
      ]);
      return;
    }

    if (!meta?.participants) {
      await enviarCartaoModeracaoGeral(sock, jid, msg, '❌ FALHA AO BUSCAR MEMBROS', [
        'Não consegui consultar os participantes deste grupo.',
      ]);
      return;
    }

    const targets = meta.participants
      .filter(p => {
        if (!p) return false;
        if (isBotJid(p.id, botJid, getParticipantJids(p))) return false;
        if (require('../../../services/tico-group-panel-access').participantRole(p, meta) !== 'member') return false;
        const participantIds = getParticipantJids(p);
        return !participantIds.some(id => senderBases.has(id));
      })
      .map(p => p.id);

    if (targets.length === 0) {
      await enviarCartaoModeracaoGeral(sock, jid, msg, '⚠️ NENHUM MEMBRO PARA SILENCIAR', [
        'Não há participantes comuns disponíveis para mute.',
        'Administradores e o próprio Tico são preservados.',
      ]);
      return;
    }

    let saved = 0;
    for (const t of targets) {
      try {
        const participant = meta.participants.find(p => p.id === t);
        const identifiers = require('../../../services/tico-group-governance').verifiedIds(meta, participant);
        await muteUser(jid, t, { identifiers, actor: senderJid });
        saved++;
      } catch (error) { console.warn('[Mute] Participante não confirmado:', error.message); }
    }

    await enviarCartaoModeracaoGeral(sock, jid, msg, '🔇 PARTICIPANTES SILENCIADOS', [
      `${saved} participante(s) foram silenciados.`,
      ...(saved < targets.length ? [`${targets.length - saved} não confirmado(s); nenhuma outra punição aplicada.`] : []),
      'Administradores e o próprio Tico foram preservados.',
      'Se falarem, o Tico tentará removê-los em 20 segundos.',
      '_Para isso, o Tico precisa ser administrador do grupo._',
    ]);
    return;
  }

  // ── Mute individual ────────────────────────────────────────
  const targetValidation = await resolverAlvoModeracao(sock, msg, content, jid, { protectElevated: true, botJid });
  if (targetValidation.status === 'missing') {
    const textoComando = content?.conversation || content?.extendedTextMessage?.text || '';
    await enviarAjudaModeracao(sock, msg, jid, {
      comando: 'mute',
      prefixo: prefixoDoComando(textoComando, 'mute'),
      descricao: 'Impede que um participante continue enviando mensagens no grupo.',
      formato: '@pessoa',
      exemplos: ['@fulano', '@all'],
      observacoes: ['Para selecionar uma pessoa, mencione-a ou responda a uma mensagem dela.', 'Use @all para silenciar participantes comuns; administradores são preservados.'],
      relacionados: [prefixoDoComando(textoComando, 'mute') + 'desmute @pessoa', prefixoDoComando(textoComando, 'mute') + 'desmute @all'],
      cabecalhoCompacto: true,
      formatacaoGeral: true,
    }, '🔇 SILENCIAR PARTICIPANTES');
    return;
  }
  if (targetValidation.status !== 'ok') {
    await informarAlvoModeracaoBloqueado(sock, msg, jid, targetValidation, true);
    return;
  }
  const targetJid = targetValidation.targetJid;

  if (isBotJid(targetJid, botJid)) {
    await enviarCartaoModeracaoGeral(sock, jid, msg, '🤖 BOT PROTEGIDO', [
      'Não é possível silenciar o próprio Tico.',
    ]);
    return;
  }

  const nomeAlvo = await resolveDisplayName(targetJid, sock, contactNames, { fallback: 'Participante' });

  if (await isMuted(jid, targetJid, targetValidation.identifiers || [])) {
    await registrarResultadoModeracao(
      sock, msg, jid, 'mute', 'individual', 'ignorada',
      'participante-ja-estava-silenciado', [targetJid], content,
    );
    await enviarCartaoModeracaoGeral(sock, jid, msg, 'ℹ️ PARTICIPANTE JÁ SILENCIADO', [
      `${nomeAlvo} já está silenciado(a) neste grupo.`,
    ]);
    return;
  }

  await muteUser(jid, targetJid, { identifiers: targetValidation.identifiers, actor: senderJid });
  await registrarResultadoModeracao(
    sock, msg, jid, 'mute', 'individual', 'sucesso',
    'participante-adicionado-a-lista-de-mute-do-grupo', [targetJid], content,
  );

  await enviarCartaoModeracaoGeral(sock, jid, msg, '🔇 PARTICIPANTE SILENCIADO', [
    `${nomeAlvo} foi silenciado(a) neste grupo.`,
    'Se falar, o Tico tentará removê-lo(a) em 20 segundos.',
    '_Para isso, o Tico precisa ser administrador do grupo._',
  ]);
}

// ═══════════════════════════════════════════════════════════════
// ─── !mutados ──────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleMutados(sock, msg, jid, contactNames = {}) {
  if (!somenteGrupo(jid)) {
    await enviarCartaoModeracaoGeral(sock, jid, msg, '⚠️ COMANDO APENAS EM GRUPOS', [
      'O comando mutados só pode ser usado em grupos.',
    ]);
    return;
  }
  if (!await checkAdminModeracao(sock, msg, jid, 'mutados', 'read', null, true)) return;

  let metadata;
  try {
    metadata = await getGroupMetadataCached(sock, jid, true);
  } catch (error) {
    console.error('[handleMutados] Não consegui consultar participantes:', error?.message || error);
  }
  if (!Array.isArray(metadata?.participants)) {
    await registrarResultadoModeracao(
      sock, msg, jid, 'mutados', 'read', 'falha',
      'metadata-actual-de-participantes-indisponivel', [], null,
    );
    await enviarCartaoModeracaoGeral(sock, jid, msg, '⚠️ LISTA INDISPONÍVEL', [
      'Não consegui consultar os participantes atuais do grupo.',
    ]);
    return;
  }

  const manualIds = [...await getMutedSet(jid)].map(normalizarJidUsuario).filter(Boolean);
  const temporaryRestrictions = antiFloodPolicy.listarRestricoesAtivas(jid);
  const entries = [];

  for (const participant of metadata.participants) {
    if (!participant?.id) continue;
    const identityIds = new Set(getParticipantJids(participant).map(normalizarJidUsuario).filter(Boolean));
    const manual = manualIds.some(id => identityIds.has(id));
    const temporary = temporaryRestrictions.find(item =>
      identityIds.has(normalizarJidUsuario(item.userJid))
    );
    if (!manual && !temporary) continue;

    const modes = [];
    if (manual) modes.push('Mute manual — remoção se voltar a falar');
    if (temporary) {
      const seconds = Math.max(1, Math.ceil(temporary.remainingMs / 1000));
      modes.push('Anti-Flood — restrição temporária (' + seconds + 's restantes)');
    }

    const name = await resolveDisplayName(
      participant.id,
      sock,
      contactNames,
      {
        candidateJids: getParticipantJids(participant),
        preferredName: participant.notify || participant.name,
        fallback: 'Participante',
      },
    );
    entries.push({
      jid: participant.id,
      name,
      modes,
    });
  }

  if (!entries.length) {
    await registrarResultadoModeracao(
      sock, msg, jid, 'mutados', 'read', 'sucesso',
      'consulta-concluida-sem-participantes-silenciados', [], null,
    );
    await enviarCartaoModeracaoGeral(sock, jid, msg, '🔊 NINGUÉM ESTÁ MUTADO', [
      'Não há participantes com mute manual ou restrição temporária ativa neste grupo.',
      'Total: *0*',
    ]);
    return;
  }

  const limit = 50;
  const displayed = entries.slice(0, limit);
  const lines = displayed.map((entry, index) =>
    (index + 1) + '. *@' + normalizeJidBase(entry.jid) + '*\n   ' + entry.modes.join('\n   ')
  );
  if (entries.length > limit) {
    lines.push('', 'A lista mostra os primeiros *' + limit + '* de *' + entries.length + '* participantes.');
  }
  lines.push('', 'Total de participantes mutados: *' + entries.length + '*');

  await registrarResultadoModeracao(
    sock, msg, jid, 'mutados', 'read', 'sucesso',
    'consulta-concluida-com-lista-de-participantes-silenciados', displayed.map(entry => entry.jid),
  );
  await enviarCartaoModeracaoGeral(sock, jid, msg, '🔇 PARTICIPANTES MUTADOS', lines, {
    mentions: displayed.map(entry => entry.jid),
  });
}

// ═══════════════════════════════════════════════════════════════
// ─── !desmute ─────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleDesmute(sock, msg, content, jid, botJid, contactNames) {
  if (!somenteGrupo(jid)) {
    await enviarCartaoModeracaoGeral(sock, jid, msg, '⚠️ COMANDO APENAS EM GRUPOS', [
      'O comando desmute só pode ser usado em grupos.',
    ]);
    return;
  }
  const textCmd = (content.conversation || content.extendedTextMessage?.text || '').toLowerCase();
  const isAll   = /@all/.test(textCmd);
  if (!await checkAdminModeracao(sock, msg, jid, 'desmute', isAll ? 'mass' : 'individual', content, true)) return;

  // ── Desmute em massa (@all) ────────────────────────────────
  if (isAll) {
    const count = (await mutedCount(jid));
    if (count === 0) {
      await registrarResultadoModeracao(
        sock, msg, jid, 'desmute', 'mass', 'ignorada',
        'nenhum-participante-estava-silenciado', [], content,
      );
      await enviarCartaoModeracaoGeral(sock, jid, msg, 'ℹ️ NINGUÉM ESTÁ SILENCIADO', [
        'Não há participantes mutados neste grupo.',
      ]);
      return;
    }

    // Cancela também timers de remoção já iniciados, para que ninguém seja
    // expulso por uma reincidência anterior depois do desmute em massa.
    if (global._muteTimers instanceof Map) {
      const prefixoTimer = `mute:${jid}:`;
      for (const [chaveTimer, timer] of global._muteTimers) {
        if (!chaveTimer.startsWith(prefixoTimer)) continue;
        clearTimeout(timer);
        global._muteTimers.delete(chaveTimer);
      }
    }

    await clearMuted(jid, msg.key.participant || msg.key.remoteJid);
    await registrarResultadoModeracao(
      sock, msg, jid, 'desmute', 'mass', 'sucesso',
      'lista-de-mutes-do-grupo-limpa', [], content,
    );
    await enviarCartaoModeracaoGeral(sock, jid, msg, '🔊 PARTICIPANTES LIBERADOS', [
      `${count} participante(s) foram desmutados.`,
      'Todos já podem voltar a falar! 🎤',
    ]);
    return;
  }

  // ── Desmute individual ─────────────────────────────────────
  const targetValidation = await resolverAlvoModeracao(sock, msg, content, jid, { protectElevated: true, botJid });
  if (targetValidation.status === 'missing') {
    const textoComando = content?.conversation || content?.extendedTextMessage?.text || '';
    await enviarAjudaModeracao(sock, msg, jid, {
      comando: 'desmute',
      prefixo: prefixoDoComando(textoComando, 'desmute'),
      descricao: 'Retire o silêncio de uma pessoa ou de todos os participantes que estão mutados.',
      formato: '@pessoa',
      exemplos: ['@fulano', '@all'],
      observacoes: ['Mencione a pessoa ou responda a uma mensagem dela.', 'Use @all para liberar todos os participantes mutados neste grupo.'],
      cabecalhoCompacto: true,
      formatacaoGeral: true,
    }, '🔊 LIBERAR PARTICIPANTES');
    return;
  }
  if (targetValidation.status !== 'ok') {
    await informarAlvoModeracaoBloqueado(sock, msg, jid, targetValidation, true);
    return;
  }
  const targetJid = targetValidation.targetJid;

  const nome = await resolveDisplayName(targetJid, sock, contactNames, { candidateJids: targetValidation.identifiers || getContextTargetJids(content) });

  if (!(await unmuteUser(jid, targetJid, targetValidation.identifiers || [], msg.key.participant || msg.key.remoteJid))) {
    await registrarResultadoModeracao(
      sock, msg, jid, 'desmute', 'individual', 'ignorada',
      'participante-nao-estava-silenciado', [targetJid], content,
    );
    await enviarCartaoModeracaoGeral(sock, jid, msg, 'ℹ️ PARTICIPANTE NÃO SILENCIADO', [
      `${nome} não está mutado(a) neste grupo.`,
    ]);
    return;
  }

  await registrarResultadoModeracao(
    sock, msg, jid, 'desmute', 'individual', 'sucesso',
    'participante-removido-da-lista-de-mute-do-grupo', [targetJid], content,
  );
  await enviarCartaoModeracaoGeral(sock, jid, msg, '🔊 PARTICIPANTE LIBERADO', [
    `${nome} foi desmutado(a) e já pode voltar a falar! 🎤`,
  ], { mentions: [targetJid] });
}

module.exports = { handleMute, handleMutados, handleDesmute };
