'use strict';

const { normalizarJidUsuario, getParticipantJids, getAlternateSenderJids } = require('../../../utils/identity');

const {
  somenteGrupo,
  checkAdmin,
  isBotJid,
  normalizeJidBase,
  resolveTargetJid,
  getGroupMetadataCached,
} = require('../helpers');

const { prefixoDoComando, enviarAjudaTico } = require('../../../utils/tico-help');

const { avaliarResultadoRemocao, descreverFalhaCargo } = require('./resultados');
const { verifiedAliasesByTarget } = require('../../../utils/groups/participant-operation-result');

// ═══════════════════════════════════════════════════════════════
// ─── !promover / !rebaixar ─────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handlePromoverRebaixar(sock, msg, content, jid, acao, botJid, contactNames) {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, { text: '⚠️ Apenas em grupos.' }, { quoted: msg }); return;
  }
  const comando = acao === 'promote' ? 'promover' : 'rebaixar';
  // Qualquer administrador atual do grupo pode executar as ações de moderação.
  // Não existe mais permissão especial nem punição/rebaixamento automático.
  if (!await checkAdmin(sock, msg, jid, comando)) return;

  const senderJid = msg.key.participant || msg.key.remoteJid;
  const senderAlternateJids = getAlternateSenderJids(msg);
  const senderBases = new Set([senderJid, ...senderAlternateJids].map(normalizarJidUsuario).filter(Boolean));

  const textMsg   = content.conversation || content.extendedTextMessage?.text || '';
  const isAll     = /@all\b/i.test(textMsg);
  if (isAll) {
    let meta;
    try {
      meta = await getGroupMetadataCached(sock, jid);
    } catch (err) {
      console.error('[handlePromoverRebaixar @all] Erro:', err.message);
      await sock.sendMessage(jid, { text: '❌ Não consegui buscar membros.' }, { quoted: msg }); return;
    }

    if (!meta?.participants) {
      await sock.sendMessage(jid, { text: '❌ Não consegui buscar membros.' }, { quoted: msg }); return;
    }

    const alvos = acao === 'promote'
      ? meta.participants
          .filter(p => p && !p.admin && !isBotJid(p.id, botJid, getParticipantJids(p)))
          .map(p => p.id)
      : meta.participants
          .filter(p =>
            p &&
            p.admin &&
            !isBotJid(p.id, botJid, getParticipantJids(p)) &&
            !getParticipantJids(p).some(id => senderBases.has(id))
          )
          .map(p => p.id);

    if (alvos.length === 0) {
      const descricao = acao === 'promote'
        ? 'Todos os participantes eleg\u00edveis j\u00e1 s\u00e3o administradores.'
        : 'N\u00e3o h\u00e1 outros administradores dispon\u00edveis para rebaixar.';
      await sock.sendMessage(jid, {
        text: '\u2139\ufe0f *Nenhuma altera\u00e7\u00e3o necess\u00e1ria*\n\n' + descricao + '\n_O Tico e o autor do comando s\u00e3o preservados quando aplic\u00e1vel._',
      }, { quoted: msg });
      return;
    }

    await sock.sendMessage(jid, { react: { text: '⏳', key: msg.key } });

    let ok = 0, fail = 0;
    const falhas = [];
    for (let i = 0; i < alvos.length; i += 5) {
      const lote = alvos.slice(i, i + 5);
      try {
        const resposta = await sock.groupParticipantsUpdate(jid, lote, acao);
        const resultados = avaliarResultadoRemocao(resposta, lote, verifiedAliasesByTarget(meta, lote));
        for (const resultado of resultados) {
          if (resultado.ok) ok++;
          else {
            fail++;
            falhas.push(resultado);
          }
        }
      } catch (err) {
        for (const participante of lote) {
          fail++;
          falhas.push({ jid: participante, status: 'erro', erro: err?.message || 'Falha de comunica\u00e7\u00e3o com o WhatsApp.' });
        }
      }
      if (i + 5 < alvos.length) await new Promise(r => setTimeout(r, 800));
    }

    const promovendo = acao === 'promote';
    const resumoFalhas = falhas.slice(0, 5).map(resultado =>
      '\u2022 @' + normalizeJidBase(resultado.jid) + ': ' + (resultado.erro || descreverFalhaCargo(resultado, acao))
    ).join('\n');
    const maisFalhas = falhas.length > 5 ? '\n... e mais ' + (falhas.length - 5) + ' participante(s).' : '';
    const linhas = [
      (promovendo ? '\u{1F451} *PROMO\u00c7\u00c3O EM MASSA FINALIZADA*' : '\u{1F6E1}\ufe0f *REBAIXAMENTO EM MASSA FINALIZADO*'),
      '',
      (promovendo ? '\u2705 Promo\u00e7\u00f5es confirmadas: ' : '\u2705 Rebaixamentos confirmados: ') + '*' + ok + '*',
      '\u26a0\ufe0f N\u00e3o confirmados: *' + fail + '*',
      '',
      promovendo
        ? 'Foram considerados apenas participantes que ainda n\u00e3o eram administradores.'
        : 'Foram considerados os outros administradores; quem executou o comando foi preservado.',
      'O Tico Bot tamb\u00e9m foi exclu\u00eddo da opera\u00e7\u00e3o.',
    ];
    if (resumoFalhas) linhas.push('', '*Participantes sem confirma\u00e7\u00e3o*', resumoFalhas + maisFalhas);
    await sock.sendMessage(jid, { text: linhas.join('\n') }, { quoted: msg });
    return;
  }

  // ── Ação individual ────────────────────────────────────────
  const targetJid = await resolveTargetJid(sock, msg, content, jid);
  if (!targetJid) {
    await enviarAjudaTico(sock, msg, jid, {
      comando,
      prefixo: prefixoDoComando(textMsg, comando),
      titulo: acao === 'promote' ? 'PROMOVER UM PARTICIPANTE' : 'REBAIXAR UM ADMINISTRADOR',
      descricao: acao === 'promote' ? 'Conceda o cargo de administrador a uma pessoa.' : 'Retire o cargo de administrador de uma pessoa.',
      formato: '@pessoa ou @all',
      exemplos: ['@fulano', '@all'],
      observacoes: [
        'Mencione a pessoa ou responda a uma mensagem dela.',
        'O uso de @all aplica a a\u00e7\u00e3o aos participantes eleg\u00edveis e preserva o autor do comando e o Tico.',
        'Apenas administradores podem executar o comando; o Tico s\u00f3 confirma as altera\u00e7\u00f5es aceites pelo WhatsApp.',
      ],
    });
    return;
  }

  if (isBotJid(targetJid, botJid)) {
    await sock.sendMessage(jid, {
      text: acao === 'promote'
        ? '🤖 O bot já cuida de si mesmo, obrigado!'
        : '🤖 Não é possível rebaixar o bot.',
    }, { quoted: msg }); return;
  }

  if (acao === 'demote' && senderBases.has(normalizarJidUsuario(targetJid))) {
    await sock.sendMessage(jid, { text: '🤡 Você não pode se rebaixar.' }, { quoted: msg }); return;
  }

  const targetBase = normalizeJidBase(targetJid);
  try {
    let aliases = new Map();
    if (typeof sock.groupMetadata === 'function') {
      try { aliases = verifiedAliasesByTarget(await sock.groupMetadata(jid), [targetJid]); }
      catch { /* somente o retorno explícito, sem aliases da mensagem */ }
    }
    const resposta = await sock.groupParticipantsUpdate(jid, [targetJid], acao);
    const [resultado] = avaliarResultadoRemocao(resposta, [targetJid], aliases);
    if (!resultado?.ok) {
      const detalhe = descreverFalhaCargo(resultado || { status: 'sem confirma\u00e7\u00e3o' }, acao);
      await sock.sendMessage(jid, {
        text:
          '\u26a0\ufe0f *N\u00e3o foi poss\u00edvel confirmar a altera\u00e7\u00e3o*\n\n' +
          'Participante: @' + targetBase + '\n' + detalhe + '\n\n' +
          '_Nenhuma mensagem de sucesso ser\u00e1 enviada sem confirma\u00e7\u00e3o do WhatsApp._',
        mentions: [targetJid],
      }, { quoted: msg });
      return;
    }

    const promovendo = acao === 'promote';
    await sock.sendMessage(jid, {
      text: promovendo
        ? '\u{1F451} *NOVO ADMINISTRADOR*\n\n' +
          '@' + targetBase + ' agora \u00e9 administrador(a) do grupo.'
        : '\u{1F6E1}\ufe0f *CARGO DE ADMINISTRADOR REMOVIDO*\n\n' +
          '@' + targetBase + ' agora \u00e9 participante do grupo.',
      mentions: [targetJid],
    }, { quoted: msg });
  } catch (err) {
    console.error('[handlePromoverRebaixar] Erro:', err.message);
    const status = String(err?.statusCode || err?.status || '');
    const detalhe = status
      ? descreverFalhaCargo({ status }, acao)
      : 'Ocorreu um erro de comunica\u00e7\u00e3o com o WhatsApp. Verifique se o Tico Bot \u00e9 administrador e tente novamente.';
    await sock.sendMessage(jid, {
      text: '\u26a0\ufe0f *N\u00e3o consegui alterar o cargo de @' + targetBase + '.*\n' + detalhe,
      mentions: [targetJid],
    }, { quoted: msg });
  }
}

module.exports = { handlePromoverRebaixar };
