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
  router.get('/groups/:jid/members', scoped('read', async (req, res, ctx) => {
    const participants = ctx.metadata.participants;
    const fullPlan = (await planStatus(ctx)) === 'full';
    const allIds = [...new Set(participants.flatMap(getParticipantJids))];
    const accounts = await Usuario.find({ idWhatsApp: { $in: allIds } }).select('idWhatsApp nome displayName username').lean();
    const accountMap = new Map(accounts.map(a => [a.idWhatsApp, a]));
    const rows = participants.map(p => {
      const ids = getParticipantJids(p);
      const account = ids.map(id => accountMap.get(id)).find(Boolean);
      const ref = memberRef(ctx.jid, p, getJwtSecret());
      const name = validarNomeExibicao(account?.displayName || account?.nome || p.name || p.notify || '', ids);
      const protectedTarget = protectParticipant(ctx, p);
      return { ref, name: name || 'Participante', role: participantRole(p, ctx.metadata),
        canRemove: Boolean(name && ref && fullPlan && ctx.canConfigure && ctx.botAdmin && !protectedTarget) };
    }).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    const page = Math.max(1, Math.min(100, Number.parseInt(req.query.page, 10) || 1));
    const q = String(req.query.q || '').slice(0, 80).trim().toLocaleLowerCase('pt-BR');
    const nameCounts = new Map();
    for (const row of rows) nameCounts.set(row.name, (nameCounts.get(row.name) || 0) + 1);
    for (const row of rows) if (nameCounts.get(row.name) !== 1) row.canRemove = false;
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
    const auditSaved = await auditWrite(ctx, 'remover-participante', success ? 'concluida' : 'falha');
    if (!success) return res.status(409).json({ error: 'O WhatsApp não confirmou a remoção.', auditSaved });
    res.json({ ok: true, auditSaved });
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
