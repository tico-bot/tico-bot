'use strict';

const AfastamentoTrabalho = require('../../models/trabalho/AfastamentoTrabalho');
const ContratoTrabalho = require('../../models/trabalho/ContratoTrabalho');

function aplicarSessao(query, session) {
  return session ? query.session(session) : query;
}

async function criarAfastamento(dados, options = {}) {
  const resultados = await AfastamentoTrabalho.create(
    [dados],
    options.session ? { session: options.session } : {},
  );
  return resultados[0];
}

async function buscarAfastamentoAbertoPorContrato(idGrupo, contratoId, options = {}) {
  return aplicarSessao(AfastamentoTrabalho.findOne({
    idGrupo, contratoId, controleAberto: true,
  }), options.session).lean();
}

async function buscarAfastamentoAprovadoDoContrato(idGrupo, contratoId, options = {}) {
  return aplicarSessao(AfastamentoTrabalho.findOne({
    idGrupo, contratoId, controleAberto: true, status: 'aprovado',
  }), options.session).lean();
}

async function buscarAfastamentoPorCodigoEmpresa(idGrupo, empresaId, codigo, options = {}) {
  return aplicarSessao(AfastamentoTrabalho.findOne({
    idGrupo,
    empresaId,
    codigo: String(codigo || '').trim().toLowerCase(),
  }), options.session).lean();
}

async function buscarAfastamentoPorMensagem(idGrupo, mensagemId) {
  return AfastamentoTrabalho.findOne({
    idGrupo,
    mensagemIds: String(mensagemId || ''),
    status: 'solicitado',
    controleAberto: true,
  }).lean();
}

async function registrarMensagemAfastamento(idGrupo, afastamentoId, mensagemId) {
  if (!mensagemId) return null;
  return AfastamentoTrabalho.updateOne(
    { _id: afastamentoId, idGrupo, status: 'solicitado', controleAberto: true },
    { $push: { mensagemIds: { $each: [String(mensagemId)], $slice: -10 } } },
  );
}

async function listarAfastamentosPendentesEmpresa(idGrupo, empresaId, limite = 30) {
  return AfastamentoTrabalho.find({
    idGrupo, empresaId, status: 'solicitado', controleAberto: true,
  })
    .sort({ solicitadoEm: 1 })
    .limit(Math.max(1, Math.min(50, limite)))
    .lean();
}

async function buscarUltimoAfastamentoDoContrato(idGrupo, contratoId) {
  return AfastamentoTrabalho.findOne({ idGrupo, contratoId })
    .sort({ solicitadoEm: -1 })
    .lean();
}

async function atualizarAfastamentoSolicitado(idGrupo, afastamentoId, atualizacao, options = {}) {
  return AfastamentoTrabalho.findOneAndUpdate(
    { _id: afastamentoId, idGrupo, status: 'solicitado', controleAberto: true },
    { $set: atualizacao },
    { returnDocument: 'after', ...(options.session ? { session: options.session } : {}) },
  );
}

async function concluirAfastamentoAprovado(idGrupo, afastamentoId, agora, options = {}) {
  return AfastamentoTrabalho.findOneAndUpdate(
    {
      _id: afastamentoId,
      idGrupo,
      status: 'aprovado',
      controleAberto: true,
      fim: { $lte: agora },
    },
    { $set: { status: 'concluido', controleAberto: false, concluidoEm: agora } },
    { returnDocument: 'after', ...(options.session ? { session: options.session } : {}) },
  );
}

async function regularizarUltimoTrabalho(idGrupo, contratoId, ultimoTrabalho, options = {}) {
  return ContratoTrabalho.updateOne(
    { _id: contratoId, idGrupo, status: 'ativo' },
    { $set: { ultimoTrabalho } },
    options.session ? { session: options.session } : {},
  );
}

module.exports = {
  criarAfastamento,
  buscarAfastamentoAbertoPorContrato,
  buscarAfastamentoAprovadoDoContrato,
  buscarAfastamentoPorCodigoEmpresa,
  buscarAfastamentoPorMensagem,
  registrarMensagemAfastamento,
  listarAfastamentosPendentesEmpresa,
  buscarUltimoAfastamentoDoContrato,
  atualizarAfastamentoSolicitado,
  concluirAfastamentoAprovado,
  regularizarUltimoTrabalho,
};
