'use strict';

const { normalizarGroupId } = require('./contexto');
const { isGroupJid } = require('../../identity');
const { logError } = require('../../logging');

const FEATURES = Object.freeze({
  league:Object.freeze({enabledEnv:'TICO_CREATURES_LEAGUE_ENABLED',groupsEnv:'TICO_CREATURES_LEAGUE_GROUPS'}),
  commerce: Object.freeze({ enabledEnv: 'TICO_CREATURES_COMMERCE_ENABLED', groupsEnv: 'TICO_CREATURES_COMMERCE_GROUPS' }),
  exploration: Object.freeze({
    enabledEnv: 'TICO_CREATURES_EXPLORATION_ENABLED',
    groupsEnv: 'TICO_CREATURES_EXPLORATION_GROUPS',
  }),
  progression: Object.freeze({
    enabledEnv: 'TICO_CREATURES_PROGRESS_ENABLED',
    groupsEnv: 'TICO_CREATURES_PROGRESS_GROUPS',
  }),
  team: Object.freeze({
    enabledEnv: 'TICO_CREATURES_TEAM_ENABLED',
    groupsEnv: 'TICO_CREATURES_TEAM_GROUPS',
  }),
  economy:Object.freeze({enabledEnv:'TICO_CREATURES_ECONOMY_ENABLED',groupsEnv:'TICO_CREATURES_ECONOMY_GROUPS'}),
  battle: Object.freeze({
    enabledEnv: 'TICO_CREATURES_BATTLE_ENABLED',
    groupsEnv: 'TICO_CREATURES_BATTLE_GROUPS',
  }),
});

function lerConfiguracao(feature, env = process.env) {
  const definicao = FEATURES[feature];
  if (!definicao) throw new RangeError('Funcionalidade Tico Creatures desconhecida.');

  const rawFlag=env[definicao.enabledEnv];
  const enabled = rawFlag === 'true';
  const flagValid=rawFlag===undefined||rawFlag===''||rawFlag==='true'||rawFlag==='false';
  const entradas = String(env[definicao.groupsEnv] ?? '')
    .split(',')
    .map(value => value.trim())
    .filter(Boolean);
  const groupIds = [];
  let invalidGroupEntries = 0;
  let duplicateGroupEntries = 0;

  for (const entrada of entradas) {
    const groupId = normalizarGroupId(entrada);
    if (!groupId) {
      invalidGroupEntries += 1;
      continue;
    }
    if (groupIds.includes(groupId)) {
      duplicateGroupEntries += 1;
      continue;
    }
    groupIds.push(groupId);
  }

  return {
    feature,
    enabled,
    groupIds,
    invalidGroupEntries,
    duplicateGroupEntries,
    flagValid,
    configValid: flagValid && invalidGroupEntries === 0 && duplicateGroupEntries === 0,
  };
}

function obterAtivacao(feature, groupId, env = process.env) {
  const config = lerConfiguracao(feature, env);
  const grupo = normalizarGroupId(groupId);
  return Boolean(
    config.enabled &&
    config.configValid &&
    config.groupIds.length > 0 &&
    grupo &&
    config.groupIds.includes(grupo)
  );
}

// Flags ambientais são a trava de rollout; a configuração persistida é a
// aprovação específica do grupo. Não consultar banco quando o rollout está off.
async function obterAtivacaoGrupo(feature, groupId, {
  env = process.env,
  loadConfig = id => require('../../../models/GrupoConfig').findOne({ idGrupo: id }).select('ticoCriaturasAtivo botAtivo').lean(),
  logger = logError,
} = {}) {
  const grupo = normalizarGroupId(groupId);
  if (!grupo || !isGroupJid(grupo) || !obterAtivacao(feature, grupo, env)) return false;
  try {
    const config = await loadConfig(grupo);
    return config?.ticoCriaturasAtivo === true && config.botAtivo !== false;
  } catch (error) {
    logger('TicoCriaturas.ativacao', error, 'Não foi possível confirmar a configuração do grupo');
    return false;
  }
}

function listarGruposRollout(feature, env = process.env) {
  const config=lerConfiguracao(feature,env);
  return config.enabled && config.configValid ? config.groupIds.filter(isGroupJid) : [];
}

function analisarConfiguracaoAtivacao(env = process.env) {
  return Object.keys(FEATURES).map(feature => {
    const config = lerConfiguracao(feature, env);
    let status = 'DISABLED';
    if (!config.configValid) status = 'INVALID';
    else if (config.enabled && config.groupIds.length === 0) status = 'BLOCKED';
    else if (config.enabled) status = 'CONFIGURED';

    return {
      feature,
      enabled: config.enabled,
      status,
      allowedGroupCount: config.groupIds.length,
      flagValid:config.flagValid,
      invalidGroupEntries: config.invalidGroupEntries,
      duplicateGroupEntries: config.duplicateGroupEntries,
    };
  });
}

module.exports = {
  FEATURES,
  normalizarGroupId,
  obterAtivacao,
  obterAtivacaoGrupo,
  listarGruposRollout,
  analisarConfiguracaoAtivacao,
};
