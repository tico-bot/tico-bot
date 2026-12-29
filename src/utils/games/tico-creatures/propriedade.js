'use strict';
const Creature = require('../../../models/games/tico-creatures/Creature');
const Trade = require('../../../models/games/tico-creatures/CreatureTrade');
const { executarTransacao, erroOperacao } = require('./transacao');

// Uma oferta abandonada não prende a criatura após a validade.
async function liberarReservaExpirada(target, session, CreatureModel=Creature, TradeModel=Trade, date=new Date()) {
  const row=await CreatureModel.findOne(target).select('commerceReservation').session(session).lean();
  const code=row?.commerceReservation;
  if(!code)return false;
  const offer=await TradeModel.findOne({code,groupId:target.groupId,ownerKey:target.ownerKey,creatureId:target.creatureId}).session(session).lean();
  if(!offer)return false;
  if(offer.state==='OPEN'){
    if(new Date(offer.expiresAt)>date)return false;
    const closed=await TradeModel.updateOne({code,groupId:target.groupId,state:'OPEN',expiresAt:{$lte:date}},{$set:{state:'EXPIRED'}},{session});
    if(closed.matchedCount!==1)return false;
  }else if(!['EXPIRED','CANCELLED','DECLINED'].includes(offer.state))return false;
  const released=await CreatureModel.updateOne({...target,commerceReservation:code},{$set:{commerceReservation:null},$inc:{ownershipRevision:1}},{session});
  return released.matchedCount===1;
}
async function tocarPropriedade(targets, session, CreatureModel = Creature, reservation = null) {
  for (const target of [...targets].sort((a, b) => a.creatureId.localeCompare(b.creatureId))) {
    const scope={creatureId:target.creatureId,ownerKey:target.ownerKey,groupId:target.groupId};
    const lock=()=>CreatureModel.updateOne({...scope,commerceReservation:reservation},{$inc:{ownershipRevision:1}},{session});
    let result=await lock();
    if(result.matchedCount!==1&&reservation===null&&await liberarReservaExpirada(scope,session,CreatureModel))result=await lock();
    if(result.matchedCount!==1)throw erroOperacao('CREATURE_RESERVED');
  }
}
async function comReservaPropriedade(targets, callback, { CreatureModel = Creature, startSession } = {}) {
  return executarTransacao(async session => {
    await tocarPropriedade(targets, session, CreatureModel);
    return callback(session);
  }, startSession);
}
module.exports = { tocarPropriedade, comReservaPropriedade, liberarReservaExpirada };
