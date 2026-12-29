'use strict';
const express=require('express');
const {rateLimit,ipKeyGenerator}=require('express-rate-limit');
const {GroupPanelError}=require('../../services/tico-group-panel-access');
const {resolveVerifiedUserContext}=require('../../services/tico-user-identity-context');
const {achievements}=require('../../services/tico-achievement-service');
const {seasons}=require('../../services/tico-season-service');
function createProgressRouter({auth,Usuario,getBotSock,achievementService=achievements,seasonService=seasons,identity=resolveVerifiedUserContext}){
 const router=express.Router();
 const wrap=fn=>async(req,res,next)=>{try{await fn(req,res,next);}catch(error){if(res.headersSent)return;if(error instanceof GroupPanelError)return res.status(error.status).json({error:error.message});console.warn('[Progresso]',error?.code||error?.name);return res.status(503).json({error:'Progresso temporariamente indisponível.'});}};
 router.use((_req,res,next)=>{res.set('Cache-Control','private, no-store');next();},auth);
 router.use(wrap(async(req,res,next)=>{
   if(!req.user?.idWhatsApp||req.user.tokenType!==undefined)return res.status(403).json({error:'Entre com sua conta para consultar o progresso.'});
   const account=await Usuario.findOne({idWhatsApp:req.user.idWhatsApp}).select('idWhatsApp banido username passwordHash tokenVersion').lean();
   if(!account||account.banido||!account.username||!account.passwordHash||Number(account.tokenVersion||0)!==Number(req.user.tokenVersion||0))return res.status(403).json({error:'Esta conta não possui acesso.'});
   req.progressPerson=await identity(account.idWhatsApp);next();
 }));
 router.use(rateLimit({windowMs:60000,limit:60,standardHeaders:'draft-7',legacyHeaders:false,keyGenerator:req=>req.progressPerson?.id||ipKeyGenerator(req.ip||'0.0.0.0'),message:{error:'Muitas consultas. Aguarde um minuto.'}}));
 router.get('/',wrap(async(req,res)=>res.json(await achievementService.evaluate(req.progressPerson))));
 router.post('/check-in',wrap(async(req,res)=>res.json(await achievementService.checkIn(req.progressPerson))));
 router.put('/title',wrap(async(req,res)=>{
   if(!req.body||!Object.hasOwn(req.body,'id')||Object.keys(req.body).some(k=>!['id'].includes(k)))throw new GroupPanelError(400,'Título inválido.');
   res.json({title:await achievementService.equip(req.progressPerson,req.body.id)});
 }));
 router.get('/seasons',wrap(async(req,res)=>res.json({mine:await seasonService.mine(req.progressPerson),...(await seasonService.available(getBotSock(),req.progressPerson))})));
 router.get('/seasons/:id',wrap(async(req,res)=>res.json(await seasonService.viewOwn(getBotSock(),req.progressPerson,req.params.id))));
 router.post('/seasons/:id/join',wrap(async(req,res)=>res.json(await seasonService.joinOwn(getBotSock(),req.progressPerson,req.params.id,req.body?.consent))));
 router.delete('/seasons/:id/join',wrap(async(req,res)=>res.json(await seasonService.leaveOwn(req.progressPerson,req.params.id))));
 return router;
}
module.exports={createProgressRouter};
