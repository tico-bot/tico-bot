'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {resolveSentinelaProfiles}=require('../../src/services/tico-sentinela/profiles');
const {createTicoSentinelaManager}=require('../../src/services/tico-sentinela/manager');
const {createTicoSentinelaRuntime,SENTINELA_AUTH_NAMESPACE,SENTINELA_2_AUTH_NAMESPACE}=require('../../src/services/tico-sentinela');
const {_isAuthStorageIdInNamespace,_buildAuthNamespaceFilter}=require('../../src/mongoAuthState');
const primary='5511000000001',first='5511000000002',second='5511000000003',group='120399900000123@g.us';
const env={TICO_PRIMARY_PHONE_NUMBER:primary,TICO_SENTINELA_PHONE_NUMBER:first,TICO_SENTINELA_2_PHONE_NUMBER:second,TICO_SENTINELA_2_ENABLED:'true'};
const jid=phone=>phone+'@s.whatsapp.net';
function fixture({config=env,secondRegistered=true,storedSecond=second,recordSecond=true}={}){
 const admin={user:{id:jid(primary)}},sockets=[],authCalls=[],forwarded=[],audit=[],saves=[],pairing=[],cleared=[],logs=[];
 const manager=createTicoSentinelaManager({env:config,createRuntime:createTicoSentinelaRuntime,
 logger:{log:(...args)=>logs.push(args.join(' ')),warn:(...args)=>logs.push(args.join(' ')),error:(...args)=>logs.push(args.join(' '))},
 dependencies:{
   makeWASocket:options=>{const ns=options.browser[1]==='Chrome-Sentinela-2'?2:1;const sock={ev:new EventEmitter(),user:null,options,slot:ns,end(){this.ended=true;},requestPairingCode:async n=>{pairing.push([ns,n]);return 'TEST-CODE';}};sockets.push(sock);return sock;},
   resolveWhatsAppVersion:async()=>({version:[2,3000,1],source:'test'}),
   useMongoAuthState:async({namespace})=>{authCalls.push(namespace);const isSecond=namespace===SENTINELA_2_AUTH_NAMESPACE;return {state:{creds:isSecond?{registered:secondRegistered,...(secondRegistered&&recordSecond?{me:{id:jid(storedSecond)}}:{})}:{registered:true,me:{id:jid(first)}}},saveCreds:async()=>{saves.push(namespace);}};},
   clearMongoAuthState:async args=>cleared.push(args),
   getAdminSocket:()=>admin,
   processObservedMessageForFilters:async(sock,msg)=>{assert.equal(sock,admin);forwarded.push(msg.key.id);return true;},
   antiLinkAudit:{registrarRecepcaoSocket:event=>{audit.push(event);return event;},registrarEncaminhamento:()=>{}},
   DisconnectReason:{loggedOut:401,connectionReplaced:440},
 }});
 return {manager,sockets,authCalls,forwarded,audit,saves,pairing,cleared,logs,admin};
}
async function open(sock,number){sock.user={id:jid(number)};await sock.ev.listeners('connection.update')[0]({connection:'open'});}
const msg=(id,participant=jid('5511000000004'))=>({key:{remoteJid:group,id,participant,fromMe:false},message:{conversation:'fixture'}});
const emit=async(sock,message)=>sock.ev.listeners('messages.upsert')[0]({type:'notify',messages:[message]});
test('a segunda Sentinela é opt-in; não abre socket nem banco por padrão, e não roda em instâncias VIP',async()=>{
 assert.deepEqual(resolveSentinelaProfiles({}).profiles.map(p=>p.id),['sentinela-1']);
 assert.equal(resolveSentinelaProfiles(env,{role:'secondary'}).profiles.length,0);
 for(const value of [undefined,'false','TRUE','1','true '])assert.deepEqual(resolveSentinelaProfiles({...env,TICO_SENTINELA_2_ENABLED:value}).profiles.map(x=>x.id),['sentinela-1']);
 const f=fixture({config:{...env,TICO_SENTINELA_2_ENABLED:'false'}});await f.manager.start();assert.equal(f.sockets.length,1);assert.deepEqual(f.authCalls,[SENTINELA_AUTH_NAMESPACE]);await f.manager.stop();
});
test('não inicia segundo slot com telefone inválido ou igual ao primeiro/Principal',()=>{
 for(const val of [primary,first,'abc','abc5511000000005']){
 const p=resolveSentinelaProfiles({...env,TICO_SENTINELA_2_PHONE_NUMBER:val});assert.deepEqual(p.profiles.map(x=>x.id),['sentinela-1']);assert.equal(p.issues.length,1);}
});
test('dois namespaces independentes; limpeza de cada prefixo não invade os outros',()=>{
 assert.notEqual(SENTINELA_AUTH_NAMESPACE,SENTINELA_2_AUTH_NAMESPACE);
 const ids=['creds',SENTINELA_AUTH_NAMESPACE+'creds',SENTINELA_2_AUTH_NAMESPACE+'creds'];
 for(let i=0;i<ids.length;i++){
  const namespace=['',SENTINELA_AUTH_NAMESPACE,SENTINELA_2_AUTH_NAMESPACE][i];
  assert.deepEqual(ids.map(k=>_isAuthStorageIdInNamespace(k,namespace)),ids.map((_,j)=>i===j));
  const filter=_buildAuthNamespaceFilter(namespace)._id;
  assert.deepEqual(ids.map(k=>filter.$regex?filter.$regex.test(k):!filter.$not.test(k)),ids.map((_,j)=>i===j));
 }
});
test('duas observadoras usam sockets e credenciais separados e encaminham mesma mensagem apenas uma vez',async()=>{
 const f=fixture();await f.manager.start();assert.deepEqual(f.authCalls,[SENTINELA_AUTH_NAMESPACE,SENTINELA_2_AUTH_NAMESPACE]);assert.equal(f.sockets.length,2);
 const [one,two]=f.sockets;assert.equal(one.options.markOnlineOnConnect,false);assert.equal(two.options.markOnlineOnConnect,false);
 await emit(two,msg('before-open'));assert.equal(f.forwarded.length,0);
 await open(one,first);await open(two,second);assert.equal(f.manager.getStatus()['sentinela-2'].connected,true);
 await Promise.all([emit(one,msg('same')),emit(two,msg('same','1234567890123@lid'))]);assert.deepEqual(f.forwarded,['same']);
 assert.deepEqual(f.audit.filter(x=>x.message.key.id==='same').map(x=>x.sentinelaId).sort(),['sentinela-1','sentinela-2']);
 await emit(two,msg('unique-second'));assert.deepEqual(f.forwarded,['same','unique-second']);
 one.ev.emit('creds.update');two.ev.emit('creds.update');await new Promise(r=>setImmediate(r));assert.deepEqual(f.saves.sort(),[SENTINELA_AUTH_NAMESPACE,SENTINELA_2_AUTH_NAMESPACE].sort());
 await f.manager.stop();assert.ok(one.ended&&two.ended);assert.equal(one.ev.listenerCount('messages.upsert'),0);assert.equal(two.ev.listenerCount('messages.upsert'),0);assert.equal(f.cleared.length,0);
});
test('segunda sessão não abre socket novo sem autorização separada de pareamento',async()=>{
 const f=fixture({secondRegistered:false});await f.manager.start();assert.equal(f.sockets.length,1);assert.deepEqual(f.pairing,[]);assert.equal(f.cleared.length,0);await f.manager.stop();
 const g=fixture({secondRegistered:false,config:{...env,TICO_SENTINELA_2_PAIRING_ALLOWED:'true'}});await g.manager.start();assert.equal(g.sockets.length,2);
 const socket=g.sockets[1];const cb=socket.ev.listeners('connection.update')[0];await cb({qr:'not printed'});await cb({qr:'duplicate'});assert.deepEqual(g.pairing,[[2,second]]);assert.ok(g.logs.some(x=>x.includes('TICO SENTINELA 2 — PAREAMENTO WHATSAPP')));await g.manager.stop();
});
test('credenciais de número diferente não são conectadas nem apagadas',async()=>{
 const f=fixture({storedSecond:primary});await f.manager.start();assert.equal(f.sockets.length,1);assert.equal(f.cleared.length,0);await f.manager.stop();
 const g=fixture({recordSecond:false});await g.manager.start();const [one,two]=g.sockets;await open(one,first);await open(two,primary);assert.ok(two.ended);assert.equal(one.ended,undefined);assert.equal(g.cleared.length,0);assert.equal(g.manager.getStatus()['sentinela-2'].connected,false);await emit(one,msg('first-ok'));assert.deepEqual(g.forwarded,['first-ok']);await g.manager.stop();
});
test('logout na segunda não apaga credenciais, nem afeta o funcionamento da primeira',async()=>{
 const f=fixture();await f.manager.start();const [one,two]=f.sockets;await open(one,first);await open(two,second);const error=new Error('logged out');error.output={statusCode:401};await two.ev.listeners('connection.update')[0]({connection:'close',lastDisconnect:{error}});assert.equal(f.manager.getStatus()['sentinela-2'].reconnectScheduled,false);assert.equal(f.cleared.length,0);await emit(one,msg('still-first'));assert.deepEqual(f.forwarded,['still-first']);await f.manager.stop();
});
test('auditoria preserva ator observador e identifica slot sem gravar número',async()=>{
 const {createAntiLinkAuditLogger}=require('../../src/services/tico-security/anti-link-audit');
 const Model=require('../../src/models/BotLog'),records=[];
 const logger=createAntiLinkAuditLogger({BotLog:{create:doc=>{records.push(doc);return Promise.resolve();}},enabled:true});
 const ctx=logger.registrarRecepcaoSocket({origemSocket:'sentinela',sentinelaId:'sentinela-2',message:msg('audit'),tipoUpsert:'notify',elegivelParaProcessamento:true});
 logger.registrarEncaminhamento({contexto:ctx,sucesso:true});
 assert.equal(records.length,2);assert.ok(records.every(r=>r.auditoriaAntiLink.sentinelaId==='sentinela-2'&&r.auditoriaAntiLink.ator==='sentinela'));assert.ok(records.every(r=>!JSON.stringify(r).includes(second)));
 await new Model(records[0]).validate();
});
test('Anti-Delete não recupera a mesma revogação depois de reentrega atrasada',async()=>{
 const {createAntiDeleteService}=require('../../src/services/tico-security/anti-delete');
 const {WAMessageStubType}=require('@whiskeysockets/baileys');const sends=[];
 const svc=createAntiDeleteService({getGroupConfig:async()=>({antiDeleteAtivo:true})});
 const original=msg('revoked');const revoke={key:original.key,update:{messageStubType:WAMessageStubType.REVOKE}};
 await svc.captureMessage(original);await svc.handleMessagesUpdate({sendMessage:async(...args)=>sends.push(args)},[revoke]);assert.equal(sends.length,1);
 assert.equal(await svc.captureMessage(original),false);await svc.handleMessagesUpdate({sendMessage:async(...args)=>sends.push(args)},[revoke]);assert.equal(sends.length,1);
});
test('Anti-Edit preserva versão mais recente quando chega original atrasado de outra observadora',async()=>{
 const {createAntiEditService}=require('../../src/services/tico-security/anti-edit');const sends=[];
 const svc=createAntiEditService({getGroupConfig:async()=>({antiEditAtivo:true})});
 const original={...msg('edit'),message:{conversation:'original'}};await svc.captureMessage(original);
 const sock={sendMessage:async(_jid,payload)=>sends.push(payload.text)};
 const update=text=>({key:original.key,update:{message:{editedMessage:{message:{conversation:text}}}}});
 await svc.handleMessagesUpdate(sock,[update('edicao-um')]);assert.equal(sends.length,1);
 assert.equal(await svc.captureMessage(original),false);await svc.handleMessagesUpdate(sock,[update('edicao-dois')]);assert.equal(sends.length,2);assert.match(sends[1],/edicao-um/);assert.doesNotMatch(sends[1],/┋• original/);
});
