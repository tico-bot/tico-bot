'use strict';

const repository = require('../../repositories/trabalho');
const republicaEconomia = require('../../handlers/republica/economia');
const empresaService = require('./empresa.service');
const jornadaService = require('./jornada.service');
const afastamentoService = require('./afastamento.service');
const decimoTerceiroService = require('./decimo-terceiro.service');
const beneficiosService = require('./beneficios.service');
const { CONFIG_TICO_CLT } = require('../../config/trabalho');
const { executarComTransacaoOuFallback } = require('./transacao.service');

const locks = new Map();

function comLock(chave, tarefa) {
  const anterior = locks.get(chave) || Promise.resolve();
  const atual = anterior.catch(() => {}).then(tarefa);
  locks.set(chave, atual);
  return atual.finally(() => {
    if (locks.get(chave) === atual) locks.delete(chave);
  });
}

function erroDominio(mensagem, codigo) {
  return empresaService.erroDominio(mensagem, codigo);
}

function calcularContribuicaoBolsaTico(baseRemunerada) {
  const base = Math.max(0, Math.floor(Number(baseRemunerada) || 0));
  return Math.floor(
    base * CONFIG_TICO_CLT.folha.aliquotaContribuicaoBolsaTico / 100,
  );
}

async function processarTurno({
  idGrupo,
  funcionarioJid,
  funcionarioAliases = [],
  agora = new Date(),
}) {
  if (!idGrupo?.endsWith('@g.us')) {
    throw erroDominio('O ponto deve ser registrado no grupo do contrato.', 'GRUPO_INVALIDO');
  }
  if (!funcionarioJid) {
    throw erroDominio('Não foi possível identificar o funcionário.', 'FUNCIONARIO_INVALIDO');
  }
  if (!jornadaService.dentroDoHorario(agora)) {
    throw erroDominio(
      'O expediente está fechado. Horário comercial: 08:00 às 23:00 (Brasília).',
      'EXPEDIENTE_FECHADO',
    );
  }

  const contrato = await repository.buscarContratoAtivoDoFuncionario(
    idGrupo,
    [funcionarioJid, ...funcionarioAliases],
  );
  if (!contrato) {
    throw erroDominio('Você não possui contrato CLT ativo neste grupo.', 'SEM_CONTRATO_ATIVO');
  }

  return comLock(String(contrato._id), async () => {
    const contratoAtual = await repository.buscarContratoAtivoDoFuncionario(
      idGrupo,
      [funcionarioJid, ...funcionarioAliases],
    );
    if (!contratoAtual || String(contratoAtual._id) !== String(contrato._id)) {
      throw erroDominio('Seu contrato não está mais ativo.', 'CONTRATO_INDISPONIVEL');
    }

    const pagar = async session => {
      const contratoBloqueado = await repository.buscarContratoAtivoDoFuncionario(
        idGrupo,
        [funcionarioJid, ...funcionarioAliases],
        { session },
      );
      if (!contratoBloqueado || String(contratoBloqueado._id) !== String(contratoAtual._id)) {
        throw erroDominio('O contrato foi alterado durante o registro do ponto.', 'CONTRATO_INDISPONIVEL');
      }

      await afastamentoService.verificarBloqueioJornada({
        idGrupo,
        contrato: contratoBloqueado,
        funcionarioAliases: [funcionarioJid, ...funcionarioAliases],
        agora,
        session,
      });

      let atrasoMs = 0;
      let tempoComercialMs = 0;
      if (contratoBloqueado.ultimoTrabalho) {
        tempoComercialMs = jornadaService.calcularTempoComercial(
          contratoBloqueado.ultimoTrabalho,
          agora,
        );
        const tempoRestante = CONFIG_TICO_CLT.jornada.intervaloTurnosMs - tempoComercialMs;
        if (tempoRestante > 0) {
          const erro = erroDominio(
            'Seu próximo turno estará disponível em ' +
              jornadaService.formatarDuracao(tempoRestante) + '.',
            'TURNO_EM_ANDAMENTO',
          );
          erro.detalhes = Object.freeze({
            empresaNome: contratoBloqueado.empresaNome,
            cargo: contratoBloqueado.cargo,
            turnosConcluidos: Number(contratoBloqueado.turnosConcluidos) || 0,
            ultimoTrabalho: new Date(contratoBloqueado.ultimoTrabalho),
            intervaloTurnosMs: CONFIG_TICO_CLT.jornada.intervaloTurnosMs,
            tempoComercialMs,
            tempoRestanteMs: tempoRestante,
          });
          throw erro;
        }
        atrasoMs = Math.max(
          0,
          tempoComercialMs - CONFIG_TICO_CLT.jornada.intervaloTurnosMs,
        );
      }

      if (atrasoMs >= CONFIG_TICO_CLT.jornada.toleranciaMs) {
        const desligado = await repository.atualizarContratoAtivo(
          idGrupo,
          contratoBloqueado._id,
          {
            status: 'demitido',
            encerradoEm: agora,
            motivoEncerramento: 'Justa causa: atraso atingiu ou ultrapassou a tolerância de jornada.',
          },
          { session },
        );
        if (!desligado) {
          throw erroDominio('O contrato foi alterado durante o registro do ponto.', 'CONTRATO_INDISPONIVEL');
        }
        if (contratoBloqueado.reservaSalarioAtiva) {
          const reservaLiberada = await repository.liberarFolhaEmpresa(
            idGrupo,
            contratoBloqueado.empresaId,
            contratoBloqueado.salarioPorTurno,
            { session },
          );
          if (!reservaLiberada) {
            throw erroDominio('A reserva de folha deste contrato não pôde ser liberada.', 'RESERVA_FOLHA_INCONSISTENTE');
          }
        }
        return {
          justaCausa: true,
          detalhes: {
            empresaNome: contratoBloqueado.empresaNome,
            cargo: contratoBloqueado.cargo,
            turnosConcluidos: Number(contratoBloqueado.turnosConcluidos) || 0,
            ultimoTrabalho: new Date(contratoBloqueado.ultimoTrabalho),
            encerradoEm: new Date(agora),
            tempoComercialMs,
            intervaloTurnosMs: CONFIG_TICO_CLT.jornada.intervaloTurnosMs,
            atrasoMs,
            toleranciaMs: CONFIG_TICO_CLT.jornada.toleranciaMs,
            reservaSalarioLiberada: Boolean(contratoBloqueado.reservaSalarioAtiva),
          },
        };
      }

      const empresa = await repository.buscarEmpresaPorId(
        idGrupo,
        contratoBloqueado.empresaId,
        { session },
      );
      if (!empresa || empresa.status !== 'ativa') {
        throw erroDominio('A empresa que mantém seu contrato não está ativa.', 'EMPRESA_NAO_ENCONTRADA');
      }

      const salarioBruto = Math.max(0, Math.floor(Number(contratoBloqueado.salarioPorTurno) || 0));
      const descontoAtraso = jornadaService.calcularAtraso(salarioBruto, atrasoMs);
      const baseTributavel = Math.max(0, salarioBruto - descontoAtraso);
      if (baseTributavel <= 0) {
        throw erroDominio('O salário foi integralmente descontado pelo atraso.', 'SALARIO_ZERADO');
      }

      const requestId = String(contratoBloqueado._id) +
        ':turno:' + (Number(contratoBloqueado.turnosConcluidos) + 1);
      const jaPago = await repository.buscarLancamentoPorRequestId(requestId, { session });
      if (jaPago) {
        throw erroDominio('Este turno já foi liquidado. Consulte seu contrato e folha salarial.', 'TURNO_JA_PAGO');
      }

      const empresaSistema = empresa.origem === 'sistema';
      if (!empresaSistema && !contratoBloqueado.reservaSalarioAtiva) {
        const reservaCriada = await repository.reservarFolhaEmpresa(
          idGrupo,
          empresa._id,
          salarioBruto,
          { session },
        );
        if (!reservaCriada) {
          throw erroDominio(
            'A empresa precisa recompor a reserva salarial antes do próximo turno.',
            'SALDO_EMPRESA_INSUFICIENTE',
          );
        }
      }

      const caixa = empresaSistema
        ? { saldo: 0 }
        : await repository.pagarFolhaEmpresa(
          idGrupo,
          empresa._id,
          baseTributavel,
          salarioBruto,
          { session },
        );
      if (!caixa) {
        throw erroDominio(
          'A reserva salarial ou o caixa da empresa não possuem saldo suficiente para pagar este turno.',
          'RESERVA_FOLHA_INCONSISTENTE',
        );
      }

      const contribuicaoBolsaTico = calcularContribuicaoBolsaTico(baseTributavel);
      if (contribuicaoBolsaTico > 0) {
        await republicaEconomia.arrecadar(
          idGrupo,
          contribuicaoBolsaTico,
          'Contribuição salarial Tico CLT',
          'Folha salarial: ' + empresa.nome,
          'clt-bolsa-tico:' + requestId,
          {
            usuarioId: funcionarioJid,
            responsavelId: empresa.ownerJid,
            observacao: 'Retenção de ' +
              CONFIG_TICO_CLT.folha.aliquotaContribuicaoBolsaTico +
              '% sobre o salário após desconto por atraso; destinada integralmente ao Fundo Bolsa Tico.',
            fundoDestino: 'bolsa_familia',
            session,
          },
        );
      }

      const liquidacao = await republicaEconomia.liquidarRenda(
        funcionarioJid,
        idGrupo,
        baseTributavel,
        baseTributavel,
        'Salário do emprego',
        { session, descontoAdicional: contribuicaoBolsaTico },
      );

      const atualizado = await repository.registrarTurnoContrato(
        idGrupo,
        contratoBloqueado._id,
        contratoBloqueado.turnosConcluidos,
        {
          agora,
          atrasoMs,
          desconto: descontoAtraso,
          acumularDecimoTerceiro: (Number(contratoBloqueado.decimoTerceiroTurnosAcumulados) || 0) <
            decimoTerceiroService.TURNOS_POR_ANO,
          baseDecimoTerceiro: salarioBruto,
        },
        { session },
      );
      if (!atualizado) {
        throw erroDominio('O turno já foi registrado por outra operação.', 'TURNO_CONCORRENTE');
      }

      await repository.registrarLancamento({
        idGrupo,
        empresaId: empresa._id,
        requestId,
        tipo: 'salario',
        origemPagamento: empresaSistema ? 'sistema' : 'empresa',
        responsavelJid: empresa.ownerJid,
        beneficiarioJid: funcionarioJid,
        contratoId: contratoBloqueado._id,
        empresaNome: empresa.nome,
        cargo: contratoBloqueado.cargo,
        turnoNumero: atualizado.turnosConcluidos,
        valor: baseTributavel,
        salarioBruto,
        descontoAtraso,
        atrasoMs,
        imposto: liquidacao.imposto,
        contribuicaoBolsaTico,
        salarioLiquido: liquidacao.liquido,
        saldoAnterior: empresaSistema ? 0 : caixa.saldo + baseTributavel,
        saldoPosterior: empresaSistema ? 0 : caixa.saldo,
        descricao: 'Turno CLT #' + atualizado.turnosConcluidos,
      }, { session });

      const decimoTerceiro = await decimoTerceiroService.processarNoTurno({
        idGrupo,
        empresa,
        contrato: atualizado,
        funcionarioJid,
        session,
      });
      const beneficios = await beneficiosService.processarNoTurno({
        idGrupo,
        empresa,
        contrato: atualizado,
        funcionarioJid,
        turnoNumero: atualizado.turnosConcluidos,
        session,
      });
      const empresaFinal = beneficios.empresa || decimoTerceiro?.empresa || caixa;

      return {
        empresa: empresaFinal,
        contrato: atualizado,
        decimoTerceiro,
        beneficios,
        salarioBruto,
        descontoAtraso,
        salarioBase: baseTributavel,
        imposto: liquidacao.imposto,
        contribuicaoBolsaTico,
        salarioLiquido: liquidacao.liquido,
        atrasoMs,
      };
    };

    let resultado;
    try {
      resultado = await executarComTransacaoOuFallback(pagar, async () => {
        throw erroDominio(
          'O banco de dados não oferece transações para liquidar a folha com segurança. ' +
            'O turno não foi pago; verifique a configuração do MongoDB.',
          'TRANSACOES_INDISPONIVEIS',
        );
      });
    } catch (erro) {
      if (erro?.code === 11000) {
        throw erroDominio('Este turno já foi liquidado.', 'TURNO_JA_PAGO');
      }
      throw erro;
    }

    if (resultado?.justaCausa) {
      const erro = erroDominio(
        'Você atingiu ou ultrapassou a tolerância de atraso e perdeu o contrato por justa causa.',
        'JUSTA_CAUSA_ATRASO',
      );
      erro.detalhes = Object.freeze(resultado.detalhes || {});
      throw erro;
    }
    return resultado;
  });
}

async function listarFolhaFuncionario(idGrupo, funcionarioAliases, limite = 10) {
  return repository.listarLancamentosFuncionario(idGrupo, funcionarioAliases, limite);
}

module.exports = {
  processarTurno,
  listarFolhaFuncionario,
  calcularContribuicaoBolsaTico,
};
