'use strict';

const crypto = require('node:crypto');
const repository = require('../../repositories/trabalho');
const RepublicaLicenca = require('../../models/RepublicaLicenca');
const empresaService = require('./empresa.service');
const republicaEconomia = require('../../handlers/republica/economia');
const { executarComTransacaoOuFallback } = require('./transacao.service');
const { CONFIG_TICO_CLT } = require('../../config/trabalho');

const TURNOS_POR_DIA_FERIAS = CONFIG_TICO_CLT.beneficios.turnosPorDiaDeFerias;
const DIA_MS = 24 * 60 * 60 * 1000;
const SOLICITACAO_VALIDADE_MS = 7 * DIA_MS;
const DIAS_MAXIMOS = 30;

function erro(mensagem, codigo) {
  return empresaService.erroDominio(mensagem, codigo);
}

function normalizarDias(valor) {
  const dias = Number(valor);
  if (!Number.isSafeInteger(dias) || dias < 1 || dias > DIAS_MAXIMOS) {
    throw erro('Solicite entre 1 e 30 dias de férias.', 'FERIAS_DIAS_INVALIDOS');
  }
  return dias;
}

async function obterContrato(idGrupo, aliases) {
  if (!idGrupo?.endsWith('@g.us')) {
    throw erro('As férias do Tico CLT só podem ser geridas no grupo do contrato.', 'GRUPO_INVALIDO');
  }
  const contrato = await repository.buscarContratoAtivoDoFuncionario(idGrupo, aliases);
  if (!contrato) throw erro('Você não possui contrato CLT ativo neste grupo.', 'SEM_CONTRATO_ATIVO');
  return contrato;
}

async function verificarLicencaParental(idGrupo, aliases, agora, session) {
  let query = RepublicaLicenca.findOne({
    idGrupo,
    usuarioId: { $in: repository.normalizarAliases(aliases) },
    ativa: true,
    fim: { $gt: agora },
  });
  if (session) query = query.session(session);
  return query.lean();
}

async function obterResumo(idGrupo, funcionarioAliases) {
  const contrato = await obterContrato(idGrupo, funcionarioAliases);
  const ultimoAfastamento = await repository.buscarUltimoAfastamentoDoContrato(
    idGrupo,
    contrato._id,
  );
  return {
    contrato,
    diasDisponiveis: Math.max(0, Number(contrato.feriasDiasDisponiveis) || 0),
    ultimoAfastamento,
  };
}

async function solicitar({ idGrupo, funcionarioJid, funcionarioAliases = [], dias, agora = new Date() }) {
  const quantidade = normalizarDias(dias);
  const aliases = repository.normalizarAliases([funcionarioJid, ...funcionarioAliases]);
  const contrato = await obterContrato(idGrupo, aliases);

  if ((Number(contrato.feriasDiasDisponiveis) || 0) < quantidade) {
    throw erro(
      'Você possui ' + (Number(contrato.feriasDiasDisponiveis) || 0) +
        ' dia(s) de férias disponível(is). O Tico CLT concede 1 dia a cada ' +
        TURNOS_POR_DIA_FERIAS + ' turnos concluídos.',
      'FERIAS_SALDO_INSUFICIENTE',
    );
  }

  if (await verificarLicencaParental(idGrupo, aliases, agora)) {
    throw erro('Não é possível solicitar férias durante uma licença parental ativa.', 'AFASTAMENTO_CONFLITANTE');
  }

  let aberto = await repository.buscarAfastamentoAbertoPorContrato(idGrupo, contrato._id);
  if (aberto?.status === 'solicitado' &&
      agora.getTime() - new Date(aberto.solicitadoEm).getTime() > SOLICITACAO_VALIDADE_MS) {
    await repository.atualizarAfastamentoSolicitado(
      idGrupo,
      aberto._id,
      { status: 'expirado', controleAberto: false, decididoEm: agora },
    );
    aberto = null;
  }
  if (aberto) {
    throw erro(
      aberto.status === 'aprovado'
        ? 'Você já está cumprindo um período de férias.'
        : 'Você já possui uma solicitação de férias em aberto. Aguarde a decisão da empresa.',
      'FERIAS_JA_EM_ABERTO',
    );
  }

  const codigo = crypto.randomBytes(4).toString('hex');
  try {
    let afastamento = await repository.criarAfastamento({
      idGrupo,
      contratoId: contrato._id,
      empresaId: contrato.empresaId,
      empresaNome: contrato.empresaNome,
      funcionarioJid,
      funcionarioAliases: aliases,
      codigo,
      tipo: 'ferias',
      dias: quantidade,
      status: 'solicitado',
      controleAberto: true,
      solicitadoEm: agora,
    });
    const empresa = await repository.buscarEmpresaPorId(idGrupo, contrato.empresaId);
    const automatico = empresa?.origem === 'sistema';
    if (automatico) {
      afastamento = await decidir({
        idGrupo,
        empresa,
        empregadorJid: empresa.ownerJid,
        empregadorAliases: empresa.ownerAliases,
        codigo,
        decisao: 'aprovar',
        agora,
      });
    }
    return {
      afastamento,
      contrato,
      diasDisponiveis: contrato.feriasDiasDisponiveis,
      automatico,
    };
  } catch (falha) {
    if (falha?.code === 11000) {
      throw erro('Já existe uma solicitação ou afastamento em aberto para este contrato.', 'FERIAS_JA_EM_ABERTO');
    }
    throw falha;
  }
}

async function listarPendentesEmpresa(idGrupo, empresaId, agora = new Date()) {
  const pedidos = await repository.listarAfastamentosPendentesEmpresa(idGrupo, empresaId);
  const pendentes = [];
  for (const pedido of pedidos) {
    if (agora.getTime() - new Date(pedido.solicitadoEm).getTime() > SOLICITACAO_VALIDADE_MS) {
      await repository.atualizarAfastamentoSolicitado(
        idGrupo,
        pedido._id,
        { status: 'expirado', controleAberto: false, decididoEm: agora },
      );
      continue;
    }
    pendentes.push(pedido);
  }
  return pendentes;
}

async function decidir({ idGrupo, empresa, empregadorAliases = [], empregadorJid, codigo, decisao, agora = new Date() }) {
  empresaService.validarProprietario(empresa, [empregadorJid, ...empregadorAliases]);
  const acao = String(decisao || '').trim().toLowerCase();
  if (!['aprovar', 'recusar'].includes(acao)) {
    throw erro('Use aprovar ou recusar para decidir a solicitação.', 'FERIAS_DECISAO_INVALIDA');
  }

  const pedido = await repository.buscarAfastamentoPorCodigoEmpresa(
    idGrupo,
    empresa._id,
    codigo,
  );
  if (!pedido || pedido.status !== 'solicitado' || !pedido.controleAberto) {
    throw erro('Não encontrei uma solicitação de férias pendente com esse código.', 'FERIAS_SOLICITACAO_NAO_ENCONTRADA');
  }
  if (agora.getTime() - new Date(pedido.solicitadoEm).getTime() > SOLICITACAO_VALIDADE_MS) {
    await repository.atualizarAfastamentoSolicitado(
      idGrupo,
      pedido._id,
      { status: 'expirado', controleAberto: false, decididoEm: agora },
    );
    throw erro('A solicitação expirou após sete dias sem decisão.', 'FERIAS_SOLICITACAO_EXPIRADA');
  }

  if (acao === 'recusar') {
    const recusado = await repository.atualizarAfastamentoSolicitado(
      idGrupo,
      pedido._id,
      {
        status: 'recusado',
        controleAberto: false,
        decididoEm: agora,
        decididoPorJid: empregadorJid || null,
      },
    );
    if (!recusado) throw erro('A solicitação já foi respondida.', 'FERIAS_SOLICITACAO_NAO_ENCONTRADA');
    return recusado;
  }

  const executar = async session => {
    const atual = await repository.buscarAfastamentoPorCodigoEmpresa(
      idGrupo,
      empresa._id,
      codigo,
      { session },
    );
    if (!atual || atual.status !== 'solicitado' || !atual.controleAberto) {
      throw erro('A solicitação já foi respondida.', 'FERIAS_SOLICITACAO_NAO_ENCONTRADA');
    }
    const contrato = await repository.buscarContratoPorId(idGrupo, atual.contratoId, { session });
    if (!contrato || contrato.status !== 'ativo') {
      throw erro('O contrato vinculado à solicitação não está mais ativo.', 'CONTRATO_INDISPONIVEL');
    }
    if (await verificarLicencaParental(idGrupo, atual.funcionarioAliases, agora, session)) {
      throw erro('O funcionário está em licença parental. A aprovação de férias foi bloqueada.', 'AFASTAMENTO_CONFLITANTE');
    }
    const empresaAtual = await repository.buscarEmpresaPorId(idGrupo, atual.empresaId, { session });
    if (!empresaAtual || empresaAtual.status !== 'ativa') {
      throw erro('A empresa não está ativa para custear as férias.', 'EMPRESA_NAO_ENCONTRADA');
    }
    const valorBruto = Math.max(0, Math.floor(Number(contrato.salarioPorTurno) || 0) * atual.dias);
    if (!valorBruto) throw erro('O contrato não possui remuneração válida para férias.', 'SALARIO_INVALIDO');
    const empresaSistema = empresaAtual.origem === 'sistema';
    const reserva = empresaSistema
      ? true
      : await repository.reservarFolhaEmpresa(
        idGrupo, empresaAtual._id, valorBruto, { session },
      );
    if (!reserva) {
      throw erro('A empresa não possui saldo livre suficiente para pagar estas férias.', 'SALDO_EMPRESA_INSUFICIENTE');
    }
    const caixa = empresaSistema
      ? { saldo: 0 }
      : await repository.pagarFolhaEmpresa(
        idGrupo, empresaAtual._id, valorBruto, valorBruto, { session },
      );
    if (!caixa) {
      throw erro('A reserva financeira das férias não pôde ser liquidada.', 'RESERVA_FOLHA_INCONSISTENTE');
    }
    const liquidacao = await republicaEconomia.liquidarRenda(
      atual.funcionarioJid,
      idGrupo,
      valorBruto,
      valorBruto,
      'Remuneração de férias Tico CLT',
      { session },
    );
    await repository.registrarLancamento({
      idGrupo,
      empresaId: empresaAtual._id,
      requestId: 'ferias:' + String(atual._id),
      tipo: 'ferias',
      origemPagamento: empresaSistema ? 'sistema' : 'empresa',
      responsavelJid: empresaAtual.ownerJid,
      beneficiarioJid: atual.funcionarioJid,
      contratoId: contrato._id,
      empresaNome: empresaAtual.nome,
      cargo: contrato.cargo,
      turnoNumero: contrato.turnosConcluidos || 0,
      diasFerias: atual.dias,
      valor: valorBruto,
      salarioBruto: valorBruto,
      imposto: liquidacao.imposto,
      salarioLiquido: liquidacao.liquido,
      saldoAnterior: empresaSistema ? 0 : caixa.saldo + valorBruto,
      saldoPosterior: empresaSistema ? 0 : caixa.saldo,
      descricao: 'Férias remuneradas — ' + atual.dias + ' dia(s)',
    }, { session });

    const consumidos = await repository.consumirDiasFerias(
      idGrupo,
      contrato._id,
      atual.dias,
      { session },
    );
    if (!consumidos) {
      throw erro('O saldo de férias mudou e já não cobre esta solicitação.', 'FERIAS_SALDO_INSUFICIENTE');
    }
    const fim = new Date(agora.getTime() + atual.dias * DIA_MS);
    const aprovado = await repository.atualizarAfastamentoSolicitado(
      idGrupo,
      atual._id,
      {
        status: 'aprovado',
        controleAberto: true,
        decididoEm: agora,
        decididoPorJid: empregadorJid || null,
        inicio: agora,
        fim,
        valorBruto,
        imposto: liquidacao.imposto,
        valorLiquido: liquidacao.liquido,
      },
      { session },
    );
    if (!aprovado) throw erro('A solicitação foi alterada durante a aprovação.', 'FERIAS_SOLICITACAO_NAO_ENCONTRADA');
    return aprovado;
  };

  return executarComTransacaoOuFallback(
    executar,
    async () => {
      throw erro(
        'O banco de dados precisa suportar transações para aprovar férias com segurança. Nenhum dia foi descontado.',
        'TRANSACOES_INDISPONIVEIS',
      );
    },
  );
}

module.exports = {
  DIAS_MAXIMOS,
  SOLICITACAO_VALIDADE_MS,
  normalizarDias,
  obterResumo,
  solicitar,
  listarPendentesEmpresa,
  decidir,
};
