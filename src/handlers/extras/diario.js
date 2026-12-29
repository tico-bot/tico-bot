'use strict';
const {achievements,CONQUISTAS}=require('../../services/tico-achievement-service');
const {resolveVerifiedUserContext}=require('../../services/tico-user-identity-context');
const {formatarCartaoTicoOrnamentado}=require('../../services/tico-messages/formatting');
const {GroupPanelError}=require('../../services/tico-group-panel-access');
const send=(sock,msg,jid,title,lines)=>sock.sendMessage(jid,{text:formatarCartaoTicoOrnamentado(title,lines)},{quoted:msg});
const personFor=msg=>resolveVerifiedUserContext(msg?.key?.participant||msg?.key?.remoteJid);
function errorText(error){return error instanceof GroupPanelError?error.message:'Não foi possível consultar suas conquistas. Tente novamente.';}
async function handleDiario(sock,msg,jid){
 try{const result=await achievements.checkIn(await personFor(msg));
   return send(sock,msg,jid,'📅 DIÁRIO DO TICO',[result.claimed?'Presença registrada!':'Você já registrou presença hoje.','🔥 Sequência: '+result.streak.current+' dia(s)','🏅 Recorde: '+result.streak.best+' dia(s)','Presenças: '+result.streak.totalClaims,'Sem prêmio em Prata ou XP.',...result.achievements.filter(x=>result.newIds.includes(x.id)).map(x=>'🏆 Nova conquista: '+x.name)]);
 }catch(e){return send(sock,msg,jid,'⚠️ DIÁRIO',[errorText(e)]);}
}
async function handleConquistas(sock,msg,jid,args=''){
 try{const result=await achievements.evaluate(await personFor(msg));
   const page=Math.max(1,Math.min(3,Number.parseInt(args,10)||1)),size=7,items=result.achievements.slice((page-1)*size,page*size);
   return send(sock,msg,jid,'🏆 SUAS CONQUISTAS',['Desbloqueadas: '+result.unlocked+'/'+result.total,'Título: '+(result.title?.name||'Nenhum'),...items.map(x=>(x.unlocked?'✅ ':'🔒 ')+x.emoji+' '+x.name+' · '+x.progress+'/'+x.target), 'Página '+page+' de '+Math.ceil(result.total/size),'Use /conquistas <página> e /titulos.']);
 }catch(e){return send(sock,msg,jid,'⚠️ CONQUISTAS',[errorText(e)]);}
}
async function handleTitulo(sock,msg,jid,args=''){
 try{
   const person=await personFor(msg),[action,id]=String(args||'').trim().split(/\s+/u);
   if(action==='equipar'&&id){const title=await achievements.equip(person,id);return send(sock,msg,jid,'🏅 TÍTULO EQUIPADO',[title.emoji+' '+title.name,'Título cosmético; não concede vantagens.']);}
   if(['remover','limpar','off'].includes(action)){await achievements.equip(person,null);return send(sock,msg,jid,'✅ TÍTULO RETIRADO',['O perfil não exibirá um título equipado.']);}
   const result=await achievements.evaluate(person),items=result.achievements.filter(x=>x.unlocked);
   return send(sock,msg,jid,'🏅 SEUS TÍTULOS',['Equipado: '+(result.title?.name||'Nenhum'),...(items.length?items.map(x=>x.emoji+' '+x.title+' · '+x.id):['Desbloqueie conquistas para equipar títulos.']),'/titulo equipar <código>','/titulo remover']);
 }catch(e){return send(sock,msg,jid,'⚠️ TÍTULOS',[errorText(e)]);}
}
module.exports={handleDiario,handleConquistas,handleTitulo,CONQUISTAS};
