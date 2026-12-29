'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process'),{once}=require('node:events'),{randomUUID}=require('node:crypto');
const mongoose=require('mongoose'),express=require('express');
const Daily=require('../../src/models/DailyStreak'),User=require('../../src/models/Usuario'),Wallet=require('../../src/models/CarteiraGrupo'),Config=require('../../src/models/GrupoConfig'),Creature=require('../../src/models/games/tico-creatures/Creature'),Relation=require('../../src/models/Relacionamento');
const Season=require('../../src/models/groups/TicoSeason'),Participant=require('../../src/models/groups/TicoSeasonParticipant');
const {createAchievementService,metricsFrom,mergeStreak}=require('../../src/services/tico-achievement-service');
const {createSeasonService,scoreWindow,seasonStats}=require('../../src/services/tico-season-service');
const {createProgressRouter}=require('../../src/routes/api/progress');
const {GroupPanelError}=require('../../src/services/tico-group-panel-access');
const A='5511000000011@s.whatsapp.net',L='123456789012345@lid',B='5511000000012@s.whatsapp.net',C='5511000000013@s.whatsapp.net',BOT='5511999999999@s.whatsapp.net',G='123456@g.us',H='123457@g.us';
const people={a:{id:A,aliases:[A,L]},b:{id:B,aliases:[B]},c:{id:C,aliases:[C]}};
const executable=process.env.TICO_TEST_MONGOD||'C:/Program Files/MongoDB/Server/9.0/bin/mongod.exe';
const MIN=60000,DAY=86400000;
test('métricas reutilizam contadores sem somar fontes duplicadas ou saldo legado',()=>{
 const streak=mergeStreak([{lastClaim:'2027-01-01',streak:3,best:7,totalClaims:9},{lastClaim:'2027-01-01',streak:3,best:7,totalClaims:9}],'2027-01-02');
 assert.equal(streak.totalClaims,9);assert.equal(streak.streak,3);
 const stats=metricsFrom({users:[{mensagens:500,xp:80,quizPoints:100,gold:9999999}],wallets:[{idGrupo:G,mensagens:500,xp:80,gold:100,statsPesca:{totalPescados:10}},{idGrupo:G,mensagens:500,xp:80,gold:100,statsPesca:{totalPescados:10}}],creatures:1,relationship:false,streak,today:'2027-01-02'});
 assert.equal(stats.messages,500);assert.equal(stats.fish,10);assert.equal(stats.silver,100);assert.equal(stats.level,2);assert.equal(stats.creatures,1);
});
test('janela sazonal recusa comandos, mensagens obsoletas e interações não elegíveis',()=>{
 const now=new Date('2027-01-02T12:00:00Z');
 assert.equal(scoreWindow({time:now.getTime(),category:'messages',text:'abc',isCommand:false},now),null);
 assert.equal(scoreWindow({time:now.getTime(),category:'messages',text:'Comando',isCommand:true},now),null);
 assert.equal(scoreWindow({time:now.getTime()-10*MIN,category:'images'},now),null);
 assert.equal(scoreWindow({time:now.getTime(),category:'interactions'},now),null);
 assert.ok(scoreWindow({time:now.getTime(),category:'messages',text:'Mensagem válida'},now));
 assert.equal(seasonStats([{days:[{day:'2027-01-02',slots:[1,2]}]},{days:[{day:'2027-01-02',slots:[1,3]}]}],now).points,3);
});
test('Conquistas e temporadas em MongoDB isolado',{skip:!fs.existsSync(executable),timeout:90000},async t=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'tico-progress-it-')),probe=net.createServer().listen(0,'127.0.0.1');await once(probe,'listening');const port=probe.address().port;await new Promise(r=>probe.close(r));
 const mongo=spawn(executable,['--dbpath',folder,'--bind_ip','127.0.0.1','--port',String(port)],{windowsHide:true,stdio:'ignore'});let server;
 t.after(async()=>{if(server){server.closeAllConnections();server.close();}await mongoose.disconnect();if(mongo.exitCode===null){const exited=once(mongo,'exit');mongo.kill();await exited;}fs.rmSync(folder,{recursive:true,force:true,maxRetries:4});});
 await mongoose.connect('mongodb://127.0.0.1:'+port+'/isolated_progress',{serverSelectionTimeoutMS:15000});
 let clock=new Date('2027-01-02T09:00:00Z'),full=true,memberIds=[A,B,C];
 const identity=async raw=>Object.values(people).find(p=>p.aliases.includes(raw))||{id:raw,aliases:[raw]};
 const groupMeta=()=>({id:G,subject:'Grupo Teste',participants:[...memberIds.map(id=>({id,admin:id===A?'admin':null,...(id===A?{lid:L}:{})})),{id:BOT,admin:'admin'}]});
 const sock={user:{id:BOT},groupMetadata:async jid=>{if(jid!==G)throw Error('group');return groupMeta();},groupFetchAllParticipating:async()=>({[G]:groupMeta()})};
 const groupAccess=async(_sock,jid,p,opts={})=>{if(jid!==G||!memberIds.includes(p.id)||(opts.admin&&p.id!==A))throw new GroupPanelError(403,'Sem acesso.');return {metadata:groupMeta(),role:p.id===A?'admin':'member'};};
 await User.collection.insertMany([{idWhatsApp:A,username:'alice',passwordHash:'mock',tokenVersion:1,xp:80,mensagens:500,quizPoints:100,gold:1234567,dailyMissions:{date:'2027-01-02',claimed:{msg50:true,quiz5:true,gold500:true}}},{idWhatsApp:B,username:'bob',passwordHash:'mock',tokenVersion:1,gold:10}]);
 await Wallet.collection.insertMany([{idWhatsApp:A,idGrupo:G,gold:30000,banco:{amount:22000},mensagens:500,xp:80,quizPoints:100,statsPesca:{totalPescados:10}},{idWhatsApp:L,idGrupo:G,gold:30000,banco:{amount:22000},mensagens:500,xp:80,quizPoints:100,statsPesca:{totalPescados:10}}]);
 await Config.collection.insertOne({idGrupo:G,nomeGrupo:'Grupo Teste',xpAtivo:false,botAtivo:true});
 await Creature.collection.insertMany([{creatureId:'creature1',ownerKey:A,groupId:G,acquisitionMethod:'CAPTURE'},{creatureId:'creature2',ownerKey:L,groupId:G,acquisitionMethod:'ADMIN_GRANT'}]);
 await Relation.collection.insertOne({chave:'fake',idGrupo:G,participantes:[A,B],jidA:A,jidB:B,tipo:'namoro',desde:clock});
 await Daily.collection.insertOne({idWhatsApp:L,lastClaim:'2027-01-01',streak:6,best:6,totalClaims:6,achievements:['rico','dono_pet','tagarela']});
 const ac=createAchievementService({now:()=>new Date(clock),identity});
 const seasons=createSeasonService({now:()=>new Date(clock),identity,groupAccess,getPlan:async()=>full?'full':'limited',resolveMappings:async()=>[{pn:A,lid:L}],displayName:async id=>({[A]:'Alice',[L]:'Alice',[B]:'Bruno',[C]:'Carlos'}[id]||'Participante'),awards:ac,invalidate:()=>{}});
 let season,seasonId;
 await t.test('conquistas dinâmicas, diário idempotente PN/LID e título somente desbloqueado',async()=>{
   const [left,right]=await Promise.all([ac.checkIn(people.a),ac.checkIn(people.a)]);
   assert.equal([left,right].filter(x=>x.claimed).length,1);
   const result=await ac.evaluate(people.a),unlocked=result.achievements.filter(x=>x.unlocked).map(x=>x.id);
   assert.equal(result.streak.current,7);assert.equal(result.streak.totalClaims,7);
   assert.ok(unlocked.includes('fiel'));assert.ok(unlocked.includes('poupador_prata'));assert.ok(unlocked.includes('criador'));assert.ok(unlocked.includes('pescador'));assert.ok(unlocked.includes('missao_dia'));assert.ok(!unlocked.includes('dono_pet'));assert.ok(!unlocked.includes('rico'));assert.ok(!unlocked.includes('colecionador'));
   await assert.rejects(ac.equip(people.a,'nivel50'),/Desbloqueie/);
   await ac.equip(people.a,'tagarela');assert.equal((await ac.readTitle(people.a)).name,'Tagarela');await ac.equip(people.a,null);assert.equal(await ac.readTitle(people.a),null);
   assert.equal((await User.findOne({idWhatsApp:A})).gold,1234567);assert.equal((await Wallet.findOne({idWhatsApp:A,idGrupo:G})).gold,30000);
   assert.equal((await ac.evaluate(people.a)).newIds.length,0);
 });
 await t.test('admin, plano e criação concorrente; adesão separada e grupo isolado',async()=>{
   const body={name:'Temporada Teste',duration:7,consent:true,requestId:randomUUID()};
   await assert.rejects(seasons.start(sock,G,people.b,body),/Sem acesso/);
   full=false;await assert.rejects(seasons.start(sock,G,people.a,body),/acesso completo/);full=true;
   const outcomes=await Promise.allSettled([seasons.start(sock,G,people.a,body),seasons.start(sock,G,people.a,{...body,requestId:randomUUID()})]);
   assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);season=outcomes.find(r=>r.status==='fulfilled').value;seasonId=String((await Season.findOne({idGrupo:G}))._id);
   assert.equal((await Config.findOne({idGrupo:G})).temporadaAtivaId,seasonId);
   assert.equal((await seasons.available(sock,people.a)).items.length,1);
   await assert.rejects(seasons.join(sock,H,people.a,season.code,true),/Sem acesso/);
   await assert.rejects(seasons.join(sock,G,people.a,season.code,false),/Confirme/);
   await Promise.all([seasons.join(sock,G,people.a,season.code,true),seasons.joinOwn(sock,people.a,seasonId,true)]);
   assert.equal(await Participant.countDocuments({season:seasonId,owner:A}),1);
   for(const p of [people.b,people.c])await seasons.join(sock,G,p,season.code,true);
   assert.equal((await seasons.view(sock,G,people.a)).mine.points,0);
 });
 await t.test('pontuação após adesão, janelas, cota diária, aliases e XP desligado',async()=>{
   const score=(actor,time=clock,more={})=>seasons.record({group:G,seasonId,actor,time:time.getTime(),category:'messages',text:'Mensagem válida',...more});
   clock=new Date(clock.getTime()+MIN);
   const simultaneous=await Promise.all([score(A),score(L),score(A)]);assert.equal(simultaneous.filter(Boolean).length,1);
   assert.equal(await score(A,clock,{isCommand:true}),false);assert.equal(await score(A,clock,{group:H}),false);
   for(let i=1;i<12;i++){clock=new Date(clock.getTime()+30*MIN);await score(A);}
   assert.equal((await seasons.view(sock,G,people.a)).mine.points,10);
   const row=await Participant.findOne({season:seasonId,owner:A});assert.equal(row.days[0].slots.length,10);
   full=false;clock=new Date(clock.getTime()+30*MIN);assert.equal(await score(B),false);full=true;
   // Três dias de participação real para os três finalistas.
   await score(B);await score(C);
   for(let i=0;i<2;i++){clock=new Date(clock.getTime()+DAY);for(const id of [A,B,C])await score(id);}
   const view=await seasons.view(sock,G,people.a);assert.equal(view.rank[0].name,'Alice');assert.equal(view.mine.points,12);assert.equal(view.mine.days,3);assert.equal(JSON.stringify(view).includes(A),false);assert.equal(view.highlights.length,3);
   assert.equal((await Config.findOne({idGrupo:G})).xpAtivo,false);assert.equal((await Wallet.findOne({idWhatsApp:A,idGrupo:G})).xp,80);
 });
 await t.test('retirada, reinício e pódio cosmético idempotente',async()=>{
   assert.equal((await seasons.mine(people.c))[0].points,3);
   await seasons.leaveOwn(people.c,seasonId);assert.equal((await seasons.mine(people.c)).length,0);
   assert.equal((await seasons.view(sock,G,people.a)).rank.length,2);
   clock=new Date(new Date(season.endAt).getTime()+MIN);
   const restart=createSeasonService({now:()=>new Date(clock),identity,groupAccess,getPlan:async()=> 'full',resolveMappings:async()=>[{pn:A,lid:L}],displayName:async()=> 'Teste',awards:ac,invalidate:()=>{}});
   await Promise.all([seasons.tick(sock),restart.tick(sock)]);await restart.tick(sock);
   assert.equal((await Season.findById(seasonId)).status,'finished');assert.equal((await Config.findOne({idGrupo:G})).temporadaAtivaId,null);
   const champion=await ac.evaluate(people.a);assert.ok(champion.achievements.find(x=>x.id==='season_champion').unlocked);
   assert.ok((await ac.evaluate(people.b)).achievements.find(x=>x.id==='season_top3').unlocked);
   assert.equal((await ac.evaluate(people.c)).achievements.find(x=>x.id==='season_top3').unlocked,false);
   const row=await Daily.findOne({idWhatsApp:A});assert.equal(row.achievements.filter(id=>id==='season_champion').length,1);
   assert.equal((await User.findOne({idWhatsApp:A})).gold,1234567);
 });
 await t.test('API pessoal sem sessão mágica e sem equipar título de terceiro',async()=>{
   const app=express();app.use(express.json());
   app.use('/progress',createProgressRouter({auth:(req,res,next)=>{req.user={idWhatsApp:req.headers.authorization==='bob'?B:A,tokenVersion:1,...(req.headers.authorization==='profile'?{tokenType:'profile'}:{})};next();},Usuario:User,getBotSock:()=>sock,identity,achievementService:ac,seasonService:seasons}));
   server=app.listen(0,'127.0.0.1');await once(server,'listening');
   async function api(route,method='GET',body,owner='alice'){const res=await fetch('http://127.0.0.1:'+server.address().port+'/progress'+route,{method,headers:{Authorization:owner,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});return {status:res.status,data:await res.json()};}
   assert.equal((await api('','GET',null,'profile')).status,403);
   assert.equal((await api('/title','PUT',{id:'season_champion'},'bob')).status,403);
   assert.equal((await api('/title','PUT',{id:'season_champion'})).data.title.name,'Campeão da Temporada');
   assert.equal((await api('/title','PUT',{id:null})).data.title,null);
 });
});
