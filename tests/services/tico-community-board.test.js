'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process'),{once,EventEmitter}=require('node:events'),{randomUUID}=require('node:crypto');
const mongoose=require('mongoose'),Board=require('../../src/models/groups/CommunityBoardEntry'),Config=require('../../src/models/GrupoConfig');
const {createCommunityBoard,plainText,quotedSource,sourceKey}=require('../../src/services/tico-community-board');
const {registerCommunityBoardEvents}=require('../../src/services/tico-runtime/community-board-events');
const {GroupPanelError}=require('../../src/services/tico-group-panel-access');
const {WAMessageStubType}=require('@whiskeysockets/baileys');
const {handleBoard}=require('../../src/handlers/extras/community-board');
const A='5511000000001@s.whatsapp.net',L='123456789012345@lid',B='5511000000002@s.whatsapp.net',BL='123456789012346@lid',C='5511000000003@s.whatsapp.net',D='5511000000004@s.whatsapp.net',BOT='5511999999999@s.whatsapp.net',G='123456@g.us',H='123457@g.us';
const MIN=60000,DAY=86400000,TXT='Uma ideia para unir a comunidade.';
test('captura apenas texto simples, exclui mídia, status, conteúdo temporário e contatos',()=>{
 assert.equal(plainText({conversation:TXT}),TXT);
 for(const content of [{ephemeralMessage:{message:{conversation:TXT}}},{viewOnceMessage:{message:{conversation:TXT}}},{editedMessage:{message:{conversation:TXT}}},{imageMessage:{caption:TXT}},{extendedTextMessage:{text:TXT,contextInfo:{expiration:86400}}},{extendedTextMessage:{text:TXT,contextInfo:{isForwarded:true}}},{extendedTextMessage:{text:TXT,contextInfo:{quotedMessage:{conversation:TXT}}}},{conversation:'Entre em https://example.com'},{conversation:'O número é 5511999999999'},{conversation:'Escreva para teste@example.com'}])assert.equal(plainText(content),null);
 assert.throws(()=>quotedSource({message:{extendedTextMessage:{contextInfo:{remoteJid:H,stanzaId:'x',participant:A,quotedMessage:{conversation:TXT}}}}},G),/própria mensagem/);
});
test('eventos nativos: reação, edição, revoke, exclusão e mensagens temporárias; registro único',async()=>{
 const ev=new EventEmitter(),sock={ev},calls=[];
 const board={react:async(...args)=>calls.push(['react',args[1].id]),revoke:async(...args)=>calls.push(['revoke',...args]),removeHighlights:async(...args)=>calls.push(['remove',...args])};
 const remove=registerCommunityBoardEvents(sock,{board});assert.equal(registerCommunityBoardEvents(sock,{board}),remove);
 const call=async(name,data)=>{for(const fn of ev.listeners(name))await fn(data);};
 await call('messages.reaction',[{key:{remoteJid:G,id:'x'},reaction:{key:{id:'y'}}}]);
 await call('messages.update',[{key:{remoteJid:G,id:'x'},update:{messageStubType:WAMessageStubType.REVOKE}},{key:{remoteJid:G,id:'edit'},update:{message:{editedMessage:{message:{conversation:'alteração'}}}}},{key:{remoteJid:G,id:'ignored'},update:{status:1}}]);
 await call('messages.delete',{keys:[{remoteJid:G,id:'deleted'}]});
 await call('groups.update',[{id:G,ephemeralDuration:86400}]);
 await call('chats.update',[{id:H,ephemeralExpiration:86400}]);
 assert.deepEqual(calls,[['react','x'],['revoke',G,'x'],['revoke',G,'edit'],['revoke',G,'deleted'],['remove',G,{disable:true}],['remove',H,{disable:true}]]);assert.equal(remove(),true);assert.equal(ev.listenerCount('messages.reaction'),0);
});
test('comando usa retirada privada sem grupo e não captura suporte existente',async t=>{
 let got,text;
 const sock={sendMessage:async(_jid,content)=>text=content.text};
 const service={withdrawOwn:async(...args)=>got=args};
 await handleBoard(sock,{},A,A,'highlight','retirar abc123def456','/',{identity:async id=>({id,aliases:[id]}),service});
 assert.equal(got[0].id,A);assert.equal(got[2],'abc123def456');assert.match(text,/Autorização retirada/);
 const dispatch=require('../../src/services/tico-router/dispatch/utilidades'),handler=require('../../src/handlers/extras/community-board'),tools=require('../../src/services/tico-router/command-text').createCommandTextTools(['/']);
 const called=[];t.mock.method(handler,'handleBoard',async(...args)=>called.push(args[4]));
 for(const [cmd,kind] of [['mural','mural'],['destaque','highlight'],['sugestaogrupo','suggestion']]){
  const handled=await dispatch({sock,msg:{},jid:G,cmdWord:'/'+cmd,cmd:'/'+cmd,caption:'/'+cmd,senderJid:A},{...tools,getPrefix:()=>'/'});assert.equal(handled,true);assert.equal(called.pop(),kind);
 }
 assert.equal(require('../../src/services/tico-group-access-policy').isFreeGroupCommandAllowed('/destaque retirar abc123def456'),true);
 assert.equal(require('../../src/services/tico-group-access-policy').isFreeGroupCommandAllowed('/destaque publicar confirmar'),false);
});
const executable=process.env.TICO_TEST_MONGOD||'C:/Program Files/MongoDB/Server/9.0/bin/mongod.exe';
test('mural e sugestões em MongoDB isolado',{skip:!fs.existsSync(executable),timeout:90000},async t=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'tico-board-it-')),probe=net.createServer().listen(0,'127.0.0.1');await once(probe,'listening');const port=probe.address().port;await new Promise(r=>probe.close(r));
 const mongo=spawn(executable,['--dbpath',folder,'--bind_ip','127.0.0.1','--port',String(port)],{windowsHide:true,stdio:'ignore'});
 t.after(async()=>{await mongoose.disconnect();if(mongo.exitCode===null){const end=once(mongo,'exit');mongo.kill();await end;}fs.rmSync(folder,{recursive:true,force:true,maxRetries:4});});
 await mongoose.connect('mongodb://127.0.0.1:'+port+'/isolated_board',{serverSelectionTimeoutMS:15000});
 let clock=Date.now(),members=[A,B,C,D],ephemeral=false,full=true;
 const person=raw=>raw===A||raw===L?{id:A,aliases:[A,L]}:raw===B||raw===BL?{id:B,aliases:[B,BL]}:{id:raw,aliases:[raw]};
 const meta=group=>({id:group,ephemeralDuration:ephemeral?86400:0,participants:[...members.map(id=>({id,...(id===A?{lid:L,admin:'admin'}:id===B?{lid:BL}:{})})),{id:BOT,admin:'admin'}]});
 const access=async(_sock,group,p,opts={})=>{if(![G,H].includes(group)||!members.includes(p.id)||opts.admin&&p.id!==A||opts.full&&!full)throw new GroupPanelError(403,'Sem acesso.');return {metadata:meta(group),role:p.id===A?'admin':'member'};};
 const cfg=async group=>Config.findOne({idGrupo:group}).lean();
 await Config.collection.insertMany([{idGrupo:G,botAtivo:true},{idGrupo:H,botAtivo:true}]);
 const create=()=>createCommunityBoard({now:()=>clock,identity:async raw=>person(raw),access,displayName:async id=>({[A]:'Alice',[B]:'Bruno',[C]:'Carol',[D]:'Dani'}[id]||'Participante'),cached:cfg,invalidate:()=>{}});
 let board=create(),first,highlightCode,suggestionCode;
 const message=(id,owner=A,text=TXT)=>({key:{remoteJid:G,id,participant:owner,fromMe:false},messageTimestamp:Math.floor(clock/1000),message:{conversation:text}});
 const quote=(id,owner=A,text=TXT)=>({message:{extendedTextMessage:{text:'/destaque publicar confirmar',contextInfo:{stanzaId:id,participant:owner,remoteJid:G,quotedMessage:{conversation:text}}}}});
 const reaction=(id,actor,text='⭐',ts=++clock,event=randomUUID())=>board.react({}, {remoteJid:G,id,participant:A,fromMe:false},{key:{remoteJid:G,id:event,participant:actor,fromMe:false},text,senderTimestampMs:ts});
 const list=(actor=B,review=false,group=G)=>board.list({},group,person(actor),{review});
 const act=(actor,code,action,extra={},group=G)=>board.action({},group,person(actor),code,{action,...extra});
 await t.test('opt-in do grupo, limiar e sem dados de grupos desativados',async()=>{
  assert.equal((await list()).config.highlights,false);assert.equal(board.capture(message('disabled'),await cfg(G)),false);
  await assert.rejects(board.configure({},G,person(B),{highlights:true}),/Sem acesso/);
  await assert.rejects(board.configure({},G,person(A),{threshold:1}),/2 a 20/);
  const settings=await board.configure({},G,person(A),{highlights:true,threshold:2,suggestions:true});assert.deepEqual(settings,{highlights:true,threshold:2,suggestions:true});
  assert.equal((await list(A,false,H)).config.highlights,false);
 });
 await t.test('indicação persiste apenas digest, identidade PN/LID, ausência de autopromoção e consentimento real',async()=>{
  assert.equal(board.capture(message('m1'),await cfg(G)),true);
  assert.equal(await reaction('m1',A),false);
  assert.equal(await reaction('m1',B),true);assert.equal(await reaction('m1',BL),true);
  first=await Board.findOne({group:G,sourceKey:sourceKey(G,'m1')}).lean();
  assert.equal(first.text,null);assert.equal(first.votes.length,1);assert.ok(first.digest);assert.doesNotMatch(JSON.stringify(first),/Uma ideia/);
  assert.equal((await list(C)).highlights.length,0);assert.equal((await list(A,true)).highlights[0].text,null);
  await assert.rejects(board.consent({},G,person(B),quote('m1'),true),/autor/);
  await assert.rejects(board.consent({},G,person(A),quote('m1',A,'conteúdo inventado'),true),/autor/);
  board=create();const pending=await board.consent({},G,person(L),quote('m1',A),true);highlightCode=pending.code;assert.equal(pending.visible,false);
  assert.equal((await list(C)).highlights.length,0);assert.equal(await reaction('m1',C),true);
  const published=(await list(C)).highlights[0];assert.equal(published.text,TXT);assert.equal(published.votes,2);assert.equal(published.visible,true);assert.doesNotMatch(JSON.stringify(published),/@s.whatsapp.net|@lid|sourceKey|digest|salt/);
 });
 await t.test('reação removida, substituição e evento antigo não reativam indevidamente',async()=>{
  const old=clock;assert.equal(await reaction('m1',C,''),true);assert.equal((await list(B)).highlights.length,0);
  assert.equal(await reaction('m1',C,'⭐',old),false);assert.equal((await list(B)).highlights.length,0);
  await reaction('m1',C,'🌟');assert.equal((await list(B)).highlights[0].votes,2);
  await reaction('m1',BL,'😂');assert.equal((await list(C)).highlights.length,0);
  await reaction('m1',B,'⭐');assert.equal((await list(C)).highlights[0].votes,2);
 });
 await t.test('denúncia de privacidade esconde, admin revisa, edição/revoke elimina conteúdo',async()=>{
  await act(D,highlightCode,'report',{reason:'privacy'});
  assert.equal((await list(B)).highlights.length,0);
  const review=(await list(A,true)).highlights[0];assert.equal(review.hidden,true);assert.equal(review.reports,1);assert.deepEqual(review.reportReasons,['privacy']);assert.doesNotMatch(JSON.stringify(review),new RegExp(D.split('@')[0]));
  await assert.rejects(act(B,highlightCode,'restore'),/Sem acesso/);
  await act(A,highlightCode,'restore');assert.equal((await list(C)).highlights.length,1);
  await board.revoke(G,'m1');assert.equal((await list(A,true)).highlights.length,0);
  const row=await Board.findOne({code:highlightCode}).lean();assert.equal(row.text,null);assert.equal(row.digest,null);assert.equal(row.status,'removed');
  await assert.rejects(board.consent({},G,person(A),quote('m1'),true),/removida|autor/);
 });
 await t.test('consentimento prévio é opcional e retirada privada funciona sem plano',async()=>{
  assert.equal(board.capture(message('m2'),await cfg(G)),true);
  const item=await board.consent({},G,person(A),quote('m2'),true);assert.equal(item.visible,false);
  await reaction('m2',B);await reaction('m2',C);assert.equal((await list(D)).highlights.length,1);
  full=false;await board.withdrawOwn(person(L),'highlight',item.code);full=true;
  assert.equal((await list(D)).highlights.length,0);await assert.rejects(board.withdrawOwn(person(B),'highlight',item.code),/próprio/);
 });
 await t.test('sugestões não são chamados de suporte, consentimento, votação e decisão',async()=>{
  const requestId=randomUUID();const text='Organizar uma noite de jogos.';
  await assert.rejects(board.suggestion({},G,person(B),{text,consent:false,requestId}),/Confirme/);
  const [one,two]=await Promise.all([board.suggestion({},G,person(B),{text,consent:true,requestId}),board.suggestion({},G,person(BL),{text,consent:true,requestId})]);
  assert.equal(one.code,two.code);suggestionCode=one.code;assert.equal((await list(C)).suggestions.length,1);
  await assert.rejects(act(B,suggestionCode,'vote',{active:true,requestId:randomUUID()}),/própria/);
  const firstId=randomUUID();await act(A,suggestionCode,'vote',{active:true,requestId:firstId});
  await act(L,suggestionCode,'vote',{active:true,requestId:randomUUID()});assert.equal((await list(C)).suggestions[0].votes,1);
  await act(A,suggestionCode,'vote',{active:false,requestId:randomUUID()});await act(L,suggestionCode,'vote',{active:true,requestId:firstId});assert.equal((await list(C)).suggestions[0].votes,0);
  await assert.rejects(act(C,suggestionCode,'accept'),/Sem acesso/);
  await assert.rejects(act(A,suggestionCode,'accept',{},H),/não encontrado/);
  await act(A,suggestionCode,'accept',{reason:'Aprovada para o próximo encontro.'});assert.equal((await list(C)).suggestions[0].status,'accepted');
  await assert.rejects(act(C,suggestionCode,'vote',{active:true,requestId:randomUUID()}),/indisponível/);
 });
 await t.test('saída do autor, desativação, revisão, expiração e grupo temporário',async()=>{
  members=[A,C,D];await board.groupLeave(G,[B,BL]);assert.equal((await list(C)).suggestions.length,0);
  const item=await board.suggestion({},G,person(C),{text:'Vamos criar uma agenda de leitura.',consent:true,requestId:randomUUID()});
  await board.configure({},G,person(A),{suggestions:false});
  assert.equal((await Board.findOne({code:item.code}).lean()).text,null);
  await board.configure({},G,person(A),{suggestions:true});assert.equal((await list(C)).suggestions.length,0);
  assert.equal(board.capture(message('m3'),await cfg(G)),true);ephemeral=true;
  assert.equal(await reaction('m3',D),false);await assert.rejects(board.consent({},G,person(A),quote('m3'),true),/indisponível/);
  await board.removeHighlights(G,{disable:true});ephemeral=false;assert.equal((await list(A)).config.highlights,false);
  clock+=8*DAY;assert.equal((await list(A)).suggestions.length,0);await board.groupLeave(G,[],{botLeft:true});assert.equal(await Board.countDocuments({group:G}),0);
 });
});
