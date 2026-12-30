'use strict';

const crypto = require('node:crypto');
const express = require('express');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const GrupoConfig = require('../../models/GrupoConfig');
const CarteiraGrupo = require('../../models/CarteiraGrupo');
const BotLog = require('../../models/BotLog');
const AtividadeSemanal = require('../../models/AtividadeSemanal');
const { getParticipantJids, normalizarJidUsuario, validarNomeExibicao } = require('../../utils/identity');
const { obterSemanaAtual } = require('../../utils/atividade-semanal');
const { avaliarResultadoRemocao } = require('../../handlers/grupo/moderacao/resultados');
const { verifiedAliasesByTarget } = require('../../utils/groups/participant-operation-result');
const { getGroupAccessStatus } = require('../../services/tico-group-access-policy');
const { hasUnrestrictedTicoAccess } = require('../../config/tico-access-users');
const { createGroupPanelAccess, GroupPanelError, participantRole, participantFor } = require('../../services/tico-group-panel-access');
const { createGroupPanelConfig, publicConfig, BASE_FILTERS } = require('../../services/tico-group-panel-config');
const { listarIncidentesAuditoria, obterEventosAuditoria, parseTimelineCursor, parseTimelineLimit } = require('../../services/tico-security/anti-link-audit-query');

const { createGatilhoManager, MAX_GATILHOS_POR_GRUPO } = require('../../services/tico-security/gatilhos');
const { isMuted, muteUser, unmuteUser } = require('../../handlers/grupo/helpers');
const { clearParticipantWarnings } = require('../../handlers/grupo/moderacao/limpeza');
const schedules = require('../../services/tico-vip-comunidade/mensagens-programadas-runtime');
const { TZ } = require('../../utils/config/tempo');
const scheduleReasons = {
  NOT_OWNER: 'Somente o titular da assinatura ou concessão pode administrar mensagens programadas.',
  SUBSCRIPTION_INACTIVE: 'A assinatura comunitária está inativa.',
  DEDICATED_NUMBER_REQUIRED: 'O número dedicado ainda não foi configurado.',
  GROUP_NOT_LINKED: 'O grupo não está vinculado à assinatura desta instância.',
  INSTANCE_NOT_FOUND: 'Esta instância não possui assinatura comunitária.',
  INVALID_SCHEDULE_DATA: 'Confira os dias, o horário e o texto (até 1.000 caracteres).',
  INVALID_SCHEDULE_ID: 'Identificador inválido.', SCHEDULE_NOT_FOUND: 'Mensagem programada não encontrada.',
  SCHEDULE_LIMIT_REACHED: 'Limite de dez mensagens programadas ativas atingido.',
  INVALID_STATUS_TRANSITION: 'A mensagem não permite esta alteração de estado.',
};
function publicSchedule(s) {
  return { id: s.scheduleId, time: s.time, weekdays: s.weekdays || [], message: s.message,
    status: s.status, timeZone: s.timeZone, lastSentAt: s.lastSentAt || null };
}
function scheduleManager(jid) {
  const lifetime = schedules.getLifetimeGrantManager(jid);
  if (lifetime) return lifetime;
  if (String(process.env.TICO_INSTANCE_ROLE || 'primary').trim().toLowerCase() === 'secondary' && process.env.TICO_INSTANCE_ID) return schedules.getDefaultManager();
  return null;
}
function memberRef(jid, participant, secret) {
  const ids = getParticipantJids(participant).sort();
  if (!ids.length) return null;
  return crypto.createHmac('sha256', secret).update(JSON.stringify([jid, ids])).digest('hex');
}
function protectParticipant(access, target) {
  const ids = new Set(getParticipantJids(target));
  const configured = (access.config?.moderadores || []).map(normalizarJidUsuario);
  const botIds = [access.sock.user.id, access.sock.user.lid].map(normalizarJidUsuario).filter(Boolean);
  return participantRole(target, access.metadata) !== 'member'
    || configured.some(id => ids.has(id))
    || getParticipantJids(access.participant).some(id => ids.has(id))
    || botIds.some(id => ids.has(id));
}

function createGroupPanelRouter({ auth, getBotSock, Usuario, getJwtSecret,
  models = {}, helpers = {} }) {
  const router = express.Router();
  const Config = models.GrupoConfig || GrupoConfig;
  const Wallet = models.CarteiraGrupo || CarteiraGrupo;
  const Logs = models.BotLog || BotLog;
  const Activity = models.AtividadeSemanal || AtividadeSemanal;
  const access = createGroupPanelAccess({
    getBotSock, loadConfig: jid => Config.findOne({ idGrupo: jid }).lean(),
  });
  const config = createGroupPanelConfig({
    GrupoConfig: Config, CarteiraGrupo: Wallet,
    resetRateLimits: (jid, patch) => {
      const handler = require('../../handlers/grupo/configuracao');
      if (Object.keys(patch).some(key => key.startsWith('slowMode'))) handler.limparSlowModeDoGrupo(jid);
      if (Object.keys(patch).some(key => key.startsWith('antiFlood'))) handler.limparAntiFloodDoGrupo(jid);
    },
    syncActivity: (sock, jid) => require('../../handlers/grupo/atividade-semanal.servico').sincronizarMembrosParaAtivacao(sock, jid),
    ...helpers.config,
  });
  const triggers = helpers.triggers || createGatilhoManager({ ...(models.GatilhoGrupo ? { Model: models.GatilhoGrupo } : {}) });
  const getScheduleManager = helpers.scheduleManager || scheduleManager;
  async function planStatus(ctx, fresh = false) {
    const verifiedIds = getParticipantJids(ctx.participant).filter(id => participantFor(ctx.metadata, id) === ctx.participant);
    if (hasUnrestrictedTicoAccess(verifiedIds)) return 'full';
    return (helpers.getGroupAccessStatus || getGroupAccessStatus)(ctx.jid, { skipCache: fresh });
  }
  async function requireFullPlan(ctx) {
    const result = await planStatus(ctx, true);
    if (result === 'unavailable') throw new GroupPanelError(503, 'Não foi possível confirmar o plano do grupo.');
    if (result !== 'full') throw new GroupPanelError(403, 'Esta operação requer acesso completo do Tico neste grupo.');
  }
  const auditWrite = async (ctx, command, result) => {
    try {
      await Logs.create({ tipo: result === 'falha' ? 'warn' : 'cmd', origem: 'group-panel',
        comando: command, mensagem: 'Painel de grupos: ' + command + ' (' + result + ')',
        grupo: ctx.jid, usuario: normalizarJidUsuario(ctx.actor), timestamp: new Date() });
      return true;
    } catch (error) {
      console.error('[GroupPanel] Auditoria indisponível:', error?.message || error);
      return false;
    }
  };
  const handle = fn => async (req, res, next) => {
    try { await fn(req, res, next); }
    catch (error) {
      if (error instanceof GroupPanelError) return res.status(error.status).json({ error: error.message });
      if (error instanceof TypeError || error instanceof RangeError) return res.status(400).json({ error: 'Parâmetros inválidos.' });
      console.error('[GroupPanel]', error?.message || error);
      return res.status(503).json({ error: 'O painel está temporariamente indisponível.' });
    }
  };
  router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
  router.use(auth);
  router.use(rateLimit({ windowMs: 60000, limit: 90, standardHeaders: 'draft-7', legacyHeaders: false,
    keyGenerator: req => req.user?.idWhatsApp || ipKeyGenerator(req.ip || '0.0.0.0'),
    message: { error: 'Muitas consultas. Aguarde um minuto.' } }));
  router.use(handle(async (req, res, next) => {
    if (!req.user?.idWhatsApp || req.user.tokenType !== undefined) {
      return res.status(403).json({ error: 'Entre com sua conta para acessar o painel.' });
    }
    const account = await Usuario.findOne({ idWhatsApp: req.user.idWhatsApp })
      .select('idWhatsApp banido username passwordHash tokenVersion').lean();
    if (!account || account.banido || !account.username || !account.passwordHash ||
        Number(account.tokenVersion || 0) !== Number(req.user.tokenVersion || 0)) {
      return res.status(403).json({ error: 'Esta conta não possui acesso ao painel.' });
    }
    req.groupActor = account.idWhatsApp;
    next();
  }));
  function scoped(capability, fn) {
    return handle(async (req, res) => {
      const ctx = await access.authorize(req.groupActor, req.params.jid, capability);
      ctx.actor = req.groupActor;
      await fn(req, res, ctx);
    });
  }
  router.get('/groups', handle(async (req, res) => res.json({ groups: await access.list(req.groupActor) })));
  router.get('/groups/:jid/overview', scoped('read', async (req, res, ctx) => {
    const cfg = publicConfig(ctx.config);
    res.json({ id: ctx.jid, name: String(ctx.metadata.subject || 'Grupo sem nome').slice(0, 160),
      role: ctx.role, members: ctx.metadata.participants.length,
      admins: ctx.metadata.participants.filter(p => participantRole(p, ctx.metadata) !== 'member').length,
      botAdmin: ctx.botAdmin, canConfigure: ctx.canConfigure,
      activeFilters: BASE_FILTERS.filter(f => cfg[f.activeField]).length,
      weeklyActivity: cfg.atividadeSemanalAtiva, prefix: cfg.prefixo, plan: await planStatus(ctx) });
  }));
  router.get('/groups/:jid/config', scoped('configure', async (req, res, ctx) => {
    res.json({ config: publicConfig(ctx.config), plan: await planStatus(ctx), filters: BASE_FILTERS.map(f => ({
      title: f.title, active: f.activeField, mode: f.modeField,
    })) });
  }));
  router.patch('/groups/:jid/config', scoped('configure', async (req, res, ctx) => {
    const fields = Object.keys(req.body || {});
    if (fields.length !== 1 || fields[0] !== 'prefixo') await requireFullPlan(ctx);
    const patch = await config.update(ctx, req.body);
    const auditSaved = await auditWrite(ctx, 'configuracao', 'concluida');
    const current = await Config.findOne({ idGrupo: ctx.jid }).lean();
    res.json({ ok: true, config: publicConfig(current), updated: Object.keys(patch), auditSaved });
  }));
  router.get('/groups/:jid/automation', scoped('configure', async (req, res, ctx) => {
    const plan = await planStatus(ctx, true);
    const result = { plan, botAdmin: ctx.botAdmin, timeZone: TZ, config: publicConfig(ctx.config),
      triggers: [], triggerLimit: MAX_GATILHOS_POR_GRUPO, scheduled: { available: false, reason: 'Mensagens programadas exigem uma concessão vitalícia ou a instância dedicada do plano Comunidade.' } };
    if (plan === 'full') {
      result.triggers = (await triggers.list(ctx.jid)).map(item => ({ phrase: item.frase, response: item.resposta }));
      const manager = getScheduleManager(ctx.jid);
      if (manager) {
        const response = await manager.listSchedules({ groupId: ctx.jid, identity: scheduleIdentity(ctx) });
        result.scheduled = response.ok ? { available: true, items: response.schedules.map(publicSchedule) }
          : { available: false, reason: scheduleReasons[response.reason] || 'Não foi possível confirmar o acesso às mensagens programadas.' };
      }
    }
    res.json(result);
  }));
  function scheduleIdentity(ctx) {
    return { ownerJid: normalizarJidUsuario(ctx.actor), aliases: getParticipantJids(ctx.participant)
      .filter(id => participantFor(ctx.metadata, id) === ctx.participant) };
  }
  router.post('/groups/:jid/triggers', scoped('configure', async (req, res, ctx) => {
    await requireFullPlan(ctx);
    const { action, phrase, response, previous } = req.body || {};
    if (!['add', 'edit', 'remove'].includes(action) || Object.keys(req.body || {}).some(key => !['action','phrase','response','previous'].includes(key))) {
      throw new GroupPanelError(400, 'Operação de gatilho inválida.');
    }
    const result = await triggers.change(ctx.jid, { action, frase: phrase, resposta: response, previous, actor: ctx.actor });
    if (!result.ok) {
      const status = { missing: 404, duplicate: 409, limit: 409, conflict: 409 }[result.reason] || 400;
      const message = { missing: 'Gatilho não encontrado.', duplicate: 'Já existe um gatilho com esta frase.', limit: 'Limite de gatilhos atingido.',
        conflict: 'O grupo foi alterado ao mesmo tempo. Atualize e tente novamente.' }[result.reason] || 'Use uma frase válida (até 80 caracteres) e uma resposta (até 500 caracteres).';
      throw new GroupPanelError(status, message);
    }
    res.json({ ok: true, auditSaved: await auditWrite(ctx, 'gatilho-' + action, 'concluida') });
  }));
  router.post('/groups/:jid/schedules', scoped('configure', async (req, res, ctx) => {
    await requireFullPlan(ctx);
    const manager = getScheduleManager(ctx.jid);
    if (!manager) throw new GroupPanelError(403, 'Mensagens programadas não estão disponíveis nesta instância.');
    const { action, id, time, weekdays, message } = req.body || {};
    const common = { groupId: ctx.jid, identity: scheduleIdentity(ctx) };
    if (Object.keys(req.body || {}).some(key => !['action','id','time','weekdays','message'].includes(key))) throw new GroupPanelError(400, 'Dados não permitidos.');
    let result;
    if (action === 'add' || action === 'edit') {
      if (typeof time !== 'string' || typeof message !== 'string' || !Array.isArray(weekdays) || weekdays.length > 7) throw new GroupPanelError(400, 'Horário, texto ou dias inválidos.');
      const data = { ...common, time, weekdays, message };
      if (action === 'add') result = await manager.createSchedule({ ...data, createdBy: ctx.actor });
      else result = await manager.editSchedule({ ...data, scheduleId: id });
    } else if (['pause','resume','cancel'].includes(action)) result = await manager.changeScheduleStatus({ ...common, scheduleId: id, action });
    else throw new GroupPanelError(400, 'Operação inválida.');
    if (!result.ok) {
      const status = ['NOT_OWNER','GROUP_NOT_LINKED','INSTANCE_NOT_FOUND','SUBSCRIPTION_INACTIVE','DEDICATED_NUMBER_REQUIRED','IDENTITY_REQUIRED'].includes(result.reason) ? 403
        : result.reason === 'SCHEDULE_NOT_FOUND' ? 404 : ['SCHEDULE_LIMIT_REACHED','INVALID_STATUS_TRANSITION'].includes(result.reason) ? 409 : 400;
      throw new GroupPanelError(status, scheduleReasons[result.reason] || 'Não foi possível concluir a operação.');
    }
    res.json({ ok: true, auditSaved: await auditWrite(ctx, 'mensagem-programada-' + action, 'concluida') });
  }));
  async function loadMemberDirectory(ctx) {
    const participants = ctx.metadata.participants;
    const ids = [...new Set(participants.flatMap(getParticipantJids))];
    const accounts = await Usuario.find({ idWhatsApp: { $in: ids } }).select('idWhatsApp nome displayName username warnings').lean();
    const accountMap = new Map(accounts.map(a => [a.idWhatsApp, a]));
    const governance = require('../../services/tico-group-governance');
    const entries = participants.map(p => {
      const all = getParticipantJids(p);
      const verified = all.filter(id => participantFor(ctx.metadata, id) === p);
      const matching = verified.map(id => accountMap.get(id)).filter(Boolean);
      const account = matching.length === 1 ? matching[0] : null;
      const name = validarNomeExibicao(account?.displayName || account?.nome || p.name || p.notify || '', all);
      let safe = false;
      try { governance.verifiedIds(ctx.metadata, p); safe = true; } catch { /* ambiguidades não podem ser alvo */ }
      return { participant: p, ids: verified, account, name: name || 'Participante', named: Boolean(name), safe, ref: memberRef(ctx.jid, p, getJwtSecret()) };
    });
    const nameCounts = new Map();
    for (const item of entries) nameCounts.set(item.name, (nameCounts.get(item.name) || 0) + 1);
    return entries.map(item => ({ ...item, identifiable: item.safe && item.named && nameCounts.get(item.name) === 1 }));
  }
  router.get('/groups/:jid/members', scoped('read', async (req, res, ctx) => {
    const fullPlan = (await planStatus(ctx)) === 'full';
    const entries = await loadMemberDirectory(ctx);
    const governance = require('../../services/tico-group-governance');
    const mutedRecords = (await governance.read(ctx.jid)).restrictions.filter(r => r.kind === 'mute' && governance.active(r));
    const rows = entries.map(entry => {
      const { participant: p, ids, account, name, ref } = entry;
      const muted = mutedRecords.some(r => governance.matchesIdentity(r.ids, ids));
      const manageable = Boolean(entry.identifiable && ref && fullPlan && ctx.canConfigure && !protectParticipant(ctx, p));
      const key = ctx.jid.replace(/\./g, '_');
      const warnings = account?.warnings?.get?.(key) ?? account?.warnings?.[key] ?? 0;
      return { ref, name: name || 'Participante', role: participantRole(p, ctx.metadata),
        muted, warnings: Math.max(0, Number(warnings) || 0),
        canRemove: manageable && ctx.botAdmin, canMute: manageable && (ctx.botAdmin || muted),
        canClearWarnings: manageable && Boolean(account) && Number(warnings) > 0 };
    });
    rows.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    const page = Math.max(1, Math.min(100, Number.parseInt(req.query.page, 10) || 1));
    const q = String(req.query.q || '').slice(0, 80).trim().toLocaleLowerCase('pt-BR');
    const nameCounts = new Map();
    for (const row of rows) nameCounts.set(row.name, (nameCounts.get(row.name) || 0) + 1);
    for (const row of rows) if (nameCounts.get(row.name) !== 1) row.canRemove = row.canMute = row.canClearWarnings = false;
    const filtered = q ? rows.filter(row => row.name.toLocaleLowerCase('pt-BR').includes(q)) : rows;
    res.json({ members: filtered.slice((page - 1) * 50, page * 50), total: filtered.length, page, pageSize: 50 });
  }));
  router.post('/groups/:jid/members/:ref/remove', scoped('configure', async (req, res, ctx) => {
    if (!ctx.botAdmin) throw new GroupPanelError(409, 'O Tico precisa ser administrador para remover participantes.');
    await requireFullPlan(ctx);
    if (typeof req.params.ref !== 'string' || !/^[a-f0-9]{64}$/u.test(req.params.ref)) {
      throw new GroupPanelError(400, 'Participante inválido.');
    }
    const targets = ctx.metadata.participants.filter(p => memberRef(ctx.jid, p, getJwtSecret()) === req.params.ref);
    if (targets.length !== 1 || protectParticipant(ctx, targets[0])) throw new GroupPanelError(403, 'Este participante não pode ser removido pelo painel.');
    const target = targets[0];
    const jid = normalizarJidUsuario(target.id);
    if (!jid || participantFor(ctx.metadata, jid) !== target) throw new GroupPanelError(409, 'Não foi possível confirmar o participante.');
    let success = false;
    try {
      const response = await ctx.sock.groupParticipantsUpdate(ctx.jid, [jid], 'remove');
      success = avaliarResultadoRemocao(response, [jid], verifiedAliasesByTarget(ctx.metadata, [jid]))[0]?.ok === true;
    } catch { /* report as not confirmed */ }
    await require('../../services/tico-group-governance').recordOutcome(ctx.jid, 'ban', success, getParticipantJids(target), { actor: ctx.actor }).catch(error =>
      console.error('[GroupPanel] Histórico de moderação indisponível:', error.message));
    const auditSaved = await auditWrite(ctx, 'remover-participante', success ? 'concluida' : 'falha');
    if (!success) return res.status(409).json({ error: 'O WhatsApp não confirmou a remoção.', auditSaved });
    res.json({ ok: true, auditSaved });
  }));
  router.post('/groups/:jid/members/:ref/moderate', scoped('configure', async (req, res, ctx) => {
    await requireFullPlan(ctx);
    const { action } = req.body || {};
    if (!/^[a-f0-9]{64}$/u.test(req.params.ref) || !['mute','unmute','clear-warnings'].includes(action) || Object.keys(req.body || {}).length !== 1) throw new GroupPanelError(400, 'Operação inválida.');
    const targets = ctx.metadata.participants.filter(p => memberRef(ctx.jid, p, getJwtSecret()) === req.params.ref);
    if (targets.length !== 1 || protectParticipant(ctx, targets[0])) throw new GroupPanelError(403, 'Este participante está protegido.');
    const target = targets[0], jid = normalizarJidUsuario(target.id);
    if (!jid || participantFor(ctx.metadata, jid) !== target) throw new GroupPanelError(409, 'Identidade não confirmada.');
    const ids = require('../../services/tico-group-governance').verifiedIds(ctx.metadata, target);
    if (action === 'clear-warnings') {
      const accounts = await Usuario.find({ idWhatsApp: { $in: ids } }).select('idWhatsApp').lean();
      if (accounts.length !== 1) throw new GroupPanelError(409, 'Não foi possível confirmar um registro de advertências único.');
      await clearParticipantWarnings(Usuario, ctx.jid, accounts[0].idWhatsApp);
    } else {
      if (!ctx.botAdmin && action === 'mute') throw new GroupPanelError(409, 'O Tico precisa ser administrador para silenciar.');
      if (action === 'mute' && !await isMuted(ctx.jid, jid, ids)) await muteUser(ctx.jid, jid, { identifiers: ids, actor: ctx.actor });
      if (action === 'unmute') await unmuteUser(ctx.jid, jid, ids, ctx.actor);
    }
    res.json({ ok: true, auditSaved: await auditWrite(ctx, action, 'concluida') });
  }));
  router.get('/groups/:jid/moderation', scoped('read', async (req, res, ctx) => {
    const governance = require('../../services/tico-group-governance');
    const state = await governance.read(ctx.jid);
    const entries = await loadMemberDirectory(ctx);
    const canConfigure = ctx.canConfigure && (await planStatus(ctx)) === 'full';
    const nameFor = ids => {
      const matches = entries.filter(entry => entry.safe && governance.matchesIdentity(ids.filter(Boolean), entry.ids));
      return matches.length === 1 ? matches[0].name : 'Participante não identificado';
    };
    const present = record => ({
      id: record.id, kind: record.kind, name: nameFor(record.ids),
      reason: record.reason, createdAt: record.createdAt, expiresAt: record.expiresAt,
      status: record.status === 'active' && !governance.active(record) ? 'expired' : record.status,
    });
    const status = String(req.query.status || '');
    const kind = String(req.query.kind || '');
    res.json({
      restrictions: state.restrictions.map(present).filter(r => (!status || r.status === status) && (!kind || r.kind === kind)).slice(-200),
      roles: state.roles.map(r => ({ id: r.id, name: r.name, member: nameFor(r.ids), permissions: r.permissions })),
      blocks: state.blocks.map(b => ({ id: b.id, command: b.command, member: b.ids.length ? nameFor(b.ids) : 'Todo o grupo' })),
      emergency: state.emergency ? { active: governance.active(state.emergency), expiresAt: state.emergency.expiresAt } : null,
      permissions: governance.PERMISSIONS, canConfigure, botAdmin: ctx.botAdmin,
      members: canConfigure ? entries.filter(entry => entry.identifiable && !protectParticipant(ctx, entry.participant))
        .sort((a,b) => a.name.localeCompare(b.name, 'pt-BR')).map(entry => ({ ref: entry.ref, name: entry.name })) : [],
      history: state.history.slice(-100).reverse().map(h => ({
        action: h.action, at: h.at, status: h.status, actor: h.actor ? nameFor([h.actor]) : 'Tico',
        target: Array.isArray(h.targetIds) && h.targetIds.length ? nameFor(h.targetIds) : null,
        reason: typeof h.reason === 'string' ? h.reason : null,
      })),
    });
  }));
  router.post('/groups/:jid/moderation', scoped('configure', async (req, res, ctx) => {
    await requireFullPlan(ctx);
    const governance = require('../../services/tico-group-governance');
    const body = req.body || {};
    if (Object.keys(body).some(k => !['action','ref','id','kind','reason','expiresAt','name','permissions','command','minutes'].includes(k))) throw new TypeError('Campo inválido.');
    let ids = [];
    if (body.ref) {
      if (typeof body.ref !== 'string' || !/^[a-f0-9]{64}$/u.test(body.ref)) throw new TypeError('Referência inválida.');
      const matches = ctx.metadata.participants.filter(p => memberRef(ctx.jid, p, getJwtSecret()) === body.ref);
      if (matches.length !== 1 || protectParticipant(ctx, matches[0])) throw new GroupPanelError(403, 'Participante protegido ou indisponível.');
      ids = governance.verifiedIds(ctx.metadata, matches[0]);
    }
    if (body.action === 'restrict') {
      if (!ids.length || !ctx.botAdmin) throw new GroupPanelError(409, 'Selecione um participante. O Tico precisa ser administrador.');
      if (!['mute','return'].includes(body.kind) || (body.reason != null && (typeof body.reason !== 'string' || body.reason.length > 300)) ||
          (body.expiresAt != null && typeof body.expiresAt !== 'string')) throw new TypeError('Restrição inválida.');
      await governance.restrict(ctx.jid, ids, { kind: body.kind, reason: body.reason, expiresAt: body.expiresAt, actor: ctx.actor });
    } else if (body.action === 'revoke') {
      if (!await governance.revokeById(ctx.jid, body.id, ctx.actor)) throw new GroupPanelError(404, 'Restrição não encontrada.');
    } else {
      await governance.configure(ctx.jid, ctx.actor, body, ids);
    }
    res.json({ ok: true, auditSaved: await auditWrite(ctx, 'moderation-' + body.action, 'concluida') });
  }));
  // Agenda do grupo: reutiliza autorização atual, plano e auditoria do painel.
  const agendaEvents=helpers.agendaEvents||require('../../services/tico-scheduler/agenda-events').events;
  const agendaPolls=helpers.agendaPolls||require('../../services/tico-scheduler/agenda-polls').polls;
  const agendaIdentity=helpers.agendaIdentity||require('../../services/tico-scheduler/agenda-access').agendaIdentity;
  const agendaBlocked=helpers.agendaBlocked||require('../../services/tico-scheduler/agenda-access').checkAgendaBlocked;
  router.get('/groups/:jid/agenda', scoped('read',async(req,res,ctx)=>{
    const person=await agendaIdentity(ctx.actor);
    res.json({events:await agendaEvents.list(ctx.jid,person,{history:req.query.history==='1'}),polls:await agendaPolls.list(ctx.jid),plan:await planStatus(ctx,true),timeZone:TZ,canConfigure:ctx.canConfigure});
  }));
  router.post('/groups/:jid/agenda/events',scoped('configure',async(req,res,ctx)=>{
    await requireFullPlan(ctx);const person=await agendaIdentity(ctx.actor);await agendaBlocked(person);
    const item=await agendaEvents.create(ctx.sock,ctx.jid,person,req.body||{});res.status(201).json({item,auditSaved:await auditWrite(ctx,'agenda-event-create','concluida')});
  }));
  router.patch('/groups/:jid/agenda/events/:code',scoped('configure',async(req,res,ctx)=>{
    await requireFullPlan(ctx);const person=await agendaIdentity(ctx.actor);await agendaBlocked(person);
    const item=await agendaEvents.edit(ctx.sock,ctx.jid,person,req.params.code,req.body||{});res.json({item,auditSaved:await auditWrite(ctx,'agenda-event-edit','concluida')});
  }));
  router.delete('/groups/:jid/agenda/events/:code',scoped('configure',async(req,res,ctx)=>{
    await agendaEvents.cancel(ctx.sock,ctx.jid,await agendaIdentity(ctx.actor),req.params.code);res.json({ok:true,auditSaved:await auditWrite(ctx,'agenda-event-cancel','concluida')});
  }));
  router.post('/groups/:jid/agenda/events/:code/rsvp',scoped('read',async(req,res,ctx)=>{
    const body=req.body||{};if(typeof body.notify!=='boolean'||!Number.isInteger(body.occurrence))throw new TypeError('Resposta inválida.');
    const person=await agendaIdentity(ctx.actor);if(body.notify)await agendaBlocked(person);
    res.json({item:await agendaEvents.rsvp(ctx.sock,ctx.jid,person,req.params.code,body.response,body.notify,body.occurrence)});
  }));
  router.post('/groups/:jid/agenda/polls',scoped('configure',async(req,res,ctx)=>{
    await requireFullPlan(ctx);
    if(ctx.config?.botAtivo===false)throw new GroupPanelError(403,'O Tico está desativado neste grupo.');
    if(ctx.metadata.announce&&!ctx.botAdmin)throw new GroupPanelError(409,'O grupo está fechado e o Tico não é administrador.');
    const body=req.body||{};if(body.consent!==true)throw new GroupPanelError(400,'Confirme a publicação da enquete no grupo.');
    const person=await agendaIdentity(ctx.actor);await agendaBlocked(person);
    const item=await agendaPolls.create(ctx.sock,ctx.jid,person,{question:body.question,options:body.options,multi:body.multi===true},{requestId:body.requestId});res.status(201).json({item,auditSaved:await auditWrite(ctx,'agenda-poll-create','concluida')});
  }));
  router.post('/groups/:jid/agenda/polls/:code/close',scoped('configure',async(req,res,ctx)=>{
    await agendaPolls.close(ctx.jid,req.params.code,await agendaIdentity(ctx.actor),{admin:true});res.json({ok:true,auditSaved:await auditWrite(ctx,'agenda-poll-close','concluida')});
  }));
  // Temporadas: apenas grupos e participantes autorizados; nenhuma moeda ou XP é alterado.
  const seasonService=helpers.seasonService||require('../../services/tico-season-service').seasons;
  const seasonIdentity=helpers.seasonIdentity||require('../../services/tico-user-identity-context').resolveVerifiedUserContext;
  router.get('/groups/:jid/season',scoped('read',async(req,res,ctx)=>{
    const result=await seasonService.view(ctx.sock,ctx.jid,await seasonIdentity(ctx.actor),req.query.code||null);
    res.json({...result,plan:await planStatus(ctx,true),canConfigure:ctx.canConfigure});
  }));
  router.post('/groups/:jid/season',scoped('configure',async(req,res,ctx)=>{
    await requireFullPlan(ctx);const season=await seasonService.start(ctx.sock,ctx.jid,await seasonIdentity(ctx.actor),req.body||{});
    res.status(201).json({season,auditSaved:await auditWrite(ctx,'season-start','concluida')});
  }));
  router.delete('/groups/:jid/season/:code',scoped('configure',async(req,res,ctx)=>{
    const season=await seasonService.cancel(ctx.sock,ctx.jid,await seasonIdentity(ctx.actor),req.params.code);
    res.json({season,auditSaved:await auditWrite(ctx,'season-cancel','concluida')});
  }));
  router.post('/groups/:jid/season/:code/join',scoped('read',async(req,res,ctx)=>{
    res.json(await seasonService.join(ctx.sock,ctx.jid,await seasonIdentity(ctx.actor),req.params.code,req.body?.consent));
  }));
  router.delete('/groups/:jid/season/:code/join',scoped('read',async(req,res,ctx)=>{
    res.json(await seasonService.leave(ctx.jid,await seasonIdentity(ctx.actor),req.params.code));
  }));
  router.get('/groups/:jid/activity', scoped('read', async (req, res, ctx) => {
    const week = obterSemanaAtual();
    const ids = [...new Set(ctx.metadata.participants.flatMap(getParticipantJids))];
    const rows = await Activity.find({ idGrupo: ctx.jid, semanaId: week.id, idWhatsApp: { $in: ids } })
      .select('nome mensagens violacoesAntiFlood').sort({ mensagens: -1 }).lean();
    const limit = Math.max(1, Math.min(100, Number.parseInt(req.query.limit, 10) || 50));
    res.json({ week, enabled: ctx.config?.atividadeSemanalAtiva === true,
      goal: ctx.config?.atividadeMinimaSemanal || 100,
      totalMessages: rows.reduce((sum, row) => sum + (row.mensagens || 0), 0),
      rows: rows.slice(0, limit).map(row => ({ name: validarNomeExibicao(row.nome, []) || 'Participante',
        messages: row.mensagens || 0, violations: row.violacoesAntiFlood || 0 })) });
  }));
  const statistics=helpers.statistics||require('../../services/tico-group-statistics').defaultStatistics;
  const {reportCsv}=require('../../services/tico-group-statistics');
  const templates=require('../../services/tico-group-report-templates');
  router.get('/groups/:jid/reports',scoped('read',async(req,res,ctx)=>{
    const report=await statistics.report(ctx.jid,req.query.days,ctx.metadata,ctx.sock);
    res.json({...report,canConfigure:ctx.canConfigure&&await planStatus(ctx)==='full'});
  }));
  router.get('/groups/:jid/reports/export',scoped('read',async(req,res,ctx)=>{
    const report=await statistics.report(ctx.jid,req.query.days,ctx.metadata,ctx.sock);
    res.json({filename:'tico-relatorio-'+report.days+'-dias.csv',csv:reportCsv(report)});
  }));
  router.get('/groups/:jid/reports/templates',scoped('read',async(req,res,ctx)=>{
    const plan=await planStatus(ctx,true).catch(()=>'unavailable');
    res.json({diagnostics:templates.diagnose(ctx,plan),canApply:ctx.canConfigure&&plan==='full',templates:templates.preview(ctx.jid,ctx.config)});
  }));
  router.post('/groups/:jid/reports/templates',scoped('configure',async(req,res,ctx)=>{
    await requireFullPlan(ctx);
    const {patch,expected}=templates.prepare(ctx.jid,ctx.config,req.body);
    await config.update(ctx,patch,{expected});
    res.json({ok:true,auditSaved:await auditWrite(ctx,'report-template-'+req.body.id,'concluida')});
  }));
  const board=helpers.communityBoard||require('../../services/tico-community-board').communityBoard;
  const boardIdentity=helpers.boardIdentity||require('../../services/tico-user-identity-context').resolveVerifiedUserContext;
  router.get('/groups/:jid/board',scoped('read',async(req,res,ctx)=>{
    const data=await board.list(ctx.sock,ctx.jid,await boardIdentity(ctx.actor),{review:ctx.canConfigure});
    res.json({...data,canConfigure:ctx.canConfigure&&data.canConfigure});
  }));
  router.patch('/groups/:jid/board/config',scoped('configure',async(req,res,ctx)=>{
    await requireFullPlan(ctx);
    const config=await board.configure(ctx.sock,ctx.jid,await boardIdentity(ctx.actor),req.body||{});
    res.json({config,auditSaved:await auditWrite(ctx,'board-config','concluida')});
  }));
  router.post('/groups/:jid/board/suggestions',scoped('read',async(req,res,ctx)=>{
    await requireFullPlan(ctx);
    const body=req.body||{};if(Object.keys(body).some(k=>!['text','consent','requestId'].includes(k)))throw new GroupPanelError(400,'Campos inválidos.');
    const item=await board.suggestion(ctx.sock,ctx.jid,await boardIdentity(ctx.actor),body);
    res.status(201).json({item});
  }));
  router.post('/groups/:jid/board/:code/action',scoped('read',async(req,res,ctx)=>{
    const body=req.body||{},moderation=['accept','decline','remove','restore'].includes(body.action);
    if(Object.keys(body).some(k=>!['action','active','requestId','reason'].includes(k)))throw new GroupPanelError(400,'Campos inválidos.');
    if(moderation&&!ctx.canConfigure)throw new GroupPanelError(403,'Apenas administradores podem revisar o mural.');
    const result=await board.action(ctx.sock,ctx.jid,await boardIdentity(ctx.actor),req.params.code,body);
    res.json({...result,...(moderation?{auditSaved:await auditWrite(ctx,'board-'+body.action,'concluida')}:{})});
  }));
  router.get('/groups/:jid/audit', scoped('read', async (req, res, ctx) => {
    const result = await listarIncidentesAuditoria(Logs, { ...req.query, grupo: ctx.jid });
    const changes = await Logs.find({ grupo: ctx.jid, origem: 'group-panel' })
      .select('tipo comando timestamp').sort({ timestamp: -1 }).limit(30).lean();
    res.json({ ...result, changes: changes.map(log => ({ command: log.comando, timestamp: log.timestamp, status: log.tipo === 'warn' ? 'falha' : 'concluida' })), incidentes: result.incidentes.map(item => ({
      id: item.incidenteId, first: item.primeiroEvento, last: item.ultimoEvento, count: item.quantidadeEventos,
      status: item.ultimo?.resultado || null,
    })) });
  }));
  router.get('/groups/:jid/audit/:incident', scoped('read', async (req, res, ctx) => {
    const result = await obterEventosAuditoria(Logs, { grupo: ctx.jid, incidenteId: req.params.incident,
      limite: parseTimelineLimit(req.query), cursor: parseTimelineCursor(req.query) });
    if (!result.total) throw new GroupPanelError(404, 'Incidente não encontrado.');
    res.json({ total: result.total, nextCursor: result.proximoCursor, events: result.eventos.map(e => ({
      timestamp: e.timestamp, stage: e.etapa, result: e.resultado, action: e.acao,
    })) });
  }));
  return router;
}
module.exports = { createGroupPanelRouter, memberRef, protectParticipant };
