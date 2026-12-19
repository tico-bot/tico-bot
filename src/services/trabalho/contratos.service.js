'use strict';

const crypto = require('node:crypto');
const repository = require('../../repositories/trabalho');
const identidade = require('../../utils/identity');
const { CONFIG_TICO_CLT, resolverCargo } = require('../../config/trabalho');
const { executarComTransacaoOuFallback } = require('./transacao.service');
const { erroDominio } = require('./empresa.service');
const { aliasesIntersect } = require('./identidade.service');

function validarSalario(valor) {
  const salario = Number(valor);
  if (!Number.isSafeInteger(salario) ||
      salario < CONFIG_TICO_CLT.proposta.salarioMinimo ||
      salario > CONFIG_TICO_CLT.proposta.salarioMaximo) {
    throw erroDominio('Informe um salário por turno entre 1 e 10.000.000 Pratas.', 'SALARIO_INVALIDO');
  }
  return salario;
}

function ehCandidaturaAutomatica(proposta) {
  return proposta?.tipoProcesso === 'automatico' ||
    String(proposta?.empregadorJid || '').endsWith('@system.tico');
}

async function enviarProposta({
  idGrupo,
  empresa,
  empregadorJid,
  empregadorAliases = [],
  candidatoJid,
  candidatoAliases = [],
  cargo,
  salarioPorTurno,
  mensagem = '',
  processoAutomatico = false,
  tempoSelecaoMs = CONFIG_TICO_CLT.selecaoAutomatica.duracaoMs,
  chanceAprovacao = null,
  agora = new Date(),
}) {
  const cargoDigitado = String(cargo || '').trim().replace(/\s+/g, ' ');
  const cargoCatalogado = resolverCargo(cargoDigitado);
  const cargoNormalizado = cargoCatalogado?.nome || cargoDigitado;
  const salario = validarSalario(salarioPorTurno);
  const aliasesEmpregador = repository.normalizarAliases([empregadorJid, ...empregadorAliases]);
  const aliasesCandidato = repository.normalizarAliases([candidatoJid, ...candidatoAliases]);

  if (!empresa || empresa.status !== 'ativa') {
    throw erroDominio('A empresa não está ativa.', 'EMPRESA_NAO_ENCONTRADA');
  }
  if (processoAutomatico && empresa.origem !== 'sistema') {
    throw erroDominio('A seleção automática só pode ser usada por empresas do sistema.', 'PROCESSO_SELETIVO_INVALIDO');
  }
  const chance = processoAutomatico ? Number(chanceAprovacao) : null;
  if (processoAutomatico && (!Number.isFinite(chance) || chance < 0 || chance > 100)) {
    throw erroDominio('A chance de aprovação automática precisa estar entre 0 e 100%.', 'CHANCE_SELECAO_INVALIDA');
  }
  if (processoAutomatico && (!Number.isFinite(Number(tempoSelecaoMs)) || Number(tempoSelecaoMs) < 1)) {
    throw erroDominio('O tempo de seleção automática é inválido.', 'TEMPO_SELECAO_INVALIDO');
  }
  if (!aliasesIntersect(empresa.ownerAliases, aliasesEmpregador)) {
    throw erroDominio('Somente o proprietário pode enviar propostas por esta empresa.', 'SEM_PERMISSAO_EMPRESA');
  }
  if (cargoNormalizado.length < 2 || cargoNormalizado.length > CONFIG_TICO_CLT.proposta.cargoMaximo) {
    throw erroDominio('O cargo precisa ter entre 2 e 60 caracteres.', 'CARGO_INVALIDO');
  }
  if (!candidatoJid || aliasesCandidato.length === 0) {
    throw erroDominio('Marque um participante válido do grupo.', 'CANDIDATO_INVALIDO');
  }
  if (await identidade.sameWhatsAppIdentity(empregadorJid, candidatoJid, null, aliasesEmpregador, aliasesCandidato)) {
    throw erroDominio('Você não pode enviar uma proposta para si mesmo.', 'PROPOSTA_PARA_SI');
  }

  if (empresa.origem !== 'sistema') {
    const reservaAtual = await repository.obterReservaFolhaEmpresa(idGrupo, empresa._id);
    if (Number(empresa.saldo) < reservaAtual + salario) {
      throw erroDominio(
        'O caixa da empresa precisa cobrir a reserva salarial da equipe e o primeiro turno deste novo funcionário.',
        'CAIXA_EMPRESA_INSUFICIENTE_PARA_CONTRATAR',
      );
    }
  }

  const contratoAtivo = await repository.buscarContratoAtivoDoFuncionario(idGrupo, aliasesCandidato);
  if (contratoAtivo) {
    throw erroDominio('Este participante já possui um contrato ativo neste grupo.', 'CANDIDATO_JA_EMPREGADO');
  }

  const pendentes = await repository.listarPropostasPendentes(idGrupo, aliasesCandidato, 50);
  const candidaturaAutomatica = processoAutomatico
    ? await repository.buscarCandidaturaAutomaticaPendente(idGrupo, empresa._id, aliasesCandidato)
    : null;
  if (candidaturaAutomatica ||
      pendentes.some(proposta => String(proposta.empresaId) === String(empresa._id))) {
    throw erroDominio('Este participante já possui uma proposta ou candidatura em andamento nesta empresa.', 'PROPOSTA_DUPLICADA');
  }

  const codigo = crypto.randomBytes(4).toString('hex');
  const processarEm = processoAutomatico
    ? new Date(agora.getTime() + Number(tempoSelecaoMs))
    : null;
  try {
    return await repository.criarProposta({
      idGrupo,
      codigo,
      empresaId: empresa._id,
      empresaNome: empresa.nome,
      empregadorJid,
      empregadorAliases: aliasesEmpregador,
      candidatoJid,
      candidatoAliases: aliasesCandidato,
      cargo: cargoNormalizado,
      salarioPorTurno: salario,
      mensagem: String(mensagem || '').trim().slice(0, CONFIG_TICO_CLT.proposta.mensagemMaxima),
      tipoProcesso: processoAutomatico ? 'automatico' : 'manual',
      processarEm,
      chanceAprovacao: chance,
      status: processoAutomatico ? 'em_analise' : 'pendente',
      expiraEm: processoAutomatico
        ? processarEm
        : new Date(agora.getTime() + CONFIG_TICO_CLT.proposta.validadeMs),
    });
  } catch (erro) {
    if (erro?.code === 11000) {
      throw erroDominio('Não foi possível registrar a proposta duplicada. Tente novamente.', 'PROPOSTA_DUPLICADA');
    }
    throw erro;
  }
}

async function listarPropostasRecebidas(idGrupo, candidatoAliases, limite = 20) {
  const propostas = await repository.listarPropostasPendentes(idGrupo, candidatoAliases, limite);
  return propostas.filter(proposta => !ehCandidaturaAutomatica(proposta));
}

async function listarFuncionarios(idGrupo, empresaId) {
  return repository.listarContratosAtivosDaEmpresa(idGrupo, empresaId);
}

async function listarPropostasDaEmpresa(idGrupo, empresaId) {
  return repository.listarPropostasDaEmpresa(idGrupo, empresaId, 'pendente');
}

async function obterContratoAtivo(idGrupo, funcionarioAliases) {
  return repository.buscarContratoAtivoDoFuncionario(idGrupo, funcionarioAliases);
}

async function aceitarProposta({
  idGrupo,
  codigo,
  candidatoJid,
  candidatoAliases = [],
  automatico = false,
  agora = new Date(),
}) {
  const aliases = repository.normalizarAliases([candidatoJid, ...candidatoAliases]);
  const proposta = await repository.buscarPropostaPorCodigo(idGrupo, codigo);
  if (!proposta) throw erroDominio('Proposta não encontrada neste grupo.', 'PROPOSTA_NAO_ENCONTRADA');
  if (!aliasesIntersect(proposta.candidatoAliases, aliases)) {
    throw erroDominio('Esta proposta foi enviada a outro participante.', 'PROPOSTA_NAO_E_SUA');
  }
  if (!automatico && ehCandidaturaAutomatica(proposta)) {
    throw erroDominio('Esta candidatura é automática. Aguarde o resultado da seleção.', 'PROCESSO_SELETIVO_AUTOMATICO');
  }

  const statusEsperado = automatico ? 'em_analise' : 'pendente';
  const processarEmMs = new Date(proposta.processarEm).getTime();
  if (proposta.status !== statusEsperado ||
      (automatico && (proposta.tipoProcesso !== 'automatico' ||
        !Number.isFinite(processarEmMs) || processarEmMs > agora.getTime()))) {
    throw erroDominio('Esta candidatura ainda não está pronta ou já foi processada.', 'PROPOSTA_INDISPONIVEL');
  }

  if (!automatico && new Date(proposta.expiraEm).getTime() <= agora.getTime()) {
    await repository.atualizarStatusProposta(idGrupo, proposta._id, 'pendente', {
      status: 'expirada',
      respondidaEm: agora,
    });
    throw erroDominio('O prazo para aceitar esta proposta terminou.', 'PROPOSTA_EXPIRADA');
  }

  const empresa = await repository.buscarEmpresaPorId(idGrupo, proposta.empresaId);
  if (!empresa || empresa.status !== 'ativa') {
    throw erroDominio('A empresa que enviou a proposta não está mais ativa.', 'EMPRESA_NAO_ENCONTRADA');
  }
  const contratoAtivo = await repository.buscarContratoAtivoDoFuncionario(idGrupo, aliases);
  if (contratoAtivo) throw erroDominio('Você já possui outro contrato ativo neste grupo.', 'CANDIDATO_JA_EMPREGADO');

  const criarVinculo = async session => {
    const atual = await repository.buscarPropostaPorCodigo(idGrupo, codigo, { session });
    const processarEmAtual = new Date(atual?.processarEm).getTime();
    const aindaDisponivel = atual?.status === statusEsperado &&
      (automatico
        ? atual.tipoProcesso === 'automatico' && Number.isFinite(processarEmAtual) &&
          processarEmAtual <= agora.getTime()
        : new Date(atual.expiraEm).getTime() > agora.getTime());
    if (!aindaDisponivel) {
      throw erroDominio('A proposta deixou de estar disponível.', 'PROPOSTA_INDISPONIVEL');
    }
    if (!aliasesIntersect(atual.candidatoAliases, aliases)) {
      throw erroDominio('Esta proposta foi enviada a outro participante.', 'PROPOSTA_NAO_E_SUA');
    }
    const reservaCriada = empresa.origem === 'sistema'
      ? true
      : await repository.reservarFolhaEmpresa(
        idGrupo,
        atual.empresaId,
        atual.salarioPorTurno,
        { session },
      );
    if (!reservaCriada) {
      throw erroDominio(
        'O caixa disponível não permite reservar o salário deste novo contrato.',
        'CAIXA_EMPRESA_INSUFICIENTE_PARA_CONTRATAR',
      );
    }

    const contrato = await repository.criarContrato({
      idGrupo,
      empresaId: atual.empresaId,
      empresaNome: atual.empresaNome,
      empresaOrigem: empresa.origem || 'usuario',
      propostaId: atual._id,
      empregadorJid: atual.empregadorJid,
      empregadorAliases: atual.empregadorAliases,
      funcionarioJid: candidatoJid,
      funcionarioAliases: aliases,
      cargo: atual.cargo,
      salarioPorTurno: atual.salarioPorTurno,
      status: 'ativo',
      admitidoEm: agora,
      ultimoTrabalho: null,
      reservaSalarioAtiva: empresa.origem !== 'sistema',
      turnosConcluidos: 0,
    }, { session });

    const resposta = await repository.atualizarStatusProposta(
      idGrupo,
      atual._id,
      statusEsperado,
      { status: 'aceita', respondidaEm: agora, contratoId: contrato._id },
      { session },
    );
    if (!resposta) {
      throw erroDominio('A proposta já recebeu uma resposta.', 'PROPOSTA_INDISPONIVEL');
    }
    return { contrato, proposta: resposta };
  };

  const fallback = async () => {
    const atual = await repository.buscarPropostaPorCodigo(idGrupo, codigo);
    const processarEmAtual = new Date(atual?.processarEm).getTime();
    const aindaDisponivel = atual?.status === statusEsperado &&
      (automatico
        ? atual.tipoProcesso === 'automatico' && Number.isFinite(processarEmAtual) &&
          processarEmAtual <= agora.getTime()
        : new Date(atual.expiraEm).getTime() > agora.getTime());
    if (!aindaDisponivel) {
      throw erroDominio('A proposta já recebeu uma resposta ou expirou.', 'PROPOSTA_INDISPONIVEL');
    }
    if (!aliasesIntersect(atual.candidatoAliases, aliases)) {
      throw erroDominio('Esta proposta foi enviada a outro participante.', 'PROPOSTA_NAO_E_SUA');
    }

    const reservaCriada = empresa.origem === 'sistema'
      ? true
      : await repository.reservarFolhaEmpresa(
        idGrupo, atual.empresaId, atual.salarioPorTurno,
      );
    if (!reservaCriada) {
      throw erroDominio(
        'O caixa disponível não permite reservar o salário deste novo contrato.',
        'CAIXA_EMPRESA_INSUFICIENTE_PARA_CONTRATAR',
      );
    }

    let contrato = null;
    try {
      contrato = await repository.criarContrato({
        idGrupo,
        empresaId: atual.empresaId,
        empresaNome: atual.empresaNome,
        empresaOrigem: empresa.origem || 'usuario',
        propostaId: atual._id,
        empregadorJid: atual.empregadorJid,
        empregadorAliases: atual.empregadorAliases,
        funcionarioJid: candidatoJid,
        funcionarioAliases: aliases,
        cargo: atual.cargo,
        salarioPorTurno: atual.salarioPorTurno,
        status: 'ativo',
        admitidoEm: agora,
        ultimoTrabalho: null,
        reservaSalarioAtiva: empresa.origem !== 'sistema',
        turnosConcluidos: 0,
      });
      const resposta = await repository.atualizarStatusProposta(
        idGrupo,
        atual._id,
        statusEsperado,
        { status: 'aceita', respondidaEm: agora, contratoId: contrato._id },
      );
      if (!resposta) throw erroDominio('A proposta já recebeu uma resposta.', 'PROPOSTA_INDISPONIVEL');
      return { contrato, proposta: resposta };
    } catch (erro) {
      if (contrato) await repository.removerContrato(idGrupo, contrato._id).catch(() => {});
      if (empresa.origem !== 'sistema') {
        await repository.liberarFolhaEmpresa(idGrupo, atual.empresaId, atual.salarioPorTurno)
          .catch(estorno => console.error('[TicoCLT] Falha ao liberar reserva de proposta:', estorno?.message || estorno));
      }
      if (erro?.code === 11000) {
        throw erroDominio('Você já possui um contrato ativo neste grupo.', 'CANDIDATO_JA_EMPREGADO');
      }
      throw erro;
    }
  };

  try {
    return await executarComTransacaoOuFallback(criarVinculo, fallback);
  } catch (erro) {
    if (erro?.code === 11000) {
      throw erroDominio('Você já possui um contrato ativo neste grupo.', 'CANDIDATO_JA_EMPREGADO');
    }
    throw erro;
  }
}

async function recusarProposta({ idGrupo, codigo, candidatoJid, candidatoAliases = [], agora = new Date() }) {
  const aliases = repository.normalizarAliases([candidatoJid, ...candidatoAliases]);
  const proposta = await repository.buscarPropostaPorCodigo(idGrupo, codigo);
  if (!proposta) throw erroDominio('Proposta não encontrada neste grupo.', 'PROPOSTA_NAO_ENCONTRADA');
  if (!aliasesIntersect(proposta.candidatoAliases, aliases)) {
    throw erroDominio('Esta proposta foi enviada a outro participante.', 'PROPOSTA_NAO_E_SUA');
  }
  if (ehCandidaturaAutomatica(proposta)) {
    throw erroDominio('Esta candidatura é automática. Aguarde o resultado da seleção.', 'PROCESSO_SELETIVO_AUTOMATICO');
  }
  if (proposta.status !== 'pendente') {
    throw erroDominio('Esta proposta já foi respondida ou cancelada.', 'PROPOSTA_INDISPONIVEL');
  }
  if (new Date(proposta.expiraEm).getTime() <= agora.getTime()) {
    await repository.atualizarStatusProposta(idGrupo, proposta._id, 'pendente', {
      status: 'expirada',
      respondidaEm: agora,
    });
    throw erroDominio('O prazo para responder esta proposta terminou.', 'PROPOSTA_EXPIRADA');
  }
  const atualizada = await repository.atualizarStatusProposta(
    idGrupo,
    proposta._id,
    'pendente',
    { status: 'recusada', respondidaEm: agora },
  );
  if (!atualizada) throw erroDominio('A proposta já recebeu uma resposta.', 'PROPOSTA_INDISPONIVEL');
  return atualizada;
}

module.exports = {
  aliasesIntersect,
  validarSalario,
  enviarProposta,
  listarPropostasRecebidas,
  listarFuncionarios,
  listarPropostasDaEmpresa,
  obterContratoAtivo,
  aceitarProposta,
  recusarProposta,
};
