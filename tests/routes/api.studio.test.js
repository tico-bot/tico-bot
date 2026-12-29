'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),express=require('express');
const {createStudioRouter,createPreviewStore}=require('../../src/routes/api/studio');
const {GroupPanelError}=require('../../src/services/tico-group-panel-access');
const ONE='5511000000011@s.whatsapp.net',TWO='5511000000012@s.whatsapp.net',GROUP='123456@g.us';
function fixture(t,{plan='full',sendError=false,blocked=false,aliasBlocked=false}={}){
 const sent=[],renderCalls=[],recorded=[];
 const account={idWhatsApp:ONE,nome:'Teste',username:'tester',passwordHash:'mock',tokenVersion:1,botBloqueado:blocked};
 const Usuario={findOne({idWhatsApp}){return {select(){return this;},lean:async()=>({...account,idWhatsApp})};}};
 const auth=(req,res,next)=>{if(!req.headers.authorization)return res.sendStatus(401);req.user={idWhatsApp:req.headers.authorization===TWO?TWO:ONE,tokenVersion:1,...(req.headers.authorization==='profile'?{tokenType:'profile'}:{})};next();};
 const sock={user:{id:'5511000000013@s.whatsapp.net'},sendMessage:async(jid,payload)=>{sent.push({jid,payload});if(sendError)throw Error('fixture');return {key:{id:'test'}};}};
 const store=createPreviewStore();
 const groupAccess={authorize:async(owner,jid,cap)=>{if(owner!==ONE||jid!==GROUP||cap!=='configure')throw new GroupPanelError(403,'Grupo não autorizado.');const participant={id:ONE,admin:'admin'};return {jid,participant,metadata:{participants:[participant]},botAdmin:true};}};
 const app=express();
 app.use('/studio',createStudioRouter({auth,Usuario,getBotSock:()=>sock,store,groupAccess,getPlan:async()=>plan,resolveAliases:async(ids,options)=>{assert.equal(options.verifiedOnly,true);return [...ids,'123456@lid'];},checkBotBlocked:async(_model,ids)=>aliasBlocked&&ids.includes('123456@lid'),render:async input=>{renderCalls.push(input);return {sticker:Buffer.from('test'),audio:null,duration:0,animated:false,mode:input.mode};},recordSticker:(...args)=>recorded.push(args)}));
 app.use((err,req,res,next)=>res.status(err.status||500).json({error:'Invalid'}));
 const server=app.listen(0,'127.0.0.1');t.after(()=>{server.closeAllConnections();server.close();});
 return new Promise(resolve=>server.once('listening',()=>resolve({sent,renderCalls,recorded,req:async(url,body,authToken=ONE,method='POST')=>{
  const response=await fetch('http://127.0.0.1:'+server.address().port+'/studio'+url,{method,headers:{...(authToken?{Authorization:authToken}:{}),'Content-Type':'application/json'},...(body!==undefined?{body:JSON.stringify(body)}:{})});
  return {status:response.status,data:await response.json().catch(()=>null)};
 }})));
}
const draft={visual:null,mode:'silent',soundSource:'none',appearance:{text:'Tico'},rights:true};
test('Studio exige conta comum e autorização de mídia; não aceita envio arbitrário',async t=>{
  const f=await fixture(t);
  assert.equal((await f.req('/render',draft,null)).status,401);
  assert.equal((await f.req('/render',draft,'profile')).status,403);
  assert.equal((await f.req('/render',{...draft,rights:false})).status,400);
  assert.equal(f.renderCalls.length,0);
  const r=await f.req('/render',draft);assert.equal(r.status,201);
  const id=r.data.id;
  assert.equal((await f.req('/send',{id,destination:'private'},TWO)).status,404);
  assert.equal((await f.req('/send',{id,destination:'private',groupId:GROUP})).status,400);
  assert.equal((await f.req('/send',{id,destination:'group',groupId:'999@g.us'})).status,403);
  const result=await f.req('/send',{id,destination:'private'});assert.equal(result.status,200);
  assert.equal(f.sent[0].jid,ONE);
  assert.equal((await f.req('/send',{id,destination:'private'})).status,409);
  assert.equal(f.sent.length,1);assert.deepEqual(f.recorded,[[ONE,null]]);
});
test('Studio não contorna assinatura dos grupos e protege contra repetição de envio incerto',async t=>{
  const limited=await fixture(t,{plan:'limited',sendError:true});
  const result=await limited.req('/render',draft),id=result.data.id;
  assert.equal((await limited.req('/send',{id,destination:'group',groupId:GROUP})).status,403);
  assert.equal((await limited.req('/send',{id,destination:'private'})).status,502);
  assert.equal((await limited.req('/send',{id,destination:'private'})).status,409);
  assert.equal(limited.sent.length,1);
});
test('Studio envia apenas depois de autorização atual e impede solicitações simultâneas duplicadas',async t=>{
  const f=await fixture(t);
  const id=(await f.req('/render',draft)).data.id;
  const results=await Promise.all([f.req('/send',{id,destination:'group',groupId:GROUP}),f.req('/send',{id,destination:'group',groupId:GROUP})]);
  assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
  assert.equal(f.sent.length,1);assert.equal(f.sent[0].jid,GROUP);
});
test('prévia tem dono, expiração e descarte por identificador',()=>{
  let clock=0;const store=createPreviewStore({now:()=>clock,ttl:1000});
  const entry=store.create(ONE,{sticker:Buffer.from('preview')});
  assert.equal(store.get(entry.id,TWO),null);
  clock=1001;assert.equal(store.get(entry.id,ONE),null);
  const next=store.create(ONE,{sticker:Buffer.from('preview')});
  assert.equal(store.cancel(next.id,TWO),false);assert.equal(store.cancel(next.id,ONE),true);assert.equal(store.get(next.id,ONE),null);
});

test('Studio respeita bloqueio da conta e de alias verificado',async t=>{
 for(const options of [{blocked:true},{aliasBlocked:true}]){
  const f=await fixture(t,options),id=(await f.req('/render',draft)).data.id;
  assert.equal((await f.req('/send',{id,destination:'private'})).status,403);assert.equal(f.sent.length,0);
 }
});
