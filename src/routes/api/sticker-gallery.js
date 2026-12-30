'use strict';
const express=require('express');
const {rateLimit,ipKeyGenerator}=require('express-rate-limit');
const {GroupPanelError}=require('../../services/tico-group-panel-access');
const {LIMITS,personalScope,groupScope,createStickerGallery,deliverGallerySticker,mediaDto}=require('../../services/tico-media/sticker-gallery');
const {createStickerAccountAuth,stickerGroupAccess,authorizeStickerGroup,assertStickerSendAccess,assertGalleryModerator}=require('../../services/tico-media/sticker-access');
const {getGroupAccessStatus}=require('../../services/tico-group-access-policy');

function noStore(_req,res,next){res.set('Cache-Control','private, no-store');res.set('X-Content-Type-Options','nosniff');next();}
function wrap(fn){return async(req,res,next)=>{try{await fn(req,res,next);}catch(error){if(res.headersSent||res.destroyed)return;if(error instanceof GroupPanelError)return res.status(error.status).json({error:error.message});console.warn('[Galeria]',String(error.code||error.name||'error').slice(0,60));return res.status(503).json({error:'Não foi possível concluir agora. Tente novamente.'});}};}
function createStickerGalleryRouter({auth,Usuario,getBotSock,gallery=createStickerGallery(),groupAccess,getPlan=getGroupAccessStatus,deliver=deliverGallerySticker,checkSend=assertStickerSendAccess,recordSticker}){
  const router=express.Router(),access=groupAccess||stickerGroupAccess(getBotSock);
  const sends=new Map();
  router.use(noStore,auth,wrap(createStickerAccountAuth(Usuario)));
  router.use(rateLimit({windowMs:60000,limit:100,standardHeaders:'draft-7',legacyHeaders:false,keyGenerator:req=>req.studioOwner||ipKeyGenerator(req.ip||'0.0.0.0'),message:{error:'Muitas solicitações. Aguarde um minuto.'}}));
  router.use(express.json({limit:'8kb'}));
  async function group(req,raw,write=false,send=false){
    if(raw==null||raw==='')return null;
    return (await authorizeStickerGroup(access,req.studioOwner,raw,{write,send,getPlan})).jid;
  }
  router.get('/',wrap(async(req,res)=>{
    const {tab='mine',groupId,...query}=req.query,owner=req.studioOwner;
    let result;
    if(tab==='mine')result=await gallery.listScope(personalScope(owner),query,owner);
    else if(tab==='public')result=await gallery.listPublic(query,owner);
    else if(tab==='favorites')result=await gallery.listFavorites(query,owner);
    else if(tab==='group'){const jid=await group(req,groupId);if(!jid)throw new GroupPanelError(400,'Selecione um grupo.');result=await gallery.listScope(groupScope(jid),query,owner);}
    else throw new GroupPanelError(400,'Acervo inválido.');
    res.json({...result,limits:LIMITS});
  }));
  router.get('/:id/media',wrap(async(req,res)=>{
    const jid=await group(req,req.query.groupId);
    const item=await gallery.getVisible(req.params.id,req.studioOwner,jid,{media:true,visualOnly:req.query.visual==='1'});
    res.json(mediaDto(item));
  }));
  router.put('/collection',wrap(async(req,res)=>{
    const body=req.body||{};
    const jid=await group(req,body.groupId,true);
    res.json(await gallery.organize(jid?groupScope(jid):personalScope(req.studioOwner),body));
  }));
  router.patch('/:id',wrap(async(req,res)=>{
    const jid=await group(req,req.body.groupId,true);
    await gallery.edit(req.params.id,jid?groupScope(jid):personalScope(req.studioOwner),req.body);res.json({ok:true});
  }));
  router.delete('/:id',wrap(async(req,res)=>{
    const jid=await group(req,req.query.groupId,true);
    await gallery.remove(req.params.id,jid?groupScope(jid):personalScope(req.studioOwner));res.json({ok:true});
  }));
  router.put('/:id/favorite',wrap(async(req,res)=>{
    if(typeof req.body.enabled!=='boolean')throw new GroupPanelError(400,'Opção inválida.');
    await gallery.favorite(req.params.id,req.studioOwner,req.body.enabled);res.json({ok:true});
  }));
  router.post('/:id/publish',wrap(async(req,res)=>{
    if(typeof req.body.enabled!=='boolean')throw new GroupPanelError(400,'Opção inválida.');
    await gallery.publish(req.params.id,req.studioOwner,req.body.enabled,req.body.rights,req.studioAccount.username);res.json({ok:true});
  }));
  router.post('/:id/report',wrap(async(req,res)=>{await gallery.report(req.params.id,req.studioOwner,req.body.reason);res.json({ok:true});}));
  router.post('/:id/send',wrap(async(req,res)=>{
    const {groupId,requestId}=req.body||{};
    if(typeof requestId!=='string'||!/^[a-f0-9-]{36}$/u.test(requestId)||Object.keys(req.body).some(k=>!['requestId','groupId'].includes(k)))throw new GroupPanelError(400,'Envio inválido.');
    const owner=req.studioOwner,now=Date.now(),key=owner+':'+requestId;
    for(const [id,s] of sends)if(s.expiresAt<=now&&s.state!=='sending')sends.delete(id);
    if(sends.has(key))throw new GroupPanelError(409,'Este envio já foi solicitado. Confira o WhatsApp.');
    if(sends.size>=500||[...sends.values()].some(s=>s.owner===owner&&s.state==='sending'))throw new GroupPanelError(429,'Aguarde o envio anterior.');
    const jid=await group(req,groupId,false,true);
    const item=await gallery.getVisible(req.params.id,owner,jid,{media:true});
    // Figurinhas de grupo só são entregues ao mesmo grupo, não exportadas ao privado.
    if(jid&&item.idGrupo!==jid)throw new GroupPanelError(403,'Selecione uma figurinha deste grupo.');
    await checkSend(req,Usuario);
    const sock=getBotSock();if(!sock?.user||typeof sock.sendMessage!=='function')throw new GroupPanelError(503,'O Tico está desconectado.');
    if(sends.has(key)||[...sends.values()].some(s=>s.owner===owner&&s.state==='sending'))throw new GroupPanelError(409,'Envio já solicitado.');
    const state={owner,state:'sending',expiresAt:now+5*60_000};sends.set(key,state);
    try{
      const sent=await deliver(sock,jid||owner,item);
      if(!sent?.key?.id)throw new Error('UNCONFIRMED_SEND');
      state.state='sent';
      try{await gallery.recordUse(item);}catch{}
      try{await (recordSticker||require('../../utils/persistence').contarSticker)(owner,jid);}catch{}
      res.json({ok:true});
    }catch{state.state='uncertain';res.status(502).json({error:'Envio não confirmado. Confira o WhatsApp antes de tentar novamente.'});}
  }));
  return router;
}
function createAdminStickerGalleryRouter({adminAuth,gallery=createStickerGallery(),checkModerator=assertGalleryModerator}){
  const router=express.Router();router.use(noStore,adminAuth,wrap(async(req,_res,next)=>{await checkModerator(req);next();}),express.json({limit:'8kb'}));
  router.get('/',wrap(async(req,res)=>res.json(await gallery.listReview(req.query))));
  router.get('/:id/media',wrap(async(req,res)=>res.json(mediaDto(await gallery.reviewMedia(req.params.id)))));
  router.post('/:id/review',wrap(async(req,res)=>{
    await gallery.moderate(req.params.id,req.body.decision,req.body.expected,req.body.reason,req.body.revision);res.json({ok:true});
  }));
  return router;
}
module.exports={createStickerGalleryRouter,createAdminStickerGalleryRouter};
