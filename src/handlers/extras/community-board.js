'use strict';
const {communityBoard}=require('../../services/tico-community-board');
const {resolveVerifiedUserContext}=require('../../services/tico-user-identity-context');
const {GroupPanelError,validGroupId}=require('../../services/tico-group-panel-access');
const {formatarCartaoTicoOrnamentado}=require('../../services/tico-messages/formatting');
const status={published:'Publicado','awaiting-threshold':'Aguardando reações','awaiting-consent':'Sem autorização',open:'Aberta',accepted:'Aceita',declined:'Recusada'};
const reasonLabels={spam:'Spam',harassment:'Assédio',privacy:'Privacidade',inappropriate:'Inadequado',other:'Outro'};
const help=(kind,P)=>kind==='mural'?[
 'Destaques: reaja com ⭐ ou 🌟 a uma mensagem de texto.',
 'Só aparece após o autor autorizar e atingir o limite do grupo.',
 P+'destaque publicar confirmar — respondendo à própria mensagem',
 P+'sugestaogrupo criar confirmar <ideia>',
 P+'mural denunciar <código> <spam/harassment/privacy/inappropriate/other>',
 'Admin: '+P+'mural configurar destaques on/off',
 'Admin: '+P+'mural configurar sugestoes on/off',
 'Admin: '+P+'mural configurar limiar 3',
 'Admin: '+P+'mural revisar',
 ]:kind==='highlight'?[
 'Reaja com ⭐ ou 🌟 para indicar mensagens. Sua reação conta uma vez.',
 'Responda à sua própria mensagem recente: '+P+'destaque publicar confirmar',
 P+'destaque retirar <código> — também no privado',
 P+'destaque listar [página]',
 ]:[
 'Sugestões visíveis aos membros deste grupo, não são chamados de suporte ao Tico.',
 P+'sugestaogrupo criar confirmar <ideia>',
 P+'sugestaogrupo votar <código>',
 P+'sugestaogrupo desvotar <código>',
 P+'sugestaogrupo retirar <código> — também no privado',
 P+'sugestaogrupo listar [página]',
 'Admin: '+P+'sugestaogrupo aceitar/recusar <código> [motivo]',
 ];
function listLines(data,kind,page,P){
 const all=kind==='highlight'?data.highlights:kind==='suggestion'?data.suggestions:[...data.highlights,...data.suggestions];
 const pages=Math.max(1,Math.ceil(all.length/5)),pg=Math.min(pages,Math.max(1,Number(page)||1));
 const lines=['Destaques: '+(data.config.highlights?(data.ephemeral?'indisponíveis em mensagens temporárias':'⭐ '+data.config.threshold+' reações'):'desativados'),'Sugestões: '+(data.config.suggestions?'ativas':'desativadas')];
 if(!all.length)lines.push('Nenhum item disponível.','Use '+P+(kind==='highlight'?'destaque':kind==='suggestion'?'sugestaogrupo':'mural')+' ajuda.');
 for(const item of all.slice((pg-1)*5,pg*5)){
   lines.push('','*'+item.code+'* · '+(item.hidden?'Em revisão':status[item.status]||item.status),item.owner+(item.mine?' (você)':''),item.text||'Mensagem não publicada.',item.votes+' '+(item.kind==='highlight'?'reações':'votos'));
   if(item.decision)lines.push('Decisão: '+item.decision);
   if(item.reports)lines.push('Denúncias: '+item.reports+' · '+(item.reportReasons||[]).map(r=>reasonLabels[r]||r).join(', '));
 }
 if(pages>1)lines.push('Página '+pg+'/'+pages+' · Use listar '+(pg<pages?pg+1:1));
 return lines;
}
async function handleBoard(sock,msg,jid,sender,kind,args,P,{service=communityBoard,identity=resolveVerifiedUserContext}={}){
 const title=kind==='highlight'?'⭐ DESTAQUES':kind==='suggestion'?'💡 SUGESTÕES DO GRUPO':'📌 MURAL DO GRUPO';
 const reply=lines=>sock.sendMessage(jid,{text:formatarCartaoTicoOrnamentado(title,lines)},{quoted:msg});
 const parts=String(args||'').trim().split(/\s+/u),sub=(parts.shift()||'listar').toLowerCase(),code=(parts[0]||'').toLowerCase();
 if(sub==='ajuda')return reply(help(kind,P));
 try{
   const p=await identity(sender);
   if(!validGroupId(jid)){
     if(sub==='retirar'&&kind!=='mural'){await service.withdrawOwn(p,kind,code);return reply(['Autorização retirada. O conteúdo não ficará mais disponível no mural.']);}
     return reply(['O mural funciona nos grupos. Você pode retirar a autorização de um item próprio aqui no privado.',...help(kind,P)]);
   }
   if(sub==='listar'||sub==='revisar'){
     const data=await service.list(sock,jid,p,{review:sub==='revisar'});
     if(sub==='revisar'&&!data.canConfigure)throw new GroupPanelError(403,'Apenas administradores podem revisar denúncias.');
     return reply(listLines(data,kind,parts[0],P));
   }
   if(kind==='mural'&&sub==='configurar'){
     const [field,value]=parts,opts={};
     if(field==='limiar')opts.threshold=Number(value);
     else if(['destaques','sugestoes'].includes(field)&&['on','off'].includes(value))opts[field==='destaques'?'highlights':'suggestions']=value==='on';
     else return reply(help(kind,P));
     const config=await service.configure(sock,jid,p,opts);return reply(['Configuração atualizada.','Destaques: '+(config.highlights?'ativos':'desativados')+' · Limiar: '+config.threshold,'Sugestões: '+(config.suggestions?'ativas':'desativadas'),'Desativar um recurso retira os conteúdos existentes.']);
   }
   if(kind==='highlight'&&sub==='publicar'){
     const item=await service.consent(sock,jid,p,msg,parts[0]==='confirmar');
     return reply(['Autorização registrada.','Código: '+item.code,item.visible?'Seu destaque foi publicado.':'Aguardando o limite de reações do grupo.','Retire quando quiser: '+P+'destaque retirar '+item.code]);
   }
   if(kind==='suggestion'&&sub==='criar'){
     const item=await service.suggestion(sock,jid,p,{text:parts.slice(1).join(' '),consent:parts[0]==='confirmar',requestId:msg.key?.id});
     return reply(['Sugestão compartilhada somente com este grupo.','Código: '+item.code,P+'sugestaogrupo votar '+item.code]);
   }
   const actions={votar:'vote',desvotar:'vote',denunciar:'report',retirar:'withdraw',aceitar:'accept',recusar:'decline',remover:'remove',restaurar:'restore'};
   if(!Object.hasOwn(actions,sub))return reply(help(kind,P));
   if(['votar','desvotar','aceitar','recusar'].includes(sub)&&kind!=='suggestion')return reply(help(kind,P));
   if(['remover','restaurar'].includes(sub)&&parts[1]!=='confirmar')throw new GroupPanelError(400,'Acrescente confirmar ao comando.');
   await service.action(sock,jid,p,code,{action:actions[sub],active:sub==='votar',requestId:msg.key?.id,reason:sub==='denunciar'?parts[1]:parts.slice(1).join(' ')||undefined});
   return reply([{votar:'Voto registrado.',desvotar:'Voto retirado.',denunciar:'Denúncia recebida para revisão.',retirar:'Autorização retirada. O conteúdo foi removido.',aceitar:'Sugestão aceita.',recusar:'Sugestão recusada.',remover:'Item removido.',restaurar:'Revisão encerrada; item restaurado conforme elegibilidade.'}[sub]]);
 }catch(e){if(!(e instanceof GroupPanelError))console.warn('[Mural]',e?.name||'Erro');return reply([e instanceof GroupPanelError?e.message:'Não foi possível concluir esta operação. Tente novamente.']);}
}
module.exports={handleBoard,listLines,help};
