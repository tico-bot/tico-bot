'use strict';
const { listarGruposRollout, obterAtivacaoGrupo }=require('../../utils/games/tico-creatures/ativacao');
const { agoraLocal }=require('../../utils/tempo');
const { sistemaPadrao, formatarEncontro }=require('../../handlers/diversao/tico-creatures/exploracao');
const { enviarFichaComArte }=require('../../handlers/diversao/tico-creatures/mensagens');
const { getGroupAccessStatus }=require('../tico-group-access-policy');
const { participantFor,isAdminParticipant }=require('../tico-group-panel-access');
const { logError }=require('../../utils/logging');
const GrupoConfig=require('../../models/GrupoConfig');
function criarSchedulerEncontros({groups=()=>listarGruposRollout('exploration'),enabled=group=>obterAtivacaoGrupo('exploration',group),Config=GrupoConfig,access=getGroupAccessStatus,system=sistemaPadrao,now=()=>new Date(),send=enviarFichaComArte,logger=logError}={}) {
 async function tick(sock,{isCurrent=()=>true}={}) {
  const {hora}=agoraLocal(now());
  if(hora<9||hora>=22||!isCurrent()||!sock?.user)return {announced:0};
  let announced=0;
  for(const group of groups()){
   if(!isCurrent())break;
   try{
    if(!await enabled(group))continue;
    const cfg=await Config.findOne({idGrupo:group}).select('ticoCriaturasSpawnAuto ticoCriaturasAtivo botAtivo').lean();
    if(cfg?.ticoCriaturasSpawnAuto!==true||cfg?.ticoCriaturasAtivo!==true||cfg.botAtivo===false)continue;
    if(await access(group,{skipCache:true})!=='full')continue;
    const meta=await sock.groupMetadata(group);
    const self=participantFor(meta,sock.user.id)||participantFor(meta,sock.user.lid);
    if(!self||(meta.id&&meta.id!==group)||(meta.announce&&!isAdminParticipant(self))||!isCurrent())continue;
    const outcome=await system.criarEncontro(group,{source:'AUTO'});
    // Somente o vencedor da criação atômica anuncia. Em reinício/falha de envio o
    // encontro continua consultável; não reenviar automaticamente.
    if(outcome.status==='CREATED'&&isCurrent()&&await enabled(group)){
      const latest=await Config.findOne({idGrupo:group}).select('ticoCriaturasSpawnAuto botAtivo').lean();
      if(latest?.ticoCriaturasSpawnAuto!==true||latest.botAtivo===false||!isCurrent())continue;
      await send(sock,group,undefined,outcome.encounter.speciesId,formatarEncontro(outcome.encounter));
      announced++;
    }
   }catch(error){logger('TicoCriaturas.scheduler',error);}
  }
  return {announced};
 }
 return {tick};
}
module.exports={criarSchedulerEncontros,encounters:criarSchedulerEncontros()};
