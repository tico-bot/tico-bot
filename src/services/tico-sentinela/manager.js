'use strict';

const {resolveSentinelaProfiles,phonesFromPeer,normalizePairingPhoneNumber}=require('./profiles');
const {createMessageProcessingMemo}=require('../../utils/messaging/message-processing-memo');
function createTicoSentinelaManager({env=process.env,role='primary',createRuntime,logger=console,dependencies={}}={}){
 if(typeof createRuntime!=='function')throw new TypeError('Factory de Sentinela obrigatória.');
 const {profiles,issues}=resolveSentinelaProfiles(env,{role});
 const runtimes=new Map();
 // Um memo para ambas as observadoras; o roteador central mantém os seus
 // próprios memos compartilhados com o Principal para todas as consequências.
 const runObservedOnce=createMessageProcessingMemo();
 let stopped=false,starting=null,stopping=null;
 const firstProfile=profiles.find(p=>p.id==='sentinela-1');
 function verifySecondNumber(number,jids=[]){
  const primaryPhones=phonesFromPeer(dependencies.getAdminSocket?.()?.user);
  const primaryConfigured=normalizePairingPhoneNumber(env.TICO_PRIMARY_PHONE_NUMBER);
  const knownPrimary=new Set([...primaryPhones,...(primaryConfigured?[primaryConfigured]:[])]);
  const firstRuntime=runtimes.get('sentinela-1');
  const firstJids=firstRuntime?.getIdentityJids?.()||[];
  const knownFirst=new Set([...firstJids.flatMap(phonesFromPeer),...(firstProfile?.pairingPhoneNumber?[firstProfile.pairingPhoneNumber]:[])]);
  // Também compara LIDs verificados na sessão em memória, sem os interpretar como telefone.
  const adminJids=require('../../utils/identity').getParticipantJids(dependencies.getAdminSocket?.()?.user);
  if(!knownPrimary.size||(firstProfile&&!knownFirst.size))return false;
  return !knownPrimary.has(number)&&!knownFirst.has(number)&&!jids.some(id=>adminJids.includes(id)||firstJids.includes(id));
 }
 async function start(){
  if(stopped)return false;
  if(starting)return starting;
  starting=(async()=>{
   for(const issue of issues)logger.warn?.('[Tico Sentinela] '+issue);
   let initiated=false;
   for(const profile of profiles){
    if(stopped)break;
    if(runtimes.has(profile.id))continue;
    if(profile.id==='sentinela-2'&&!verifySecondNumber(profile.pairingPhoneNumber)){
      logger.warn?.('[Tico Sentinela 2] Não foi possível confirmar identidades distintas; sessão permaneceu desligada.');
      continue;
    }
    try{
     const runtime=createRuntime({...dependencies,observerId:profile.id,pairingPhoneNumber:profile.pairingPhoneNumber,allowPairing:profile.allowPairing,runObservedOnce,
        verifyObserverIdentity:profile.id==='sentinela-2'?(jids=[])=>verifySecondNumber(profile.pairingPhoneNumber,jids):null,logger});
     runtimes.set(profile.id,runtime);
     const started=await runtime.start();
     initiated=Boolean(started)||initiated;
    }catch(error){logger.error?.('['+profile.label+'] Falha ao iniciar; demais observadoras foram preservadas.',error?.code||error?.name||'erro');}
   }
   return initiated;
  })();
  try{return await starting;}finally{starting=null;}
 }
 function stop(){
  if(stopping)return stopping;
  stopped=true;
  stopping=(async()=>{
  const pending=[...runtimes.values()].map(r=>Promise.resolve().then(()=>r.stop()));
  if(starting)pending.push(starting);
  const results=await Promise.allSettled(pending);
  if(results.some(r=>r.status==='rejected'))logger.error?.('[Tico Sentinela] Uma sessão não confirmou o encerramento.');
  runtimes.clear();
  return true;
  })();return stopping;
 }
 return Object.freeze({start,stop,getStatus:()=>Object.fromEntries([...runtimes].map(([id,r])=>[id,r.getStatus?.()||{}]))});
}
module.exports={createTicoSentinelaManager};
