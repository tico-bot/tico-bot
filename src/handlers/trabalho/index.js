'use strict';

const empresa = require('./empresa');
const propostas = require('./propostas');
const empresasSistema = require('./empresas-sistema');
const jornada = require('./jornada');
const catalogo = require('./catalogo');
const ferias = require('./ferias');
const beneficios = require('./beneficios');
const bolsaTico = require('./bolsa-tico');
const { handleMenuWork } = require('../menus/trabalho');
const { responder } = require('./helpers');

async function handleProcurarEmprego(sock, msg, idGrupo) {
  return empresasSistema.handleEmpregos(sock, msg, idGrupo);
}

async function handlePromocao(sock, msg, idGrupo) {
  return responder(sock, msg, idGrupo, 'Progressão profissional', [
    'As promoções agora são propostas diretamente pela empresa.',
    'Converse com o proprietário para receber uma proposta com novo cargo e salário.',
  ]);
}

module.exports = {
  ...empresa,
  ...propostas,
  ...empresasSistema,
  ...jornada,
  ...catalogo,
  ...ferias,
  ...beneficios,
  ...bolsaTico,
  handleMenuWork,
  handleProcurarEmprego,
  handleTrabalhar: jornada.handleWork,
  handleEmprego: jornada.handleMeuContrato,
  handlePromocao,
  handleDemitir: jornada.handlePedirDemissao,
};
