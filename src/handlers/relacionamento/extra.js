'use strict';

const { TZ } = require('../../utils/tempo');

const path = require('path');

const Usuario       = require(path.join(__dirname, '..', '..', 'models', 'Usuario'));
const CasalEstado   = require(path.join(__dirname, '..', '..', 'models', 'CasalEstado'));
const { getNivelInfo }  = require(path.join(__dirname, '..', '..', 'utils', 'levelUtils'));
const { normalizarJid, normalizarJidUsuario, resolveDisplayName, sameWhatsAppIdentity, getAlternateSenderJids, getParticipantJids, resolveIdentityMappings, validarNomeExibicao } = require(path.join(__dirname, '..', '..', 'utils', 'identity'));
const { bloqueadoPorVinculo } = require(path.join(__dirname, '..', '..', 'utils', 'carteira', 'vinculo'));
const { alterarGold, getCarteira, formatarSaldo } = require(path.join(__dirname, '..', '..', 'utils', 'carteira'));
const { formatarCartaoTicoOrnamentado } = require('../../utils/mensagens');
const { enviarMensagemSemCartao } = require('../diversao/tico-ui');
const { enviarMensagemTico } = require('../../services/tico-messages/socket');
const {
  calcularAniversariosCasal,
  formatarData,
  partesData: partesDataParaAniversario,
} = require('../../utils/aniversarios-casal');

// ═══════════════════════════════════════════════════════════════
// ─── CONFIGURAÇÃO ──────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

const CONFIG = {
  CUSTO_XP_DOBRO:       200,
  DURACAO_XP_DOBRO_MS:  60 * 60 * 1000,
  CUSTO_SURPRESA:       50,
  COOLDOWN_CIUMENTO_MS: 60 * 60 * 1000,
  LIMITE_DECLARACAO:    500,
  RANK_CASAIS_TOP:      10,
  FUSO:                 TZ,
};

const SURPRESAS = [
  { text: '🎁 Preparou um picnic surpresa no parque!',                xp: 15 },
  { text: '🍫 Comprou uma caixa gigante de bombons finos!',           xp: 20 },
  { text: '🎟️ Comprou ingressos VIP para o show favorito de vocês!',  xp: 25 },
  { text: '🧸 Deu um urso de pelúcia gigante!',                       xp: 15 },
];

const FRASES_CIUMENTO = [
  (a, b) => `👀 ${a} está de olho em você, ${b}! Quem é essa pessoa que curtiu sua foto? 🤨`,
  (a, b) => `📱 ${a} exige ver seu WhatsApp AGORA, ${b}! Não tenta disfarçar! 😤`,
  (a, b) => `🔪 ${a} ativou o modo detetive! Com quem você estava conversando, ${b}? 🧐`,
];

// Carinhos: nome do handler exportado → parâmetros do handleCarinh (index.js).
// Atenção: 'cmd' define o item exigido no inventário e o cooldown diário
// (ver ITEM_NECESSARIO no index.js).
const CARINHOS = {
  handleFlores:   { cmd: 'flores',   emoji: '🌹', verbo: 'deu flores para',                            xp: 10 },
  handleDoces:    { cmd: 'doces',    emoji: '🍓', verbo: 'deu morango com chocolate para',             xp: 10 },
  handleCarta:    { cmd: 'carta',    emoji: '💌', verbo: 'escreveu uma carta de amor para',            xp: 10 },
  handleMimo:     { cmd: 'mimo',     emoji: '🎁', verbo: 'deu um mimo especial para',                  xp: 15 },
  handleBeijo:    { cmd: 'beijo',    emoji: '💋', verbo: 'deu um beijo apaixonado em',                 xp: 8  },
  handleAbraco:   { cmd: 'abraco',   emoji: '🤗', verbo: 'deu um abraço aconchegante em',              xp: 5  },
  handleAnel:     { cmd: 'anel',     emoji: '💍', verbo: 'deu um anel especial',                       xp: 25, imagem: 'imagemanel.jpg' },
  // Reaproveita a chave 'mimo' (item 'caixa' e cooldown compartilhado com !mimo).
  handlePresente: { cmd: 'mimo',     emoji: '🎁', verbo: 'deu um lindo presente para',                 xp: 15 },
  handleJantar:   { cmd: 'jantar',   emoji: '🍷', verbo: 'preparou um jantar romântico para',          xp: 20 },
  handleCinema:   { cmd: 'cinema',   emoji: '🛋️', verbo: 'levou para um cinema juntinhos',             xp: 15 },
  handleViajar:   { cmd: 'viajar',   emoji: '🍾', verbo: 'levará seu par para uma viagem inesquecível', xp: 25 },
  handleSerenata: { cmd: 'serenata', emoji: '🕯️', verbo: 'fez uma linda serenata à luz de velas para',  xp: 20, video: 'anivercasado.mp4' },
};

// ═══════════════════════════════════════════════════════════════
// ─── ACESSO AO index.js (lazy, evita dependência circular) ────
// ═══════════════════════════════════════════════════════════════

let _rel = null;
function rel() {
  if (!_rel) _rel = require(path.join(__dirname, 'index'));
  return _rel;
}

function findRelByJid(jid, userJid, relacionamentos, alternateJids = []) { return rel().findRelByJid(jid, userJid, relacionamentos, alternateJids); }
function temXpBonus(key)                             { return rel().temXpBonus(key); }
function formatarTempo(ms)                           { return rel().formatarTempo(ms); }
function handleCarinh(...args)                       { return rel().handleCarinh(...args); }
function prefixo(jid)                                { return rel().prefixo(jid); }

// ═══════════════════════════════════════════════════════════════
// ─── HELPERS ───────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

const sortear  = (lista) => lista[Math.floor(Math.random() * lista.length)];

function responder(sock, msg, jid, text, mentions) {
  const conteudo = mentions?.length ? { text, mentions } : { text };
  return sock.sendMessage(jid, conteudo, { quoted: msg });
}

/** Devolve o parceiro usando aliases PN/LID confirmados, nunca só os dígitos. */
async function parceiroDe(r, senderNorm, sock, msg) {
  const remetenteEhA = await sameWhatsAppIdentity(r.jidA, senderNorm, sock, [], getAlternateSenderJids(msg));
  return normalizarJidUsuario(remetenteEhA ? r.jidB : r.jidA);
}

/** Busca o relacionamento; se não existir, avisa o usuário e devolve null. */
async function exigirRelacionamento(sock, msg, jid, senderNorm, relacionamentos, textoSemRelacionamento) {
  const found = await findRelByJid(jid, senderNorm, relacionamentos, getAlternateSenderJids(msg));
  if (!found) {
    await responder(sock, msg, jid, textoSemRelacionamento);
    return null;
  }

  const aliasesRemetente = getAlternateSenderJids(msg);
  const [remetenteEhA, remetenteEhB] = await Promise.all([
    sameWhatsAppIdentity(found.rel?.jidA, senderNorm, sock, [], aliasesRemetente),
    sameWhatsAppIdentity(found.rel?.jidB, senderNorm, sock, [], aliasesRemetente),
  ]);

  if (remetenteEhA === remetenteEhB) {
    await responder(sock, msg, jid, remetenteEhA
      ? '🤔 Este relacionamento está registado com você nos dois lados. Não vou executar comandos de casal até o vínculo ser corrigido.'
      : '⚠️ Não consegui identificar com segurança o seu par. O comando foi cancelado para evitar uma ação na pessoa errada.');
    return null;
  }

  return found;
}

/** Timestamp de início do relacionamento, com fallback seguro. */
function inicioDe(r) {
  const inicio = r?.namoroDesde ?? r?.desde ?? r?.casamentoDesde;
  const t = new Date(inicio).getTime();
  return Number.isFinite(t) ? t : Date.now();
}

function infoNivel(xp) {
  try {
    const n = getNivelInfo?.(xp);
    if (n) return n;
  } catch { /* usa o fallback */ }
  return { nivel: 1, titulo: 'Casal Iniciante' };
}

/**
 * Debita o saldo local ou compartilhado sem permitir saldo negativo.
 * @returns {Promise<{ok: boolean, saldo: number}>} saldo após o débito (ok) ou saldo atual (falha)
 */
async function debitarGold(jid, senderJid, valor, item) {
  const idWhatsApp = normalizarJid(senderJid);
  if (!idWhatsApp) return { ok: false, carteira: null };
  try {
    const carteira = await alterarGold(idWhatsApp, jid, -valor, item);
    return { ok: true, carteira };
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return { ok: false, carteira: await getCarteira(idWhatsApp, jid) };
  }
}

// Casais com ativação de XP Dobro em andamento (evita cobrança dupla por mensagens simultâneas)
const ativandoXpDobro = new Set();

// ═══════════════════════════════════════════════════════════════
// ─── PEDIDOS ───────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleCancelarPedido(sock, msg, jid, senderJid, pedidosPendentes) {
  const senderNorm = normalizarJidUsuario(senderJid);
  const senderAliases = getAlternateSenderJids(msg);
  let cancelado = false;

  for (const [alvoJid, p] of [...pedidosPendentes.entries()]) {
    const ehPedinte = await sameWhatsAppIdentity(
      p.jidPedinte, senderNorm, null, p.jidPedinteAliases || [], senderAliases,
    );
    const ehAlvo = await sameWhatsAppIdentity(alvoJid, senderNorm, null, [], senderAliases);
    if (ehPedinte || ehAlvo) {
      if (p.timer) clearTimeout(p.timer);
      for (const [chave, pedidoAtual] of pedidosPendentes.entries()) {
        if (pedidoAtual === p) pedidosPendentes.delete(chave);
      }
      pedidosPendentes.delete(alvoJid);
      cancelado = true;
    }
  }

  await responder(sock, msg, jid, cancelado
    ? '✅ Pedido pendente cancelado com sucesso!'
    : '⚠️ Você não possui pedidos pendentes para cancelar.');
}

// ═══════════════════════════════════════════════════════════════
// ─── CARINHOS (gerados a partir da tabela CARINHOS) ───────────
// ═══════════════════════════════════════════════════════════════

const handlersCarinho = {};
for (const [nome, c] of Object.entries(CARINHOS)) {
  handlersCarinho[nome] = (sock, msg, jid, author, senderJid, relacionamentos) =>
    handleCarinh(sock, msg, jid, author, senderJid, relacionamentos, c.cmd, c.emoji, c.verbo, c.xp, c.imagem || null, c.video || null);
}

// ═══════════════════════════════════════════════════════════════
// ─── OUTROS COMANDOS DE CASAL ──────────────────────────────────
// ═══════════════════════════════════════════════════════════════

/**
 * Relacionamentos antigos podem ter os JIDs somente na chave; quando os
 * campos existem, preservam a ordem dos nomes (a chave é ordenada).
 */
function identificarCasalRanking(key, relacionamento, jid) {
  const partes = key.slice(jid.length + 1).split('|');
  const normalizar = valor => normalizarJidUsuario(valor);
  const porCampo = [normalizar(relacionamento?.jidA), normalizar(relacionamento?.jidB)];
  const porChave = partes.length === 2 ? partes.map(normalizar) : [null, null];
  return porCampo.every(Boolean) ? porCampo : porChave;
}

async function listarCasaisRanking(jid, relacionamentos, xpCasais) {
  const registros = [];
  for (const [key, relacionamento] of relacionamentos?.entries?.() ?? []) {
    if (typeof key !== 'string' || !key.startsWith(jid + '|') || !relacionamento) continue;
    const [jidA, jidB] = identificarCasalRanking(key, relacionamento, jid);
    const xp = Number(xpCasais.get(key));
    registros.push({ ...relacionamento, key, jidA, jidB, xp: Number.isFinite(xp) ? xp : 0, ordem: registros.length });
  }

  // Consulta em lote os vínculos PN/LID confirmados somente quando as duas
  // famílias de identificadores estão presentes. Não comparamos dígitos
  // desprovidos de domínio, nem somamos XP de registros duplicados.
  const identidades = [...new Set(registros.flatMap(c => [c.jidA, c.jidB]).filter(Boolean))];
  const mapaCanonico = new Map();
  const precisaAliases = identidades.some(id => id.endsWith('@lid')) &&
    identidades.some(id => id.endsWith('@s.whatsapp.net'));
  if (precisaAliases) {
    const mapeamentos = await resolveIdentityMappings(identidades, { verifiedOnly: true });
    for (const { lid, pn } of mapeamentos) {
      mapaCanonico.set(lid, pn);
    }
  }

  const casaisUnicos = new Map();
  for (const casal of registros) {
    const a = mapaCanonico.get(casal.jidA) || casal.jidA;
    const b = mapaCanonico.get(casal.jidB) || casal.jidB;
    if (a && b && a === b) continue; // Vínculo inválido da mesma pessoa consigo.
    const chave = a && b
      ? JSON.stringify([a, b].sort())
      : casal.key; // Preserva registros legados sem as duas identidades.
    const atual = casaisUnicos.get(chave);
    if (!atual || casal.xp > atual.xp) casaisUnicos.set(chave, casal);
  }
  return [...casaisUnicos.values()]
    .sort((a, b) => b.xp - a.xp || a.ordem - b.ordem)
    .slice(0, CONFIG.RANK_CASAIS_TOP);
}

async function nomeCasalRanking(sock, jid, nomeRegistrado, fallback) {
  const nome = await resolveDisplayName(jid, sock, {}, {
    preferredName: nomeRegistrado,
    fallback,
  });
  // Nomes são dados, não estrutura do cartão nem comandos de formatação.
  const limpo = String(nome || '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\u2500-\u257f]/gu, ' ')
    .replace(/\s+/gu, ' ').trim();
  return validarNomeExibicao(limpo, jid ? [jid] : []) || fallback;
}

async function handleRankCasais(sock, msg, jid, relacionamentos) {
  const lista = await listarCasaisRanking(jid, relacionamentos, rel().xpCasais);
  const titulo = '🏆 RANKING DE CASAIS';
  const linhas = [];

  if (!lista.length) {
    linhas.push('💔 Nenhum casal registrado neste grupo ainda!');
  } else {
    linhas.push('Top 10 por XP do grupo');
    const medalhas = ['🥇', '🥈', '🥉'];
    const exibidos = await Promise.all(lista.map(async casal => {
      const [nomeA, nomeB] = await Promise.all([
        nomeCasalRanking(sock, casal.jidA, casal.nomeA, 'Participante A'),
        nomeCasalRanking(sock, casal.jidB, casal.nomeB, 'Participante B'),
      ]);
      return { ...casal, nomeA, nomeB };
    }));

    exibidos.forEach((casal, indice) => {
      const posicao = indice + 1;
      const colocacao = medalhas[indice] ? medalhas[indice] + ' ' : '';
      const tipo = casal.tipo === 'namoro' ? 'Namoro' : 'Casamento';
      linhas.push(
        '',
        colocacao + '*' + posicao + 'º lugar*',
        casal.nomeA,
        '& ' + casal.nomeB,
        tipo + ' · ' + casal.xp.toLocaleString('pt-BR') + ' XP',
      );
    });
  }

  await enviarMensagemTico(sock, jid, {
    text: formatarCartaoTicoOrnamentado(titulo, linhas),
  }, { quoted: msg });
}

async function handleDeclarar(sock, msg, content, jid, author, senderJid, relacionamentos) {
  const senderNorm = normalizarJidUsuario(senderJid);
  const found = await exigirRelacionamento(sock, msg, jid, senderNorm, relacionamentos,
    '💔 Você precisa estar em um relacionamento para se declarar!');
  if (!found) return;

  // Remove a primeira palavra (o comando), com qualquer prefixo.
  const rawText    = content.extendedTextMessage?.text || content.conversation || '';
  const declaracao = rawText.trim().replace(/^\S+\s*/, '').trim();

  if (!declaracao) {
    await responder(sock, msg, jid, `✍️ Escreva sua declaração! Ex: *${prefixo(jid)}declarar Você é o amor da minha vida!*`);
    return;
  }
  if (declaracao.length > CONFIG.LIMITE_DECLARACAO) {
    await responder(sock, msg, jid, `⚠️ Declaração muito longa! O limite é de *${CONFIG.LIMITE_DECLARACAO} caracteres*.`);
    return;
  }

  const parcJid = await parceiroDe(found.rel, senderNorm, sock, msg);
  const [nomeAutor, nomeParceiro] = await Promise.all([
    resolveDisplayName(senderNorm, sock, {}, { preferredName: msg.pushName, fallback: 'Participante' }),
    resolveDisplayName(parcJid, sock, {}, { fallback: 'Parceiro(a)' }),
  ]);

  await responder(sock, msg, jid,
    '📜 *DECLARAÇÃO DE AMOR* 📜\n\nDe *' + nomeAutor + '* para *' + nomeParceiro + '*:\n\n"' + declaracao + '"\n\n💖✨');
}

async function handleCiumento(sock, msg, jid, senderJid, relacionamentos) {
  const senderNorm   = normalizarJidUsuario(senderJid);
  const ciumentosMap = rel().ciumentosMap;

  const found = await exigirRelacionamento(sock, msg, jid, senderNorm, relacionamentos,
    `💔 Você precisa estar em um relacionamento para usar ${prefixo(jid)}ciumento!`);
  if (!found) return;

  const agora = Date.now();
  const ate   = ciumentosMap.get(senderNorm);
  if (ate && agora < ate) {
    const mins = Math.ceil((ate - agora) / 60000);
    await responder(sock, msg, jid, `⏰ Controle esse ciúme! Aguarde ${mins} minuto(s) para cobrar seu par de novo.`);
    return;
  }

  ciumentosMap.set(senderNorm, agora + CONFIG.COOLDOWN_CIUMENTO_MS);

  const parcJid = await parceiroDe(found.rel, senderNorm, sock, msg);
  const [nomeAutor, nomeParceiro] = await Promise.all([
    resolveDisplayName(senderNorm, sock, {}, { preferredName: msg.pushName, fallback: 'Participante' }),
    resolveDisplayName(parcJid, sock, {}, { fallback: 'Parceiro(a)' }),
  ]);
  const frase = sortear(FRASES_CIUMENTO)(nomeAutor, nomeParceiro);

  await responder(sock, msg, jid, frase);
}

async function handleStatus(sock, msg, jid, senderJid, relacionamentos) {
  const senderNorm = normalizarJidUsuario(senderJid);
  const found = await exigirRelacionamento(sock, msg, jid, senderNorm, relacionamentos,
    `💔 Você está solteiro(a)! Use *${prefixo(jid)}casar @alguem* para mudar isso.`);
  if (!found) return;

  const { key, rel: r } = found;
  const xp        = rel().xpCasais.get(key) || 0;
  const tempoStr  = formatarTempo(Date.now() - inicioDe(r));
  const parcJid   = await parceiroDe(r, senderNorm, sock, msg);
  const nomeParceiro = await resolveDisplayName(parcJid, sock, {}, { fallback: 'Parceiro(a)' });
  const tipoEmoji = r.tipo === 'namoro' ? '💕' : '💍';
  const nivelInfo = infoNivel(xp);

  const texto = formatarCartaoTicoOrnamentado(
    `${tipoEmoji} STATUS DO CASAL ${tipoEmoji}`,
    [
      '👤 *Parceiro(a):* *' + nomeParceiro + '*',
      `📅 *Juntos há:* ${tempoStr}`,
      `✨ *XP do Casal:* ${xp} XP`,
      `🏅 *Nível do Casal:* Nível ${nivelInfo.nivel} (${nivelInfo.titulo})`,
      '',
      '💪 _Continuem trocando carinhos diariamente para subir de nível!_',
    ],
    { ornamento: '┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉' }
  );

  // O cartão já está formatado; envia sem passar pelo formatador geral novamente.
  await enviarMensagemSemCartao(sock, jid, { text: texto }, { quoted: msg });
}

async function handleAniversarioCasal(sock, msg, jid, senderJid, relacionamentos) {
  const senderNorm = normalizarJidUsuario(senderJid);
  const found = await exigirRelacionamento(sock, msg, jid, senderNorm, relacionamentos,
    '💔 Você não está em nenhum relacionamento!');
  if (!found) return;

  const { rel: r } = found;
  const agora = Date.now();
  const inicioTotal = inicioDe(r);
  const namoroDesde = r.namoroDesde ?? (r.tipo === 'namoro' ? r.desde : null);
  const casamentoDesde = r.casamentoDesde !== undefined
    ? r.casamentoDesde
    : (r.tipo === 'casamento' ? r.desde : null);
  const tempoTotal = formatarTempo(Math.max(0, agora - inicioTotal));
  const aniversarios = calcularAniversariosCasal({
    namoroDesde,
    casamentoDesde,
    agora,
    timeZone: CONFIG.FUSO,
  });
  const parcJid = await parceiroDe(r, senderNorm, sock, msg);
  const nomeParceiro = await resolveDisplayName(parcJid, sock, {}, { fallback: 'Parceiro(a)' });

  const linhas = [
    '┏┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┓',
    '┋✦ 🎉 ANIVERSÁRIO DO CASAL ✦',
    '┗┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┛',
    '',
    '👩‍❤️‍👨 *Parceiro(a):* *' + nomeParceiro + '*',
    '💞 *Relacionamento atual:* ' + (r.tipo === 'casamento' ? 'Casamento' : 'Namoro'),
  ];

  if (namoroDesde !== null && namoroDesde !== undefined) {
    linhas.push('💖 *Início do namoro:* ' + formatarData(partesDataParaAniversario(namoroDesde, CONFIG.FUSO)));
  }
  if (casamentoDesde !== null && casamentoDesde !== undefined) {
    linhas.push('💍 *Data do casamento:* ' + formatarData(partesDataParaAniversario(casamentoDesde, CONFIG.FUSO)));
  }

  linhas.push('', '⏳ *Tempo total juntos:* ' + tempoTotal, '');

  if (aniversarios.comemoracoesHoje.length) {
    linhas.push('🎊 *HOJE É DIA DE COMEMORAR!*');
    for (const aniversario of aniversarios.comemoracoesHoje) {
      const emoji = aniversario.tipo === 'namoro' ? '💖' : '💍';
      linhas.push(`${emoji} Hoje vocês completam *${aniversario.descricao}*!`);
    }
    linhas.push('🥂 Parabéns ao casal! Que venham muitos outros momentos juntos.');
  } else {
    linhas.push('💌 Hoje não é uma data de aniversário mensal ou anual do casal.');
    if (aniversarios.proximaComemoracao) {
      const proxima = aniversarios.proximaComemoracao;
      linhas.push(
        '',
        '⏭️ *Próxima comemoração:* ' + proxima.descricao,
        '📅 *Data:* ' + proxima.dataFormatada,
        '⏳ *Faltam:* ' + proxima.diasRestantes + ' dia(s).'
      );
    } else {
      linhas.push('', '💖 Continuem criando boas lembranças juntos!');
    }
  }

  await responder(sock, msg, jid, linhas.join('\n'));
}

async function handleMeuPar(sock, msg, jid, senderJid, relacionamentos) {
  const senderNorm = normalizarJidUsuario(senderJid);
  const found = await exigirRelacionamento(sock, msg, jid, senderNorm, relacionamentos,
    '💔 Você não tem um par no momento!');
  if (!found) return;

  const { key, rel: relacionamento } = found;
  const parcJid = await parceiroDe(relacionamento, senderNorm, sock, msg);
  const nomeParceiro = await resolveDisplayName(parcJid, sock, {}, { fallback: 'Parceiro(a)' });
  const tipo = relacionamento.tipo === 'namoro' ? 'Namoro' : 'Casamento';
  const desde = inicioDe(relacionamento);
  const dataInicio = new Date(desde).toLocaleDateString('pt-BR', {
    timeZone: CONFIG.FUSO,
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
  const tempoJuntos = formatarTempo(Math.max(0, Date.now() - desde));
  const xp = rel().xpCasais.get(key) || 0;
  const nivelInfo = infoNivel(xp);
  const tituloNivel = nivelInfo.nome || nivelInfo.titulo || 'Casal Iniciante';

  const texto =
    '┏┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┓\n' +
    '┋✦ 💖 SEU PAR E SEU RELACIONAMENTO ✦\n' +
    '┗┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┛\n\n' +
    '\u{1F464} *Parceiro(a):* *' + nomeParceiro + '*\n' +
    '\u{1F49E} *Tipo de relacionamento:* ' + tipo + '\n' +
    '\u{1F4C5} *Juntos desde:* ' + dataInicio + '\n' +
    '\u{23F3} *Tempo juntos:* ' + tempoJuntos + '\n\n' +
    '\u2728 *XP acumulado pelo casal:* ' + xp + ' XP\n' +
    '\u{1F3C5} *Faixa atual:* ' + tituloNivel + '\n\n' +
    '_Continuem compartilhando momentos e carinho para conquistar ainda mais XP!_ \u{1F496}';

  await responder(sock, msg, jid, texto);
}

async function handleXpDobro(sock, msg, jid, senderJid, relacionamentos, deps = {}) {
  const exigirRel = deps.exigirRelacionamento || exigirRelacionamento;
  const found = await exigirRel(sock, msg, jid, normalizarJidUsuario(senderJid), relacionamentos,
    '💔 Você precisa estar em um relacionamento para ativar o XP Dobro!');
  if (!found) return;

  const key = found.key;
  const relAtivacao = found.rel;
  const config = deps.config || CONFIG;
  const bonusMap = deps.xpBonusMap || rel().xpBonus;
  const temBonus = deps.temXpBonus || temXpBonus;
  const agora = deps.now || Date.now;

  if (!String(jid || '').endsWith('@g.us') || !key || !key.startsWith(jid + '|')) {
    await responder(sock, msg, jid, '⚠️ O XP Dobro só pode ser ativado no grupo onde o relacionamento foi iniciado.');
    return;
  }
  if (typeof relacionamentos?.get === 'function' && relacionamentos.get(key) !== relAtivacao) {
    await responder(sock, msg, jid, '💔 O relacionamento não está mais ativo neste grupo. Nenhuma cobrança foi realizada.');
    return;
  }

  if (ativandoXpDobro.has(key)) {
    await responder(sock, msg, jid, '⏳ A ativação do XP Dobro deste casal já está sendo processada. Aguarde um instante; não será feita outra cobrança.');
    return;
  }

  ativandoXpDobro.add(key);
  try {
    const bonusEmMemoria = temBonus(key) ? bonusMap.get(key) : null;
    if (bonusEmMemoria?.ativo && Number(bonusEmMemoria.expiry) > agora()) {
      const restMins = Math.max(1, Math.ceil((Number(bonusEmMemoria.expiry) - agora()) / 60000));
      await responder(sock, msg, jid,
        '⚡ O XP Dobro já está ativo para este casal por mais *' + restMins + ' minuto(s)*.\n' +
        '_O bônus não acumula nem renova antes de terminar; nenhuma Prata foi cobrada._');
      return;
    }

    let bonusPersistido = null;
    try {
      bonusPersistido = deps.buscarBonusAtivo
        ? await deps.buscarBonusAtivo(key, new Date(agora()))
        : await CasalEstado.findOne({
            chave: 'bonus:' + key,
            tipo: 'xpBonus',
            expiry: { $gt: new Date(agora()) },
          }).lean();
    } catch (error) {
      console.error('[handleXpDobro] Não foi possível consultar o bônus persistido:', error.message);
      await responder(sock, msg, jid,
        '⚠️ Não consegui verificar o XP Dobro no banco de dados. Por segurança, não houve cobrança; tente novamente em instantes.');
      return;
    }

    if (bonusPersistido) {
      const expiryPersistido = new Date(bonusPersistido.expiry).getTime();
      if (Number.isFinite(expiryPersistido) && expiryPersistido > agora()) {
        bonusMap.set(key, { ativo: true, expiry: expiryPersistido });
        const restMins = Math.max(1, Math.ceil((expiryPersistido - agora()) / 60000));
        await responder(sock, msg, jid,
          '⚡ O XP Dobro já está ativo para este casal por mais *' + restMins + ' minuto(s)*.\n' +
          '_O bônus não acumula nem renova antes de terminar; nenhuma Prata foi cobrada._');
        return;
      }
    }

    const debitar = deps.debitarGold || debitarGold;
    const resultadoDebito = await debitar(jid, senderJid, config.CUSTO_XP_DOBRO, 'XP Dobro');
    if (!resultadoDebito.ok) {
      const carteira = resultadoDebito.carteira;
      await responder(sock, msg, jid,
        '🪙 Você precisa de *' + formatarSaldo(config.CUSTO_XP_DOBRO, carteira) + '* para ativar o XP Dobro por 1 hora!\n' +
        '💰 Seu saldo neste grupo: *' + formatarSaldo(carteira?.gold ?? 0, carteira) + '*');
      return;
    }

    const carteira = resultadoDebito.carteira;
    const expiry = agora() + config.DURACAO_XP_DOBRO_MS;
    const salvarBonus = deps.salvarBonus || (async (chave, expiracao) => CasalEstado.updateOne(
      { chave: 'bonus:' + chave },
      { $set: { tipo: 'xpBonus', expiry: new Date(expiracao) } },
      { upsert: true }
    ));
    try {
      await salvarBonus(key, expiry);
    } catch (error) {
      console.error('[handleXpDobro] Erro ao persistir XP Dobro:', error.message);
      try {
        if (deps.removerBonus) await deps.removerBonus(key);
        else await CasalEstado.deleteOne({ chave: 'bonus:' + key });
      } catch (cleanupError) {
        console.error('[handleXpDobro] Não foi possível limpar o bônus incompleto:', cleanupError.message);
      }

      let estornado = false;
      try {
        if (deps.estornarGold) {
          await deps.estornarGold(jid, senderJid, config.CUSTO_XP_DOBRO, 'Estorno XP Dobro');
        } else {
          await alterarGold(normalizarJid(senderJid), jid, config.CUSTO_XP_DOBRO, 'Estorno XP Dobro');
        }
        estornado = true;
      } catch (refundError) {
        console.error('[handleXpDobro] Falha ao estornar a cobrança:', refundError.message);
      }

      await responder(sock, msg, jid,
        estornado
          ? '⚠️ Não consegui salvar o XP Dobro no banco de dados. As *200 Pratas foram estornadas* e o bônus não foi ativado. Tente novamente mais tarde.'
          : '🚨 Não consegui salvar o XP Dobro nem confirmar o estorno. Não tente ativar novamente antes de verificar seu saldo; a equipe deve conferir a carteira.');
      return;
    }

    if (typeof relacionamentos?.get === 'function' && relacionamentos.get(key) !== relAtivacao) {
      try {
        if (deps.removerBonus) await deps.removerBonus(key);
        else await CasalEstado.deleteOne({ chave: 'bonus:' + key });
      } catch (error) {
        console.error('[handleXpDobro] Falha ao remover bônus de relacionamento encerrado:', error.message);
      }
      try {
        if (deps.estornarGold) {
          await deps.estornarGold(jid, senderJid, config.CUSTO_XP_DOBRO, 'Estorno XP Dobro - relacionamento encerrado');
        } else {
          await alterarGold(normalizarJid(senderJid), jid, config.CUSTO_XP_DOBRO, 'Estorno XP Dobro - relacionamento encerrado');
        }
        await responder(sock, msg, jid,
          '💔 O relacionamento foi encerrado durante a ativação. O bônus não foi ativado e as Pratas foram estornadas.');
      } catch (error) {
        console.error('[handleXpDobro] Falha ao estornar após término:', error.message);
        await responder(sock, msg, jid,
          '🚨 O relacionamento foi encerrado durante a ativação e não foi possível confirmar o estorno. A carteira precisa ser conferida.');
      }
      return;
    }

    bonusMap.set(key, { ativo: true, expiry: expiry });
    const formatar = deps.formatarSaldo || formatarSaldo;
    await responder(sock, msg, jid,
      '⚡ *XP DOBRO ATIVADO!* ⚡\n\n' +
      '💞 O XP recebido pelas ações do casal será multiplicado por *2* durante a próxima *1 hora*.\n' +
      '💰 Custo: *' + formatar(config.CUSTO_XP_DOBRO, carteira) + '*\n' +
      '💳 Saldo restante: *' + formatar(carteira.gold, carteira) + '*\n\n' +
      '_Regras: vale para os dois parceiros e para carinhos/surpresas no grupo de origem; não acumula, não pode ser renovado enquanto estiver ativo e termina após 1 hora._');
  } finally {
    ativandoXpDobro.delete(key);
  }
}

async function handleDueloCasais(sock, msg, content, jid, senderJid, relacionamentos) {
  const senderNorm = normalizarJidUsuario(senderJid);
  const foundA = await exigirRelacionamento(sock, msg, jid, senderNorm, relacionamentos,
    '💔 Você precisa estar em um relacionamento para desafiar outro casal!');
  if (!foundA) return;

  const mentionedJid = content.extendedTextMessage?.contextInfo?.mentionedJid || [];
  if (mentionedJid.length === 0) {
    await responder(sock, msg, jid, `⚔️ Marque alguém do casal adversário!\nEx: *${prefixo(jid)}duelodecasais @adversario*`);
    return;
  }

  const foundB = await findRelByJid(jid, normalizarJidUsuario(mentionedJid[0]), relacionamentos);
  if (!foundB) {
    await responder(sock, msg, jid, '💔 O adversário marcado não está em um relacionamento!');
    return;
  }
  if (foundA.key === foundB.key) {
    await responder(sock, msg, jid, '🤔 Você não pode duelar contra o seu próprio par!');
    return;
  }

  const xpCasais = rel().xpCasais;
  const xpA = xpCasais.get(foundA.key) || 0;
  const xpB = xpCasais.get(foundB.key) || 0;

  let resultado;
  if (xpA === xpB) {
    resultado = '🤝 *EMPATE!* Os dois casais têm o mesmo XP!';
  } else {
    const v = xpA > xpB ? foundA.rel : foundB.rel;
    resultado = `🏆 *VENCEDOR:* ${v.nomeA} & ${v.nomeB}! 🎉`;
  }

  await responder(sock, msg, jid,
    `⚔️ *DUELO DE CASAIS* ⚔️\n\n` +
    `🥊 *${foundA.rel.nomeA} & ${foundA.rel.nomeB}* (${xpA} XP)\n` +
    `            VS\n` +
    `🥊 *${foundB.rel.nomeA} & ${foundB.rel.nomeB}* (${xpB} XP)\n\n` +
    resultado);
}

async function handleSurpresa(sock, msg, jid, author, senderJid, relacionamentos) {
  const senderNorm = normalizarJidUsuario(senderJid);
  const found = await exigirRelacionamento(sock, msg, jid, senderNorm, relacionamentos,
    '💔 Você precisa estar em um relacionamento para dar uma surpresa!');
  if (!found) return;
  const { ok, carteira } = await debitarGold(jid, senderJid, CONFIG.CUSTO_SURPRESA, 'Surpresa romântica');
  if (!ok) {
    await responder(sock, msg, jid,
      `🪙 Você precisa de *${formatarSaldo(CONFIG.CUSTO_SURPRESA, carteira)}* para fazer uma surpresa!\n` +
      `💰 Seu saldo neste grupo: *${formatarSaldo(carteira?.gold ?? 0, carteira)}*`);
    return;
  }

  const { key, rel: r } = found;
  const surpresa = sortear(SURPRESAS);
  const xpCalculado = rel().calcularXpCasal(key, surpresa.xp);
  const temBonus = xpCalculado.temBonus;
  const ganho = xpCalculado.ganho;

  const xpCasais = rel().xpCasais;
  const xpAtual  = (xpCasais.get(key) || 0) + ganho;
  xpCasais.set(key, xpAtual);

  const parcJid = await parceiroDe(r, senderNorm, sock, msg);
  const nomeAutor = await resolveDisplayName(senderNorm, sock, {}, { preferredName: author || msg.pushName, fallback: 'Participante' });
  const nomeParceiro = await resolveDisplayName(parcJid, sock, {}, { fallback: 'Parceiro(a)' });

  Usuario.updateMany(
    { idWhatsApp: { $in: [normalizarJidUsuario(r.jidA), normalizarJidUsuario(r.jidB)] } },
    { $inc: { xpCasal: ganho } }
  ).catch(e => console.error('[handleSurpresa] Erro ao salvar XP no DB:', e.message));

  const bonusStr = temBonus ? ` _(XP Dobro ativo!)_` : '';

  await responder(sock, msg, jid,
    '🎉 *SURPRESA ROMÂNTICA!* 🎉\n\n' +
    '*' + nomeAutor + '* fez uma surpresa para *' + nomeParceiro + '*!\n' + surpresa.text + '\n\n' +
    `💖 *+${ganho} XP para o casal!*${bonusStr} (Total: ${xpAtual} XP)\n` +
    `💰 Saldo restante: *${formatarSaldo(carteira.gold, carteira)}*`);
}

/** Encerra relacionamentos registrados no grupo quando um dos parceiros sai ou e removido. */
async function handleGroupParticipantLeave(sock, groupJid, participants, action, relacionamentos) {
  if (!String(groupJid || '').endsWith('@g.us')) return 0;
  if (!['leave', 'remove'].includes(action) || !Array.isArray(participants) || !participants.length) return 0;
  if (!relacionamentos || typeof relacionamentos.entries !== 'function') return 0;

  const participantIds = [...new Set(participants.flatMap(participant => getParticipantJids(participant)))];
  if (!participantIds.length) return 0;

  const matchesParticipant = async candidateJid => {
    const candidate = normalizarJidUsuario(candidateJid);
    if (!candidate) return false;
    if (participantIds.includes(candidate)) return true;
    for (const participantId of participantIds) {
      try {
        if (await sameWhatsAppIdentity(candidate, participantId, sock, [], participantIds)) return true;
      } catch (error) {
        console.warn('[relacionamento] Falha ao comparar identidade de participante:', error.message);
      }
    }
    return false;
  };

  let encerrados = 0;
  for (const [key, relacionamento] of [...relacionamentos.entries()]) {
    if (!key.startsWith(groupJid + '|')) continue;
    const partes = key.slice(groupJid.length + 1).split('|');
    const jidA = normalizarJidUsuario(relacionamento?.jidA || partes[0]);
    const jidB = normalizarJidUsuario(relacionamento?.jidB || partes[1]);
    if (!jidA || !jidB) continue;

    const [saiuA, saiuB] = await Promise.all([
      matchesParticipant(jidA),
      matchesParticipant(jidB),
    ]);
    if (!saiuA && !saiuB) continue;

    try {
      await rel().clearCasamentoDb(jidA, jidB, groupJid);
    } catch (error) {
      console.error('[relacionamento] Nao foi possivel encerrar no banco um casal que saiu do grupo:', error.message);
      continue;
    }

    relacionamentos.delete(key);
    rel().xpCasais.delete(key);
    rel().xpBonus.delete(key);
    encerrados += 1;

    const [nomeA, nomeB] = await Promise.all([
      resolveDisplayName(jidA, sock, {}, { preferredName: relacionamento.nomeA, fallback: 'Participante A' }),
      resolveDisplayName(jidB, sock, {}, { preferredName: relacionamento.nomeB, fallback: 'Participante B' }),
    ]);
    const quemSaiu = saiuA && saiuB
      ? 'ambos os integrantes saíram'
      : saiuA
        ? '*' + nomeA + '* ' + (action === 'leave' ? 'saiu' : 'foi removido(a)')
        : '*' + nomeB + '* ' + (action === 'leave' ? 'saiu' : 'foi removido(a)');
    const tipoRelacionamento = relacionamento.tipo === 'namoro' ? 'namoro' : 'casamento';
    const text = [
      '┏┉┉┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┉┉┓',
      '┋✦ 💔 RELACIONAMENTO ENCERRADO',
      '┗┉┉┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┉┉┛',
      '┋• O ' + tipoRelacionamento + ' de *' + nomeA + '* e *' + nomeB + '* foi encerrado automaticamente porque ' + quemSaiu +
        ' do grupo onde o vínculo começou.',
      '┋',
      '┋• O XP do casal e os bônus ativos também foram encerrados.',
      '┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
    ].join('\n');

    try {
      await sock.sendMessage(groupJid, { text, mentions: [jidA, jidB] });
    } catch (error) {
      console.error('[relacionamento] O vínculo foi encerrado, mas o aviso no grupo falhou:', error.message);
    }
  }

  return encerrados;
}

// ═══════════════════════════════════════════════════════════════
// ─── EXPORTS ───────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

module.exports = {
  handleCancelarPedido,
  ...handlersCarinho,        // handleFlores, handleDoces, handleCarta, handleMimo, handleBeijo,
                             // handleAbraco, handlePresente, handleJantar, handleCinema,
                             // handleViajar, handleSerenata
  handleRankCasais,
  handleDeclarar,
  handleCiumento,
  handleStatus,
  handleAniversarioCasal,
  handleMeuPar,
  handleXpDobro,
  handleDueloCasais,
  handleSurpresa,
  handleGroupParticipantLeave,
};