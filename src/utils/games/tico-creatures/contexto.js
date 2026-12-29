'use strict';

// Um único contexto de propriedade e os helpers de persistência do RPG.
const { normalizarJid, normalizarJidUsuario, getJidDomain } = require('../../identity');

function normalizarGroupId(value) {
  const jid = normalizarJid(value);
  return jid && getJidDomain(jid) === 'g.us' ? jid : null;
}

function normalizarContexto(ownerKey, groupId) {
  const owner = normalizarJidUsuario(ownerKey);
  const grupo = normalizarGroupId(groupId);
  if (!owner || !grupo) throw new TypeError('É necessário informar um explorador e um grupo válidos.');
  return { ownerKey: owner, groupId: grupo };
}

function lerDocumento(consulta) {
  return consulta && typeof consulta.lean === 'function' ? consulta.lean() : consulta;
}

function filtroRevisao(revisao) {
  return revisao === 0 ? { $in: [0, null] } : revisao;
}

async function garantirColecao(CollectionModel, contexto) {
  let colecao = await lerDocumento(CollectionModel.findOne(contexto));
  if (colecao) return colecao;
  try { return await CollectionModel.create(contexto); }
  catch(error) {
    if(error?.code !== 11000) throw error;
    colecao = await lerDocumento(CollectionModel.findOne(contexto));
    if(colecao) return colecao;
    throw error;
  }
}
// Autorização compartilhada de alvo de batalha e de convite de tutor.
async function resolverMembroCriatura(jid,sock,groupId){
 try{
  const {resolveVerifiedUserContext}=require('../../../services/tico-user-identity-context');
  const {authorizeAgendaGroup,checkAgendaBlocked}=require('../../../services/tico-scheduler/agenda-access');
  const person=await resolveVerifiedUserContext(jid,{strict:true});
  await authorizeAgendaGroup(sock,groupId,person,{full:false});
  await checkAgendaBlocked(person);
  return person.id;
 }catch{return null;}
}
function extrairMencoesCriatura(msg){
 const {getMessageContentLayers}=require('../../message-content');
 const candidates=getMessageContentLayers(msg).flatMap(layer=>Object.values(layer).flatMap(value=>Array.isArray(value?.contextInfo?.mentionedJid)?value.contextInfo.mentionedJid:[]));
 if(Array.isArray(msg?.msg?.contextInfo?.mentionedJid))candidates.push(...msg.msg.contextInfo.mentionedJid);
 return [...new Set(candidates.map(normalizarJidUsuario).filter(Boolean))];
}
module.exports = {normalizarGroupId,normalizarContexto,lerDocumento,filtroRevisao,garantirColecao,resolverMembroCriatura,extrairMencoesCriatura};
