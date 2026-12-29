'use strict';

const crypto = require('node:crypto');
const { resolveIdentityMappings, resolveCanonicalUserId, normalizarJidUsuario } = require('../utils/identity');
const { ADMIN_JID } = require('../handlers/financeiro/cobranca/config');
const { Ticket } = require('../models/billing/TicoVip');
const Usuario = require('../models/Usuario');
const Notification = require('../models/Notification');

const states = { open: 'Aberto', review: 'Em análise', waiting: 'Aguardando resposta', resolved: 'Resolvido', closed: 'Encerrado' };
const categories = { suporte: 'Suporte técnico', bug: 'Relato de bug', sugestao: 'Sugestão', avaliacao: 'Avaliação', privacidade: 'Privacidade e dados' };
const privacyRequests = Object.freeze({ access: 'Acesso e cópia de dados', correction: 'Correção de dados', deletion: 'Eliminação ou anonimização', restriction: 'Bloqueio ou oposição', consent: 'Revogação de consentimento', review: 'Revisão de decisão automatizada', other: 'Outros direitos e dúvidas' });
const active = ['open', 'review', 'waiting'];
const protocol = /^VIP-[A-F0-9]{8}$/;

function check(condition, message, status = 400) {
  if (!condition) throw Object.assign(new Error(message), { supportStatus: status });
}

function field(value, max, min = 0) {
  check(typeof value === 'string' && value.trim().length >= min && value.length <= max, 'Texto inválido. Use de ' + min + ' a ' + max + ' caracteres.');
  return value.trim();
}

async function identity(rawId, displayName) {
  const id = normalizarJidUsuario(rawId);
  check(id, 'Identidade inválida.', 403);
  const mappings = await resolveIdentityMappings([id], { verifiedOnly: true });
  const aliases = [...new Set([id, ...mappings.flatMap(row => [row.pn, row.lid])])];
  const profiles = await Usuario.find({ idWhatsApp: { $in: aliases } }).select('idWhatsApp username displayName nome').lean();
  const usersByJid = new Map(profiles.map(row => [row.idWhatsApp, row]));
  const ownerJid = await resolveCanonicalUserId(aliases.find(value => value.endsWith('@lid')) || id, { identityMappings: mappings, usersByJid });
  const user = usersByJid.get(ownerJid);
  return { ownerJid, aliases, name: user?.displayName || user?.nome || user?.username || displayName || 'Usuário' };
}

function scope(person) {
  return { ownerJid: { $in: person.aliases } };
}

function digest(...values) {
  return crypto.createHash('sha256').update(JSON.stringify(values)).digest('hex');
}

async function notify(ticket, role) {
  try {
    // Solicitações de privacidade não são enviadas ao destinatário financeiro.
    const owner = String(process.env.TICO_SUPPORT_OWNER_JID || '').trim();
    if (role !== 'admin' && ticket.category === 'privacidade' && !/^\d+@(?:lid|s\.whatsapp\.net)$/.test(owner)) return;
    const recipientId = (await identity(role === 'admin' ? ticket.ownerJid : ticket.category === 'privacidade' ? owner : ADMIN_JID)).ownerJid;
    await Notification.create({ recipientId, type: 'support_update', resourceId: ticket.ticketId });
  } catch {
    console.warn('[Suporte] Notificação indisponível.');
  }
}

async function groups(person, overrides) {
  return require('../handlers/financeiro/tico-vip').supportGroups(person.aliases, overrides);
}

function basicGroups(person) {
  return { ownerJid: { $in: person.aliases }, plan: 'basic', status: 'active', expiresAt: { $gt: new Date() } };
}

async function relatedGroups(person) {
  const { Subscription } = require('../models/billing/TicoBilling');
  const basic = await Subscription.find(basicGroups(person)).select('groupId groupName').lean();
  return [...await groups(person), ...basic];
}

async function open(person, input, overrides = {}) {
  const model = overrides.vip?.Ticket || Ticket;
  const { category, rating } = input;
  check(typeof category === 'string' && Object.hasOwn(categories, category), 'Tipo inválido.');
  const evaluation = category === 'avaliacao';
  const privacy = category === 'privacidade';
  const privacyRequest = input.privacyRequest;
  check(privacy ? typeof privacyRequest === 'string' && Object.hasOwn(privacyRequests, privacyRequest) : privacyRequest === undefined, 'Direito de privacidade inválido.');
  check(!privacy || !overrides.vipOnly, 'Solicitações de privacidade não dependem de plano.');
  check(evaluation ? Number.isInteger(rating) && rating >= 1 && rating <= 5 : rating === undefined, 'Use uma nota inteira de 1 a 5 somente em avaliações.');
  const message = field(input.message ?? '', 2000, evaluation || privacy ? 0 : 10) || (privacy ? 'Solicitação de exercício de direito registrada.' : 'Avaliação ' + rating + '/5');
  const subject = privacy ? privacyRequests[privacyRequest] : field(input.subject ?? message.slice(0, 100), 120, 1);
  const relatedGroup = field(input.relatedGroup ?? '', 60);
  check(!privacy || !relatedGroup, 'Solicitações de privacidade não precisam de grupo.');
  const eligible = privacy ? [] : await groups(person, overrides);
  if (relatedGroup && !eligible.some(row => row.groupId === relatedGroup)) {
    const { Subscription } = require('../models/billing/TicoBilling');
    const allowed = await Subscription.exists({ ...basicGroups(person), groupId: relatedGroup });
    check(allowed, 'Grupo indisponível para esta conta.', 403);
  }
  check(!overrides.vipOnly || eligible.length, 'RECURSO EXCLUSIVO DO TICO VIP', 403);
  const now = Date.now();
  const signature = privacy ? [person.ownerJid, category, privacyRequest, subject, message] : [person.ownerJid, category, subject, message, rating, relatedGroup];
  const requestKey = digest(...signature, Math.floor(now / 60000));
  const lookup = overrides.vipOnly
    ? { ...scope(person), status: { $in: active }, priority: { $ne: 'normal' }, category: { $in: [null, 'suporte'] } }
    : { ...scope(person), requestKey: { $in: [requestKey, digest(...signature, Math.floor(now / 60000) - 1)] }, createdAt: { $gt: new Date(now - 60000) } };
  const existing = await model.findOne(lookup);
  if (existing) return { ticket: existing, repeated: true };
  if (model === Ticket) {
    const recent = await Ticket.countDocuments({ ...scope(person), createdAt: { $gt: new Date(now - 60000) } }).limit(5);
    check(recent < 5, 'Aguarde um minuto antes de abrir outro chamado.', 429);
  }
  const ticketId = require('../handlers/financeiro/tico-vip').makeTicketId();
  const data = { ticketId, requestKey, category, subject, message, rating, relatedGroup, ...(privacy && { privacyRequest }),
    ownerJid: person.ownerJid, ownerAliases: person.aliases, ownerName: person.name,
    ownerPhone: privacy ? undefined : person.aliases.find(id => id.endsWith('@s.whatsapp.net'))?.split('@')[0],
    priority: eligible.length ? 'vip' : 'normal', groupIds: overrides.vipOnly ? eligible.map(row => row.groupId) : relatedGroup ? [relatedGroup] : [],
    status: 'open' };
  let ticket;
  try {
    ticket = await model.create(data);
  } catch (error) {
    if (error.code !== 11000) throw error;
    const duplicate = await model.findOne({ requestKey });
    if (!duplicate) throw error;
    return { ticket: duplicate, repeated: true };
  }
  if (model === Ticket) await notify(ticket, 'customer');
  return { ticket, repeated: false, eligible };
}

async function detail(person, ticketId, admin = false) {
  check(protocol.test(ticketId), 'Protocolo inválido.');
  const ticket = await Ticket.findOne({ ...(admin ? {} : scope(person)), ticketId });
  check(ticket, 'Chamado não encontrado.', 404);
  return ticket;
}

async function change(person, ticketId, input, admin = false, model = Ticket, { allowPrivacyAdmin = false } = {}) {
  check(protocol.test(ticketId), 'Protocolo inválido.');
  const role = admin ? 'admin' : 'customer';
  const action = input.action;
  check(action === 'reply' || (admin && ['review', 'waiting', 'resolved', 'closed'].includes(action)), 'Ação inválida.');
  const message = field(input.message ?? '', 2000, ['reply', 'waiting'].includes(action) ? 1 : 0);
  const status = action === 'reply' ? (admin ? 'waiting' : 'review') : action;
  const allowed = action === 'closed' ? [...active, 'resolved'] : active;
  const at = new Date();
  const key = digest(person.ownerJid, role, message, action);
  const filter = { ...(admin ? {} : scope(person)), ...(admin && !allowPrivacyAdmin ? { category: { $ne: 'privacidade' } } : {}), ticketId, status: { $in: allowed },
    history: { $not: { $elemMatch: { key, at: { $gt: new Date(+at - 60000) } } } } };
  const set = { status };
  if (status === 'resolved') Object.assign(set, { resolvedAt: at, resolvedBy: person.ownerJid });
  if (!admin) {
    const minute = new Date(+at - 60000);
    const recent = await Ticket.aggregate([
      { $match: { ...scope(person), 'history.at': { $gte: minute } } },
      { $unwind: '$history' },
      { $match: { 'history.role': 'customer', 'history.at': { $gte: minute } } },
      { $limit: 10 }, { $count: 'count' },
    ]);
    check((recent[0]?.count || 0) < 10, 'Aguarde um minuto antes de responder.', 429);
  }
  const event = { at, actor: person.ownerJid, role, status, message, key };
  const ticket = await model.findOneAndUpdate(filter, { $set: set, $push: { history: event } }, { returnDocument: 'after' });
  check(ticket, 'Chamado indisponível, finalizado ou envio repetido.', 409);
  if (model === Ticket) await notify(ticket, role);
  return ticket;
}

function view(ticket, admin = false) {
  const { ticketId, subject, message, category, priority, status, createdAt, updatedAt, resolvedAt, rating, relatedGroup } = ticket;
  return { ticketId, subject: subject || message.slice(0, 100), message, category: category || 'suporte',
    priority: priority || 'vip', status, createdAt, updatedAt, resolvedAt, rating, relatedGroup,
    ...(category === 'privacidade' && { privacyRequest: ticket.privacyRequest }),
    ...(admin && { ownerName: ticket.ownerName, ownerJid: ticket.ownerJid, resolvedBy: ticket.resolvedBy }),
    history: (ticket.history || []).map(event => ({ at: event.at, role: event.role || 'admin', message: event.message,
      status: event.status, ...(admin && { actor: event.actor }) })) };
}

async function list(person, query, directory) {
  const admin = Boolean(directory);
  const filter = admin ? {} : scope(person);
  const page = Number(query.page ?? 1);
  check(query.limit === undefined && Number.isInteger(page) && page > 0 && page <= 10000, 'Página inválida.');
  const limit = 12;
  for (const [name, options] of Object.entries({ status: Object.keys(states), category: Object.keys(categories), priority: ['normal', 'vip'] })) {
    const value = query[name];
    if (!value) continue;
    check(options.includes(value), 'Filtro inválido.');
    filter[name] = (value === 'vip' || value === 'suporte') ? { $in: [value, null] } : value;
  }
  if (query.days) {
    check(['7', '30', '90'].includes(query.days), 'Período inválido.');
    filter.createdAt = { $gte: new Date(Date.now() - Number(query.days) * 86400000) };
  }
  const q = field(query.q ?? '', 80);
  if (q) {
    const escaped = q.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
    filter.$or = [{ ticketId: new RegExp('^' + escaped, 'i') }];
    if (admin) {
      filter.$or.push({ ownerName: new RegExp(escaped, 'i') });
      if (q.length >= 3 && !/^VIP-/i.test(q)) {
        const result = await directory.buscar({ q, page: 1, limit: 50 });
        filter.$or.push({ ownerJid: { $in: result.usuarios.flatMap(row => [row.idWhatsApp, ...row.aliases]) } });
      }
    }
  }
  const orders = { recent: { updatedAt: -1 }, oldest: { createdAt: 1 }, priority: { privacyQueue: -1, priority: -1, updatedAt: 1 } };
  const order = query.order || (admin ? 'priority' : 'recent');
  check(typeof order === 'string' && Object.hasOwn(orders, order), 'Ordem inválida.');
  const pipeline = [{ $match: filter }, { $addFields: { priority: { $ifNull: ['$priority', 'vip'] }, category: { $ifNull: ['$category', 'suporte'] }, privacyQueue: { $cond: [{ $eq: ['$category', 'privacidade'] }, 1, 0] } } },
    { $facet: {
      rows: [{ $sort: { ...orders[order], _id: 1 } }, { $skip: (page - 1) * limit }, { $limit: limit }, { $project: { history: 0 } }],
      counts: [{ $group: { _id: { status: '$status', category: '$category', priority: '$priority' }, count: { $sum: 1 } } }],
    } }];
  const [data] = await Ticket.aggregate(pipeline).option({ maxTimeMS: 5000 });
  return { page, limit, total: data.counts.reduce((total, row) => total + row.count, 0), counts: data.counts, rows: data.rows.map(row => view(row, admin)) };
}

function vipQueue(model = Ticket) {
  return model.find({ status: { $in: active }, priority: { $ne: 'normal' }, category: { $ne: 'privacidade' } }).sort({ createdAt: 1 }).limit(25);
}

module.exports = { vipQueue, identity, relatedGroups, open, detail, list, change, view, states, categories, privacyRequests, protocol, active };
