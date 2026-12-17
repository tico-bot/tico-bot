'use strict';

// Pre-flight somente de configuração: não abre MongoDB, WhatsApp nem altera ficheiros.
require('dotenv').config({ quiet: true });

const { analisarConfiguracaoAtivacao } = require('../utils/games/tico-creatures/ativacao');

const nomes = {
  exploration: 'Exploração e captura',
  progression: 'Progressão e treino',
  team: 'Equipa e técnicas',
  battle: 'Batalhas PvP',
};
const estados = {
  DISABLED: 'DESLIGADA',
  BLOCKED: 'BLOQUEADA — sem grupos autorizados',
  INVALID: 'INVÁLIDA — corrigir a allowlist',
  CONFIGURED: 'CONFIGURADA — restrita à allowlist',
};

function executarPreflight(env = process.env, output = console) {
  const resultados = analisarConfiguracaoAtivacao(env);
  output.log('TICO CREATURES — pré-verificação de activação');
  output.log('Modo: leitura apenas; sem ligação a serviços ou base de dados.');

  let configInvalida = false;
  for (const item of resultados) {
    const estado = estados[item.status] || item.status;
    output.log(
      '- ' + nomes[item.feature] + ': ' + estado +
      ' (' + item.allowedGroupCount + ' grupo(s); ' +
      item.invalidGroupEntries + ' entrada(s) inválida(s); ' +
      item.duplicateGroupEntries + ' duplicada(s))'
    );
    if (item.status === 'INVALID') configInvalida = true;
  }

  output.log('A pré-verificação não activa nem desactiva funcionalidades.');
  return { ok: !configInvalida, results: resultados };
}

if (require.main === module) {
  const resultado = executarPreflight();
  if (!resultado.ok) process.exitCode = 1;
}

module.exports = { executarPreflight };
