'use strict';
const {reminders}=require('../../services/tico-scheduler/agenda-reminders');
const {agendaIdentity,authorizeAgendaGroup,checkAgendaBlocked}=require('../../services/tico-scheduler/agenda-access');
const {parseDuracao,formatWhen,MIN,DAY,dueDate}=require('../../services/tico-scheduler/agenda-time');
const {GroupPanelError,validGroupId}=require('../../services/tico-group-panel-access');
const {formatarCartaoTicoOrnamentado}=require('../../services/tico-messages/formatting');
const {formatarDuracao}=require('../../utils/tempo');
const text=(sock,msg,jid,titulo,linhas)=>sock.sendMessage(jid,{text:formatarCartaoTicoOrnamentado(titulo,linhas)},{quoted:msg});
async function handleLembrete(sock,msg,jid,senderJid,args,P){
 try{
   const person=await agendaIdentity(senderJid),group=validGroupId(jid);
   const parts=String(args||'').trim().split(/\s+/u).filter(Boolean),sub=(parts.shift()||'').toLowerCase();
   if(!sub||['lista','listar'].includes(sub)){
     if(group)await authorizeAgendaGroup(sock,jid,person,{full:false});
     const rows=await reminders.list(person,jid);
     const lines=rows.length?rows.map(r=>'• #'+r.code+' · '+formatWhen(new Date(r.when))+' — '+r.text):['Nenhum lembrete pendente nesta conversa.'];
     lines.push('',P+'lembrete 30m <texto>',P+'lembrete cancelar <código>');
     return text(sock,msg,jid,'⏰ SEUS LEMBRETES',lines);
   }
   if(['cancelar','cancela','remover','apagar'].includes(sub)){
     if(group)await authorizeAgendaGroup(sock,jid,person,{full:false});
     const rows=await reminders.list(person,jid),code=parts[0]||'',matched=rows.filter(r=>r.code===code||r.id===code);
     const item=matched.length===1?matched[0]:/^\d{1,2}$/.test(code)?rows[Number(code)-1]:null;
     if(!item)throw new GroupPanelError(404,'Informe um código listado nesta conversa.');
     await reminders.cancel(person,jid,item.id);return text(sock,msg,jid,'✅ LEMBRETE CANCELADO',['#'+item.code]);
   }
   if(group)await authorizeAgendaGroup(sock,jid,person,{admin:true,send:true});
   await checkAgendaBlocked(person);
   let when,body;
   if(sub==='em'){const joined=parts.join(' '),[date,...rest]=joined.split('|');when=dueDate(date.trim(),new Date());body=rest.join('|').trim();}
   else{const ms=parseDuracao(sub);if(!Number.isFinite(ms)||ms<MIN||ms>30*DAY)throw new GroupPanelError(400,'Use '+P+'lembrete 30m <texto> (de 1 minuto a 30 dias).');when=new Date(Date.now()+ms);body=parts.join(' ');}
   const result=await reminders.create({person,chat:jid,text:body,when,requestId:msg?.key?.id||require('node:crypto').randomUUID()});
   return text(sock,msg,jid,'⏰ LEMBRETE AGENDADO',['Código: '+result.code,formatWhen(new Date(result.when))+' (Brasília)',result.text,group?'Aviso nesta comunidade.':'Aviso apenas no seu privado.']);
 }catch(error){return text(sock,msg,jid,'⚠️ LEMBRETES',[error instanceof GroupPanelError?error.message:'Não foi possível consultar ou agendar o lembrete. Tente novamente.']);}
}
async function entregarLembretesVencidos(sock,opts){return reminders.processDue(sock,opts);}
module.exports={handleLembrete,entregarLembretesVencidos};
