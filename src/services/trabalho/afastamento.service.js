'use strict';

const RepublicaLicenca = require('../../models/RepublicaLicenca');
const repository = require('../../repositories/trabalho');
const empresaService = require('./empresa.service');
const { CONFIG_TICO_CLT } = require('../../config/trabalho');
const jornadaService = require('./jornada.service');

function aplicarSessao(query, session) {
  return session ? query.session(session) : query;
}

async function verificarBloqueioJornada({
  idGrupo,
  contrato,
  funcionarioAliases = [],
  agora = new Date(),
  session,
}) {
  const aliases = repository.normalizarAliases([contrato.funcionarioJid, ...funcionarioAliases]);
  const afastamento = await repository.buscarAfastamentoAprovadoDoContrato(
    idGrupo,
    contrato._id,
    { session },
  );

  let retornoRegularizado = false;
  if (afastamento && new Date(afastamento.fim).getTime() > agora.getTime()) {
    throw empresaService.erroDominio(
      'Você está de férias até ' + new Date(afastamento.fim).toLocaleString('pt-BR') +
        '. O registro de ponto ficará disponível após o retorno.',
      'FERIAS_EM_ANDAMENTO',
    );
  }
  if (afastamento) {
    const encerrado = await repository.concluirAfastamentoAprovado(
      idGrupo,
      afastamento._id,
      agora,
      { session },
    );
    if (encerrado) retornoRegularizado = true;
  }

  const ativa = await aplicarSessao(RepublicaLicenca.findOne({
    idGrupo,
    usuarioId: { $in: aliases },
    ativa: true,
    fim: { $gt: agora },
  }), session).lean();
  if (ativa) {
    throw empresaService.erroDominio(
      'Você está em licença parental até ' + new Date(ativa.fim).toLocaleString('pt-BR') +
        '. O registro de ponto ficará disponível após o retorno.',
      'LICENCA_PARENTAL_ATIVA',
    );
  }

  const expiradas = await aplicarSessao(RepublicaLicenca.find({
    idGrupo,
    usuarioId: { $in: aliases },
    fim: { $lte: agora },
    retornoRegularizado: { $ne: true },
  }), session).lean();
  if (expiradas.length) {
    await RepublicaLicenca.updateMany(
      { _id: { $in: expiradas.map(item => item._id) }, retornoRegularizado: { $ne: true } },
      { $set: { ativa: false, retornoRegularizado: true } },
      session ? { session } : {},
    );
    retornoRegularizado = true;
  }

  if (retornoRegularizado) {
    const ultimoTrabalho = jornadaService.retrocederTempoComercial(
      agora,
      CONFIG_TICO_CLT.jornada.intervaloTurnosMs,
    );
    await repository.regularizarUltimoTrabalho(
      idGrupo,
      contrato._id,
      ultimoTrabalho,
      { session },
    );
    contrato.ultimoTrabalho = ultimoTrabalho;
  }

  return { retornoRegularizado };
}

module.exports = { verificarBloqueioJornada };
