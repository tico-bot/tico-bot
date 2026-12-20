'use strict';

const repository = require('../../repositories/trabalho');
const republicaEconomia = require('../../handlers/republica/economia');
const empresaService = require('./empresa.service');
const { executarComTransacaoOuFallback } = require('./transacao.service');
const { CONFIG_TICO_CLT } = require('../../config/trabalho');

// Mantém o nome exportado por compatibilidade; o limite representa cada ciclo de pagamento.
const TURNOS_POR_ANO = CONFIG_TICO_CLT.beneficios.turnosParaDecimoTerceiro;
const DIVISOR_DECIMO_TERCEIRO = 12;

function obterValorPendente(contrato) {
  const base = Math.max(0, Math.floor(Number(contrato?.decimoTerceiroBaseAcumulada) || 0));
  return Math.floor(base / DIVISOR_DECIMO_TERCEIRO);
}

function obterResumo(contrato) {
  const turnos = Math.max(0, Number(contrato?.decimoTerceiroTurnosAcumulados) || 0);
  const base = Math.max(0, Number(contrato?.decimoTerceiroBaseAcumulada) || 0);
  return {
    turnosAcumulados: turnos,
    turnosRestantes: Math.max(0, TURNOS_POR_ANO - turnos),
    valorEstimado: Math.floor(base / DIVISOR_DECIMO_TERCEIRO),
    pronto: turnos >= TURNOS_POR_ANO,
    ciclosPagos: Math.max(0, Number(contrato?.decimoTerceiroCiclosPagos) || 0),
  };
}

async function processarNoTurno({ idGrupo, empresa, contrato, funcionarioJid, session }) {
  const turnos = Number(contrato?.decimoTerceiroTurnosAcumulados) || 0;
  const base = Number(contrato?.decimoTerceiroBaseAcumulada) || 0;
  const contratoEncerrado = ['encerrado', 'demitido', 'pedido_demissao'].includes(contrato?.status);
  if ((!contratoEncerrado && turnos < TURNOS_POR_ANO) || turnos <= 0 || base <= 0) return null;

  const valor = obterValorPendente(contrato);
  if (valor <= 0) return null;

  const empresaSistema = empresa.origem === 'sistema';
  const reserva = empresaSistema
    ? true
    : await repository.reservarFolhaEmpresa(
      idGrupo, empresa._id, valor, { session },
    );
  if (!reserva) return { pendente: true, valor };

  const caixa = empresaSistema
    ? { saldo: 0 }
    : await repository.pagarFolhaEmpresa(
      idGrupo, empresa._id, valor, valor, { session },
    );
  if (!caixa) {
    throw empresaService.erroDominio(
      'A reserva do 13.º salário não pôde ser liquidada.',
      'RESERVA_FOLHA_INCONSISTENTE',
    );
  }

  const liquidacao = await republicaEconomia.liquidarRenda(
    funcionarioJid || contrato.funcionarioJid,
    idGrupo,
    valor,
    valor,
    '13.º salário Tico CLT',
    { session },
  );
  const ciclo = (Number(contrato.decimoTerceiroCiclosPagos) || 0) + 1;
  const atualizado = await repository.liquidarAcumuladoDecimoTerceiro({
    idGrupo,
    contratoId: contrato._id,
    baseEsperada: base,
    turnosEsperados: turnos,
    options: { session },
  });
  if (!atualizado) {
    throw empresaService.erroDominio(
      'O saldo acumulado do 13.º salário foi alterado por outra operação.',
      'DECIMO_TERCEIRO_CONCORRENTE',
    );
  }

  await repository.registrarLancamento({
    idGrupo,
    empresaId: empresa._id,
    requestId: 'decimo-terceiro:' + String(contrato._id) + ':' + ciclo,
    tipo: 'decimo_terceiro',
    origemPagamento: empresaSistema ? 'sistema' : 'empresa',
    cicloPagamento: ciclo,
    responsavelJid: empresa.ownerJid,
    beneficiarioJid: funcionarioJid || contrato.funcionarioJid,
    contratoId: contrato._id,
    empresaNome: empresa.nome,
    cargo: contrato.cargo,
    turnoNumero: contrato.turnosConcluidos || 0,
    valor,
    salarioBruto: valor,
    imposto: liquidacao.imposto,
    salarioLiquido: liquidacao.liquido,
    saldoAnterior: empresaSistema ? 0 : caixa.saldo + valor,
    saldoPosterior: empresaSistema ? 0 : caixa.saldo,
    descricao: '13.º salário — ciclo ' + ciclo,
  }, { session });

  return {
    pago: true,
    ciclo,
    valorBruto: valor,
    imposto: liquidacao.imposto,
    valorLiquido: liquidacao.liquido,
    empresa: caixa,
  };
}

async function listarPendentesEmpresa(idGrupo, empresaId) {
  return repository.listarContratosDecimoTerceiroPendente(idGrupo, empresaId);
}

async function pagarParaFuncionario({
  idGrupo,
  empresa,
  empregadorJid,
  empregadorAliases = [],
  funcionarioAliases = [],
}) {
  empresaService.validarProprietario(empresa, [empregadorJid, ...empregadorAliases]);
  const contrato = await repository.buscarContratoElegivelDecimoTerceiro(
    idGrupo, empresa._id, repository.normalizarAliases(funcionarioAliases),
  );
  if (!contrato) {
    throw empresaService.erroDominio(
      'Este participante não possui saldo de 13.º salário elegível nesta empresa.',
      'FUNCIONARIO_NAO_ENCONTRADO',
    );
  }

  return executarComTransacaoOuFallback(
    async session => {
      const atual = await repository.buscarContratoPorId(idGrupo, contrato._id, { session });
      const empresaAtual = await repository.buscarEmpresaPorId(idGrupo, empresa._id, { session });
      if (!atual || !['ativo', 'encerrado', 'demitido', 'pedido_demissao'].includes(atual.status) ||
          !empresaAtual || empresaAtual.status !== 'ativa') {
        throw empresaService.erroDominio('O contrato ou a empresa não está mais ativo.', 'CONTRATO_INDISPONIVEL');
      }
      const turnosAcumulados = Number(atual.decimoTerceiroTurnosAcumulados) || 0;
      const contratoEncerrado = ['encerrado', 'demitido', 'pedido_demissao'].includes(atual.status);
      if ((!contratoEncerrado && turnosAcumulados < TURNOS_POR_ANO) || turnosAcumulados <= 0) {
        throw empresaService.erroDominio(
          'O 13.º salário ainda não está disponível para liquidação neste contrato.',
          'DECIMO_TERCEIRO_NAO_DISPONIVEL',
        );
      }
      const resultado = await processarNoTurno({
        idGrupo,
        empresa: empresaAtual,
        contrato: atual,
        funcionarioJid: atual.funcionarioJid,
        session,
      });
      if (!resultado || resultado.pendente) {
        return { ...resultado, pendente: true };
      }
      return resultado;
    },
    async () => {
      throw empresaService.erroDominio(
        'O banco precisa suportar transações para pagar o 13.º salário com segurança.',
        'TRANSACOES_INDISPONIVEIS',
      );
    },
  );
}

module.exports = {
  TURNOS_POR_ANO,
  DIVISOR_DECIMO_TERCEIRO,
  obterValorPendente,
  obterResumo,
  processarNoTurno,
  listarPendentesEmpresa,
  pagarParaFuncionario,
};
