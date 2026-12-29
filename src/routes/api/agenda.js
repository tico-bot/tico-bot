'use strict';
const express=require('express');
const {rateLimit,ipKeyGenerator}=require('express-rate-limit');
const {GroupPanelError}=require('../../services/tico-group-panel-access');
const {agendaIdentity,checkAgendaBlocked}=require('../../services/tico-scheduler/agenda-access');
const {dueDate}=require('../../services/tico-scheduler/agenda-time');
const {reminders}=require('../../services/tico-scheduler/agenda-reminders');
function createAgendaRouter({auth,Usuario,service=reminders,identity=agendaIdentity,blocked=checkAgendaBlocked}){
 const router=express.Router();
 const wrap=fn=>async(req,res,next)=>{try{await fn(req,res,next);}catch(error){if(res.headersSent)return;if(error instanceof GroupPanelError)return res.status(error.status).json({error:error.message});console.warn('[Agenda]',error?.code||error?.name);return res.status(503).json({error:'Agenda temporariamente indisponível.'});}};
 router.use((_req,res,next)=>{res.set('Cache-Control','private, no-store');next();},auth);
 router.use(wrap(async(req,res,next)=>{
   if(!req.user?.idWhatsApp||req.user.tokenType!==undefined)return res.status(403).json({error:'Entre com sua conta para acessar a agenda.'});
   const account=await Usuario.findOne({idWhatsApp:req.user.idWhatsApp}).select('idWhatsApp banido username passwordHash tokenVersion').lean();
   if(!account||account.banido||!account.username||!account.passwordHash||Number(account.tokenVersion||0)!==Number(req.user.tokenVersion||0))return res.status(403).json({error:'Esta conta não possui acesso à agenda.'});
   req.agendaPerson=await identity(account.idWhatsApp);next();
 }));
 router.use(rateLimit({windowMs:60000,limit:60,keyGenerator:req=>req.agendaPerson?.id||ipKeyGenerator(req.ip||'0.0.0.0'),standardHeaders:'draft-7',legacyHeaders:false,message:{error:'Muitas consultas. Aguarde um minuto.'}}));
 router.get('/reminders',wrap(async(req,res)=>res.json({items:await service.list(req.agendaPerson,req.agendaPerson.id,{history:req.query.history==='1'}),timeZone:'America/Sao_Paulo',limit:10})));
 router.post('/reminders',wrap(async(req,res)=>{
   const body=req.body||{};
   if(body.consent!==true||Object.keys(body).some(k=>!['text','when','frequency','count','requestId','consent'].includes(k)))throw new GroupPanelError(400,'Autorize o envio do lembrete ao seu próprio WhatsApp.');
   await blocked(req.agendaPerson);
   const item=await service.create({person:req.agendaPerson,chat:req.agendaPerson.id,text:body.text,when:dueDate(body.when,new Date()),frequency:body.frequency,count:body.count,requestId:body.requestId});
   res.status(201).json({item});
 }));
 router.patch('/reminders/:id',wrap(async(req,res)=>{
   if(req.body?.consent!==true||Object.keys(req.body).some(k=>!['when','consent'].includes(k)))throw new GroupPanelError(400,'Confirme o novo horário.');
   await blocked(req.agendaPerson);await service.reschedule(req.agendaPerson,req.agendaPerson.id,req.params.id,dueDate(req.body.when,new Date()));res.json({ok:true});
 }));
 router.delete('/reminders/:id',wrap(async(req,res)=>{await service.cancel(req.agendaPerson,req.agendaPerson.id,req.params.id);res.json({ok:true});}));
 return router;
}
module.exports={createAgendaRouter};
