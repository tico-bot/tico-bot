'use strict';
const {atualizarNecessidades,calcularHumorPet}=require('../petNeeds');
const {TEMPERAMENTOS,temperamentoPorId}=require('../../../config/tico-creatures/desenvolvimento');
const ACOES=Object.freeze({
 alimentar:Object.freeze({field:'fullness',amount:30,nome:'Alimentação'}),
 banhar:Object.freeze({field:'hygiene',amount:35,nome:'Higiene'}),
 brincar:Object.freeze({field:'happiness',amount:25,nome:'Brincadeira',energyCost:10}),
 descansar:Object.freeze({field:'energy',amount:35,nome:'Descanso'}),
 curar:Object.freeze({field:'health',amount:30,nome:'Recuperação'}),
});
const POLICY=Object.freeze({maxBlocos:8,pisoNecessidades:35,pisoSaude:60,recuperarEnergia:true});
const FIELDS=Object.freeze(['health','energy','fullness','hygiene','happiness']);
const COOLDOWN=30*60*1000,MAX_DAILY=5,BOND_OWNER=4;
function projetarCuidados(criatura,now=new Date()){
 const raw=criatura.careState||{};
 const state=atualizarNecessidades({health:raw.health??100,energy:raw.energy??100,fullness:raw.fullness??100,hygiene:raw.hygiene??100,happiness:raw.happiness??60,lastNeedsUpdate:raw.lastNeedsUpdate,capturedAt:criatura.capturedAt},now,POLICY);
 return {...Object.fromEntries(FIELDS.map(key=>[key,state[key]])),lastNeedsUpdate:state.lastNeedsUpdate};
}
function resumirCuidados(criatura,now=new Date()){
 const care=projetarCuidados(criatura,now);
 const temperamentId=criatura.temperamentId||temperamentoPorId(criatura.creatureId);
 return {care,bond:Math.max(0,Math.min(100,Number(criatura.bond)||0)),temperamentId,temperamento:TEMPERAMENTOS[temperamentId]||'Não definido',humor:calcularHumorPet(care)};
}
module.exports={ACOES,COOLDOWN,MAX_DAILY,BOND_OWNER,projetarCuidados,resumirCuidados};
