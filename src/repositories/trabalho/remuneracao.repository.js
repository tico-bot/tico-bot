'use strict';

const ContratoTrabalho = require('../../models/trabalho/ContratoTrabalho');
const BeneficioTrabalho = require('../../models/trabalho/BeneficioTrabalho');

function opcoesConsulta(options = {}) {
  return options.session ? { session: options.session } : {};
}

async function liquidarAcumuladoDecimoTerceiro({
  idGrupo,
  contratoId,
  baseEsperada,
  turnosEsperados,
  options = {},
}) {
  return ContratoTrabalho.findOneAndUpdate(
    {
      _id: contratoId,
      idGrupo,
      status: { $in: ['ativo', 'encerrado', 'demitido', 'pedido_demissao'] },
      decimoTerceiroBaseAcumulada: baseEsperada,
      decimoTerceiroTurnosAcumulados: turnosEsperados,
    },
    {
      $set: {
        decimoTerceiroBaseAcumulada: 0,
        decimoTerceiroTurnosAcumulados: 0,
      },
      $inc: { decimoTerceiroCiclosPagos: 1 },
    },
    { returnDocument: 'after', ...opcoesConsulta(options) },
  );
}

async function listarContratosDecimoTerceiroPendente(idGrupo, empresaId, limite = 50) {
  return ContratoTrabalho.find({
    idGrupo,
    empresaId,
    $or: [
      { status: 'ativo', decimoTerceiroTurnosAcumulados: { $gte: 360 } },
      {
        status: { $in: ['encerrado', 'demitido', 'pedido_demissao'] },
        decimoTerceiroTurnosAcumulados: { $gt: 0 },
      },
    ],
    decimoTerceiroBaseAcumulada: { $gt: 0 },
  })
    .sort({ funcionarioJid: 1 })
    .limit(Math.max(1, Math.min(100, limite)))
    .lean();
}

async function buscarContratoEncerradoDaEmpresa(idGrupo, empresaId, aliases, options = {}) {
  return ContratoTrabalho.findOne({
    idGrupo,
    empresaId,
    funcionarioAliases: { $in: aliases },
    status: { $in: ['encerrado', 'demitido', 'pedido_demissao'] },
  }, null, opcoesConsulta(options)).sort({ createdAt: -1 }).lean();
}

async function buscarContratoElegivelDecimoTerceiro(idGrupo, empresaId, aliases, options = {}) {
  return ContratoTrabalho.findOne({
    idGrupo,
    empresaId,
    funcionarioAliases: { $in: aliases },
    $or: [
      { status: 'ativo', decimoTerceiroTurnosAcumulados: { $gte: 360 } },
      {
        status: { $in: ['encerrado', 'demitido', 'pedido_demissao'] },
        decimoTerceiroTurnosAcumulados: { $gt: 0 },
      },
    ],
    decimoTerceiroBaseAcumulada: { $gt: 0 },
  }, null, opcoesConsulta(options)).lean();
}

async function criarBeneficio(dados, options = {}) {
  const resultados = await BeneficioTrabalho.create(
    [dados],
    opcoesConsulta(options),
  );
  return resultados[0];
}

async function buscarBeneficioAtivo(idGrupo, contratoId, tipo, options = {}) {
  return BeneficioTrabalho.findOne({
    idGrupo,
    contratoId,
    tipo,
    status: 'ativo',
  }, null, opcoesConsulta(options)).lean();
}

async function listarBeneficiosDoContrato(idGrupo, contratoId, options = {}) {
  return BeneficioTrabalho.find({ idGrupo, contratoId, status: 'ativo' }, null, opcoesConsulta(options))
    .sort({ tipo: 1 })
    .lean();
}

async function listarBeneficiosDaEmpresa(idGrupo, empresaId, limite = 100) {
  return BeneficioTrabalho.find({
    idGrupo,
    empresaId,
    status: { $in: ['ativo', 'suspenso'] },
  })
    .sort({ funcionarioJid: 1, tipo: 1 })
    .limit(Math.max(1, Math.min(200, limite)))
    .lean();
}

async function listarBeneficiosVencidosDoContrato(idGrupo, contratoId, turnoNumero, options = {}) {
  return BeneficioTrabalho.find({
    idGrupo,
    contratoId,
    status: { $in: ['ativo', 'suspenso'] },
    proximoPagamentoTurno: { $lte: turnoNumero },
  }, null, opcoesConsulta(options))
    .sort({ proximoPagamentoTurno: 1 })
    .lean();
}

async function registrarPagamentoBeneficio({
  idGrupo,
  beneficio,
  turnoNumero,
  options = {},
}) {
  return BeneficioTrabalho.findOneAndUpdate(
    {
      _id: beneficio._id,
      idGrupo,
      status: beneficio.status,
      pagamentosRealizados: beneficio.pagamentosRealizados,
      proximoPagamentoTurno: beneficio.proximoPagamentoTurno,
    },
    {
      $set: {
        ultimoPagamentoTurno: turnoNumero,
        proximoPagamentoTurno: beneficio.proximoPagamentoTurno + beneficio.intervaloTurnos,
        status: beneficio.status === 'suspenso' &&
          beneficio.proximoPagamentoTurno + beneficio.intervaloTurnos > turnoNumero
          ? 'encerrado'
          : beneficio.status,
      },
      $inc: {
        pagamentosRealizados: 1,
        totalPago: beneficio.valor,
      },
    },
    { returnDocument: 'after', ...opcoesConsulta(options) },
  );
}

async function encerrarBeneficiosDoContrato(idGrupo, contratoId, turnosConcluidos, options = {}) {
  const turnoFinal = Math.max(0, Number(turnosConcluidos) || 0);
  const opcoes = opcoesConsulta(options);
  const pendentes = await BeneficioTrabalho.updateMany(
    {
      idGrupo,
      contratoId,
      status: 'ativo',
      proximoPagamentoTurno: { $lte: turnoFinal },
    },
    { $set: { status: 'suspenso' } },
    opcoes,
  );
  const futuros = await BeneficioTrabalho.updateMany(
    {
      idGrupo,
      contratoId,
      status: 'ativo',
      proximoPagamentoTurno: { $gt: turnoFinal },
    },
    { $set: { status: 'encerrado' } },
    opcoes,
  );
  return { pendentes: pendentes.modifiedCount || 0, encerrados: futuros.modifiedCount || 0 };
}

async function encerrarBeneficio(idGrupo, beneficioId) {
  return BeneficioTrabalho.findOneAndUpdate(
    { _id: beneficioId, idGrupo, status: 'ativo' },
    { $set: { status: 'encerrado' } },
    { returnDocument: 'after' },
  );
}

module.exports = {
  liquidarAcumuladoDecimoTerceiro,
  listarContratosDecimoTerceiroPendente,
  buscarContratoElegivelDecimoTerceiro,
  buscarContratoEncerradoDaEmpresa,
  criarBeneficio,
  buscarBeneficioAtivo,
  listarBeneficiosDoContrato,
  listarBeneficiosDaEmpresa,
  listarBeneficiosVencidosDoContrato,
  registrarPagamentoBeneficio,
  encerrarBeneficio,
  encerrarBeneficiosDoContrato,
};
