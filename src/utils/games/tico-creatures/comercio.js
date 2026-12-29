'use strict';
const crypto = require('node:crypto');
const Models = require('../../../models/games/tico-creatures');
const Trade = require('../../../models/games/tico-creatures/CreatureTrade');
const { normalizarContexto, garantirColecao } = require('./contexto');
const { executarTransacao, erroOperacao } = require('./transacao');
const { tocarPropriedade } = require('./propriedade');
const { resolverCarteiraCompra, transferirGold } = require('../../carteira');
const { obterEspeciePorId, RARIDADES } = require('../../../config/tico-creatures/catalogo');
const {obterForma}=require('../../../config/tico-creatures/desenvolvimento');
const config = require('../../../config/tico-creatures/comercio');
const { fold, regexLiteral } = require('../../formatting/text-search');

function snapshotCriatura(creature) {
  const species=obterEspeciePorId(creature.speciesId);if(!species)throw erroOperacao('CREATURE_NOT_FOUND');
  return {speciesId:creature.speciesId,name:creature.nickname||species.name,species:species.name,level:creature.level,rarity:species.rarity,
    form:obterForma(creature.speciesId,creature.currentFormId)?.nome||'Base',search:fold((creature.nickname||'')+' '+species.name),
    progressionRevision:Number(creature.progressionRevision)||0};
}
function snapshotValido(snapshot,creature){return Boolean(snapshot&&creature&&Number.isSafeInteger(snapshot.progressionRevision)&&snapshot.progressionRevision===(Number(creature.progressionRevision)||0));}

function criarComercio({
  models = Models, TradeModel = Trade, now = () => new Date(), startSession,
  isEnabled = group => require('./ativacao').obterAtivacaoGrupo('commerce', group),
  verifyMember, wallet = resolverCarteiraCompra, transfer = transferirGold,
} = {}) {
  const { Creature, CreatureCollection, CreatureTrainingSession, CreatureBattle, CreatureExpedition, CreatureRewardLedger } = models;
  async function context(ctx) {
    const c = normalizarContexto(ctx.ownerKey, ctx.groupId);
    if ((await isEnabled(c.groupId))!==true) throw erroOperacao('FEATURE_DISABLED');
    if (!verifyMember || await verifyMember(c.ownerKey, c.groupId) !== c.ownerKey) throw erroOperacao('IDENTITY_UNVERIFIED');
    return c;
  }
  const validateCode = code => { if (typeof code !== 'string' || !/^[A-F0-9]{12}$/u.test(code)) throw erroOperacao('INVALID_REQUEST'); };
  async function eligible(target, session, reservation = null) {
    await tocarPropriedade([target], session, Creature, reservation);
    const creature = await Creature.findOne(target).session(session).lean();
    const training = await CreatureTrainingSession.findOne({ ...target, activeSlot: true }).session(session).lean();
    const expedition = await CreatureExpedition.findOne({ ...target, activeSlot: true }).session(session).lean();
    const reward = await CreatureRewardLedger.findOne({ ...target, status: { $ne: 'APPLIED' } }).session(session).lean();
    const battles = await CreatureBattle.find({ groupId: target.groupId, participantKeys: target.ownerKey,
      $or: [{ 'challengerTeam.creatureId': target.creatureId }, { 'opponentTeam.creatureId': target.creatureId }] }).session(session).lean();
    if (training || expedition || reward || battles.some(b => b.activeSlot)) throw erroOperacao('CREATURE_BUSY');
    for (const battle of battles) {
      if (battle.status === 'FINISHED' && battle.mode !== 'PVP' && battle.outcome === 'CHALLENGER_WIN' &&
          battle.contributedKeys?.includes(target.ownerKey) && !(battle.rewardSettledKeys || []).includes(target.ownerKey)) {
        throw erroOperacao('REWARD_PENDING');
      }
    }
    return creature;
  }
  async function expire(groupId) {
    return executarTransacao(async session => {
      const expired = await TradeModel.find({ groupId, state: 'OPEN', expiresAt: { $lte: now() } }).session(session).lean();
      for (const offer of expired) {
        await Creature.updateOne({ creatureId: offer.creatureId, groupId, commerceReservation: offer.code },
          { $set: { commerceReservation: null }, $inc: { ownershipRevision: 1 } }, { session });
        await TradeModel.updateOne({ code: offer.code, state: 'OPEN' }, { $set: { state: 'EXPIRED' } }, { session });
      }
    }, startSession);
  }
  async function announce(ctx, { creatureId, kind = 'SALE', price = 0, recipientKey = null, requestedCreatureId = null, requestId }) {
    const c = await context(ctx);
    if (typeof creatureId !== 'string' || !creatureId || creatureId.length > 128 || (kind !== 'SALE' && price !== 0) || (kind === 'SALE' && (recipientKey || requestedCreatureId))) throw erroOperacao('INVALID_REQUEST');
    if (!['SALE','GIFT','SWAP'].includes(kind) || typeof requestId !== 'string' || !requestId || requestId.length > 128) throw erroOperacao('INVALID_REQUEST');
    if (kind === 'SALE' && (!Number.isSafeInteger(price) || price < config.MIN_PRICE || price > config.MAX_PRICE)) throw erroOperacao('INVALID_PRICE');
    if (kind !== 'SALE') {
      if (!recipientKey || recipientKey === c.ownerKey || await verifyMember(recipientKey, c.groupId) !== recipientKey) throw erroOperacao('INVALID_RECIPIENT');
      if (kind === 'SWAP' && (typeof requestedCreatureId !== 'string' || !requestedCreatureId || requestedCreatureId.length > 128)) throw erroOperacao('INVALID_REQUEST');
    }
    await garantirColecao(CreatureCollection, c);
    await expire(c.groupId);
    return executarTransacao(async session => {
      const previous = await TradeModel.findOne({ ...c, requestId }).session(session).lean();
      if (previous) {
        if (previous.creatureId !== creatureId || previous.kind !== kind || previous.price !== price ||
            previous.recipientKey !== recipientKey || previous.requestedCreatureId !== requestedCreatureId) throw erroOperacao('REQUEST_CONFLICT');
        return previous;
      }
      await CreatureCollection.updateOne(c, { $inc: { revision: 1 } }, { session });
      if (await TradeModel.countDocuments({ ...c, state: 'OPEN' }).session(session) >= config.MAX_ACTIVE) throw erroOperacao('OFFER_LIMIT');
      const creature = await eligible({ ...c, creatureId }, session);
      const wanted=kind==='SWAP'?await Creature.findOne({creatureId:requestedCreatureId,ownerKey:recipientKey,groupId:c.groupId}).session(session).lean():null;
      if(kind==='SWAP'&&!wanted)throw erroOperacao('CREATURE_NOT_FOUND');
      const code = crypto.randomBytes(6).toString('hex').toUpperCase();
      const offer = { ...c, code, creatureId, kind, price, recipientKey, requestedCreatureId, requestId,
        expiresAt: new Date(+now() + (kind === 'SALE' ? config.OFFER_HOURS : config.INVITE_HOURS) * 3600000),
        snapshot:snapshotCriatura(creature),requestedSnapshot:wanted?snapshotCriatura(wanted):null };
      await Creature.updateOne({ ...c, creatureId }, { $set: { commerceReservation: code } }, { session });
      return (await TradeModel.create([offer], { session }))[0].toObject();
    }, startSession);
  }
  async function detach(target, recipient, code, session) {
    const result = await Creature.updateOne(target, { $set: { ownerKey: recipient, commerceReservation: null, careTutors: [], careInvites: [], evolutionOffer: null },
      $inc: { ownershipRevision: 1, progressionRevision: 1 },
      $push: { transferHistory: { from: target.ownerKey, to: recipient, code, at: now() } } }, { session });
    if (result.matchedCount !== 1) throw erroOperacao('CREATURE_NOT_FOUND');
    await CreatureCollection.updateOne({ ownerKey: target.ownerKey, groupId: target.groupId },
      { $pull: { teamCreatureIds: target.creatureId }, $inc: { revision: 1 } }, { session });
    await CreatureCollection.updateOne({ ownerKey: target.ownerKey, groupId: target.groupId, companionCreatureId: target.creatureId },
      { $set: { companionCreatureId: null }, $inc: { revision: 1 } }, { session });
  }
  async function settle(ctx, code) {
    validateCode(code);
    const c = await context(ctx);
    await expire(c.groupId);
    const preview = await TradeModel.findOne({ groupId: c.groupId, code }).lean();
    if (!preview) throw erroOperacao('OFFER_NOT_FOUND');
    if (preview.ownerKey === c.ownerKey) throw erroOperacao('SELF_TRANSFER');
    if (await verifyMember(preview.ownerKey, c.groupId) !== preview.ownerKey) throw erroOperacao('IDENTITY_UNVERIFIED');
    if (preview.kind !== 'SALE' && preview.recipientKey !== c.ownerKey) throw erroOperacao('NOT_RECIPIENT');
    await garantirColecao(CreatureCollection, c);
    return executarTransacao(async session => {
      const offer = await TradeModel.findOne({ groupId: c.groupId, code }).session(session).lean();
      if (offer.state === 'SETTLED' && offer.buyerKey === c.ownerKey) return offer;
      if (offer.state !== 'OPEN' || new Date(offer.expiresAt) <= now()) throw erroOperacao('OFFER_UNAVAILABLE');
      const seller = { ownerKey: offer.ownerKey, groupId: c.groupId, creatureId: offer.creatureId };
      const offeredCreature=await eligible(seller,session,code);
      if(!snapshotValido(offer.snapshot,offeredCreature))throw erroOperacao('OFFER_CHANGED');
      if(offer.kind==='SWAP'){
        const requestedCreature=await eligible({...c,creatureId:offer.requestedCreatureId},session);
        if(!snapshotValido(offer.requestedSnapshot,requestedCreature))throw erroOperacao('OFFER_CHANGED');
      }
      if (offer.kind === 'SALE') {
        if (!Number.isSafeInteger(offer.price) || offer.price < config.MIN_PRICE || offer.price > config.MAX_PRICE) throw erroOperacao('INVALID_PRICE');
        const from = await wallet(c.ownerKey, c.groupId, { session });
        const to = await wallet(offer.ownerKey, c.groupId, { session });
        if (from.status !== 'OK') throw erroOperacao(from.status);
        if (to.status !== 'OK') throw erroOperacao(to.status);
        if (!Number.isSafeInteger(from.wallet.gold) || !Number.isSafeInteger(to.wallet.gold) || !Number.isSafeInteger(to.wallet.gold + offer.price)) throw erroOperacao('INVALID_BALANCE');
        if (from.wallet.gold < offer.price) throw erroOperacao('GOLD_INSUFICIENTE');
        await transfer(from.wallet.idWhatsApp, to.wallet.idWhatsApp, c.groupId, offer.price, 'Criatura ' + code, { session, strictTransaction: true, exactWallet: true });
      }
      await detach(seller, c.ownerKey, code, session);
      if (offer.kind === 'SWAP') await detach({ ...c, creatureId: offer.requestedCreatureId }, offer.ownerKey, code, session);
      await CreatureCollection.updateOne(c, { $inc: { revision: 1 } }, { session });
      return TradeModel.findOneAndUpdate({ code, state: 'OPEN' },
        { $set: { state: 'SETTLED', buyerKey: c.ownerKey, settledAt: now() } }, { session, returnDocument: 'after' }).lean();
    }, startSession);
  }
  async function cancel(ctx, code, decline = false) {
    validateCode(code);
    const c = await context(ctx);
    return executarTransacao(async session => {
      const offer = await TradeModel.findOne({ groupId: c.groupId, code }).session(session).lean();
      if (!offer || (decline ? offer.recipientKey : offer.ownerKey) !== c.ownerKey) throw erroOperacao('OFFER_NOT_FOUND');
      if (offer.state !== 'OPEN') return offer;
      await Creature.updateOne({ groupId: c.groupId, creatureId: offer.creatureId, commerceReservation: code },
        { $set: { commerceReservation: null }, $inc: { ownershipRevision: 1 } }, { session });
      return TradeModel.findOneAndUpdate({ code, state: 'OPEN' }, { $set: { state: new Date(offer.expiresAt)<=now()?'EXPIRED':decline?'DECLINED':'CANCELLED' } },
        { session, returnDocument: 'after' }).lean();
    }, startSession);
  }
  async function list(ctx, { mine = false, query = '', min = 0, max = config.MAX_PRICE, level = null, rarity = '', page = 1 } = {}) {
    const c = await context(ctx);
    if (![min,max,page].every(Number.isSafeInteger) || min < 0 || max < min || page < 1 || page > 1000) throw erroOperacao('INVALID_FILTER');
    if ((level != null && (!Number.isSafeInteger(level) || level < 1 || level > 100)) || typeof query !== 'string' || query.length > 100 || typeof rarity !== 'string' || rarity.length > 30) throw erroOperacao('INVALID_FILTER');
    await expire(c.groupId);
    const filter = { groupId: c.groupId, ...(mine ? { ownerKey: c.ownerKey } : { kind: 'SALE', state: 'OPEN' }), price: { $gte: min, $lte: max } };
    if (level != null) filter['snapshot.level'] = level;
    if (rarity) {const canonical=RARIDADES.find(r=>fold(r)===fold(rarity));if(!canonical)throw erroOperacao('INVALID_FILTER');filter['snapshot.rarity']=canonical;}
    if(query)filter['snapshot.search']={$regex:regexLiteral(fold(query))};
    const total = await TradeModel.countDocuments(filter);
    const rows = await TradeModel.find(filter).sort({ createdAt: -1 }).skip((page - 1) * config.PAGE_SIZE).limit(config.PAGE_SIZE).lean();
    return { rows, total, page };
  }
  async function inspect(ctx, code) {
    validateCode(code);
    const c = await context(ctx);
    await expire(c.groupId);
    const offer = await TradeModel.findOne({ groupId: c.groupId, code }).lean();
    if (!offer || (offer.kind !== 'SALE' && ![offer.ownerKey, offer.recipientKey].includes(c.ownerKey))) throw erroOperacao('OFFER_NOT_FOUND');
    if(offer.state==='OPEN'){
      const offered=await Creature.findOne({creatureId:offer.creatureId,groupId:c.groupId,ownerKey:offer.ownerKey}).select('progressionRevision').lean();
      const requested=offer.kind==='SWAP'?await Creature.findOne({creatureId:offer.requestedCreatureId,groupId:c.groupId,ownerKey:offer.recipientKey}).select('progressionRevision').lean():null;
      return {...offer,changed:!snapshotValido(offer.snapshot,offered)||(offer.kind==='SWAP'&&!snapshotValido(offer.requestedSnapshot,requested))};
    }
    return offer;
  }
  return { announce, settle, cancel, list, inspect, expire };
}
module.exports = { criarComercio };
