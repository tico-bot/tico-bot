'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawn,execFileSync}=require('node:child_process'),{once}=require('node:events'),{randomUUID}=require('node:crypto');
const mongoose=require('mongoose'),express=require('express'),sharp=require('sharp');
const Pack=require('../../src/models/StickerPack'),Action=require('../../src/models/media/StickerGalleryAction');
const {createStickerGallery,personalScope,prepareMedia,mediaDto}=require('../../src/services/tico-media/sticker-gallery');
const {createStickerGalleryRouter,createAdminStickerGalleryRouter}=require('../../src/routes/api/sticker-gallery');
const {createStudioRouter}=require('../../src/routes/api/studio');
const {GroupPanelError}=require('../../src/services/tico-group-panel-access');
const {addTicoStickerMetadata}=require('../../src/services/tico-media/sticker-metadata');
const {assertGalleryModerator}=require('../../src/services/tico-media/sticker-access');
const ONE='5511000000011@s.whatsapp.net',TWO='5511000000012@s.whatsapp.net',GROUP='123456@g.us',OTHER='123457@g.us';
const executable=process.env.TICO_TEST_MONGOD||'C:/Program Files/MongoDB/Server/9.0/bin/mongod.exe';
async function image(color){return sharp({create:{width:120,height:120,channels:4,background:color}}).webp().toBuffer();}
test('galeria remove EXIF e deduplica o mesmo visual com metadados diferentes',async()=>{
  const png=await image('#228833'),tagged=await addTicoStickerMetadata(png,{creatorName:'Teste privado'});
  const a=await prepareMedia(png),b=await prepareMedia(tagged);
  assert.equal(a.hash,b.hash);assert.equal(a.webp.includes(Buffer.from('Teste privado')),false);assert.equal(b.webp.includes(Buffer.from('Teste privado')),false);
  await assert.rejects(prepareMedia(Buffer.from('fake')),/WebP/);
});
test('galeria guarda animação de 25 segundos respeitando o limite de quadros e bytes',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tico-gallery-long-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const f=path.join(dir,'animated.webp');
 execFileSync(require('ffmpeg-static'),['-y','-f','lavfi','-i','testsrc=size=384x384:rate=10:duration=25','-c:v','libwebp','-quality','12','-loop','0',f],{stdio:'ignore'});
 const result=await prepareMedia(fs.readFileSync(f));assert.equal(result.animada,true);assert.equal(result.duracao,25);assert.ok(result.webp.length<1_000_000);assert.equal((await sharp(result.webp,{animated:true}).metadata()).pages,250);
});
test('moderação exige proprietário configurado ou alias verificado',async()=>{
  await assertGalleryModerator({admin:{idWhatsApp:ONE}},{configured:ONE});
  await assert.rejects(assertGalleryModerator({admin:{idWhatsApp:TWO}},{configured:ONE}),/exclusivo/);
  await assertGalleryModerator({admin:{idWhatsApp:'123456789012345@lid'}},{configured:'',fallback:ONE,resolveAliases:async(ids,o)=>{assert.equal(o.verifiedOnly,true);return [...ids,ONE];}});
});
test('Galeria e Studio no MongoDB isolado: privacidade, som, cotas, revisão, referências e API', {skip:!fs.existsSync(executable),timeout:90000},async t=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'tico-gallery-it-'));
 const probe=net.createServer().listen(0,'127.0.0.1');await once(probe,'listening');const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
 const mongo=spawn(executable,['--dbpath',folder,'--bind_ip','127.0.0.1','--port',String(port)],{windowsHide:true,stdio:'ignore'});
 let server;
 t.after(async()=>{if(server){server.closeAllConnections();server.close();}await mongoose.disconnect();if(mongo.exitCode===null){const exited=once(mongo,'exit');mongo.kill();await exited;}fs.rmSync(folder,{recursive:true,force:true,maxRetries:4});});
 await mongoose.connect('mongodb://127.0.0.1:'+port+'/isolated_gallery',{serverSelectionTimeoutMS:15000});
 const gallery=createStickerGallery(),a=await image('#334455'),b=await image('#558822'),c=await image('#2266aa');
 const dir=folder+'-media';fs.mkdirSync(dir);t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const audioPath=path.join(dir,'test.ogg');execFileSync(require('ffmpeg-static'),['-y','-f','lavfi','-i','sine=frequency=440:duration=1','-c:a','libopus',audioPath],{stdio:'ignore'});
 const audio=fs.readFileSync(audioPath);
 const personal=personalScope(ONE),other=personalScope(TWO);
 const {id:privateId}=await gallery.save({scope:personal,name:'privado',category:'reacao',sticker:a,audio,duration:1,owner:ONE,author:'alice'});
 const {id:otherId}=await gallery.save({scope:other,name:'privado-bob',sticker:b,owner:TWO,author:'bob'});
 const {id:groupId}=await gallery.save({scope:GROUP,name:'grupo',sticker:c,owner:ONE});
 const Usuario={findOne({idWhatsApp}){return {select(){return this;},lean:async()=>({idWhatsApp,username:idWhatsApp===ONE?'alice':'bob',passwordHash:'mock',tokenVersion:1})};}};
 const auth=(req,res,next)=>{const id=req.headers.authorization;if(![ONE,TWO,'profile'].includes(id))return res.sendStatus(401);req.user={idWhatsApp:id==='profile'?ONE:id,tokenVersion:1,...(id==='profile'?{tokenType:'profile'}:{})};next();};
 const adminAuth=(req,res,next)=>{if(req.headers.authorization!=='admin')return res.sendStatus(401);req.admin={idWhatsApp:ONE};next();};
 const groupAccess={authorize:async(owner,jid,cap)=>{if(owner!==ONE||jid!==GROUP)throw new GroupPanelError(403,'Sem acesso.');const participant={id:ONE,admin:'admin'};return {jid,participant,metadata:{participants:[participant]},botAdmin:true};}};
 const sent=[],sock={user:{id:'bot'},sendMessage:async(jid,payload)=>{sent.push({jid,payload});return {key:{id:'test'}};}};
 const app=express();app.use('/gallery',createStickerGalleryRouter({auth,Usuario,getBotSock:()=>sock,gallery,groupAccess,getPlan:async()=>'full',checkSend:async()=>{},recordSticker:()=>{}}));
 app.use('/admin/stickers',createAdminStickerGalleryRouter({adminAuth,gallery,checkModerator:async()=>{}}));
 app.use('/studio',createStudioRouter({auth,Usuario,getBotSock:()=>sock,gallery,groupAccess,getPlan:async()=>'full',render:async()=>({sticker:c,audio:{buffer:audio,mimetype:'audio/ogg; codecs=opus'},duration:1,animated:false,mode:'sa15'})}));
 server=app.listen(0,'127.0.0.1');await once(server,'listening');
 async function api(url,{owner=ONE,method='GET',body,status=200}={}){
   const response=await fetch('http://127.0.0.1:'+server.address().port+url,{method,headers:{Authorization:owner,'Content-Type':'application/json'},...(body!==undefined?{body:JSON.stringify(body)}:{})});
   const data=await response.json().catch(()=>null);assert.equal(response.status,status,url+': '+JSON.stringify(data).slice(0,100));return data;
 }
 await t.test('acervo privado e grupo isolados; deduplica e não expõe identificadores',async()=>{
   await api('/gallery',{owner:'profile',status:403});await api('/gallery/'+privateId+'/media',{owner:TWO,status:404});
   await api('/gallery/'+otherId+'/media',{status:404});await api('/gallery/'+groupId+'/media',{status:404});
   await api('/gallery?tab=group&groupId='+GROUP,{owner:TWO,status:403});await api('/gallery?tab=group&groupId='+OTHER,{status:403});
   const result=await api('/gallery?tab=mine');assert.equal(result.items.length,1);assert.equal(result.items[0].id,privateId);assert.equal(JSON.stringify(result).includes(ONE),false);
   const media=await api('/gallery/'+privateId+'/media');assert.equal(media.audio.base64,audio.toString('base64'));assert.equal((await api('/gallery/'+privateId+'/media?visual=1')).audio,null);
   await assert.rejects(gallery.save({scope:personal,name:'duplicado',sticker:a,audio,duration:1}),/já está salva/);
   await api('/gallery/'+otherId,{method:'DELETE',status:404});
 });
 await t.test('coleções e etiquetas respeitam escopo e som não implica animação',async()=>{
   const organize=(ids,collection,extra={})=>api('/gallery/collection',{method:'PUT',body:{ids,collection},...extra});
   await organize([privateId,otherId],'teste',{status:404});
   await organize([privateId,privateId],'teste',{status:400});
   await organize([privateId],'pessoal');
   await api('/gallery/collection',{method:'PUT',owner:TWO,body:{ids:[groupId],collection:'grupo',groupId:GROUP},status:403});
   await api('/gallery/collection',{method:'PUT',body:{ids:[groupId],collection:'grupo',groupId:GROUP}});
   assert.equal((await api('/gallery?tab=group&groupId='+GROUP+'&collection=grupo')).total,1);
   const patch=tags=>({method:'PATCH',body:{name:'privado',category:'reacao',tags}});
   await api('/gallery/'+privateId,{...patch(Array(6).fill('oi')),status:400});
   await api('/gallery/'+privateId,patch(['Bom','bom','dia']));
   const list=await api('/gallery?collection=pessoal&type=static&sound=yes&q=dia');
   assert.deepEqual(list.collections,['pessoal']);assert.deepEqual(list.items[0].tags,['bom','dia']);
   assert.equal((await api('/gallery?type=animated')).total,0);
   assert.equal((await api('/gallery?collection=pessoal',{owner:TWO})).total,0);
   assert.equal((await Pack.countDocuments({idGrupo:personal})),1);
 });
 await t.test('publicação explícita, revisão, favorito por referência e denúncia',async()=>{
   await api('/gallery/'+privateId+'/publish',{method:'POST',body:{enabled:true},status:400});
   await api('/gallery/'+privateId+'/publish',{method:'POST',body:{enabled:true,rights:true}});
   assert.equal((await api('/gallery?tab=public',{owner:TWO})).total,0);
   await api('/admin/stickers',{owner:TWO,status:401});
   const queue=await api('/admin/stickers',{owner:'admin'});assert.equal(queue.items[0].id,privateId);assert.equal(queue.items[0].visibility,'pending');
   const row=queue.items[0];
   await api('/admin/stickers/'+privateId+'/review',{owner:'admin',method:'POST',body:{decision:'published',expected:'pending',revision:'2000-01-01'},status:409});
   await api('/admin/stickers/'+privateId+'/review',{owner:'admin',method:'POST',body:{decision:'published',expected:'pending',revision:row.updatedAt}});
   assert.equal((await api('/gallery?tab=public',{owner:TWO})).total,1);
   await api('/gallery/'+privateId+'/favorite',{owner:TWO,method:'PUT',body:{enabled:true}});
   await api('/gallery/'+privateId+'/favorite',{owner:TWO,method:'PUT',body:{enabled:true}});
   assert.equal(await Action.countDocuments({owner:TWO,kind:'favorite'}),1);assert.equal((await api('/gallery?tab=favorites',{owner:TWO})).total,1);
   assert.equal((await api('/gallery?tab=favorites&q='+otherId,{owner:TWO})).total,0);
   await api('/gallery/'+privateId+'/report',{owner:TWO,method:'POST',body:{reason:'privacy'}});
   await api('/gallery/'+privateId+'/media',{owner:TWO,status:404});assert.equal((await api('/gallery?tab=favorites',{owner:TWO})).total,0);
   assert.equal((await api('/admin/stickers',{owner:'admin'})).items[0].visibility,'reported');
   await gallery.withdrawAccount(ONE);assert.equal((await Pack.findById(privateId)).visibilidade,'private');
 });
 await t.test('adiciona prévia do Studio à galeria, mantém som e confirma o destino',async()=>{
   const preview=await api('/studio/render',{method:'POST',body:{visual:null,mode:'silent',soundSource:'none',appearance:{text:'Tico'},rights:true},status:201});
   await api('/studio/save',{owner:TWO,method:'POST',body:{id:preview.id,scope:'personal',name:'furtado',rights:true},status:404});
   const saved=await api('/studio/save',{method:'POST',body:{id:preview.id,scope:'personal',name:'studio',category:'novas',rights:true},status:201});
   const item=await Pack.findById(saved.id);assert.deepEqual(Buffer.from(item.audio),audio);
   const requestId=randomUUID();
   await api('/gallery/'+saved.id+'/send',{method:'POST',body:{requestId}});
   await api('/gallery/'+saved.id+'/send',{method:'POST',body:{requestId},status:409});
   assert.equal(sent.length,1);assert.equal(sent[0].jid,ONE);assert.ok(sent[0].payload.sound);assert.equal((await Pack.findById(saved.id)).usos,1);
   await api('/gallery/'+groupId+'/send',{method:'POST',body:{requestId:randomUUID()},status:404});
   await api('/gallery/'+groupId+'/send',{method:'POST',body:{requestId:randomUUID(),groupId:GROUP}});
   assert.equal(sent.at(-1).jid,GROUP);
   await api('/gallery/'+privateId,{method:'DELETE'});assert.equal(await Action.countDocuments({sticker:privateId}),0);
 });
 await t.test('slots protegem cota contra concorrência sem migrar documentos legados',async()=>{
   await Pack.collection.insertMany(Array.from({length:29},(_,i)=>({idGrupo:OTHER,nome:'legado-'+i,webp:a})));
   const outcomes=await Promise.allSettled([gallery.save({scope:OTHER,name:'novo-a',sticker:a}),gallery.save({scope:OTHER,name:'novo-b',sticker:b})]);
   assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);
   assert.equal(await Pack.countDocuments({idGrupo:OTHER}),30);
 });
});
