'use strict';
const {createHash}=require('node:crypto');
const {parseConfigPatch,publicConfig,BASE_FILTERS,MODES}=require('./tico-group-panel-config');
const {GroupPanelError}=require('./tico-group-panel-access');
// Deliberately confined to rate controls; no edits to sanctions, words, links, roles, plans, data, or subscription.
const TEMPLATES=Object.freeze([
 {id:'amigos',audience:'Amigos e família',title:'Conversa livre',description:'Retira o intervalo obrigatório entre mensagens e preserva o Anti-Flood atual.',patch:{slowModeAtivo:false}},
 {id:'comunidade',audience:'Comunidades grandes',title:'Mais espaço para todos',description:'Distribui a conversa com dois segundos entre envios, mantendo o Anti-Flood atual.',patch:{slowModeAtivo:true,slowModeSegundos:2}},
 {id:'estudos',audience:'Turmas e grupos de estudos',title:'Tempo para leitura',description:'Deixa dez segundos entre envios por pessoa para facilitar perguntas e respostas.',patch:{slowModeAtivo:true,slowModeSegundos:10}},
 {id:'equilibrado',audience:'Grupos de uso geral',title:'Proteção equilibrada',description:'Limita rajadas de mensagens sem impor intervalo entre envios.',patch:{antiFloodAtivo:true,antiFloodLimite:12,antiFloodJanelaMs:20000,slowModeAtivo:false}},
 {id:'movimentado',audience:'Grupos com alto volume de mensagens',title:'Grupo movimentado',description:'Tolera conversas intensas, mantendo proteção contra rajadas.',patch:{antiFloodAtivo:true,antiFloodLimite:20,antiFloodJanelaMs:15000,slowModeAtivo:false}},
 {id:'reforcado',audience:'Grupos com moderação rigorosa',title:'Controle reforçado',description:'Intervalo de cinco segundos e limite de oito mensagens em 15 segundos.',patch:{antiFloodAtivo:true,antiFloodLimite:8,antiFloodJanelaMs:15000,slowModeAtivo:true,slowModeSegundos:5}},
]);
const LABELS={antiFloodAtivo:'Anti-Flood',antiFloodLimite:'Limite de mensagens',antiFloodJanelaMs:'Janela de tempo',slowModeAtivo:'Slow Mode',slowModeSegundos:'Intervalo mínimo'};
function expectedValues(cfg,patch){return Object.fromEntries(Object.keys(patch).sort().map(k=>[k,cfg&&Object.hasOwn(cfg,k)&&cfg[k]!==undefined?{value:cfg[k]}:{missing:true}]));}
// A versão também protege edições fora do modelo. Nunca gravar estes campos de controle.
function snapshot(cfg,template){
 return expectedValues(cfg,{...template.patch,updatedAt:null,_id:null});
}
function fingerprint(jid,template,cfg){return createHash('sha256').update(JSON.stringify([jid,template.id,template.patch,snapshot(cfg,template)])).digest('hex');}
function preview(jid,cfg){
 const current=publicConfig(cfg);
 return TEMPLATES.map(t=>({id:t.id,audience:t.audience,requiresRemovalConsent:t.patch.antiFloodAtivo===true,title:t.title,description:t.description,fingerprint:fingerprint(jid,t,cfg),
  changes:Object.entries(t.patch).map(([field,to])=>({field,label:LABELS[field],from:current[field],to})).filter(x=>x.from!==x.to)}));
}
function prepare(jid,cfg,body){
 if(!body||Array.isArray(body)||Object.keys(body).some(k=>!['id','fingerprint','confirm','acceptRemoval'].includes(k))||body.confirm!==true)throw new GroupPanelError(400,'Revise e confirme o modelo de configuração.');
 const template=TEMPLATES.find(t=>t.id===body.id);if(!template)throw new GroupPanelError(400,'Modelo inválido.');
 if(body.fingerprint!==fingerprint(jid,template,cfg))throw new GroupPanelError(409,'A configuração mudou. Atualize a prévia antes de aplicar.');
 if(template.patch.antiFloodAtivo && body.acceptRemoval!==true)throw new GroupPanelError(400,'Confirme o risco de remoção automática pelo Anti-Flood.');
 const changes=preview(jid,cfg).find(t=>t.id===template.id).changes;
 if(!changes.length)throw new GroupPanelError(409,'Modelo já aplicado. Atualize a prévia.');
 const expected=Object.fromEntries(Object.entries(snapshot(cfg,template)).map(([k,v])=>[k,v.missing?{$exists:false}:v.value]));
 const patch=parseConfigPatch(Object.fromEntries(changes.map(({field,to})=>[field,to])));
 return {patch,expected};
}
function diagnose(ctx,plan){
 const c=publicConfig(ctx.config), rows=[];
 const add=(title,status,detail)=>rows.push({title,status,detail});
 if(ctx.config?.botAtivo===false)add('Tico desativado','attention','As configurações ficam salvas. Reative o Tico para usá-las no grupo.');
 if(c.atividadeSemanalAtiva && c.antiFloodAtivo)
   add('Controle de mensagens','attention','A atividade semanal tem prioridade sobre o Anti-Flood geral. Revise a atividade semanal se quiser usar os limites gerais.');
 add('Permissões do Tico',ctx.botAdmin?'ok':'attention',ctx.botAdmin
   ?'Administrador do grupo.':'Promova o Tico para permitir exclusões, remoções e mudanças de horário.');
 const full=plan==='full', limited=plan==='limited';
 add('Plano do grupo',full?'ok':limited?'attention':'unknown',full?'Acesso completo.':limited
   ?'Modelos e edições avançadas indisponíveis. Consulte o plano do grupo.':'Confira o plano novamente antes de editar.');
 if(!ctx.canConfigure)add('Seu acesso','attention','Somente administradores podem aplicar modelos. Peça a revisão de um administrador.');
 const modes={ban:'remoção automática',adv:'advertência',del:'exclusão',adv_del:'advertência e exclusão'};
 for(const f of BASE_FILTERS){
   const active=c[f.activeField], raw=ctx.config?.[f.modeField];
   if(active && f.wordsField && !c[f.wordsField]?.some(word=>String(word).trim()))
     add(f.title,'setup','Cadastre palavras na lista do filtro ou desative a proteção.');
   else if(active && raw!=null && !MODES.includes(raw))
     add(f.title,'setup','Escolha uma ação válida em Proteções.');
   else add(f.title,'ok',active?'Ativo · '+modes[c[f.modeField]]:'Inativo');
 }
 function feature(title,active,fields,detail,fix){
   if(!active)return add(title,'ok','Inativo');
   try{parseConfigPatch(fields);add(title,'ok','Ativo · '+detail);}
   catch{add(title,'setup',fix);}
 }
 const {antiFloodLimite,antiFloodJanelaMs,slowModeSegundos,autoFecharAtivo,horaAbrir,horaFechar}=c;
 feature('Anti-Flood',c.antiFloodAtivo,{antiFloodLimite,antiFloodJanelaMs},
   antiFloodLimite+' mensagens em '+antiFloodJanelaMs/1000+' s. Pode remover participantes.', 'Revise o limite e a janela de mensagens.');
 feature('Slow Mode',c.slowModeAtivo,{slowModeSegundos},slowModeSegundos+' s entre mensagens','Ajuste o intervalo entre 1 e 3600 segundos.');
 feature('Horário do grupo',autoFecharAtivo,{autoFecharAtivo,horaAbrir,horaFechar},
   'Abre às '+horaAbrir+' e fecha às '+horaFechar,'Informe horários válidos e distintos para abrir e fechar.');
 for(const [key,title] of [['xpAtivo','XP'],['gatilhosAtivo','Gatilhos'],['atividadeSemanalAtiva','Atividade semanal']])
   add(title,'ok',c[key]?'Ativo':'Inativo');
 return rows;
}
module.exports={diagnose,preview,prepare,TEMPLATES};
