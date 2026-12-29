'use strict';
const {resolveVerifiedUserContext}=require('../../../services/tico-user-identity-context');
const {criarServicoEquipaTecnicas}=require('./equipa-tecnicas');
const Collection=require('../../../models/games/tico-creatures/CreatureCollection');
const {isGroupJid}=require('../../identity');
const {obterEspeciePorId}=require('../../../config/tico-creatures');
const {calcularProgressoCriatura}=require('./progressao');
const {resumirCuidados}=require('./cuidados-regras');
const equipa=criarServicoEquipaTecnicas();
async function consultarCompanheiroPerfil(raw,groupIds,{identify=resolveVerifiedUserContext,CollectionModel=Collection,team=equipa}={}){
 const ids=[...new Set((Array.isArray(groupIds)?groupIds:[groupIds]).filter(isGroupJid))];
 if(!ids.length)return null;
 const person=await identify(raw,{strict:true});
 if(!person?.id)return null;
 let groupId=ids[0];
 if(ids.length>1){const row=await CollectionModel.findOne({ownerKey:person.id,groupId:{$in:ids},companionCreatureId:{$type:'string'}}).sort({updatedAt:-1}).lean();if(!row)return null;groupId=row.groupId;}
 const result=await team.consultarEquipe({ownerKey:person.id,groupId});
 const creature=result.team?.find(c=>c.creatureId===result.companionCreatureId);
 if(!creature)return null;
 const species=obterEspeciePorId(creature.speciesId);if(!species)return null;
 const stats=resumirCuidados(creature);
 return {name:creature.nickname||species.name||species.nome,rarity:species.rarity||species.raridade,level:calcularProgressoCriatura(Number(creature.xp)||0).nivel,bond:stats.bond,health:stats.care.health,energy:stats.care.energy,fullness:stats.care.fullness,happiness:stats.care.happiness};
}
module.exports={consultarCompanheiroPerfil};