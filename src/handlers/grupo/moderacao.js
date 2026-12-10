'use strict';

const fs   = require('fs');
const path = require('path');
const Usuario = require('../../models/Usuario');
const { normalizarJid, normalizarJidUsuario } = require('../../utils/identity');
const { resolveDisplayName, resolveUsuarioInfo, getParticipantJids } = require('../../utils/identity');

const {
  somenteGrupo,
  checkAdmin,
  isBotJid,
  normalizeJidBase,
  resolveTargetJid,
  sameGroupParticipant,
  muteUser,
  unmuteUser,
  isMuted,
  mutedCount,
  clearMuted,
  getGroupMetadataCached,
} = require('./helpers');
const { getAlternateSenderJids } = require('../../utils/identity');
const { prefixoDoComando, enviarAjudaTico } = require('../../utils/tico-help');
const stringWidth = require('string-width');
const { formatarCartaoTico } = require('../../utils/mensagens');

const BAN_IMAGE_PATH = path.join(__dirname, '..', '..', '..', 'Audio-Image', 'imageban.jpg');
const BAN_VIDEO_PATH = path.join(__dirname, '..', '..', '..', 'Audio-Image', 'ban.mp4');
const BAN_AUDIO_PATH = path.join(__dirname, '..', '..', '..', 'Audio-Image', 'audioban.mp4');

function getContextTargetJids(content) {
  const context = content?.extendedTextMessage?.contextInfo;
  return [...(context?.mentionedJid || []), context?.participant]
    .filter(value => typeof value === 'string' && value.trim());
}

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
    if (!entrada && entradas.length === participantes.length) {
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

async function enviarMidiasBan(sock, jid, targetJid, legenda) {
  let videoEnviado = false;
  try {
    const video = await fs.promises.readFile(BAN_VIDEO_PATH);
    await sock.sendMessage(jid, {
      video,
      gifPlayback: true,
      caption: legenda,
      mentions: [targetJid],
    });
    videoEnviado = true;
  } catch (erroVideo) {
    if (erroVideo?.code !== 'ENOENT') {
      console.warn('[handleBan] Não consegui enviar o vídeo de ban:', erroVideo?.message || erroVideo);
    }
  }

  if (!videoEnviado) {
    try {
      const imagem = await fs.promises.readFile(BAN_IMAGE_PATH);
      await sock.sendMessage(jid, {
        image: imagem,
        caption: legenda,
        mentions: [targetJid],
      });
    } catch (erroImagem) {
      if (erroImagem?.code !== 'ENOENT') {
        console.warn('[handleBan] Não consegui enviar a imagem de ban:', erroImagem?.message || erroImagem);
      }
    }
  }

  try {
    const audio = await fs.promises.readFile(BAN_AUDIO_PATH);
    await sock.sendMessage(jid, {
      audio,
      mimetype: 'audio/mp4',
      ptt: false,
    });
  } catch (erroAudio) {
    if (erroAudio?.code !== 'ENOENT') {
      console.warn('[handleBan] Não consegui enviar o áudio de ban:', erroAudio?.message || erroAudio);
    }
  }
}

function getSenderIdentity(msg) {
  const rawSender = msg?.key?.participant || msg?.key?.remoteJid;
  const senderJids = [...new Set([rawSender, ...getAlternateSenderJids(msg)]
    .filter(Boolean)
    .map(jid => normalizarJidUsuario(jid) || jid))];
  const senderBases = new Set(senderJids.map(normalizarJidUsuario).filter(Boolean));
  return { senderJids, senderBases };
}

// ═══════════════════════════════════════════════════════════════
// ─── !ban ──────────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleBan(sock, msg, content, jid, botJid, contactNames) {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, { text: '⚠️ Apenas em grupos.' }, { quoted: msg });
    return;
  }
  if (!await checkAdmin(sock, msg, jid, 'ban')) return;

  const senderJid  = msg.key.participant || msg.key.remoteJid;
  const senderBases = new Set([senderJid, ...getAlternateSenderJids(msg)].map(normalizarJidUsuario).filter(Boolean));
  const textCmd    = (content.conversation || content.extendedTextMessage?.text || '').toLowerCase();
  const isAll      = /@all/.test(textCmd);

  // ── Ban em massa (@all) — Proteção aos admins do grupo ────────
  if (isAll) {
    let meta;
    try {
      meta = await getGroupMetadataCached(sock, jid);
    } catch (err) {
      console.error('[handleBan @all] Erro ao buscar metadata:', err.message);
      await sock.sendMessage(jid, { text: '❌ Não consegui buscar membros.' }, { quoted: msg });
      return;
    }

    if (!meta?.participants) {
      await sock.sendMessage(jid, { text: '❌ Não consegui buscar membros.' }, { quoted: msg });
      return;
    }

    const targets = meta.participants
      .filter(p => {
        if (!p) return false;
        if (isBotJid(p.id, botJid, getParticipantJids(p))) return false;
        if (p.admin) return false; // Proteção: ignora outros admins!
        const participantIds = getParticipantJids(p);
        return !participantIds.some(id => senderBases.has(id));
      })
      .map(p => p.id);

    if (targets.length === 0) {
      await sock.sendMessage(jid, { text: '⚠️ Nenhum membro comum para remover.' }, { quoted: msg });
      return;
    }

    await sock.sendMessage(jid, {
      text: `🔨 *Removendo ${targets.length} membro(s) (admins preservados)...*\n_Aguarde um momento._`,
    }, { quoted: msg });

    let ok = 0, fail = 0;
    const falhas = [];
    const removidos = [];

    for (let i = 0; i < targets.length; i += 5) {
      const lote = targets.slice(i, i + 5);
      try {
        const resposta = await sock.groupParticipantsUpdate(jid, lote, 'remove');
        const resultados = avaliarResultadoRemocao(resposta, lote);
        for (const resultado of resultados) {
          if (resultado.ok) {
            ok++;
            removidos.push(resultado.jid);
          } else {
            fail++;
            falhas.push(resultado);
            console.warn(
              '[handleBan @all] WhatsApp não confirmou a remoção de',
              resultado.jid,
              'status:',
              resultado.status
            );
          }
        }
      } catch (erroLote) {
        // Só faz fallback individual quando a chamada em lote lança erro.
        // Uma resposta HTTP com status de falha não deve ser contada como sucesso.
        for (const participante of lote) {
          try {
            const resposta = await sock.groupParticipantsUpdate(jid, [participante], 'remove');
            const [resultado] = avaliarResultadoRemocao(resposta, [participante]);
            if (resultado?.ok) {
              ok++;
              removidos.push(participante);
            } else {
              fail++;
              falhas.push(resultado || { jid: participante, status: 'sem confirmação' });
            }
          } catch (erroIndividual) {
            fail++;
            falhas.push({
              jid: participante,
              status: String(erroIndividual?.statusCode || erroIndividual?.status || 'erro'),
              erro: erroIndividual?.message || erroLote?.message || 'Falha desconhecida',
            });
            console.warn('[handleBan @all] Falha ao remover', participante, erroIndividual?.message || erroIndividual);
          }
        }
      }

      if (i + 5 < targets.length) await new Promise(r => setTimeout(r, 500));
    }

    for (const participante of removidos) unmuteUser(jid, participante);

    const resumoFalhas = falhas.slice(0, 5).map(resultado =>
      `• @${normalizeJidBase(resultado.jid)}: ${resultado.erro || descreverFalhaRemocao(resultado)}`
    ).join('\n');
    await sock.sendMessage(jid, {
      text:
        `🔨 *Ban em massa finalizado*\n\n` +
        `✅ Removidos confirmados: *${ok}*\n` +
        `❌ Não removidos/sem confirmação: *${fail}*\n` +
        (fail ? `\n*Detalhes das falhas:*\n${resumoFalhas}\n\n⚠️ Verifique se o Tico é administrador e se os alvos não são administradores protegidos.` : '') +
        `\n_(Admins e o bot foram preservados)_`,
      mentions: falhas.slice(0, 5).map(resultado => resultado.jid),
    }, { quoted: msg });
    return;
  }

  // ── Ban individual ─────────────────────────────────────────
  const targetJid = await resolveTargetJid(sock, msg, content, jid);
  if (!targetJid) {
    const textoComando = content?.conversation || content?.extendedTextMessage?.text || '';
    await enviarAjudaTico(sock, msg, jid, {
      comando: 'ban',
      prefixo: prefixoDoComando(textoComando, 'ban'),
      titulo: 'REMOVER UM PARTICIPANTE',
      descricao: 'Remova uma pessoa do grupo ou aplique a ação aos participantes que não são administradores.',
      formato: '@pessoa',
      exemplos: ['@fulano', '@all'],
      observacoes: ['Você também pode responder à mensagem da pessoa e usar o comando sem marcar ninguém.', 'O Tico preserva os administradores e a própria conta do bot.'],
    });
    return;
  }

  if (await sameGroupParticipant(sock, jid, senderJid, targetJid, getAlternateSenderJids(msg))) {
    await sock.sendMessage(jid, { text: '🤡 Você não pode banir a si mesmo.' }, { quoted: msg });
    return;
  }

  if (isBotJid(targetJid, botJid)) {
    await sock.sendMessage(jid, { text: '🤖 Não é possível banir o bot!' }, { quoted: msg });
    return;
  }

  // Remove primeiro. O retorno precisa confirmar status 200 para não anunciar
  // um ban que o WhatsApp recusou silenciosamente.
  try {
    const resposta = await sock.groupParticipantsUpdate(jid, [targetJid], 'remove');
    const [resultado] = avaliarResultadoRemocao(resposta, [targetJid]);
    if (!resultado?.ok) {
      console.warn(
        '[handleBan] WhatsApp não confirmou a remoção:',
        targetJid,
        'status:',
        resultado?.status || 'sem confirmação'
      );
      return sock.sendMessage(jid, {
        text: '❌ Não consegui confirmar a remoção de @' + normalizeJidBase(targetJid) + '.\n' +
          descreverFalhaRemocao(resultado || { status: 'sem confirmação' }),
        mentions: [targetJid],
      }, { quoted: msg });
    }
  } catch (err) {
    console.error('[handleBan] Erro ao remover:', err?.stack || err?.message || err);
    const status = String(err?.statusCode || err?.status || '');
    const detalhe = status
      ? descreverFalhaRemocao({ status })
      : 'Ocorreu um erro de comunicação com o WhatsApp. Tente novamente.';
    return sock.sendMessage(jid, {
      text: '❌ Não consegui remover @' + normalizeJidBase(targetJid) + '.\n' + detalhe,
      mentions: [targetJid],
    }, { quoted: msg });
  }

  // O servidor confirmou a remoção. Limpeza e resposta não dependem do envio de mídia.
  unmuteUser(jid, targetJid, getContextTargetJids(content));
  const banCaption = `🔨 @${normalizeJidBase(targetJid)} foi banido(a) do grupo! Tchau! 👋`;
  await sock.sendMessage(jid, {
    text: banCaption,
    mentions: [targetJid],
  }, { quoted: msg }).catch(err => {
    console.warn('[handleBan] Remoção confirmada, mas não consegui enviar o aviso:', err?.message || err);
  });

  // Vídeo/áudio são complementos: nunca atrasam nem bloqueiam a remoção.
  void enviarMidiasBan(sock, jid, targetJid, banCaption).catch(err => {
    console.warn('[handleBan] Remoção confirmada, mas a mídia falhou:', err?.message || err);
  });
}

// ═══════════════════════════════════════════════════════════════
// ─── !mute ────────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleMute(sock, msg, content, jid, botJid, contactNames) {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, { text: '⚠️ Apenas em grupos.' }, { quoted: msg });
    return;
  }
  if (!await checkAdmin(sock, msg, jid, 'mute')) return;

  const senderJid  = msg.key.participant || msg.key.remoteJid;
  const senderBases = new Set([senderJid, ...getAlternateSenderJids(msg)].map(normalizarJidUsuario).filter(Boolean));
  const textCmd    = (content.conversation || content.extendedTextMessage?.text || '').toLowerCase();
  const isAll      = /@all/.test(textCmd);

  // ── Mute em massa (@all) — Proteção aos admins do grupo ──────
  if (isAll) {
    let meta;
    try {
      meta = await getGroupMetadataCached(sock, jid);
    } catch (err) {
      console.error('[handleMute @all] Erro:', err.message);
      await sock.sendMessage(jid, { text: '❌ Não consegui buscar membros.' }, { quoted: msg });
      return;
    }

    if (!meta?.participants) {
      await sock.sendMessage(jid, { text: '❌ Não consegui buscar membros.' }, { quoted: msg });
      return;
    }

    const targets = meta.participants
      .filter(p => {
        if (!p) return false;
        if (isBotJid(p.id, botJid, getParticipantJids(p))) return false;
        if (p.admin) return false; // Proteção: ignora admins!
        const participantIds = getParticipantJids(p);
        return !participantIds.some(id => senderBases.has(id));
      })
      .map(p => p.id);

    if (targets.length === 0) {
      await sock.sendMessage(jid, {
        text: '⚠️ Nenhum membro comum para mutar.',
      }, { quoted: msg });
      return;
    }

    for (const t of targets) muteUser(jid, t);

    await sock.sendMessage(jid, {
      text: `🔇 *${targets.length} membro(s) mutados (admins preservados)!*\n_Se falarem, o Tico tentará removê-los em 20s. Para isso, precisa ser administrador do grupo._`,
    }, { quoted: msg });
    return;
  }

  // ── Mute individual ────────────────────────────────────────
  const targetJid = await resolveTargetJid(sock, msg, content, jid);
  if (!targetJid) {
    const textoComando = content?.conversation || content?.extendedTextMessage?.text || '';
    await enviarAjudaTico(sock, msg, jid, {
      comando: 'mute',
      prefixo: prefixoDoComando(textoComando, 'mute'),
      titulo: 'SILENCIAR PARTICIPANTES',
      descricao: 'Impede que um participante continue enviando mensagens no grupo.',
      formato: '@pessoa',
      exemplos: ['@fulano', '@all'],
      observacoes: ['Para selecionar uma pessoa, mencione-a ou responda a uma mensagem dela.', 'Use @all para silenciar participantes comuns; administradores são preservados.'],
      relacionados: [prefixoDoComando(textoComando, 'mute') + 'desmute @pessoa', prefixoDoComando(textoComando, 'mute') + 'desmute @all'],
    });
    return;
  }

  if (isBotJid(targetJid, botJid)) {
    await sock.sendMessage(jid, { text: '🤖 Não é possível mutar o bot.' }, { quoted: msg });
    return;
  }

  const nomeAlvo = await resolveDisplayName(targetJid, sock, contactNames, { fallback: 'Participante' });

  if (isMuted(jid, targetJid)) {
    await sock.sendMessage(jid, {
      text: `ℹ️ *${nomeAlvo}* já está mutado(a).`,
    }, { quoted: msg });
    return;
  }

  muteUser(jid, targetJid);

  await sock.sendMessage(jid, {
    text: `🔇 *${nomeAlvo}* foi mutado(a)!\n_Se falar, o Tico tentará removê-lo(a) em 20s. Para isso, precisa ser administrador do grupo._`,
  }, { quoted: msg });
}

// ═══════════════════════════════════════════════════════════════
// ─── !desmute ─────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleDesmute(sock, msg, content, jid, botJid, contactNames) {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, { text: '⚠️ Apenas em grupos.' }, { quoted: msg });
    return;
  }
  if (!await checkAdmin(sock, msg, jid, 'desmute')) return;

  const textCmd = (content.conversation || content.extendedTextMessage?.text || '').toLowerCase();
  const isAll   = /@all/.test(textCmd);

  // ── Desmute em massa (@all) ────────────────────────────────
  if (isAll) {
    const count = mutedCount(jid);
    if (count === 0) {
      await sock.sendMessage(jid, {
        text: 'ℹ️ Nenhum membro está mutado neste grupo.',
      }, { quoted: msg });
      return;
    }

    clearMuted(jid);
    await sock.sendMessage(jid, {
      text: `🔊 *${count} membro(s) desmutados!* Podem falar! 🎤`,
    }, { quoted: msg });
    return;
  }

  // ── Desmute individual ─────────────────────────────────────
  const targetJid = await resolveTargetJid(sock, msg, content, jid);
  if (!targetJid) {
    const textoComando = content?.conversation || content?.extendedTextMessage?.text || '';
    await enviarAjudaTico(sock, msg, jid, {
      comando: 'desmute',
      prefixo: prefixoDoComando(textoComando, 'desmute'),
      titulo: 'LIBERAR PARTICIPANTES',
      descricao: 'Retire o silêncio de uma pessoa ou de todos os participantes que estão mutados.',
      formato: '@pessoa',
      exemplos: ['@fulano', '@all'],
      observacoes: ['Mencione a pessoa ou responda a uma mensagem dela.', 'Use @all para liberar todos os participantes mutados neste grupo.'],
    });
    return;
  }

  const nome = await resolveDisplayName(targetJid, sock, contactNames, { candidateJids: getContextTargetJids(content) });

  if (!unmuteUser(jid, targetJid)) {
    await sock.sendMessage(jid, {
      text: `ℹ️ *${nome}* não está mutado(a) neste grupo.`,
    }, { quoted: msg });
    return;
  }

  if (global._muteTimers) {
    const chaveTimer = `mute:${jid}:${normalizarJid(targetJid)}`;
    const timer = global._muteTimers.get(chaveTimer);
    if (timer) {
      clearTimeout(timer);
      global._muteTimers.delete(chaveTimer);
    }
  }

  await sock.sendMessage(jid, {
    text: `🔊 *${nome}* foi desmutado(a)! Pode falar! 🎤`,
    mentions: [targetJid],
  });
}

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
        const resultados = avaliarResultadoRemocao(resposta, lote);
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
    const resposta = await sock.groupParticipantsUpdate(jid, [targetJid], acao);
    const [resultado] = avaliarResultadoRemocao(resposta, [targetJid]);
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
          '@' + targetBase + ' foi promovido(a) a administrador(a) deste grupo.\n\n' +
          'A partir de agora, esta pessoa passa a ter as permiss\u00f5es de administra\u00e7\u00e3o disponibilizadas pelo WhatsApp, incluindo a gest\u00e3o de participantes e de algumas configura\u00e7\u00f5es do grupo.\n\n' +
          '_Use este cargo com responsabilidade!_'
        : '\u{1F6E1}\ufe0f *CARGO DE ADMINISTRADOR REMOVIDO*\n\n' +
          '@' + targetBase + ' deixou de ser administrador(a) deste grupo.\n\n' +
          'A pessoa continua no grupo como participante, mas j\u00e1 n\u00e3o possui as permiss\u00f5es administrativas.\n\n' +
          '_A altera\u00e7\u00e3o foi confirmada pelo WhatsApp._',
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

// ═══════════════════════════════════════════════════════════════
// ─── !reportar ─────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

function formatarCartaoModeracao(titulo, linhas = []) {
  const saida = formatarCartaoTico(titulo, linhas, { margemLargura: 0 }).split(/\r?\n/u);
  const ornamento = '⋆｡𖦹°⭒✦⭒°𖦹｡⋆';
  const margemMinima = 9;
  const molduraBase = `┏${'┉'.repeat(margemMinima)}${ornamento}${'┉'.repeat(margemMinima)}┓`;
  const larguraTitulo = stringWidth(`┋✦ ${String(titulo || '').trim()} ✦`);
  const extensao = Math.ceil(Math.max(0, larguraTitulo - stringWidth(molduraBase)) / 2);
  const margem = '┉'.repeat(margemMinima + extensao);
  const molduraSuperior = `┏${margem}${ornamento}${margem}┓`;
  const molduraInferior = `┗${margem}${ornamento}${margem}┛`;

  saida[0] = molduraSuperior;
  saida[2] = molduraInferior;
  saida[saida.length - 1] = `┋${'━'.repeat(Math.max(1, stringWidth(molduraSuperior) - 1))}`;
  return saida.join('\n');
}

async function enviarAjudaModeracao(sock, msg, jid, opcoes, tituloCartao) {
  const {
    comando,
    prefixo = '!',
    descricao = '',
    formato = '',
    exemplos = [],
    observacoes = [],
    relacionados = [],
  } = opcoes;
  const linhas = [];

  if (descricao) linhas.push(descricao);
  linhas.push('', '*COMO USAR*');
  if (formato) linhas.push(prefixo + comando + ' ' + formato);
  if (exemplos.length) {
    linhas.push('', '*EXEMPLOS*');
    for (const exemplo of exemplos) {
      linhas.push(String(exemplo).startsWith(prefixo) ? exemplo : prefixo + comando + ' ' + exemplo);
    }
  }
  if (observacoes.length) linhas.push('', '*OBSERVAÇÕES*', ...observacoes);
  if (relacionados.length) linhas.push('', '*COMANDOS RELACIONADOS*', ...relacionados);

  const texto = formatarCartaoModeracao(tituloCartao, linhas);
  await sock.sendMessage(jid, { text: texto }, msg ? { quoted: msg } : {});
  return texto;
}

async function handleReportar(sock, msg, content, jid, contactNames, botJid) {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, { text: '⚠️ Apenas em grupos.' }, { quoted: msg }); return;
  }
  if (!await checkAdmin(sock, msg, jid, 'reportar')) return;

  const reportedJidRaw = await resolveTargetJid(sock, msg, content, jid);

  if (!reportedJidRaw) {
    const textoComando = content?.conversation || content?.extendedTextMessage?.text || '';
    await enviarAjudaModeracao(sock, msg, jid, {
      comando: 'reportar',
      prefixo: prefixoDoComando(textoComando, 'reportar'),
      descricao: 'Registre uma advertência para uma pessoa que descumpriu as regras do grupo.',
      formato: '@pessoa',
      exemplos: ['@fulano'],
      observacoes: ['Você também pode responder diretamente à mensagem da pessoa e usar o comando.', 'Ao acumular três advertências, o participante pode ser removido automaticamente.'],
    }, '⚠️ ADVERTIR PARTICIPANTE');
    return;
  }

  const { resolvedJid, userData } = await resolveUsuarioInfo(reportedJidRaw, sock);
  const reportedJid = userData?.idWhatsApp || resolvedJid || reportedJidRaw;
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
    { upsert: true, new: true },
  );

  const current = usuario?.warnings?.get?.(groupKey) ?? usuario?.warnings?.[groupKey] ?? 0;
  const nome    = await resolveDisplayName(reportedJid, sock, contactNames, { candidateJids: getContextTargetJids(content) });

  if (current >= 3) {
    try {
      await sock.groupParticipantsUpdate(jid, [reportedJid], 'remove');

      await Usuario.updateOne(
        { idWhatsApp: reportedJid },
        { $unset: { [`warnings.${groupKey}`]: '' } },
      );

      await sock.sendMessage(jid, {
        text: formatarCartaoModeracao('🚫 PARTICIPANTE REMOVIDO', [
          `👤 *${nome}* foi removido(a)!`,
          '_Motivo: 3 advertências acumuladas. Mereceu!_ 👋',
        ]),
        mentions: [reportedJid],
      });
    } catch (err) {
      console.error('[handleReportar] Erro ao remover:', err.message);
      await sock.sendMessage(jid, {
        text: formatarCartaoModeracao('⚠️ FALHA NA REMOÇÃO', [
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
    await sock.sendMessage(jid, {
      text: formatarCartaoModeracao(`⚠️ ${nivelLabel} ADVERTÊNCIA`, [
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
// ─── !removerreporte ───────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleRemoverReporte(sock, msg, content, jid, contactNames, botJid) {
  if (!somenteGrupo(jid)) {
    return sock.sendMessage(jid, { text: '⚠️ Apenas em grupos.' }, { quoted: msg });
  }

  if (!await checkAdmin(sock, msg, jid, 'removerreporte')) return;

  const { senderBases } = getSenderIdentity(msg);

  const targetJidRaw = await resolveTargetJid(sock, msg, content, jid);

  if (!targetJidRaw) {
    const textoComando = content?.conversation || content?.extendedTextMessage?.text || '';
    return enviarAjudaModeracao(sock, msg, jid, {
      comando: 'removerreporte',
      prefixo: prefixoDoComando(textoComando, 'removerreporte'),
      descricao: 'Retire uma advertência registrada para um participante.',
      formato: '@pessoa',
      exemplos: ['@fulano'],
      observacoes: ['Mencione a pessoa ou responda a uma mensagem dela.', 'O comando remove apenas uma advertência por uso.'],
    }, '↩️ REMOVER ADVERTÊNCIA');
  }

  const { resolvedJid, userData } = await resolveUsuarioInfo(targetJidRaw, sock);
  const targetJid  = userData?.idWhatsApp || resolvedJid || targetJidRaw;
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
    return sock.sendMessage(jid, {
      text: formatarCartaoModeracao('✅ SEM ADVERTÊNCIAS', [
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

  const nivelEmoji  = novoValor === 0 ? '🟢' : novoValor === 1 ? '🟡' : '🟠';
  const textoStatus = novoValor === 0
    ? `🎉 *${nome}* está limpo(a)! Sem advertências neste grupo.`
    : `${nivelEmoji} *${nome}* agora tem *${novoValor}/3* advertência(s).`;

  await sock.sendMessage(jid, {
    text: formatarCartaoModeracao('✅ ADVERTÊNCIA REMOVIDA', [
      `👤 Usuário: *@${targetBase}*`,
      `📉 Era: *${atual}/3* → Agora: *${novoValor}/3*`,
      textoStatus,
    ]),
    mentions: [targetJid],
  }, { quoted: msg });
}

// ═══════════════════════════════════════════════════════════════
// ─── !apagarmsg ───────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleApagarMsg(sock, msg, content, jid) {
  if (!jid.endsWith('@g.us')) {
    await sock.sendMessage(jid, { text: '⚠️ Este comando só funciona em grupos.' }, { quoted: msg });
    return;
  }
  if (!await checkAdmin(sock, msg, jid, 'apagarmsg')) return;

  const contextInfo = content?.extendedTextMessage?.contextInfo
                   || msg?.message?.extendedTextMessage?.contextInfo;

  const quotedKey  = contextInfo?.stanzaId;
  const quotedUser = contextInfo?.participant;

  if (!quotedKey) {
    const textoComando = content?.conversation || content?.extendedTextMessage?.text || '';
    await enviarAjudaModeracao(sock, msg, jid, {
      comando: 'apagarmsg',
      prefixo: prefixoDoComando(textoComando, 'apagarmsg'),
      descricao: 'Apague uma mensagem enviada no grupo.',
      formato: '(responder à mensagem)',
      exemplos: ['responda à mensagem desejada e envie o comando'],
      observacoes: ['O Tico precisa ser administrador para apagar mensagens de outros participantes.'],
    }, '🗑️ APAGAR MENSAGEM');
    return;
  }

  try {
    await sock.sendMessage(jid, {
      delete: {
        remoteJid:   jid,
        fromMe:      false,
        id:          quotedKey,
        participant: quotedUser,
      },
    });
    await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } });
  } catch (err) {
    console.error('[handleApagarMsg] Erro ao apagar mensagem:', err.message);
    await sock.sendMessage(jid, {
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
    await sock.sendMessage(jid, {
      text: formatarCartaoModeracao('🧹 ADVERTÊNCIAS ZERADAS', [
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


  await Usuario.updateOne(
    { idWhatsApp: targetJid },
    { $unset: { [`warnings.${groupKey}`]: '' } }
  );

  await sock.sendMessage(jid, {
    text: formatarCartaoModeracao('🧹 ADVERTÊNCIAS ZERADAS', [
      `Advertências de *@${targetBase}* foram totalmente zeradas!`,
    ]),
    mentions: [targetJid],
  }, { quoted: msg });
}

module.exports = {
  handleBan,
  handleMute,
  handleDesmute,
  handlePromoverRebaixar,
  handleReportar,
  handleRemoverReporte,
  handleApagarMsg,
  handleLimparWarns,
};
