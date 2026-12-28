'use strict';

const { normalizarJidUsuario, resolveIdentityAliases } = require('../utils/identity');
const { validGroupId } = require('./tico-group-panel-access');
const { alterarGold, transferirGold } = require('../utils/carteira');
const CarteiraGrupo = require('../models/CarteiraGrupo');
const Usuario = require('../models/Usuario');
const BotLog = require('../models/BotLog');

class AdminEconomyError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
function fail(status, message) { throw new AdminEconomyError(status, message); }
function validateUser(raw) {
  const id = normalizarJidUsuario(raw);
  if (!id) fail(400, 'Identificador inv\u00e1lido.');
  return id;
}
function validateGroup(raw) {
  if (!validGroupId(raw)) {
    fail(400, 'Grupo inv\u00e1lido. Selecione um grupo.');
  }
  return raw;
}
function validateAmount(value) {
  if (!Number.isSafeInteger(value) || value <= 0) fail(400, 'Informe uma quantidade inteira positiva.');
  return value;
}
function validateReason(raw) {
  if (typeof raw !== 'string') fail(400, 'Informe o motivo administrativo (15 a 240 caracteres).');
  const reason = raw.trim().replace(/ +/gu, ' ');
  if (reason.length < 15 || reason.length > 240 || /[\p{Cc}\p{Cf}]/u.test(reason)) {
    fail(400, 'Informe um motivo administrativo v\u00e1lido (15 a 240 caracteres).');
  }
  // A justificativa n\u00e3o pode incluir dados pessoais, segredos ou pagamentos reais.
  const plain = reason.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  if (/\b(?:pix|reais|dinheiro|pagamento|cartao|comprovante|paypal|binance|boleto)\b|r\s*\$|https?:\/\/|@|(?:\d[ .()-]*){9,}/u.test(plain)) {
    fail(400, 'N\u00e3o informe pagamentos reais, dados pessoais ou links. Prata n\u00e3o pode ser vendida.');
  }
  return reason;
}

function createAdminEconomyService({
  Wallet = CarteiraGrupo,
  User = Usuario,
  Audit = BotLog,
  resolveAliases = resolveIdentityAliases,
  debit = alterarGold,
  transfer = transferirGold,
} = {}) {
  async function verifiedIds(raw) {
    const id = validateUser(raw);
    const aliases = await resolveAliases([id], { verifiedOnly: true });
    if (!Array.isArray(aliases) || !aliases.includes(id)) fail(409, 'Identidade n\u00e3o confirmada.');
    return aliases;
  }

  // O helper legado aceita variantes telef\u00f4nicas. A administra\u00e7\u00e3o s\u00f3 pode
  // operar sobre equival\u00eancias verificadas, nunca escolher uma carteira amb\u00edgua.
  async function walletTarget(raw, group) {
    const aliases = await verifiedIds(raw);
    const legacy = await resolveAliases([aliases[0]], { includeBrazilianVariants: true });
    const extras = legacy.filter(id => !aliases.includes(id));
    if (extras.length && await Wallet.exists({ idWhatsApp: { $in: extras }, idGrupo: group })) {
      fail(409, 'Carteiras com identidade amb\u00edgua. Nenhum saldo foi alterado.');
    }
    const rows = await Wallet.find({ idWhatsApp: { $in: aliases }, idGrupo: group })
      .select('idWhatsApp gold').limit(2).lean();
    if (!rows.length) fail(404, 'Carteira n\u00e3o encontrada.');
    if (rows.length !== 1) fail(409, 'Carteiras com identidade amb\u00edgua. Nenhum saldo foi alterado.');
    return { wallet: rows[0], aliases };
  }

  function resetUpdate(reference) {
    // Registro da perda e saldo zerado na mesma atualiza\u00e7\u00e3o de cada carteira.
    // O saldo usado no extrato \u00e9 o valor no instante da escrita, n\u00e3o o de uma leitura anterior.
    return [{ $set: {
      gold: 0,
      goldHistory: { $slice: [{ $concatArrays: [
        { $ifNull: ['$goldHistory', []] },
        [{ type: 'gasto', item: 'Correcao admin ' + reference, amount: '$gold', date: '$$NOW' }],
      ] }, -50] },
    } }];
  }

  async function execute(actorRaw, action, body = {}) {
    const actor = validateUser(actorRaw);
    const account = await User.findOne({ idWhatsApp: actor }).select('idWhatsApp role banido').lean();
    if (!account || account.role !== 'admin' || account.banido) fail(403, 'Administra\u00e7\u00e3o n\u00e3o autorizada.');
    if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'Dados inv\u00e1lidos.');

    const target = ['remove', 'reset-user', 'reset-member'].includes(action) ? validateUser(body.idWhatsApp) : null;
    if (action === 'remove' && body.operacao !== 'remover') {
      fail(403, 'N\u00e3o existe concess\u00e3o ou venda de Prata. Somente corre\u00e7\u00f5es de d\u00e9bito s\u00e3o permitidas.');
    }
    if (!['remove', 'reset-user', 'reset-member', 'reset-group', 'transfer'].includes(action)) {
      fail(400, 'A\u00e7\u00e3o econ\u00f4mica inv\u00e1lida.');
    }
    const group = action === 'reset-user' ? null : validateGroup(body.idGrupo);
    const amount = ['remove', 'transfer'].includes(action) ? validateAmount(body.valor) : null;
    const reason = validateReason(body.motivo);
    let source = null;
    let destination = null;
    let ids = null;
    if (action === 'remove' || action === 'reset-member') source = await walletTarget(target, group);
    if (action === 'reset-user') ids = await verifiedIds(target);
    if (action === 'transfer') {
      [source, destination] = await Promise.all([
        walletTarget(body.idOrigem, group), walletTarget(body.idDestino, group),
      ]);
      if (source.aliases.some(id => destination.aliases.includes(id))) fail(400, 'Origem e destino devem ser diferentes.');
    }
    if (amount !== null && source && (source.wallet.gold || 0) < amount) fail(409, 'Saldo insuficiente.');

    const details = { action, target: source?.wallet.idWhatsApp || target, destination: destination?.wallet.idWhatsApp || null,
      amount, reason };
    // Altera\u00e7\u00f5es sem registro administrativo pr\u00e9vio falham de forma segura.
    let record;
    try {
      record = await Audit.create({ tipo: 'info', comando: 'economia-admin', origem: 'admin',
        mensagem: 'Economia: correcao administrativa iniciada', usuario: actor, grupo: group,
        detalhe: JSON.stringify(details) });
      if (!record?._id) throw new Error('Registro sem identificador.');
    } catch {
      fail(503, 'Auditoria indispon\u00edvel. Nenhum saldo foi alterado.');
    }
    const reference = String(record._id);
    const label = 'Correcao admin ' + reference;
    let result;
    try {
      if (action === 'remove') {
        const wallet = await debit(source.wallet.idWhatsApp, group, -amount, label, { exactWallet: true });
        result = { idWhatsApp: source.wallet.idWhatsApp, goldAtual: wallet.gold };
      } else if (action === 'transfer') {
        const { de, para } = await transfer(source.wallet.idWhatsApp, destination.wallet.idWhatsApp,
          group, amount, label, { exactWallet: true });
        result = { goldOrigem: de.gold, goldDestino: para.gold };
      } else if (action === 'reset-member') {
        const changed = await Wallet.updateOne({ idWhatsApp: source.wallet.idWhatsApp, idGrupo: group, gold: { $gt: 0 } }, resetUpdate(reference), { updatePipeline: true });
        result = { membrosAtualizados: changed.modifiedCount };
      } else if (action === 'reset-group') {
        const changed = await Wallet.updateMany({ idGrupo: group, gold: { $gt: 0 } }, resetUpdate(reference), { updatePipeline: true });
        result = { membrosAtualizados: changed.modifiedCount };
      } else {
        const changed = await Wallet.updateMany({ idWhatsApp: { $in: ids }, gold: { $gt: 0 } }, resetUpdate(reference), { updatePipeline: true });
        // Apenas o reset explicitamente global inclui a carteira privada/legada.
        const legacy = await User.updateMany({ idWhatsApp: { $in: ids }, gold: { $gt: 0 } }, resetUpdate(reference), { updatePipeline: true });
        result = { gruposAtualizados: changed.modifiedCount, carteirasLegadasAtualizadas: legacy.modifiedCount };
      }
    } catch (error) {
      try { await Audit.updateOne({ _id: record._id }, { $set: {
        tipo: 'warn', mensagem: 'Economia: correcao nao concluida; conferir extrato',
        detalhe: JSON.stringify({ ...details, resultado: 'nao-concluido' }),
      } }); } catch { /* O registro inicial e o extrato continuam disponiveis. */ }
      if (error instanceof RangeError && /saldo insuficiente/i.test(error.message)) fail(409, 'Saldo insuficiente.');
      fail(503, 'Opera\u00e7\u00e3o n\u00e3o confirmada. Confira a auditoria ' + reference + ' antes de tentar novamente.');
    }
    let auditPending = false;
    try {
      const updatedAudit = await Audit.updateOne({ _id: record._id }, { $set: {
        mensagem: 'Economia: correcao administrativa concluida',
        detalhe: JSON.stringify({ ...details, resultado: result }),
      } });
      if (!updatedAudit?.matchedCount) auditPending = true;
    } catch { auditPending = true; }
    return { ok: true, ...result, auditoriaId: reference, auditoriaPendente: auditPending };
  }
  return { execute };
}

const adminEconomy = createAdminEconomyService();
function adminEconomyResponse(res, error) {
  if (error instanceof AdminEconomyError) return res.status(error.status).json({ error: error.message });
  return res.status(503).json({ error: 'Economia administrativa indispon\u00edvel.' });
}
function adminEconomyRoute(action, bodyFor = req => req.body || {}) {
  return async (req, res) => {
    try { return res.json(await adminEconomy.execute(req.admin?.idWhatsApp, action, bodyFor(req))); }
    catch (error) { return adminEconomyResponse(res, error); }
  };
}

module.exports = { createAdminEconomyService, adminEconomy, adminEconomyResponse, adminEconomyRoute, validateReason };
