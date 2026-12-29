'use strict';
const {createHash}=require('node:crypto');
const {parseConfigPatch,publicConfig}=require('./tico-group-panel-config');
const {GroupPanelError}=require('./tico-group-panel-access');
// Deliberately confined to rate controls; no edits to sanctions, words, links, roles, plans, data, or subscription.
const TEMPLATES=Object.freeze([
 {id:'equilibrado',title:'Proteção equilibrada',description:'Limita rajadas de mensagens sem impor intervalo entre envios.',patch:{antiFloodAtivo:true,antiFloodLimite:12,antiFloodJanelaMs:20000,slowModeAtivo:false}},
 {id:'movimentado',title:'Grupo movimentado',description:'Tolera conversas intensas, mantendo proteção contra rajadas.',patch:{antiFloodAtivo:true,antiFloodLimite:20,antiFloodJanelaMs:15000,slowModeAtivo:false}},
 {id:'reforcado',title:'Controle reforçado',description:'Intervalo de cinco segundos e limite de oito mensagens em 15 segundos.',patch:{antiFloodAtivo:true,antiFloodLimite:8,antiFloodJanelaMs:15000,slowModeAtivo:true,slowModeSegundos:5}},
]);
const LABELS={antiFloodAtivo:'Anti-Flood',antiFloodLimite:'Limite de mensagens',antiFloodJanelaMs:'Janela de tempo',slowModeAtivo:'Slow Mode',slowModeSegundos:'Intervalo mínimo'};
function expectedValues(cfg,patch){return Object.fromEntries(Object.keys(patch).sort().map(k=>[k,cfg&&Object.hasOwn(cfg,k)&&cfg[k]!==undefined?{value:cfg[k]}:{missing:true}]));}
function fingerprint(jid,template,cfg){return createHash('sha256').update(JSON.stringify([jid,template.id,expectedValues(cfg,template.patch)])).digest('hex');}
function preview(jid,cfg){
 const current=publicConfig(cfg);
 return TEMPLATES.map(t=>({id:t.id,title:t.title,description:t.description,fingerprint:fingerprint(jid,t,cfg),
  changes:Object.entries(t.patch).map(([field,to])=>({field,label:LABELS[field],from:current[field],to})).filter(x=>x.from!==x.to)}));
}
function prepare(jid,cfg,body){
 if(!body||Array.isArray(body)||Object.keys(body).some(k=>!['id','fingerprint','confirm'].includes(k))||body.confirm!==true)throw new GroupPanelError(400,'Revise e confirme o modelo de configuração.');
 const template=TEMPLATES.find(t=>t.id===body.id);if(!template)throw new GroupPanelError(400,'Modelo inválido.');
 if(body.fingerprint!==fingerprint(jid,template,cfg))throw new GroupPanelError(409,'A configuração mudou. Atualize a prévia antes de aplicar.');
 const expected=Object.fromEntries(Object.entries(expectedValues(cfg,template.patch)).map(([k,v])=>[k,v.missing?{$exists:false}:v.value]));
 const patch=parseConfigPatch(template.patch);
 return {patch,expected};
}
module.exports={preview,prepare,TEMPLATES};
