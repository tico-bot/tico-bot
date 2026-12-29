'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),express=require('express'),crypto=require('node:crypto');
const legal=require('../../src/config/tico-legal'),register=require('../../src/routes/api/autenticacao');
const authInput=require('../../src/services/tico-security/auth-input');
process.env.OTP_SECRET='test-only-legal-secret-123456789';
const draftRelease={status:'draft',version:'test-draft',effectiveAt:null,documentSetHash:null};
const release={status:'active',version:'test-legal-1',effectiveAt:'2026-01-01T00:00:00Z',documentSetHash:'a'.repeat(64)};
const payload={version:release.version,documentSetHash:release.documentSetHash,termsAccepted:true,privacyAcknowledged:true};
const jid='5511000000000@s.whatsapp.net';
test('draft never emits a legal receipt; active acceptance is strict, versioned and server-dated',()=>{
 assert.equal(draftRelease.status,'draft');
 assert.deepEqual(legal.validateAcceptance(payload,'registration',draftRelease),{ok:true,receipt:null});
 for(const invalid of [null,[],{}, {...payload,termsAccepted:'true'}, {...payload,privacyAcknowledged:false}, {...payload,acceptedAt:'forged'}, {...payload,commercialAccepted:true}])assert.equal(legal.validateAcceptance(invalid,'registration',release).ok,false);
 assert.equal(legal.validateAcceptance({...payload,version:'old'},'registration',release).status,409);
 assert.equal(legal.validateAcceptance({...payload,documentSetHash:'b'.repeat(64)},'registration',release).status,409);
 const now=new Date('2026-12-28T00:00:00Z');const r=legal.validateAcceptance(payload,'registration',release,now).receipt;
 assert.equal(r.acceptedAt,now);assert.equal(r.documentSetHash,release.documentSetHash);assert.deepEqual(r.acceptedDocuments,['terms','community']);assert.deepEqual(r.acknowledgedDocuments,['privacy','cookies','safety']);
 assert.equal(legal.validateAcceptance(payload,'checkout',release).status,428);
 assert.ok(legal.validateAcceptance({...payload,commercialAccepted:true},'checkout',release).receipt.acceptedDocuments.includes('subscriptions'));
 assert.equal(legal.validateAcceptance(payload,'registration',{...release,effectiveAt:'invalid'}).status,503);
 assert.equal(legal.currentAccepted([r],release),true);
});
function fixture(t,active=release){
 let writes=0,otp=0,account={idWhatsApp:jid,telefone:'5511000000000',tokenVersion:0};
 const query=v=>({select(){return this},lean:async()=>v});
 const Usuario={
  async exists(){return null;},
  findOne(filter){return query(filter.idWhatsApp===jid?account:null);},
  findOneAndUpdate(filter,update){if(filter.idWhatsApp!==jid)return query(null);
   if(filter.legalAcceptances&&account.legalAcceptances?.some(r=>r.version===release.version))return query(null);
   writes++;Object.assign(account,update.$set||{});if(update.$push?.legalAcceptances)account.legalAcceptances=[...(account.legalAcceptances||[]),update.$push.legalAcceptances];return query(account);
  }
 };
 const OtpCadastro={async findOneAndUpdate(){otp++;return {_id:'otp-fixture'};},async updateOne(){}};
 const app=express();app.use(express.json());const router=express.Router();
 const auth=(req,res,next)=>{if(!req.headers.authorization)return res.sendStatus(401);req.user={idWhatsApp:req.headers.authorization==='other'?'other':jid,tokenVersion:0};if(['profile','admin'].includes(req.headers.authorization))req.user.tokenType=req.headers.authorization;next();};
 register(router,{crypto,Usuario,authInput,auth,rateLimit:()=>(_req,_res,next)=>next(),ipKeyGenerator:x=>x,
  bcrypt:{hash:async()=>'<fake-hash>'},OtpCadastro,parseNumeroWhatsApp:()=>account.telefone,
  encontrarUsuarioPorNumero:async()=>({usuario:account}),legalRelease:active});
 app.use('/api',router);
 const server=app.listen(0,'127.0.0.1');t.after(()=>{server.closeAllConnections();server.close()});
 const req=async(path,body,token)=>{if(!server.listening)await new Promise(r=>server.once('listening',r));const res=await fetch('http://127.0.0.1:'+server.address().port+'/api'+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(token?{Authorization:token}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:res.status,body:await res.json().catch(()=>null),cache:res.headers.get('cache-control')};};
 return {req,get writes(){return writes},get otp(){return otp},get account(){return account}};
}
const signup={idWhatsApp:jid,username:'test_user',email:'test@example.invalid',password:'strong-password-123',codigo:'123456'};
test('active registration does not consume OTP before acceptance and records receipt atomically with account',async t=>{
 const f=fixture(t);
 assert.equal((await f.req('/auth/cadastrar',signup)).status,428);
 assert.equal((await f.req('/auth/cadastrar',{...signup,legalAcceptance:{...payload,version:'old'}})).status,409);
 assert.equal(f.otp,0);assert.equal(f.writes,0);
 const response=await f.req('/auth/cadastrar',{...signup,legalAcceptance:payload});assert.equal(response.status,200);assert.equal(f.otp,1);assert.equal(f.writes,1);
 assert.equal(f.account.legalAcceptances[0].version,release.version);assert.equal(f.account.legalAcceptances[0].context,'registration');assert.equal(f.account.username,'test_user');
 const state=await f.req('/user/legal',null,'normal');assert.equal(state.status,200);assert.equal(state.body.accepted,true);assert.match(state.cache,/no-store/);
 assert.equal((await f.req('/user/legal',payload,'profile')).status,403);assert.equal((await f.req('/user/legal',payload,'admin')).status,403);assert.equal((await f.req('/user/legal',payload,'other')).status,403);
 assert.equal((await f.req('/user/legal',payload,'normal')).status,200);assert.equal(f.writes,1);
});
test('public manifest has no private data; review mode never fabricates an acceptance',async t=>{
 const f=fixture(t,draftRelease);const result=await f.req('/legal/documents');assert.equal(result.status,200);assert.equal(result.body.status,'draft');assert.match(result.cache,/no-store/);
 assert.equal((await f.req('/user/legal',payload,'normal')).status,409);assert.equal(f.writes,0);
 const created=await f.req('/auth/cadastrar',{...signup,legalAcceptance:payload});assert.equal(created.status,200);assert.equal(f.account.legalAcceptances,undefined);
});
test('an existing account can explicitly accept a new active release exactly once',async t=>{
 const f=fixture(t);Object.assign(f.account,{username:'old_user',passwordHash:'hash'});
 const before=await f.req('/user/legal',null,'normal');assert.equal(before.body.accepted,false);
 const [a,b]=await Promise.all([f.req('/user/legal',payload,'normal'),f.req('/user/legal',payload,'normal')]);
 assert.equal(a.status,200);assert.equal(b.status,200);assert.equal(f.writes,1);assert.equal(f.account.legalAcceptances.length,1);
 assert.equal(f.account.legalAcceptances[0].context,'account');
});