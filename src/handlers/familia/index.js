'use strict';

const identidadePadrao = require('../../services/familia/identidade');
const { criarFamiliaService } = require('../../services/familia/familia.service');
const { criarNascimentoService } = require('../../services/familia/nascimento.service');
const { criarAdocaoService } = require('../../services/familia/adocao.service');
const { criarCicloVidaService } = require('../../services/familia/ciclo-vida.service');
const { criarCuidadosService } = require('../../services/familia/cuidados.service');
const { criarSaudeService } = require('../../services/familia/saude.service');
const { criarFilhoService } = require('../../services/familia/filho.service');
const repositoriosFamilia = require('../../repositories/familia');
const { criarContextoParticipantesGrupo } = require('./grupo');
const { enviarMensagemTico } = require('../../services/tico-messages');
const relacionamentoHandler = require('../relacionamento');
const republicaEconomia = require('../republica/economia');
const republicaSocial = require('../republica/social');
const persistence = require('../../utils/persistence');

const {
  criarHandlerNascimento,
} = require('./nascimento');
const {
  criarHandlerAdocao,
} = require('./adocao');
const {
  criarHandlerConsultas,
} = require('./consultas');
const {
  criarHandlerCuidados,
} = require('./cuidados');

function criarHandlerFamilia(dependencias = {}) {
  const identidade = dependencias.identidade || identidadePadrao;
  const filhoRepository = dependencias.filhoRepository ||
    repositoriosFamilia.filho.criarFilhoRepository();
  const adocaoRepository = dependencias.adocaoRepository ||
    repositoriosFamilia.adocao.criarAdocaoRepository();
  const obterRelacionamentos = dependencias.obterRelacionamentos
    || (() => persistence.relacionamentos);
  const enviar = dependencias.enviarMensagemTico || enviarMensagemTico;
  const logger = dependencias.logger || console;

  const familiaService = dependencias.familiaService || criarFamiliaService({
    filhoRepository,
    identidade,
    findRelByJid: dependencias.findRelByJid || relacionamentoHandler.findRelByJid,
  });

  const cicloVidaService = dependencias.cicloVidaService || criarCicloVidaService({
    filhoRepository,
    familiaService,
    identidade,
    scheduleInterval: dependencias.scheduleInterval,
    logger,
  });

  const nascimentoService = dependencias.nascimentoService || criarNascimentoService({
    familiaService,
    filhoRepository,
    identidade,
    now: dependencias.now,
    random: dependencias.random,
    modoRepublicaAtivo: dependencias.modoRepublicaAtivo || republicaEconomia.modoAtivo,
    registrarLicencasNascimento: dependencias.registrarLicencasNascimento ||
      republicaSocial.registrarLicencasNascimento,
  });

  const adocaoService = dependencias.adocaoService || criarAdocaoService({
    familiaService,
    identidade,
    filhoRepository,
    adocaoRepository,
    now: dependencias.now,
    random: dependencias.random,
    gerarCodigo: dependencias.gerarCodigo,
    modoRepublicaAtivo: dependencias.modoRepublicaAtivo || republicaEconomia.modoAtivo,
    registrarLicencasAdocao: dependencias.registrarLicencasAdocao ||
      republicaSocial.registrarLicencasAdocao,
  });

  const cuidadosService = dependencias.cuidadosService || criarCuidadosService({
    filhoRepository,
    cicloVidaService,
    identidade,
    now: dependencias.now,
  });

  const saudeService = dependencias.saudeService || criarSaudeService({
    filhoRepository,
    identidade,
    cicloVidaService,
    now: dependencias.now,
    mongoose: dependencias.mongoose,
    alterarGold: dependencias.alterarGold,
    getCarteira: dependencias.getCarteira,
    logger,
  });

  const filhoService = dependencias.filhoService || criarFilhoService({
    filhoRepository,
    identidade,
  });

  const criarContextoGrupo = dependencias.criarContextoGrupo ||
    ((sock, idGrupo) => criarContextoParticipantesGrupo(
      sock,
      idGrupo,
      dependencias.grupoDependencias
    ));

  const handlers = [
    criarHandlerNascimento({
      nascimentoService,
      enviarMensagemTico: enviar,
      obterRelacionamentos,
      logger,
    }),
    criarHandlerAdocao({
      adocaoService,
      enviarMensagemTico: enviar,
      obterRelacionamentos,
      criarContextoGrupo,
      logger,
    }),
    criarHandlerConsultas({
      familiaService,
      filhoService,
      cicloVidaService,
      filhoRepository,
      identidade,
      enviarMensagemTico: enviar,
      obterRelacionamentos,
      criarContextoGrupo,
      logger,
    }),
    criarHandlerCuidados({
      cuidadosService,
      saudeService,
      enviarMensagemTico: enviar,
      obterRelacionamentos,
      logger,
    }),
  ];

  const [nascimento, adocao, consultas, cuidados] = handlers;

  function iniciarAgendador(opcoes = {}) {
    return cicloVidaService.iniciarAgendador(opcoes);
  }

  function tratarSaidaPessoaAdotada({ idGrupo, identidades } = {}) {
    return cicloVidaService.tratarSaidaPessoaAdotada({ idGrupo, identidades });
  }

  return Object.freeze({
    handleTentarFilho: nascimento.handleTentarFilho,
    handleAdotarFilho: adocao.handleAdotarFilho,
    handleVerFilho: consultas.handleVerFilho,
    handleFamilia: consultas.handleFamilia,
    handleCuidarFilhosLegado: consultas.handleCuidarFilhosLegado,
    handleAlimentarFilho: cuidados.handleAlimentarFilho,
    handleDormirFilho: cuidados.handleDormirFilho,
    handleCarinhoFilho: cuidados.handleCarinhoFilho,
    handleBrincarFilho: cuidados.handleBrincarFilho,
    handleRemedioFilho: cuidados.handleRemedioFilho,
    handleRenomearFilho: consultas.handleRenomearFilho,
    iniciarAgendador,
    tratarSaidaPessoaAdotada,
    services: Object.freeze({
      familiaService,
      nascimentoService,
      adocaoService,
      cicloVidaService,
      cuidadosService,
      saudeService,
      filhoService,
    }),
  });
}

const handlerPadrao = criarHandlerFamilia();

module.exports = {
  ...handlerPadrao,
  criarHandlerFamilia,
};
