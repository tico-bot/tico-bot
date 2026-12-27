'use strict';

const fs   = require('fs');
const path = require('path');
const Usuario = require('../../models/Usuario');
const { normalizarJid, normalizarJidUsuario } = require('../../utils/identity');
const { resolveDisplayName, resolveUsuarioInfo, getParticipantJids } = require('../../utils/identity');

const {
  somenteGrupo,
  checkAdmin,
  isAdmin,
  isBotJid,
  normalizeJidBase,
  resolveTargetJid,
  sameGroupParticipant,
  muteUser,
  unmuteUser,
  isMuted,
  mutedCount,
  clearMuted,
  getMutedSet,
  getGroupMetadataCached,
  getVerifiedGroupParticipant,
} = require('./helpers');
const { getAlternateSenderJids } = require('../../utils/identity');
const {
  getGroupCommandPermissionStatus,
  getModeratorRoleStatusForJids,
} = require('../../services/tico-group-moderators');
const { registrarAuditoriaModerador } = require('../../services/tico-group-moderator-audit');
const antiFloodPolicy = require('../../services/tico-security').antiFlood;
const { prefixoDoComando, enviarAjudaTico } = require('../../utils/tico-help');
const { enviarMensagemSemCartao } = require('../diversao/tico-ui');
const { substituirMarcadoresBan } = require('./ban-personalizacao');
const {
  formatarCartaoTicoOrnamentado,
  compactarCabecalhoCartaoTico,
} = require('../../utils/mensagens');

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

async function enviarMidiasBan(sock, jid, targetJid, legenda, mensagemOriginal, configBan = null) {
  let midiaVisualEnviada = false;

  if (configBan?.banMidia && ['image', 'video'].includes(configBan.banMidiaTipo)) {
    try {
      const buffer = Buffer.from(configBan.banMidia, 'base64');
      if (!buffer.length) throw new Error('A mídia personalizada está vazia.');
      const payload = configBan.banMidiaTipo === 'image'
        ? { image: buffer, mimetype: configBan.banMidiaMime || 'image/jpeg' }
        : {
            video: buffer,
            mimetype: configBan.banMidiaMime || 'video/mp4',
            gifPlayback: configBan.banMidiaGif === true,
          };
      await enviarMensagemSemCartao(sock, jid, {
        ...payload,
        caption: legenda,
        mentions: [targetJid],
      });
      midiaVisualEnviada = true;
    } catch (erroPersonalizado) {
      console.warn('[handleBan] Mídia personalizada falhou; usando a mídia padrão:', erroPersonalizado?.message || erroPersonalizado);
    }
  }

  if (!midiaVisualEnviada) {
    try {
      const video = await fs.promises.readFile(BAN_VIDEO_PATH);
      await enviarMensagemSemCartao(sock, jid, {
        video,
        gifPlayback: true,
        caption: legenda,
        mentions: [targetJid],
      });
      midiaVisualEnviada = true;
    } catch (erroVideo) {
      if (erroVideo?.code !== 'ENOENT') {
        console.warn('[handleBan] Não consegui enviar o vídeo de ban:', erroVideo?.message || erroVideo);
      }
    }
  }

  if (!midiaVisualEnviada) {
    try {
      const imagem = await fs.promises.readFile(BAN_IMAGE_PATH);
      await enviarMensagemSemCartao(sock, jid, {
        image: imagem,
        caption: legenda,
        mentions: [targetJid],
      });
      midiaVisualEnviada = true;
    } catch (erroImagem) {
      if (erroImagem?.code !== 'ENOENT') {
        console.warn('[handleBan] Não consegui enviar a imagem de ban:', erroImagem?.message || erroImagem);
      }
    }
  }

  // O texto só é enviado quando nenhum conteúdo visual pôde ser entregue.
  if (!midiaVisualEnviada) {
    await enviarMensagemSemCartao(sock, jid, {
      text: legenda,
      mentions: [targetJid],
    }, { quoted: mensagemOriginal }).catch(err => {
      console.warn('[handleBan] Remoção confirmada, mas não consegui enviar o aviso:', err?.message || err);
    });
  }

  try {
    const audio = await fs.promises.readFile(BAN_AUDIO_PATH);
    await enviarMensagemSemCartao(sock, jid, {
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

function participanteEhAdministrador(participant) {
  const cargo = String(participant?.admin || '').toLowerCase();
  return participant?.admin === true || participant?.isAdmin === true ||
    cargo === 'admin' || cargo === 'superadmin';
}

async function resolverAlvoModeracao(sock, msg, content, jid, options = {}) {
  const senderJid = msg?.key?.participant || msg?.key?.remoteJid;
  const senderAlternateJids = getAlternateSenderJids(msg);
  const actorIsAdmin = await isAdmin(sock, jid, senderJid, senderAlternateJids).catch(() => false);

  let contentForResolution = content;
  if (options.quotedOnly === true) {
    const quotedContext = content?.extendedTextMessage?.contextInfo
      || msg?.message?.extendedTextMessage?.contextInfo
      || null;
    contentForResolution = quotedContext
      ? { extendedTextMessage: { contextInfo: { ...quotedContext, mentionedJid: [] } } }
      : {};
  }

  const targetJid = await resolveTargetJid(
    sock,
    msg,
    contentForResolution,
    jid,
    actorIsAdmin ? {} : { resolveStoredLidMapping: false },
  );

  if (!targetJid) return { status: 'missing', actorIsAdmin };
  if (actorIsAdmin) return { status: 'ok', actorIsAdmin, targetJid, participant: null };

  const participant = await getVerifiedGroupParticipant(sock, jid, targetJid);
  if (!participant) return { status: 'unverified', actorIsAdmin, targetJid };

  const identifiers = getParticipantJids(participant);
  if (participanteEhAdministrador(participant)) {
    return { status: 'admin', actorIsAdmin, targetJid, participant, identifiers };
  }
  const moderatorRoleStatus = await getModeratorRoleStatusForJids(jid, identifiers, sock);
  if (moderatorRoleStatus === 'active') {
    return { status: 'moderator', actorIsAdmin, targetJid, participant, identifiers };
  }
  if (moderatorRoleStatus === 'ambiguous' || moderatorRoleStatus === 'unverified') {
    return { status: 'unverified', actorIsAdmin, targetJid, participant, identifiers };
  }

  const canonicalJid = identifiers.find(value => value.endsWith('@s.whatsapp.net'))
    || normalizarJidUsuario(participant.id)
    || identifiers[0]
    || targetJid;
  return {
    status: 'ok',
    actorIsAdmin,
    targetJid: canonicalJid,
    participant,
    identifiers,
  };
}

async function informarAlvoModeracaoBloqueado(sock, msg, jid, result) {
  if (result?.status === 'admin') {
    await enviarCartaoModeracao(sock, jid, msg, '🛡️ ADMINISTRADOR PROTEGIDO', [
      'Moderadores do Tico não podem moderar administradores do grupo.',
    ]);
    return;
  }
  if (result?.status === 'moderator') {
    await enviarCartaoModeracao(sock, jid, msg, '🔰 MODERADOR PROTEGIDO', [
      'Moderadores do Tico não podem moderar outros moderadores nem a si próprios.',
    ]);
    return;
  }
  await enviarCartaoModeracao(sock, jid, msg, '⚠️ ALVO NÃO CONFIRMADO', [
    'Não consegui confirmar esse participante na metadata actual do grupo.',
    'A acção foi cancelada para evitar moderar a pessoa errada.',
  ]);
}

// ═══════════════════════════════════════════════════════════════
// ─── !ban ──────────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleBan(sock, msg, content, jid, botJid, contactNames, configBanLoader = null) {
  if (!somenteGrupo(jid)) {
    await enviarCartaoModeracao(sock, jid, msg, '⚠️ COMANDO APENAS EM GRUPOS', [
      'O comando de banimento só pode ser usado em grupos.',
    ]);
    return;
  }
  const senderJid  = msg.key.participant || msg.key.remoteJid;
  const senderBases = new Set([senderJid, ...getAlternateSenderJids(msg)].map(normalizarJidUsuario).filter(Boolean));
  const textCmd    = (content.conversation || content.extendedTextMessage?.text || '').toLowerCase();
  const isAll      = /@all/.test(textCmd);
  if (!await checkAdminModeracao(sock, msg, jid, 'ban', isAll ? 'mass' : 'individual', content)) return;

  // ── Ban em massa (@all) — Proteção aos admins do grupo ────────
  if (isAll) {
    let meta;
    try {
      meta = await getGroupMetadataCached(sock, jid);
    } catch (err) {
      console.error('[handleBan @all] Erro ao buscar metadata:', err.message);
      await enviarCartaoModeracao(sock, jid, msg, '❌ FALHA AO BUSCAR MEMBROS', [
        'Não consegui consultar os participantes deste grupo.',
      ]);
      return;
    }

    if (!meta?.participants) {
      await enviarCartaoModeracao(sock, jid, msg, '❌ FALHA AO BUSCAR MEMBROS', [
        'Não consegui consultar os participantes deste grupo.',
      ]);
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
      await enviarCartaoModeracao(sock, jid, msg, '⚠️ NENHUM MEMBRO PARA REMOVER', [
        'Não há participantes comuns disponíveis para banimento.',
        'Administradores e o próprio Tico são preservados.',
      ]);
      return;
    }

    await enviarCartaoModeracao(sock, jid, msg, '🔨 BANIMENTO EM MASSA', [
      `Removendo ${targets.length} participante(s)...`,
      'Administradores e o próprio Tico serão preservados.',
      '_Aguarde a confirmação do WhatsApp._',
    ]);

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

    const linhasResumo = [
      `Removidos confirmados: *${ok}*`,
      `Não removidos/sem confirmação: *${fail}*`,
    ];
    if (fail) {
      linhasResumo.push(
        '',
        '*DETALHES DAS FALHAS*',
        ...falhas.slice(0, 5).map(resultado =>
          `@${normalizeJidBase(resultado.jid)}: ${resultado.erro || descreverFalhaRemocao(resultado)}`
        ),
        '',
        'Verifique se o Tico é administrador e se os alvos não são administradores protegidos.'
      );
    }
    linhasResumo.push('', '_Administradores e o bot foram preservados._');
    await enviarCartaoModeracao(
      sock,
      jid,
      msg,
      '🔨 BANIMENTO EM MASSA CONCLUÍDO',
      linhasResumo,
      { mentions: falhas.slice(0, 5).map(resultado => resultado.jid) }
    );
    return;
  }

  // ── Ban individual ─────────────────────────────────────────
  const targetValidation = await resolverAlvoModeracao(sock, msg, content, jid);
  if (targetValidation.status === 'missing') {
    const textoComando = content?.conversation || content?.extendedTextMessage?.text || '';
    await enviarAjudaModeracao(sock, msg, jid, {
      comando: 'ban',
      prefixo: prefixoDoComando(textoComando, 'ban'),
      descricao: 'Remova uma pessoa do grupo ou aplique a ação aos participantes que não são administradores.',
      formato: '@pessoa',
      exemplos: ['@fulano', '@all'],
      observacoes: ['Você também pode responder à mensagem da pessoa e usar o comando sem marcar ninguém.', 'O Tico preserva os administradores e a própria conta do bot.'],
      relacionados: [
        prefixoDoComando(textoComando, 'ban') + 'legendaban <mensagem>',
        prefixoDoComando(textoComando, 'ban') + 'fundoban',
        prefixoDoComando(textoComando, 'ban') + 'banconfig',
        prefixoDoComando(textoComando, 'ban') + 'banpadrao',
      ],
      cabecalhoCompacto: true,
    }, '🔨 REMOVER UM PARTICIPANTE');
    return;
  }
  if (targetValidation.status !== 'ok') {
    await informarAlvoModeracaoBloqueado(sock, msg, jid, targetValidation);
    return;
  }
  const targetJid = targetValidation.targetJid;

  if (await sameGroupParticipant(sock, jid, senderJid, targetJid, getAlternateSenderJids(msg))) {
    await enviarCartaoModeracao(sock, jid, msg, '🚫 AÇÃO NÃO PERMITIDA', [
      'Você não pode banir a si mesmo.',
    ]);
    return;
  }

  if (isBotJid(targetJid, botJid)) {
    await enviarCartaoModeracao(sock, jid, msg, '🤖 BOT PROTEGIDO', [
      'Não é possível banir o próprio Tico.',
    ]);
    return;
  }

  // Remove primeiro. O retorno precisa confirmar status 200 para não anunciar
  // um ban que o WhatsApp recusou silenciosamente.
  try {
    const resposta = await sock.groupParticipantsUpdate(jid, [targetJid], 'remove');
    const [resultado] = avaliarResultadoRemocao(resposta, [targetJid]);
    if (!resultado?.ok) {
      await registrarResultadoModeracao(
        sock, msg, jid, 'ban', 'individual', 'falha',
        'whatsapp-nao-confirmou-a-remocao', [targetJid], content,
      );
      console.warn(
        '[handleBan] WhatsApp não confirmou a remoção:',
        targetJid,
        'status:',
        resultado?.status || 'sem confirmação'
      );
      return enviarCartaoModeracao(sock, jid, msg, '❌ REMOÇÃO NÃO CONFIRMADA', [
        'Não consegui confirmar a remoção de @' + normalizeJidBase(targetJid) + '.',
        descreverFalhaRemocao(resultado || { status: 'sem confirmação' }),
      ], { mentions: [targetJid] });
    }
  } catch (err) {
    await registrarResultadoModeracao(
      sock, msg, jid, 'ban', 'individual', 'falha',
      'erro-ao-executar-remocao-no-whatsapp', [targetJid], content,
    );
    console.error('[handleBan] Erro ao remover:', err?.stack || err?.message || err);
    const status = String(err?.statusCode || err?.status || '');
    const detalhe = status
      ? descreverFalhaRemocao({ status })
      : 'Ocorreu um erro de comunicação com o WhatsApp. Tente novamente.';
    return enviarCartaoModeracao(sock, jid, msg, '❌ FALHA AO REMOVER PARTICIPANTE', [
      'Não consegui remover @' + normalizeJidBase(targetJid) + '.',
      detalhe,
    ], { mentions: [targetJid] });
  }

  // O servidor confirmou a remoção. Limpeza e resposta não dependem do envio de mídia.
  await registrarResultadoModeracao(
    sock, msg, jid, 'ban', 'individual', 'sucesso',
    'whatsapp-confirmou-status-200-para-o-participante-validado', [targetJid], content,
  );
  unmuteUser(jid, targetJid, getContextTargetJids(content));
  // A personalização é consultada depois da remoção, para nunca atrasar a ação de moderação.
  void (async () => {
    let configBan = null;
    if (typeof configBanLoader === 'function') {
      try {
        configBan = await configBanLoader();
      } catch (erroConfig) {
        console.warn('[handleBan] Não consegui carregar a personalização; usando o padrão:', erroConfig?.message || erroConfig);
      }
    }

    let banCaption;
    if (configBan?.banMensagem) {
      const meta = await getGroupMetadataCached(sock, jid).catch(() => null);
      const numero = normalizeJidBase(targetJid);
      let nome = '@' + numero;
      try {
        nome = await resolveDisplayName(targetJid, sock, contactNames, {
          candidateJids: getContextTargetJids(content),
          fallback: nome,
        });
      } catch {}
      const mensagem = substituirMarcadoresBan(configBan.banMensagem, {
        numero,
        nome,
        nomeGrupo: meta?.subject,
        descricao: meta?.desc,
      });
      banCaption = formatarCartaoModeracaoCompacto('🔨 PARTICIPANTE BANIDO', [mensagem]);
    } else {
      banCaption = formatarCartaoModeracaoCompacto('🔨 PARTICIPANTE BANIDO', [
        `@${normalizeJidBase(targetJid)} foi banido(a) do grupo. Tchau! 👋`,
      ]);
    }

    await enviarMidiasBan(sock, jid, targetJid, banCaption, msg, configBan);
  })().catch(err => {
    console.warn('[handleBan] Remoção confirmada, mas a mídia falhou:', err?.message || err);
  });
}

// ═══════════════════════════════════════════════════════════════
// ─── !mute ────────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleMute(sock, msg, content, jid, botJid, contactNames) {
  if (!somenteGrupo(jid)) {
    await enviarCartaoModeracao(sock, jid, msg, '⚠️ COMANDO APENAS EM GRUPOS', [
      'O comando de mute só pode ser usado em grupos.',
    ]);
    return;
  }
  const senderJid  = msg.key.participant || msg.key.remoteJid;
  const senderBases = new Set([senderJid, ...getAlternateSenderJids(msg)].map(normalizarJidUsuario).filter(Boolean));
  const textCmd    = (content.conversation || content.extendedTextMessage?.text || '').toLowerCase();
  const isAll      = /@all/.test(textCmd);
  if (!await checkAdminModeracao(sock, msg, jid, 'mute', isAll ? 'mass' : 'individual', content)) return;

  // ── Mute em massa (@all) — Proteção aos admins do grupo ──────
  if (isAll) {
    let meta;
    try {
      meta = await getGroupMetadataCached(sock, jid);
    } catch (err) {
      console.error('[handleMute @all] Erro:', err.message);
      await enviarCartaoModeracao(sock, jid, msg, '❌ FALHA AO BUSCAR MEMBROS', [
        'Não consegui consultar os participantes deste grupo.',
      ]);
      return;
    }

    if (!meta?.participants) {
      await enviarCartaoModeracao(sock, jid, msg, '❌ FALHA AO BUSCAR MEMBROS', [
        'Não consegui consultar os participantes deste grupo.',
      ]);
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
      await enviarCartaoModeracao(sock, jid, msg, '⚠️ NENHUM MEMBRO PARA SILENCIAR', [
        'Não há participantes comuns disponíveis para mute.',
        'Administradores e o próprio Tico são preservados.',
      ]);
      return;
    }

    for (const t of targets) muteUser(jid, t);

    await enviarCartaoModeracao(sock, jid, msg, '🔇 PARTICIPANTES SILENCIADOS', [
      `${targets.length} participante(s) foram silenciados.`,
      'Administradores e o próprio Tico foram preservados.',
      'Se falarem, o Tico tentará removê-los em 20 segundos.',
      '_Para isso, o Tico precisa ser administrador do grupo._',
    ]);
    return;
  }

  // ── Mute individual ────────────────────────────────────────
  const targetValidation = await resolverAlvoModeracao(sock, msg, content, jid);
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
    }, '🔇 SILENCIAR PARTICIPANTES');
    return;
  }
  if (targetValidation.status !== 'ok') {
    await informarAlvoModeracaoBloqueado(sock, msg, jid, targetValidation);
    return;
  }
  const targetJid = targetValidation.targetJid;

  if (isBotJid(targetJid, botJid)) {
    await enviarCartaoModeracao(sock, jid, msg, '🤖 BOT PROTEGIDO', [
      'Não é possível silenciar o próprio Tico.',
    ]);
    return;
  }

  const nomeAlvo = await resolveDisplayName(targetJid, sock, contactNames, { fallback: 'Participante' });

  if (isMuted(jid, targetJid)) {
    await registrarResultadoModeracao(
      sock, msg, jid, 'mute', 'individual', 'ignorada',
      'participante-ja-estava-silenciado', [targetJid], content,
    );
    await enviarCartaoModeracao(sock, jid, msg, 'ℹ️ PARTICIPANTE JÁ SILENCIADO', [
      `${nomeAlvo} já está silenciado(a) neste grupo.`,
    ]);
    return;
  }

  muteUser(jid, targetJid);
  await registrarResultadoModeracao(
    sock, msg, jid, 'mute', 'individual', 'sucesso',
    'participante-adicionado-a-lista-de-mute-do-grupo', [targetJid], content,
  );

  await enviarCartaoModeracao(sock, jid, msg, '🔇 PARTICIPANTE SILENCIADO', [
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
    await enviarCartaoModeracao(sock, jid, msg, '⚠️ COMANDO APENAS EM GRUPOS', [
      'O comando mutados só pode ser usado em grupos.',
    ]);
    return;
  }
  if (!await checkAdminModeracao(sock, msg, jid, 'mutados', 'read')) return;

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
    await enviarCartaoModeracao(sock, jid, msg, '⚠️ LISTA INDISPONÍVEL', [
      'Não consegui consultar os participantes atuais do grupo.',
    ]);
    return;
  }

  const manualIds = [...getMutedSet(jid)].map(normalizarJidUsuario).filter(Boolean);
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
    await enviarCartaoModeracao(sock, jid, msg, '🔊 NINGUÉM ESTÁ MUTADO', [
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
  await enviarCartaoModeracao(sock, jid, msg, '🔇 PARTICIPANTES MUTADOS', lines, {
    mentions: displayed.map(entry => entry.jid),
  });
}

// ═══════════════════════════════════════════════════════════════
// ─── !desmute ─────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleDesmute(sock, msg, content, jid, botJid, contactNames) {
  if (!somenteGrupo(jid)) {
    await enviarCartaoModeracao(sock, jid, msg, '⚠️ COMANDO APENAS EM GRUPOS', [
      'O comando desmute só pode ser usado em grupos.',
    ]);
    return;
  }
  const textCmd = (content.conversation || content.extendedTextMessage?.text || '').toLowerCase();
  const isAll   = /@all/.test(textCmd);
  if (!await checkAdminModeracao(sock, msg, jid, 'desmute', isAll ? 'mass' : 'individual', content)) return;

  // ── Desmute em massa (@all) ────────────────────────────────
  if (isAll) {
    const count = mutedCount(jid);
    if (count === 0) {
      await registrarResultadoModeracao(
        sock, msg, jid, 'desmute', 'mass', 'ignorada',
        'nenhum-participante-estava-silenciado', [], content,
      );
      await enviarCartaoModeracao(sock, jid, msg, 'ℹ️ NINGUÉM ESTÁ SILENCIADO', [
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

    clearMuted(jid);
    await registrarResultadoModeracao(
      sock, msg, jid, 'desmute', 'mass', 'sucesso',
      'lista-de-mutes-do-grupo-limpa', [], content,
    );
    await enviarCartaoModeracao(sock, jid, msg, '🔊 PARTICIPANTES LIBERADOS', [
      `${count} participante(s) foram desmutados.`,
      'Todos já podem voltar a falar! 🎤',
    ]);
    return;
  }

  // ── Desmute individual ─────────────────────────────────────
  const targetValidation = await resolverAlvoModeracao(sock, msg, content, jid);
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
    }, '🔊 LIBERAR PARTICIPANTES');
    return;
  }
  if (targetValidation.status !== 'ok') {
    await informarAlvoModeracaoBloqueado(sock, msg, jid, targetValidation);
    return;
  }
  const targetJid = targetValidation.targetJid;

  const nome = await resolveDisplayName(targetJid, sock, contactNames, { candidateJids: targetValidation.identifiers || getContextTargetJids(content) });

  if (!unmuteUser(jid, targetJid)) {
    await registrarResultadoModeracao(
      sock, msg, jid, 'desmute', 'individual', 'ignorada',
      'participante-nao-estava-silenciado', [targetJid], content,
    );
    await enviarCartaoModeracao(sock, jid, msg, 'ℹ️ PARTICIPANTE NÃO SILENCIADO', [
      `${nome} não está mutado(a) neste grupo.`,
    ]);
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

  await registrarResultadoModeracao(
    sock, msg, jid, 'desmute', 'individual', 'sucesso',
    'participante-removido-da-lista-de-mute-do-grupo', [targetJid], content,
  );
  await enviarCartaoModeracao(sock, jid, msg, '🔊 PARTICIPANTE LIBERADO', [
    `${nome} foi desmutado(a) e já pode voltar a falar! 🎤`,
  ], { mentions: [targetJid] });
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
  return formatarCartaoTicoOrnamentado(titulo, linhas);
}

function formatarCartaoModeracaoCompacto(titulo, linhas = []) {
  return compactarCabecalhoCartaoTico(formatarCartaoTicoOrnamentado(titulo, linhas));
}

async function enviarCartaoModeracao(sock, jid, msg, titulo, linhas = [], metadados = {}) {
  const texto = formatarCartaoModeracaoCompacto(titulo, linhas);
  const payload = { ...metadados, text: texto };
  await enviarMensagemSemCartao(sock, jid, payload, msg ? { quoted: msg } : {});
  return texto;
}

async function checkAdminModeracao(sock, msg, jid, comando, operation = 'individual', content = null) {
  const remetente = msg?.key?.participant || msg?.key?.remoteJid;
  const alternateJids = getAlternateSenderJids(msg);
  const permissionStatus = await getGroupCommandPermissionStatus({
    sock,
    groupJid: jid,
    userJid: remetente,
    alternateJids,
    command: comando,
    operation,
  });
  const administradorReal = permissionStatus.isAdmin;
  const moderadorTico = permissionStatus.isModerator;
  const permitido = permissionStatus.allowed;

  // Regista apenas utilizações feitas por moderadores Tico, sem transformar
  // esta verificação numa autorização para administradores do WhatsApp.
  if (moderadorTico) {
    await registrarAuditoriaModerador({
      evento: 'permissao-utilizada',
      grupoJid: jid,
      atorJid: remetente,
      papelAtor: 'moderador',
      alvoJids: getContextTargetJids(content || msg?.message || {}),
      comando,
      operacao: operation,
      resultado: permitido ? 'autorizada' : 'negada',
      motivo: permitido
        ? 'permissao-do-cargo-validada'
        : operation === 'mass'
          ? 'operacao-em-massa-exclusiva-de-administradores'
          : 'comando-ou-operacao-fora-da-matriz-de-permissoes',
    });
  }

  if (permitido) return true;

  const somenteAdmin = operation === 'mass';
  await enviarCartaoModeracao(sock, jid, msg, '🔒 ACESSO RESTRITO', [
    somenteAdmin
      ? 'Operações em massa continuam exclusivas dos administradores.'
      : `Apenas administradores ou moderadores autorizados podem usar ${comando}.`,
  ]);
  return false;
}

async function registrarResultadoModeracao(
  sock,
  msg,
  jid,
  comando,
  operation,
  resultado,
  motivo,
  alvoJids = [],
  content = null,
) {
  const atorJid = msg?.key?.participant || msg?.key?.remoteJid;
  if (!atorJid) return false;

  const alternateJids = getAlternateSenderJids(msg);
  const permissionStatus = await getGroupCommandPermissionStatus({
    sock,
    groupJid: jid,
    userJid: atorJid,
    alternateJids,
    command: comando,
    operation,
  });
  if (!permissionStatus.isModerator) return false;

  return registrarAuditoriaModerador({
    evento: 'permissao-utilizada',
    grupoJid: jid,
    atorJid,
    papelAtor: 'moderador',
    fase: 'execucao',
    alvoJids: [
      ...getContextTargetJids(content || msg?.message || {}),
      ...(Array.isArray(alvoJids) ? alvoJids : [alvoJids]),
    ],
    comando,
    operacao: operation,
    resultado,
    motivo,
  });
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
    cabecalhoCompacto = false,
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

  const texto = cabecalhoCompacto
    ? formatarCartaoModeracaoCompacto(tituloCartao, linhas)
    : formatarCartaoModeracao(tituloCartao, linhas);
  // Os cartões de moderação já possuem cabeçalho próprio; não os passe
  // novamente pelo formatador global do socket.
  await enviarMensagemSemCartao(sock, jid, { text: texto }, msg ? { quoted: msg } : {});
  return texto;
}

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


  await Usuario.updateOne(
    { idWhatsApp: targetJid },
    { $unset: { [`warnings.${groupKey}`]: '' } }
  );

  await enviarMensagemSemCartao(sock, jid, {
    text: formatarCartaoModeracaoCompacto('🧹 ADVERTÊNCIAS ZERADAS', [
      `Advertências de *@${targetBase}* foram totalmente zeradas!`,
    ]),
    mentions: [targetJid],
  }, { quoted: msg });
}

module.exports = {
  handleBan,
  handleMute,
  handleMutados,
  handleDesmute,
  handlePromoverRebaixar,
  handleReportar,
  handleRemoverReporte,
  handleApagarMsg,
  handleLimparWarns,
};
