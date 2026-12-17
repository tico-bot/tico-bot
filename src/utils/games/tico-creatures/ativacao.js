'use strict';

const FEATURES = Object.freeze({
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
  battle: Object.freeze({
    enabledEnv: 'TICO_CREATURES_BATTLE_ENABLED',
    groupsEnv: 'TICO_CREATURES_BATTLE_GROUPS',
  }),
});

function normalizarGroupId(value) {
  const groupId = String(value ?? '').trim().toLowerCase();
  return /^[^@\s]+@g\.us$/u.test(groupId) ? groupId : null;
}

function lerConfiguracao(feature, env = process.env) {
  const definicao = FEATURES[feature];
  if (!definicao) throw new RangeError('Funcionalidade Tico Creatures desconhecida.');

  const enabled = env[definicao.enabledEnv] === 'true';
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
    configValid: invalidGroupEntries === 0 && duplicateGroupEntries === 0,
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
      invalidGroupEntries: config.invalidGroupEntries,
      duplicateGroupEntries: config.duplicateGroupEntries,
    };
  });
}

module.exports = {
  FEATURES,
  normalizarGroupId,
  obterAtivacao,
  analisarConfiguracaoAtivacao,
};
