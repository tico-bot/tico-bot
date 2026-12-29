'use strict';

const fs   = require('fs');
const path = require('path');
const { normalizarJidUsuario, resolveDisplayName, getParticipantJids, getAlternateSenderJids } = require('../../../utils/identity');

const {
  somenteGrupo,
  isBotJid,
  normalizeJidBase,
  sameGroupParticipant,
  unmuteUser,
  getGroupMetadataCached,
} = require('../helpers');

const { prefixoDoComando } = require('../../../utils/tico-help');
const { enviarMensagemSemCartao } = require('../../diversao/tico-ui');
const { substituirMarcadoresBan } = require('../ban-personalizacao');

const {
  getContextTargetJids,
  resolverAlvoModeracao,
  informarAlvoModeracaoBloqueado,
  formatarCartaoModeracaoCompacto,
  enviarCartaoModeracao,
  checkAdminModeracao,
  registrarResultadoModeracao,
  enviarAjudaModeracao,
} = require('./acesso');
const { avaliarResultadoRemocao, descreverFalhaRemocao } = require('./resultados');
const { verifiedAliasesByTarget } = require('../../../utils/groups/participant-operation-result');

const BAN_IMAGE_PATH = path.join(__dirname, '../../../..', 'Audio-Image', 'imageban.jpg');

const BAN_VIDEO_PATH = path.join(__dirname, '../../../..', 'Audio-Image', 'ban.mp4');

const BAN_AUDIO_PATH = path.join(__dirname, '../../../..', 'Audio-Image', 'audioban.mp4');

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
  const isAll      = /(?:^|\s)@all(?:\s|$)/u.test(textCmd);
  if (!await checkAdminModeracao(sock, msg, jid, 'ban', isAll ? 'mass' : 'individual', content)) return;

  // ── Ban em massa (@all) — Proteção aos admins do grupo ────────
  if (isAll) {
    let meta;
    try {
      meta = await sock.groupMetadata(jid);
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

    const candidates = meta.participants
      .filter(p => {
        if (!p) return false;
        if (isBotJid(p.id, botJid, getParticipantJids(p))) return false;
        if (p.admin || p.isAdmin === true || p.isSuperAdmin === true) return false; // Proteção: ignora outros admins!
        const participantIds = getParticipantJids(p);
        return !participantIds.some(id => senderBases.has(id) || id === normalizarJidUsuario(meta.owner));
      })
      .map(p => p.id).filter(id => normalizarJidUsuario(id));
    const aliasesByCandidate = verifiedAliasesByTarget(meta, candidates);
    const targets = [...new Set(candidates)].filter(id => aliasesByCandidate.has(id));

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
        const resultados = avaliarResultadoRemocao(resposta, lote, verifiedAliasesByTarget(meta, lote));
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
        // Uma falha de comunicação não prova que a primeira requisição não
        // foi executada. Nunca repita uma remoção às cegas.
        for (const participante of lote) {
          fail++;
          falhas.push({ jid: participante, status: 'erro', erro: erroLote?.message || 'Falha de comunicação com o WhatsApp.' });
        }
      }

      if (i + 5 < targets.length) await new Promise(r => setTimeout(r, 500));
    }

    for (const participante of removidos) await unmuteUser(jid, participante).catch(error =>
      console.warn('[handleBan @all] Remoção confirmada; limpeza do mute indisponível:', error.message));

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

  // Use os aliases do mesmo participante retornados pelo WhatsApp, nunca
  // apenas os dados de menção da mensagem. A resposta também pode fornecer
  // o PN correspondente ao LID através de phoneNumber.
  let aliases = new Map();
  if (typeof sock.groupMetadata === 'function') {
    try {
      const metadata = await sock.groupMetadata(jid);
      aliases = verifiedAliasesByTarget(metadata, [targetJid]);
      const ids = new Set(aliases.get(targetJid) || [normalizarJidUsuario(targetJid)]);
      const matches = (metadata?.participants || []).filter(p =>
        getParticipantJids(p).some(id => ids.has(id)));
      if (matches.length !== 1) {
        await informarAlvoModeracaoBloqueado(sock, msg, jid, { status: 'unverified' });
        return;
      }
      if (matches.length === 1 && (matches[0].admin || matches[0].isAdmin === true ||
          matches[0].isSuperAdmin === true || ids.has(normalizarJidUsuario(metadata.owner)) ||
          isBotJid(matches[0].id, botJid, getParticipantJids(matches[0])))) {
        await enviarCartaoModeracao(sock, jid, msg, '🛡️ PARTICIPANTE PROTEGIDO', [
          'Administradores, o proprietário do grupo e o próprio Tico não podem ser banidos.',
        ]);
        return;
      }
    } catch (err) {
      console.warn('[handleBan] Não consegui confirmar os metadados atuais do alvo:', err?.message || err);
      await informarAlvoModeracaoBloqueado(sock, msg, jid, { status: 'unverified' });
      return;
    }
  }
  try {
    const resposta = await sock.groupParticipantsUpdate(jid, [targetJid], 'remove');
    const [resultado] = avaliarResultadoRemocao(resposta, [targetJid], aliases);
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
  ).catch(error => console.warn('[handleBan] Remoção confirmada, mas a auditoria falhou:', error?.message || error));
  await unmuteUser(jid, targetJid, [...(targetValidation.identifiers || []), ...(aliases.get(targetJid) || [])]).catch(error =>
    console.warn('[handleBan] Remoção confirmada; limpeza do mute indisponível:', error.message));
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

module.exports = { handleBan };
