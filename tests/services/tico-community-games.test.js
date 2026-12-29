'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process'),{once}=require('node:events'),{randomUUID}=require('node:crypto');
const mongoose=require('mongoose');
const Game=require('../../src/models/games/CommunityGame');
const {createCommunityGameService,normalizeEventTime}=require('../../src/services/tico-community-games');
const {makeRounds,makeWordSearch,matchWord,makeSudoku,placeSudoku,stopAnswer,publicRound}=require('../../src/services/tico-community-games-engine');
const {GroupPanelError}=require('../../src/services/tico-group-panel-access');
const {handleCommunityGame}=require('../../src/handlers/diversao/community-games');
const {STOP_WORDS}=require('../../src/config/tico-community-games');
const A='5511000000001@s.whatsapp.net',L='123456789012345@lid',B='5511000000002@s.whatsapp.net',C='5511000000003@s.whatsapp.net',BOT='5511999999999@s.whatsapp.net',G='123456@g.us',H='123457@g.us';
const MIN=60000;
function locate(p,target){
 for(let r=0;r<9;r++)for(let c=0;c<9;c++)for(let dr=-1;dr<=1;dr++)for(let dc=-1;dc<=1;dc++){
  if(!dr&&!dc)continue;const y=r+dr*(target.length-1),x=c+dc*(target.length-1);
  if(y<0||y>=9||x<0||x>=9)continue;
  if([...target].every((v,i)=>p.grid[r+dr*i][c+dc*i]===v))return [target,r+1,c+1,y+1,x+1].join(' ');
 }
 throw Error('word absent '+target);
}
test('caça-palavras: cinco alvos válidos por grade, verificação de coordenadas e duplicidade',()=>{
 for(let i=0;i<25;i++){
  const p=makeWordSearch();assert.equal(p.grid.length,9);assert.ok(p.grid.every(r=>/^[A-Z]{9}$/u.test(r)));
  for(const target of p.targets){const move=locate(p,target);assert.equal(matchWord(p,move),target);p.found.push(target);assert.throws(()=>matchWord(p,move),/encontrada/);}
 }
});
test('sudoku: solução válida, sem vazamento, pistas preservadas',()=>{
 const p=makeSudoku(),valid=s=>new Set(s).size===9;
 for(let i=0;i<9;i++){
  assert.ok(valid(p.solution[i]));assert.ok(valid(p.solution.map(r=>r[i])));
  const r=Math.floor(i/3)*3,c=i%3*3;assert.ok(valid(p.solution.slice(r,r+3).flatMap(row=>[...row.slice(c,c+3)])));
 }
 const visible=publicRound({kind:'sudoku',rounds:[p],index:0});assert.ok(!JSON.stringify(visible).includes(p.solution[0]));
 let open=0;
 for(let r=0;r<9;r++)for(let c=0;c<9;c++)if(p.board[r][c]==='0'){
  open++;assert.equal(placeSudoku(p,[r+1,c+1,(Number(p.solution[r][c])%9)+1].join(' ')),false);
  assert.equal(placeSudoku(p,[r+1,c+1,p.solution[r][c]].join(' ')),true);
 }
 assert.equal(open,51);assert.deepEqual(p.board,p.solution);assert.throws(()=>placeSudoku(p,'1 1 3'),/preenchida/);
});
test('Stop valida categorias e acentos; quiz usa cinco perguntas existentes, sem respostas na visão pública',()=>{
 assert.deepEqual(stopAnswer('A','abelha | abacaxi | armário'),['abelha','abacaxi','armario']);
 assert.throws(()=>stopAnswer('A','abelha | banana | agenda'),/vocabulário/);
 assert.throws(()=>stopAnswer('A','a.b.elha | abacaxi | agenda'),/animal|vocabulário/);
 const rounds=makeRounds('torneio');assert.equal(rounds.length,5);assert.equal(new Set(rounds.map(r=>r.question)).size,5);
 for(const r of rounds){assert.equal(r.options.length,4);assert.match(r.correct,/^[A-D]$/);}
 assert.equal(publicRound({kind:'torneio',rounds,index:0}).length,5);
 assert.throws(()=>normalizeEventTime(1,Date.now()),/antiga/);
});
test('handler: respostas privadas são reconhecidas com prefixo normalizado e não exibem placar',async()=>{
 let captured,payload;
 const sock={sendMessage:async(_jid,msg)=>{payload=msg.text;}};
 const msg={key:{id:'abc'},messageTimestamp:Date.now()/1000};
 await handleCommunityGame(sock,msg,A,A,'torneio','/torneio responder 12345678 1 A','/',{service:{execute:async data=>{captured=data;return {message:'Resposta registrada.',game:{rank:[{name:'Oculto'}]}};}}});
 assert.equal(captured.group,null);assert.equal(captured.input,'A');assert.equal(captured.round,'1');assert.match(payload,/Resposta registrada/);assert.doesNotMatch(payload,/Oculto/);
});
const executable=process.env.TICO_TEST_MONGOD||'C:/Program Files/MongoDB/Server/9.0/bin/mongod.exe';
test('partidas persistentes em MongoDB isolado',{skip:!fs.existsSync(executable),timeout:90000},async t=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'tico-community-game-it-')),probe=net.createServer().listen(0,'127.0.0.1');await once(probe,'listening');const port=probe.address().port;await new Promise(r=>probe.close(r));
 const mongo=spawn(executable,['--dbpath',folder,'--bind_ip','127.0.0.1','--port',String(port)],{windowsHide:true,stdio:'ignore'});
 t.after(async()=>{await mongoose.disconnect();if(mongo.exitCode===null){const exited=once(mongo,'exit');mongo.kill();await exited;}fs.rmSync(folder,{recursive:true,force:true,maxRetries:4});});
 await mongoose.connect('mongodb://127.0.0.1:'+port+'/isolated_community_games',{serverSelectionTimeoutMS:15000});
 let tick=Date.now(),memberIds=[A,B,C],full=true;
 const person=raw=>({id:raw===L?A:raw,aliases:[...(raw===A||raw===L?[A,L]:[raw])]});
 const metadata=group=>({id:group,participants:[...memberIds.map(id=>({id,...(id===A?{lid:L,admin:'admin'}:{})})),{id:BOT,admin:'admin'}]});
 const access=async(_sock,group,p)=>{if(![G,H].includes(group)||!memberIds.includes(p.id)||!full)throw new GroupPanelError(403,'Sem acesso.');return {metadata:metadata(group),role:p.id===A?'admin':'member'};};
 const makeService=(overrides={})=>createCommunityGameService({now:()=>tick,identity:async raw=>person(raw),access,displayName:async id=>id===A?'Alice':id===B?'Bruno':'Carlos',...overrides});
 let services=makeService();
 const run=(kind,action,actor=A,extra={})=>services.execute({sock:{},group:G,actor,kind,action,requestId:randomUUID(),eventTime:tick,...extra});
 let code;
 await t.test('inicia exatamente uma partida por grupo, valida membro e limita aliases',async()=>{
  const results=await Promise.allSettled([run('stop','criar'),run('sudoku','criar',B)]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  let row=await Game.findById(G).lean();if(row.state.kind!=='stop'){await run('sudoku','cancelar',A,{code:row.state.code,input:'confirmar'});await run('stop','criar');}
  row=await Game.findById(G).lean();code=row.state.code;
  await Promise.all([run('stop','entrar',L,{code}),run('stop','entrar',B,{code}),run('stop','entrar',B,{code})]);
  assert.equal((await Game.findById(G).lean()).state.players.length,2);
  await assert.rejects(run('stop','iniciar',B,{code}),/organizador/);
  await run('stop','iniciar',A,{code});
 });
 await t.test('Stop privado, evita duplicidade PN/LID, recomeço do serviço e pontua repetidas uma vez',async()=>{
  const row=await Game.findById(G).lean(),letter=row.state.rounds[0].letter,words=STOP_WORDS[letter],answer=words.map(w=>w[0]).join(' | '),other=words.map((w,i)=>w[i===0?0:1]).join(' | ');
  await assert.rejects(run('stop','responder',A,{code,round:1,input:answer}),/privado/);
  const requestId=randomUUID(),first=await run('stop','responder',L,{group:null,code,round:1,input:answer,requestId});assert.match(first.message,/registrada/);
  services=makeService();const duplicate=await run('stop','responder',A,{group:null,code,round:1,input:answer,requestId});assert.match(duplicate.message,/já registrada/);
  await assert.rejects(run('stop','responder',A,{group:null,code,round:1,input:other}),/já foi registrada/);
  await assert.rejects(run('stop','avancar',A,{code,round:1}),/andamento/);
  await run('stop','responder',B,{group:null,code,round:1,input:other});
  const endings=await Promise.allSettled([run('stop','avancar',A,{code,round:1}),run('stop','avancar',B,{code,round:1})]);assert.equal(endings.filter(x=>x.status==='fulfilled').length,1);
  const result=await run('stop','status');assert.equal(result.game.round,2);assert.deepEqual(result.game.rank.map(x=>x.points),[25,25]);assert.doesNotMatch(JSON.stringify(result),/s.whatsapp.net|@lid/);
 });
 await t.test('bloqueio de grupo, partida isolada e saída real',async()=>{
  full=false;await assert.rejects(run('stop','status'),/Sem acesso/);full=true;
  await assert.rejects(run('stop','entrar',A,{group:H,code}),/não encontrada/);
  memberIds=[A,C];await services.groupLeave(G,[B]);const r=await run('stop','status');assert.equal(r.game.count,1);
  await assert.rejects(run('stop','responder',B,{group:null,code,round:2,input:'x'}),/Sem acesso/);
  await run('stop','cancelar',A,{code,input:'confirmar'});memberIds=[A,B,C];
 });
 await t.test('torneio completo com cinco rodadas, pontuação independente e prazo',async()=>{
  const created=await run('torneio','criar');code=created.game.code;
  await run('torneio','entrar',B,{code});await run('torneio','iniciar',A,{code});
  for(let round=1;round<=5;round++){
   const row=await Game.findById(G).lean(),correct=row.state.rounds[round-1].correct;
   await run('torneio','responder',A,{group:null,code,round,input:correct});
   tick+=61000;await assert.rejects(run('torneio','responder',B,{group:null,code,round,input:'A'}),/encerrada/);
   await run('torneio','avancar',B,{code,round});
  }
  const final=await run('torneio','status');assert.equal(final.game.status,'finished');assert.deepEqual(final.game.rank.map(x=>x.points),[50,0]);
 });
 await t.test('história: voto único, capítulos e empate; puzzle recupera após restart',async()=>{
  const created=await run('historia','criar');code=created.game.code;await run('historia','entrar',B,{code});await run('historia','iniciar',A,{code});
  await run('historia','responder',A,{code,round:1,input:'1'});await run('historia','responder',B,{group:null,code,round:1,input:'2'});
  const next=await run('historia','avancar',A,{code,round:1});assert.match(next.game.results[0],/desempate sorteado/);
  await run('historia','cancelar',A,{code,input:'confirmar'});
  const puzzle=await run('cacapalavras','criar');code=puzzle.game.code;await run('cacapalavras','iniciar',A,{code});
  const row=await Game.findById(G).lean(),p=row.state.rounds[0],move=locate(p,p.targets[0]);
  await run('cacapalavras','responder',A,{code,round:1,input:move});services=makeService();
  const out=await run('cacapalavras','status');assert.equal(out.game.rank[0].points,10);
  await assert.rejects(run('cacapalavras','responder',A,{code,round:1,input:move}),/encontrada/);
  await services.groupLeave(G,[],{botLeft:true});assert.equal(await Game.findById(G).lean(),null);
 });
 await t.test('comandos curtos criam, entram, consultam e jogam sem código, com proteção de plano',async()=>{
  await Game.deleteMany({_id:{$in:[G,H]}});
  const opened=await Promise.all([run('cacapalavras','open'),run('cacapalavras','open',B)]);
  assert.equal(opened[0].game.code,opened[1].game.code);
  const current=await run('hub','status');assert.equal(current.game.kind,'cacapalavras');
  await run('hub','entrar',B,{contextual:true});
  await assert.rejects(run('hub','iniciar',C,{contextual:true}),/organizador/);
  await run('hub','iniciar',A,{contextual:true});
  const p=(await Game.findById(G).lean()).state.rounds[0],m=locate(p,p.targets[0]).split(' ');
  const short=m[0]+' '+String.fromCharCode(64+Number(m[1]))+m[2]+' '+String.fromCharCode(64+Number(m[3]))+m[4];
  await run('cacapalavras','responder',B,{contextual:true,input:short});
  const score=await run('hub','placar');assert.equal(score.game.rank[0].points,10);
  assert.match(score.game.board,/\nA  /);
  full=false;await assert.rejects(run('hub','entrar',C,{contextual:true}),/Sem acesso/);full=true;
  await assert.rejects(run('hub','confirmCancel',C),/organizador/);
  const confirmation=await run('hub','confirmCancel',A);assert.equal(confirmation.game.code,current.game.code);
  await assert.rejects(run('hub','cancelar',A,{contextual:true,input:'confirmar'}),/Solicite/);
  await run('hub','cancelar',A,{code:current.game.code,input:'confirmar'});
  const fresh=await run('sudoku','open');assert.notEqual(fresh.game.code,current.game.code);
  await assert.rejects(run('hub','cancelar',A,{code:current.game.code,input:'confirmar'}),/não encontrada/);
  await run('hub','iniciar',A,{contextual:true});
  const sudoku=(await Game.findById(G).lean()).state.rounds[0];
  const r=sudoku.board.findIndex(x=>x.includes('0')),c=sudoku.board[r].indexOf('0');
  await run('sudoku','responder',A,{contextual:true,input:String.fromCharCode(65+r)+(c+1)+' '+sudoku.solution[r][c]});
  assert.equal((await run('hub','placar')).game.rank[0].points,1);
  await services.groupLeave(G,[],{botLeft:true});
 });
 await t.test('resposta privada curta usa PN/LID verificado, rejeita ambiguidades e mensagens da rodada anterior',async()=>{
  const setup=async group=>{const g=await run('torneio','open',A,{group});await run('hub','entrar',B,{group,contextual:true});await run('hub','iniciar',A,{group,contextual:true});return g.game.code;};
  const one=await setup(G),two=await setup(H);
  await assert.rejects(run('torneio','responder',L,{group:null,contextual:true,input:'A'}),e=>e.status===409&&e.message.includes(one)&&e.message.includes(two));
  await assert.rejects(run('torneio','responder',C,{group:null,contextual:true,input:'A'}),/Nenhuma partida/);
  await run('hub','cancelar',A,{group:H,code:two,input:'confirmar'});
  await assert.rejects(run('torneio','responder',A,{contextual:true,input:'A'}),/privado/);
  const req=randomUUID();await run('torneio','responder',L,{group:null,contextual:true,input:'B',requestId:req});
  const dup=await run('torneio','responder',A,{group:null,contextual:true,input:'B',requestId:req});assert.match(dup.message,/já registrada/);
  await run('torneio','responder',B,{group:null,contextual:true,input:'C'});
  const oldTime=tick;tick+=1000;
  const advances=await Promise.allSettled([run('hub','avancar',A,{contextual:true}),run('hub','avancar',B,{contextual:true})]);
  assert.equal(advances.filter(x=>x.status==='fulfilled').length,1);
  assert.equal((await run('hub','status')).game.round,2);
  await assert.rejects(run('torneio','responder',A,{group:null,contextual:true,input:'B',eventTime:oldTime}),/contexto mudou/);
  await run('torneio','responder',A,{group:null,code:one,round:2,input:'B'});
  await services.groupLeave(G,[],{botLeft:true});
  await services.groupLeave(H,[],{botLeft:true});
 });
 await t.test('cartões privados e ações vinculadas não revelam respostas, nem atuam em partidas sucessoras',async()=>{
  await Game.deleteMany({_id:{$in:[G,H]}});
  const opened=await run('torneio','open',A),gameCode=opened.game.code;
  await run('hub','entrar',B,{code:gameCode});await run('hub','iniciar',A,{code:gameCode});
  await assert.rejects(run('torneio','privateRound',C,{group:null,code:gameCode}),/Entre na partida/);
  const view=await run('torneio','privateRound',L,{group:null,contextual:true});
  assert.equal(view.privateRound.code,gameCode);assert.equal(view.privateRound.round,1);assert.equal(view.privateRound.answered,false);
  assert.deepEqual(Object.keys(view.privateRound).sort(),['answered','code','kind','lines','remaining','round','total']);
  const state=(await Game.findById(G).lean()).state;
  assert.equal(view.privateRound.lines[0],state.rounds[0].question);
  await assert.rejects(run('torneio','responder',A,{code:gameCode,round:1,input:'A'}),/privado/);
  await run('torneio','responder',A,{group:null,code:gameCode,round:1,input:'A'});
  assert.equal((await run('torneio','privateRound',L,{group:null,code:gameCode})).privateRound.answered,true);
  await run('torneio','responder',B,{group:null,code:gameCode,round:1,input:'B'});
  await run('hub','avancar',A,{code:gameCode,round:1});
  await assert.rejects(run('torneio','responder',A,{group:null,code:gameCode,round:1,input:'C'}),/rodada atual/);
  await run('hub','cancelar',A,{code:gameCode,input:'confirmar'});
  const next=await run('historia','open',A);assert.notEqual(next.game.code,gameCode);
  await assert.rejects(run('hub','placar',A,{code:gameCode}),/outra partida/);
  await assert.rejects(run('hub','confirmCancel',A,{code:gameCode}),/Nenhuma partida/);
  await assert.rejects(run('hub','cancelar',A,{code:gameCode,input:'confirmar'}),/não encontrada/);
  assert.equal((await run('hub','status')).game.status,'lobby');
  await services.groupLeave(G,[],{botLeft:true});
 });

 await t.test('agendador avança quando todos respondem, CAS entre workers e aviso único sem respostas privadas',async()=>{
  await Game.deleteMany({_id:{$in:[G,H]}});const sent=[];
  const deliver=async(_sock,group,result)=>{sent.push({group,result});return true;};
  services=makeService({deliver});
  const created=await run('torneio','open',A),gameCode=created.game.code;
  await run('hub','entrar',B,{contextual:true});await run('hub','iniciar',A,{contextual:true});
  const state=(await Game.findById(G).lean()).state,correct=state.rounds[0].correct;
  const socket={user:{id:BOT},sendMessage:async()=>{throw Error('use injected delivery');}};
  await run('torneio','responder',A,{group:null,code:gameCode,round:1,input:correct});
  assert.equal((await services.tick(socket)).advanced,0);
  await run('torneio','responder',B,{group:null,code:gameCode,round:1,input:correct});
  const before=await Game.findById(G).lean();assert.equal(before.state.autoDueAt,tick);
  const otherWorker=makeService({deliver});
  const outcomes=await Promise.all([services.tick(socket),otherWorker.tick(socket)]);
  assert.equal(outcomes.reduce((n,x)=>n+x.advanced,0),1);
  assert.equal(sent.length,1);assert.equal(sent[0].group,G);
  assert.equal(sent[0].result.game.round,2);assert.equal(sent[0].result.game.status,'playing');
  assert.deepEqual(sent[0].result.game.rank.map(x=>x.points),[10,10]);
  assert.doesNotMatch(JSON.stringify(sent[0].result),/s.whatsapp.net|@lid|"answer"|"correct"/);
  assert.equal((await Game.findById(G).lean()).state.notice.status,'sent');
  await makeService({deliver}).tick(socket);assert.equal(sent.length,1);
  await assert.rejects(run('torneio','responder',A,{group:null,code:gameCode,round:1,input:correct}),/rodada atual/);
  await services.groupLeave(G,[],{botLeft:true});services=makeService();
 });
 await t.test('prazo de puzzle encerra, lobby expira silenciosamente, conexão inválida não avança',async()=>{
  await Game.deleteMany({_id:{$in:[G,H]}});const sent=[],socket={user:{id:BOT},sendMessage:async()=>({key:{id:'test'}})};
  services=makeService({deliver:async(_sock,group,result)=>{sent.push({group,result});return true;}});
  await run('sudoku','open',A);await run('hub','iniciar',A,{contextual:true});
  await run('stop','open',A,{group:H});tick+=901000;
  assert.deepEqual(await services.tick(socket,{isCurrent:()=>false}),{advanced:0,sent:0});
  assert.equal((await Game.findById(G).lean()).state.status,'playing');
  await services.tick(socket);assert.equal(sent.length,1);assert.equal(sent[0].group,G);assert.equal(sent[0].result.game.status,'finished');
  assert.match(sent[0].result.game.results[0],/Tempo encerrado/);
  assert.equal((await Game.findById(H).lean()).state.status,'expired');
  await services.tick(socket);assert.equal(sent.length,1);
  await services.groupLeave(G,[],{botLeft:true});await services.groupLeave(H,[],{botLeft:true});services=makeService();
 });
 await t.test('aviso recuperável antes do envio, não repete após ACK incerto; preserva acesso ao grupo',async()=>{
  await Game.deleteMany({_id:{$in:[G,H]}});const sent=[],socket={user:{id:BOT},sendMessage:async()=>({key:{id:'test'}})};
  let deliveryAccessCalls=0,blockAfterTransition=true,uncertain=false;
  const schedulerAccess=async(...args)=>{
   if(args[3]?.send&&++deliveryAccessCalls>1&&blockAfterTransition)throw new GroupPanelError(503,'Sem conexão');
   return access(...args);
  };
  const deliver=async(_sock,group,result)=>{sent.push({group,result});if(uncertain)throw Error('ACK desconhecido');return true;};
  services=makeService({access:schedulerAccess,deliver});
  await run('historia','open',A);await run('hub','entrar',B,{contextual:true});await run('hub','iniciar',A,{contextual:true});
  await run('historia','responder',A,{contextual:true,input:'1'});await run('historia','responder',B,{contextual:true,input:'2'});
  await services.tick(socket);
  let saved=(await Game.findById(G).lean()).state;assert.equal(saved.index,1);assert.equal(saved.notice.status,'pending');assert.equal(sent.length,0);
  tick+=16000;blockAfterTransition=false;
  await makeService({deliver}).tick(socket);assert.equal(sent.length,1);
  assert.equal((await Game.findById(G).lean()).state.notice.status,'sent');
  await run('historia','responder',A,{contextual:true,input:'1'});await run('historia','responder',B,{contextual:true,input:'1'});
  full=false;await services.tick(socket);assert.equal((await Game.findById(G).lean()).state.index,1);assert.equal(sent.length,1);
  full=true;tick+=16000;uncertain=true;await services.tick(socket);
  saved=(await Game.findById(G).lean()).state;assert.equal(saved.index,2);assert.equal(saved.notice.status,'uncertain');assert.equal(sent.length,2);
  await services.tick(socket);assert.equal(sent.length,2);
  await Game.updateOne({_id:G},{$set:{'state.notice.status':'sending','state.notice.sendingAt':tick-61000},$inc:{revision:1}});
  await services.tick(socket);assert.equal((await Game.findById(G).lean()).state.notice.status,'uncertain');assert.equal(sent.length,2);
  await services.groupLeave(G,[],{botLeft:true});services=makeService();
 });
 await t.test('comando manual e tick disputam a mesma revisão sem duplicar pontos',async()=>{
  await Game.deleteMany({_id:{$in:[G,H]}});const sent=[],socket={user:{id:BOT},sendMessage:async()=>({key:{id:'test'}})};
  services=makeService({deliver:async(_sock,group,result)=>{sent.push({group,result});return true;}});
  const created=await run('torneio','open',A),gameCode=created.game.code;
  await run('hub','entrar',B,{contextual:true});await run('hub','iniciar',A,{contextual:true});
  const correct=(await Game.findById(G).lean()).state.rounds[0].correct;
  await run('torneio','responder',A,{group:null,code:gameCode,round:1,input:correct});
  await run('torneio','responder',B,{group:null,code:gameCode,round:1,input:correct});
  const res=await Promise.allSettled([run('hub','avancar',A,{code:gameCode,round:1}),services.tick(socket)]);
  assert.equal(res[1].status,'fulfilled');const state=(await Game.findById(G).lean()).state;
  assert.equal(state.index,1);assert.equal(state.results.length,1);assert.deepEqual(state.players.map(x=>x.points),[10,10]);
  assert.ok(sent.length<=1);assert.equal(sent.length,res[0].status==='fulfilled'?0:1);
  await services.groupLeave(G,[],{botLeft:true});services=makeService();
 });
 await t.test('partidas legadas ganham prazo automático e avisos obsoletos são descartados',async()=>{
  await Game.deleteMany({_id:{$in:[G,H]}});const sent=[],socket={user:{id:BOT},sendMessage:async()=>({key:{id:'test'}})};
  let sendAccessCalls=0,block=true;
  const delayed=async(...args)=>{if(args[3]?.send&&++sendAccessCalls>1&&block)throw new GroupPanelError(503,'indisponível');return access(...args);};
  const deliver=async(_sock,group,result)=>{sent.push({group,result});return true;};
  services=makeService({access:delayed,deliver});
  const created=await run('historia','open',A),gameCode=created.game.code;
  await run('hub','entrar',B,{contextual:true});await run('hub','iniciar',A,{contextual:true});
  await Game.updateOne({_id:G},{$unset:{'state.autoDueAt':1},$inc:{revision:1}});
  await services.tick(socket);assert.equal((await Game.findById(G).lean()).state.index,0);
  assert.equal((await Game.findById(G).lean()).state.autoDueAt,tick+60000);
  await run('historia','responder',A,{contextual:true,input:'1'});await run('historia','responder',B,{contextual:true,input:'1'});
  await services.tick(socket);assert.equal((await Game.findById(G).lean()).state.notice.status,'pending');
  await run('hub','cancelar',A,{code:gameCode,input:'confirmar'});
  tick+=16000;block=false;await services.tick(socket);
  const end=(await Game.findById(G).lean()).state;assert.equal(end.status,'cancelled');assert.equal(end.notice.status,'skipped');assert.equal(sent.length,0);
  await services.groupLeave(G,[],{botLeft:true});services=makeService();
 });
 await t.test('lobby expirado pode ser substituído, mensagem antiga e round incorreto rejeitados',async()=>{
  let created=await run('sudoku','criar');code=created.game.code;tick+=4*MIN;assert.equal((await run('sudoku','status')).game.status,'expired');
  created=await run('sudoku','criar');code=created.game.code;await run('sudoku','iniciar',A,{code});
  await assert.rejects(run('sudoku','responder',A,{code,round:2,input:'1 1 3'}),/rodada atual/);
  await assert.rejects(run('sudoku','responder',A,{code,round:1,input:'1 1 3',eventTime:tick-10*MIN}),/antiga/);
 });
});

test('despachante real reconhece os cinco comandos e não captura prefixos parecidos',async t=>{
 const dispatch=require('../../src/services/tico-router/dispatch/diversao');
 const handler=require('../../src/handlers/diversao/community-games');
 const {createCommandTextTools}=require('../../src/services/tico-router/command-text');
 const tools=createCommandTextTools(['/','!']);
 const called=[];t.mock.method(handler,'handleCommunityGame',async(...args)=>called.push(args.slice(3,7)));
 const deps={...tools,getPrefix:()=>'/',
  diversaoHandler:{},contactNames:{}};
 for(const [name,kind] of Object.entries(require('../../src/config/tico-community-games').COMMAND_GAMES)){
  const context={sock:{},msg:{},jid:G,senderJid:A,cmdWord:'/'+name,cmd:'/'+name,caption:'/'+name+' criar'};
  assert.equal(await dispatch(context,deps),true);
  assert.deepEqual(called.pop(),[A,kind,'/'+name+' criar','/']);
 }
 assert.equal(await dispatch({cmdWord:'/stopx',cmd:'/stopx'},deps),false);
});
test('tabuleiro monoespaçado mantém nove colunas fora da moldura geral',async()=>{
 const {publicBoard}=require('../../src/services/tico-community-games-engine');
 const board=publicBoard({kind:'sudoku',rounds:[makeSudoku()],index:0});
 assert.equal(board.split('\n').length,12);
 let payload;
 await handleCommunityGame({sendMessage:async(_jid,msg)=>payload=msg.text},{key:{id:'abc'},messageTimestamp:Date.now()/1000},G,A,'sudoku','/sudoku','/',{service:{execute:async()=>({game:{kind:'sudoku',code:'1234abcd',status:'playing',count:1,round:1,total:1,remaining:900,rank:[],results:[],lines:['Preencha as células vazias.'],board}})}});
 assert.ok(payload.endsWith(String.fromCharCode(96).repeat(3)));
 assert.ok(payload.includes(board));assert.match(payload,/SUDOKU/);
});

test('parser aceita nomes curtos, códigos antigos e controles universais',()=>{
 const {parseCommand}=require('../../src/handlers/diversao/community-games');
 const {COMMAND_GAMES}=require('../../src/config/tico-community-games');
 assert.equal(COMMAND_GAMES.caca,COMMAND_GAMES.cacapalavras);
 assert.equal(COMMAND_GAMES.historia,COMMAND_GAMES.historiacoletiva);
 assert.equal(COMMAND_GAMES.tq,COMMAND_GAMES.torneio);
 assert.deepEqual(parseCommand('stop','/stop',G),{action:'open'});
 assert.deepEqual(parseCommand('hub','/jogo entrar',G),{action:'entrar',code:undefined,round:undefined,input:'',contextual:true});
 assert.equal(parseCommand('hub','/jogo cancelar',G).action,'confirmCancel');
 assert.equal(parseCommand('hub','/jogo cancelar confirmar',G).action,'confirmCancel');
 assert.equal(parseCommand('hub','/jogo cancelar abc12345 confirmar',G).code,'abc12345');
 assert.equal(parseCommand('hub','/jogo entrar codigo-errado',G).action,'invalid');
 assert.equal(parseCommand('hub','/jogo iniciar abc12345 extra',G).action,'invalid');
 assert.equal(parseCommand('stop','/stop abelha | abacaxi | anel',null).input,'abelha | abacaxi | anel');
 assert.equal(parseCommand('torneio','/tq B',null).input,'B');
 assert.equal(parseCommand('cacapalavras','/caca RIO A1 A3',G).input,'RIO A1 A3');
 assert.equal(parseCommand('sudoku','/sudoku B3 4',G).input,'B3 4');
 assert.equal(parseCommand('historia','/historia 2',G).input,'2');
 assert.equal(parseCommand('torneio','/torneio responder abc12345 1 B',null).round,'1');
 const {isFreeGroupCommandAllowed}=require('../../src/services/tico-group-access-policy');
 for(const name of Object.keys(COMMAND_GAMES))assert.equal(isFreeGroupCommandAllowed('/'+name),false,name);
});

test('interações dos jogos usam somente IDs delimitados e mantêm o código/rodada',()=>{
 const {extractInteractiveCommand}=require('../../src/services/tico-messages/interactive-commands');
 const from=id=>extractInteractiveCommand({interactiveResponseMessage:{nativeFlowResponseMessage:{paramsJson:JSON.stringify({id})}}});
 const map={
  'tico:community:open:caca':'/caca',
  'tico:community:entrar:abc12345':'/jogo entrar abc12345',
  'tico:community:iniciar:abc12345':'/jogo iniciar abc12345',
  'tico:community:placar:abc12345':'/jogo placar abc12345',
  'tico:community:sair:abc12345':'/jogo sair abc12345',
  'tico:community:status:abc12345':'/jogo status abc12345',
  'tico:community:cancelar:abc12345':'/jogo cancelar abc12345',
  'tico:community:confirmar:abc12345':'/jogo cancelar abc12345 confirmar',
  'tico:community:avancar:abc12345:1':'/jogo avancar abc12345 1',
  'tico:community:historia:abc12345:3:2':'/historia responder abc12345 3 2',
  'tico:community:tq:abc12345:5:b':'/tq responder abc12345 5 B',
 };
 for(const [id,command] of Object.entries(map))assert.equal(from(id),command);
 for(const id of ['tico:community:open:admin','tico:community:avancar:abc12345:99','tico:community:historia:abc12345:1:a','tico:community:tq:abc12345:1:2','tico:community:iniciar:bad','tico:community:entrar:abc12345:extra'])assert.equal(from(id),'',id);
});
test('cartões interativos têm controles válidos e fallback textual completo; modo texto preservado',async()=>{
 const {buildNativeFlowMessage}=require('../../src/services/tico-messages/native-flow');
 const {extractInteractiveCommand}=require('../../src/services/tico-messages/interactive-commands');
 const g={kind:'historia',code:'abc12345',status:'lobby',count:2,round:1,total:3,remaining:180,rank:[],results:[],lines:[],board:null};
 const msg={key:{id:'one'},messageTimestamp:Date.now()/1000};let sent=[],native=[];
 const sock={sendMessage:async(_jid,m)=>sent.push(m.text)};
 const service={execute:async()=>({game:g})};
 const options={service,modoInterface:'interativo',sendMenu:async(_sock,jid,data)=>{native.push(data);assert.ok(buildNativeFlowMessage(jid,null,data).message);return true;}};
 await handleCommunityGame(sock,msg,G,A,'historia','/historia','/',options);
 assert.deepEqual(native[0].buttons.map(x=>x.label),['Entrar','Iniciar','Placar','Sair','Cancelar']);assert.equal(sent.length,0);
 g.status='playing';g.lines=['Aventura','1) Primeira','2) Segunda','3) Terceira'];
 await handleCommunityGame(sock,msg,G,A,'historia','/historia','/',options);
 assert.equal(native[1].list.sections[0].rows.length,3);assert.match(native[1].bodyText,/\/historia 2/);
 const id=native[1].list.sections[0].rows[1].id;
 assert.equal(extractInteractiveCommand({interactiveResponseMessage:{nativeFlowResponseMessage:{paramsJson:JSON.stringify({id})}}}),'/historia responder abc12345 1 2');
 // Group quiz cards must never include private answer buttons.
 g.kind='torneio';g.total=5;g.lines=['Pergunta','A) Um','B) Dois','C) Três','D) Quatro'];
 await handleCommunityGame(sock,msg,G,A,'torneio','/tq','/',options);
 assert.equal(native[2].list.sections.every(section=>section.rows.every(x=>!x.id.includes(':tq:'))),true);
 assert.match(native[2].bodyText,/no privado/);
 const privateRound={kind:'torneio',code:g.code,round:1,total:5,remaining:60,answered:false,lines:g.lines};
 await handleCommunityGame(sock,msg,A,A,'torneio','/tq','/',{...options,service:{execute:async()=>({privateRound})}});
 assert.equal(native[3].list.sections[0].rows.length,4);
 assert.doesNotMatch(native[3].bodyText,/PLACAR|correta/);
 await handleCommunityGame(sock,msg,G,A,'torneio','/tq','/',{...options,sendMenu:async()=>false});
 assert.match(sent.at(-1),/no privado/);
 await handleCommunityGame(sock,msg,G,A,'torneio','/tq','/',{...options,modoInterface:'texto'});
 assert.equal(native.length,4);assert.match(sent.at(-1),/\/tq B/);
});
test('tabuleiros de sudoku destacam blocos sem expor solução e caça-palavras mantém coordenadas',()=>{
 const {publicBoard}=require('../../src/services/tico-community-games-engine');
 const puzzle=makeSudoku(),board=publicBoard({kind:'sudoku',rounds:[puzzle],index:0});
 assert.equal(board.split('\n').length,12);
 assert.equal(board.split('\n').filter(x=>x.includes('┼')).length,2);
 assert.match(board,/A  /);assert.match(board,/·/);
 assert.equal(board.split('\n').filter(x=>/^[A-I]  /.test(x)).length,9);
 const caca=publicBoard({kind:'cacapalavras',rounds:[makeWordSearch()],index:0});
 assert.equal(caca.split('\n').length,10);assert.match(caca,/\nI  /);
});

test('publicação automática reutiliza cartão e Native Flow sem enviar alternativas de quiz ao grupo',async()=>{
 const {deliverCommunityNotice,TICK_MS}=require('../../src/services/tico-scheduler/community-games');
 assert.equal(TICK_MS,5000);let content,jid;
 const sock={sendMessage:async(to,data)=>{jid=to;content=data;return {key:{id:'fixture'}}}};
 const result={message:'Todos responderam. Próxima rodada iniciada.',game:{kind:'torneio',code:'abc12345',status:'playing',count:2,round:2,total:5,remaining:60,rank:[],results:['Resposta correta: A — Um'],lines:['Pergunta','A) Um','B) Dois','C) Três','D) Quatro'],board:null}};
 assert.equal(await deliverCommunityNotice(sock,G,result),true);assert.equal(jid,G);
 assert.match(content.interactive.body,/Avanço automático/);
 assert.match(content.interactive.body,/no privado/);
 assert.doesNotMatch(JSON.stringify(content.interactive.nativeFlow),/tico:community:tq:/);
});
