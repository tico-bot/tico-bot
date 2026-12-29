'use strict';
const {seasons}=require('../../services/tico-season-service');
const {resolveVerifiedUserContext}=require('../../services/tico-user-identity-context');
const {GroupPanelError,validGroupId}=require('../../services/tico-group-panel-access');
const {formatarCartaoTicoOrnamentado}=require('../../services/tico-messages/formatting');
const {formatarDataHora}=require('../../utils/tempo');
const reply=(sock,msg,jid,title,lines)=>sock.sendMessage(jid,{text:formatarCartaoTicoOrnamentado(title,lines)},{quoted:msg});
const formatDate=value=>formatarDataHora(new Date(value),{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'});
async function handleTemporada(sock,msg,jid,sender,args,P){
 if(!validGroupId(jid))return reply(sock,msg,jid,'🏆 TEMPORADAS',['Temporadas são competições opcionais dos grupos. Consulte suas participações no site.']);
 try{
   const person=await resolveVerifiedUserContext(sender),parts=String(args||'').trim().split(/\s+/u),sub=(parts.shift()||'').toLowerCase(),rest=parts.join(' ');
   if(sub==='criar'){const [days,...names]=rest.split('|').map(x=>x.trim());const row=await seasons.start(sock,jid,person,{name:names.join('|'),duration:Number(days),requestId:msg.key.id,consent:true});return reply(sock,msg,jid,'🏆 TEMPORADA ABERTA',[row.name,'Código: '+row.code,'Termina em '+formatDate(row.endAt),P+'temporada entrar '+row.code+' — participação voluntária.']);}
   if(['entrar','sair','cancelar','ranking'].includes(sub)&&parts[0]&&!/^[a-f0-9]{8}$/iu.test(parts[0])&&!(sub==='cancelar'&&parts[0]==='confirmar'))throw new GroupPanelError(400,'Informe um código válido de temporada.');
   const view=await seasons.view(sock,jid,person,parts[0]&&/^[a-f0-9]{8}$/iu.test(parts[0])?parts[0]:null);
   if(sub==='entrar'&&view.season){await seasons.join(sock,jid,person,view.season.code,true);return reply(sock,msg,jid,'✅ PARTICIPAÇÃO CONFIRMADA',['Sua pontuação sazonal começa agora.','Até 10 pontos por dia; uma interação válida a cada janela de 30 min.','Use '+P+'temporada sair para retirar sua participação e pontos.']);}
   if(sub==='sair'&&view.season){await seasons.leave(jid,person,view.season.code);return reply(sock,msg,jid,'✅ PARTICIPAÇÃO RETIRADA',['Sua pontuação desta temporada foi removida.']);}
   if(sub==='cancelar'&&view.season){if(parts[1]!=='confirmar'&&!parts.includes('confirmar'))throw new GroupPanelError(400,'Use '+P+'temporada cancelar '+view.season.code+' confirmar (sem premiação).');await seasons.cancel(sock,jid,person,view.season.code);return reply(sock,msg,jid,'✅ TEMPORADA CANCELADA',['Nenhum novo título será concedido nesta temporada.']);}
   if(!view.season)return reply(sock,msg,jid,'🏆 TEMPORADAS',['Nenhuma temporada disponível.','Admin: '+P+'temporada criar 14 | Nome da temporada']);
   const row=view.season,lines=[row.name,'Código: '+row.code,'Termina em '+formatDate(row.endAt),row.status==='active'?'Temporada em andamento':row.status==='finished'?'Encerrada':'Aguardando encerramento'];
   if(view.mine.joined)lines.push('Seus pontos: '+view.mine.points+' · '+view.mine.days+' dias ativos');
   if(view.rank.length)lines.push('','📊 CLASSIFICAÇÃO',...view.rank.map(r=>r.rank+'. '+r.name+' · '+r.points+' pontos'));
   else lines.push('Nenhum ponto registrado.');
   if(view.highlights.length)lines.push('','⭐ ÚLTIMOS 7 DIAS',...view.highlights.map(r=>r.name+' · '+r.points+' pontos'));
   if(row.status==='active')lines.push('',P+'temporada entrar '+row.code,P+'temporada sair '+row.code);
   return reply(sock,msg,jid,'🏆 TEMPORADA DO GRUPO',lines);
 }catch(error){return reply(sock,msg,jid,'⚠️ TEMPORADA',[error instanceof GroupPanelError?error.message:'Não foi possível consultar a temporada. Tente novamente.']);}
}
module.exports={handleTemporada};
