'use strict';
const express=require('express');
const {rateLimit,ipKeyGenerator}=require('express-rate-limit');
const {randomUUID}=require('node:crypto');
const {MediaInputError}=require('../../services/tico-media/whatsapp-media');
const {STUDIO_VISUAL_LIMIT,STUDIO_AUDIO_LIMIT,STUDIO_PREVIEW_TTL_MS,STUDIO_MODES,parseStudioRequest,renderStudio}=require('../../services/tico-media/sticker-studio');
const {resolveIdentityAliases}=require('../../utils/identity');
const {createStickerAccountAuth,stickerGroupAccess,authorizeStickerGroup,assertStickerSendAccess}=require('../../services/tico-media/sticker-access');
const {createStickerGallery,personalScope,groupScope}=require('../../services/tico-media/sticker-gallery');
const {isBotNumberBlocked}=require('../../services/tico-security/bot-access-policy');
const {GroupPanelError}=require('../../services/tico-group-panel-access');
const {getGroupAccessStatus}=require('../../services/tico-group-access-policy');


function createPreviewStore({now=Date.now,ttl=STUDIO_PREVIEW_TTL_MS,capacity=24}={}){
  const entries=new Map();
  function drop(id){const entry=entries.get(id);if(entry){clearTimeout(entry.timer);entries.delete(id);}}
  function get(id,owner){const item=entries.get(id);if(!item||item.expiresAt<=now()){drop(id);return null;}return item.owner===owner?item:null;}
  function create(owner,result){
    for(const [id,item] of entries)if(item.expiresAt<=now())drop(id);
    for(const [id,item] of entries)if(item.owner===owner&&item.state!=='sending')drop(id);
    if(entries.size>=capacity)throw new GroupPanelError(429,'O estúdio está ocupado. Tente novamente em instantes.');
    const id=randomUUID(),expiresAt=now()+ttl;
    const item={owner,result,expiresAt,state:'ready',timer:setTimeout(()=>drop(id),ttl)};
    item.timer.unref?.();entries.set(id,item);
    return {...item,id};
  }
  function cancel(id,owner){const item=get(id,owner);if(!item||item.state==='sending')return false;drop(id);return true;}
  return {create,get,cancel};
}

function createStudioRouter({auth,Usuario,getBotSock,render=renderStudio,store=createPreviewStore(),groupAccess,getPlan=getGroupAccessStatus,sendSound,recordSticker,resolveAliases=resolveIdentityAliases,checkBotBlocked=isBotNumberBlocked,gallery=createStickerGallery()}){
  const router=express.Router();
  const access=groupAccess||stickerGroupAccess(getBotSock);
  const inflight=new Set();
  const run=fn=>async(req,res,next)=>{
    try{await fn(req,res,next);}
    catch(error){
      if(res.headersSent||res.destroyed)return;
      if(error instanceof MediaInputError)return res.status(400).json({error:error.message});
      if(error instanceof GroupPanelError)return res.status(error.status).json({error:error.message});
      if(error.code==='STICKER_TOO_LARGE')return res.status(422).json({error:'A figurinha excedeu 1 MB. Escolha um trecho menor.'});
      console.warn('[Studio] Operação indisponível:',String(error.code||error.name||'error').slice(0,60));
      return res.status(503).json({error:'Não foi possível concluir agora. Tente novamente em instantes.'});
    }
  };
  router.use((_req,res,next)=>{res.set('Cache-Control','private, no-store');res.set('X-Content-Type-Options','nosniff');next();});
  router.use(auth);
  router.use(run(createStickerAccountAuth(Usuario)));
  router.use(rateLimit({windowMs:60000,limit:20,standardHeaders:'draft-7',legacyHeaders:false,
    keyGenerator:req=>req.studioOwner||ipKeyGenerator(req.ip||'0.0.0.0'),message:{error:'Muitas solicitações. Aguarde um minuto.'}}));
  router.get('/config',(_req,res)=>res.json({modes:STUDIO_MODES,visualLimit:STUDIO_VISUAL_LIMIT,audioLimit:STUDIO_AUDIO_LIMIT,previewTtlMs:STUDIO_PREVIEW_TTL_MS}));
  // A entrada volumosa é parseada somente após autenticação e reserva limitada.
  router.post('/render',(req,res,next)=>{
    if(!req.is('application/json'))return res.status(415).json({error:'Formato de envio inválido.'});
    const owner=req.studioOwner;
    if(inflight.has(owner)||inflight.size>=2)return res.status(429).json({error:'Há conversões em andamento. Aguarde e tente novamente.'});
    inflight.add(owner);req.studioReserved=true;
    function release(){if(req.studioReserved){req.studioReserved=false;inflight.delete(owner);}}
    req.releaseStudio=release;
    res.once('close',()=>{if(!req.studioProcessing)release();});
    next();
  },express.json({limit:'18mb'}),run(async(req,res)=>{
    req.studioProcessing=true;
    const controller=new AbortController();
    res.once('close',()=>{if(!res.writableEnded)controller.abort();});
    try{
      const input=parseStudioRequest(req.body);
      const result=await render(input,{signal:controller.signal});
      if(res.destroyed||req.aborted)return;
      const entry=store.create(req.studioOwner,result);
      res.status(201).json({id:entry.id,expiresAt:entry.expiresAt,mode:result.mode,duration:result.duration,animated:result.animated,
        sticker:{base64:result.sticker.toString('base64'),bytes:result.sticker.length,mime:'image/webp'},
        audio:result.audio?{base64:result.audio.buffer.toString('base64'),mime:result.audio.mimetype}:null});
    }finally{req.studioProcessing=false;req.releaseStudio?.();}
  }));
  router.delete('/previews/:id',run(async(req,res)=>{
    if(!store.cancel(req.params.id,req.studioOwner))return res.status(404).json({error:'Prévia indisponível.'});
    res.json({ok:true});
  }));
  router.post('/save',express.json({limit:'8kb'}),run(async(req,res)=>{
    const body=req.body||{};
    if(typeof body.id!=='string'||!/^[0-9a-f-]{36}$/u.test(body.id)||body.rights!==true||!['personal','group'].includes(body.scope)||Object.keys(body).some(k=>!['id','name','category','scope','groupId','rights'].includes(k))||(body.scope==='personal'&&body.groupId!==undefined))throw new GroupPanelError(400,'Confirme que possui autorização para guardar a figurinha.');
    const item=store.get(body.id,req.studioOwner);if(!item||item.state==='sending'||item.state==='uncertain')throw new GroupPanelError(404,'Prévia indisponível. Gere novamente.');
    let scope=personalScope(req.studioOwner);
    if(body.scope==='group')scope=groupScope((await authorizeStickerGroup(access,req.studioOwner,body.groupId,{write:true,getPlan})).jid);
    if(store.get(body.id,req.studioOwner)!==item)throw new GroupPanelError(409,'A prévia expirou. Gere novamente.');
    const saved=await gallery.save({scope,name:body.name,category:body.category,sticker:item.result.sticker,audio:item.result.audio?.buffer,duration:item.result.duration,owner:req.studioOwner,author:body.scope==='personal'?req.studioAccount.username:null});
    res.status(201).json(saved);
  }));
  router.post('/send',express.json({limit:'8kb'}),run(async(req,res)=>{
    const body=req.body||{};
    if(typeof body.id!=='string'||!/^[0-9a-f-]{36}$/u.test(body.id)||!['private','group'].includes(body.destination)||Object.keys(body).some(k=>!['id','destination','groupId'].includes(k))||(body.destination==='private'&&body.groupId!==undefined))return res.status(400).json({error:'Destino inválido.'});
    const entry=store.get(body.id,req.studioOwner);
    if(!entry)return res.status(404).json({error:'Prévia expirada. Gere uma nova figurinha.'});
    if(entry.state!=='ready')return res.status(409).json({error:entry.state==='uncertain'?'O envio anterior não pôde ser confirmado. Confira o WhatsApp antes de gerar outra.':'Esta prévia já foi enviada ou está sendo enviada.'});
    let jid=req.studioOwner;
    const sock=getBotSock();
    if(!sock?.user||typeof sock.sendMessage!=='function')return res.status(503).json({error:'O Tico está desconectado. A prévia continua disponível.'});
    if(body.destination==='group')jid=(await authorizeStickerGroup(access,req.studioOwner,body.groupId,{send:true,getPlan})).jid;
    await assertStickerSendAccess(req,Usuario,{resolveAliases,checkBotBlocked});
    // Race: a autorização pode levar tempo. Revalide e reserve antes de enviar.
    if(store.get(body.id,req.studioOwner)!==entry||entry.state!=='ready')return res.status(409).json({error:'Prévia indisponível para novo envio.'});
    entry.state='sending';
    const creator=req.studioAccount.displayName||req.studioAccount.nome||req.studioAccount.username;
    try{
      let sent;
      if(entry.result.audio){
        const emit=sendSound||require('../../handlers/midia/audio-sticker').sendSoundSticker;
        sent=await emit(sock,null,jid,entry.result.sticker,entry.result.audio,null,undefined,creator);
      }else{
        const {createTicoStickerMessage}=require('../../services/tico-media/sticker-metadata');
        sent=await sock.sendMessage(jid,createTicoStickerMessage(entry.result.sticker,{creatorName:creator}));
      }
      if(!sent?.key?.id)throw new Error('UNCONFIRMED_SEND');
      entry.state='sent';
      try{(recordSticker||require('../../utils/persistence').contarSticker)(req.studioOwner,body.destination==='group'?jid:null);}catch{}
      res.json({ok:true});
    }catch{
      entry.state='uncertain';
      res.status(502).json({error:'Não foi possível confirmar o envio. Confira o WhatsApp; não repetiremos automaticamente.'});
    }
  }));
  return router;
}
module.exports={createStudioRouter,createPreviewStore};
