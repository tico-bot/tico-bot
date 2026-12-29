'use strict';

const { isValidGroupPrefix, setGroupPrefix } = require('../utils/prefixos');
const { CONTENT_FILTERS, normalizarPalavraProibida } = require('./tico-security/message-filter-moderation');
const { invalidateGrupoConfigCache } = require('./tico-router/group-config-cache');
const { GroupPanelError, validGroupId } = require('./tico-group-panel-access');
const { getWelcomeMode, buildWelcomeModePatch } = require('./tico-group-welcome-config');

const { normalizarHora } = require('./tico-vip-comunidade/mensagens-programadas-utils');

const MODES = Object.freeze(['del', 'adv', 'ban', 'adv_del']);
const BASE_FILTERS = Object.freeze([
  { command: 'antilink', title: 'Anti-Link', activeField: 'antiLink', modeField: 'antiLinkMode', defaultMode: 'adv_del' },
  { command: 'antilinkgp', title: 'Anti-Link de grupos', activeField: 'antiLinkGp', modeField: 'antiLinkGpMode', defaultMode: 'ban', inherited: 'antiLink' },
  ...CONTENT_FILTERS,
]);
const BOOLEAN = new Set([
  ...BASE_FILTERS.map(item => item.activeField),
  'xpAtivo', 'slowModeAtivo',
  'antiFloodAtivo', 'gatilhosAtivo', 'autoFecharAtivo',
]);
const MODE_FIELDS = new Set(BASE_FILTERS.map(item => item.modeField));
const TEXT = new Set(['regras', 'boasVindasTextoMensagem', 'boasVindasFotoMensagem']);
const NUMBER = Object.freeze({ slowModeSegundos: [1, 3600], antiFloodLimite: [5, 50],
  antiFloodJanelaMs: [5000, 60000], atividadeMinimaSemanal: [1, 10000] });
const SAFE_FIELDS = new Set([...BOOLEAN, ...MODE_FIELDS, ...TEXT, ...Object.keys(NUMBER),
  'horaAbrir', 'horaFechar', 'prefixo', 'antiPalavrasProibidas', 'atividadeSemanalAtiva', 'boasVindasModo']);

function parseConfigPatch(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || !Object.keys(body).length) {
    throw new GroupPanelError(400, 'Nenhuma configuração foi enviada.');
  }
  const result = {};
  for (const [key, value] of Object.entries(body)) {
    if (!SAFE_FIELDS.has(key)) throw new GroupPanelError(400, 'Configuração não permitida: ' + key);
    let normalized = value;
    if (BOOLEAN.has(key) || key === 'atividadeSemanalAtiva') {
      if (typeof value !== 'boolean') throw new GroupPanelError(400, 'Valor inválido para ' + key);
    } else if (MODE_FIELDS.has(key)) {
      if (!MODES.includes(value)) throw new GroupPanelError(400, 'Consequência de moderação inválida.');
    } else if (key === 'horaAbrir' || key === 'horaFechar') {
      if (typeof value !== 'string' || (value !== '' && !normalizarHora(value))) throw new GroupPanelError(400, 'Horário inválido. Use HH:MM.');
      normalized = normalizarHora(value);
    } else if (TEXT.has(key)) {
      if (typeof value !== 'string' || value.length > 5000) throw new GroupPanelError(400, 'O texto deve conter até 5.000 caracteres.');
      normalized = value.trim() || null;
    } else if (key === 'boasVindasModo') {
      if (!['off', 'foto', 'texto'].includes(value)) throw new GroupPanelError(400, 'Modo de boas-vindas inválido.');
    } else if (key === 'prefixo') {
      if (!isValidGroupPrefix(value)) throw new GroupPanelError(400, 'Use um número ou símbolo como prefixo.');
    } else if (key === 'antiPalavrasProibidas') {
      if (!Array.isArray(value) || value.length > 100 || value.some(v => typeof v !== 'string' || v.length > 80 || !normalizarPalavraProibida(v))) {
        throw new GroupPanelError(400, 'Informe até 100 palavras ou expressões válidas, de até 80 caracteres.');
      }
      normalized = [...new Set(value.map(normalizarPalavraProibida))];
    } else {
      const [min, max] = NUMBER[key];
      if (!Number.isInteger(value) || value < min || value > max) {
        throw new GroupPanelError(400, 'Valor fora do intervalo permitido para ' + key);
      }
    }
    result[key] = normalized;
  }
  const scheduleFields = ['autoFecharAtivo', 'horaAbrir', 'horaFechar'];
  if (scheduleFields.some(key => Object.hasOwn(result, key))) {
    if (!scheduleFields.every(key => Object.hasOwn(result, key))) throw new GroupPanelError(400, 'Informe estado, abertura e fechamento juntos.');
    if ((result.autoFecharAtivo && (!result.horaAbrir || !result.horaFechar)) ||
        (result.horaAbrir && result.horaAbrir === result.horaFechar)) {
      throw new GroupPanelError(400, 'Configure dois horários diferentes antes de ativar.');
    }
  }
  // Prefix has a separate authoritative persistence/cache operation.
  if ('prefixo' in result && Object.keys(result).length !== 1) {
    throw new GroupPanelError(400, 'Salve o prefixo separadamente das outras configurações.');
  }
  return result;
}

function publicConfig(config = {}) {
  const result = {
    horaAbrir: config?.horaAbrir || '',
    horaFechar: config?.horaFechar || '',
    prefixo: config?.prefixo || '!',
    boasVindasModo: getWelcomeMode(config),
    regras: config?.regras || '',
    boasVindasTextoMensagem: config?.boasVindasTextoMensagem || '',
    boasVindasFotoMensagem: config?.boasVindasFotoMensagem || '',
    antiPalavrasProibidas: Array.isArray(config?.antiPalavrasProibidas) ? config.antiPalavrasProibidas : [],
    slowModeSegundos: config?.slowModeSegundos ?? 30,
    antiFloodLimite: config?.antiFloodLimite ?? 5,
    antiFloodJanelaMs: config?.antiFloodJanelaMs ?? 10000,
    atividadeMinimaSemanal: config?.atividadeMinimaSemanal ?? 100,
    atividadeSemanalAtiva: config?.atividadeSemanalAtiva === true,
  };
  for (const field of BOOLEAN) result[field] = config?.[field] === true;
  if (config?.antiLinkGp == null) result.antiLinkGp = result.antiLink;
  for (const filter of BASE_FILTERS) {
    const mode = config?.[filter.modeField];
    result[filter.modeField] = MODES.includes(mode) ? mode : filter.defaultMode || 'adv_del';
  }
  return result;
}

function createGroupPanelConfig({ GrupoConfig, CarteiraGrupo, savePrefix = setGroupPrefix,
  invalidate = invalidateGrupoConfigCache, resetRateLimits, syncActivity }) {
  async function update(access, body, {expected=null}={}) {
    if (!access?.canConfigure || !validGroupId(access.jid)) throw new GroupPanelError(403, 'Acesso negado.');
    const patch = parseConfigPatch(body);
    if (patch.autoFecharAtivo === true && !access.botAdmin) throw new GroupPanelError(409, 'O Tico precisa ser administrador para abrir e fechar o grupo.');
    const jid = access.jid;
    if ('prefixo' in patch) {
      await savePrefix(jid, patch.prefixo);
      invalidate(jid);
      await CarteiraGrupo.updateMany({ idGrupo: jid }, { $set: { 'config.prefixo': patch.prefixo } });
      return patch;
    }
    if (patch.atividadeSemanalAtiva === true && !access.config?.atividadeSemanalAtiva) {
      await syncActivity(access.sock, jid);
    }
    const persisted = { ...patch };
    if (Object.hasOwn(persisted, 'boasVindasModo')) {
      Object.assign(persisted, buildWelcomeModePatch(persisted.boasVindasModo));
      delete persisted.boasVindasModo;
    }
    const filter={idGrupo:jid,...(expected||{})};
    // Template previews compare only the selected fields; do not overwrite concurrent edits.
    let written;try{written=await GrupoConfig.findOneAndUpdate(filter,{ $set: persisted },
      { upsert:!expected||!access.config, setDefaultsOnInsert:true, runValidators:true,...(expected?{returnDocument:'after'}:{}) });}
    catch(error){if(expected&&error.code===11000)throw new GroupPanelError(409,'A configuração mudou. Atualize a prévia.');throw error;}
    if(expected&&written==null)throw new GroupPanelError(409,'A configuração mudou. Atualize a prévia.');
    invalidate(jid);
    if (Object.keys(patch).some(key => /^(slowMode|antiFlood)/u.test(key))) resetRateLimits(jid, patch);
    const legacy = {};
    for (const key of ['xpAtivo', 'antiLink', 'boasVindas']) {
      if (Object.hasOwn(persisted, key)) legacy['config.' + key] = persisted[key];
    }
    if (Object.keys(legacy).length) await CarteiraGrupo.updateMany({ idGrupo: jid }, { $set: legacy });
    return patch;
  }
  return { update };
}
module.exports = { createGroupPanelConfig, parseConfigPatch, publicConfig, BASE_FILTERS, MODES };
