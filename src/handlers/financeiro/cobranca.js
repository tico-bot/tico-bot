'use strict';

const crypto = require('crypto');
const { normalizarJid, extrairNumero, sameWhatsAppIdentity, gerarVariantesTelefone } = require('../../utils/identity/identity');
const { unwrapMessageContent } = require('../../utils/messaging/message-content');
const { TZ } = require('../../utils/config/tempo');
const { invalidateVipSubscriptionCache } = require('./tico-vip');
const { invalidateGroupAccessCache } = require('../../services/tico-group-access-policy');
const { isIncludedVipGroup, getIncludedVipGroupsForOwner } = require('../../config/tico-vip-groups');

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
  transfer: { label: 'Transferência de grupo', amountCents: 199, monthly: false },
});
const ADMIN_COMMANDS = new Set(['pagamentos', 'confirmarpagamento', 'recusarpagamento', 'mensalidades', 'consultarpagamento', 'vipchamados', 'vipresolver']);
const USER_COMMANDS = new Set(['planos', 'pagamento', 'paguei', 'statuspagamento', 'minhamensalidade', 'transferirgrupo', 'cancelarpagamento', 'suportevip']);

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
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new TypeError('Data inválida para vencimento.');
  const day = date.getDate();
  const targetMonth = date.getMonth() + 1;
  const lastDay = new Date(date.getFullYear(), targetMonth + 1, 0).getDate();
  date.setDate(1);
  date.setMonth(targetMonth);
  date.setDate(Math.min(day, lastDay));
  return date;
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
  if (['transferencia', 'transfer', 'transferir'].includes(normalized)) return 'transfer';
  return null;
}

function paymentStatusLabel(status, fulfillmentStatus) {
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
    '┋✦ 🔁 TRANSFERÊNCIA DE GRUPO',
    '',
    '┋• VALOR: *R$ 1,99 por transferência.*',
    '┋• Cobrança única, não mensal.',
    '┋• Transfere uma assinatura mensal ativa para outro grupo.',
    '┋• O vencimento original da assinatura é mantido.',
    '',
    '┋⟡ SOLICITAR:',
    '┋⟡ ' + prefix + 'transferirgrupo LINK_DO_NOVO_GRUPO',
    '',
    '┋━━━━━━━━━━━━━━━━━━━━',
    '┋✦ 📌 COMO CONTRATAR',
    '',
    '┋1. Escolha o Plano Básico ou o Tico VIP.',
    '┋2. Envie o comando de contratação no privado.',
    '┋3. O Tico gera um código e envia a chave PIX.',
    '┋4. Realize o pagamento e envie *' + prefix + 'paguei CODIGO*.',
    '┋5. O responsável confere o pagamento e informa a aprovação.',
    '',
    '┋━━━━━━━━━━━━━━━━━━━━',
    '┋✦ 📅 RENOVAÇÃO E CONSULTA',
    '',
    '┋• Os planos são mensais.',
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

  const pending = await models.Payment.findOne({
    ...getOwnerQuery(identity),
    status: 'approved',
    fulfillmentStatus: 'awaiting_invite',
    kind: 'new',
    plan: { $in: ['basic', 'support'] },
  });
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
      amountCents: payment.amountCents,
      status: 'active',
      startedAt: existing?.startedAt || now,
      expiresAt: alreadyRegisteredForPayment ? existing.expiresAt : addOneCalendarMonth(baseDate),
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
  const pix = getConfiguredPixKey(values.plan);
  if (!pix.key) {
    await sendBillingCard(sock, jid, 'PIX INDISPONÍVEL', [
      'Não foi possível identificar a chave Pix para esta solicitação.',
      'Confira o plano escolhido e fale com o responsável.',
    ], msg, '⚠️');
    return false;
  }

  const requestId = newRequestId();
  await models.Payment.create({
    requestId,
    ownerJid: identity.ownerJid,
    ownerAliases: identity.aliases,
    ownerPhone: identity.phone,
    ownerName: msg.pushName || 'Usuário',
    kind: values.kind,
    plan: values.plan,
    amountCents: config.amountCents,
    status: 'awaiting_payment',
    groupId: values.groupId || null,
    inviteCode: values.inviteCode || null,
    inviteLink: values.inviteLink || null,
    inviteExpiresAt: values.inviteExpiresAt || null,
  });

  const paymentLines = [
    '🧾 *DADOS DO PEDIDO*',
    'Código: *' + requestId + '*',
    'Guarde este código para acompanhar a solicitação.',
    '',
    '📦 *PLANO E VALOR*',
    'Plano: *' + config.label + '*',
    'Total: *' + formatMoney(config.amountCents) + '*' + (config.monthly ? ' por mês' : ' — pagamento único'),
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
  if (values.inviteCode) {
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
  try {
    await sendText(sock, jid, pix.key, msg);
  } catch (error) {
    console.warn('[cobranca] Não foi possível enviar a chave Pix separada:', error.message);
  }
  return true;
}

async function handlePaymentChoice(sock, msg, jid, identity, models, command) {
  const plan = planFromInput(command.args[0]);
  if (plan !== 'basic' && plan !== 'support') {
    await sendBillingCard(sock, jid, 'ESCOLHA UM SERVIÇO', [
      '🟦 *PLANO BÁSICO* — R$ 4,99 por mês, por grupo.',
      'Contratar: *' + command.prefix + 'pagamento basico*',
      '',
      '👑 *TICO VIP* — R$ 6,99 por mês, por grupo.',
      'Contratar: *' + command.prefix + 'pagamento vip*',
      '',
      '🔁 *TRANSFERÊNCIA DE GRUPO* — R$ 1,99, pagamento único.',
      'Solicitar: *' + command.prefix + 'transferirgrupo LINK_DO_NOVO_GRUPO*',
      '',
      'Consulte todos os detalhes em *' + command.prefix + 'planos*.',
    ], msg);
    return;
  }

  const requestedGroupId = command.args[1] || null;
  if (requestedGroupId && isIncludedVipGroup(requestedGroupId)) {
    await sendIncludedVipGroupNotice(sock, jid, msg, command.prefix);
    return;
  }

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
    const subscriptionIsActive = existingSubscription?.status === 'active' &&
      new Date(existingSubscription.expiresAt) > new Date();
    const created = await createPayment(sock, msg, jid, identity, models, subscriptionIsActive
      ? { kind: 'renewal', plan, groupId: intent.groupId }
      : {
        kind: 'new',
        plan,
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
  const groupArg = command.args[1] || null;
  const now = new Date();
  const selected = subscriptions.filter(item =>
    item.status === 'active' &&
    new Date(item.expiresAt) > now &&
    (!groupArg || item.groupId === groupArg)
  );
  if (!selected.length) {
    const expired = subscriptions.some(item =>
      (!groupArg || item.groupId === groupArg) &&
      (item.status !== 'active' || new Date(item.expiresAt) <= now)
    );
    if (expired) {
      await sendBillingCard(sock, jid, 'MENSALIDADE VENCIDA', [
        '⌛ A mensalidade deste grupo já venceu e o Tico já saiu dele.',
        'Envie um novo link de convite do grupo nesta conversa privada.',
        'Depois, gere um novo pedido com *' + command.prefix + 'pagamento basico* ou *' + command.prefix + 'pagamento vip* para reativar o acesso.',
      ], msg, '⌛');
      return;
    }
    await createPayment(sock, msg, jid, identity, models, {
      kind: 'new',
      plan,
    }, command.prefix);
    return;
  }
  if (selected.length > 1) {
    await sendBillingCard(sock, jid, 'MAIS DE UMA ASSINATURA', [
      'Encontrei mais de uma assinatura ativa vinculada a você.',
      'Consulte *' + command.prefix + 'minhamensalidade* e copie o ID do grupo que deseja renovar.',
      '',
      'Exemplo:',
      '*' + command.prefix + 'pagamento basico ID_DO_GRUPO*',
    ], msg, '📌');
    return;
  }

  await createPayment(sock, msg, jid, identity, models, {
    kind: 'renewal', plan, groupId: selected[0].groupId,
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
    '🗂️ Grupo: ' + (updated.groupId || updated.inviteLink || 'Convite ainda não informado'),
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
    'O Tico ainda não foi liberado/adicionado ao grupo. Você receberá uma mensagem após a análise.',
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
    'Status atual: *' + paymentStatusLabel(existing.status, existing.fulfillmentStatus) + '*.',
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
      '📦 ' + PLANS[payment.plan].label + ' — ' + formatMoney(payment.amountCents),
      '📍 Status: *' + paymentStatusLabel(payment.status, payment.fulfillmentStatus) + '*',
      '📅 Solicitação: ' + new Date(payment.createdAt || Date.now()).toLocaleString('pt-BR', { timeZone: TZ }),
      '',
      '────────────────────────'
    );
  }
  lines.pop();
  if (!id) lines.push('', 'Para consultar uma solicitação específica, use */statuspagamento CODIGO*.');
  await sendBillingCard(sock, jid, 'HISTÓRICO DE PAGAMENTOS', lines, msg, '📋');
}

async function handleMySubscriptions(sock, msg, jid, identity, models, command = {}) {
  const prefix = command.prefix || '/';
  const subscriptions = await findOwnerSubscriptions(models.Subscription, identity);
  const includedGroups = getIncludedVipGroupsForOwner(identity.aliases || []);
  if (!subscriptions.length && !includedGroups.length) {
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
      '📦 Plano contratado: *' + PLANS[sub.plan].label + '*',
      '💰 Mensalidade: *' + formatMoney(sub.amountCents) + '*',
      '📆 Vencimento: *' + new Date(sub.expiresAt).toLocaleDateString('pt-BR', { timeZone: TZ }) + '*',
      '📍 Status: *' + (isActive ? 'Ativa' : 'Vencida') + '*',
      '',
      '────────────────────────'
    );
  }
  lines.pop();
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
  if (subscriptions.length) {
    lines.push(
      '',
      '🔁 *PARA RENOVAR*',
      'Gere o PIX de renovação com *' + prefix + 'pagamento basico* ou *' + prefix + 'pagamento vip*.',
      'Se houver mais de um grupo, informe o ID do grupo que deseja renovar ao final do comando.'
    );
  } else if (includedGroups.length) {
    lines.push('', '✅ Acesso permanente nos grupos incluídos, sem renovação.');
  }
  lines.push('', 'Consulte os recursos e comandos com *' + prefix + 'menuvip*.');
  const title = includedGroups.length && !subscriptions.length
    ? 'SEUS ACESSOS VIP'
    : 'SEUS ACESSOS E MENSALIDADES';
  await sendBillingCard(sock, jid, title, lines, msg, '📅');
}

async function handleTransferRequest(sock, msg, jid, identity, models, command) {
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
      'Se tiver mais de uma assinatura ativa, informe também o ID do grupo de origem:',
      '*/transferirgrupo ID_DO_GRUPO_ATUAL LINK_DO_NOVO_GRUPO*',
      '',
      '💰 Valor: *R$ 1,99* — cobrança única.',
    ], msg, '🔁');
    return;
  }

  const subscriptions = await findOwnerSubscriptions(models.Subscription, identity);
  const active = subscriptions.filter(item => item.status === 'active' && new Date(item.expiresAt) > new Date());
  if (!oldGroupId && active.length === 1) oldGroupId = active[0].groupId;
  if (oldGroupId && isIncludedVipGroup(oldGroupId)) {
    await sendText(sock, jid, buildIncludedVipNotice([
      '✅ Este grupo já possui Tico VIP permanente, sem mensalidade.',
      'ℹ️ O benefício é vinculado a este grupo e não pode ser transferido.',
      '➡️ Para adicionar o Tico a outro grupo, consulte *' + prefix + 'planos*.',
    ]), msg);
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
    await sendBillingCard(sock, jid, 'NÃO FOI POSSÍVEL TRANSFERIR', active.length > 1
      ? [
        'Encontrei mais de uma assinatura ativa vinculada a você.',
        'Consulte */minhamensalidade* e informe o ID do grupo atual no comando.',
      ]
      : [
        'Não localizei uma assinatura ativa que possa ser transferida.',
        'A transferência só pode ser solicitada enquanto a mensalidade do grupo de origem estiver ativa.',
      ], msg, '⚠️');
    return;
  }

  await createPayment(sock, msg, jid, identity, models, {
    kind: 'transfer',
    plan: 'transfer',
    groupId: oldGroupId,
    inviteCode,
    inviteLink: 'https://chat.whatsapp.com/' + inviteCode,
  }, command.prefix);
}

async function handleAdminCommand(sock, msg, jid, models, command, vipModelOverrides = null) {
  if (command.name === 'vipchamados' || command.name === 'vipresolver') {
    return require('./tico-vip').handleAdminCommand(sock, msg, jid, command, { billing: models, vip: vipModelOverrides });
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
        '📦 ' + PLANS[payment.plan].label + ' — ' + formatMoney(payment.amountCents),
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
    if (!rows.length) {
      await sendAdminBillingCard(sock, jid, 'MENSALIDADES DO TICO', [
        'Não existem mensalidades cadastradas no sistema.',
      ], msg, '📅');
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
      '💰 Valor: ' + formatMoney(payment.amountCents),
      '📍 Status: *' + paymentStatusLabel(payment.status, payment.fulfillmentStatus) + '*',
      '📌 Etapa de ativação: ' + (payment.fulfillmentStatus || 'Não se aplica'),
      '👥 Grupo atual: ' + (payment.groupId || 'Não informado'),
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
    await sock.sendMessage(payment.ownerJid, {
      text: billingCard('PAGAMENTO NÃO APROVADO', [
        '❌ O pedido *' + payment.requestId + '* não foi aprovado após a conferência.',,
        'Fale com o responsável do Tico para conferir o motivo e receber orientação. Não envie outro PIX sem verificar antes.',,
      ], '❌'),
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
          // O PIX já foi confirmado. Remova apenas os dados do convite vencido
          // para que o próximo convite enviado seja usado na ativação.
          approvalUpdate.inviteCode = null;
          approvalUpdate.inviteLink = null;
          approvalUpdate.inviteExpiresAt = null;
          approvalUpdate.groupId = null;
          approvalUpdate.groupName = null;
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
        const base = new Date(current.expiresAt) > now ? current.expiresAt : now;
        subscription = await Subscription.findOneAndUpdate(
          { groupId: payment.groupId },
          { $set: {
            plan: payment.plan,
            amountCents: payment.amountCents,
            status: 'active',
            expiresAt: addOneCalendarMonth(base),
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
              amountCents: payment.amountCents,
              status: 'active',
              startedAt: existing?.startedAt || now,
              expiresAt: addOneCalendarMonth(now),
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
          isMonthly ? 'O acesso ao Tico está liberado por um mês. Renove antes do vencimento.' : 'A transferência para o novo grupo foi concluída.',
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
    await handleAdminCommand(sock, msg, jid, models, command, vipModelOverrides);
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
    await handlePaymentChoice(sock, msg, jid, identity, models, command);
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
    await handleMySubscriptions(sock, msg, jid, identity, models, command);
    return true;
  }
  if (command.name === 'transferirgrupo') {
    await handleTransferRequest(sock, msg, jid, identity, models, command);
    return true;
  }
  return false;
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
          'Para renovar, o responsável deve chamar o Tico no privado, enviar novamente o convite do grupo e escolher um plano com */pagamento basico* ou */pagamento vip*.',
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
            'Envie novamente o link de convite ao Tico no privado para solicitar a renovação.',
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
          'Para manter o Tico no grupo, solicite a renovação no privado antes do vencimento.',
        ], '⏰'),
      }).catch(() => {});
      if (sub.ownerJid) {
        await sock.sendMessage(sub.ownerJid, {
          text: billingCard('LEMBRETE DE RENOVAÇÃO', [
            '⏰ A mensalidade do grupo *' + (sub.groupName || sub.groupId) + '* vence em *' +
              expiresAt.toLocaleDateString('pt-BR', { timeZone: TZ }) + '*.',
            'Renove antes do vencimento para evitar a interrupção do acesso.',
          ], '⏰'),
        }).catch(() => {});
      }
    }
  }
}

module.exports = {
  ADMIN_PHONE, ADMIN_JID, PIX_RANDOM_KEY, PIX_KEY_DISPLAY, PLANS, ADMIN_COMMANDS, USER_COMMANDS,
  formatMoney, extractGroupInviteCode, extractGroupInviteDetails, parseGroupInviteExpiration,
  getConfiguredPixKey, addOneCalendarMonth, parseCommand, buildIdentity,
  isAuthorizedAdminSender, planFromInput, paymentStatusLabel,
  handleBillingMessage, processBillingMaintenance, handlePanelAdminAction,
  _helpers: { plansResponse, inviteResponse, decorarMensagemPagamento, getOwnerQuery, newRequestId, handleInviteMessage },
};
