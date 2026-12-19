'use strict';

// O motor social historico continua a ser a unica fonte das regras e pagamentos.
// Esta fachada integra o mesmo beneficio ao dominio Tico CLT sem duplicar dados.
const social = require('../../handlers/republica/social');

module.exports = Object.freeze({
  solicitar: social.solicitarBolsa,
  obterStatus: social.obterStatusBolsa,
  processarGrupo: social.processarBolsaGrupo,
  listarGruposAtivos: social.listarGruposComBolsaAtiva,
});
