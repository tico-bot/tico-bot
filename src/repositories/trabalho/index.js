'use strict';

const {
  Empresa,
  PropostaEmprego,
  ContratoTrabalho,
  LancamentoEmpresa,
} = require('../../models/trabalho');
const { CONFIG_TICO_CLT } = require('../../config/trabalho');

const INTERVALO_FERIAS_TURNOS = CONFIG_TICO_CLT.beneficios.turnosPorDiaDeFerias;

function normalizarAliases(aliases = []) {
  return [...new Set((Array.isArray(aliases) ? aliases : [aliases])
    .filter(value => typeof value === 'string' && value.trim())
    .map(value => value.trim().toLowerCase()))];
}

async function criarEmpresa(dados, options = {}) {
  return Empresa.create([dados], options.session ? { session: options.session } : {})
    .then(resultados => resultados[0]);
}

async function buscarEmpresaPorId(idGrupo, empresaId, options = {}) {
  let query = Empresa.findOne({ _id: empresaId, idGrupo });
  if (options.session) query = query.session(options.session);
  return query.lean();
}

async function removerEmpresa(idGrupo, empresaId) {
  return Empresa.deleteOne({ _id: empresaId, idGrupo });
}

async function buscarEmpresaDoProprietario(idGrupo, aliases, options = {}) {
  let query = Empresa.findOne({
    idGrupo,
    ownerAliases: { $in: normalizarAliases(aliases) },
    status: 'ativa',
  });
  if (options.session) query = query.session(options.session);
  return query.lean();
}

async function buscarEmpresaPorNome(idGrupo, nomeNormalizado, options = {}) {
  let query = Empresa.findOne({ idGrupo, nomeNormalizado, status: 'ativa' });
  if (options.session) query = query.session(options.session);
  return query.lean();
}

async function buscarEmpresaSistema(idGrupo, codigoSistema, options = {}) {
  let query = Empresa.findOne({ idGrupo, origem: 'sistema', codigoSistema, status: 'ativa' });
  if (options.session) query = query.session(options.session);
  return query.lean();
}

async function listarEmpresas(idGrupo, limite = 20) {
  return Empresa.find({ idGrupo, status: 'ativa' })
    .sort({ createdAt: 1 })
    .limit(Math.max(1, Math.min(50, limite)))
    .lean();
}

async function atualizarSaldoEmpresa(idGrupo, empresaId, filtroSaldo, variacao, options = {}) {
  return Empresa.findOneAndUpdate(
    { _id: empresaId, idGrupo, status: 'ativa', ...filtroSaldo },
    { $inc: { saldo: variacao } },
    { returnDocument: 'after', ...(options.session ? { session: options.session } : {}) },
  );
}

async function reservarFolhaEmpresa(idGrupo, empresaId, valor, options = {}) {
  const quantia = Math.max(0, Math.floor(Number(valor) || 0));
  if (!quantia) return buscarEmpresaPorId(idGrupo, empresaId, options);
  return Empresa.findOneAndUpdate(
    {
      _id: empresaId,
      idGrupo,
      status: 'ativa',
      $expr: {
        $gte: [
          { $subtract: ['$saldo', { $ifNull: ['$folhaReservada', 0] }] },
          quantia,
        ],
      },
    },
    { $inc: { folhaReservada: quantia } },
    { returnDocument: 'after', ...(options.session ? { session: options.session } : {}) },
  );
}

async function liberarFolhaEmpresa(idGrupo, empresaId, valor, options = {}) {
  const quantia = Math.max(0, Math.floor(Number(valor) || 0));
  if (!quantia) return null;
  return Empresa.findOneAndUpdate(
    {
      _id: empresaId,
      idGrupo,
      status: { $in: ['ativa', 'suspensa', 'encerrada'] },
      folhaReservada: { $gte: quantia },
    },
    { $inc: { folhaReservada: -quantia } },
    { returnDocument: 'after', ...(options.session ? { session: options.session } : {}) },
  );
}

async function retirarSaldoLivreEmpresa(idGrupo, empresaId, valor, options = {}) {
  const quantia = Math.max(0, Math.floor(Number(valor) || 0));
  if (!quantia) return null;
  return Empresa.findOneAndUpdate(
    {
      _id: empresaId,
      idGrupo,
      status: 'ativa',
      $expr: {
        $gte: [
          { $subtract: ['$saldo', { $ifNull: ['$folhaReservada', 0] }] },
          quantia,
        ],
      },
    },
    { $inc: { saldo: -quantia } },
    { returnDocument: 'after', ...(options.session ? { session: options.session } : {}) },
  );
}

async function pagarFolhaEmpresa(idGrupo, empresaId, valorPago, valorReservado = valorPago, options = {}) {
  const pagamento = Math.max(0, Math.floor(Number(valorPago) || 0));
  const reserva = Math.max(0, Math.floor(Number(valorReservado) || 0));
  if (!pagamento || !reserva) return null;
  return Empresa.findOneAndUpdate(
    {
      _id: empresaId,
      idGrupo,
      status: 'ativa',
      $expr: {
        $and: [
          { $gte: ['$saldo', pagamento] },
          { $gte: [{ $ifNull: ['$folhaReservada', 0] }, reserva] },
        ],
      },
    },
    { $inc: { saldo: -pagamento, folhaReservada: -reserva } },
    { returnDocument: 'after', ...(options.session ? { session: options.session } : {}) },
  );
}

async function criarProposta(dados, options = {}) {
  const opcoes = options.session ? { session: options.session } : {};
  const resultados = await PropostaEmprego.create([dados], opcoes);
  return resultados[0];
}

async function buscarPropostaPorCodigo(idGrupo, codigo, options = {}) {
  let query = PropostaEmprego.findOne({ idGrupo, codigo: String(codigo || '').trim().toLowerCase() });
  if (options.session) query = query.session(options.session);
  return query.lean();
}

async function buscarPropostaPorMensagem(idGrupo, mensagemId) {
  return PropostaEmprego.findOne({ idGrupo, mensagemIds: String(mensagemId || '') }).lean();
}

async function registrarMensagemProposta(idGrupo, propostaId, mensagemId) {
  if (!mensagemId) return null;
  return PropostaEmprego.updateOne(
    { _id: propostaId, idGrupo },
    { $push: { mensagemIds: { $each: [String(mensagemId)], $slice: -10 } } },
  );
}

async function listarPropostasPendentes(idGrupo, aliases, limite = 20) {
  return PropostaEmprego.find({
    idGrupo,
    candidatoAliases: { $in: normalizarAliases(aliases) },
    status: 'pendente',
    empregadorJid: { $not: /@system\.tico$/i },
    $or: [
      { tipoProcesso: 'manual' },
      { tipoProcesso: { $exists: false } },
    ],
    expiraEm: { $gt: new Date() },
  }).sort({ createdAt: -1 }).limit(Math.max(1, Math.min(50, limite))).lean();
}

async function listarCandidaturasSistemaLegadas(limite = 100) {
  return PropostaEmprego.find({
    status: 'pendente',
    empregadorJid: /@system\.tico$/i,
    $or: [
      { tipoProcesso: { $exists: false } },
      { tipoProcesso: 'manual' },
    ],
  })
    .sort({ createdAt: 1 })
    .limit(Math.max(1, Math.min(200, limite)))
    .lean();
}

async function buscarCandidaturaAutomaticaPendente(idGrupo, empresaId, aliases) {
  return PropostaEmprego.findOne({
    idGrupo,
    empresaId,
    candidatoAliases: { $in: normalizarAliases(aliases) },
    tipoProcesso: 'automatico',
    status: 'em_analise',
  }).lean();
}

async function listarCandidaturasAutomaticasVencidas(agora = new Date(), limite = 50) {
  return PropostaEmprego.find({
    tipoProcesso: 'automatico',
    status: 'em_analise',
    processarEm: { $lte: agora },
  })
    .sort({ processarEm: 1 })
    .limit(Math.max(1, Math.min(100, limite)))
    .lean();
}

async function listarPropostasDaEmpresa(idGrupo, empresaId, status = 'pendente', limite = 30) {
  const filtro = { idGrupo, empresaId, status };
  if (status === 'pendente') filtro.expiraEm = { $gt: new Date() };
  return PropostaEmprego.find(filtro)
    .sort({ createdAt: -1 })
    .limit(Math.max(1, Math.min(50, limite)))
    .lean();
}

async function atualizarStatusProposta(idGrupo, propostaId, statusAtual, atualizacao, options = {}) {
  return PropostaEmprego.findOneAndUpdate(
    { _id: propostaId, idGrupo, status: statusAtual },
    { $set: atualizacao },
    { returnDocument: 'after', ...(options.session ? { session: options.session } : {}) },
  );
}

async function buscarContratoAtivoDoFuncionario(idGrupo, aliases, options = {}) {
  let query = ContratoTrabalho.findOne({
    idGrupo,
    funcionarioAliases: { $in: normalizarAliases(aliases) },
    status: 'ativo',
  });
  if (options.session) query = query.session(options.session);
  return query.lean();
}

async function listarContratosAtivosDaEmpresa(idGrupo, empresaId, limite = 50) {
  return ContratoTrabalho.find({ idGrupo, empresaId, status: 'ativo' })
    .sort({ admitidoEm: 1 })
    .limit(Math.max(1, Math.min(100, limite)))
    .lean();
}

async function obterReservaFolhaEmpresa(idGrupo, empresaId, options = {}) {
  let query = Empresa.findOne({ _id: empresaId, idGrupo }).select('folhaReservada');
  if (options.session) query = query.session(options.session);
  const empresa = await query.lean();
  return Math.max(0, Math.floor(Number(empresa?.folhaReservada) || 0));
}

async function buscarContratoPorId(idGrupo, contratoId, options = {}) {
  let query = ContratoTrabalho.findOne({ _id: contratoId, idGrupo });
  if (options.session) query = query.session(options.session);
  return query.lean();
}

async function consumirDiasFerias(idGrupo, contratoId, dias, options = {}) {
  const quantidade = Math.max(1, Math.floor(Number(dias) || 0));
  return ContratoTrabalho.findOneAndUpdate(
    { _id: contratoId, idGrupo, status: 'ativo', feriasDiasDisponiveis: { $gte: quantidade } },
    { $inc: { feriasDiasDisponiveis: -quantidade } },
    { returnDocument: 'after', ...(options.session ? { session: options.session } : {}) },
  );
}

async function buscarContratoAtivoNaEmpresa(idGrupo, empresaId, aliases, options = {}) {
  let query = ContratoTrabalho.findOne({
    idGrupo,
    empresaId,
    funcionarioAliases: { $in: normalizarAliases(aliases) },
    status: 'ativo',
  });
  if (options.session) query = query.session(options.session);
  return query.lean();
}

async function criarContrato(dados, options = {}) {
  const resultados = await ContratoTrabalho.create(
    [dados],
    options.session ? { session: options.session } : {},
  );
  return resultados[0];
}

async function atualizarContratoAtivo(idGrupo, contratoId, atualizacao, options = {}) {
  return ContratoTrabalho.findOneAndUpdate(
    { _id: contratoId, idGrupo, status: 'ativo' },
    { $set: atualizacao },
    { returnDocument: 'after', ...(options.session ? { session: options.session } : {}) },
  );
}

async function registrarTurnoContrato(idGrupo, contratoId, turnosAnteriores, dados, options = {}) {
  const incrementos = {
    turnosConcluidos: 1,
    totalAtrasoMs: Math.max(0, Number(dados.atrasoMs) || 0),
    totalDescontos: Math.max(0, Number(dados.desconto) || 0),
  };
  if ((turnosAnteriores + 1) % INTERVALO_FERIAS_TURNOS === 0) {
    incrementos.feriasDiasDisponiveis = 1;
  }
  if (dados.acumularDecimoTerceiro) {
    incrementos.decimoTerceiroBaseAcumulada = Math.max(0, Number(dados.baseDecimoTerceiro) || 0);
    incrementos.decimoTerceiroTurnosAcumulados = 1;
  }
  return ContratoTrabalho.findOneAndUpdate(
    { _id: contratoId, idGrupo, status: 'ativo', turnosConcluidos: turnosAnteriores },
    {
      $set: {
        ultimoTrabalho: dados.agora,
        reservaSalarioAtiva: false,
      },
      $inc: incrementos,
    },
    { returnDocument: 'after', ...(options.session ? { session: options.session } : {}) },
  );
}

async function removerContrato(idGrupo, contratoId, options = {}) {
  return ContratoTrabalho.deleteOne(
    { _id: contratoId, idGrupo },
    options.session ? { session: options.session } : {},
  );
}

async function buscarLancamentoPorRequestId(requestId, options = {}) {
  let query = LancamentoEmpresa.findOne({ requestId });
  if (options.session) query = query.session(options.session);
  return query.lean();
}

async function registrarLancamento(dados, options = {}) {
  const resultados = await LancamentoEmpresa.create(
    [dados],
    options.session ? { session: options.session } : {},
  );
  return resultados[0];
}

async function listarLancamentosEmpresa(idGrupo, empresaId, limite = 20) {
  return LancamentoEmpresa.find({ idGrupo, empresaId })
    .sort({ createdAt: -1 })
    .limit(Math.max(1, Math.min(50, limite)))
    .lean();
}

async function listarLancamentosFuncionario(idGrupo, funcionarioAliases, limite = 20) {
  return LancamentoEmpresa.find({
    idGrupo,
    beneficiarioJid: { $in: normalizarAliases(funcionarioAliases) },
    tipo: { $in: ['salario', 'ferias', 'decimo_terceiro', 'beneficio'] },
  })
    .sort({ createdAt: -1 })
    .limit(Math.max(1, Math.min(50, limite)))
    .lean();
}

module.exports = {
  normalizarAliases,
  criarEmpresa,
  buscarEmpresaPorId,
  removerEmpresa,
  buscarEmpresaDoProprietario,
  buscarEmpresaPorNome,
  buscarEmpresaSistema,
  listarEmpresas,
  atualizarSaldoEmpresa,
  reservarFolhaEmpresa,
  liberarFolhaEmpresa,
  retirarSaldoLivreEmpresa,
  pagarFolhaEmpresa,
  criarProposta,
  buscarPropostaPorCodigo,
  buscarPropostaPorMensagem,
  registrarMensagemProposta,
  listarPropostasPendentes,
  listarCandidaturasSistemaLegadas,
  buscarCandidaturaAutomaticaPendente,
  listarCandidaturasAutomaticasVencidas,
  listarPropostasDaEmpresa,
  atualizarStatusProposta,
  buscarContratoAtivoDoFuncionario,
  listarContratosAtivosDaEmpresa,
  obterReservaFolhaEmpresa,
  buscarContratoAtivoNaEmpresa,
  buscarContratoPorId,
  consumirDiasFerias,
  criarContrato,
  atualizarContratoAtivo,
  registrarTurnoContrato,
  removerContrato,
  buscarLancamentoPorRequestId,
  registrarLancamento,
  listarLancamentosEmpresa,
  listarLancamentosFuncionario,
  ...require('./afastamento.repository'),
  ...require('./remuneracao.repository'),
};
