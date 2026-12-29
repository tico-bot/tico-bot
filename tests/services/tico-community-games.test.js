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
 const makeService=()=>createCommunityGameService({now:()=>tick,identity:async raw=>person(raw),access,displayName:async id=>id===A?'Alice':id===B?'Bruno':'Carlos'});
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
 assert.equal(board.split('\n').length,10);
 let payload;
 await handleCommunityGame({sendMessage:async(_jid,msg)=>payload=msg.text},{key:{id:'abc'},messageTimestamp:Date.now()/1000},G,A,'sudoku','/sudoku','/',{service:{execute:async()=>({game:{kind:'sudoku',code:'1234abcd',status:'playing',count:1,round:1,total:1,remaining:900,rank:[],results:[],lines:['Preencha as células vazias.'],board}})}});
 assert.ok(payload.endsWith(String.fromCharCode(96).repeat(3)));
 assert.ok(payload.includes(board));assert.match(payload,/SUDOKU/);
});
