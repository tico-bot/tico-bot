'use strict';
const {randomBytes,createHash}=require('node:crypto');
const Game=require('../models/games/CommunityGame');
const {GAMES,PRIMARY_COMMANDS}=require('../config/tico-community-games');
const {makeRounds,matchWord,placeSudoku,stopAnswer,evaluateRound,publicRound,publicBoard}=require('./tico-community-games-engine');
const {resolveVerifiedUserContext}=require('./tico-user-identity-context');
const {authorizeAgendaGroup,personInMetadata,samePerson,fail}=require('./tico-scheduler/agenda-access');
const {resolveDisplayName,validarNomeExibicao}=require('../utils/identity');
const {participantFor}=require('./tico-group-panel-access');
const {MIN,DAY}=require('./tico-scheduler/agenda-time');
const {createCommunityGameLifecycle}=require('./tico-scheduler/community-games');
const MAX_PLAYERS=50, MAX_EVENTS=2048, MAX_ATTEMPTS=10, MAX_MATCH=35*MIN;
const active=s=>s&&['lobby','playing'].includes(s.status);
const aliases=p=>p.aliases||[p.id];
const keyFor=id=>createHash('sha256').update(String(id)).digest('hex');
const matchPerson=(s,p)=>s.players.find(player=>samePerson(player,p));
const tokenOK=s=>/^[a-f0-9]{8}$/u.test(s||'');
function normalizeEventTime(raw,now){
 const n=Number(raw);if(!Number.isFinite(n)||n<=0)fail(400,'Horário de mensagem inválido.');
 const ms=n<1e12?n*1000:n;
 if(ms<now-5*MIN||ms>now+MIN)fail(409,'Mensagem antiga ou fora do horário. Envie novamente.');
 return ms;
}
function prune(s,metadata){
 if(!s)return;
 // Merge previously separate entries only when current verified metadata proves they are one member.
 const retained=[];
 for(const row of s.players){
  if(!personInMetadata(row,metadata))continue;
  const member=aliases(row).map(id=>participantFor(metadata,id)).find(Boolean);
  const related=retained.find(x=>x.member===member);
  if(related){
   const current=related.row;current.aliases=[...new Set([...aliases(current),...aliases(row)])].slice(0,8);
   current.points=Math.max(current.points,row.points);
   current.attempts=Math.max(current.attempts,row.attempts);
   if(current.answer==null)current.answer=row.answer;
   current.left=current.left&&row.left;
  }else retained.push({member,row});
 }
 s.players=retained.map(x=>x.row);
}
function allAnswered(s){
 const eligible=s.players.filter(p=>!p.left);
 return ['stop','torneio','historia'].includes(s.kind)&&eligible.length>0&&eligible.every(p=>p.answer!==null);
}
function updateAutoDue(s,now){
 if(!active(s)){delete s.autoDueAt;return;}
 s.autoDueAt=s.status==='playing'&&(allAnswered(s)||!s.players.some(p=>!p.left))?now:Math.min(s.deadline,s.hardEnd);
}
function finishRound(s,now){
 const result=evaluateRound(s);s.results.push(result);
 if(s.index+1>=s.rounds.length||(s.kind==='historia'&&result.startsWith('Sem votos'))){
  s.status='finished';s.deadline=now;updateAutoDue(s,now);return;
 }
 s.index++;s.roundOpenedAt=now;s.deadline=Math.min(s.hardEnd,now+GAMES[s.kind].seconds*1000);
 for(const p of s.players){p.answer=null;p.attempts=0;}
 updateAutoDue(s,now);
}
function expire(s,now){
 if(!active(s))return;
 if(now>=s.hardEnd||s.status==='lobby'&&now>=s.deadline){s.status='expired';s.deadline=now;updateAutoDue(s,now);}
}
function addPlayer(s,person){
 let row=matchPerson(s,person);
 if(row){if(row.left)fail(409,'Você saiu desta partida; entre na próxima.');return row;}
 if(s.players.length>=MAX_PLAYERS)fail(409,'Limite de 50 participantes atingido.');
 row={id:person.id,aliases:[...new Set(aliases(person))].slice(0,8),points:0,attempts:0,answer:null,left:false};s.players.push(row);return row;
}
function applyMove(s,person,input,now){
 const p=matchPerson(s,person);if(!p||p.left)fail(403,'Entre na partida antes de jogar.');
 if(s.status!=='playing'||now>=s.deadline)fail(409,'Rodada encerrada. Aguarde o avanço automático ou consulte a partida.');
 const r=s.rounds[s.index],competitive=['stop','torneio','historia'].includes(s.kind);
 if(competitive&&p.answer!==null)fail(409,'Sua resposta desta rodada já foi registrada.');
 if(p.attempts>=MAX_ATTEMPTS&&s.kind!=='sudoku')fail(429,'Limite de tentativas nesta rodada.');
 if(s.kind==='sudoku'&&p.attempts>=81)fail(429,'Limite de tentativas nesta rodada.');
 let message='Resposta registrada.';
 if(s.kind==='stop'){p.answer=stopAnswer(r.letter,input);}
 else if(s.kind==='torneio'){const option=input.trim().toUpperCase();if(!/^[A-D]$/u.test(option))fail(400,'Escolha A, B, C ou D.');p.answer=option;}
 else if(s.kind==='historia'){if(!/^[1-3]$/u.test(input.trim()))fail(400,'Escolha 1, 2 ou 3.');p.answer=Number(input.trim())-1;}
 else if(s.kind==='cacapalavras'){
  const result=matchWord(r,input);if(result){r.found.push(result);p.points+=10;message='Palavra encontrada: '+result+'.';}else message='As coordenadas não correspondem à palavra.';
 }else if(s.kind==='sudoku'){
  if(placeSudoku(r,input)){p.points++;message='Célula preenchida.';}else message='Número incorreto para esta célula.';
 }
 p.attempts++;
 const complete=!competitive&&(s.kind==='sudoku'?r.board.every(x=>!x.includes('0')):r.found.length===r.targets.length);
 if(complete)finishRound(s,now);
 return message;
}
function createCommunityGameService({Model=Game,now=()=>Date.now(),identity=resolveVerifiedUserContext,access=authorizeAgendaGroup,displayName=resolveDisplayName,roundFactory=makeRounds,deliver}={}){
 let init;const indexes=()=>init||(init=Promise.resolve(Model.createIndexes?.()).catch(e=>{init=null;throw e;}));
 async function dto(state,person,sock,metadata,message){
  if(!state)return {game:null,message};
  const s=structuredClone(state);prune(s,metadata);
  const visible=s.players.filter(p=>!p.left).sort((a,b)=>b.points-a.points||a.id.localeCompare(b.id));
  const rank=await Promise.all(visible.slice(0,10).map(async(p,i)=>{
   let name;try{name=await displayName(p.id,sock,{},{fallback:'Participante'});}catch{}
   return {rank:i+1,name:validarNomeExibicao(name,[])||'Participante',points:p.points};
  }));
  const own=matchPerson(s,person);
  return {game:{kind:s.kind,code:s.code,status:s.status,round:s.index+1,total:s.rounds.length,remaining:Math.max(0,Math.ceil((s.deadline-now())/1000)),count:visible.length,joined:!!own&&!own.left,
   legacyRound:s.status==='playing'&&!Number.isFinite(s.roundOpenedAt),autoAdvancePending:s.status==='playing'&&(now()>=s.deadline||allAnswered(s)),answeredCount:s.status==='playing'?visible.filter(x=>x.answer!==null).length:0,rank,results:s.results,lines:s.status==='playing'?publicRound(s):[],board:s.status==='playing'?publicBoard(s):null},message};
 }
 async function execute({sock,group,actor,kind,action='status',code,round,input='',requestId,eventTime,contextual=false}){
  const hub=kind==='hub';
  if(!hub&&!Object.hasOwn(GAMES,kind))fail(400,'Jogo inválido.');
  if(!['status','privateRound','open','placar','confirmCancel','criar','entrar','iniciar','responder','avancar','sair','cancelar'].includes(action))fail(400,'Ação inválida.');
  if(typeof input!=='string'||input.length>200)fail(400,'Resposta muito longa.');
  const person=await identity(actor);
  await indexes();
  const privateAnswer=!group;
  if(hub&&['criar','open','responder','privateRound'].includes(action))fail(400,'Escolha um jogo primeiro.');
  if(privateAnswer){
    if(!['responder','privateRound'].includes(action)||!['stop','torneio','historia'].includes(kind))fail(400,'Use o comando do jogo em uma partida de grupo.');
    if(code){
     if(!tokenOK(code))fail(400,'Código inválido.');
     const rows=await Model.find({'state.code':code,'state.kind':kind,'state.status':'playing'}).select('_id').limit(2).lean();
     if(rows.length!==1)fail(404,'Partida não encontrada.');group=rows[0]._id;
    }else if(contextual){
     const ids=aliases(person),rows=await Model.find({'state.kind':kind,'state.status':'playing','state.deadline':{$gt:now()},'state.hardEnd':{$gt:now()},'state.players':{$elemMatch:{left:false,$or:[{id:{$in:ids}},{aliases:{$in:ids}}]}}}).select('_id state').limit(11).lean();
     if(rows.length>10)fail(409,'Há muitas partidas possíveis. Use o código e a rodada do grupo.');
     const eligible=[];
     for(const row of rows){
      try{const verified=await access(sock,row._id,person,{full:true});const current=structuredClone(row.state);prune(current,verified.metadata);const player=matchPerson(current,person);if(player&&!player.left)eligible.push({row,current,name:validarNomeExibicao(verified.metadata.subject,[])||'Grupo'});}catch(error){if(error.status!==403&&error.statusCode!==403)throw error;}
     }
     if(!eligible.length)fail(404,'Nenhuma partida ativa em que você participa. Entre pelo grupo primeiro.');
     if(eligible.length!==1)fail(409,'Você participa de mais de uma partida. Escolha a do seu grupo: '+eligible.map(({current,name})=>name+' — {prefixo}'+PRIMARY_COMMANDS[kind]+' status '+current.code).join('; '));
     group=eligible[0].row._id;code=eligible[0].current.code;round=eligible[0].current.index+1;
    }else fail(400,'Use o código e a rodada de uma partida de grupo.');
  }else if(action==='privateRound')fail(400,'Consulte a rodada no privado do Tico.');
  else if(action==='responder'&&['stop','torneio'].includes(kind))fail(400,'Envie sua resposta no privado do Tico para não revelar aos concorrentes.');
  let ctx=await access(sock,group,person,{full:true});
  const mutating=!['status','privateRound','placar','confirmCancel'].includes(action);
  if(mutating&&(!requestId||typeof requestId!=='string'||requestId.length>160))fail(400,'Solicitação inválida.');
  const eventMs=mutating?normalizeEventTime(eventTime,now()):null;
  if(!['status','privateRound','placar','confirmCancel','criar','open'].includes(action)&&!tokenOK(code)&&!contextual)fail(400,'Informe o código da partida.');
  if(action==='cancelar'&&!tokenOK(code))fail(400,'Solicite o cancelamento primeiro.');
  const event=mutating?keyFor(requestId):null;
  const view=(state,message)=>privateAnswer?{message}:dto(state,person,sock,ctx.metadata,message);
  let prepared,pinned=false;
  for(let attempt=0;attempt<15;attempt++){
   if(attempt)ctx=await access(sock,group,person,{full:true});
   const current=await Model.findById(group).lean(),time=now(),s=current?structuredClone(current.state):null;
   if(s){expire(s,time);prune(s,ctx.metadata);}
   if(action==='privateRound'){
    if(!s||s.code!==code||s.kind!==kind||s.status!=='playing'||time>=s.deadline)fail(409,'A rodada já terminou. Consulte a partida no grupo.');
    const own=matchPerson(s,person);if(!own||own.left)fail(403,'Entre na partida antes de jogar.');
    return {privateRound:{kind:s.kind,code:s.code,round:s.index+1,total:s.rounds.length,remaining:Math.max(0,Math.ceil((s.deadline-time)/1000)),answered:own.answer!==null,lines:publicRound(s)}};
   }
   if(action==='status'||action==='placar'){
    if(code&&(!s||s.code!==code||(!hub&&s.kind!==kind)))fail(404,'Este cartão pertence a outra partida. Consulte a atual.');
    return dto(s,person,sock,ctx.metadata);
   }
   if(action==='confirmCancel'){
    if(!active(s)||(!hub&&s.kind!==kind)||(code&&s.code!==code))fail(404,'Nenhuma partida ativa deste jogo. Consulte a atual.');
    if(!samePerson({id:s.owner,aliases:s.ownerAliases},person)&&!['admin','owner'].includes(ctx.role))fail(403,'Apenas o organizador ou administrador pode cancelar.');
    return dto(s,person,sock,ctx.metadata,'Confirme o cancelamento desta partida:');
   }
   if(s?.events?.includes(event))return view(s,'Solicitação já registrada.');
   if(action==='open'&&active(s))return dto(s,person,sock,ctx.metadata);
   if(contextual&&!pinned&&!['criar','open'].includes(action)){
    if(!active(s)||(!hub&&s.kind!==kind))fail(404,'Nenhuma partida ativa deste jogo.');
    code ||= s.code;kind=s.kind;
    if(['responder','avancar'].includes(action))round ||= s.index+1;
    const opened=['responder','avancar'].includes(action)?s.roundOpenedAt:(s.openedAt??s.hardEnd-MAX_MATCH);
    // A timestamp earlier than the current round is unsafe even within the same second.
    if(!Number.isFinite(opened)||eventMs<opened)fail(409,'O contexto mudou. Consulte {prefixo}'+PRIMARY_COMMANDS[kind]+' status no grupo ou use o código e a rodada atuais.');
    pinned=true;
   }
   if(hub&&!contextual&&s)kind=s.kind;
   let next=s,message;
   if(action==='criar'||action==='open'){
    if(active(s))fail(409,'Já existe uma partida neste grupo: '+GAMES[s.kind].title+' ('+s.code+').');
    prepared ||= roundFactory(kind);
    next={kind,code:randomBytes(4).toString('hex'),owner:person.id,ownerAliases:[...aliases(person)],status:'lobby',index:0,openedAt:time,rounds:prepared,deadline:time+3*MIN,hardEnd:time+MAX_MATCH,players:[],events:(s?.events||[]).slice(-MAX_EVENTS/2),results:[]};
    addPlayer(next,person);message='Partida aberta. Entre em até 3 minutos.';
   }else{
    if(!s||s.kind!==kind||s.code!==code)fail(404,'Partida não encontrada neste grupo.');
    if(!active(s))fail(409,'Esta partida já foi encerrada.');
    const host=samePerson({id:s.owner,aliases:s.ownerAliases},person),admin=ctx.role==='admin'||ctx.role==='owner';
    if(action==='entrar'){
     if(s.status!=='lobby')fail(409,'A entrada terminou. Aguarde a próxima partida.');
     addPlayer(s,person);message='Participação confirmada.';
    }else if(action==='iniciar'){
     if(!host&&!admin)fail(403,'Apenas o organizador ou administrador pode iniciar.');
     if(s.status!=='lobby')fail(409,'A partida já começou.');
     const min=['stop','torneio','historia'].includes(kind)?2:1;
     if(s.players.filter(p=>!p.left).length<min)fail(409,'A partida precisa de '+min+' participante(s).');
     s.status='playing';s.roundOpenedAt=time;s.deadline=Math.min(s.hardEnd,time+GAMES[kind].seconds*1000);message='Partida iniciada.';
    }else if(action==='responder'){
     if(Number(round)!==s.index+1)fail(409,'Informe a rodada atual: '+(s.index+1)+'.');
     message=applyMove(s,person,input,time);
    }else if(action==='avancar'){
     if(s.status!=='playing'||Number(round)!==s.index+1)fail(409,'Informe a rodada atual.');
     const p=matchPerson(s,person);if(!host&&!admin&&(!p||p.left))fail(403,'Somente participantes podem avançar.');
     if(time<s.deadline&&!allAnswered(s))fail(409,'A rodada ainda está em andamento.');
     finishRound(s,time);message='Rodada encerrada.';
    }else if(action==='sair'){
     const p=matchPerson(s,person);if(!p||p.left)fail(409,'Você não participa desta partida.');
     p.left=true;p.points=0;p.answer=null;message='Você saiu da partida.';
    }else if(action==='cancelar'){
     if(!host&&!admin)fail(403,'Apenas o organizador ou administrador pode cancelar.');
     if(input!=='confirmar')fail(400,'Acrescente confirmar ao comando.');
     s.status='cancelled';s.deadline=time;message='Partida cancelada.';
    }
   }
   updateAutoDue(next,time);
   next.events=[...next.events,event].slice(-MAX_EVENTS);
   // CAS on a durable group slot prevents two answers/starts/finishes from committing concurrently.
   const purgeAt=new Date(time+DAY);
   if(!current){
    try{await Model.create({_id:group,revision:0,state:next,purgeAt});return view(next,message);}
    catch(e){if(e.code!==11000)throw e;}
   }else{
    const result=await Model.updateOne({_id:group,revision:current.revision},{$set:{state:next,purgeAt},$inc:{revision:1}});
    if(result.matchedCount)return view(next,message);
   }
  }
  fail(409,'Muitas alterações simultâneas. Tente novamente.');
 }
 async function groupLeave(group,ids,{botLeft=false}={}){
  for(let i=0;i<8;i++){
   const row=await Model.findById(group).lean();if(!row)return;
   // Remove data for the departing participants; cancel if the bot leaves.
   const s=structuredClone(row.state);
   if(botLeft){const removed=await Model.deleteOne({_id:group,revision:row.revision});if(removed.deletedCount)return;continue;}
   s.players=s.players.filter(p=>!aliases(p).some(a=>ids.includes(a)));
   if(aliases({id:s.owner,aliases:s.ownerAliases}).some(a=>ids.includes(a))){s.owner='';s.ownerAliases=[];}
   updateAutoDue(s,now());
   const result=await Model.updateOne({_id:group,revision:row.revision},{$set:{state:s},$inc:{revision:1}});if(result.matchedCount)return;
  }
 }
 const {tick}=createCommunityGameLifecycle({Model,now,identity,access,prune,dto,active,finishRound,updateAutoDue,allAnswered,indexes,deliver});
 return {execute,groupLeave,tick};
}
module.exports={createCommunityGameService,communityGames:createCommunityGameService(),normalizeEventTime,applyMove,finishRound};
