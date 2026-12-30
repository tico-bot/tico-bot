'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process'),{once}=require('node:events'),{randomUUID}=require('node:crypto');
const mongoose=require('mongoose'),Bucket=require('../../src/models/groups/GroupReportBucket'),Config=require('../../src/models/GrupoConfig');
const {createGroupStatistics,makeRouterTracker,classifyCommand,metricEvent,period,reportCsv,UNKNOWN,NONPUBLIC,RETENTION}=require('../../src/services/tico-group-statistics');
const {preview,prepare,diagnose}=require('../../src/services/tico-group-report-templates');
const {createGroupPanelConfig}=require('../../src/services/tico-group-panel-config');
const {getTotalCommands}=require('../../src/services/tico-commands/public-catalog');
const A='5511000000001@s.whatsapp.net',L='123456789012345@lid',B='5511000000002@s.whatsapp.net',C='5511000000003@s.whatsapp.net',G='123456@g.us',H='123457@g.us';
const DAY=86400000;
test('catálogo canônico deduplica alias e distingue callbacks e comandos privados sem guardar texto',()=>{
 assert.deepEqual(classifyCommand('!quizfutebol',['!']),{name:'quizfut',category:'games'});
 assert.deepEqual(classifyCommand('/quizfut',['/']),classifyCommand('/QUIZFUTEBOL',['/']));
 assert.equal(classifyCommand('/recuperar',['/']).name,NONPUBLIC);
 assert.equal(classifyCommand('/segredo-do-usuario',['/']).name,UNKNOWN);
 assert.equal(classifyCommand('/quizresposta',['/'],{interactive:true}),null);
 assert.equal(classifyCommand('/uma-resposta-interna',['/'],{interactive:true}),null);
 assert.equal(classifyCommand('mensagem',['/']),null);const catalog=require('../../src/services/tico-commands/public-catalog').getPublicCommandCatalog();assert.equal(getTotalCommands(),new Set(catalog.commands.map(c=>c.command).map(x=>x.toLowerCase())).size);assert.ok(!catalog.commands.some(c=>c.command==='menupet'));
});
test('tracker finaliza exatamente uma contribuição por evento; argumentos e identificador bruto não armazenados',async()=>{
 const recorded=[],now=Date.now(),submit=async event=>recorded.push(event);
 const tracker=makeRouterTracker({group:G,eventId:'RAW-ID',time:now,sender:A,token:'/quizfutebol',prefixes:['/'],category:'messages',text:'conteúdo pessoal'}, {submit,now:()=>now});
 tracker.counted();tracker.handled();await tracker.finish();await tracker.finish();
 assert.equal(recorded.length,1);assert.equal(recorded[0].command,'quizfut');assert.equal(recorded[0].category,'commands');assert.equal(recorded[0].status,'dispatched');assert.equal(recorded[0].counted,true);
 assert.doesNotMatch(JSON.stringify(recorded),/RAW-ID|conteúdo pessoal/);
 const blocked=makeRouterTracker({group:G,eventId:'b',time:now,sender:A,token:'/perfil',prefixes:['/'],category:'messages'},{submit,now:()=>now});blocked.blocked();await blocked.finish();assert.equal(recorded[1].status,'blocked');assert.equal(recorded[1].counted,false);
 const bad=makeRouterTracker({group:G,eventId:'c',time:now,sender:A,token:'/perfil',prefixes:['/'],category:'messages'},{submit,now:()=>now});bad.failed();await bad.finish();assert.equal(recorded[2].status,'error');
 assert.equal(metricEvent({group:A,eventId:'private',time:now,sender:A,category:'messages'},now),null);
 assert.equal(metricEvent({group:G,eventId:'old',time:now-DAY,sender:A,category:'messages'},now),null);
});
test('período respeita dia de Brasília e limita consulta',()=>{
 const p=period(7,Date.parse('2027-01-02T02:59:00Z'));assert.equal(p.from,'2026-12-26');assert.equal(p.to,'2027-01-02');assert.equal(p.end.toISOString(),'2027-01-02T03:00:00.000Z');
 assert.throws(()=>period(60,Date.now()),/7, 14 ou 30/);
});
test('modelo mostra somente diferenças e rejeita confirmação ausente, substituição de grupo e prévia obsoleta',()=>{
 const cfg={antiFloodAtivo:false,antiFloodLimite:10,slowModeAtivo:true,prefixo:'!'};
 const t=preview(G,cfg).find(t=>t.id==='equilibrado');
 assert.ok(t.changes.every(c=>['antiFloodAtivo','antiFloodLimite','antiFloodJanelaMs','slowModeAtivo'].includes(c.field)));
 assert.throws(()=>prepare(G,cfg,{id:t.id,fingerprint:t.fingerprint,confirm:false}),/confirme/i);
 assert.throws(()=>prepare(H,cfg,{id:t.id,fingerprint:t.fingerprint,confirm:true,acceptRemoval:true}),/mudou/);
 assert.throws(()=>prepare(G,{...cfg,antiFloodLimite:20},{id:t.id,fingerprint:t.fingerprint,confirm:true,acceptRemoval:true}),/mudou/);
 const ready=prepare(G,cfg,{id:t.id,fingerprint:t.fingerprint,confirm:true,acceptRemoval:true});assert.equal(ready.patch.antiFloodLimite,12);assert.equal(ready.expected.antiFloodLimite,10);assert.deepEqual(ready.expected.antiFloodJanelaMs,{$exists:false});
});
test('modelos preservam opções personalizadas e invalidam revisões antigas',()=>{
 const cfg={updatedAt:new Date(100),slowModeAtivo:false,antiFloodAtivo:true,antiFloodLimite:22};
 const models=preview(G,cfg);
 assert.equal(models.length,6);
 for(const m of models)assert.ok(m.audience && m.description);
 const study=models.find(m=>m.id==='estudos');
 const body={id:study.id,fingerprint:study.fingerprint,confirm:true};
 assert.deepEqual({...prepare(G,cfg,body).patch},{slowModeAtivo:true,slowModeSegundos:10});
 assert.throws(()=>prepare(G,{...cfg,updatedAt:new Date(200)},body),/mudou/);
 const friends=models.find(m=>m.id==='amigos');
 assert.throws(()=>prepare(G,cfg,{id:friends.id,fingerprint:friends.fingerprint,confirm:true}),/já aplicado/);
});
test('diagnóstico consultivo distingue inatividade, incompatibilidade e dados incompletos',()=>{
 const config=Object.freeze({antiLink:false,antiPalavraAtivo:true,antiPalavrasProibidas:[],autoFecharAtivo:true,
   horaAbrir:'10:00',horaFechar:'10:00',atividadeSemanalAtiva:true,antiFloodAtivo:true});
 const rows=diagnose({config,canConfigure:true,botAdmin:false},'limited');
 const status=title=>rows.find(row=>row.title===title).status;
 assert.equal(status('Anti-Link'),'ok');
 assert.equal(status('Controle de mensagens'),'attention');
 assert.equal(status('Permissões do Tico'),'attention');
 assert.equal(status('Plano do grupo'),'attention');
 assert.equal(status('Anti-Palavrão'),'setup');
 assert.equal(status('Horário do grupo'),'setup');
});
const executable=process.env.TICO_TEST_MONGOD||'C:/Program Files/MongoDB/Server/9.0/bin/mongod.exe';
test('agregados e modelos em MongoDB isolado',{skip:!fs.existsSync(executable),timeout:90000},async t=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'tico-reports-it-')),probe=net.createServer().listen(0,'127.0.0.1');await once(probe,'listening');const port=probe.address().port;await new Promise(r=>probe.close(r));
 const mongo=spawn(executable,['--dbpath',folder,'--bind_ip','127.0.0.1','--port',String(port)],{windowsHide:true,stdio:'ignore'});
 t.after(async()=>{await mongoose.disconnect();if(mongo.exitCode===null){const end=once(mongo,'exit');mongo.kill();await end;}fs.rmSync(folder,{recursive:true,force:true,maxRetries:4});});
 await mongoose.connect('mongodb://127.0.0.1:'+port+'/isolated_reports',{serverSelectionTimeoutMS:15000});
 const base=Date.now();let now=base,includeB=true;
 const metadata=group=>({id:group,participants:[{id:A,lid:L,admin:'admin'},...(includeB?[{id:B}]:[])]});
 const create=()=>createGroupStatistics({now:()=>now,resolveMappings:async()=>[{pn:A,lid:L}],displayName:async id=>id===A?'Alice':'Bruno',historical:async()=>({total:987,members:2})});
 let service=create();
 const evt=(id,sender=A,category='messages',command=null,status='unhandled',counted=true,group=G,time=now)=>metricEvent({group,eventId:id,time,sender,category,command,status,counted},now);
 const cmd=classifyCommand('/quizfutebol',['/']);
 const report=(group=G,days=7)=>service.report(group,days,metadata(group),{});
 await t.test('CAS agrega uma única vez em concorrência e após reinício',async()=>{
  const one=evt('same-event',A,'commands',cmd,'dispatched');
  const results=await Promise.all(Array.from({length:12},()=>service.record(one)));
  assert.equal(results.filter(Boolean).length,1);
  service=create();assert.equal(await service.record(one),false);
  await service.record(evt('alias-event',L,'commands',classifyCommand('/quizfut',['/']),'dispatched'));
  await service.record(evt('blocked',B,'commands',cmd,'blocked',false));
  await service.record(evt('unknown',B,'commands',{name:UNKNOWN},'unhandled'));
  await service.record(evt('error',B,'commands',cmd,'error'));
  await service.record(evt('image',A,'images'));
  await service.record(evt('native',A,'interactions'));
  await service.record(evt('another-group',A,'messages',null,'unhandled',true,H));
  const r=await report();assert.equal(r.observed,7);assert.equal(r.counted,6);assert.equal(r.attempts,5);assert.deepEqual(r.outcomes,{dispatched:2,blocked:1,error:1,unhandled:1});assert.equal(r.categories.commands,4);assert.equal(r.categories.images,1);assert.equal(r.categories.interactions,1);
  assert.equal(r.commands.find(x=>x.command==='/quizfut').attempts,4);assert.equal(r.commands.find(x=>x.command==='/quizfut').dispatched,2);
  assert.equal(r.members.length,2);assert.equal(r.members[0].name,'Alice');assert.equal(r.members[0].total,4);assert.equal(r.members[1].total,2);assert.equal(r.accumulated.total,987);assert.equal(r.catalogCounts.primaryCommands,getTotalCommands());
  assert.equal(r.daily.reduce((sum,d)=>sum+d.counted,0),6);assert.equal(r.hourly.reduce((sum,h)=>sum+h.attempts,0),5);assert.equal(r.daily.filter(d=>d.available).length,1);
  assert.equal((await report(H)).counted,1);assert.doesNotMatch(JSON.stringify(r),/@s.whatsapp.net|@lid|same-event|receipts/);
  const stored=await Bucket.findOne({group:G}).select('+receipts').lean();assert.ok(stored.receipts.every(x=>/^[a-f0-9]{64}$/.test(x)));assert.equal((stored.expiresAt-stored.bucketStart)/DAY,RETENTION);
 });
 await t.test('exporta agregados sanitizados, nunca nomes ou JIDs; só membros atuais aparecem',async()=>{
  const csv=reportCsv(await report());assert.match(csv,/quizfut/);assert.doesNotMatch(csv,/Alice|Bruno|@s.whatsapp.net|@lid|same-event|accumulated/);
  includeB=false;const after=await report();assert.equal(after.counted,6);assert.equal(after.members.length,1);
  await service.groupLeave(G,[B]);includeB=true;assert.equal((await report()).members.length,1);
  assert.equal((await report()).counted,6); // totals remain historical
 });
 await t.test('fila limitada, confirmação de persistência e expiração por leitura',async()=>{
  assert.equal(service.enqueue(evt('queued',A,'messages')),true);assert.equal(await service.flush(),true);assert.equal((await report()).counted,7);
  now+=33*DAY;const expired=await report();assert.equal(expired.observed,0);assert.equal(expired.firstRecordedAt,null);
  await service.groupLeave(H,[],{botLeft:true});assert.equal(await Bucket.countDocuments({group:H}),0);
 });
 await t.test('modelos aplicam CAS, mantêm demais configurações e não sobrescrevem edição concurrente',async()=>{
  await Config.collection.insertOne({idGrupo:G,antiFloodAtivo:false,antiFloodLimite:10,slowModeAtivo:false,prefixo:'#',antiLink:true,botAtivo:true});
  let cfg=await Config.findOne({idGrupo:G}).lean(),p=preview(G,cfg).find(t=>t.id==='equilibrado'),ready=prepare(G,cfg,{id:p.id,fingerprint:p.fingerprint,confirm:true,acceptRemoval:true});
  const changes=[],config=createGroupPanelConfig({GrupoConfig:Config,CarteiraGrupo:{updateMany:async()=>{}},invalidate:()=>{},resetRateLimits:(_id,patch)=>changes.push(patch)});
  await Config.updateOne({idGrupo:G},{$set:{antiFloodLimite:11}});
  await assert.rejects(config.update({jid:G,canConfigure:true,config:cfg},ready.patch,{expected:ready.expected}),/mudou/);
  cfg=await Config.findOne({idGrupo:G}).lean();p=preview(G,cfg).find(t=>t.id==='equilibrado');ready=prepare(G,cfg,{id:p.id,fingerprint:p.fingerprint,confirm:true,acceptRemoval:true});
  const apply=()=>config.update({jid:G,canConfigure:true,config:cfg},ready.patch,{expected:ready.expected});
  const attempts=await Promise.allSettled([apply(),apply()]);
  assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1);
  assert.match(attempts.find(x=>x.status==='rejected').reason.message,/mudou/);
  const current=await Config.findOne({idGrupo:G}).lean();assert.equal(current.antiFloodLimite,12);assert.equal(current.antiLink,true);assert.equal(current.prefixo,'#');assert.equal(changes.length,1);
 });
});
