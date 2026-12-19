'use strict';

const repository = require('../../repositories/trabalho');
const contratos = require('./contratos.service');
const {
  CONFIG_TICO_CLT,
  EMPRESAS_SISTEMA,
  obterEmpresaSistema,
  obterVagaSistema,
} = require('../../config/trabalho');
const { scheduleInterval: scheduleIntervalPadrao } = require('../tico-scheduler');
const { enviarMensagemTico } = require('../tico-messages/socket');

function criarIdentidadeSistema(codigo) {
  const jid = 'tico-clt-' + codigo + '@system.tico';
  return { jid, aliases: [jid] };
}

async function garantirEmpresaSistema(idGrupo, definicao) {
  const existente = await repository.buscarEmpresaSistema(idGrupo, definicao.codigo);
  if (existente) return existente;

  const identidade = criarIdentidadeSistema(definicao.codigo);
  const dados = {
    idGrupo,
    nome: definicao.nome,
    nomeNormalizado: definicao.codigo,
    descricao: definicao.descricao,
    ownerJid: identidade.jid,
    ownerAliases: identidade.aliases,
    saldo: 0,
    folhaReservada: 0,
    origem: 'sistema',
    codigoSistema: definicao.codigo,
    status: 'ativa',
  };

  try {
    return await repository.criarEmpresa(dados);
  } catch (erro) {
    if (erro?.code !== 11000) throw erro;
    const criadaPorOutraExecucao = await repository.buscarEmpresaSistema(idGrupo, definicao.codigo);
    if (criadaPorOutraExecucao) return criadaPorOutraExecucao;
    throw erro;
  }
}

async function garantirEmpresasSistema(idGrupo) {
  if (!idGrupo?.endsWith('@g.us')) {
    const erro = new Error('O catálogo de empregos funciona dentro de grupos.');
    erro.code = 'GRUPO_INVALIDO';
    throw erro;
  }
  const empresas = [];
  for (const definicao of EMPRESAS_SISTEMA) {
    empresas.push(await garantirEmpresaSistema(idGrupo, definicao));
  }
  return empresas;
}

async function listarEmpresas(idGrupo) {
  const registros = await garantirEmpresasSistema(idGrupo);
  const porCodigo = new Map(registros.map(empresa => [empresa.codigoSistema, empresa]));
  return EMPRESAS_SISTEMA.map(definicao => ({
    ...definicao,
    empresa: porCodigo.get(definicao.codigo),
  }));
}

function calcularChanceAprovacao(salarioPorTurno) {
  const regras = CONFIG_TICO_CLT.selecaoAutomatica;
  const salario = Math.max(regras.salarioMinimoReferencia, Number(salarioPorTurno) || 0);
  const amplitudeSalario = Math.log(
    regras.salarioMaximoReferencia / regras.salarioMinimoReferencia,
  );
  const proporcao = amplitudeSalario > 0
    ? Math.log(salario / regras.salarioMinimoReferencia) / amplitudeSalario
    : 1;
  const chance = regras.chanceMaxima -
    (proporcao * (regras.chanceMaxima - regras.chanceMinima));
  return Math.round(Math.max(regras.chanceMinima, Math.min(regras.chanceMaxima, chance)));
}

async function candidatar({ idGrupo, candidatoJid, candidatoAliases = [], codigoVaga }) {
  if (!idGrupo?.endsWith('@g.us')) {
    const erro = new Error('As candidaturas funcionam dentro de grupos.');
    erro.code = 'GRUPO_INVALIDO';
    throw erro;
  }
  const vaga = obterVagaSistema(codigoVaga);
  if (!vaga) {
    const erro = new Error('Código de vaga inválido. Consulte /empregos para ver as oportunidades.');
    erro.code = 'VAGA_SISTEMA_NAO_ENCONTRADA';
    throw erro;
  }

  const definicao = obterEmpresaSistema(vaga.empresaCodigo);
  const empresa = await garantirEmpresaSistema(idGrupo, definicao);
  const identidade = criarIdentidadeSistema(definicao.codigo);
  const chanceAprovacao = calcularChanceAprovacao(vaga.salarioPorTurno);
  const proposta = await contratos.enviarProposta({
    idGrupo,
    empresa,
    empregadorJid: identidade.jid,
    empregadorAliases: identidade.aliases,
    candidatoJid,
    candidatoAliases,
    cargo: vaga.cargo,
    salarioPorTurno: vaga.salarioPorTurno,
    mensagem: vaga.descricao,
    processoAutomatico: true,
    tempoSelecaoMs: CONFIG_TICO_CLT.selecaoAutomatica.duracaoMs,
    chanceAprovacao,
  });

  return { empresa, vaga, proposta, chanceAprovacao };
}

async function notificarResultado(sock, candidatura, aprovada, motivo = '') {
  const salario = Number(candidatura.salarioPorTurno || 0).toLocaleString('pt-BR');
  const linhas = aprovada
    ? [
      '🎉 *CANDIDATURA APROVADA*',
      '',
      '🏢 Empresa: *' + candidatura.empresaNome + '*',
      '💼 Cargo: *' + candidatura.cargo + '*',
      '💰 Salário: *' + salario + ' Pratas/turno*',
      '',
      'Seu contrato já está ativo. Use /work para começar.',
    ]
    : [
      '📋 *RESULTADO DA SELEÇÃO*',
      '',
      'Sua candidatura para *' + candidatura.cargo + '* na *' + candidatura.empresaNome + '* não foi aprovada desta vez.',
      motivo || 'Consulte /empregos para tentar outra oportunidade.',
    ];

  try {
    await enviarMensagemTico(sock, candidatura.idGrupo, {
      text: linhas.join('\n'),
      mentions: [candidatura.candidatoJid],
    });
  } catch (erro) {
    console.error('[Tico CLT] Não foi possível notificar o resultado da candidatura:', erro?.message || erro);
  }
}

async function migrarCandidaturasSistemaLegadas(agora = new Date()) {
  const legadas = await repository.listarCandidaturasSistemaLegadas(100);
  let migradas = 0;

  for (const candidatura of legadas) {
    const criacao = new Date(candidatura.createdAt || agora);
    const instanteBase = Number.isFinite(criacao.getTime()) ? criacao : agora;
    const processarEm = new Date(
      instanteBase.getTime() + CONFIG_TICO_CLT.selecaoAutomatica.duracaoMs,
    );
    const atualizada = await repository.atualizarStatusProposta(
      candidatura.idGrupo,
      candidatura._id,
      'pendente',
      {
        tipoProcesso: 'automatico',
        processarEm,
        chanceAprovacao: calcularChanceAprovacao(candidatura.salarioPorTurno),
        status: 'em_analise',
        expiraEm: processarEm,
      },
    );
    if (atualizada) migradas++;
  }

  return migradas;
}

async function processarCandidaturasAutomaticas(sock, {
  agora = new Date(),
  sortear = Math.random,
} = {}) {
  await migrarCandidaturasSistemaLegadas(agora);
  const candidaturas = await repository.listarCandidaturasAutomaticasVencidas(agora, 100);
  const resumo = {
    examinadas: candidaturas.length,
    aprovadas: 0,
    recusadas: 0,
    canceladas: 0,
    falhas: 0,
  };

  for (const candidatura of candidaturas) {
    try {
      const chance = candidatura.chanceAprovacao !== null &&
        candidatura.chanceAprovacao !== undefined &&
        Number.isFinite(Number(candidatura.chanceAprovacao))
        ? Number(candidatura.chanceAprovacao)
        : calcularChanceAprovacao(candidatura.salarioPorTurno);
      const aprovada = Number(sortear()) * 100 < chance;

      if (aprovada) {
        try {
          await contratos.aceitarProposta({
            idGrupo: candidatura.idGrupo,
            codigo: candidatura.codigo,
            candidatoJid: candidatura.candidatoJid,
            candidatoAliases: candidatura.candidatoAliases,
            automatico: true,
            agora,
          });
          resumo.aprovadas++;
          await notificarResultado(sock, candidatura, true);
          continue;
        } catch (erro) {
          if (erro?.code !== 'CANDIDATO_JA_EMPREGADO') throw erro;
          const cancelada = await repository.atualizarStatusProposta(
            candidatura.idGrupo,
            candidatura._id,
            'em_analise',
            { status: 'cancelada', respondidaEm: agora },
          );
          if (!cancelada) continue;
          resumo.canceladas++;
          await notificarResultado(
            sock,
            candidatura,
            false,
            'Seu contrato atual foi mantido. Encerre-o antes de concorrer a outra vaga.',
          );
          continue;
        }
      }

      const recusada = await repository.atualizarStatusProposta(
        candidatura.idGrupo,
        candidatura._id,
        'em_analise',
        { status: 'recusada', respondidaEm: agora },
      );
      if (!recusada) continue;
      resumo.recusadas++;
      await notificarResultado(sock, candidatura, false);
    } catch (erro) {
      resumo.falhas++;
      console.error(
        '[Tico CLT] Falha ao processar candidatura automática ' + candidatura.codigo + ':',
        erro?.stack || erro?.message || erro,
      );
    }
  }

  return resumo;
}

function iniciarAgendador(sock, { scheduleInterval = scheduleIntervalPadrao } = {}) {
  if (!sock || typeof sock.sendMessage !== 'function') {
    throw new TypeError('O agendador de candidaturas exige um socket ativo do Tico.');
  }

  return scheduleInterval(
    'clt-system-selection',
    () => processarCandidaturasAutomaticas(sock),
    CONFIG_TICO_CLT.selecaoAutomatica.intervaloVerificacaoMs,
    {
      initialDelayMs: 1000,
      preventOverlap: true,
      unref: true,
      onError: erro => console.error(
        '[Tico CLT] Falha no agendador de seleções automáticas:',
        erro?.stack || erro?.message || erro,
      ),
    },
  );
}

module.exports = {
  garantirEmpresasSistema,
  listarEmpresas,
  calcularChanceAprovacao,
  candidatar,
  processarCandidaturasAutomaticas,
  iniciarAgendador,
};
