'use strict';
const {communityGames}=require('../../services/tico-community-games');
const {GAMES}=require('../../config/tico-community-games');
const {GroupPanelError,validGroupId}=require('../../services/tico-group-panel-access');
const {formatarCartaoTicoOrnamentado}=require('../../services/tico-messages/formatting');
const {compactarCabecalhoCartaoTico}=require('../../services/tico-messages/formatting');
const commandName=kind=>kind==='historia'?'historiacoletiva':kind;
function help(kind,P){
 const c=P+commandName(kind);
 return [c+' criar — abre partida',c+' entrar <código>',c+' iniciar <código>',c+' responder <código> <rodada> <resposta>',c+' avançar <código> <rodada> — quando todos responderem ou após o prazo',c+' sair <código>',c+' cancelar <código> confirmar','Sem apostar ou ganhar Prata.'];
}
function gameLines(kind,result,P){
 const c=P+commandName(kind),g=result.game,lines=result.message?[result.message]:[];
 if(!g)return [...lines,'Nenhuma partida disponível.',...help(kind,P)];
 if(g.kind!==kind)return [...lines,'Partida do grupo: '+GAMES[g.kind].title,'Use '+P+commandName(g.kind)+' para consultar.'];
 const status={lobby:'Aguardando participantes',playing:'Em andamento',finished:'Concluída',cancelled:'Cancelada',expired:'Expirada'};
 lines.push(status[g.status], 'Código: *'+g.code+'*','Participantes: '+g.count+' · Rodada '+g.round+'/'+g.total);
 if(g.status==='lobby'||g.status==='playing')lines.push('Tempo restante: '+g.remaining+' s');
 if(g.results.length)lines.push('',...g.results.slice(-3));
 if(g.status==='lobby')lines.push('',c+' entrar '+g.code,c+' iniciar '+g.code);
 if(g.status==='playing'){
  const syntax={stop:'animal | fruta | objeto',torneio:'A/B/C/D',historia:'1/2/3',cacapalavras:'PALAVRA linha coluna linha coluna',sudoku:'linha coluna número'};
  if(['stop','torneio','historia'].includes(kind))lines.push('Respostas: '+g.answeredCount+'/'+g.count);
  if(['stop','torneio'].includes(kind))lines.push('Envie sua resposta no privado do Tico.');
  lines.push('',...g.lines,'',c+' responder '+g.code+' '+g.round+' '+syntax[kind],c+' avançar '+g.code+' '+g.round);
 }
 if(g.status!=='lobby'&&g.rank.length)lines.push('','PLACAR',...g.rank.map(x=>x.rank+'. '+x.name+' · '+x.points+' pts'));
 if(g.status==='cancelled'||g.status==='finished'||g.status==='expired')lines.push('',c+' criar');
 return lines;
}
async function handleCommunityGame(sock,msg,jid,sender,kind,caption,P,{service=communityGames}={}){
 const reply=(lines,board)=>sock.sendMessage(jid,{text:compactarCabecalhoCartaoTico(formatarCartaoTicoOrnamentado('🎮 '+GAMES[kind].title.toUpperCase(),lines))+(board?'\n\n'+String.fromCharCode(96).repeat(3)+'\n'+board+'\n'+String.fromCharCode(96).repeat(3):'')},{quoted:msg});
 const group=validGroupId(jid)?jid:null;
 const parts=String(caption||'').trim().split(/\s+/u).slice(1);
 const action=(parts.shift()||'status').normalize('NFD').replace(/[\u0300-\u036f]/gu,'').toLowerCase();
 if(action==='ajuda')return reply(help(kind,P));
 if(!group&&(action!=='responder'||!['stop','torneio','historia'].includes(kind)))return reply(['Crie e consulte partidas em um grupo.']);
 const code=['status','criar'].includes(action)?undefined:(parts.shift()||'').toLowerCase();
 const round=['responder','avancar'].includes(action)?parts.shift():undefined;
 try{const result=await service.execute({sock,group,actor:sender,kind,action,code,round,input:parts.join(' '),requestId:msg.key?.id,eventTime:msg.messageTimestamp});return reply(group?gameLines(kind,result,P):[result.message||'Resposta registrada.','Consulte a rodada no grupo.'],group&&result.game?.kind===kind?result.game.board:null);}
 catch(e){if(!(e instanceof GroupPanelError))console.warn('[Jogos comunitários]',e?.name||'Erro');return reply([e instanceof GroupPanelError?e.message:'Não foi possível consultar a partida. Tente novamente.']);}
}
module.exports={handleCommunityGame,gameLines,help};
