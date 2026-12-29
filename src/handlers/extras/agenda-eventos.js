'use strict';
const {events}=require('../../services/tico-scheduler/agenda-events');
const {agendaIdentity,authorizeAgendaGroup}=require('../../services/tico-scheduler/agenda-access');
const {formatWhen}=require('../../services/tico-scheduler/agenda-time');
const {GroupPanelError,validGroupId}=require('../../services/tico-group-panel-access');
const {formatarCartaoTicoOrnamentado}=require('../../services/tico-messages/formatting');
const reply=(sock,msg,jid,title,lines)=>sock.sendMessage(jid,{text:formatarCartaoTicoOrnamentado(title,lines)},{quoted:msg});
function line(row){return '• '+row.code+' · '+row.title+' · '+formatWhen(new Date(row.startsAt))+' · '+row.yes+'/'+row.capacity+' confirmados'+(row.waiting?' · '+row.waiting+' na fila':'');}
async function handleEvento(sock,msg,jid,sender,args,P){
 if(!validGroupId(jid))return reply(sock,msg,jid,'📅 AGENDA',['Os eventos são organizados nos grupos.']);
 try{
   const person=await agendaIdentity(sender),parts=String(args||'').trim().split(/\s+/u),sub=(parts.shift()||'').toLowerCase(),rest=parts.join(' ');
   if(!sub||sub==='lista'){
     await authorizeAgendaGroup(sock,jid,person,{full:false});
     const rows=await events.list(jid,person);
     return reply(sock,msg,jid,'📅 AGENDA DO GRUPO',[...(rows.length?rows.map(line):['Nenhum evento futuro.']),'',P+'evento confirmar <código> [lembrete]',P+'evento sair <código>',P+'evento criar AAAA-MM-DD HH:mm | título']);
   }
   if(sub==='criar'){
     const [startsAt,title,description='',capacity='100',notice='0']=rest.split('|').map(x=>x.trim());
     const row=await events.create(sock,jid,person,{startsAt,title,description,capacity:Number(capacity),notifyMinutes:Number(notice),groupNoticeConsent:Number(notice)>0,requestId:msg.key.id});
     return reply(sock,msg,jid,'📅 EVENTO CRIADO',[line(row),P+'evento confirmar '+row.code+' [lembrete]']);
   }
   if(['confirmar','nao','não','sair'].includes(sub)){
     const row=await events.rsvp(sock,jid,person,parts[0],sub==='confirmar'?'yes':sub==='sair'?'withdraw':'no',sub==='confirmar'&&parts[1]==='lembrete');
     return reply(sock,msg,jid,'📅 PRESENÇA',[row.title,row.mine==='yes'?'Presença confirmada.':row.mine==='wait'?'Você entrou na fila de espera.':row.mine==='no'?'Ausência registrada.':'Sua resposta foi retirada.',...(row.notify?['Lembrete privado autorizado para esta ocorrência.']:[])]);
   }
   if(sub==='cancelar'){await events.cancel(sock,jid,person,parts[0]);return reply(sock,msg,jid,'✅ EVENTO CANCELADO',['A ocorrência e suas futuras repetições foram canceladas.']);}
   if(sub==='remarcar'){
     const [code,startsAt,confirm]=rest.split('|').map(x=>x.trim());
     if(confirm!=='confirmar')throw new GroupPanelError(400,'Use '+P+'evento remarcar <código> | AAAA-MM-DD HH:mm | confirmar. Isso redefine as presenças.');
     const old=await events.read(jid,code);
     const row=await events.edit(sock,jid,person,code,{title:old.title,description:old.description,startsAt,capacity:old.capacity,notifyMinutes:old.notifyMinutes,groupNoticeConsent:true,frequency:old.recurrence,count:old.remaining,revision:old.revision,resetConsent:true});
     return reply(sock,msg,jid,'📅 EVENTO REMARCADO',[line(row),'Solicite novamente a confirmação dos participantes.']);
   }
   throw new GroupPanelError(400,'Use '+P+'eventos para consultar a agenda.');
 }catch(error){return reply(sock,msg,jid,'⚠️ AGENDA',[error instanceof GroupPanelError?error.message:'Não foi possível concluir a operação. Tente novamente.']);}
}
module.exports={handleEvento};
