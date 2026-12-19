'use strict';

const repository = require('../../repositories/trabalho');
const republicaEconomia = require('../../handlers/republica/economia');
const empresaService = require('./empresa.service');
const { executarComTransacaoOuFallback } = require('./transacao.service');

const INTERVALO_PADRAO_TURNOS = 30;
const CATEGORIAS = Object.freeze({
  alimentacao: 'Vale-alimentação',
});

function normalizarTipo(tipo) {
  const valor = String(tipo || '').trim().toLowerCase()
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  if (!Object.prototype.hasOwnProperty.call(CATEGORIAS, valor)) {
    throw empresaService.erroDominio(
      'Use apenas alimentacao.',
      'BENEFICIO_TIPO_INVALIDO',
    );
  }
  return valor;
}

function normalizarValor(valor) {
  const quantia = Number(valor);
  if (!Number.isSafeInteger(quantia) || quantia < 1 || quantia > 10000000) {
    throw empresaService.erroDominio(
      'O benefício precisa ser um valor inteiro entre 1 e 10.000.000 Pratas.',
      'BENEFICIO_VALOR_INVALIDO',
    );
  }
  return quantia;
}

async function configurar({
  idGrupo,
  empresa,
  empregadorJid,
  empregadorAliases = [],
  funcionarioJid,
  funcionarioAliases = [],
  tipo,
  valor,
}) {
  if (empresa?.origem === 'sistema') {
    throw empresaService.erroDominio(
      'Benefícios adicionais são administrados apenas por empresas criadas por usuários.',
      'BENEFICIO_EMPRESA_SISTEMA',
    );
  }
  empresaService.validarProprietario(empresa, [empregadorJid, ...empregadorAliases]);
  const categoria = normalizarTipo(tipo);
  const quantia = normalizarValor(valor);
  const contrato = await repository.buscarContratoAtivoNaEmpresa(
    idGrupo, empresa._id, funcionarioAliases,
  );
  if (!contrato) {
    throw empresaService.erroDominio(
      'Este participante não possui contrato ativo nesta empresa.',
      'FUNCIONARIO_NAO_ENCONTRADO',
    );
  }
  const existente = await repository.buscarBeneficioAtivo(idGrupo, contrato._id, categoria);
  if (existente) {
    throw empresaService.erroDominio(
      'Este funcionário já possui este benefício ativo. Encerre o atual antes de cadastrar outro.',
      'BENEFICIO_DUPLICADO',
    );
  }

  try {
    return await repository.criarBeneficio({
      idGrupo,
      empresaId: empresa._id,
      contratoId: contrato._id,
      empresaNome: empresa.nome,
      funcionarioJid: funcionarioJid || contrato.funcionarioJid,
      funcionarioAliases: repository.normalizarAliases(funcionarioAliases),
      tipo: categoria,
      nome: CATEGORIAS[categoria],
      valor: quantia,
      intervaloTurnos: INTERVALO_PADRAO_TURNOS,
      proximoPagamentoTurno: (Number(contrato.turnosConcluidos) || 0) + INTERVALO_PADRAO_TURNOS,
      status: 'ativo',
      criadoPorJid: empregadorJid,
    });
  } catch (erro) {
    if (erro?.code === 11000) {
      throw empresaService.erroDominio('Este benefício já está ativo para o funcionário.', 'BENEFICIO_DUPLICADO');
    }
    throw erro;
  }
}

async function listarDaEmpresa(idGrupo, empresaId) {
  return repository.listarBeneficiosDaEmpresa(idGrupo, empresaId);
}

async function listarDoFuncionario(idGrupo, funcionarioAliases) {
  const contrato = await repository.buscarContratoAtivoDoFuncionario(idGrupo, funcionarioAliases);
  if (!contrato) {
    throw empresaService.erroDominio('Você não possui contrato CLT ativo neste grupo.', 'SEM_CONTRATO_ATIVO');
  }
  const beneficios = await repository.listarBeneficiosDoContrato(idGrupo, contrato._id);
  return { contrato, beneficios };
}

async function encerrar({
  idGrupo,
  empresa,
  empregadorJid,
  empregadorAliases = [],
  funcionarioAliases = [],
  tipo,
}) {
  empresaService.validarProprietario(empresa, [empregadorJid, ...empregadorAliases]);
  const categoria = normalizarTipo(tipo);
  const contrato = await repository.buscarContratoAtivoNaEmpresa(
    idGrupo, empresa._id, funcionarioAliases,
  );
  if (!contrato) {
    throw empresaService.erroDominio('Este participante não possui contrato ativo nesta empresa.', 'FUNCIONARIO_NAO_ENCONTRADO');
  }
  const beneficio = await repository.buscarBeneficioAtivo(idGrupo, contrato._id, categoria);
  if (!beneficio) {
    throw empresaService.erroDominio('Não encontrei este benefício ativo para o funcionário.', 'BENEFICIO_NAO_ENCONTRADO');
  }
  const encerrado = await repository.encerrarBeneficio(idGrupo, beneficio._id);
  if (!encerrado) {
    throw empresaService.erroDominio('O benefício foi alterado por outra operação.', 'BENEFICIO_INDISPONIVEL');
  }
  return encerrado;
}

async function liquidarPendentesDesligamento({
  idGrupo,
  empresa,
  empregadorJid,
  empregadorAliases = [],
  funcionarioAliases = [],
}) {
  empresaService.validarProprietario(empresa, [empregadorJid, ...empregadorAliases]);
  const aliases = repository.normalizarAliases(funcionarioAliases);
  const contrato = await repository.buscarContratoEncerradoDaEmpresa(
    idGrupo, empresa._id, aliases,
  );
  if (!contrato) {
    throw empresaService.erroDominio(
      'Não encontrei contrato encerrado deste participante na sua empresa.',
      'FUNCIONARIO_NAO_ENCONTRADO',
    );
  }

  return executarComTransacaoOuFallback(
    async session => {
      const atual = await repository.buscarContratoPorId(idGrupo, contrato._id, { session });
      const empresaAtual = await repository.buscarEmpresaPorId(idGrupo, empresa._id, { session });
      if (!atual || !['encerrado', 'demitido', 'pedido_demissao'].includes(atual.status) ||
          !empresaAtual || empresaAtual.status !== 'ativa') {
        throw empresaService.erroDominio('O vínculo ou a empresa não está disponível para liquidação.', 'CONTRATO_INDISPONIVEL');
      }
      return processarNoTurno({
        idGrupo,
        empresa: empresaAtual,
        contrato: atual,
        funcionarioJid: atual.funcionarioJid,
        turnoNumero: atual.turnosConcluidos || 0,
        session,
      });
    },
    async () => {
      throw empresaService.erroDominio(
        'O banco precisa suportar transações para liquidar benefícios pendentes com segurança.',
        'TRANSACOES_INDISPONIVEIS',
      );
    },
  );
}

async function processarNoTurno({ idGrupo, empresa, contrato, funcionarioJid, turnoNumero, session }) {
  const vencidos = await repository.listarBeneficiosVencidosDoContrato(
    idGrupo, contrato._id, turnoNumero, { session },
  );
  const pagos = [];
  const pendentes = [];
  let empresaFinal = null;

  for (const beneficioInicial of vencidos) {
    let beneficio = beneficioInicial;
    while (beneficio && Number(beneficio.proximoPagamentoTurno) <= turnoNumero) {
      const reserva = await repository.reservarFolhaEmpresa(
        idGrupo, empresa._id, beneficio.valor, { session },
      );
      if (!reserva) {
        pendentes.push(beneficio);
        break;
      }

      const caixa = await repository.pagarFolhaEmpresa(
        idGrupo, empresa._id, beneficio.valor, beneficio.valor, { session },
      );
      if (!caixa) {
        throw empresaService.erroDominio(
          'A reserva do benefício não pôde ser liquidada.',
          'RESERVA_FOLHA_INCONSISTENTE',
        );
      }

      const liquidacao = await republicaEconomia.liquidarRenda(
        funcionarioJid || contrato.funcionarioJid,
        idGrupo,
        beneficio.valor,
        beneficio.valor,
        beneficio.nome,
        { session },
      );
      const pagamentoNumero = Number(beneficio.pagamentosRealizados || 0) + 1;
      const atualizado = await repository.registrarPagamentoBeneficio({
        idGrupo,
        beneficio,
        turnoNumero,
        options: { session },
      });
      if (!atualizado) {
        throw empresaService.erroDominio(
          'O benefício foi alterado durante o pagamento.',
          'BENEFICIO_CONCORRENTE',
        );
      }

      await repository.registrarLancamento({
        idGrupo,
        empresaId: empresa._id,
        requestId: 'beneficio:' + String(beneficio._id) + ':' + pagamentoNumero,
        tipo: 'beneficio',
        responsavelJid: empresa.ownerJid,
        beneficiarioJid: funcionarioJid || contrato.funcionarioJid,
        contratoId: contrato._id,
        empresaNome: empresa.nome,
        cargo: contrato.cargo,
        turnoNumero,
        beneficioTipo: beneficio.tipo,
        beneficioNome: beneficio.nome,
        valor: beneficio.valor,
        salarioBruto: beneficio.valor,
        imposto: liquidacao.imposto,
        salarioLiquido: liquidacao.liquido,
        saldoAnterior: caixa.saldo + beneficio.valor,
        saldoPosterior: caixa.saldo,
        descricao: beneficio.nome + ' — ciclo ' + pagamentoNumero,
      }, { session });

      empresaFinal = caixa;
      pagos.push({
        tipo: beneficio.tipo,
        nome: beneficio.nome,
        valorBruto: beneficio.valor,
        imposto: liquidacao.imposto,
        valorLiquido: liquidacao.liquido,
      });

      const proximoPagamentoTurno = Number(atualizado.proximoPagamentoTurno) ||
        (Number(beneficio.proximoPagamentoTurno) + Number(beneficio.intervaloTurnos));
      beneficio = proximoPagamentoTurno <= turnoNumero
        ? { ...beneficio, ...atualizado, proximoPagamentoTurno }
        : null;
    }
  }

  return { pagos, pendentes, empresa: empresaFinal };
}

module.exports = {
  INTERVALO_PADRAO_TURNOS,
  CATEGORIAS,
  normalizarTipo,
  normalizarValor,
  configurar,
  listarDaEmpresa,
  listarDoFuncionario,
  encerrar,
  liquidarPendentesDesligamento,
  processarNoTurno,
};
