'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {criarSchedulerEncontros}=require('../../src/services/tico-scheduler/creature-encounters');
const group='120363000444@g.us',bot='5511999999999@s.whatsapp.net';
function setup(overrides={}) {
 let creates=0,sends=0;
 const sock={user:{id:bot},groupMetadata:async()=>({id:group,participants:[{id:bot}]})};
 const scheduler=criarSchedulerEncontros({groups:()=>[group],enabled:async()=>true,Config:{findOne(){return{select(){return this},lean:async()=>({ticoCriaturasSpawnAuto:true,ticoCriaturasAtivo:true,botAtivo:true})}}},access:async()=> 'full',system:{async criarEncontro(){creates++;return creates===1?{status:'CREATED',encounter:{speciesId:'tc_chama_cendril',habitatId:'campos-de-braseiro',expiresAt:new Date(),attemptCount:0}}:{status:'ACTIVE_EXISTS'}}},now:()=>new Date('2026-12-29T15:00:00Z'),send:async()=>{sends++},logger:()=>{},...overrides});
 return {scheduler,sock,getCounts:()=>[creates,sends]};
}
test('anuncia somente a criação confirmada, sem repetir encontro existente',async()=>{
 const e=setup();assert.equal((await e.scheduler.tick(e.sock)).announced,1);
 assert.equal((await e.scheduler.tick(e.sock)).announced,0);
 assert.deepEqual(e.getCounts(),[2,1]);
});
test('pausa noturna, acesso indisponível, socket antigo e opt-in desligado bloqueiam spawn',async()=>{
 for(const options of [{now:()=>new Date('2026-12-29T04:00:00Z')},{access:async()=> 'limited'},{enabled:async()=>false},{Config:{findOne(){return{select(){return this},lean:async()=>({ticoCriaturasSpawnAuto:false,ticoCriaturasAtivo:true,botAtivo:true})}}}}]){
  const e=setup(options);assert.equal((await e.scheduler.tick(e.sock)).announced,0);assert.deepEqual(e.getCounts(),[0,0]);
 }
 const e=setup();assert.equal((await e.scheduler.tick(e.sock,{isCurrent:()=>false})).announced,0);assert.deepEqual(e.getCounts(),[0,0]);
});
