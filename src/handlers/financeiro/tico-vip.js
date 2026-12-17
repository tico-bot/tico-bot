'use strict';

const crypto = require('crypto');
const { isAdmin } = require('../grupo/helpers');
const { normalizarJid } = require('../../utils/identity/identity');
const { TZ } = require('../../utils/config/tempo');
const { montarCartaoTico } = require('../diversao/tico-ui');
const {
  TICO_VIP_INCLUDED_GROUPS,
  isIncludedVipGroup,
  getIncludedVipGroupsForOwner,
} = require('../../config/tico-vip-groups');

const ADMIN_JID = '5565993354137@s.whatsapp.net';
const PREFIXES = ['!', '.', '/', ',', '#'];
const MAX_BACKUPS_PER_GROUP = 5;
const AUTO_BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
const VIP_SUBSCRIPTION_CACHE_MS = 10 * 1000;
const VIP_SUBSCRIPTION_CACHE_MAX = 500;
const vipSubscriptionCache = new Map();

const CONFIG_FIELDS = [
  'nomeGrupo', 'nomeCustom', 'prefixo',
  'antiLink', 'linksPermitidos', 'admsPermissao', 'autoSticker',
  'slowModeAtivo', 'slowModeSegundos', 'antiFloodAtivo', 'antiFloodLimite', 'antiFloodJanelaMs',
  'sistemaAniversario', 'sistemaPet', 'sistemaGold', 'medievalAtivo', 'republicaAtivo',
  'botAtivo', 'xpAtivo', 'rankingSemanal',
  'atividadeSemanalAtiva', 'atividadeMinimaSemanal',
  'boasVindasFotoAtivo', 'boasVindasTextoAtivo',
  'boasVindasFotoMensagem', 'boasVindasTextoMensagem', 'boasVindasFotoFundo',
  'bemVindoAtivo', 'bemVindoMensagem', 'boasVindas',
  'regras',
];

function parseVipCommand(text) {
  const value = String(text || '').trim();
  for (const prefix of PREFIXES) {
    if (!value.startsWith(prefix)) continue;
    const match = value.slice(prefix.length).match(/^(backupvip|restaurarvip|suportevip|vipchamados|vipresolver)(?:\s+([\s\S]*))?$/i);
    if (!match) continue;
    return {
      prefix,
      name: match[1].toLowerCase(),
      rawArgs: String(match[2] || '').trim(),
    };
  }
  return null;
}

function billingModels(overrides = {}) {
  return overrides.billing || require('../../models/billing/TicoBilling');
}

function vipModels(overrides = {}) {
  return overrides.vip || require('../../models/billing/TicoVip');
}

function configModel(overrides = {}) {
  return overrides.GrupoConfig || require('../../models/groups/GrupoConfig');
}

function billingCard(title, lines, icon = '👑') {
  const content = Array.isArray(lines) ? lines : [String(lines ?? '')];
  return montarCartaoTico([
    icon + ' *' + title + '*',
    ...content.map(value => String(value ?? '').replace(/\s+$/u, '')),
  ].join('\n'));
}

function snapshotFromConfig(config) {
  const snapshot = {};
  for (const field of CONFIG_FIELDS) {
    if (config && config[field] !== undefined) {
      const value = config[field];
      snapshot[field] = Array.isArray(value) ? [...value] : value;
    }
  }
  return snapshot;
}

async function resolveQuery(query, select = null) {
  let current = query;
  if (select && current && typeof current.select === 'function') current = current.select(select);
  if (current && typeof current.lean === 'function') current = current.lean();
  return await current;
}

async function findActiveVipSubscription(Subscription, groupId, now = new Date()) {
  if (!Subscription || typeof Subscription.findOne !== 'function') return null;
  const subscription = await Subscription.findOne({
    groupId,
    plan: 'support',
    status: 'active',
    expiresAt: { $gt: now },
  });
  if (!subscription || subscription.plan !== 'support' || subscription.status !== 'active' ||
      !(new Date(subscription.expiresAt).getTime() > now.getTime())) return null;
  return subscription;
}

async function isVipGroupActive(groupId, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  if (typeof groupId !== 'string' || !groupId.endsWith('@g.us')) return false;
  if (isIncludedVipGroup(groupId)) return true;

  const useCache = !options.Subscription && options.skipCache !== true;
  const cached = useCache ? vipSubscriptionCache.get(groupId) : null;
  if (cached && cached.cacheUntil > now.getTime() &&
      (!cached.expiresAt || cached.expiresAt > now.getTime())) return cached.active;

  try {
    const Subscription = options.Subscription || billingModels().Subscription;
    const subscription = await findActiveVipSubscription(Subscription, groupId, now);
    const expiresAt = subscription ? new Date(subscription.expiresAt).getTime() : null;
    const active = Boolean(subscription && Number.isFinite(expiresAt) && expiresAt > now.getTime());
    if (useCache) {
      cacheVipSubscription(groupId, {
        active,
        expiresAt: active ? expiresAt : null,
        cacheUntil: now.getTime() + VIP_SUBSCRIPTION_CACHE_MS,
      }, now.getTime());
    }
    return active;
  } catch (error) {
    if (useCache) {
      cacheVipSubscription(groupId, {
        active: false,
        expiresAt: null,
        cacheUntil: now.getTime() + 3000,
      }, now.getTime());
    }
    console.error('[TicoVIP] Não foi possível verificar a assinatura do grupo:', error.message);
    return false;
  }
}

function cacheVipSubscription(groupId, value, now) {
  if (vipSubscriptionCache.size >= VIP_SUBSCRIPTION_CACHE_MAX) {
    for (const [key, entry] of vipSubscriptionCache) {
      if (entry.cacheUntil <= now) vipSubscriptionCache.delete(key);
    }
    if (vipSubscriptionCache.size >= VIP_SUBSCRIPTION_CACHE_MAX) {
      vipSubscriptionCache.delete(vipSubscriptionCache.keys().next().value);
    }
  }
  vipSubscriptionCache.set(groupId, value);
}

function invalidateVipSubscriptionCache(groupId) {
  if (groupId) vipSubscriptionCache.delete(groupId);
  else vipSubscriptionCache.clear();
}

async function pruneBackups(Backup, groupId) {
  if (typeof Backup.find !== 'function' || typeof Backup.deleteMany !== 'function') return;
  const all = await Backup.find({ groupId });
  if (!Array.isArray(all) || all.length <= MAX_BACKUPS_PER_GROUP) return;
  all.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  const excessIds = all.slice(MAX_BACKUPS_PER_GROUP).map(item => item._id).filter(Boolean);
  if (excessIds.length) await Backup.deleteMany({ _id: { $in: excessIds }, groupId });
}

async function createBackup(Backup, GrupoConfig, groupId, createdBy, source = 'manual') {
  const config = await resolveQuery(
    GrupoConfig.findOne({ idGrupo: groupId }),
    '+boasVindasFotoFundo'
  );
  const snapshot = snapshotFromConfig(config || {});
  const backup = await Backup.create({ groupId, createdBy, source, snapshot });
  await pruneBackups(Backup, groupId);
  return backup;
}

async function listBackups(Backup, groupId) {
  const records = await Backup.find({ groupId });
  return (Array.isArray(records) ? records : [])
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
}

async function processVipBackupMaintenance(sock, overrides = {}, now = new Date()) {
  const { Subscription } = billingModels(overrides);
  const { Backup } = vipModels(overrides);
  const GrupoConfig = configModel(overrides);
  const subscriptions = await Subscription.find({
    plan: 'support',
    status: 'active',
    expiresAt: { $gt: now },
  });
  const eligibleGroups = new Map();
  for (const subscription of Array.isArray(subscriptions) ? subscriptions : []) {
    if (subscription.plan !== 'support' || subscription.status !== 'active' ||
        !(new Date(subscription.expiresAt).getTime() > now.getTime())) continue;
    eligibleGroups.set(subscription.groupId, subscription);
  }
  for (const group of TICO_VIP_INCLUDED_GROUPS) {
    if (!eligibleGroups.has(group.groupId)) {
      eligibleGroups.set(group.groupId, { groupId: group.groupId, included: true });
    }
  }
  const rows = [...eligibleGroups.values()];
  let created = 0;

  for (const subscription of rows) {
    if (!subscription.included && (
      subscription.plan !== 'support' || subscription.status !== 'active' ||
      !(new Date(subscription.expiresAt).getTime() > now.getTime())
    )) continue;
    try {
      const backups = await listBackups(Backup, subscription.groupId);
      const latest = backups[0];
      const latestAt = latest ? new Date(latest.createdAt || 0).getTime() : 0;
      if (latestAt && now.getTime() - latestAt < AUTO_BACKUP_INTERVAL_MS) continue;

      await createBackup(Backup, GrupoConfig, subscription.groupId, 'tico-automatico', 'automatic');
      created += 1;
    } catch (error) {
      console.error('[TicoVIP] Falha no backup automático de ' + subscription.groupId + ':', error.message);
    }
  }
  return { scanned: rows.length, created };
}

async function sendVipRequired(sock, msg, jid, prefix) {
  await sock.sendMessage(jid, {
    text: billingCard('RECURSO EXCLUSIVO DO TICO VIP', [
      'Este comando é exclusivo do Tico VIP e exige uma assinatura ativa neste grupo.',
      '',
      'BENEFÍCIOS',
      'Consulte os recursos, limites e instruções em *' + prefix + 'menuvip*.',
      '',
      'PLANOS',
      'Compare as opções disponíveis em *' + prefix + 'planos*.',
      '',
      'CONTRATAÇÃO',
      'O responsável pelo grupo pode solicitar o VIP com *' + prefix + 'pagamento vip* no privado.',
    ]),
  }, { quoted: msg });
}

async function handleGroupCommand(sock, msg, jid, caption, senderJid, alternateJids = [], overrides = {}) {
  const command = parseVipCommand(caption);
  if (!command || !['backupvip', 'restaurarvip'].includes(command.name)) return false;
  if (!jid || !jid.endsWith('@g.us')) return false;

  const adminCheck = overrides.isAdmin || isAdmin;
  const isGroupAdmin = await adminCheck(sock, jid, senderJid, alternateJids).catch(() => false);
  if (!isGroupAdmin) {
    await sock.sendMessage(jid, {
      text: billingCard('SOMENTE ADMINISTRADORES', [
        'Esta ação está disponível somente para administradores deste grupo.',
        '',
        'O comando *' + command.prefix + 'backupvip* cria uma cópia das configurações.',
        'O comando *' + command.prefix + 'restaurarvip* aplica a cópia mais recente.',
      ], '🔒'),
    }, { quoted: msg });
    return true;
  }

  const { Subscription } = billingModels(overrides);
  const vipActive = await isVipGroupActive(jid, { Subscription });
  if (!vipActive) {
    await sendVipRequired(sock, msg, jid, command.prefix);
    return true;
  }

  const { Backup } = vipModels(overrides);
  const GrupoConfig = configModel(overrides);

  if (command.name === 'backupvip') {
    const backup = await createBackup(Backup, GrupoConfig, jid, normalizarJid(senderJid) || senderJid || 'admin');
    const backups = await listBackups(Backup, jid);
    await sock.sendMessage(jid, {
      text: billingCard('BACKUP CRIADO', [
        '✅ As configurações atuais do grupo foram salvas.',
        '',
        'DETALHES',
        'Cópias armazenadas: *' + Math.min(backups.length, MAX_BACKUPS_PER_GROUP) + '/' + MAX_BACKUPS_PER_GROUP + '*.',
        'Criado em: *' + new Date(backup.createdAt || Date.now()).toLocaleString('pt-BR', { timeZone: TZ }) + '*.',
        '',
        'RESTAURAÇÃO',
        'Para aplicar a cópia mais recente, use *' + command.prefix + 'restaurarvip*.',
        '',
        'SEGURANÇA',
        'Antes de restaurar, o Tico salvará as configurações atuais em uma nova cópia de segurança.',
      ], '💾'),
    }, { quoted: msg });
    return true;
  }

  const backups = await listBackups(Backup, jid);
  const latest = backups[0];
  if (!latest || !latest.snapshot || typeof latest.snapshot !== 'object') {
    await sock.sendMessage(jid, {
      text: billingCard('NENHUM BACKUP ENCONTRADO', [
        'Este grupo ainda não possui uma cópia de segurança disponível.',
        '',
        'PRÓXIMO PASSO',
        'Crie a primeira cópia com *' + command.prefix + 'backupvip*.',
      ], '📂'),
    }, { quoted: msg });
    return true;
  }

  await createBackup(Backup, GrupoConfig, jid, normalizarJid(senderJid) || senderJid || 'admin', 'pre-restore');
  const restoreValues = snapshotFromConfig(latest.snapshot);
  await GrupoConfig.findOneAndUpdate(
    { idGrupo: jid },
    { $set: restoreValues },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );
  try { require('../../router').invalidateGrupoConfigCache(jid); } catch {}

  await sock.sendMessage(jid, {
    text: billingCard('CONFIGURAÇÕES RESTAURADAS', [
      '✅ A cópia de segurança mais recente foi aplicada ao grupo.',
      '',
      'DETALHES',
      'Backup utilizado em: *' + new Date(latest.createdAt || Date.now()).toLocaleString('pt-BR', { timeZone: TZ }) + '*.',
      '',
      'SEGURANÇA',
      'As configurações anteriores foram salvas antes da restauração. Assim, o grupo mantém uma cópia para recuperação.',
    ], '♻️'),
  }, { quoted: msg });
  return true;
}

function makeTicketId() {
  return 'VIP-' + crypto.randomBytes(4).toString('hex').toUpperCase();
}

async function handlePrivateSupport(sock, msg, jid, identity, rawArgs, prefix, overrides = {}) {
  const message = String(rawArgs || '').trim();
  if (message.length < 10 || message.length > 2000) {
    await sock.sendMessage(jid, {
      text: billingCard('SUPORTE PRIORITÁRIO VIP', [
        'Descreva o problema e informe qual ajuda ou ajuste você precisa.',
        '',
        'FORMATO',
        '*' + prefix + 'suportevip <mensagem>*',
        '',
        'EXEMPLO',
        '*' + prefix + 'suportevip Quero ajuda para configurar as boas-vindas do meu grupo.*',
        '',
        'ATENDIMENTO',
        'Sua solicitação será encaminhada ao responsável do Tico e entrará na fila prioritária.',
      ]),
    }, { quoted: msg });
    return true;
  }

  const { Subscription } = billingModels(overrides);
  const identityAliases = [...new Set([...(identity.aliases || []), identity.ownerJid].filter(Boolean))];
  const subscriptions = await Subscription.find({
    $or: [
      { ownerJid: { $in: identityAliases } },
      { ownerAliases: { $in: identityAliases } },
    ],
    plan: 'support',
    status: 'active',
    expiresAt: { $gt: new Date() },
  });
  const activeByGroup = new Map(
    (Array.isArray(subscriptions) ? subscriptions : [])
      .filter(item => item.plan === 'support' && item.status === 'active' && new Date(item.expiresAt) > new Date())
      .map(item => [item.groupId, item])
  );
  for (const group of getIncludedVipGroupsForOwner(identityAliases)) {
    if (!activeByGroup.has(group.groupId)) {
      activeByGroup.set(group.groupId, { groupId: group.groupId, groupName: group.name, included: true });
    }
  }
  const active = [...activeByGroup.values()];
  if (!active.length) {
    await sock.sendMessage(jid, {
      text: billingCard('RECURSO EXCLUSIVO DO TICO VIP', [
        'O suporte prioritário é exclusivo do Tico VIP e está disponível para responsáveis por grupos com uma assinatura ativa.',
        '',
        'BENEFÍCIOS E LIMITES',
        'Consulte as informações em *' + prefix + 'menuvip*.',
        '',
        'PLANOS',
        'Compare as opções em *' + prefix + 'planos*.',
      ]),
    }, { quoted: msg });
    return true;
  }

  const { Ticket } = vipModels(overrides);
  const existing = await Ticket.findOne({
    $or: [
      { ownerJid: { $in: identityAliases } },
      { ownerAliases: { $in: identityAliases } },
    ],
    status: 'open',
  });
  if (existing) {
    await sock.sendMessage(jid, {
      text: billingCard('SEU CHAMADO JÁ ESTÁ ABERTO', [
        'Seu pedido continua aberto e mantém a prioridade de atendimento.',
        '',
        'ACOMPANHAMENTO',
        'Código do chamado: *' + existing.ticketId + '*.',
        '',
        'PRÓXIMO PASSO',
        'Aguarde a resposta ou a conclusão deste atendimento antes de abrir outra solicitação.',
      ]),
    }, { quoted: msg });
    return true;
  }

  const ticket = await Ticket.create({
    ticketId: makeTicketId(),
    ownerJid: identity.ownerJid,
    ownerAliases: identityAliases,
    ownerPhone: identity.phone || null,
    ownerName: msg.pushName || 'Cliente VIP',
    groupIds: active.map(item => item.groupId),
    message,
    status: 'open',
  });
  const adminText = billingCard('NOVO CHAMADO — PRIORIDADE VIP', [
    'CHAMADO',
    'Código: *' + ticket.ticketId + '*',
    '',
    'CLIENTE',
    'Nome: *' + (ticket.ownerName || 'Cliente VIP') + '*',
    'Telefone: *' + (ticket.ownerPhone || 'Não informado') + '*',
    '',
    'GRUPOS VINCULADOS',
    ...active.map(item => '• ' + (item.groupName
      ? item.groupName + ' (' + item.groupId + ')'
      : item.groupId)),
    '',
    'SOLICITAÇÃO',
    ticket.message,
    '',
    'AÇÕES',
    'Consultar chamados: *' + prefix + 'vipchamados*',
    'Concluir este chamado: *' + prefix + 'vipresolver ' + ticket.ticketId + '*',
  ]);
  await sock.sendMessage(ADMIN_JID, { text: adminText });
  await sock.sendMessage(jid, {
    text: billingCard('CHAMADO VIP REGISTRADO', [
      '✅ Sua solicitação foi registrada e encaminhada ao responsável do Tico com prioridade VIP.',
      '',
      'ACOMPANHAMENTO',
      'Código do chamado: *' + ticket.ticketId + '*.',
      'O atendimento permanecerá aberto até a conclusão.',
    ]),
  }, { quoted: msg });
  return true;
}

async function handleAdminCommand(sock, msg, jid, command, overrides = {}) {
  const { Ticket } = vipModels(overrides);
  const prefix = command.prefix || '/';
  if (command.name === 'vipchamados') {
    const rows = await Ticket.find({ status: 'open' });
    const tickets = (Array.isArray(rows) ? rows : [])
      .sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0))
      .slice(0, 25);
    if (!tickets.length) {
      await sock.sendMessage(jid, {
        text: billingCard('CHAMADOS VIP', [
          'Não há chamados VIP aguardando atendimento.',
          '',
          'STATUS',
          'A fila está vazia no momento.',
        ]),
      }, { quoted: msg });
      return true;
    }
    const lines = [];
    for (const [index, ticket] of tickets.entries()) {
      lines.push(
        'CHAMADO ' + (index + 1),
        'Código: *' + ticket.ticketId + '*',
        'Cliente: *' + (ticket.ownerName || 'Cliente VIP') + '*',
        'Telefone: *' + (ticket.ownerPhone || 'Não informado') + '*',
        'Aberto em: ' + new Date(ticket.createdAt || Date.now()).toLocaleString('pt-BR', { timeZone: TZ }),
        'Solicitação: ' + String(ticket.message || '').slice(0, 180),
        ''
      );
    }
    lines.push(
      'PRÓXIMA AÇÃO',
      'Para concluir um chamado, use *' + prefix + 'vipresolver CODIGO*.'
    );
    await sock.sendMessage(jid, { text: billingCard('CHAMADOS VIP EM ABERTO', lines) }, { quoted: msg });
    return true;
  }

  if (command.name === 'vipresolver') {
    const ticketId = String(command.rawArgs || '').trim().toUpperCase();
    if (!/^VIP-[A-F0-9]{8}$/.test(ticketId)) {
      await sock.sendMessage(jid, {
        text: billingCard('CONCLUIR CHAMADO VIP', [
          'Informe um código válido para concluir o chamado.',
          '',
          'FORMATO',
          '*' + prefix + 'vipresolver CODIGO*',
          '',
          'EXEMPLO',
          '*' + prefix + 'vipresolver VIP-1A2B3C4D*',
        ]),
      }, { quoted: msg });
      return true;
    }
    const ticket = await Ticket.findOneAndUpdate(
      { ticketId, status: 'open' },
      { $set: { status: 'resolved', resolvedAt: new Date(), resolvedBy: ADMIN_JID } },
      { returnDocument: 'after' }
    );
    if (!ticket) {
      await sock.sendMessage(jid, {
        text: billingCard('CHAMADO NÃO ENCONTRADO', [
          'Não há um chamado em aberto com esse código.',
          '',
          'PRÓXIMO PASSO',
          'Confira o identificador e consulte os chamados disponíveis com *' + prefix + 'vipchamados*.',
        ]),
      }, { quoted: msg });
      return true;
    }
    await sock.sendMessage(ticket.ownerJid, {
      text: billingCard('CHAMADO VIP CONCLUÍDO', [
        '✅ O chamado *' + ticket.ticketId + '* foi concluído pelo responsável do Tico.',
        '',
        'PRECISA DE NOVO ATENDIMENTO?',
        'Envie uma nova solicitação com *' + prefix + 'suportevip <mensagem>*.',
      ]),
    }).catch(() => {});
    await sock.sendMessage(jid, {
      text: billingCard('CHAMADO CONCLUÍDO', [
        '✅ O chamado *' + ticket.ticketId + '* foi encerrado.',
        'O cliente foi notificado sobre a conclusão do atendimento.',
      ]),
    }, { quoted: msg });
    return true;
  }
  return false;
}

module.exports = {
  CONFIG_FIELDS,
  parseVipCommand,
  snapshotFromConfig,
  findActiveVipSubscription,
  isVipGroupActive,
  invalidateVipSubscriptionCache,
  handleGroupCommand,
  handlePrivateSupport,
  handleAdminCommand,
  processVipBackupMaintenance,
  _helpers: { createBackup, listBackups, pruneBackups, makeTicketId },
};
