'use strict';

const { agruparCargos, listarCargosPorNivel } = require('../../config/trabalho');
const { removerPrefixo, responder } = require('./helpers');

async function handleCargos(sock, msg, idGrupo, caption = '') {
  const argumento = removerPrefixo(caption, 'cargos');
  if (argumento) {
    const nivel = Number(argumento);
    if (!Number.isInteger(nivel) || nivel < 1 || nivel > 5) {
      return responder(sock, msg, idGrupo, 'Catálogo de cargos', [
        'Informe um nível entre 1 e 5 ou omita o argumento para ver todos os cargos.',
      ]);
    }
    const cargos = listarCargosPorNivel([1, 10, 25, 45, 70][nivel - 1]);
    return responder(sock, msg, idGrupo, 'Cargos até o nível ' + [1, 10, 25, 45, 70][nivel - 1], [
      ...cargos.filter(cargo => cargo.tier === nivel).map(cargo => '• ' + cargo.nome + ' — ' + cargo.descricao),
      '',
      'A empresa define o salário ao enviar a proposta.',
    ]);
  }

  const linhas = [];
  for (const grupo of agruparCargos()) {
    linhas.push('🎖️ *NÍVEL ' + grupo.nivelMin + '+ — TIER ' + grupo.tier + '*');
    for (const cargo of grupo.cargos) {
      linhas.push('• ' + cargo.nome + ' — ' + cargo.descricao);
    }
    linhas.push('');
  }
  linhas.push('Você também pode propor um cargo personalizado.');
  linhas.push('O salário é definido pela empresa em cada proposta.');
  return responder(sock, msg, idGrupo, 'Catálogo de 35 profissões', linhas);
}

module.exports = { handleCargos };
