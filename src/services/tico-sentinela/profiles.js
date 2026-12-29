'use strict';

const {getParticipantJids,isPnJid,extrairNumero}=require('../../utils/identity');
const OBSERVERS=Object.freeze({
 'sentinela-1':Object.freeze({id:'sentinela-1',namespace:'tico-sentinela:',label:'Tico Sentinela',title:'TICO SENTINELA',phoneEnv:'TICO_SENTINELA_PHONE_NUMBER'}),
 'sentinela-2':Object.freeze({id:'sentinela-2',namespace:'tico-sentinela-2:',label:'Tico Sentinela 2',title:'TICO SENTINELA 2',phoneEnv:'TICO_SENTINELA_2_PHONE_NUMBER'}),
});
function normalizePairingPhoneNumber(value){
 const digits=String(value??'').replace(/\D/g,'');return /^[1-9]\d{7,14}$/.test(digits)?digits:'';
}
function observerProfile(id='sentinela-1'){
 if(!Object.hasOwn(OBSERVERS,id))throw new TypeError('Identificador de Sentinela inválido.');
 return OBSERVERS[id];
}
function phonesFromPeer(peer){
 return [...new Set(getParticipantJids(peer).filter(isPnJid).map(extrairNumero).filter(Boolean))];
}
function resolveSentinelaProfiles(env=process.env,{role='primary'}={}){
 const profiles=[],issues=[];
 if(role!=='primary')return {profiles,issues};
 const primary=normalizePairingPhoneNumber(env.TICO_PRIMARY_PHONE_NUMBER);
 const first=normalizePairingPhoneNumber(env.TICO_SENTINELA_PHONE_NUMBER);
 const rawSecond=String(env.TICO_SENTINELA_2_PHONE_NUMBER||'');
 const second=/^[+\d\s()-]+$/u.test(rawSecond)?normalizePairingPhoneNumber(rawSecond):'';
 const firstEnabled=String(env.TICO_SENTINELA_ENABLED??'true').trim().toLowerCase()!=='false';
 if(firstEnabled)profiles.push({...OBSERVERS['sentinela-1'],pairingPhoneNumber:first,allowPairing:true});
 // A segunda sessão tem opt-in explícito; nenhum valor implícito/ambíguo a ativa.
 if(env.TICO_SENTINELA_2_ENABLED!=='true')return {profiles,issues};
 if(!second)issues.push('Sentinela 2 desativada: configure um número internacional válido.');
 else if(second===primary||second===first)issues.push('Sentinela 2 desativada: número coincide com uma sessão existente.');
 else profiles.push({...OBSERVERS['sentinela-2'],pairingPhoneNumber:second,allowPairing:env.TICO_SENTINELA_2_PAIRING_ALLOWED==='true'});
 return {profiles,issues};
}
module.exports={OBSERVERS,observerProfile,normalizePairingPhoneNumber,phonesFromPeer,resolveSentinelaProfiles};
