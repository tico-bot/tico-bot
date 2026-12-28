'use strict';

const Usuario      = require('../../models/Usuario');
const GrupoConfig  = require('../../models/GrupoConfig');
const {
  normalizarJid,
  normalizarJidUsuario,
  extrairNumero,
  resolvePhoneAndJid,
  resolveDisplayName,
  getParticipantJids,
  getAlternateSenderJids,
  resolveIdentityMappings,
} = require('../../utils/identity');
const { prefixoDoComando, enviarAjudaTico } = require('../../utils/tico-help');
const { formatarCartaoTicoOrnamentado, compactarCabecalhoCartaoTico } = require('../../utils/mensagens');
const {
  listGroupActivityCounters,
  agruparAtividadesPorIdentidade,
} = require('../../utils/group-activity');
const { enviarMensagemSemCartao } = require('../diversao/tico-ui');
const { getGroupCommandPermissionStatus } = require('../../services/tico-group-moderators');
const { registrarAuditoriaModerador } = require('../../services/tico-group-moderator-audit');
const { obterEstadoFiltro } = require('./moderacao-filtros');
const { CONTENT_FILTERS } = require('../../services/tico-security/message-filter-moderation');
const {
  normalizeModerationMode,
  describeModerationMode,
} = require('../../services/tico-security/moderation-consequence');

const {
  somenteGrupo,
  checkAdmin,
  getGroupMetadataCached,
  getGroupOwner,
  normalizeJidBase,
  isMuted,
  mutedCount,
} = require('./helpers');

// Cooldown para o comando !adms (evita spam de notificações para admins)
if (!global._admsCooldownMap) global._admsCooldownMap = new Map();
const COOLDOWN_ADMS_MS = 3 * 60 * 1000; // 3 minutos

// ═══════════════════════════════════════════════════════════════
// ─── /idgrupo ─────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleIdGrupo(sock, msg, jid) {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, {
      text: '⚠️ O comando /idgrupo só pode ser usado dentro de um grupo.',
    }, { quoted: msg });
    return;
  }

  // checkAdmin usa a autorização central: administradores do grupo e o
  // proprietário global do Tico (+55 65 99335-4137).
  // `/idgrupo` deve confirmar o cargo com metadata recente, não com cache antigo.
  if (!await checkAdmin(sock, msg, jid, 'idgrupo', { forceRefresh: true })) return;

  let meta = null;
  try {
    meta = await getGroupMetadataCached(sock, jid);
  } catch (err) {
    console.error('[handleIdGrupo] Erro ao buscar metadados:', err.message);
  }

  await sock.sendMessage(jid, {
    text:
      '┏┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┉┉┓\n' +
      '┋✦ 🆔 ID DO GRUPO ✦\n' +
      '┗┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┉┉┛\n' +
      '┋• 👥 *Nome:* ' + (meta?.subject || 'Não disponível') + '\n' +
      '┋✧ 📋 ID do grupo: ✧\n' +
      '┋• ```' + jid + '```\n' +
      '┋\n' +
      '┋• Use este identificador para localizar ou cadastrar o grupo.\n' +
      '┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
  }, { quoted: msg });
}

// ═══════════════════════════════════════════════════════════════
// ─── !grupinfo ────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleGrupInfo(sock, msg, jid, contactNames = {}) {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, { text: '⚠️ Apenas em grupos.' }, { quoted: msg }); return;
  }

  let meta;
  try {
    meta = await getGroupMetadataCached(sock, jid);
  } catch (err) {
    console.error('[handleGrupInfo] Erro:', err.message);
    await sock.sendMessage(jid, {
      text: '❌ Não consegui buscar as informações do grupo.',
    }, { quoted: msg }); return;
  }

  if (!meta?.participants) {
    await sock.sendMessage(jid, { text: '❌ Não consegui obter metadados do grupo.' }, { quoted: msg });
    return;
  }

  const total   = meta.participants.length;
  const admins  = meta.participants.filter(p => p.admin).length;
  const membros = total - admins;
  const criado  = meta.creation
    ? new Date(meta.creation * 1000).toLocaleDateString('pt-BR')
    : '?';

  // WhatsApp aceita textos de até ~65.000 caracteres; 200 era um limite
  // arbitrário demais e cortava a descrição sem avisar. Agora só corta
  // se for realmente enorme, e avisa quando corta.
  const DESC_MAX  = 1024;
  const descBruta = meta.desc || '';
  const desc = descBruta
    ? (descBruta.length > DESC_MAX
        ? `${descBruta.slice(0, DESC_MAX)}…\n\n_(descrição truncada — está muito longa)_`
        : descBruta)
    : '_Sem descrição_';

  const fechado = meta.announce ? '🔒 Fechado' : '🔓 Aberto';

  const ownerJid = await getGroupOwner(sock, jid);
  const ownerStr = ownerJid
    ? await resolveDisplayName(ownerJid, sock, contactNames, { fallback: 'Desconhecido' })
    : 'Desconhecido';

  const cfgGrupo = await GrupoConfig.findOne({ idGrupo: jid }).lean();

  const slowCfg  = cfgGrupo?.slowModeAtivo
    ? `✅ *${cfgGrupo.slowModeSegundos}s por msg*`
    : '❌ Inativo';
  const floodCfg = cfgGrupo?.antiFloodAtivo
    ? `✅ *${cfgGrupo.antiFloodLimite} msgs/${cfgGrupo.antiFloodJanelaMs / 1000}s*`
    : '❌ Inativo';
  const bvCfg    = cfgGrupo?.boasVindas === false ? '❌ Inativo' : '✅ Ativo';
  const antiLinkCfg = cfgGrupo?.antiLink ? '✅ Ativo' : '❌ Inativo';

  const muteCfg  = mutedCount(jid) > 0
    ? `✅ *${mutedCount(jid)} mutado(s)*`
    : '❌ Nenhum';

  await sock.sendMessage(jid, {
    text:
      `📋 *INFORMAÇÕES DO GRUPO*\n\n` +
      `📌 *Nome:* ${meta.subject}\n` +
      `👑 *Criador:* ${ownerStr}\n` +
      `📅 *Criado em:* ${criado}\n` +
      `🔑 *Status:* ${fechado}\n\n` +
      `👥 *Membros:* ${membros}\n` +
      `🛡️ *Admins:* ${admins}\n` +
      `📊 *Total:* ${total}\n\n` +
      `🔗 *Anti-Link:* ${antiLinkCfg}\n` +
      `⏱️ *Slow Mode:* ${slowCfg}\n` +
      `🛡️ *Anti-Flood:* ${floodCfg}\n` +
      `🔇 *Mutados:* ${muteCfg}\n` +
      `👋 *Boas-vindas:* ${bvCfg}\n\n` +
      `📝 *Descrição:*\n${desc}`,
  }, { quoted: msg });
}

// ═══════════════════════════════════════════════════════════════
// ─── !listaadm ────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

function formatarCartaoListaGrupo(titulo, linhas = []) {
  return compactarCabecalhoCartaoTico(formatarCartaoTicoOrnamentado(titulo, linhas));
}

async function handleListaAdm(sock, msg, jid, contactNames) {
  if (!jid.endsWith('@g.us')) {
    await sock.sendMessage(jid, {
      text: formatarCartaoListaGrupo('⚠️ APENAS EM GRUPOS', [
        'Este comando só funciona dentro de grupos.',
      ]),
    }, { quoted: msg });
    return;
  }

  let meta;
  try {
    meta = await getGroupMetadataCached(sock, jid);
  } catch (err) {
    console.error('[handleListaAdm] Erro ao buscar metadados:', err.message);
    await sock.sendMessage(jid, {
      text: formatarCartaoListaGrupo('❌ FALHA AO CARREGAR ADMINISTRADORES', [
        'Não consegui buscar os dados deste grupo. Tente novamente.',
      ]),
    }, { quoted: msg });
    return;
  }

  const admins = meta?.participants?.filter(p => p.admin) || [];

  if (admins.length === 0) {
    await sock.sendMessage(jid, {
      text: formatarCartaoListaGrupo('ℹ️ SEM ADMINISTRADORES', [
        'Nenhum administrador foi encontrado neste grupo.',
      ]),
    }, { quoted: msg });
    return;
  }

  const mentions = admins.map(p => p.id);

  const linhas = (await Promise.all(admins.map(async (p, i) => {
    const nome = await resolveDisplayName(p.id, sock, contactNames, { preferredName: p.notify || p.name, candidateJids: getParticipantJids(p) });
    const tipo = p.admin === 'superadmin' ? '👑 Dono' : '🛡️ Admin';
    return `${i + 1}. ${nome} — ${tipo}`;
  }))).join('\n');

  await sock.sendMessage(jid, {
    text: formatarCartaoListaGrupo('👑 ADMINS DO GRUPO', [
      ...linhas.split('\n'),
      '',
      `_Total: ${admins.length} admin(s)_`,
    ]),
    mentions,
  }, { quoted: msg });
}

// ═══════════════════════════════════════════════════════════════
// ─── !listamembros ────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleListaMembros(sock, msg, jid, contactNames) {
  if (!jid.endsWith('@g.us')) {
    await sock.sendMessage(jid, {
      text: formatarCartaoListaGrupo('⚠️ APENAS EM GRUPOS', [
        'Este comando só funciona dentro de grupos.',
      ]),
    }, { quoted: msg });
    return;
  }

  if (!await checkAdmin(sock, msg, jid, 'listamembros')) return;

  let meta;
  try {
    meta = await getGroupMetadataCached(sock, jid);
  } catch (err) {
    console.error('[handleListaMembros] Erro ao buscar metadados:', err.message);
    await sock.sendMessage(jid, {
      text: formatarCartaoListaGrupo('❌ FALHA AO CARREGAR MEMBROS', [
        'Não consegui buscar os dados deste grupo. Tente novamente.',
      ]),
    }, { quoted: msg });
    return;
  }

  const todos   = meta?.participants || [];
  const membros = todos.filter(p => !p.admin);
  const total   = todos.length;

  if (membros.length === 0) {
    await sock.sendMessage(jid, {
      text: formatarCartaoListaGrupo('ℹ️ SEM MEMBROS', [
        'Nenhum participante sem cargo de administrador foi encontrado.',
      ]),
    }, { quoted: msg });
    return;
  }

  const MAX = 30;
  const chunks = [];
  for (let i = 0; i < membros.length; i += MAX) {
    chunks.push(membros.slice(i, i + MAX));
  }

  for (let ci = 0; ci < chunks.length; ci++) {
    const chunk    = chunks[ci];
    const mentions = chunk.map(p => p.id);

    const linhas = (await Promise.all(chunk.map(async (p, i) => {
      const pn = getParticipantJids(p).find(value => value.endsWith('@s.whatsapp.net'));
      const telefone = pn ? `+${extrairNumero(pn)}` : 'telefone indisponível';
      const nome = await resolveDisplayName(p.id, sock, contactNames, { preferredName: p.notify || p.name, candidateJids: getParticipantJids(p) });
      const mutado = isMuted(jid, p.id, getParticipantJids(p)) ? ' 🔇' : '';
      const inicio = ci * MAX + i + 1;
      return `${inicio}. ${nome} (${telefone})${mutado}`;
    }))).join('\n');

    const de  = ci * MAX + 1;
    const ate = Math.min((ci + 1) * MAX, membros.length);

    await sock.sendMessage(jid, {
      text: formatarCartaoListaGrupo('👥 MEMBROS DO GRUPO', [
        `_Exibindo ${de}–${ate} de ${membros.length} membros (${total} participantes no grupo)._`,
        '',
        ...linhas.split('\n'),
      ]),
      mentions,
    }, { quoted: msg });

    if (ci < chunks.length - 1) await new Promise(r => setTimeout(r, 500));
  }
}

// ═══════════════════════════════════════════════════════════════
// ─── !tempo ────────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleTempo(sock, msg, content, jid, author, contactNames) {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, { text: '⚠️ Apenas em grupos.' }, { quoted: msg }); return;
  }

  const mentionedJid = content?.extendedTextMessage?.contextInfo?.mentionedJid || [];
  const senderJid    = msg.key.participant || msg.key.remoteJid;
  const alvoJid      = mentionedJid[0] || senderJid;
  const alvoNorm     = normalizarJidUsuario(alvoJid);

  const alvoBase = String(alvoNorm || alvoJid || '').split('@')[0].split(':')[0];
  let entradaTexto = '❓ desconhecido';
  let isFallback   = false;

  try {
    const meta = await getGroupMetadataCached(sock, jid);
    let part = meta?.participants?.find(p =>
      p && getParticipantJids(p).includes(alvoNorm)
    );
    if (!part && alvoNorm?.endsWith('@lid')) {
      const identidade = await resolvePhoneAndJid(alvoNorm, sock);
      const pn = identidade.pnJid;
      if (pn?.endsWith('@s.whatsapp.net')) {
        part = meta?.participants?.find(p =>
          p && getParticipantJids(p).includes(pn)
        );
      }
    }

    const entradaMs = part?.joinedAt
      ? part.joinedAt * 1000
      : (() => { isFallback = true; return (meta?.creation || 0) * 1000; })();

    if (!Number.isFinite(entradaMs) || entradaMs <= 0 || entradaMs > Date.now()) {
      return sock.sendMessage(jid, {
        text: '📅 Não encontrei a data de entrada de @' + alvoBase + ' neste grupo.',
        mentions: [alvoJid],
      }, { quoted: msg });
    }
    const diffMs = Date.now() - entradaMs;
    const dias   = Math.floor(diffMs / (1000 * 60 * 60 * 24));
    const meses  = Math.floor(dias / 30);
    const anos   = Math.floor(dias / 365);

    if (anos > 0)       entradaTexto = `há *${anos} ano${anos > 1 ? 's' : ''}*`;
    else if (meses > 0) entradaTexto = `há *${meses} ${meses > 1 ? 'meses' : 'mês'}*`;
    else if (dias > 0)  entradaTexto = `há *${dias} dia${dias > 1 ? 's' : ''}*`;
    else                entradaTexto = `há *menos de 1 dia*`;

    if (isFallback) entradaTexto += ' _(estimativa — desde a criação do grupo)_';
  } catch (err) {
    console.error('[handleTempo] Erro:', err.message);
  }

  const frases = [
    `⏳ *@${alvoBase}* está nesse grupo ${entradaTexto}. Veterano(a) resistente! 🏅`,
    `📅 *@${alvoBase}* aguentou esse grupo ${entradaTexto}. Tem moral! 💪`,
    `🕰️ *@${alvoBase}* sobrevive aqui ${entradaTexto}. Corajoso(a)! 😂`,
    `📌 *@${alvoBase}* faz parte desse grupo ${entradaTexto}. Fidelidade máxima! 🤝`,
  ];

  await sock.sendMessage(jid, {
    text: frases[Math.floor(Math.random() * frases.length)],
    mentions: [alvoJid],
  }, { quoted: msg });
}

// ═══════════════════════════════════════════════════════════════
// ─── !adv / !advertencia ────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleAdvertencia(sock, msg, jid) {
  if (!somenteGrupo(jid)) {
    return sock.sendMessage(
      jid,
      { text: '⚠️ Esse comando só funciona em grupos.' },
      { quoted: msg }
    );
  }

  const senderJidRaw = msg.key.participant || msg.key.remoteJid;
  const senderJid    = senderJidRaw ? normalizarJidUsuario(senderJidRaw) : null;
  if (!senderJid) return;

  const groupKey = jid.replace(/\./g, '_');

  let usuario;
  try {
    usuario = await Usuario.findOne(
      { idWhatsApp: senderJid },
      { warnings: 1 }
    ).lean();
  } catch (err) {
    console.error('[handleAdvertencia] Erro ao buscar usuário:', err.message);
    return sock.sendMessage(
      jid,
      { text: '❌ Erro ao consultar suas advertências. Tente novamente.' },
      { quoted: msg }
    );
  }

  const atual = Math.max(0, Number(usuario?.warnings?.[groupKey] ?? 0));

  if (atual === 0) {
    return sock.sendMessage(
      jid,
      { text: '✅ Você está limpo(a)! Sem advertências neste grupo.' },
      { quoted: msg }
    );
  }

  const nivelEmoji = atual >= 3 ? '🔴' : atual === 2 ? '🟠' : '🟡';
  const restantes  = Math.max(0, 3 - atual);
  const statusMsg  = restantes === 0
    ? '🚨 *Você está no limite!* Qualquer nova advertência pode resultar em remoção.'
    : `⏳ Mais *${restantes}* e você será removido(a)!`;
  const texto = compactarCabecalhoCartaoTico(formatarCartaoTicoOrnamentado(
    '⚠️ SUAS ADVERTÊNCIAS',
    [
      `${nivelEmoji} Você tem *${atual}/3* advertência(s).`,
      statusMsg,
      '_Respeite as regras do grupo!_ 📜',
    ]
  ));

  return sock.sendMessage(jid, { text: texto }, { quoted: msg });
}

function barraProgresso(valor, maximo, tamanho = 10) {
  if (!maximo || maximo <= 0) return '░'.repeat(tamanho);
  const filled = Math.min(Math.round((valor / maximo) * tamanho), tamanho);
  return '█'.repeat(filled) + '░'.repeat(tamanho - filled);
}

// ─── !rankativo (atividade unificada) ──────────────────────────
// ═══════════════════════════════════════════════════════════════

function formatarCartaoRankingAtividade(linhas = []) {
  return formatarCartaoTicoOrnamentado('📊 RANKING DE ATIVIDADE', linhas, {
    ornamento: '┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉',
  });
}

function identidadeEhDeUsuario(id) {
  return typeof id === 'string' &&
    (id.endsWith('@s.whatsapp.net') || id.endsWith('@c.us') || id.endsWith('@lid'));
}

function canonizarIdentidadeAtividade(id, mapeamentos) {
  const contagemDemonstrativa = { messages: 1 };
  return agruparAtividadesPorIdentidade([[id, contagemDemonstrativa]], mapeamentos)[0]?.[0] || id;
}

async function handleRankingAtividade(sock, msg, jid, activityCount = new Map(), contactNames = {}) {
  if (!jid?.endsWith('@g.us')) {
    await enviarMensagemSemCartao(sock, jid, {
      text: formatarCartaoRankingAtividade([
        '⚠️ Este comando só pode ser utilizado dentro de grupos.',
      ]),
    }, { quoted: msg });
    return;
  }

  try {
    const contadoresDoGrupo = listGroupActivityCounters(activityCount, jid, normalizarJidUsuario)
      .filter(([id]) => identidadeEhDeUsuario(id));

    if (!contadoresDoGrupo.length) {
      await enviarMensagemSemCartao(sock, jid, {
        text: formatarCartaoRankingAtividade([
          '📭 Ainda não existem atividades registradas neste grupo.',
          '_As estatísticas começam a ser acumuladas após a implantação do novo sistema._',
        ]),
      }, { quoted: msg });
      return;
    }

    // Confirma os participantes atuais: ex-membros não aparecem no ranking.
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

    // PN/LID são consolidados somente com vínculo oficial e unívoco.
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
        contagens,
        total: Number(contagens?.total) || 0,
      }))
      .filter(item => item.total > 0)
      .sort((a, b) => b.total - a.total || a.idWhatsApp.localeCompare(b.idWhatsApp))
      .slice(0, 10);

    if (!entradas.length) {
      await enviarMensagemSemCartao(sock, jid, {
        text: formatarCartaoRankingAtividade([
          '📭 Ainda não existem atividades de membros atuais para exibir.',
        ]),
      }, { quoted: msg });
      return;
    }

    const maximo = entradas[0].total || 1;
    const medalhas = ['🥇', '🥈', '🥉', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟'];
    const detalhesCategorias = [
      ['messages', '💬', 'msg'],
      ['commands', '🤖', 'cmd'],
      ['stickers', '😄', 'fig'],
      ['images', '📷', 'img'],
      ['videos', '🎥', 'víd'],
      ['audios', '🎵', 'áud'],
      ['documents', '📁', 'doc'],
      ['interactions', '🔘', 'int'],
      ['other', '✨', 'out'],
    ];

    const linhas = await Promise.all(entradas.map(async (entrada, indice) => {
      const nome = await resolveDisplayName(entrada.idWhatsApp, sock, contactNames);
      const barra = barraProgresso(entrada.total, maximo);
      const detalhes = detalhesCategorias
        .filter(([categoria]) => Number(entrada.contagens?.[categoria]) > 0)
        .map(([categoria, emoji, rotulo]) => `${emoji} ${entrada.contagens[categoria]} ${rotulo}`)
        .join(' · ');
      return [
        `${medalhas[indice]} *${nome}*`,
        `${barra} ${entrada.total} atividades`,
        detalhes || '_Sem detalhamento disponível_',
        '┋━━━━━━━━━━━━━━━━━━━━━━━━',
      ].join('\n');
    }));

    const totalVisivel = entradas.reduce((soma, entrada) => soma + entrada.total, 0);
    const mentions = entradas.map(entrada => entrada.idWhatsApp);

    await enviarMensagemSemCartao(sock, jid, {
      text: formatarCartaoRankingAtividade([
        ...linhas,
        '',
        '📈 RESUMO DOS 10 PRIMEIROS',
        `📊 Atividades contabilizadas: *${totalVisivel}*`,
        `👥 Participantes no ranking: *${entradas.length}*`,
        '_O ranking reúne mensagens, comandos, mídias e outras interações._',
      ]),
      mentions,
    }, { quoted: msg });
  } catch (error) {
    console.error('[Grupo] handleRankingAtividade:', error.message);
    await enviarMensagemSemCartao(sock, jid, {
      text: formatarCartaoRankingAtividade([
        '⚠️ Não foi possível carregar o ranking de atividade.',
        'Tente novamente em alguns instantes.',
      ]),
    }, { quoted: msg });
  }
}

// ═══════════════════════════════════════════════════════════════
// ─── !linkgrupo ────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleLinkGrupo(sock, msg, jid) {
  if (!jid.endsWith('@g.us')) {
    await sock.sendMessage(jid, { text: '\u26a0\ufe0f Este comando s\u00f3 funciona em grupos.' }, { quoted: msg });
    return;
  }
  if (!await checkAdmin(sock, msg, jid, 'linkgrupo')) return;

  try {
    const metadata = await getGroupMetadataCached(sock, jid).catch(() => null);
    const groupName = String(metadata?.subject || '').trim();
    const code = await sock.groupInviteCode(jid);
    const groupLabel = groupName ? ' \u2014 ' + groupName : '';

    await sock.sendMessage(jid, {
      text:
        '\u{1F517} *LINK DE CONVITE' + groupLabel + '*\n\n' +
        'O convite do grupo est\u00e1 pronto! Compartilhe o link abaixo com as pessoas que deseja convidar:\n\n' +
        'https://chat.whatsapp.com/' + code + '\n\n' +
        '\u{1F4CC} *Como utilizar*\n' +
        '\u2022 A pessoa deve abrir o link acima no WhatsApp.\n' +
        '\u2022 Depois, poder\u00e1 visualizar o convite e escolher se deseja entrar no grupo.\n\n' +
        '\u{1F512} *Aten\u00e7\u00e3o ao compartilhar*\n' +
        '\u2022 Quem receber este link tamb\u00e9m poder\u00e1 encaminh\u00e1-lo para outras pessoas.\n' +
        '\u2022 Evite publicar o convite em redes sociais ou locais p\u00fablicos se o grupo for privado.\n' +
        '\u2022 Envie-o apenas a quem realmente deseja convidar.\n\n' +
        '\u267b\ufe0f *Quer trocar o link?*\n' +
        'Um administrador pode redefinir o link nas informa\u00e7\u00f5es do grupo. Ao fazer isso, o link atual deixa de funcionar e um novo convite \u00e9 gerado.\n\n' +
        '_Convide com responsabilidade e ajude a manter o grupo organizado!_',
    }, { quoted: msg });
  } catch (err) {
    console.error('[handleLinkGrupo] Erro ao obter link:', err.message);
    await sock.sendMessage(jid, {
      text: '\u26a0\ufe0f N\u00e3o consegui obter o link de convite. Verifique se o *Tico Bot \u00e9 administrador do grupo* e tente novamente.',
    }, { quoted: msg });
  }
}

// ═══════════════════════════════════════════════════════════════
// ─── !regras / !setregras (NOVAS FUNÇÕES) ───────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleRegras(sock, msg, jid) {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, { text: '⚠️ Apenas em grupos.' }, { quoted: msg }); return;
  }

  const cfg = await GrupoConfig.findOne({ idGrupo: jid }).lean();
  let regrasTexto = cfg?.regras;

  if (!regrasTexto) {
    try {
      const meta = await getGroupMetadataCached(sock, jid);
      regrasTexto = meta?.desc || 'ℹ️ Nenhuma regra personalizada definida para este grupo.';
    } catch {
      regrasTexto = 'ℹ️ Nenhuma regra definida.';
    }
  }

  await sock.sendMessage(jid, {
    text:
      `📜 ═══ *REGRAS DO GRUPO* ═══ 📜\n\n` +
      `${regrasTexto}\n\n` +
      `━━━━━━━━━━━━━━━━\n` +
      `💡 _Admins podem alterar as regras usando *!setregras [texto]*_`,
  }, { quoted: msg });
}

async function handleSetRegras(sock, msg, jid, caption) {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, { text: '⚠️ Apenas em grupos.' }, { quoted: msg }); return;
  }
  if (!await checkAdmin(sock, msg, jid, 'setregras')) return;

  const novoTexto = caption.replace(/^[!.,\/#]setregras\s*/i, '').trim();

  if (!novoTexto) {
    await enviarAjudaTico(sock, msg, jid, {
      comando: 'setregras',
      prefixo: prefixoDoComando(caption, 'setregras'),
      titulo: 'CONFIGURAR AS REGRAS DO GRUPO',
      descricao: 'Defina as regras que serão exibidas quando alguém consultar o comando de regras.',
      formato: '<texto das regras>',
      exemplos: ['1. Respeite todos os membros. 2. Proibido spam.', 'reset'],
      observacoes: ['Use reset para voltar a exibir a descrição original do grupo.', 'Separe as regras por linhas para facilitar a leitura.'],
      relacionados: [prefixoDoComando(caption, 'setregras') + 'regras'],
    });
    return;
  }

  if (novoTexto.toLowerCase() === 'reset' || novoTexto.toLowerCase() === 'off') {
    await GrupoConfig.findOneAndUpdate(
      { idGrupo: jid },
      { $set: { regras: null } },
      { upsert: true }
    );
    await sock.sendMessage(jid, {
      text: '📜✅ *Regras redefinidas!* O grupo voltará a exibir a descrição original do WhatsApp.',
    }, { quoted: msg });
    return;
  }

  await GrupoConfig.findOneAndUpdate(
    { idGrupo: jid },
    { $set: { regras: novoTexto } },
    { upsert: true }
  );

  await sock.sendMessage(jid, {
    text: `📜✅ *Regras atualizadas com sucesso!*\n\nUse *!regras* para visualizar.`,
  }, { quoted: msg });
}

// ═══════════════════════════════════════════════════════════════
// ─── !adms / !marcaradms (NOVA FUNÇÃO) ─────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleAdms(sock, msg, jid, caption, contactNames) {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, { text: '⚠️ Apenas em grupos.' }, { quoted: msg }); return;
  }

  const agora = Date.now();
  const ultimoUso = global._admsCooldownMap.get(jid) || 0;
  const restante = COOLDOWN_ADMS_MS - (agora - ultimoUso);

  if (restante > 0) {
    const segs = Math.ceil(restante / 1000);
    await sock.sendMessage(jid, {
      text: formatarCartaoListaGrupo('⏱️ AGUARDE PARA CHAMAR OS ADMINISTRADORES', [
        `Tente novamente em *${segs}s*.`,
      ]),
    }, { quoted: msg });
    return;
  }

  let meta;
  try {
    meta = await getGroupMetadataCached(sock, jid);
  } catch (err) {
    console.error('[handleAdms] Erro:', err.message);
    await sock.sendMessage(jid, {
      text: formatarCartaoListaGrupo('❌ ERRO AO BUSCAR ADMINISTRADORES', [
        'Não consegui carregar a lista deste grupo.',
      ]),
    }, { quoted: msg });
    return;
  }

  const admins = meta?.participants?.filter(p => p.admin) || [];
  if (!admins.length) {
    await sock.sendMessage(jid, {
      text: formatarCartaoListaGrupo('ℹ️ SEM ADMINISTRADORES', [
        'Nenhum administrador foi encontrado neste grupo.',
      ]),
    }, { quoted: msg });
    return;
  }

  global._admsCooldownMap.set(jid, agora);

  const motivo = caption.replace(/^[!.,\/#](adms|marcaradms|chamaradms)\s*/i, '').trim() || 'Chamada urgente dos membros!';
  const nomesAdmins = await Promise.all(admins.map(p => resolveDisplayName(
    p.id, sock, contactNames, {
      candidateJids: getParticipantJids(p),
      preferredName: p.notify || p.name,
      fallback: 'Administrador',
    }
  )));

  await sock.sendMessage(jid, {
    text: formatarCartaoListaGrupo('🚨 CHAMANDO ADMINISTRADORES', [
      `📢 *Motivo:* ${motivo}`,
      '',
      '🛡️ *Administradores*',
      ...nomesAdmins.map(nome => `• *${nome}*`),
    ]),
    mentions: admins.map(p => p.id).filter(Boolean),
  }, { quoted: msg });
}

// ═══════════════════════════════════════════════════════════════
// ─── !filtros ─────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleFiltros(sock, msg, jid) {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, { text: '⚠️ Apenas em grupos.' }, { quoted: msg });
    return;
  }
  const remetente = msg?.key?.participant || msg?.key?.remoteJid;
  const alternateJids = getAlternateSenderJids(msg);
  const permissionStatus = await getGroupCommandPermissionStatus({
    sock,
    groupJid: jid,
    userJid: remetente,
    alternateJids,
    command: 'filtros',
    operation: 'read',
  });
  const moderadorTico = permissionStatus.isModerator;
  const permitido = permissionStatus.allowed;
  if (moderadorTico) {
    await registrarAuditoriaModerador({
      evento: 'permissao-utilizada',
      grupoJid: jid,
      atorJid: remetente,
      papelAtor: 'moderador',
      comando: 'filtros',
      operacao: 'read',
      resultado: permitido ? 'autorizada' : 'negada',
      motivo: permitido ? 'permissao-de-consulta-validada' : 'consulta-nao-autorizada',
    });
  }
  if (!permitido) {
    await sock.sendMessage(jid, {
      text: '🔒 Apenas administradores ou moderadores autorizados podem consultar os filtros.',
    }, { quoted: msg });
    return;
  }

  let cfg;
  try {
    cfg = await GrupoConfig.findOne({ idGrupo: jid }).lean();
  } catch (error) {
    if (moderadorTico) {
      await registrarAuditoriaModerador({
        evento: 'permissao-utilizada',
        grupoJid: jid,
        atorJid: remetente,
        papelAtor: 'moderador',
        fase: 'execucao',
        comando: 'filtros',
        operacao: 'read',
        resultado: 'falha',
        motivo: 'erro-ao-consultar-configuracao-dos-filtros',
      });
    }
    console.error('[handleFiltros] Erro ao consultar filtros:', error?.message || error);
    await sock.sendMessage(jid, {
      text: '❌ Não consegui consultar os filtros deste grupo.',
    }, { quoted: msg });
    return;
  }
  if (moderadorTico) {
    await registrarAuditoriaModerador({
      evento: 'permissao-utilizada',
      grupoJid: jid,
      atorJid: remetente,
      papelAtor: 'moderador',
      fase: 'execucao',
      comando: 'filtros',
      operacao: 'read',
      resultado: 'sucesso',
      motivo: 'consulta-do-estado-dos-filtros-concluida',
    });
  }

  const entradas = [];
  const adicionarFiltro = (titulo, ativo, detalhe = '', mostrarDetalheDesativado = false) => {
    const ligado = ativo === true;
    const detalheVisivel = ligado || mostrarDetalheDesativado;
    entradas.push({
      ativo: ligado,
      texto: `${ligado ? '✅' : '❌'} *${titulo}:* ${ligado ? 'Ativo' : 'Inativo'}${detalheVisivel && detalhe ? ' · ' + detalhe : ''}`,
    });
  };
  const descreverModo = (valor, padrao = 'adv_del') =>
    describeModerationMode(normalizeModerationMode(valor, padrao));

  adicionarFiltro('Anti-Link', cfg?.antiLink, descreverModo(cfg?.antiLinkMode));
  adicionarFiltro('Anti-Delete', cfg?.antiDeleteAtivo);
  adicionarFiltro('Anti-Edit', cfg?.antiEditAtivo);

  const estadoLinkGrupo = obterEstadoFiltro(cfg, {
    activeField: 'antiLinkGp',
    legacyActiveField: 'antiLink',
  });
  adicionarFiltro(
    'Anti-Link de Grupos',
    estadoLinkGrupo.ativo,
    estadoLinkGrupo.herdado ? '' : descreverModo(cfg?.antiLinkGpMode, 'ban'),
  );

  for (const filtro of CONTENT_FILTERS) {
    const estado = obterEstadoFiltro(cfg, filtro);
    const detalhes = [];
    if (filtro.wordsField) {
      const palavras = Array.isArray(cfg?.[filtro.wordsField]) ? cfg[filtro.wordsField].length : 0;
      detalhes.push(`${palavras} palavra(s)`);
    }
    detalhes.push(descreverModo(cfg?.[filtro.modeField], filtro.defaultMode || 'adv_del'));
    adicionarFiltro(filtro.title, estado.ativo, detalhes.join(' · '));
  }

  const modoFigurinha = cfg?.figurinhaBanidaConsequencia === 'banimento'
    ? 'Banimento'
    : 'Advertência';
  adicionarFiltro(
    'Figurinhas Banidas',
    cfg?.figurinhaBanidaAtiva !== false,
    modoFigurinha,
  );

  const limiteFlood = Number.isFinite(Number(cfg?.antiFloodLimite))
    ? Number(cfg.antiFloodLimite)
    : 5;
  const janelaFlood = Number.isFinite(Number(cfg?.antiFloodJanelaMs))
    ? Number(cfg.antiFloodJanelaMs) / 1000
    : 10;
  adicionarFiltro('Anti-Flood', cfg?.antiFloodAtivo, `${limiteFlood} msgs/${janelaFlood}s`);

  const segundosSlow = Number.isFinite(Number(cfg?.slowModeSegundos))
    ? Number(cfg.slowModeSegundos)
    : 30;
  adicionarFiltro('Slow Mode', cfg?.slowModeAtivo, `${segundosSlow}s por mensagem`);

  const ativos = entradas.filter(item => item.ativo).length;
  const linhas = [
    'Estado atual do grupo',
    `${ativos} ativos · ${entradas.length - ativos} inativos`,
    ...entradas.map(item => item.texto),
  ];
  const cartao = compactarCabecalhoCartaoTico(
    formatarCartaoTicoOrnamentado('🛡️ FILTROS', linhas),
  );

  await sock.sendMessage(jid, { text: cartao }, { quoted: msg });
}

module.exports = {
  handleIdGrupo,
  handleGrupInfo,
  handleListaAdm,
  handleListaMembros,
  handleTempo,
  handleAdvertencia,
  handleRankingAtividade,
  handleLinkGrupo,
  handleRegras,
  handleSetRegras,
  handleAdms,
  handleFiltros,
};
