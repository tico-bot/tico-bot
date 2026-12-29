'use strict';
const {normalizarJidUsuario,getParticipantJids}=require('../../utils/identity');
const {GroupPanelError,validGroupId,participantFor,participantRole,isAdminParticipant}=require('../tico-group-panel-access');
const {getGroupAccessStatus}=require('../tico-group-access-policy');
const {hasUnrestrictedTicoAccess}=require('../../config/tico-access-users');
const {isBotNumberBlocked}=require('../tico-security/bot-access-policy');
const Usuario=require('../../models/Usuario'),GrupoConfig=require('../../models/GrupoConfig');
const fail=(status,message)=>{throw new GroupPanelError(status,message);};
const {resolveVerifiedUserContext: agendaIdentity}=require('../tico-user-identity-context');
async function authorizeAgendaGroup(sock,jid,person,{admin=false,full=true,send=false,allowInactive=false,getPlan=getGroupAccessStatus,Config=GrupoConfig}={}){
 if(!validGroupId(jid))fail(400,'Grupo inválido.');
 if(!sock?.user||typeof sock.groupMetadata!=='function')fail(503,'Tico desconectado.');
 let metadata;try{metadata=await sock.groupMetadata(jid);}catch{fail(503,'Não foi possível confirmar o grupo.');}
 if(!Array.isArray(metadata?.participants)||(metadata.id&&metadata.id!==jid))fail(503,'Não foi possível confirmar os membros.');
 const matches=new Set((person.aliases||[person.id]).map(id=>participantFor(metadata,id)).filter(Boolean));
 if(matches.size!==1)fail(403,'A pessoa não participa mais deste grupo.');
 const participant=[...matches][0],bot=participantFor(metadata,sock.user.id)||participantFor(metadata,sock.user.lid);
 if(!bot)fail(403,'O Tico não participa mais deste grupo.');
 if(admin&&participantRole(participant,metadata)==='member')fail(403,'Apenas administradores podem fazer esta alteração.');
 const cfg=await Config.findOne({idGrupo:jid}).select('botAtivo').lean();
 if(cfg?.botAtivo===false&&!allowInactive)fail(403,'O Tico está desativado neste grupo.');
 if(full&&!hasUnrestrictedTicoAccess(getParticipantJids(participant).filter(id=>participantFor(metadata,id)===participant))){
   const plan=await getPlan(jid,{skipCache:true});
   if(plan==='unavailable')fail(503,'Não foi possível confirmar o plano do grupo.');
   if(plan!=='full')fail(403,'Este recurso exige acesso completo no grupo.');
 }
 if(send&&metadata.announce&&!isAdminParticipant(bot))fail(403,'O grupo está fechado e o Tico não é administrador.');
 return {metadata,participant,bot,role:participantRole(participant,metadata)};
}
async function checkAgendaBlocked(person,User=Usuario){
 if(await isBotNumberBlocked(User,person.aliases))fail(403,'A conta não pode receber mensagens do Tico.');
}
function samePerson(a,b){const x=new Set(a.aliases||[a.id]);return (b.aliases||[b.id]).some(id=>x.has(id));}
function personInMetadata(person,metadata){const matches=new Set((person.aliases||[person.id]).map(id=>participantFor(metadata,id)).filter(Boolean));return matches.size===1;}
module.exports={fail,agendaIdentity,authorizeAgendaGroup,checkAgendaBlocked,samePerson,personInMetadata};
