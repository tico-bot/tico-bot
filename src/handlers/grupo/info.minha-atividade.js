'use strict';

const {
  normalizarJidUsuario,
  getParticipantJids,
  resolveDisplayName,
  resolveIdentityMappings,
} = require('../../utils/identity');
const {
  countGroupActivityCounter,
  listGroupActivityCounters,
  agruparAtividadesPorIdentidade,
  normalizarContagemAtividade,
  totalizarAtividades,
  GROUP_ACTIVITY_CATEGORIES,
} = require('../../utils/group-activity');
const { formatarCartaoTicoOrnamentado } = require('../../utils/mensagens');
const { enviarMensagemSemCartao } = require('../diversao/tico-ui');

const CATEGORIAS_VISIVEIS = Object.freeze([
  ['messages', '💬', 'Mensagens'],
  ['commands', '🤖', 'Comandos'],
  ['stickers', '😄', 'Figurinhas'],
  ['images', '📷', 'Imagens'],
  ['videos', '🎥', 'Vídeos'],
  ['audios', '🎵', 'Áudios'],
  ['documents', '📁', 'Documentos'],
  ['interactions', '🔘', 'Interações'],
  ['other', '✨', 'Outras atividades'],
]);

function criarTextoMinhaAtividade(nome, contagens, posicao = null) {
  const total = totalizarAtividades(contagens);
  const posicaoTexto = Number.isInteger(posicao) && posicao > 0
    ? `*${posicao}º lugar*`
    : '_Ainda não classificado_';
  const linhas = [
    `👤 *${nome}*`,
    `📊 Total de atividades: *${total}*`,
    `🏅 Posição no ranking: ${posicaoTexto}`,
    '',
    '📈 DISTRIBUIÇÃO',
  ];

  const ativas = CATEGORIAS_VISIVEIS.filter(([categoria]) => contagens[categoria] > 0);
  if (ativas.length) {
    for (const [categoria, emoji, rotulo] of ativas) {
      linhas.push(`${emoji} ${rotulo}: *${contagens[categoria]}*`);
    }
  } else {
    linhas.push('Ainda não há atividades registradas para você neste grupo.');
  }

  linhas.push(
    '',
    '_Estatísticas individuais deste grupo, sem misturar dados de outras comunidades._',
  );
  return formatarCartaoTicoOrnamentado('📊 SUA ATIVIDADE', linhas);
}

function identidadeEhDeUsuario(id) {
  return typeof id === 'string' &&
    (id.endsWith('@s.whatsapp.net') || id.endsWith('@c.us') || id.endsWith('@lid'));
}

function canonizarIdentidadeAtividade(id, mapeamentos) {
  return agruparAtividadesPorIdentidade([[id, { messages: 1 }]], mapeamentos)[0]?.[0] || id;
}

async function calcularPosicaoRankingAtividade(sock, jid, activityCount, identidadePrincipal) {
  const contadoresDoGrupo = listGroupActivityCounters(activityCount, jid, normalizarJidUsuario)
    .filter(([id]) => identidadeEhDeUsuario(id));
  if (!contadoresDoGrupo.length) return null;

  const metadata = await sock.groupMetadata(jid);
  if (!Array.isArray(metadata?.participants)) {
    throw new Error('Não foi possível confirmar os participantes atuais do grupo.');
  }
  if (global._groupMetadataCache instanceof Map) {
    global._groupMetadataCache.set(jid, { meta: metadata, fetchedAt: Date.now() });
  }

  const participantesAtivos = metadata.participants;
  const idsAtivos = [...new Set(
    participantesAtivos.flatMap(getParticipantJids)
      .map(normalizarJidUsuario)
      .filter(Boolean)
  )];
  const lidsParaResolver = [...new Set([
    ...idsAtivos,
    ...contadoresDoGrupo.map(([id]) => id),
  ])].filter(id => id.endsWith('@lid'));

  const mapeamentosSalvos = lidsParaResolver.length
    ? await resolveIdentityMappings(lidsParaResolver)
    : [];
  const mapeamentosDaMetadata = participantesAtivos.flatMap(participante => {
    const identidades = getParticipantJids(participante);
    const lids = identidades.filter(id => id.endsWith('@lid'));
    const pns = identidades.filter(id => id.endsWith('@s.whatsapp.net'));
    return lids.length === 1 && pns.length === 1
      ? [{ lid: lids[0], pn: pns[0] }]
      : [];
  });
  const mapeamentos = [...mapeamentosSalvos, ...mapeamentosDaMetadata];
  const identidadesAtivas = new Set(idsAtivos.map(id =>
    canonizarIdentidadeAtividade(id, mapeamentos)
  ));
  const contadoresAtivos = contadoresDoGrupo.filter(([id]) =>
    identidadesAtivas.has(canonizarIdentidadeAtividade(id, mapeamentos))
  );

  const entradas = agruparAtividadesPorIdentidade(contadoresAtivos, mapeamentos)
    .map(([idWhatsApp, contagens]) => ({
      idWhatsApp,
      total: totalizarAtividades(contagens),
    }))
    .filter(item => item.total > 0)
    .sort((a, b) => b.total - a.total || a.idWhatsApp.localeCompare(b.idWhatsApp));

  const identidadeCanonica = canonizarIdentidadeAtividade(identidadePrincipal, mapeamentos);
  const indice = entradas.findIndex(item => item.idWhatsApp === identidadeCanonica);
  return indice >= 0 ? indice + 1 : null;
}

async function handleMinhaAtividade(
  sock,
  msg,
  jid,
  activityCount = new Map(),
  senderJid,
  senderAlternateJids = [],
  contactNames = {},
) {
  if (typeof jid !== 'string' || !jid.endsWith('@g.us')) {
    await enviarMensagemSemCartao(sock, jid, {
      text: formatarCartaoTicoOrnamentado('⚠️ CONSULTA DE ATIVIDADE', [
        'Este comando só pode ser utilizado dentro de grupos.',
      ]),
    }, { quoted: msg });
    return;
  }

  const senderNorm = normalizarJidUsuario(senderJid);
  if (!senderNorm) {
    await enviarMensagemSemCartao(sock, jid, {
      text: formatarCartaoTicoOrnamentado('⚠️ CONSULTA DE ATIVIDADE', [
        'Não consegui identificar sua conta do WhatsApp.',
      ]),
    }, { quoted: msg });
    return;
  }

  try {
    const identidadeTelefone = (Array.isArray(senderAlternateJids) ? senderAlternateJids : [])
      .find(id => typeof id === 'string' &&
        (id.endsWith('@s.whatsapp.net') || id.endsWith('@c.us')));
    const identidadePrincipal = normalizarJidUsuario(identidadeTelefone || senderNorm) || senderNorm;
    const identidades = new Set([identidadePrincipal]);

    // Replica a identidade canônica do roteador e só agrega o alias confirmado.
    const mapeamentos = await resolveIdentityMappings([identidadePrincipal], { verifiedOnly: true });
    for (const mapping of mapeamentos) {
      if (mapping?.pn === identidadePrincipal || mapping?.lid === identidadePrincipal) {
        if (mapping.pn) identidades.add(mapping.pn);
        if (mapping.lid) identidades.add(mapping.lid);
      }
    }

    const contagensBrutas = {};
    for (const categoria of GROUP_ACTIVITY_CATEGORIES) {
      contagensBrutas[categoria] = countGroupActivityCounter(
        activityCount,
        jid,
        identidades,
        normalizarJidUsuario,
        categoria,
      );
    }
    const contagens = normalizarContagemAtividade(contagensBrutas);
    let posicao = null;
    try {
      posicao = await calcularPosicaoRankingAtividade(sock, jid, activityCount, identidadePrincipal);
    } catch (rankingError) {
      console.error('[Grupo] Não foi possível calcular a posição no ranking:', rankingError?.message || rankingError);
    }
    const nome = await resolveDisplayName(identidadePrincipal, sock, contactNames, {
      preferredName: msg?.pushName,
      fallback: 'Você',
    });

    await enviarMensagemSemCartao(sock, jid, {
      text: criarTextoMinhaAtividade(nome, contagens, posicao),
    }, { quoted: msg });
  } catch (error) {
    console.error('[Grupo] handleMinhaAtividade:', error?.message || error);
    await enviarMensagemSemCartao(sock, jid, {
      text: formatarCartaoTicoOrnamentado('⚠️ CONSULTA DE ATIVIDADE', [
        'Não consegui consultar suas estatísticas agora.',
        'Tente novamente em alguns instantes.',
      ]),
    }, { quoted: msg });
  }
}

module.exports = {
  CATEGORIAS_VISIVEIS,
  criarTextoMinhaAtividade,
  handleMinhaAtividade,
};
