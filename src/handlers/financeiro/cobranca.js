'use strict';

const crypto = require('crypto');
const { normalizarJid, extrairNumero, sameWhatsAppIdentity, gerarVariantesTelefone } = require('../../utils/identity/identity');
const { unwrapMessageContent } = require('../../utils/messaging/message-content');
const { TZ } = require('../../utils/config/tempo');
const { invalidateVipSubscriptionCache } = require('./tico-vip');
const { invalidateGroupAccessCache } = require('../../services/tico-group-access-policy');
const { isIncludedVipGroup, getIncludedVipGroupsForOwner } = require('../../config/tico-vip-groups');
const {
  TICO_VIP_COMUNIDADE,
} = require('../../config/tico-vip-comunidade');
const {
  parseRenewalArguments,
  calculatePackagePrice,
} = require('../../services/tico-billing/renovacao');
const { addCalendarMonths } = require('../../services/tico-vip-comunidade/calendario-assinatura');
const communityGroupManager = require('../../services/tico-vip-comunidade/gestao-grupos');

const ADMIN_PHONE = '5565993354137';
const ADMIN_JID = ADMIN_PHONE + '@s.whatsapp.net';
// Chave Pix aleatória usada exclusivamente para recebimentos.
const PIX_RANDOM_KEY = '0b885308-773f-4c89-aa86-e0269f6a3575';
const PIX_KEY_DISPLAY = PIX_RANDOM_KEY;
const INVITE_INTENT_TTL_MS = 48 * 60 * 60 * 1000;
const REMINDER_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;

const PLANS = Object.freeze({
  basic: { label: 'Básico', amountCents: 499, monthly: true },
  support: { label: 'Tico VIP', amountCents: 699, monthly: true },
  community: {
    label: TICO_VIP_COMUNIDADE.name,
    amountCents: TICO_VIP_COMUNIDADE.amountCents,
    originalAmountCents: TICO_VIP_COMUNIDADE.originalAmountCents,
    durationMonths: TICO_VIP_COMUNIDADE.durationMonths,
    campaign: TICO_VIP_COMUNIDADE.campaign.code,
    monthly: true,
    recommended: true,
  },
  transfer: { label: 'Transferência de grupo', amountCents: 199, monthly: false },
});
const ADMIN_COMMANDS = new Set(['pagamentos', 'confirmarpagamento', 'recusarpagamento', 'mensalidades', 'consultarpagamento', 'vipchamados', 'vipresolver', 'vipnovidade']);
const USER_COMMANDS = new Set(['planos', 'pagamento', 'renovar', 'paguei', 'statuspagamento', 'minhamensalidade', 'transferirgrupo', 'cancelarpagamento', 'suportevip']);

function formatMoney(cents) {
  return (Number(cents || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function extractGroupInviteCode(text) {
  const match = String(text || '').match(/(?<![A-Za-z0-9./_-])(?:https?:\/\/)?chat\.whatsapp\.com\/([A-Za-z0-9_-]{8,})(?![A-Za-z0-9_-])/i);
  if (!match) return null;
  try {
    const url = new URL(match[0].startsWith('http') ? match[0] : 'https://' + match[0]);
    return url.hostname.toLowerCase() === 'chat.whatsapp.com' ? match[1] : null;
  } catch {
    return null;
  }
}

/**
 * Converte a expiração do convite nativo do WhatsApp para Date.
 * O protocolo representa esse campo como timestamp Unix em segundos,
 * mas aceita milissegundos e Long do protobuf para compatibilidade.
 */
function parseGroupInviteExpiration(value) {
  if (value === null || value === undefined || value === '') return null;
  const numericValue = typeof value?.toNumber === 'function' ? value.toNumber() : Number(value);
  if (!Number.isFinite(numericValue) || numericValue <= 0) return null;
  const timestamp = numericValue > 1e12 ? numericValue : numericValue * 1000;
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Reconhece tanto URLs copiadas quanto cartões nativos groupInviteMessage.
 * O conteúdo é desembrulhado para cobrir mensagens efêmeras/encapsuladas.
 */
function extractGroupInviteDetails(caption, messageContent = null) {
  const content = unwrapMessageContent(messageContent);
  const nativeInvite = content?.groupInviteMessage;
  const nativeCode = String(nativeInvite?.inviteCode || '').trim();
  const inviteCode = /^[A-Za-z0-9_-]{8,}$/.test(nativeCode)
    ? nativeCode
    : extractGroupInviteCode(caption);

  if (!inviteCode) return null;

  const expiresAt = nativeInvite && inviteCode === nativeCode
    ? parseGroupInviteExpiration(nativeInvite.inviteExpiration)
    : null;
  const rawGroupId = typeof nativeInvite?.groupJid === 'string'
    ? nativeInvite.groupJid.trim()
    : '';
  const groupId = rawGroupId.endsWith('@g.us') ? rawGroupId : null;
  const groupName = typeof nativeInvite?.groupName === 'string'
    ? nativeInvite.groupName.trim() || null
    : null;

  return {
    inviteCode,
    inviteLink: 'https://chat.whatsapp.com/' + inviteCode,
    groupId,
    groupName,
    expiresAt,
    expired: Boolean(expiresAt && expiresAt.getTime() <= Date.now()),
    source: nativeInvite && inviteCode === nativeCode ? 'native' : 'link',
  };
}

function isInviteExpirationPast(value, now = new Date()) {
  if (!value) return false;
  const expiresAt = value instanceof Date ? value : new Date(value);
  return !Number.isNaN(expiresAt.getTime()) && expiresAt.getTime() <= now.getTime();
}

async function sendExpiredInviteNotice(sock, jid, requestId, msg) {
  await sendBillingCard(sock, jid, 'CONVITE EXPIRADO', [
    '✅ O pagamento da solicitação *' + requestId + '* está confirmado.',
    '⚠️ O convite nativo do grupo expirou antes de o Tico conseguir entrar.',
    '',
    'Envie novamente um convite atualizado aqui nesta conversa privada.',
    'Não é necessário realizar outro pagamento. Assim que recebermos o novo convite, o Tico tentará entrar automaticamente.',
  ], msg, '⚠️');
}

function getConfiguredPixKey(plan) {
  if (!PLANS[plan]) return { key: null, reason: 'PLANO_INVALIDO' };
  return { key: PIX_RANDOM_KEY, reason: null };
}

function addOneCalendarMonth(value) {
  return addCalendarMonths(value, 1);
}

function formatMonthDuration(months) {
  const count = Number(months) || 1;
  return count + (count === 1 ? ' mês' : ' meses');
}

function parseCommand(caption, prefixes = ['!', '.', '/', ',', '#']) {
  const text = String(caption || '').trim();
  for (const prefix of prefixes) {
    if (!text.startsWith(prefix)) continue;
    const parts = text.slice(prefix.length).trim().split(/\s+/);
    if (!parts[0]) return null;
    return { prefix, name: parts.shift().toLowerCase(), args: parts, rawArgs: parts.join(' ') };
  }
  return null;
}

function buildIdentity(senderJid, alternateJids = []) {
  const aliases = [...new Set([senderJid, ...alternateJids]
    .filter(value => typeof value === 'string' && value.includes('@'))
    .map(value => normalizarJid(value)).filter(Boolean))];
  const phoneJid = aliases.find(value => value.endsWith('@s.whatsapp.net')) || null;
  return { ownerJid: phoneJid || aliases[0] || null, aliases, phone: phoneJid ? extrairNumero(phoneJid) : null };
}

function isAuthorizedAdminSender({ isPrivate, senderJid, alternateJids = [] }) {
  if (!isPrivate) return false;
  return buildIdentity(senderJid, alternateJids).aliases.some(value =>
    value.endsWith('@s.whatsapp.net') && extrairNumero(value) === ADMIN_PHONE
  );
}

function newRequestId() {
  return 'TK-' + crypto.randomBytes(4).toString('hex').toUpperCase();
}

function getModelSet(overrides) {
  return overrides || require('../../models/billing/TicoBilling');
}

function getCommunityRuntime(overrides = null) {
  if (overrides && typeof overrides.activateCommunitySubscription === 'function' &&
      typeof overrides.getCommunitySubscription === 'function') return overrides;
  return require('../../services/tico-vip-comunidade/runtime');
}

function isCommunityDatabaseConfigured(runtimeOverride = null) {
  return Boolean(runtimeOverride || String(process.env.TICO_SECONDARY_MONGO_URI || '').trim());
}

function isCommunityOwner(subscription, identity) {
  if (!subscription || !identity) return false;
  const aliases = new Set(identity.aliases || []);
  if (subscription.ownerJid && aliases.has(subscription.ownerJid)) return true;
  return (subscription.ownerAliases || []).some(alias => aliases.has(alias));
}

function getOwnerQuery(identity) {
  return { $or: [
    { ownerJid: { $in: identity.aliases || [] } },
    { ownerAliases: { $in: identity.aliases || [] } },
  ] };
}

function planFromInput(value) {
  const normalized = String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (['basico', 'basic', 'normal', 'sem-suporte', 'sem_suporte'].includes(normalized)) return 'basic';
  if (['suporte', 'support', 'com-suporte', 'com_suporte', 'vip', 'tico-vip', 'tico_vip', 'tico vip'].includes(normalized)) return 'support';
  if (['comunidade', 'community', 'vipcomunidade', 'tico vip comunidade', 'tico-vip-comunidade'].includes(normalized)) return 'community';
  if (['transferencia', 'transfer', 'transferir'].includes(normalized)) return 'transfer';
  return null;
}

function paymentStatusLabel(status, fulfillmentStatus, plan = null) {
  if (plan === 'community' && status === 'approved' && fulfillmentStatus === 'completed') {
    return 'Pagamento confirmado — comunidade ativa';
  }
  if (plan === 'community' && status === 'processing') {
    return 'Pagamento em processamento — ativação comunitária';
  }
  if (status === 'approved' && fulfillmentStatus === 'awaiting_invite') {
    return 'Pagamento confirmado — aguardando link do grupo';
  }
  if (status === 'approved' && fulfillmentStatus === 'completed') {
    return 'Pagamento confirmado — Tico ativado no grupo';
  }
  return ({
    awaiting_payment: 'Aguardando pagamento',
    pending_review: 'Aguardando conferência manual',
    processing: 'Em processamento',
    approved: 'Aprovado',
    rejected: 'Recusado',
    cancelled: 'Cancelado pelo usuário',
  })[status] || status || 'Desconhecido';
}

function sendText(sock, jid, text, msg) {
  return sock.sendMessage(jid, { text }, msg ? { quoted: msg } : undefined);
}

const ORNAMENTO_PAGAMENTO = '⋆｡𖦹°⭒✦⭒°𖦹｡⋆';
const SEPARADOR_PAGAMENTO = '┋━━━━━━━━━━━━━━━━━━━━';

function formatarTituloPagamento(titulo) {
  return String(titulo || '')
    .replace(/[*_]/g, '')
    .replace(/\s+/gu, ' ')
    .trim()
    .toLocaleUpperCase('pt-BR');
}

/**
 * Formata cartões financeiros com cabeçalho compacto e secções simples.
 * Preserva códigos, valores, instruções e dados dos pedidos.
 */
function decorarMensagemPagamento(titulo, lines, { icon = '💳', subtitle = '' } = {}) {
  const content = Array.isArray(lines) ? lines : [String(lines ?? '')];
  const tituloLimpo = formatarTituloPagamento(titulo);
  const saida = [
    '┏━━ ' + ORNAMENTO_PAGAMENTO + ' ━━┓',
    '┋✦ ' + icon + ' ' + tituloLimpo + ' ✦',
  ];
  const subtituloLimpo = formatarTituloPagamento(subtitle);
  if (subtituloLimpo) saida.push('┋   ' + subtituloLimpo);
  saida.push('┗━━ ' + ORNAMENTO_PAGAMENTO + ' ━━┛');

  function adicionarSeparador() {
    if (saida[saida.length - 1] !== SEPARADOR_PAGAMENTO) {
      saida.push(SEPARADOR_PAGAMENTO);
    }
  }

  for (const valor of content) {
    const linha = String(valor ?? '').replace(/\s+$/u, '').trim();
    if (!linha) {
      adicionarSeparador();
      continue;
    }
    if (/^(?:━|═|─|—){5,}$/u.test(linha)) {
      adicionarSeparador();
      continue;
    }

    const semAsteriscos = linha.replace(/^\*|\*$/gu, '').trim();
    if (/^[!#./,+][\p{L}\p{N}_-]+(?:\s|$)/u.test(semAsteriscos)) {
      saida.push('┋⟡ ' + semAsteriscos);
      continue;
    }

    const secao = linha.match(/^(\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*)?\s*\*([^*]{3,})\*$/u);
    const nomeSecao = secao?.[2].trim() || '';
    const letrasSecao = nomeSecao.replace(/[^\p{L}\p{N}]/gu, '');
    const codigoPedido = /^TK-[A-Z0-9]+$/iu.test(nomeSecao);
    const tituloEmCaixaAlta = letrasSecao.length >= 3 &&
      letrasSecao === letrasSecao.toLocaleUpperCase('pt-BR');
    if (secao && !codigoPedido && tituloEmCaixaAlta) {
      adicionarSeparador();
      const emoji = secao[1] ? secao[1] + ' ' : '';
      const nome = nomeSecao.replace(/\s+/gu, ' ').trim();
      saida.push('┋✦ ' + emoji + nome);
      continue;
    }
    if (/^(?:\d+[.)])\s/u.test(linha)) {
      saida.push('┋ ' + linha);
      continue;
    }
    if (/^(?:▸|•|●)\s*/u.test(linha)) {
      saida.push('┋• ' + linha.replace(/^(?:▸|•|●)\s*/u, ''));
      continue;
    }
    if (/^(?:✅|⚠️|❌|⏳|⌛|🔒|ℹ️|➡️|📎)/u.test(linha)) {
      saida.push('┋' + linha);
      continue;
    }
    saida.push('┋• ' + linha);
  }

  while (saida[saida.length - 1] === SEPARADOR_PAGAMENTO) saida.pop();
  saida.push('┗━━ ' + ORNAMENTO_PAGAMENTO + ' ━━┛');
  return saida.join('\n');
}

function billingCard(title, lines, icon = '💳', options = {}) {
  return decorarMensagemPagamento(title, lines, { ...options, icon });
}

function sendBillingCard(sock, jid, title, lines, msg, icon = '💳', options = {}) {
  return sendText(sock, jid, billingCard(title, lines, icon, options), msg);
}

function sendAdminBillingCard(sock, jid, title, lines, msg, icon = '💳') {
  return sendBillingCard(sock, jid, title, lines, msg, icon);
}

function buildIncludedVipNotice(lines) {
  return [
    '┏━━ ' + ORNAMENTO_PAGAMENTO + ' ━━┓',
    '┋✦ 👑 ACESSO VIP ✦',
    '┗━━ ' + ORNAMENTO_PAGAMENTO + ' ━━┛',
    ...lines.map((line) => '┋' + String(line)),
    '┗━━ ' + ORNAMENTO_PAGAMENTO + ' ━━┛',
  ].join('\n');
}

function sendIncludedVipGroupNotice(sock, jid, msg, prefix, { paymentCancelled = false } = {}) {
  const lines = [
    '✅ Grupo incluído no Tico VIP permanente, sem mensalidade.',
    '✅ Acesso ativo, sem renovação ou vencimento.',
    paymentCancelled
      ? '✅ Cobrança pendente cancelada. Não abra outra solicitação.'
      : '✅ Não gere PIX nem abra outra solicitação.',
    '⚠️ PIX realizado ou cobrança em aberto? Consulte o responsável antes de pagar novamente.',
    'ℹ️ Benefícios e comandos: *' + prefix + 'menuvip*.',
  ];

  return sendText(sock, jid, buildIncludedVipNotice(lines), msg);
}

function plansResponse(prefix) {
  return [
    '┏━━ ⋆｡𖦹°⭒✦⭒°𖦹｡⋆ ━━┓',
    '┋✦ 💳 PLANOS DO TICO ✦',
    '┋   VALORES E CONTRATAÇÃO',
    '┗━━ ⋆｡𖦹°⭒✦⭒°𖦹｡⋆ ━━┛',
    '',
    '┋• Escolha o plano ideal para o seu grupo e aproveite os recursos do Tico!',
    '',
    '┋✦ 🚀 MAIS DE 600 COMANDOS',
    '┋• Jogos, figurinhas, downloads, relacionamentos, ferramentas administrativas, economia e muito mais.',
    '',
    '┋━━━━━━━━━━━━━━━━━━━━',
    '┋✦ 🟦 PLANO BÁSICO',
    '',
    '┋• VALOR: *R$ 4,99/mês por grupo.*',
    '',
    '┋• Acesso ao Tico e aos principais módulos e ferramentas.',
    '┋• Ideal para grupos que desejam aproveitar os recursos essenciais do bot.',
    '',
    '┋⟡ CONTRATAR: *' + prefix + 'pagamento basico*',
    '',
    '┋━━━━━━━━━━━━━━━━━━━━',
    '┋✦ 👑 TICO VIP',
    '',
    '┋• VALOR: *R$ 6,99/mês por grupo.*',
    '',
    '┋• Inclui todos os benefícios do Plano Básico.',
    '┋• Recebe as atualizações do Tico primeiro.',
    '┋• Suporte prioritário e configuração assistida.',
    '┋• Prioridade na fila de downloads do YouTube.',
    '┋• Backup automático diário, com até 5 cópias recentes.',
    '┋• Restauração de backups com cópia de segurança prévia.',
    '',
    '┋• Atendimento prioritário pelo comando:',
    '┋⟡ ' + prefix + 'suportevip <mensagem>',
    '',
    '┋• Gerenciamento de backups:',
    '┋⟡ ' + prefix + 'backupvip',
    '┋⟡ ' + prefix + 'restaurarvip',
    '',
    '┋• Consulte todos os benefícios e limites: *' + prefix + 'menuvip*.',
    '',
    '┋⟡ CONTRATAR: *' + prefix + 'pagamento vip*',
    '',
    '┋━━━━━━━━━━━━━━━━━━━━',
    '┋✦ 💎 TICO VIP COMUNIDADE',
    '┋🎄 PROMOÇÃO ESPECIAL DE NATAL',
    '',
    '┋• VALOR: *' + formatMoney(TICO_VIP_COMUNIDADE.amountCents) + '* (de ' + formatMoney(TICO_VIP_COMUNIDADE.originalAmountCents) + ').',
    '',
    '┋• Inclui todos os benefícios do Tico VIP tradicional.',
    '┋• Uma assinatura para até 2 grupos da mesma Comunidade do WhatsApp.',
    '┋• Uma transferência de grupo gratuita a cada 7 dias.',
    '┋• Número de WhatsApp dedicado, com nome e foto personalizados.',
    '┋• Mensagens automáticas programadas para os dias e horários escolhidos, com gerenciamento completo.',
    '',
    '┋• Consulte todos os benefícios e limites: *' + prefix + 'menuvip*.',
    '',
    '┋⟡ CONTRATAR: *' + prefix + 'pagamento comunidade*',
    '',
    '┋━━━━━━━━━━━━━━━━━━━━',
    '┋✦ 🔁 TRANSFERÊNCIA DE GRUPO',
    '',
    '┋• VALOR NORMAL: *R$ 1,99 por transferência.*',
    '┋• Cobrança única, não mensal, para assinaturas tradicionais.',
    '┋• Transfere uma assinatura mensal ativa para outro grupo.',
    '┋• Benefício Tico VIP Comunidade: uma substituição de grupo gratuita a cada 7 dias, dentro da mesma Comunidade do WhatsApp.',
    '┋• O vencimento original da assinatura é mantido.',
    '',
    '┋⟡ SOLICITAR:',
    '┋⟡ ' + prefix + 'transferirgrupo LINK_DO_NOVO_GRUPO',
    '',
    '┋━━━━━━━━━━━━━━━━━━━━',
    '┋✦ 📌 COMO CONTRATAR',
    '',
    '┋1. Escolha o Plano Básico, Tico VIP ou Tico VIP Comunidade.',
    '┋2. Envie o comando de contratação no privado.',
    '┋3. O Tico gera um código e envia a chave PIX.',
    '┋4. Realize o pagamento e envie *' + prefix + 'paguei CODIGO*.',
    '┋5. O responsável confere o pagamento e informa a aprovação.',
    '┋6. No Tico VIP Comunidade, a aprovação registra a assinatura. A instância dedicada só é iniciada depois que o número adquirido for cadastrado.',
    '',
    '┋━━━━━━━━━━━━━━━━━━━━',
    '┋✦ 🎁 DESCONTOS POR PAGAMENTO ANTECIPADO',
    '┋• 1 mês: sem desconto.',
    '┋• 2 meses: 10% de desconto.',
    '┋• 3 meses: 15% de desconto.',
    '┋• 4 meses: 20% de desconto.',
    '┋• 5 meses: 25% de desconto.',
    '┋• 6 meses ou mais: 30% de desconto.',
    '┋• Exemplo de contratação: *' + prefix + 'pagamento vip 2m*.',
    '┋• A mesma tabela vale para Básico, Tico VIP, Comunidade e renovações.',
    '',
    '┋━━━━━━━━━━━━━━━━━━━━',
    '┋✦ 📅 RENOVAÇÃO E CONSULTA',
    '',
    '┋• Renove qualquer plano com *' + prefix + 'renovar* — 1 mês (30 dias).',
    '┋• Escolha 2 meses: *' + prefix + 'renovar 60d* ou *' + prefix + 'renovar 2m*.',
    '┋• Escolha 3 meses: *' + prefix + 'renovar 90d* ou *' + prefix + 'renovar 3m*.',
    '┋• Também é possível renovar por 5 meses (*' + prefix + 'renovar 5m*) ou 1 ano (*' + prefix + 'renovar 1a*).',
    '┋• Desconto antecipado: 10% (2 meses), 15% (3), 20% (4), 25% (5) e 30% (6 ou mais).',
    '┋• Se possuir mais de uma assinatura, informe o ID após a duração. Exemplo: *' + prefix + 'renovar 2m ID_DA_ASSINATURA*.',
    '┋• Em dias, só são aceitos múltiplos de 30 (30d, 60d, 90d...).',
    '┋• Consulte seus grupos, planos e vencimentos:',
    '┋⟡ ' + prefix + 'minhamensalidade',
    '',
    '┋• Consulte o andamento de um pedido:',
    '┋⟡ ' + prefix + 'statuspagamento CODIGO',
    '',
    '┋━━━━━━━━━━━━━━━━━━━━',
    '┋✦ ⚠️ POLÍTICA DE ESTORNO',
    '',
    '┋• Após a realização do pagamento, não fazemos estornos nem devoluções de valores.',
    '',
    '┗━━ ⋆｡𖦹°⭒✦⭒°𖦹｡⋆ ━━┛',
  ].join('\n');
}

function inviteResponse(prefix) {
  // O recebimento de convite apresenta exatamente o mesmo menu do comando /planos.
  return plansResponse(prefix);
}

async function handleInviteMessage(sock, msg, jid, caption, identity, models, prefix, messageContent) {
  const invite = extractGroupInviteDetails(caption, messageContent);
  if (!invite || !identity.ownerJid) return false;

  // A contratação deve continuar normalmente mesmo que o cartão nativo já
  // esteja expirado. A validade é guardada e só é avisada após a confirmação
  // manual do pagamento, quando o Tico realmente precisar entrar no grupo.
  let groupName = invite.groupName;
  let groupId = invite.groupId;
  if (!invite.expired && typeof sock.groupGetInviteInfo === 'function') {
    try {
      const info = await sock.groupGetInviteInfo(invite.inviteCode);
      groupName = info?.subject || info?.name || groupName;
      const resolvedGroupId = info?.id || info?.jid;
      if (typeof resolvedGroupId === 'string' && resolvedGroupId.endsWith('@g.us')) {
        groupId = resolvedGroupId;
      }
    } catch {
      // O convite textual pode ser registrado mesmo quando a consulta de metadados
      // falha temporariamente; a aceitação será confirmada no fluxo de aprovação.
    }
  }

  const { inviteCode, inviteLink } = invite;
  if (groupId && isIncludedVipGroup(groupId)) {
    let pendingPayment = null;
    if (models.Payment && typeof models.Payment.findOne === 'function') {
      const query = models.Payment.findOne({
        ...getOwnerQuery(identity),
        kind: 'new',
        plan: { $in: ['basic', 'support'] },
        status: { $in: ['awaiting_payment', 'pending_review', 'processing', 'approved'] },
      });
      pendingPayment = query && typeof query.sort === 'function'
        ? await query.sort({ createdAt: -1 })
        : await query;
    }

    const paymentStillNeedsInvite = pendingPayment && (
      pendingPayment.status === 'pending_review' ||
      pendingPayment.status === 'processing' ||
      (pendingPayment.status === 'approved' && pendingPayment.fulfillmentStatus === 'awaiting_invite')
    );

    // Se não existe pagamento em análise/aguardando convite, evita gerar
    // cobrança para um grupo que já possui acesso VIP permanente incluído.
    if (!paymentStillNeedsInvite) {
      if (pendingPayment?.status === 'awaiting_payment' && models.Payment.findOneAndUpdate) {
        await models.Payment.findOneAndUpdate(
          { _id: pendingPayment._id, status: 'awaiting_payment' },
          { $set: {
            status: 'cancelled',
            cancelledAt: new Date(),
            rejectionReason: 'Grupo com Tico VIP permanente incluído; cobrança dispensada.',
          } },
          { returnDocument: 'after' }
        );
      }
      await sendIncludedVipGroupNotice(sock, jid, msg, prefix, {
        paymentCancelled: pendingPayment?.status === 'awaiting_payment',
      });
      return true;
    }
  }

  await models.InviteIntent.findOneAndUpdate(
    {
      $or: [
        { ownerJid: { $in: identity.aliases } },
        { ownerAliases: { $in: identity.aliases } },
      ],
    },
    { $set: {
      ownerJid: identity.ownerJid,
      ownerAliases: identity.aliases,
      ownerPhone: identity.phone,
      ownerName: msg.pushName || 'Usuário',
      inviteCode,
      inviteLink,
      inviteExpiresAt: invite.expiresAt,
      groupId,
      groupName,
      expiresAt: new Date(Date.now() + INVITE_INTENT_TTL_MS),
      consumedAt: null,
    } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );

  if (models.Payment && typeof models.Payment.findOne === 'function' &&
      typeof models.Payment.findOneAndUpdate === 'function') {
    const pendingQuery = models.Payment.findOne({
      ...getOwnerQuery(identity),
      kind: 'new',
      plan: { $in: ['basic', 'support'] },
      status: { $in: ['awaiting_payment', 'pending_review'] },
    });
    // Caso existam várias solicitações abertas, associe o convite à mais recente.
    const paymentAwaitingReview = pendingQuery && typeof pendingQuery.sort === 'function'
      ? await pendingQuery.sort({ createdAt: -1 })
      : await pendingQuery;

    if (paymentAwaitingReview) {
      const attached = await models.Payment.findOneAndUpdate(
        {
          _id: paymentAwaitingReview._id,
          kind: 'new',
          plan: { $in: ['basic', 'support'] },
          status: { $in: ['awaiting_payment', 'pending_review'] },
        },
        { $set: { inviteCode, inviteLink, inviteExpiresAt: invite.expiresAt, groupId, groupName } },
        { returnDocument: 'after' }
      );
      if (attached) {
        if (models.InviteIntent?.updateOne) {
          await models.InviteIntent.updateOne(
            { ownerJid: identity.ownerJid },
            { $set: { consumedAt: new Date(), groupId, groupName } }
          );
        }
        await sendBillingCard(sock, jid, 'CONVITE VINCULADO À SOLICITAÇÃO', [
          '✅ Link do grupo registrado na solicitação *' + attached.requestId + '*.',
          '',
          'Assim que o responsável confirmar seu pagamento, o Tico entrará automaticamente nesse grupo.',
        ], msg, '📎');
        return true;
      }
    }
  }

  const activated = await fulfillAwaitingInvite(sock, msg, jid, identity, models, {
    inviteCode,
    inviteLink,
    expiresAt: invite.expiresAt,
    expired: invite.expired,
    groupId,
    groupName,
  });
  if (activated) return true;

  await sendText(sock, jid, inviteResponse(prefix), msg);
  return true;
}

async function findInviteIntent(InviteIntent, identity) {
  return InviteIntent.findOne({
    $or: [
      { ownerJid: { $in: identity.aliases } },
      { ownerAliases: { $in: identity.aliases } },
    ],
    consumedAt: null,
    expiresAt: { $gt: new Date() },
  });
}

async function findOwnerSubscriptions(Subscription, identity) {
  if (!identity.ownerJid) return [];
  const result = await Subscription.find({ ...getOwnerQuery(identity), status: { $in: ['active', 'expired'] } });
  return Array.isArray(result) ? result : [];
}

async function fulfillAwaitingInvite(sock, msg, jid, identity, models, invite) {
  if (!models.Payment || typeof models.Payment.findOne !== 'function') return false;

  const pendingFilter = {
    ...getOwnerQuery(identity),
    status: 'approved',
    fulfillmentStatus: 'awaiting_invite',
    plan: { $in: ['basic', 'support'] },
  };
  let pending = await models.Payment.findOne({ ...pendingFilter, kind: 'new' });
  if (!pending && invite.groupId) {
    pending = await models.Payment.findOne({
      ...pendingFilter,
      kind: 'renewal',
      groupId: invite.groupId,
    });
  }
  if (!pending) return false;

  // Só avisa sobre expiração depois que o pagamento foi aprovado manualmente.
  // Antes disso, a validade permanece guardada para a conferência posterior.
  if (invite.expired || isInviteExpirationPast(invite.expiresAt)) {
    await sendExpiredInviteNotice(sock, jid, pending.requestId, msg);
    return true;
  }

  const payment = await models.Payment.findOneAndUpdate(
    { _id: pending._id, status: 'approved', fulfillmentStatus: 'awaiting_invite' },
    { $set: { fulfillmentStatus: 'processing' } },
    { returnDocument: 'after' }
  );
  if (!payment) {
    await sendBillingCard(sock, jid, 'ATIVAÇÃO EM ANDAMENTO', [
      'Seu pagamento já está confirmado e o Tico está processando a entrada no grupo.',
      'Aguarde alguns instantes.',
    ], msg, '⏳');
    return true;
  }

  let joinedGroupId = null;
  try {
    let groupId = invite.groupId || null;
    let groupName = invite.groupName || null;

    if (!groupId && typeof sock.groupGetInviteInfo === 'function') {
      try {
        const info = await sock.groupGetInviteInfo(invite.inviteCode);
        groupId = info?.id || info?.jid || null;
        groupName = info?.subject || info?.name || groupName;
      } catch {}
    }

    const now = new Date();
    if (payment.groupId && payment.groupId !== groupId) {
      throw new Error('O convite enviado não corresponde ao grupo da assinatura que aguarda reativação.');
    }
    let existing = groupId ? await models.Subscription.findOne({ groupId }) : null;
    if (existing && existing.ownerJid !== payment.ownerJid) {
      throw new Error('Esse grupo já está vinculado a outra assinatura.');
    }

    let alreadyJoined = false;
    if (groupId && typeof sock.groupFetchAllParticipating === 'function') {
      try {
        const groups = await sock.groupFetchAllParticipating();
        alreadyJoined = Boolean(groups?.[groupId]);
      } catch {}
    }

    if (!alreadyJoined) {
      const joined = await sock.groupAcceptInvite(invite.inviteCode);
      if (typeof joined === 'string' && joined.endsWith('@g.us')) groupId = joined;
      else if (joined?.id?.endsWith('@g.us')) groupId = joined.id;
      joinedGroupId = groupId;
    }
    if (!groupId || !groupId.endsWith('@g.us')) {
      throw new Error('O WhatsApp não retornou o identificador do grupo após aceitar o convite.');
    }

    if (!existing || existing.groupId !== groupId) {
      existing = await models.Subscription.findOne({ groupId });
    }
    if (existing && existing.ownerJid !== payment.ownerJid) {
      throw new Error('Esse grupo já está vinculado a outra assinatura.');
    }

    const alreadyRegisteredForPayment = existing?.lastPaymentRequestId === payment.requestId;
    const baseDate = existing && new Date(existing.expiresAt) > now ? existing.expiresAt : now;
    const subscriptionValues = {
      groupId,
      groupName: groupName || existing?.groupName || null,
      ownerJid: payment.ownerJid,
      ownerAliases: payment.ownerAliases || [],
      ownerPhone: payment.ownerPhone,
      ownerName: payment.ownerName,
      plan: payment.plan,
      amountCents: PLANS[payment.plan].amountCents,
      status: 'active',
      startedAt: existing?.startedAt || now,
      expiresAt: alreadyRegisteredForPayment
        ? existing.expiresAt
        : addCalendarMonths(baseDate, payment.durationMonths || 1),
      reminderForExpiry: null,
      lastPaymentRequestId: payment.requestId,
    };

    const subscription = alreadyRegisteredForPayment
      ? existing
      : existing
        ? await models.Subscription.findOneAndUpdate(
          { groupId, ownerJid: payment.ownerJid },
          { $set: subscriptionValues },
          { returnDocument: 'after' }
        )
        : await models.Subscription.create(subscriptionValues);
    if (!subscription) throw new Error('Não consegui registrar a assinatura do grupo.');
    invalidateVipSubscriptionCache(groupId);
    invalidateGroupAccessCache(groupId);

    if (models.InviteIntent?.updateOne) {
      await models.InviteIntent.updateOne(
        { ownerJid: identity.ownerJid },
        { $set: { consumedAt: now, groupId, groupName } }
      );
    }

    const completed = await models.Payment.findOneAndUpdate(
      { _id: payment._id, status: 'approved', fulfillmentStatus: 'processing' },
      { $set: {
        fulfillmentStatus: 'completed',
        groupId,
        inviteCode: invite.inviteCode,
        inviteLink: invite.inviteLink,
        inviteExpiresAt: invite.expiresAt || null,
      } },
      { returnDocument: 'after' }
    );
    if (!completed) throw new Error('Não consegui marcar a ativação do grupo como concluída.');

    joinedGroupId = null;
    await sock.sendMessage(payment.ownerJid, {
      text: billingCard('PAGAMENTO CONFIRMADO E TICO ADICIONADO', [
        '✅ A solicitação *' + payment.requestId + '* foi aprovada.',
        '',
        '👥 Grupo: *' + (groupName || groupId) + '*',
        '📦 Plano: *' + PLANS[payment.plan].label + '*',
        '📆 Período contratado: *' + formatMonthDuration(payment.durationMonths) + '*.',
        '📅 Vencimento: *' + new Date(subscription.expiresAt).toLocaleDateString('pt-BR', { timeZone: TZ }) + '*',
        '',
        'O Tico já entrou no grupo e está pronto para uso.',
        'Obrigado por escolher o Tico Bot! ❤️',
      ], '✅'),
    }).catch(() => {});
    return true;
  } catch (error) {
    if (joinedGroupId && typeof sock.groupLeave === 'function') {
      await sock.groupLeave(joinedGroupId).catch(leaveError => {
        console.error('[cobranca] Não foi possível sair do grupo após falha na ativação:', leaveError.message);
      });
    }
    await models.Payment.updateOne(
      { _id: payment._id, status: 'approved', fulfillmentStatus: 'processing' },
      { $set: { fulfillmentStatus: 'awaiting_invite' } }
    );
    if (isInviteExpirationPast(invite.expiresAt)) {
      await sendExpiredInviteNotice(sock, jid, payment.requestId, msg);
      return true;
    }
    console.error('[cobranca] Falha ao adicionar o Tico após receber o convite:', error);
    await sendBillingCard(sock, jid, 'NÃO FOI POSSÍVEL ENTRAR NO GRUPO', [
      '⚠️ Recebi o convite, mas não consegui adicionar o Tico.',
      'Motivo: ' + error.message,
      '',
      'Envie um link de convite atualizado ou fale com o responsável.',
      'Seu pagamento continua confirmado.',
    ], msg, '⚠️');
    return true;
  }
}

async function createPayment(sock, msg, jid, identity, models, values, prefix) {
  const config = PLANS[values.plan];
  const durationMonths = config.monthly
    ? (values.durationMonths ?? config.durationMonths ?? 1)
    : null;
  const pricing = config.monthly
    ? calculatePackagePrice(config.amountCents, durationMonths)
    : null;
  const amountCents = values.amountCents ?? pricing?.amountCents ?? config.amountCents;
  const baseAmountCents = values.baseAmountCents ?? pricing?.baseAmountCents ?? null;
  const discountPercent = values.discountPercent ?? pricing?.discountPercent ?? 0;
  const discountAmountCents = values.discountAmountCents ?? pricing?.discountAmountCents ?? 0;
  const isFreeTransfer = values.freeTransfer === true;
  const pix = isFreeTransfer ? { key: null } : getConfiguredPixKey(values.plan);
  if (!isFreeTransfer && !pix.key) {
    await sendBillingCard(sock, jid, 'PIX INDISPONÍVEL', [
      'Não foi possível identificar a chave Pix para esta solicitação.',
      'Confira o plano escolhido e fale com o responsável.',
    ], msg, '⚠️');
    return false;
  }

  const requestId = values.requestId || newRequestId();
  await models.Payment.create({
    requestId,
    ownerJid: identity.ownerJid,
    ownerAliases: identity.aliases,
    ownerPhone: identity.phone,
    ownerName: msg.pushName || 'Usuário',
    kind: values.kind,
    plan: values.plan,
    amountCents,
    baseAmountCents,
    discountPercent,
    discountAmountCents,
    originalAmountCents: values.originalAmountCents ?? (
      values.plan === 'community'
        ? config.originalAmountCents * durationMonths
        : config.originalAmountCents ?? null
    ),
    durationMonths,
    freeTransfer: isFreeTransfer,
    freeTransferCommunityId: values.freeTransferCommunityId || null,
    campaign: values.campaign ?? config.campaign ?? null,
    communityId: values.communityId || null,
    instanceId: values.instanceId || null,
    status: isFreeTransfer ? 'pending_review' : 'awaiting_payment',
    paymentReportedAt: isFreeTransfer ? new Date() : null,
    groupId: values.groupId || null,
    inviteCode: values.inviteCode || null,
    inviteLink: values.inviteLink || null,
    inviteExpiresAt: values.inviteExpiresAt || null,
  });

  if (isFreeTransfer) {
    const details = [
      '🆓 *BENEFÍCIO TICO VIP COMUNIDADE*',
      'Você ganhou uma transferência de grupo gratuita, dentro do limite de uma a cada 7 dias.',
      'Origem: *' + values.groupId + '*.',
      'Destino: *' + values.inviteLink + '*.',
      '',
      'O pedido *' + requestId + '* foi enviado para conferência administrativa.',
      'Não faça PIX e não envie comprovante. A transferência será concluída após a aprovação.',
    ];
    try {
      await sendBillingCard(sock, jid, 'TRANSFERÊNCIA GRATUITA SOLICITADA', details, msg, '🎁');
    } catch (error) {
      console.error('[cobranca] Não foi possível enviar a confirmação da transferência gratuita ao cliente:', error.message);
    }
    await sock.sendMessage(ADMIN_JID, {
      text: billingCard('TRANSFERÊNCIA GRATUITA — AGUARDANDO APROVAÇÃO', [
        '🧾 Solicitação: *' + requestId + '*',
        '👤 Cliente: *' + (msg.pushName || identity.ownerJid) + '*',
        '📱 Remetente: ' + identity.ownerJid,
        '🆔 Comunidade: *' + values.freeTransferCommunityId + '*',
        '👥 Origem: ' + values.groupId,
        '🔗 Destino: ' + values.inviteLink,
        '💰 Valor: *GRATUITO — benefício semanal*',
        '',
        'Aprovar: */confirmarpagamento ' + requestId + '*',
        'Recusar: */recusarpagamento ' + requestId + '*',
      ], '🎁', { admin: true }),
    }).catch(error => console.error('[cobranca] Não foi possível notificar a transferência gratuita:', error.message));
    return true;
  }

  const pricingLines = config.monthly ? [
    'Período contratado: *' + formatMonthDuration(durationMonths) + '*.',
    ...(values.plan === 'community' ? [
      'Preço de referência: ' + formatMoney(
        (values.originalAmountCents ?? config.originalAmountCents * durationMonths)
      ) + '.',
      'Subtotal com a promoção mensal vigente: *' + formatMoney(baseAmountCents) + '*.',
    ] : [
      'Subtotal sem desconto: *' + formatMoney(baseAmountCents) + '*.',
    ]),
    ...(discountPercent > 0 ? [
      '🎁 *Você ganhou ' + discountPercent + '% de desconto por antecipar o pagamento!*',
      'Economia efetiva: *' + formatMoney(discountAmountCents) + '*.',
    ] : [
      'Pagamento mensal sem desconto por período.',
    ]),
    'TOTAL A PAGAR: *' + formatMoney(amountCents) + '*.',
  ] : [];

  const paymentLines = [
    '📦 *PLANO E VALOR*',
    'Plano: *' + config.label + '*',
    ...(values.plan === 'community' ? [
      '⭐ *PLANO RECOMENDADO*',
      '🎄 *PROMOÇÃO ESPECIAL DE NATAL*',
      'Mensalidade promocional: *' + formatMoney(config.amountCents) + '* (de ' + formatMoney(config.originalAmountCents) + ').',
      ...pricingLines,
      'Comunidade: *' + values.communityId + '*',
    ] : config.monthly ? [
      ...(values.kind === 'renewal' ? ['Tipo: *Renovação de assinatura*'] : []),
      ...pricingLines,
    ] : [
      'Total: *' + formatMoney(amountCents) + '* — pagamento único.',
    ]),
    '',
    '📲 *CHAVE PIX — ALEATÓRIA*',
    'Tipo de chave: *Aleatória*',
    'Chave: *' + PIX_KEY_DISPLAY + '*',
    'A chave também será enviada em uma mensagem separada para facilitar a cópia.',
    'Antes de confirmar, confira o destinatário e o valor no aplicativo do seu banco.',
    '',
    '✅ *APÓS O PAGAMENTO*',
    'Envie nesta conversa:',
    '*' + prefix + 'paguei ' + requestId + '*',
    'Esse comando apenas encaminha o pedido para conferência; não aprova o pagamento automaticamente.',
    '',
    '⏳ *ANÁLISE E LIBERAÇÃO*',
    'O acesso será liberado após o responsável confirmar o recebimento do PIX e aprovar o pedido.',
    '',
    '🛑 *CANCELAR PEDIDO*',
    'Para cancelar enquanto ainda aguarda pagamento:',
    '*' + prefix + 'cancelarpagamento ' + requestId + '*',
    'Se já realizou o PIX, não use o cancelamento. Fale com o responsável para conferência.',
  ];
  if (values.plan === 'community') {
    paymentLines.push(
      '',
      '📌 *PRÓXIMAS ETAPAS*',
      'Depois da aprovação, o Tico criará a assinatura comunitária e iniciará o processo do número dedicado.',
      'O ID da comunidade é necessário para futuras renovações.',
      'O vínculo dos grupos será realizado pelos comandos de gestão da comunidade.'
    );
  } else if (values.inviteCode) {
    paymentLines.push('', '📎 *CONVITE DO GRUPO*', '✅ O convite já está vinculado a este pedido.');
  } else if (values.kind !== 'transfer') {
    paymentLines.push(
      '',
      '📎 *CONVITE DO GRUPO*',
      'Ainda não enviou o convite? Depois que o pagamento for confirmado, envie o link atualizado do grupo nesta conversa privada para concluirmos a entrada.'
    );
  }
  // Envia a chave Pix isolada para facilitar a cópia no aplicativo do banco.
  await sendText(sock, jid, billingCard('SOLICITAÇÃO DE PAGAMENTO', paymentLines, '💳'), msg);
  // O identificador fica isolado para facilitar a cópia e o uso nos comandos.
  await sendText(sock, jid, requestId, msg);
  try {
    await sendText(sock, jid, pix.key, msg);
  } catch (error) {
    console.warn('[cobranca] Não foi possível enviar a chave Pix separada:', error.message);
  }
  return true;
}

async function handleRenewal(sock, msg, jid, identity, models, command, communityRuntimeOverride = null) {
  const parsed = parseRenewalArguments(command.args);
  if (parsed.valid && parsed.subscriptionId && isIncludedVipGroup(parsed.subscriptionId)) {
    await sendIncludedVipGroupNotice(sock, jid, msg, command.prefix);
    return;
  }
  if (!parsed.valid) {
    await sendBillingCard(sock, jid, 'DURAÇÃO DE RENOVAÇÃO INVÁLIDA', [
      'Use somente meses inteiros:',
      '• *' + command.prefix + 'renovar* — 1 mês (30 dias)',
      '• *' + command.prefix + 'renovar 60d* ou *' + command.prefix + 'renovar 2m* — 2 meses',
      '• *' + command.prefix + 'renovar 90d* ou *' + command.prefix + 'renovar 3m* — 3 meses',
      '• *' + command.prefix + 'renovar 5m* — 5 meses',
      '• *' + command.prefix + 'renovar 1a* — 1 ano',
      '',
      'Dias precisam ser múltiplos de 30. Exemplo inválido: *36d*.',
      'Para escolher uma assinatura específica, informe também o ID dela.',
    ], msg, '⚠️');
    return;
  }

  const now = new Date();
  const groupSubscriptions = await findOwnerSubscriptions(models.Subscription, identity);
  let communitySubscriptions = [];
  if (isCommunityDatabaseConfigured(communityRuntimeOverride)) {
    try {
      communitySubscriptions = await getCommunityRuntime(communityRuntimeOverride)
        .listCommunitySubscriptionsForOwner(identity);
    } catch (error) {
      console.error('[Tico VIP Comunidade] Falha ao consultar assinaturas para renovação:', error.message);
      await sendBillingCard(sock, jid, 'RENOVAÇÃO INDISPONÍVEL', [
        'Não consegui consultar suas assinaturas comunitárias neste momento.',
        'Tente novamente mais tarde ou fale com o suporte do Tico.',
      ], msg, '⚠️');
      return;
    }
  }

  const candidates = [
    ...groupSubscriptions
      .filter(item => item?.groupId && ['active', 'expired'].includes(item.status))
      .map(item => ({ type: 'group', id: item.groupId, plan: item.plan, subscription: item })),
    ...communitySubscriptions
      .filter(item => item?.communityId && ['active', 'expired', 'suspended', 'cancelled'].includes(item.status))
      .map(item => ({ type: 'community', id: item.communityId, plan: 'community', subscription: item })),
  ];

  let selected = null;
  if (parsed.subscriptionId) {
    selected = candidates.find(item => item.id === parsed.subscriptionId) || null;
    if (!selected) {
      await sendBillingCard(sock, jid, 'ASSINATURA NÃO ENCONTRADA', [
        'Não encontrei uma assinatura vinculada à sua identidade com esse ID.',
        'Consulte *' + command.prefix + 'minhamensalidade* e confira o identificador.',
      ], msg, '⚠️');
      return;
    }
  } else if (candidates.length === 1) {
    selected = candidates[0];
  } else if (candidates.length > 1) {
    const lines = [
      'Encontrei mais de uma assinatura vinculada a você.',
      'Informe o ID da assinatura que deseja renovar.',
      '',
    ];
    for (const item of candidates) {
      const title = item.type === 'community' ? 'Tico VIP Comunidade' : PLANS[item.plan]?.label || item.plan;
      lines.push('• *' + title + '*', 'ID: ' + item.id, '');
    }
    lines.push(
      'Exemplo: *' + command.prefix + 'renovar 2m ID_DA_ASSINATURA*.',
      'Também é possível informar o ID antes da duração.'
    );
    await sendBillingCard(sock, jid, 'ESCOLHA A ASSINATURA', lines, msg, '📌');
    return;
  }

  if (!selected) {
    await sendBillingCard(sock, jid, 'NENHUMA ASSINATURA ENCONTRADA', [
      'Não encontrei planos Básico, Tico VIP ou Tico VIP Comunidade vinculados à sua identidade.',
      'Para contratar pela primeira vez, consulte *' + command.prefix + 'planos*.',
    ], msg, 'ℹ️');
    return;
  }

  const durationMonths = parsed.months;
  const plan = selected.plan;
  const planConfig = PLANS[plan];
  if (!planConfig?.monthly) {
    await sendBillingCard(sock, jid, 'PLANO NÃO RENOVÁVEL', [
      'Este serviço não possui renovação mensal.',
    ], msg, '⚠️');
    return;
  }

  let pricing;
  let originalAmountCents = null;
  try {
    pricing = calculatePackagePrice(planConfig.amountCents, durationMonths);
    if (plan === 'community') {
      originalAmountCents = planConfig.originalAmountCents * durationMonths;
      if (!Number.isSafeInteger(originalAmountCents)) throw new RangeError('O valor de referência ultrapassa o limite permitido.');
    }
  } catch (error) {
    await sendBillingCard(sock, jid, 'DURAÇÃO FORA DO LIMITE', [
      'A duração escolhida ultrapassa o limite de cálculo do sistema.',
      'Escolha um período menor e tente novamente.',
    ], msg, '⚠️');
    return;
  }
  const pendingStatuses = ['awaiting_payment', 'pending_review', 'processing'];

  if (selected.type === 'community') {
    const community = selected.subscription;
    if (['suspended', 'cancelled'].includes(community.status)) {
      await sendBillingCard(sock, jid, 'RENOVAÇÃO INDISPONÍVEL', [
        'Esta comunidade está suspensa ou cancelada.',
        'Fale com o responsável pelo Tico antes de solicitar uma nova cobrança.',
      ], msg, '⚠️');
      return;
    }

    const pending = await models.Payment.findOne({
      communityId: community.communityId,
      kind: 'community',
      $or: [
        { status: { $in: pendingStatuses } },
        { status: 'approved', fulfillmentStatus: { $in: ['processing', 'awaiting_invite'] } },
      ],
    });
    if (pending) {
      await sendBillingCard(sock, jid, 'RENOVAÇÃO JÁ SOLICITADA', [
        'Já existe uma solicitação *' + pending.requestId + '* para esta comunidade.',
        'Status: *' + paymentStatusLabel(pending.status, pending.fulfillmentStatus, 'community') + '*.',
        'Acompanhe com *' + command.prefix + 'statuspagamento ' + pending.requestId + '*.',
        'Não gere outro PIX enquanto este pedido estiver em andamento.',
      ], msg, '⏳');
      return;
    }

    await createPayment(sock, msg, jid, identity, models, {
      kind: 'community',
      plan: 'community',
      communityId: community.communityId,
      instanceId: community.instanceId,
      durationMonths,
      amountCents: pricing.amountCents,
      baseAmountCents: pricing.baseAmountCents,
      discountPercent: pricing.discountPercent,
      discountAmountCents: pricing.discountAmountCents,
      originalAmountCents,
      campaign: TICO_VIP_COMUNIDADE.campaign.code,
    }, command.prefix);
    return;
  }

  const subscription = selected.subscription;
  const isCurrent = subscription.status === 'active' && new Date(subscription.expiresAt) > now;
  const pending = await models.Payment.findOne({
    groupId: subscription.groupId,
    kind: { $in: ['new', 'renewal'] },
    $or: [
      { status: { $in: pendingStatuses } },
      { status: 'approved', fulfillmentStatus: { $in: ['processing', 'awaiting_invite'] } },
    ],
  });
  if (pending) {
    await sendBillingCard(sock, jid, 'RENOVAÇÃO JÁ SOLICITADA', [
      'Já existe uma solicitação *' + pending.requestId + '* para este grupo.',
      'Acompanhe com *' + command.prefix + 'statuspagamento ' + pending.requestId + '*.',
      'Não gere outro PIX enquanto este pedido estiver em andamento.',
    ], msg, '⏳');
    return;
  }

  if (isCurrent) {
    await createPayment(sock, msg, jid, identity, models, {
      kind: 'renewal',
      plan,
      groupId: subscription.groupId,
      durationMonths,
      amountCents: pricing.amountCents,
      baseAmountCents: pricing.baseAmountCents,
      discountPercent: pricing.discountPercent,
      discountAmountCents: pricing.discountAmountCents,
    }, command.prefix);
    return;
  }

  const invite = await findInviteIntent(models.InviteIntent, identity);
  if (!invite || invite.groupId !== subscription.groupId || !invite.inviteCode) {
    await sendBillingCard(sock, jid, 'CONVITE NECESSÁRIO PARA REATIVAR', [
      'A assinatura deste grupo já venceu e o Tico pode ter saído dele.',
      'Envie um convite atualizado do grupo nesta conversa privada.',
      'Depois, solicite a renovação com *' + command.prefix + 'renovar ' + durationMonths + 'm ' + subscription.groupId + '*.',
      'O mesmo comando também aceita durações em dias múltiplos de 30.',
    ], msg, '📎');
    return;
  }
  if (isInviteExpirationPast(invite.inviteExpiresAt, now)) {
    await sendBillingCard(sock, jid, 'CONVITE EXPIRADO', [
      'O convite salvo para este grupo já expirou.',
      'Envie um novo link de convite do WhatsApp nesta conversa privada e depois solicite a renovação novamente.',
    ], msg, '⚠️');
    return;
  }

  const created = await createPayment(sock, msg, jid, identity, models, {
    kind: 'new',
    plan,
    durationMonths,
    amountCents: pricing.amountCents,
    baseAmountCents: pricing.baseAmountCents,
    discountPercent: pricing.discountPercent,
    discountAmountCents: pricing.discountAmountCents,
    inviteCode: invite.inviteCode,
    inviteLink: invite.inviteLink,
    inviteExpiresAt: invite.inviteExpiresAt || null,
    groupId: subscription.groupId,
  }, command.prefix);
  if (created) {
    await models.InviteIntent.updateOne(
      { _id: invite._id },
      { $set: { consumedAt: new Date() } }
    );
  }
}

async function handlePaymentChoice(sock, msg, jid, identity, models, command, communityRuntimeOverride = null) {
  const plan = planFromInput(command.args[0]);
  if (plan === 'community') {
    const requested = parseRenewalArguments(command.args.slice(1));
    if (!requested.valid) {
      await sendBillingCard(sock, jid, 'DURAÇÃO INVÁLIDA', [
        'Informe uma duração válida para a nova contratação.',
        'Exemplos: *' + command.prefix + 'pagamento comunidade 2m*, *3m*, *5m* ou *1a*.',
        'Dias precisam ser múltiplos de 30.',
      ], msg, '⚠️');
      return;
    }
    if (requested.subscriptionId) {
      await sendBillingCard(sock, jid, 'USE O COMANDO DE RENOVAÇÃO', [
        'O comando de pagamento é utilizado somente para novas contratações.',
        'Para renovar a comunidade *' + requested.subscriptionId + '*, use:',
        '*' + command.prefix + 'renovar ' + requested.months + 'm ' + requested.subscriptionId + '*.',
      ], msg, '🔁');
      return;
    }
    const durationMonths = requested.months;
    const pricing = calculatePackagePrice(TICO_VIP_COMUNIDADE.amountCents, durationMonths);
    const originalAmountCents = TICO_VIP_COMUNIDADE.originalAmountCents * durationMonths;
    if (!Number.isSafeInteger(originalAmountCents)) {
      await sendBillingCard(sock, jid, 'DURAÇÃO FORA DO LIMITE', [
        'Escolha um período menor para esta contratação.',
      ], msg, '⚠️');
      return;
    }

    const communityRuntime = getCommunityRuntime(communityRuntimeOverride);
    let ownedCommunities = [];
    try {
      ownedCommunities = await communityRuntime.listCommunitySubscriptionsForOwner(identity);
    } catch (error) {
      console.error('[Tico VIP Comunidade] Falha ao consultar contratação existente:', error.message);
      await sendBillingCard(sock, jid, 'CONTRATAÇÃO INDISPONÍVEL', [
        'Não consegui consultar suas assinaturas comunitárias neste momento.',
        'Tente novamente mais tarde para evitar a criação de uma assinatura duplicada.',
      ], msg, '⚠️');
      return;
    }

    if (ownedCommunities.length) {
      const lines = [
        'Já encontrei uma assinatura comunitária vinculada à sua identidade.',
      ];
      for (const community of ownedCommunities) {
        lines.push('', '• *' + community.communityId + '*');
        if (['active', 'expired'].includes(community.status)) {
          lines.push('Renove com: *' + command.prefix + 'renovar ' + community.communityId + '*.');
        } else {
          lines.push('Situação: *' + community.status + '*. Fale com o suporte antes de contratar outra assinatura.');
        }
      }
      lines.push('', 'A contratação cria uma nova comunidade; para estender uma existente, use *' + command.prefix + 'renovar*.');
      await sendBillingCard(sock, jid, 'ASSINATURA COMUNITÁRIA ENCONTRADA', lines, msg, '💎');
      return;
    }

    const communityId = 'COM-' + crypto.randomBytes(4).toString('hex').toUpperCase();
    const instanceId = 'community-' + communityId.slice(4).toLowerCase();
    const pending = await models.Payment.findOne({
      ...getOwnerQuery(identity),
      kind: 'community',
      status: { $in: ['awaiting_payment', 'pending_review', 'processing'] },
    });
    if (pending) {
      await sendBillingCard(sock, jid, 'COBRANÇA COMUNITÁRIA EM ABERTO', [
        'Já existe uma solicitação *' + pending.requestId + '* para sua conta.',
        'Status: *' + paymentStatusLabel(pending.status, pending.fulfillmentStatus, pending.plan) + '*.',
        'Consulte com *' + command.prefix + 'statuspagamento ' + pending.requestId + '*.',
        'Não é necessário gerar outro PIX.',
      ], msg, '⏳');
      return;
    }

    await createPayment(sock, msg, jid, identity, models, {
      kind: 'community',
      plan: 'community',
      communityId,
      instanceId,
      durationMonths,
      amountCents: pricing.amountCents,
      baseAmountCents: pricing.baseAmountCents,
      discountPercent: pricing.discountPercent,
      discountAmountCents: pricing.discountAmountCents,
      originalAmountCents,
      campaign: TICO_VIP_COMUNIDADE.campaign.code,
    }, command.prefix);
    return;
  }

  if (plan !== 'basic' && plan !== 'support') {
    await sendBillingCard(sock, jid, 'ESCOLHA UM SERVIÇO', [
      '🟦 *PLANO BÁSICO* — R$ 4,99 por mês, por grupo.',
      'Contratar: *' + command.prefix + 'pagamento basico*',
      '',
      '👑 *TICO VIP* — R$ 6,99 por mês, por grupo.',
      'Contratar: *' + command.prefix + 'pagamento vip*',
      '',
      '💎 *TICO VIP COMUNIDADE* — R$ 11,90 por mês, até 2 grupos.',
      '⭐ Plano recomendado — Promoção especial de Natal (de R$ 19,90).',
      'Contratar: *' + command.prefix + 'pagamento comunidade*',
      '',
      '🔁 Para renovar qualquer plano, use *' + command.prefix + 'renovar*.',
      '',
      '🔁 *TRANSFERÊNCIA DE GRUPO* — R$ 1,99, pagamento único.',
      'Solicitar: *' + command.prefix + 'transferirgrupo LINK_DO_NOVO_GRUPO*',
      '',
      'Consulte todos os detalhes em *' + command.prefix + 'planos*.',
    ], msg);
    return;
  }

  const requested = parseRenewalArguments(command.args.slice(1));
  if (!requested.valid) {
    await sendBillingCard(sock, jid, 'DURAÇÃO INVÁLIDA', [
      'Informe uma duração válida para a nova contratação.',
      'Exemplos: *' + command.prefix + 'pagamento ' + command.args[0] + ' 2m*, *3m*, *5m* ou *1a*.',
      'Dias precisam ser múltiplos de 30.',
    ], msg, '⚠️');
    return;
  }
  if (requested.subscriptionId) {
    if (isIncludedVipGroup(requested.subscriptionId)) {
      await sendIncludedVipGroupNotice(sock, jid, msg, command.prefix);
      return;
    }
    await sendBillingCard(sock, jid, 'USE O COMANDO DE RENOVAÇÃO', [
      'O comando de pagamento é utilizado somente para novas contratações.',
      'Para renovar uma assinatura existente, use *' + command.prefix + 'renovar*.',
      'Exemplo: *' + command.prefix + 'renovar ' + requested.months + 'm ' + requested.subscriptionId + '*.',
    ], msg, '🔁');
    return;
  }
  const durationMonths = requested.months;
  const pricing = calculatePackagePrice(PLANS[plan].amountCents, durationMonths);

  const intent = await findInviteIntent(models.InviteIntent, identity);
  if (intent) {
    if (intent.groupId && isIncludedVipGroup(intent.groupId)) {
      await models.InviteIntent.updateOne({ _id: intent._id }, { $set: { consumedAt: new Date() } });
      await sendIncludedVipGroupNotice(sock, jid, msg, command.prefix);
      return;
    }
    const existingSubscription = intent.groupId
      ? await models.Subscription.findOne({
        groupId: intent.groupId,
        ...getOwnerQuery(identity),
      })
      : null;
    if (existingSubscription) {
      await sendBillingCard(sock, jid, 'ASSINATURA JÁ EXISTENTE', [
        'Este grupo já possui um registro de assinatura.',
        'Para renovar ou reativar, use *' + command.prefix + 'renovar*.',
        'Exemplo: *' + command.prefix + 'renovar 2m ' + intent.groupId + '*.',
        'Se a assinatura venceu, envie primeiro um convite atualizado deste grupo.',
      ], msg, '🔁');
      return;
    }

    const created = await createPayment(sock, msg, jid, identity, models, {
      kind: 'new',
      plan,
      durationMonths,
      amountCents: pricing.amountCents,
      baseAmountCents: pricing.baseAmountCents,
      discountPercent: pricing.discountPercent,
      discountAmountCents: pricing.discountAmountCents,
      inviteCode: intent.inviteCode,
      inviteLink: intent.inviteLink,
      inviteExpiresAt: intent.inviteExpiresAt || null,
    }, command.prefix);
    if (created) {
      await models.InviteIntent.updateOne({ _id: intent._id }, { $set: { consumedAt: new Date() } });
    }
    return;
  }

  const subscriptions = await findOwnerSubscriptions(models.Subscription, identity);
  if (subscriptions.length) {
    const lines = [
      'Você já possui uma assinatura Básica ou Tico VIP vinculada à sua identidade.',
      'Para renovar, use o comando *' + command.prefix + 'renovar*.',
    ];
    for (const subscription of subscriptions) {
      lines.push(
        '',
        '• ' + (PLANS[subscription.plan]?.label || subscription.plan),
        'ID: ' + subscription.groupId
      );
    }
    lines.push('', 'Exemplo: *' + command.prefix + 'renovar 2m ID_DO_GRUPO*.');
    await sendBillingCard(sock, jid, 'ASSINATURA ENCONTRADA', lines, msg, '🔁');
    return;
  }

  await createPayment(sock, msg, jid, identity, models, {
    kind: 'new',
    plan,
    durationMonths,
    amountCents: pricing.amountCents,
    baseAmountCents: pricing.baseAmountCents,
    discountPercent: pricing.discountPercent,
    discountAmountCents: pricing.discountAmountCents,
  }, command.prefix);
}

async function handlePaidNotice(sock, msg, jid, identity, models, command) {
  const supplied = String(command.args[0] || '').toUpperCase();
  let payment = null;
  if (/^TK-[A-Z0-9]{8}$/.test(supplied)) {
    payment = await models.Payment.findOne({
      requestId: supplied, ...getOwnerQuery(identity), status: 'awaiting_payment',
    });
  } else {
    const plan = planFromInput(supplied);
    const found = await models.Payment.find({
      ...getOwnerQuery(identity),
      status: 'awaiting_payment',
      ...(plan ? { plan } : {}),
    });
    const rows = Array.isArray(found) ? found : [];
    if (rows.length === 1) payment = rows[0];
    else if (rows.length > 1) {
      await sendBillingCard(sock, jid, 'MAIS DE UMA SOLICITAÇÃO', [
        'Há mais de um pedido aguardando pagamento na sua conta.',
        'Envie o código que aparece no pedido de PIX para identificarmos o pagamento correto.',
        'Exemplo: *' + command.prefix + 'paguei TK-1A2B3C4D*.',
      ], msg, '📌');
      return;
    }
  }

  if (!payment) {
    await sendBillingCard(sock, jid, 'SOLICITAÇÃO NÃO ENCONTRADA', [
      'Não localizei um pedido seu aguardando pagamento com esse código.',
      'Primeiro, gere um pedido com *' + command.prefix + 'pagamento basico* ou *' + command.prefix + 'pagamento vip*.',
    ], msg, '⚠️');
    return;
  }

  const updated = await models.Payment.findOneAndUpdate(
    { _id: payment._id, status: 'awaiting_payment' },
    { $set: { status: 'pending_review', paymentReportedAt: new Date() } },
    { returnDocument: 'after' }
  );
  if (!updated) {
    await sendBillingCard(sock, jid, 'SOLICITAÇÃO JÁ ENCAMINHADA', [
      'Este pedido já foi encaminhado para análise ou avançou para outra etapa.',
      'Acompanhe o pedido com *' + command.prefix + 'statuspagamento ' + payment.requestId + '*.',
    ], msg, 'ℹ️');
    return;
  }

  const adminText = billingCard('PAGAMENTO INFORMADO', [
    '🧾 Pedido: *' + updated.requestId + '*',
    '👤 Cliente: *' + (updated.ownerName || 'Usuário') + '*',
    '📱 Telefone: *' + (updated.ownerPhone || 'Não disponível') + '*',
    '📦 Plano/serviço: *' + PLANS[updated.plan].label + '*',
    '💰 Valor: *' + formatMoney(updated.amountCents) + '*',
    ...(updated.durationMonths ? ['📅 Duração: ' + formatMonthDuration(updated.durationMonths)] : []),
    ...(updated.plan === 'community' ? [
      '🏷️ Preço original: ' + formatMoney(updated.originalAmountCents || PLANS.community.originalAmountCents),

      '🆔 Comunidade: ' + updated.communityId,
    ] : [
      '🗂️ Grupo: ' + (updated.groupId || updated.inviteLink || 'Convite ainda não informado'),
    ]),
    '',
    '━━━━━━━━━━━━━━━━━━━━━━━━',
    '🔎 *PRÓXIMAS AÇÕES*',
    'Consultar: *' + command.prefix + 'consultarpagamento ' + updated.requestId + '*',
    'Aprovar: *' + command.prefix + 'confirmarpagamento ' + updated.requestId + '*',
    'Recusar: *' + command.prefix + 'recusarpagamento ' + updated.requestId + '*',
  ], '🔔', { admin: true });
  await sock.sendMessage(ADMIN_JID, { text: adminText }).catch(error => {
    console.error('[cobranca] Não foi possível notificar o responsável:', error.message);
  });

  await sendBillingCard(sock, jid, 'PAGAMENTO INFORMADO COM SUCESSO', [
    '✅ O pedido *' + updated.requestId + '* foi enviado para a fila de conferência.',
    '',
    '⏳ Aguarde o responsável verificar o recebimento e confirmar manualmente.',
    updated.plan === 'community'
      ? 'A assinatura comunitária e a instância dedicada só serão ativadas após a aprovação.'
      : 'O Tico ainda não foi liberado/adicionado ao grupo. Você receberá uma mensagem após a análise.',
    '',
    '📋 Acompanhe o andamento com *' + command.prefix + 'statuspagamento ' + updated.requestId + '*.',
  ], msg, '✅');
}

async function handleCancelPayment(sock, msg, jid, identity, models, command) {
  const requestId = String(command.args[0] || '').trim().toUpperCase();
  if (!/^TK-[A-Z0-9]{8}$/.test(requestId)) {
    await sendBillingCard(sock, jid, 'CANCELAR SOLICITAÇÃO', [
      'Informe o código da solicitação que deseja cancelar.',
      'Exemplo: */cancelarpagamento TK-1A2B3C4D*.',
      '',
      'O cancelamento só é permitido enquanto o pedido aguarda pagamento.',
    ], msg, '🛑');
    return;
  }

  const cancelled = await models.Payment.findOneAndUpdate(
    { requestId, ...getOwnerQuery(identity), status: 'awaiting_payment' },
    { $set: { status: 'cancelled', cancelledAt: new Date(), rejectionReason: 'Cancelado pelo próprio solicitante.' } },
    { returnDocument: 'after' }
  );

  if (cancelled) {
    await sendBillingCard(sock, jid, 'PEDIDO CANCELADO', [
      '✅ A solicitação *' + requestId + '* foi cancelada.',
      'O Tico não encaminhará esse pedido para conferência nem ativará o serviço.',
      '',
      'Caso queira contratar novamente, escolha um plano em */planos*.',
      '',
      '⚠️ Já fez o PIX? Entre em contato com o responsável para conferir o recebimento. O comando de cancelamento não desfaz uma transferência bancária.',
    ], msg, '🛑');
    return;
  }

  const existing = await models.Payment.findOne({ requestId, ...getOwnerQuery(identity) });
  if (!existing) {
    await sendBillingCard(sock, jid, 'SOLICITAÇÃO NÃO ENCONTRADA', [
      'Não localizei um pedido vinculado à sua conta com esse código.',
      'Confira o código e tente novamente.',
    ], msg, '⚠️');
    return;
  }

  if (existing.status === 'cancelled') {
    await sendBillingCard(sock, jid, 'PEDIDO JÁ CANCELADO', [
      'A solicitação *' + requestId + '* já está cancelada.',
    ], msg, 'ℹ️');
    return;
  }

  await sendBillingCard(sock, jid, 'NÃO FOI POSSÍVEL CANCELAR', [
    'O pedido *' + requestId + '* já avançou e não pode mais ser cancelado por este comando.',
    'Status atual: *' + paymentStatusLabel(existing.status, existing.fulfillmentStatus, existing.plan) + '*.',
    'Depois que o pagamento é informado ou entra em análise, o cancelamento precisa ser tratado pelo responsável.',
  ], msg, '⚠️');
}

async function handlePaymentStatus(sock, msg, jid, identity, models, command) {
  const id = String(command.args[0] || '').toUpperCase();
  const query = { ...getOwnerQuery(identity), ...(id ? { requestId: id } : {}) };
  const result = await models.Payment.find(query);
  const rows = (Array.isArray(result) ? result : [])
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)).slice(0, 10);
  if (!rows.length) {
    await sendBillingCard(sock, jid, 'SEUS PAGAMENTOS', [
      'Ainda não há pedidos de pagamento registrados para esta conta.',
      'Para começar, consulte os planos com */planos*.',
    ], msg, '📋');
    return;
  }
  const lines = [];
  for (const payment of rows) {
    lines.push(
      '🧾 *' + payment.requestId + '*',
      '📦 ' + PLANS[payment.plan].label + ' — ' + (payment.freeTransfer === true ? 'GRATUITA — benefício semanal' : formatMoney(payment.amountCents)),
      '📍 Status: *' + paymentStatusLabel(payment.status, payment.fulfillmentStatus, payment.plan) + '*',
      ...(payment.durationMonths ? ['📅 Duração: ' + formatMonthDuration(payment.durationMonths)] : []),
      ...(payment.plan === 'community' ? ['🆔 Comunidade: ' + payment.communityId] : []),
      '📅 Solicitação: ' + new Date(payment.createdAt || Date.now()).toLocaleString('pt-BR', { timeZone: TZ }),
      '',
      '────────────────────────'
    );
  }
  lines.pop();
  if (!id) lines.push('', 'Para consultar uma solicitação específica, use */statuspagamento CODIGO*.');
  await sendBillingCard(sock, jid, 'HISTÓRICO DE PAGAMENTOS', lines, msg, '📋');
}

async function handleMySubscriptions(sock, msg, jid, identity, models, command = {}, communityRuntimeOverride = null) {
  const prefix = command.prefix || '/';
  const subscriptions = await findOwnerSubscriptions(models.Subscription, identity);
  const includedGroups = getIncludedVipGroupsForOwner(identity.aliases || []);
  let communitySubscriptions = [];
  let communityLookupFailed = false;
  if (isCommunityDatabaseConfigured(communityRuntimeOverride)) {
    try {
      communitySubscriptions = await getCommunityRuntime(communityRuntimeOverride)
        .listCommunitySubscriptionsForOwner(identity);
    } catch (error) {
      communityLookupFailed = true;
      console.error('[Tico VIP Comunidade] Não foi possível consultar as assinaturas do cliente:', error.message);
    }
  }
  if (!subscriptions.length && !includedGroups.length && !communitySubscriptions.length) {
    await sendBillingCard(sock, jid, 'SUAS MENSALIDADES', [
      'Não encontrei mensalidades vinculadas a esta conta.',
      'Conheça os planos com *' + prefix + 'planos*.',
    ], msg, '📅');
    return;
  }
  subscriptions.sort((a, b) => new Date(a.expiresAt) - new Date(b.expiresAt));
  const lines = [];
  for (const sub of subscriptions) {
    const isActive = sub.status === 'active' && new Date(sub.expiresAt) > new Date();
    lines.push(
      '👥 *' + (sub.groupName || sub.groupId) + '*',
      '🆔 ID: ' + sub.groupId,
      '🔎 Para obter o ID do grupo, use *' + prefix + 'idgrupo* dentro dele.',
      '📦 Plano contratado: *' + PLANS[sub.plan].label + '*',
      '💰 Mensalidade: *' + formatMoney(sub.amountCents) + '*',
      '📆 Vencimento: *' + new Date(sub.expiresAt).toLocaleDateString('pt-BR', { timeZone: TZ }) + '*',
      '📍 Status: *' + (isActive ? 'Ativa' : 'Vencida') + '*',
      '🔁 Renovar: *' + prefix + 'renovar ' + sub.groupId + '*',
      '',
      '────────────────────────'
    );
  }
  lines.pop();
  for (const community of communitySubscriptions) {
    lines.push(
      '💎 *Tico VIP Comunidade*',
      '🆔 Comunidade: ' + community.communityId,
      '📦 Plano: *R$ ' + (Number(community.amountCents || 0) / 100).toFixed(2).replace('.', ',') + ' / mês*',
      '👥 Grupos vinculados: *' + (community.groups || []).length + '/2*',
      '📅 Vencimento: *' + (community.expiresAt ? new Date(community.expiresAt).toLocaleDateString('pt-BR', { timeZone: TZ }) : 'Não definido') + '*',
      '📍 Status: *' + (community.status === 'active' && new Date(community.expiresAt) > new Date() ? 'Ativa' : 'Vencida') + '*',
      '🔁 Renovar: *' + prefix + 'renovar ' + community.communityId + '*',
      '',
      '────────────────────────'
    );
  }
  if (communityLookupFailed) {
    lines.push(
      '⚠️ Não foi possível consultar as assinaturas comunitárias neste momento.',
      'As mensalidades dos grupos tradicionais foram listadas normalmente.',
      '',
    );
  }
  for (const group of includedGroups) {
    lines.push(
      '👥 *' + group.name + '*',
      '🆔 ID: ' + group.groupId,
      '👑 *Tico VIP permanente*',
      '✅ Sem mensalidade, renovação ou vencimento.',
      '',
      '────────────────────────'
    );
  }
  lines.pop();
  if (subscriptions.length || communitySubscriptions.length) {
    lines.push(
      '',
      '🔁 *RENOVAÇÃO DE QUALQUER PLANO*',
      'Use *' + prefix + 'renovar* para renovar por 1 mês ou informe a duração desejada.',
      'Exemplos: *' + prefix + 'renovar 60d*, *' + prefix + 'renovar 3m* ou *' + prefix + 'renovar 1a*.',
      'Quando possuir mais de uma assinatura, informe também o ID após a duração.'
    );
  }
  if (!subscriptions.length && !communitySubscriptions.length && includedGroups.length) {
    lines.push('', '✅ Acesso permanente nos grupos incluídos, sem renovação.');
  }
  lines.push('', 'Consulte os recursos e comandos com *' + prefix + 'menuvip*.');
  const hasOnlyPermanentAccess = includedGroups.length &&
    !subscriptions.length && !communitySubscriptions.length;
  const title = hasOnlyPermanentAccess
    ? 'SEUS ACESSOS VIP'
    : 'SEUS ACESSOS E MENSALIDADES';
  await sendBillingCard(sock, jid, title, lines, msg, '📅');
}

async function handleTransferRequest(sock, msg, jid, identity, models, command, communityRuntimeOverride = null) {
  const prefix = command.prefix || '/';
  let oldGroupId = null;
  let inviteLink = null;
  if (command.args.length === 1) inviteLink = command.args[0];
  else if (command.args.length >= 2) {
    oldGroupId = command.args[0];
    inviteLink = command.args[1];
  }
  const inviteCode = extractGroupInviteCode(inviteLink);
  if (!inviteCode) {
    await sendBillingCard(sock, jid, 'TRANSFERÊNCIA DE GRUPO', [
      'Para transferir uma assinatura ativa, envie o convite do grupo de destino:',
      '*/transferirgrupo LINK_DO_NOVO_GRUPO*',
      '',
      'Se tiver mais de uma assinatura ou grupo comunitário, informe o ID do grupo de origem:',
      '*/transferirgrupo ID_DO_GRUPO_ATUAL LINK_DO_NOVO_GRUPO*',
      '',
      '💰 Valor normal: *R$ 1,99* — cobrança única.',
      '💎 No Tico VIP Comunidade, há uma transferência gratuita a cada 7 dias.',
    ], msg, '🔁');
    return;
  }

  const now = new Date();
  const subscriptions = await findOwnerSubscriptions(models.Subscription, identity);
  const active = subscriptions.filter(item => item.status === 'active' && new Date(item.expiresAt) > now);
  let ownedCommunities = [];
  let communityRuntime = null;
  if (isCommunityDatabaseConfigured(communityRuntimeOverride)) {
    communityRuntime = getCommunityRuntime(communityRuntimeOverride);
    try {
      ownedCommunities = await communityRuntime.listCommunitySubscriptionsForOwner(identity);
    } catch (error) {
      console.error('[Tico VIP Comunidade] Falha ao conferir transferência semanal:', error.message);
      await sendBillingCard(sock, jid, 'TRANSFERÊNCIA INDISPONÍVEL', [
        'Não consegui verificar sua assinatura comunitária e a disponibilidade do benefício semanal.',
        'Nenhuma cobrança foi criada. Tente novamente mais tarde.',
      ], msg, '⚠️');
      return;
    }
  }
  const activeCommunities = ownedCommunities.filter(item =>
    item.status === 'active' && new Date(item.expiresAt) > now
  );
  const communityGroups = activeCommunities.flatMap(community =>
    (community.groups || []).map(group => ({ community, group }))
  );

  if (!oldGroupId) {
    const availableSources = [
      ...active.map(item => ({ type: 'group', groupId: item.groupId })),
      ...communityGroups.map(item => ({ type: 'community', groupId: item.group.groupId })),
    ];
    if (availableSources.length === 1) oldGroupId = availableSources[0].groupId;
  }

  if (oldGroupId && isIncludedVipGroup(oldGroupId)) {
    await sendText(sock, jid, buildIncludedVipNotice([
      '✅ Este grupo já possui Tico VIP permanente, sem mensalidade.',
      'ℹ️ O benefício é vinculado a este grupo e não pode ser transferido.',
      '➡️ Para adicionar o Tico a outro grupo, consulte *' + prefix + 'planos*.',
    ]), msg);
    return;
  }

  const communitySource = communityGroups.find(item => item.group.groupId === oldGroupId) || null;
  if (communitySource) {
    const dedicatedJid = communitySource.community.dedicatedJid;
    const connectedJid = sock.user?.id || sock.user?.jid || null;
    const sameInstance = Boolean(dedicatedJid && connectedJid && (
      normalizarJid(connectedJid) === normalizarJid(dedicatedJid) ||
      await sameWhatsAppIdentity(connectedJid, dedicatedJid, sock).catch(() => false)
    ));
    if (!sameInstance) {
      await sendBillingCard(sock, jid, 'USE O NÚMERO DEDICADO', [
        'Esta transferência pertence ao Tico VIP Comunidade.',
        'Envie o comando ao número dedicado registrado na comunidade para que a troca aconteça na instância correta.',
      ], msg, '📱');
      return;
    }

    const pending = await models.Payment.findOne({
      kind: 'transfer',
      groupId: oldGroupId,
      status: { $in: ['awaiting_payment', 'pending_review', 'processing'] },
    });
    if (pending) {
      await sendBillingCard(sock, jid, 'TRANSFERÊNCIA JÁ SOLICITADA', [
        'Já existe uma solicitação *' + pending.requestId + '* para este grupo.',
        'Aguarde a análise antes de abrir outra transferência.',
      ], msg, '⏳');
      return;
    }

    const requestId = newRequestId();
    const reservation = await communityRuntime.reserveFreeGroupTransfer({
      communityId: communitySource.community.communityId,
      requestId,
      reservedAt: now,
    });
    if (!reservation.reserved) {
      const message = reservation.reason === 'TRANSFER_PENDING'
        ? [
          'Já existe uma transferência gratuita aguardando aprovação.',
          'Pedido: *' + (reservation.pendingRequestId || 'em análise') + '*.',
        ]
        : reservation.reason === 'WEEKLY_LIMIT'
          ? [
            'A transferência gratuita desta comunidade já foi utilizada nos últimos 7 dias.',
            reservation.nextAvailableAt
              ? 'O benefício estará disponível novamente em *' + reservation.nextAvailableAt.toLocaleString('pt-BR', { timeZone: TZ }) + '*.'
              : 'Tente novamente depois de completar o intervalo de 7 dias.',
          ]
          : ['A assinatura comunitária não está ativa para utilizar este benefício.'];
      await sendBillingCard(sock, jid, 'BENEFÍCIO SEMANAL INDISPONÍVEL', message, msg, 'ℹ️');
      return;
    }

    try {
      const created = await createPayment(sock, msg, jid, identity, models, {
        requestId,
        kind: 'transfer',
        plan: 'transfer',
        amountCents: 0,
        groupId: oldGroupId,
        inviteCode,
        inviteLink: 'https://chat.whatsapp.com/' + inviteCode,
        freeTransfer: true,
        freeTransferCommunityId: communitySource.community.communityId,
      }, prefix);
      if (!created) {
        await communityRuntime.releaseFreeGroupTransferReservation({
          communityId: communitySource.community.communityId,
          requestId,
        });
      }
    } catch (error) {
      await communityRuntime.releaseFreeGroupTransferReservation({
        communityId: communitySource.community.communityId,
        requestId,
      }).catch(() => {});
      throw error;
    }
    return;
  }

  if (!oldGroupId && active.length === 0 && getIncludedVipGroupsForOwner(identity.aliases || []).length) {
    await sendText(sock, jid, buildIncludedVipNotice([
      '✅ Seu acesso VIP permanente já está vinculado aos grupos contemplados.',
      'ℹ️ A transferência de R$ 1,99 vale apenas para assinaturas mensais ativas.',
      '➡️ Para adicionar o Tico a outro grupo, consulte *' + prefix + 'planos*.',
    ]), msg);
    return;
  }
  if (!oldGroupId || !active.some(item => item.groupId === oldGroupId)) {
    const message = active.length + communityGroups.length > 1
      ? [
        'Encontrei mais de uma assinatura ou grupo ativo vinculado a você.',
        'Consulte */minhamensalidade* e informe o ID do grupo de origem no comando.',
      ]
      : [
        'Não localizei uma assinatura ativa ou grupo comunitário que possa ser transferido.',
        'A transferência só pode ser solicitada enquanto a assinatura estiver ativa.',
      ];
    await sendBillingCard(sock, jid, 'NÃO FOI POSSÍVEL TRANSFERIR', message, msg, '⚠️');
    return;
  }

  const pending = await models.Payment.findOne({
    kind: 'transfer',
    groupId: oldGroupId,
    status: { $in: ['awaiting_payment', 'pending_review', 'processing'] },
  });
  if (pending) {
    await sendBillingCard(sock, jid, 'TRANSFERÊNCIA JÁ SOLICITADA', [
      'Já existe uma solicitação *' + pending.requestId + '* para este grupo.',
      'Aguarde a análise antes de abrir outra transferência.',
    ], msg, '⏳');
    return;
  }

  await createPayment(sock, msg, jid, identity, models, {
    kind: 'transfer',
    plan: 'transfer',
    groupId: oldGroupId,
    inviteCode,
    inviteLink: 'https://chat.whatsapp.com/' + inviteCode,
  }, prefix);
}

async function handleAdminCommand(sock, msg, jid, models, command, vipModelOverrides = null, communityRuntimeOverride = null, communityGroupManagerOverride = null) {
  if (['vipchamados', 'vipresolver', 'vipnovidade'].includes(command.name)) {
    return require('./tico-vip').handleAdminCommand(sock, msg, jid, command, {
      billing: models,
      vip: vipModelOverrides,
      communityRuntime: communityRuntimeOverride,
    });
  }
  const Payment = models.Payment;
  const Subscription = models.Subscription;
  const requestId = String(command.args[0] || '').toUpperCase();

  if (command.name === 'pagamentos') {
    const result = await Payment.find({ status: 'pending_review' });
    const rows = (Array.isArray(result) ? result : [])
      .sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0)).slice(0, 40);
    if (!rows.length) {
      await sendAdminBillingCard(sock, jid, 'FILA DE PAGAMENTOS', [
        '✅ Não há pagamentos aguardando conferência.',
      ], msg, '🧾');
      return;
    }
    const lines = [];
    for (const payment of rows) {
      lines.push(
        '*' + payment.requestId + '* — ' + (payment.ownerName || 'Usuário'),
        '📱 ' + (payment.ownerPhone || payment.ownerJid),
        '📦 ' + PLANS[payment.plan].label + ' — ' + (payment.freeTransfer === true ? 'GRATUITA — benefício semanal' : formatMoney(payment.amountCents)),
        '📅 ' + new Date(payment.paymentReportedAt || payment.createdAt || Date.now()).toLocaleString('pt-BR', { timeZone: TZ }),
        ''
      );
    }
    lines.push('Use ' + command.prefix + 'consultarpagamento ID para abrir os detalhes do pedido.');
    await sendText(sock, jid, billingCard('PAGAMENTOS AGUARDANDO CONFERÊNCIA', lines, '🧾', { admin: true }), msg);
    return;
  }

  if (command.name === 'mensalidades') {
    const result = await Subscription.find({});
    const rows = (Array.isArray(result) ? result : [])
      .sort((a, b) => new Date(a.expiresAt) - new Date(b.expiresAt)).slice(0, 60);
    let communityRows = [];
    let communityLookupFailed = false;
    if (isCommunityDatabaseConfigured(communityRuntimeOverride)) {
      try {
        communityRows = await getCommunityRuntime(communityRuntimeOverride).listAllCommunitySubscriptions();
      } catch (error) {
        communityLookupFailed = true;
        console.error('[Tico VIP Comunidade] Falha ao listar assinaturas no painel financeiro:', error.message);
      }
    }
    if (!rows.length && !communityRows.length) {
      await sendAdminBillingCard(sock, jid, 'MENSALIDADES DO TICO', [
        communityLookupFailed
          ? 'Não existem mensalidades cadastradas no banco principal; não foi possível consultar o banco comunitário.'
          : 'Não existem mensalidades cadastradas no sistema.',
      ], msg, communityLookupFailed ? '⚠️' : '📅');
      return;
    }
    const lines = [];
    for (const sub of rows) {
      lines.push(
        '👥 *' + (sub.groupName || sub.groupId) + '*',
        '🆔 ' + sub.groupId,
        '👤 ' + (sub.ownerName || sub.ownerJid),
        '📦 ' + PLANS[sub.plan].label + ' — ' + formatMoney(sub.amountCents),
        '📍 ' + (sub.status === 'active' && new Date(sub.expiresAt) > new Date() ? 'Ativa' : 'Vencida') +
          ' · vence em ' + new Date(sub.expiresAt).toLocaleDateString('pt-BR', { timeZone: TZ }),
        ''
      );
    }
    if (communityRows.length) lines.push('💎 *TICO VIP COMUNIDADE*', '');
    for (const community of communityRows) {
      const active = community.status === 'active' && new Date(community.expiresAt) > new Date();
      lines.push(
        '🆔 Comunidade: ' + community.communityId,
        '🔧 Instância: ' + community.instanceId,
        '👤 ' + (community.ownerName || community.ownerJid),
        '📱 ' + (community.ownerPhone || 'Telefone não informado'),
        '👥 Grupos: ' + (community.groups || []).length + '/2',
        '📱 Número dedicado: ' + (community.dedicatedNumber ? 'Cadastrado' : 'Aguardando aquisição'),
        '🔐 Sessão WhatsApp: ' + (community.dedicatedJid ? 'Identidade autenticada' : 'Aguardando QR Code'),
        '🤖 Personalização: ' + ([community.botIdentity?.displayName ? 'nome' : null, community.botIdentity?.profileImageConfigured ? 'foto' : null].filter(Boolean).join(' e ') || 'Padrão'),
        '📦 ' + PLANS.community.label + ' — ' + formatMoney(community.amountCents),
        '📍 ' + (active ? 'Ativa' : 'Vencida') + ' · vence em ' +
          (community.expiresAt ? new Date(community.expiresAt).toLocaleDateString('pt-BR', { timeZone: TZ }) : 'não definido'),
        ''
      );
    }
    if (communityLookupFailed) {
      lines.push('⚠️ Não foi possível consultar o banco de assinaturas comunitárias.');
    }
    await sendText(sock, jid, billingCard('MENSALIDADES DO TICO', lines, '📅', { admin: true }), msg);
    return;
  }

  if (command.name === 'consultarpagamento') {
    if (!requestId) {
      await sendAdminBillingCard(sock, jid, 'CONSULTAR PAGAMENTO', [
        'Informe o código da solicitação.',
        'Exemplo: */consultarpagamento TK-1A2B3C4D*.',
      ], msg, '🔎');
      return;
    }
    const payment = await Payment.findOne({ requestId });
    if (!payment) {
      await sendAdminBillingCard(sock, jid, 'SOLICITAÇÃO NÃO ENCONTRADA', [
        'Não encontrei um pagamento com esse código.',
      ], msg, '⚠️');
      return;
    }
    await sendText(sock, jid, billingCard('DETALHES DO PAGAMENTO', [
      '🧾 Código: *' + payment.requestId + '*',
      '👤 Cliente: ' + (payment.ownerName || 'Usuário'),
      '📱 Telefone: ' + (payment.ownerPhone || 'Não disponível'),
      '🆔 Remetente: ' + payment.ownerJid,
      '📦 Serviço: ' + PLANS[payment.plan].label,
      '💰 Valor: ' + (payment.freeTransfer === true ? 'GRATUITA — benefício semanal' : formatMoney(payment.amountCents)),
      '📍 Status: *' + paymentStatusLabel(payment.status, payment.fulfillmentStatus, payment.plan) + '*',
      '📌 Etapa de ativação: ' + (payment.fulfillmentStatus || 'Não se aplica'),
      '👥 Grupo atual: ' + (payment.groupId || 'Não se aplica'),
      '🆔 Comunidade: ' + (payment.communityId || 'Não se aplica'),
      '🏷️ Preço original: ' + (payment.originalAmountCents ? formatMoney(payment.originalAmountCents) : 'Não se aplica'),
      '📆 Duração: ' + (payment.durationMonths ? formatMonthDuration(payment.durationMonths) : 'Não se aplica'),
      '🔗 Convite: ' + (payment.inviteLink || 'Não informado'),
      '📅 Criado em: ' + new Date(payment.createdAt || Date.now()).toLocaleString('pt-BR', { timeZone: TZ }),
      '📅 Informado em: ' + (payment.paymentReportedAt ? new Date(payment.paymentReportedAt).toLocaleString('pt-BR', { timeZone: TZ }) : 'Ainda não informado'),
    ], '🔎', { admin: true }), msg);
    return;
  }

  if (command.name === 'recusarpagamento') {
    if (!requestId) {
      await sendAdminBillingCard(sock, jid, 'RECUSAR PAGAMENTO', [
        'Informe o código da solicitação.',
        'Exemplo: */recusarpagamento TK-1A2B3C4D*.',
      ], msg, '❌');
      return;
    }
    const payment = await Payment.findOneAndUpdate(
      { requestId, status: 'pending_review' },
      { $set: { status: 'rejected', reviewedAt: new Date(), reviewedBy: ADMIN_JID } },
      { returnDocument: 'after' }
    );
    if (!payment) {
      await sendAdminBillingCard(sock, jid, 'PAGAMENTO NÃO ENCONTRADO', [
        'Não localizei um pedido com esse código na fila de conferência.',
        'Confira o código e veja se a solicitação já foi analisada.',
      ], msg, '⚠️');
      return;
    }
    if (payment.freeTransfer === true && payment.freeTransferCommunityId) {
      await getCommunityRuntime(communityRuntimeOverride).releaseFreeGroupTransferReservation({
        communityId: payment.freeTransferCommunityId,
        requestId: payment.requestId,
      }).catch(error => console.error('[Tico VIP Comunidade] Não foi possível liberar a reserva após recusa:', error.message));
    }
    await sock.sendMessage(payment.ownerJid, {
      text: billingCard(
        payment.freeTransfer === true ? 'TRANSFERÊNCIA GRATUITA NÃO APROVADA' : 'PAGAMENTO NÃO APROVADO',
        [
          '❌ O pedido *' + payment.requestId + '* não foi aprovado após a conferência.',
          payment.freeTransfer === true
            ? 'O benefício semanal não foi consumido. Você poderá fazer uma nova solicitação depois de corrigir o motivo informado pelo responsável.'
            : 'Fale com o responsável do Tico para conferir o motivo e receber orientação. Não envie outro PIX sem verificar antes.',
        ],
        '❌'
      ),
    }).catch(() => {});
    await sendAdminBillingCard(sock, jid, 'PAGAMENTO RECUSADO', [
      'O pedido *' + requestId + '* foi recusado.',,
      'O cliente já recebeu uma mensagem com o resultado da análise.',
    ], msg, '❌');
    return;
  }

  if (command.name === 'confirmarpagamento') {
    if (!requestId) {
      await sendAdminBillingCard(sock, jid, 'CONFIRMAR PAGAMENTO', [
        'Informe o código da solicitação.',
        'Exemplo: */confirmarpagamento TK-1A2B3C4D*.',
      ], msg, '✅');
      return;
    }
    const payment = await Payment.findOneAndUpdate(
      { requestId, status: 'pending_review' },
      { $set: { status: 'processing' } },
      { returnDocument: 'after' }
    );
    if (!payment) {
      await sendAdminBillingCard(sock, jid, 'PAGAMENTO NÃO ENCONTRADO', [
        'Não localizei um pedido com esse código na fila de conferência.',
        'Confira o código e o status da solicitação.',
      ], msg, '⚠️');
      return;
    }

    let joinedTargetGroupId = null;
    try {
      const now = new Date();
      const isMonthly = payment.plan === 'basic' || payment.plan === 'support';
      let subscription;

      if (payment.kind === 'community' && payment.plan === 'community') {
        const communityRuntime = getCommunityRuntime(communityRuntimeOverride);
        const activation = await communityRuntime.activateCommunitySubscription({
          communityId: payment.communityId,
          instanceId: payment.instanceId,
          ownerJid: payment.ownerJid,
          ownerAliases: payment.ownerAliases || [],
          ownerPhone: payment.ownerPhone || null,
          ownerName: payment.ownerName || 'Responsável',
          amountCents: PLANS.community.amountCents,
          originalAmountCents: PLANS.community.originalAmountCents,
          durationMonths: payment.durationMonths || PLANS.community.durationMonths,
          campaign: payment.campaign || PLANS.community.campaign,
          paymentRequestId: payment.requestId,
        });

        const communitySubscription = activation.subscription;
        const provisioning = activation.provisioning || {};
        const started = provisioning.started || provisioning.reason === 'ALREADY_RUNNING';
        const waitingForDedicatedNumber = provisioning.reason === 'DEDICATED_NUMBER_NOT_CONFIGURED';

        await Payment.updateOne({ _id: payment._id, status: 'processing' }, {
          $set: {
            status: 'approved',
            fulfillmentStatus: started ? 'completed' : 'processing',
            reviewedAt: now,
            reviewedBy: ADMIN_JID,
          },
        });
        const ownerLines = [
          '✅ O pagamento da solicitação *' + payment.requestId + '* foi aprovado.',
          '💎 Seu *Tico VIP Comunidade* está ativo.',
          '⭐ Plano recomendado — promoção especial de Natal.',
          '💰 Valor pago: *' + formatMoney(payment.amountCents) + '* por *' + formatMonthDuration(payment.durationMonths) + '*.',
          '📅 Vencimento: *' + new Date(communitySubscription.expiresAt).toLocaleDateString('pt-BR', { timeZone: TZ }) + '*.',
          '🆔 ID da comunidade: *' + communitySubscription.communityId + '*.',
          started
            ? '📱 A instância dedicada foi iniciada ou já estava em execução.'
            : waitingForDedicatedNumber
              ? '🕒 A assinatura está ativa e aguarda a aquisição/configuração do número dedicado. Nenhum processo foi iniciado.'
              : '⚠️ A assinatura foi ativada, mas a instância ainda não confirmou a inicialização. O responsável do Tico foi informado.',
          '',
          'Guarde o ID da comunidade para renovar: *!renovar ' + communitySubscription.communityId + '*.',
          'O vínculo dos até dois grupos será feito pelos comandos de gestão da comunidade.',
        ];
        await sock.sendMessage(payment.ownerJid, {
          text: billingCard('TICO VIP COMUNIDADE ATIVADO', ownerLines, started ? '💎' : '⚠️'),
        }).catch(() => {});

        await sendAdminBillingCard(sock, jid, 'PAGAMENTO COMUNITÁRIO APROVADO', [
          'Pagamento *' + requestId + '* aprovado.',
          '👤 Cliente: ' + (payment.ownerName || payment.ownerJid),
          '🆔 Comunidade: ' + communitySubscription.communityId,
          '🔧 Instância: ' + communitySubscription.instanceId,
          '📅 Vencimento: ' + new Date(communitySubscription.expiresAt).toLocaleDateString('pt-BR', { timeZone: TZ }),
          started
            ? '✅ Processo dedicado iniciado ou já ativo.'
            : waitingForDedicatedNumber
              ? '🕒 Aguardando compra/cadastro do número dedicado. O gerenciador não iniciou processo.'
              : '⚠️ Assinatura salva; processo ainda não iniciou: ' + (provisioning.error || provisioning.reason || 'verifique o gerenciador.'),
        ], msg, started ? '✅' : '⚠️');
        return;
      }

      const inviteExpired = Boolean(
        payment.inviteCode && isInviteExpirationPast(payment.inviteExpiresAt, now)
      );
      if (payment.kind === 'new' && (!payment.inviteCode || inviteExpired)) {
        const approvalUpdate = {
          status: 'approved',
          fulfillmentStatus: 'awaiting_invite',
          reviewedAt: now,
          reviewedBy: ADMIN_JID,
        };
        if (inviteExpired) {
          // O PIX já foi confirmado. Remova o convite vencido, mas preserve
          // o grupo de destino quando ele já estiver associado ao pagamento.
          approvalUpdate.inviteCode = null;
          approvalUpdate.inviteLink = null;
          approvalUpdate.inviteExpiresAt = null;
          if (payment.groupId) {
            approvalUpdate.groupId = payment.groupId;
            approvalUpdate.groupName = payment.groupName || null;
          } else {
            approvalUpdate.groupId = null;
            approvalUpdate.groupName = null;
          }
        }
        await Payment.updateOne(
          { _id: payment._id, status: 'processing' },
          { $set: approvalUpdate }
        );

        const ownerLines = inviteExpired
          ? [
            '✅ A solicitação *' + payment.requestId + '* foi aprovada e o pagamento está confirmado.',
            '⚠️ O convite nativo que você enviou expirou antes de o Tico conseguir entrar no grupo.',
            '',
            '📎 Reenvie um novo convite atualizado aqui nesta conversa privada.',
            'Não é necessário realizar outro pagamento. Assim que recebermos o novo convite, o Tico tentará entrar automaticamente.',
          ]
          : [
            '✅ A solicitação *' + payment.requestId + '* foi aprovada.',
            '💰 Pagamento recebido: *' + formatMoney(payment.amountCents) + '*.',
            '',
            '📎 Ainda não recebemos o link de convite do grupo.',
            'Envie agora o link de convite do WhatsApp (chat.whatsapp.com) aqui nesta conversa privada.',
            'Assim que recebermos o link, o Tico entrará automaticamente no grupo e confirmará a ativação.',
          ];
        await sock.sendMessage(payment.ownerJid, {
          text: billingCard(inviteExpired ? 'PAGAMENTO CONFIRMADO — CONVITE EXPIRADO' : 'PAGAMENTO CONFIRMADO', ownerLines, inviteExpired ? '⚠️' : '✅'),
        }).catch(() => {});
        await sendAdminBillingCard(sock, jid, 'PAGAMENTO CONFIRMADO', inviteExpired
          ? [
            'A solicitação *' + requestId + '* foi aprovada e o pagamento está confirmado.',
            'O convite enviado expirou. O cliente foi orientado a reenviar um convite atualizado.',
            'A solicitação permanece aprovada e aguardando o novo convite.',
          ]
          : [
            'A solicitação *' + requestId + '* foi aprovada.',
            'O cliente foi avisado de que precisa enviar o link do grupo para o Tico entrar automaticamente.',
          ], msg, '✅');
        return;
      }

      if (payment.kind === 'renewal') {
        const current = await Subscription.findOne({ groupId: payment.groupId });
        if (!current) throw new Error('A assinatura original não foi encontrada.');
        const alreadyApplied = current.lastPaymentRequestId === payment.requestId;
        const currentExpired = current.status !== 'active' || !(new Date(current.expiresAt) > now);
        let botStillInGroup = false;
        if (!alreadyApplied && currentExpired && typeof sock.groupFetchAllParticipating === 'function') {
          try {
            const participating = await sock.groupFetchAllParticipating();
            botStillInGroup = Boolean(participating?.[payment.groupId]);
          } catch {}
        }
        if (!alreadyApplied && currentExpired && !botStillInGroup) {
          await Payment.updateOne({ _id: payment._id, status: 'processing' }, {
            $set: {
              status: 'approved',
              fulfillmentStatus: 'awaiting_invite',
              reviewedAt: now,
              reviewedBy: ADMIN_JID,
            },
          });
          await sock.sendMessage(payment.ownerJid, {
            text: billingCard('RENOVAÇÃO CONFIRMADA — CONVITE NECESSÁRIO', [
              '✅ O pagamento da renovação *' + payment.requestId + '* foi aprovado.',
              '⌛ A mensalidade venceu antes da conclusão da aprovação e o Tico já pode ter saído do grupo.',
              '📎 Envie um convite atualizado deste mesmo grupo nesta conversa privada.',
              'Não é necessário realizar outro pagamento. Após receber o convite, o Tico concluirá a renovação pelo período já pago.',
            ], '📎'),
          }).catch(() => {});
          await sendAdminBillingCard(sock, jid, 'RENOVAÇÃO APROVADA — AGUARDANDO CONVITE', [
            'Pagamento *' + payment.requestId + '* aprovado.',
            'O grupo *' + payment.groupId + '* venceu antes da conclusão da renovação.',
            'O cliente foi orientado a enviar um convite atualizado; o prazo pago será aplicado quando o Tico retornar.',
          ], msg, '📎');
          return;
        }
        const base = new Date(current.expiresAt) > now ? current.expiresAt : now;
        subscription = alreadyApplied ? current : await Subscription.findOneAndUpdate(
          { groupId: payment.groupId },
          { $set: {
            plan: payment.plan,
            amountCents: PLANS[payment.plan].amountCents,
            status: 'active',
            expiresAt: addCalendarMonths(base, payment.durationMonths || 1),
            reminderForExpiry: null,
            ownerJid: payment.ownerJid,
            ownerAliases: payment.ownerAliases || [],
            ownerPhone: payment.ownerPhone,
            ownerName: payment.ownerName,
            lastPaymentRequestId: payment.requestId,
          } },
          { returnDocument: 'after' }
        );
        if (!subscription) throw new Error('Não consegui atualizar a assinatura para a renovação.');
        invalidateVipSubscriptionCache(payment.groupId);
      } else {
        if (!payment.inviteCode) throw new Error('O link de convite não está registrado na solicitação.');
        let targetGroupId = null;
        let targetGroupName = null;
        if (typeof sock.groupGetInviteInfo === 'function') {
          try {
            const info = await sock.groupGetInviteInfo(payment.inviteCode);
            targetGroupId = info?.id || info?.jid || null;
            targetGroupName = info?.subject || info?.name || null;
          } catch {}
        }
        if (!targetGroupId || !targetGroupId.endsWith('@g.us')) {
          throw new Error('Não consegui identificar o grupo pelo convite. Peça ao responsável um link de convite atualizado e tente novamente.');
        }

        if (payment.kind === 'transfer') {
          if (targetGroupId === payment.groupId) {
            throw new Error('O link informado pertence ao mesmo grupo da assinatura atual. Envie o convite de outro grupo.');
          }
          if (payment.freeTransfer === true) {
            const communityRuntime = getCommunityRuntime(communityRuntimeOverride);
            const community = await communityRuntime.getCommunitySubscription(payment.freeTransferCommunityId);
            if (!community || community.status !== 'active' || !(new Date(community.expiresAt) > now)) {
              throw new Error('A assinatura Tico VIP Comunidade não está ativa.');
            }
            if (community.freeGroupTransferPendingRequestId !== payment.requestId &&
                community.lastFreeGroupTransferRequestId !== payment.requestId) {
              throw new Error('A reserva da transferência gratuita não corresponde a esta solicitação. Solicite a revisão do responsável.');
            }
            const originStillLinked = (community.groups || []).some(group => group.groupId === payment.groupId);
            const targetAlreadyLinked = (community.groups || []).some(group => group.groupId === targetGroupId);
            if (!originStillLinked && !(community.lastFreeGroupTransferRequestId === payment.requestId && targetAlreadyLinked)) {
              throw new Error('O grupo de origem não está mais vinculado a esta assinatura comunitária.');
            }
            const sameInstance = Boolean(community.dedicatedJid && sock.user?.id && (
              normalizarJid(sock.user.id) === normalizarJid(community.dedicatedJid) ||
              await sameWhatsAppIdentity(sock.user.id, community.dedicatedJid, sock).catch(() => false)
            ));
            if (!sameInstance) {
              throw new Error('A aprovação precisa ser executada pelo número dedicado desta comunidade.');
            }
          } else {
            const originSubscription = await Subscription.findOne({
              groupId: payment.groupId,
              status: 'active',
              expiresAt: { $gt: now },
            });
            if (!originSubscription) {
              throw new Error('A assinatura do grupo de origem venceu ou não está ativa. Não é possível transferi-la pelo valor de R$ 1,99.');
            }
            const targetSubscription = await Subscription.findOne({ groupId: targetGroupId });
            if (targetSubscription) {
              throw new Error('O grupo de destino já possui uma assinatura registrada. A transferência foi interrompida.');
            }
          }
        } else {
          const existingSubscription = await Subscription.findOne({ groupId: targetGroupId });
          if (existingSubscription?.status === 'active' &&
              new Date(existingSubscription.expiresAt) > now) {
            throw new Error('O grupo de destino já possui uma assinatura ativa. Para renovar, escolha o plano pela assinatura existente.');
          }
        }

        let alreadyJoined = false;
        if (targetGroupId && typeof sock.groupFetchAllParticipating === 'function') {
          try {
            const groups = await sock.groupFetchAllParticipating();
            alreadyJoined = Boolean(groups?.[targetGroupId]);
          } catch {}
        }
        if (!alreadyJoined) {
          const joined = await sock.groupAcceptInvite(payment.inviteCode);
          if (typeof joined === 'string' && joined.endsWith('@g.us')) targetGroupId = joined;
          else if (joined?.id?.endsWith('@g.us')) targetGroupId = joined.id;
          joinedTargetGroupId = targetGroupId;
        }
        if (!targetGroupId) throw new Error('O WhatsApp não retornou o identificador do grupo após aceitar o convite.');

        if (payment.kind === 'transfer') {
          if (payment.freeTransfer === true) {
            const communityRuntime = getCommunityRuntime(communityRuntimeOverride);
            const community = await communityRuntime.getCommunitySubscription(payment.freeTransferCommunityId);
            let targetMetadata = null;
            if (typeof sock.groupMetadata === 'function') {
              targetMetadata = await sock.groupMetadata(targetGroupId);
            }
            const parentCommunityId = targetMetadata?.linkedParent || null;
            if (!parentCommunityId || targetMetadata?.isCommunity === true ||
                parentCommunityId !== community?.whatsappCommunityId) {
              throw new Error('O grupo de destino precisa pertencer à mesma Comunidade do WhatsApp que já abriga a assinatura.');
            }
            let parentMetadata = null;
            if (typeof sock.communityMetadata === 'function') {
              parentMetadata = await sock.communityMetadata(parentCommunityId).catch(() => null);
            }
            if (!parentMetadata && typeof sock.groupMetadata === 'function') {
              parentMetadata = await sock.groupMetadata(parentCommunityId).catch(() => null);
            }
            if (!parentMetadata || parentMetadata.isCommunity !== true) {
              throw new Error('Não consegui confirmar a Comunidade do WhatsApp de destino. Nenhum vínculo foi alterado.');
            }

            const transfer = await (communityGroupManagerOverride || communityGroupManager).transferCommunityGroup({
              communityId: payment.freeTransferCommunityId,
              identity: {
                ownerJid: payment.ownerJid,
                aliases: payment.ownerAliases || [payment.ownerJid],
              },
              originGroupId: payment.groupId,
              destinationGroupId: targetGroupId,
              groupName: targetMetadata.subject || targetGroupName,
              parentCommunityId,
              parentCommunityName: parentMetadata.subject || community.whatsappCommunityName,
              requestId: payment.requestId,
            });
            if (!transfer.ok) {
              throw new Error('Não foi possível substituir o grupo na assinatura comunitária: ' + transfer.reason + '.');
            }

            const completed = await communityRuntime.completeFreeGroupTransfer({
              communityId: payment.freeTransferCommunityId,
              requestId: payment.requestId,
              completedAt: now,
            });
            if (!completed.completed) {
              throw new Error('O grupo foi substituído, mas não consegui registrar o uso do benefício semanal. A solicitação foi mantida para reconciliação.');
            }
            subscription = {
              groupId: targetGroupId,
              groupName: targetMetadata.subject || targetGroupName,
              expiresAt: community.expiresAt,
            };
            invalidateGroupAccessCache(payment.groupId);
            invalidateGroupAccessCache(targetGroupId);
            joinedTargetGroupId = null;
            if (payment.groupId !== targetGroupId && typeof sock.groupLeave === 'function') {
              await sock.groupLeave(payment.groupId).catch(error => {
                console.error('[cobranca] Não foi possível sair do grupo antigo após transferência comunitária:', error.message);
              });
            }
          } else {
            const targetSubscription = await Subscription.findOne({ groupId: targetGroupId });
            if (targetSubscription && targetGroupId !== payment.groupId) {
              throw new Error('O grupo de destino já possui uma assinatura registrada. A transferência foi interrompida.');
            }
            subscription = await Subscription.findOneAndUpdate(
              { groupId: payment.groupId },
              { $set: {
                groupId: targetGroupId,
                groupName: targetGroupName,
                status: 'active',
                reminderForExpiry: null,
                lastPaymentRequestId: payment.requestId,
              } },
              { returnDocument: 'after' }
            );
            if (!subscription) throw new Error('Não encontrei a assinatura de origem para concluir a transferência.');
            invalidateVipSubscriptionCache(payment.groupId);
            invalidateVipSubscriptionCache(targetGroupId);
            joinedTargetGroupId = null;
            if (payment.groupId !== targetGroupId && typeof sock.groupLeave === 'function') {
              await sock.groupLeave(payment.groupId).catch(error => {
                console.error('[cobranca] Não foi possível sair do grupo antigo após transferir:', error.message);
              });
            }
          }
        } else {
          const existing = await Subscription.findOne({ groupId: targetGroupId });
          if (existing && existing.ownerJid !== payment.ownerJid && existing.status === 'active') {
            throw new Error('O grupo já está vinculado a outra assinatura ativa.');
          }
          subscription = await Subscription.findOneAndUpdate(
            { groupId: targetGroupId },
            { $set: {
              groupName: targetGroupName,
              ownerJid: payment.ownerJid,
              ownerAliases: payment.ownerAliases || [],
              ownerPhone: payment.ownerPhone,
              ownerName: payment.ownerName,
              plan: payment.plan,
              amountCents: PLANS[payment.plan].amountCents,
              status: 'active',
              startedAt: existing?.startedAt || now,
              expiresAt: existing?.lastPaymentRequestId === payment.requestId
                ? existing.expiresAt
                : addCalendarMonths(now, payment.durationMonths || 1),
              reminderForExpiry: null,
              lastPaymentRequestId: payment.requestId,
            }, $setOnInsert: { startedAt: now } },
            { returnDocument: 'after', upsert: true, setDefaultsOnInsert: true }
          );
          if (!subscription) throw new Error('Não consegui registrar a assinatura do grupo.');
          invalidateVipSubscriptionCache(targetGroupId);
          joinedTargetGroupId = null;
        }
      }

      await Payment.updateOne({ _id: payment._id, status: 'processing' }, {
        $set: {
          status: 'approved',
          fulfillmentStatus: 'completed',
          reviewedAt: now,
          reviewedBy: ADMIN_JID,
        },
      });
      await sock.sendMessage(payment.ownerJid, {
        text: billingCard('PAGAMENTO CONFIRMADO', [
          '✅ A solicitação *' + payment.requestId + '* foi aprovada.',
          payment.freeTransfer === true
            ? 'A transferência do Tico VIP Comunidade foi concluída sem custo. O benefício poderá ser utilizado novamente após 7 dias.'
            : isMonthly
              ? 'O acesso ao Tico está liberado por ' + formatMonthDuration(payment.durationMonths) + '. Renove antes do vencimento.'
              : 'A transferência para o novo grupo foi concluída.',
          subscription?.expiresAt ? '📅 Vencimento: *' + new Date(subscription.expiresAt).toLocaleDateString('pt-BR', { timeZone: TZ }) + '*.' : '',
          '',
          'Obrigado por utilizar o Tico Bot! ❤️',
        ].filter(Boolean), '✅'),
      }).catch(() => {});
      await sendAdminBillingCard(sock, jid, 'PAGAMENTO APROVADO', [
        'Pagamento *' + requestId + '* aprovado.',
        subscription?.groupId ? '👥 Grupo: ' + subscription.groupId : '',
        subscription?.expiresAt ? '📅 Vencimento: ' + new Date(subscription.expiresAt).toLocaleDateString('pt-BR') : '',
      ].filter(Boolean), msg, '✅');
    } catch (error) {
      if (joinedTargetGroupId && typeof sock.groupLeave === 'function') {
        await sock.groupLeave(joinedTargetGroupId).catch(leaveError => {
          console.error('[cobranca] Não foi possível sair do grupo após falha na aprovação:', leaveError.message);
        });
      }
      await Payment.updateOne({ _id: payment._id, status: 'processing' }, {
        $set: { status: 'pending_review' },
      });
      console.error('[cobranca] Falha ao aprovar solicitação:', error);
      await sendAdminBillingCard(sock, jid, 'APROVAÇÃO NÃO CONCLUÍDA', [
        '⚠️ Não consegui concluir a aprovação.',
        'Motivo: ' + error.message,
        '',
        'O pedido voltou para a fila de análise e não foi concluído. Confira o motivo antes de tentar novamente.',
      ], msg, '⚠️');
    }
  }
}

async function handlePanelAdminAction(sock, action, suppliedRequestId) {
  const requestId = String(suppliedRequestId || '').trim().toUpperCase();
  if (!/^TK-[A-Z0-9]{8}$/.test(requestId)) {
    throw new Error('Código de pagamento inválido.');
  }
  if (!['approve', 'reject'].includes(action)) {
    throw new Error('Ação de pagamento inválida.');
  }
  if (!sock || typeof sock.sendMessage !== 'function') {
    throw new Error('O Tico precisa estar conectado para concluir esta operação.');
  }

  const models = getModelSet();
  const existing = await models.Payment.findOne({ requestId }).lean();
  if (!existing) throw new Error('Solicitação de pagamento não encontrada.');
  if (existing.status !== 'pending_review') {
    throw new Error('Este pagamento não está aguardando conferência. Estado actual: ' + existing.status + '.');
  }

  const commandName = action === 'approve' ? 'confirmarpagamento' : 'recusarpagamento';
  const command = { name: commandName, args: [requestId], rawArgs: requestId, prefix: '!' };
  const msg = {
    key: { remoteJid: ADMIN_JID, fromMe: true, id: 'TICO-ADMIN-' + requestId },
    messageTimestamp: Math.floor(Date.now() / 1000),
    pushName: 'Painel administrativo do Tico',
    message: { conversation: '!' + commandName + ' ' + requestId },
  };

  // Reutiliza exactamente o fluxo já usado pelo responsável no WhatsApp:
  // validação do estado, entrada no grupo, registo da assinatura e avisos.
  await handleAdminCommand(sock, msg, ADMIN_JID, models, command);
  const updated = await models.Payment.findOne({ requestId }).lean();
  const completed = action === 'approve'
    ? updated?.status === 'approved'
    : updated?.status === 'rejected';
  if (!completed) {
    throw new Error(action === 'approve'
      ? 'A aprovação não foi concluída. Verifique o convite e o estado do grupo.'
      : 'A recusa não foi concluída. O pedido pode já ter sido analisado.');
  }

  return {
    ok: true,
    requestId,
    status: updated.status,
    fulfillmentStatus: updated.fulfillmentStatus || null,
    groupId: updated.groupId || null,
  };
}

function isAdminPhone(phone) {
  const received = gerarVariantesTelefone(String(phone || '').replace(/\D/g, ''));
  const allowed = new Set(gerarVariantesTelefone(ADMIN_PHONE));
  return received.some(variant => allowed.has(variant));
}

async function resolveAdminPermission(senderJid, alternateJids, isPrivate, sock) {
  if (!isPrivate) return false;
  const aliases = Array.isArray(alternateJids) ? alternateJids : [];
  const knownIdentity = buildIdentity(senderJid, aliases);

  // Aceita variantes brasileiras equivalentes (com/sem nono dígito),
  // mas somente quando o WhatsApp fornece um PN explícito.
  if (knownIdentity.phone) return isAdminPhone(knownIdentity.phone);

  // Para remetentes identificados apenas por LID, consulta o vínculo oficial
  // PN/LID persistido. Nunca interpreta os dígitos do LID como telefone.
  try {
    return await sameWhatsAppIdentity(ADMIN_JID, senderJid, sock, [], aliases);
  } catch {
    return false;
  }
}

async function handleBillingMessage(sock, msg, options = {}) {
  const {
    jid, caption, senderJid, alternateJids = [], isPrivate, prefixes,
    messageContent,
    models: modelOverrides,
    vipModels: vipModelOverrides,
  } = options;
  // Em conversas privadas, o JID do chat também identifica o remetente.
  // Isso importa quando o Baileys entrega senderJid como LID, mas mantém o PN
  // no remoteJid da conversa. Em grupos, jid é o identificador do grupo e
  // nunca deve ser usado como identidade do participante.
  const identityAliases = isPrivate && jid && jid !== senderJid
    ? [...alternateJids, jid]
    : alternateJids;
  const identity = buildIdentity(senderJid || jid, identityAliases);
  const models = getModelSet(modelOverrides);
  const prefixList = Array.isArray(prefixes) && prefixes.length ? prefixes : ['!', '.', '/', ',', '#'];
  const command = parseCommand(caption, prefixList);
  const prefix = command?.prefix || prefixList[0] || '/';

  const isBillingCommand = command && (
    ADMIN_COMMANDS.has(command.name) || USER_COMMANDS.has(command.name)
  );
  if (isPrivate && !isBillingCommand) {
    const handledInvite = await handleInviteMessage(
      sock, msg, jid, caption, identity, models, prefix, messageContent || msg?.message
    );
    if (handledInvite) return true;
  }
  if (!isBillingCommand) return false;

  if (ADMIN_COMMANDS.has(command.name)) {
    const authorized = await resolveAdminPermission(senderJid || jid, identityAliases, isPrivate, sock);
    if (!authorized) {
      await sendBillingCard(sock, jid, 'ACESSO RESTRITO', [
        isPrivate
          ? '⛔ Este comando administrativo só pode ser utilizado pelo responsável do Tico, no privado.'
          : '🔒 Os comandos administrativos de cobrança só funcionam no privado do responsável pelo Tico.',
      ], msg, '🔒');
      return true;
    }
    await handleAdminCommand(sock, msg, jid, models, command, vipModelOverrides, options.communityRuntime, options.communityGroupManager);
    return true;
  }

  if (!isPrivate) {
    await sendBillingCard(sock, jid, 'ATENDIMENTO NO PRIVADO', [
      '🔒 Os comandos de planos e pagamentos devem ser utilizados no privado do Tico.',
      'Abra uma conversa privada com o Tico e envie o comando novamente.',
    ], msg, '🔒');
    return true;
  }

  if (command.name === 'planos') {
    const prefix = command.prefix || '/';
    await sendText(sock, jid, plansResponse(prefix), msg);
    return true;
  }
  if (command.name === 'pagamento') {
    await handlePaymentChoice(sock, msg, jid, identity, models, command, options.communityRuntime);
    return true;
  }
  if (command.name === 'renovar') {
    await handleRenewal(sock, msg, jid, identity, models, command, options.communityRuntime);
    return true;
  }
  if (command.name === 'suportevip') {
    await require('./tico-vip').handlePrivateSupport(
      sock, msg, jid, identity, command.rawArgs, command.prefix,
      { billing: models, vip: vipModelOverrides }
    );
    return true;
  }
  if (command.name === 'paguei') {
    await handlePaidNotice(sock, msg, jid, identity, models, command);
    return true;
  }
  if (command.name === 'cancelarpagamento') {
    await handleCancelPayment(sock, msg, jid, identity, models, command);
    return true;
  }
  if (command.name === 'statuspagamento') {
    await handlePaymentStatus(sock, msg, jid, identity, models, command);
    return true;
  }
  if (command.name === 'minhamensalidade') {
    await handleMySubscriptions(sock, msg, jid, identity, models, command, options.communityRuntime);
    return true;
  }
  if (command.name === 'transferirgrupo') {
    await handleTransferRequest(sock, msg, jid, identity, models, command, options.communityRuntime);
    return true;
  }
  return false;
}

async function processCommunityBillingMaintenance(sock, communityRuntimeOverride = null, now = new Date(), modelOverrides = null) {
  const communityRuntime = getCommunityRuntime(communityRuntimeOverride);
  const { Payment } = getModelSet(modelOverrides);
  const hasPendingRenewal = subscription => Payment.findOne({
    communityId: subscription.communityId,
    kind: 'community',
    status: { $in: ['pending_review', 'processing'] },
  });
  return communityRuntime.processCommunitySubscriptionMaintenance(sock, now, async subscription =>
    Boolean(await hasPendingRenewal(subscription))
  );
}

async function processBillingMaintenance(sock, modelOverrides, now = new Date()) {
  const { Subscription, Payment } = getModelSet(modelOverrides);
  const result = await Subscription.find({ status: 'active' });
  const rows = Array.isArray(result) ? result : [];
  const remindersBefore = new Date(now.getTime() + REMINDER_WINDOW_MS);

  for (const sub of rows) {
    // Grupos incluídos permanentemente no VIP não têm cobrança nem vencimento.
    if (isIncludedVipGroup(sub.groupId)) continue;
    const expiresAt = new Date(sub.expiresAt);
    if (Number.isNaN(expiresAt.getTime())) continue;

    if (expiresAt <= now) {
      if (Payment && typeof Payment.findOne === 'function') {
        const renewalAwaitingReview = await Payment.findOne({
          groupId: sub.groupId,
          kind: 'renewal',
          status: { $in: ['pending_review', 'processing'] },
        });
        // A pessoa já informou o pagamento e aguarda conferência: preserve
        // o acesso durante a análise manual para não remover o Tico do grupo.
        if (renewalAwaitingReview) continue;
      }

      const expired = await Subscription.findOneAndUpdate(
        { _id: sub._id, status: 'active', expiresAt: { $lte: now } },
        { $set: { status: 'expired' } },
        { returnDocument: 'after' }
      );
      if (!expired) continue;
      invalidateVipSubscriptionCache(sub.groupId);
      await sock.sendMessage(sub.groupId, {
        text: billingCard('MENSALIDADE VENCIDA', [
          '⌛ A mensalidade deste grupo venceu e o acesso do Tico foi encerrado.',
          'Para reativar, o responsável deve enviar um convite atualizado no privado e depois usar *!renovar ' + sub.groupId + '*.',
        ], '⌛'),
      }).catch(() => {});
      if (typeof sock.groupLeave === 'function') {
        await sock.groupLeave(sub.groupId).catch(error => {
          console.error('[cobranca] Não foi possível sair do grupo após vencimento:', error.message);
        });
      }
      if (sub.ownerJid) {
        await sock.sendMessage(sub.ownerJid, {
          text: billingCard('MENSALIDADE VENCIDA', [
            '⌛ A mensalidade do grupo *' + (sub.groupName || sub.groupId) + '* venceu.',
            'Envie um convite atualizado ao Tico no privado e depois solicite a renovação com *!renovar ' + sub.groupId + '*.',
          ], '⌛'),
        }).catch(() => {});
      }
      continue;
    }

    if (expiresAt <= remindersBefore) {
      const reminder = await Subscription.findOneAndUpdate(
        {
          _id: sub._id, status: 'active', expiresAt,
          reminderForExpiry: { $ne: expiresAt },
        },
        { $set: { reminderForExpiry: expiresAt } },
        { returnDocument: 'after' }
      );
      if (!reminder) continue;
      await sock.sendMessage(sub.groupId, {
        text: billingCard('LEMBRETE DE RENOVAÇÃO', [
          '⏰ Atenção: a mensalidade deste grupo está próxima do vencimento.',
          '📅 Data de vencimento: *' + expiresAt.toLocaleDateString('pt-BR', { timeZone: TZ }) + '*.',
          'Para manter o Tico no grupo, solicite a renovação no privado com *!renovar ' + sub.groupId + '*.',
        ], '⏰'),
      }).catch(() => {});
      if (sub.ownerJid) {
        await sock.sendMessage(sub.ownerJid, {
          text: billingCard('LEMBRETE DE RENOVAÇÃO', [
            '⏰ A mensalidade do grupo *' + (sub.groupName || sub.groupId) + '* vence em *' +
              expiresAt.toLocaleDateString('pt-BR', { timeZone: TZ }) + '*.',
            'Renove antes do vencimento pelo privado com *!renovar ' + sub.groupId + '*.',
          ], '⏰'),
        }).catch(() => {});
      }
    }
  }
}

module.exports = {
  ADMIN_PHONE, ADMIN_JID, PIX_RANDOM_KEY, PIX_KEY_DISPLAY, PLANS, ADMIN_COMMANDS, USER_COMMANDS,
  formatMoney, extractGroupInviteCode, extractGroupInviteDetails, parseGroupInviteExpiration,
  getConfiguredPixKey, addOneCalendarMonth, addCalendarMonths, formatMonthDuration, parseCommand, buildIdentity,
  isAuthorizedAdminSender, planFromInput, paymentStatusLabel,
  handleBillingMessage, processBillingMaintenance, processCommunityBillingMaintenance, handlePanelAdminAction,
  _helpers: { plansResponse, inviteResponse, decorarMensagemPagamento, getOwnerQuery, newRequestId, handleInviteMessage },
};
