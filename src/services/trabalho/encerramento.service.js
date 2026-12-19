'use strict';

const repository = require('../../repositories/trabalho');
const { aliasesIntersect } = require('./identidade.service');
const { erroDominio } = require('./empresa.service');
const { executarComTransacaoOuFallback } = require('./transacao.service');

async function encerrarContrato({ idGrupo, contrato, status, motivo, agora, session }) {
  const atualizacao = {
    status,
    encerradoEm: agora,
    motivoEncerramento: String(motivo || '').trim().slice(0, 240),
  };

  if (session) {
    const encerrado = await repository.atualizarContratoAtivo(
      idGrupo, contrato._id, atualizacao, { session },
    );
    if (!encerrado) throw erroDominio('O contrato já foi encerrado.', 'CONTRATO_INDISPONIVEL');

    if (contrato.reservaSalarioAtiva) {
      const liberada = await repository.liberarFolhaEmpresa(
        idGrupo, contrato.empresaId, contrato.salarioPorTurno, { session },
      );
      if (!liberada) {
        throw erroDominio(
          'O contrato foi encerrado, mas a reserva de folha não pôde ser liberada.',
          'RESERVA_FOLHA_INCONSISTENTE',
        );
      }
    }
    await repository.encerrarBeneficiosDoContrato(
      idGrupo, contrato._id, contrato.turnosConcluidos, { session },
    );
    return encerrado;
  }

  // Sem transações, libera primeiro e compensa a reserva se o encerramento falhar.
  let reservaLiberada = false;
  if (contrato.reservaSalarioAtiva) {
    const liberada = await repository.liberarFolhaEmpresa(
      idGrupo, contrato.empresaId, contrato.salarioPorTurno,
    );
    if (!liberada) {
      throw erroDominio('A reserva de folha deste contrato não pôde ser liberada.', 'RESERVA_FOLHA_INCONSISTENTE');
    }
    reservaLiberada = true;
  }

  try {
    const encerrado = await repository.atualizarContratoAtivo(
      idGrupo, contrato._id, atualizacao,
    );
    if (!encerrado) {
      throw erroDominio('O contrato já foi encerrado.', 'CONTRATO_INDISPONIVEL');
    }
    try {
      await repository.encerrarBeneficiosDoContrato(
        idGrupo, contrato._id, contrato.turnosConcluidos,
      );
    } catch (erroBeneficios) {
      console.error('[TicoCLT] Não foi possível encerrar os benefícios após o desligamento:', erroBeneficios?.message || erroBeneficios);
    }
    return encerrado;
  } catch (erro) {
    if (reservaLiberada) {
      try {
        const restaurada = await repository.reservarFolhaEmpresa(
          idGrupo, contrato.empresaId, contrato.salarioPorTurno,
        );
        if (!restaurada) {
          throw new Error('A empresa não aceitou a restauração da reserva.');
        }
      } catch (erroCompensacao) {
        console.error(
          '[TicoCLT] Falha crítica ao restaurar reserva após encerramento incompleto:',
          erroCompensacao?.message || erroCompensacao,
        );
        throw erroDominio(
          'O encerramento falhou e a reserva salarial precisa de reconciliação administrativa.',
          'RESERVA_FOLHA_INCONSISTENTE',
        );
      }
    }
    throw erro;
  }
}

async function demitirFuncionario({
  idGrupo,
  empresa,
  empregadorAliases = [],
  funcionarioAliases,
  motivo = 'Desligamento pela empresa',
  agora = new Date(),
}) {
  if (!aliasesIntersect(empresa?.ownerAliases, empregadorAliases)) {
    throw erroDominio('Somente o proprietário pode desligar funcionários desta empresa.', 'SEM_PERMISSAO_EMPRESA');
  }

  const executar = async session => {
    const contrato = await repository.buscarContratoAtivoNaEmpresa(
      idGrupo, empresa._id, funcionarioAliases, session ? { session } : {},
    );
    if (!contrato) {
      throw erroDominio('Este participante não possui contrato ativo na sua empresa.', 'FUNCIONARIO_NAO_ENCONTRADO');
    }
    return encerrarContrato({
      idGrupo,
      contrato,
      status: 'demitido',
      motivo: motivo || 'Desligamento pela empresa',
      agora,
      session,
    });
  };

  return executarComTransacaoOuFallback(executar, async () => executar(null));
}

async function pedirDemissao({ idGrupo, funcionarioAliases, agora = new Date() }) {
  const executar = async session => {
    const contrato = await repository.buscarContratoAtivoDoFuncionario(
      idGrupo, funcionarioAliases, session ? { session } : {},
    );
    if (!contrato) {
      throw erroDominio('Você não possui contrato de trabalho ativo neste grupo.', 'SEM_CONTRATO_ATIVO');
    }
    return encerrarContrato({
      idGrupo,
      contrato,
      status: 'pedido_demissao',
      motivo: 'Pedido de demissão pelo funcionário.',
      agora,
      session,
    });
  };

  return executarComTransacaoOuFallback(executar, async () => executar(null));
}

module.exports = {
  demitirFuncionario,
  pedirDemissao,
};
