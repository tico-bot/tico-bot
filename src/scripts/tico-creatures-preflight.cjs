'use strict';

// Pre-flight somente de configuração: não abre MongoDB, WhatsApp nem altera ficheiros.
require('dotenv').config({ quiet: true });

const { analisarConfiguracaoAtivacao } = require('../utils/games/tico-creatures/ativacao');

const nomes = {
  exploration: 'Exploração e captura',
  progression: 'Progressão e treino',
  team: 'Equipa e técnicas',
  battle: 'Batalhas e chefões',
  league:'Ligas e temporadas',commerce:'Mercado e trocas',economy:'Economia e expedições',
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
    if (['INVALID','BLOCKED'].includes(item.status)) configInvalida = true;
  }

  const {modoPets}=require('../config/tico-creatures/legado');
  const mode=modoPets(env);
  const archiveReady=/^[a-z0-9][a-z0-9_-]{7,79}$/u.test(String(env.TICO_PETS_ARCHIVE_RUN_ID||''));
  const legacyModeValid=['legacy','frozen','retired'].includes(String(env.TICO_PETS_MODE||'legacy').trim().toLowerCase());
  if(!legacyModeValid||(mode==='retired'&&!archiveReady))configInvalida=true;
  output.log('Tico Pets: '+mode+' | identificador de acervo: '+(archiveReady?'configurado (não verificado)':'ausente'));
  output.log('A pré-verificação não activa nem desactiva funcionalidades.');
  return { ok: !configInvalida, results: resultados, legacyMode:mode, archiveConfigured:archiveReady };
}

if (require.main === module) {
  const resultado = executarPreflight();
  if (!resultado.ok) process.exitCode = 1;
}

module.exports = { executarPreflight };
