'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {simulate,duel}=require('../../../../src/utils/games/tico-creatures/balanceamento');
const {CATALOGO_ESPECIES}=require('../../../../src/config/tico-creatures/catalogo');
const {calcularDano,resolverTurnoBatalha}=require('../../../../src/utils/games/tico-creatures/combate-motor');
const {obterTecnicaDeCombate}=require('../../../../src/config/tico-creatures/combate');
const {createPilotTelemetry,collectPilotMetrics,isCreatureCommand}=require('../../../../src/utils/games/tico-creatures/telemetria');
const {resolvePlan,validateBackupReceipt,parseArgs}=require('../../../../src/scripts/tico-pets-migration.cjs');
const {executarPreflight}=require('../../../../src/scripts/tico-creatures-preflight.cjs');
test('simulação real e reproduzível cobre os três níveis e os limites de economia',()=>{
 const result=simulate({seeds:8});assert.equal(result.simulatedBattles,3168);
 for(const r of result.reports){assert.equal(r.outliers.length,0);assert.ok(r.leftWinPercent>=45&&r.leftWinPercent<=55);assert.ok(r.maxTurns<20);}
 assert.equal(result.limits.dailyXPPerCreature,105);assert.equal(result.limits.dailyLeaguePoints,8);
 assert.deepEqual(duel(CATALOGO_ESPECIES[0],CATALOGO_ESPECIES[1],1,'seed'),duel(CATALOGO_ESPECIES[0],CATALOGO_ESPECIES[1],1,'seed'));
 assert.equal(result.odds.Singular.NONE,18);assert.equal(result.odds.Comum.ECLIPSE,95);
});
test('defesas novas superam guarda padrão e preservam snapshots antigos',()=>{
 const d={power:30,attack:60,defense:45};
 assert.ok(calcularDano({...d,guard:.45})<calcularDano({...d,guard:true}));
 const guard=obterTecnicaDeCombate('ability_pedrux_carapaca_compacta');
 assert.equal(guard.effectPower,55);assert.equal(guard.priority,3);
});
test('motor rejeita ações duplicadas e de terceiros, mesmo sem consultar o banco',()=>{
 const state={status:'WAITING_ACTIONS',challengerKey:'a',opponentKey:'b',activeCreatureIds:{},challengerTeam:[],opponentTeam:[]};
 assert.throws(()=>resolverTurnoBatalha(state,[{participantKey:'c',type:'PASS'}]),/participante/);
 assert.throws(()=>resolverTurnoBatalha(state,[{participantKey:'a',type:'PASS'},{participantKey:'a',type:'PASS'}]),/duplicada/);
});
test('telemetria agrega sem texto, descarta operação não tratada, não perde resultado se persistência falha',async()=>{
 const operations=[];let clock=0;const Model={updateOne:async(...args)=>operations.push(args)};
 const meter=createPilotTelemetry({Model,enabled:()=>true,clock:()=>1234567890000,monotonic:()=>clock});
 const ctx={sock:{sendMessage:async()=>{throw Error('mensagem secreta');}},cmdWord:'sintonizar'};
 const ok=await meter.run(ctx,async c=>{meter.feedback('aviso');await c.sock.sendMessage().catch(()=>{});clock=120;return true;});
 assert.equal(ok,true);assert.equal(operations.length,1);assert.equal(operations[0][1].$inc['auditoriaCriaturas.samples'],1);
 assert.equal(operations[0][1].$inc['auditoriaCriaturas.h2'],1);
 assert.equal(operations[0][1].$inc['auditoriaCriaturas.deliveryErrors'],1);assert.equal(operations[0][1].$inc['auditoriaCriaturas.validationErrors'],1);
 assert.doesNotMatch(JSON.stringify(operations),/mensagem secreta|sintonizar/);
 assert.equal(await meter.run(ctx,async()=>false),false);assert.equal(operations.length,1);
 const broken=createPilotTelemetry({Model:{updateOne:async()=>{throw Error('DB');}},enabled:()=>true});
 assert.equal(await broken.run(ctx,async()=>true),true);
 assert.equal(isCreatureCommand('ban'),false);assert.equal(isCreatureCommand('sintonizar'),true);
});
test('coletor não considera ausência de telemetria como saudável nem concede expansão',async()=>{
 const Group={find:()=>({select:()=>({lean:async()=>[{idGrupo:'123456@g.us'}]})})};
 const result=await collectPilotMetrics({env:{TICO_CREATURES_EXPLORATION_ENABLED:'true',TICO_CREATURES_EXPLORATION_GROUPS:'123456@g.us'},Group,Battle:{countDocuments:async()=>0},Reward:{countDocuments:async()=>0},collector:{read:async()=>({coverageComplete:true,counts:{samples:0}})}});
 assert.equal(result.metrics.enabledGroups,1);assert.equal(result.assessment.status,'BLOCKED');assert.equal(result.assessment.expansionAllowed,false);
 assert.equal(Object.hasOwn(result.metrics,'operationLatencyMsP95'),false);
});
test('pré-check cobre sete domínios e exige modo de acervo coerente',()=>{
 const output={log:()=>{}};
 assert.equal(executarPreflight({},output).results.length,7);
 assert.equal(executarPreflight({TICO_PETS_MODE:'retired'},output).ok,false);
 assert.equal(executarPreflight({TICO_CREATURES_BATTLE_ENABLED:'TRUE'},output).ok,false);
 assert.equal(executarPreflight({TICO_CREATURES_BATTLE_ENABLED:'true'},output).ok,false);
});
test('migração real exige destino confirmado, congelamento, backup recente e parada declarada',()=>{
 const now=Date.now(),env={TICO_PETS_MODE:'frozen',TICO_LEGACY_PETS_PRODUCTION_URI:'mongodb://localhost:27017/tico_project?replicaSet=rs'};
 const receipt={database:'tico_project',restoreVerified:true,writersStopped:true,backupReference:'backup-ficticio',manifestSha256:'a'.repeat(64),createdAt:new Date(now).toISOString()};
 const args=['--apply','--production-database','tico_project','--run','approved-run','--backup-receipt','fake.json','--writers-stopped','yes'];
 assert.equal(resolvePlan(args,env,{readReceipt:()=>receipt,now}).production,true);
 assert.throws(()=>resolvePlan(args,{...env,TICO_PETS_MODE:'legacy'},{readReceipt:()=>receipt,now}));
 assert.throws(()=>resolvePlan(args,{...env,TICO_LEGACY_PETS_PRODUCTION_URI:'mongodb://localhost:27017/wrong?replicaSet=rs'},{readReceipt:()=>receipt,now}));
 assert.throws(()=>resolvePlan(args.slice(0,-2),env,{readReceipt:()=>receipt,now}));
 assert.throws(()=>validateBackupReceipt({...receipt,restoreVerified:false},'tico_project',now));
 assert.throws(()=>validateBackupReceipt({...receipt,createdAt:new Date(now-86400001).toISOString()},'tico_project',now));
 assert.throws(()=>parseArgs(['--apply','--run','testaaaa','--run','testaaaa']));
});
