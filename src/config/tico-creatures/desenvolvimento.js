'use strict';
const crypto=require('node:crypto');
const {obterEspeciePorId}=require('./catalogo');
const TEMPERAMENTOS=Object.freeze({sereno:'Sereno',curioso:'Curioso',impetuoso:'Impetuoso',cauteloso:'Cauteloso',afetuoso:'Afetuoso'});
// Redistribuição de cinco pontos, sem criar vantagem bruta ou adulterar o XP.
const FORMAS=Object.freeze([
 ['tc_chama_cendril','cendril-brasalto','Brasalto',20,35,'defense','attack'],
 ['tc_chama_cendril','cendril-carvaguarda','Carvaguarda',20,35,'attack','defense'],
 ['tc_chama_fulgorim','fulgorim-auraflame','Auraflame',20,35,'attack','agility'],
 ['tc_mare_lutrim','lutrim-correntim','Correntim',15,30,'attack','agility'],
 ['tc_mare_nacoral','nacoral-coralume','Coralume',20,35,'attack','defense'],
 ['tc_flora_brotillo','brotillo-folhaviva','Folhaviva',15,30,'attack','vigor'],
 ['tc_flora_musgato','musgato-bosquim','Bosquim',25,45,'agility','defense'],
 ['tc_pulso_zuneco','zuneco-estalume','Estalume',15,30,'agility','attack'],
 ['tc_pulso_raiapisco','raiapisco-fulgoraz','Fulgoraz',20,35,'defense','agility'],
 ['tc_sombra_nimbreu','nimbreu-nevoar','Nevoar',20,35,'attack','agility'],
 ['tc_rocha_pedrux','pedrux-rochamar','Rochamar',15,30,'attack','vigor'],
 ['tc_rocha_geodino','geodino-prismal','Prismal',25,45,'attack','defense'],
].map(([speciesId,id,nome,level,bond,from,to])=>Object.freeze({speciesId,id,nome,level,bond,delta:Object.freeze({[from]:-5,[to]:5}),assetKey:id+'.png'})));
function obterFormas(speciesId){return FORMAS.filter(f=>f.speciesId===speciesId);}
function obterForma(speciesId,id){return obterFormas(speciesId).find(f=>f.id===id)||null;}
function atributosBaseCriatura(criatura){
 const especie=obterEspeciePorId(criatura.speciesId);if(!especie)throw Error('Espécie inválida');
 const form=criatura.currentFormId&&criatura.currentFormId!=='base'?obterForma(especie.speciesId,criatura.currentFormId):null;
 if(criatura.currentFormId&&criatura.currentFormId!=='base'&&!form)throw Error('Forma inválida');
 return Object.fromEntries(Object.entries(especie.baseStats).map(([key,v])=>[key,v+(form?.delta[key]||0)]));
}
function temperamentoPorId(creatureId){
 const ids=Object.keys(TEMPERAMENTOS);
 return ids[crypto.createHash('sha256').update(String(creatureId)).digest().readUInt32BE(0)%ids.length];
}
function validarFormas(){
 const errors=[];const ids=new Set();
 for(const f of FORMAS){
  if(ids.has(f.id))errors.push('Forma duplicada: '+f.id);ids.add(f.id);
  try{const stats=Object.values(atributosBaseCriatura({speciesId:f.speciesId,currentFormId:f.id}));if(stats.reduce((a,b)=>a+b,0)!==200||stats.some(x=>x<30||x>75))errors.push('Atributo inválido: '+f.id);}catch(e){errors.push(e.message);}
 }
 return {valido:!errors.length,errors};
}
module.exports={TEMPERAMENTOS,FORMAS,obterFormas,obterForma,atributosBaseCriatura,temperamentoPorId,validarFormas};
