'use strict';
const {ITENS,ROTAS,LIMITE_COMPRA,LIMITE_ESTOQUE}=require('../../../config/tico-creatures/economia');
const {criarServicoEconomia}=require('../../../utils/games/tico-creatures/economia');
const {criarServicoExpedicoes}=require('../../../utils/games/tico-creatures/expedicoes');
const {resolverContextoExplorador,criarConsultas}=require('./consultas');
const {interpretarIndice}=require('./treino-regras');
const {obterAtivacaoGrupo}=require('../../../utils/games/tico-creatures/ativacao');
const {formatarCartaoCriatura,formatarFeedbackCriatura,mensagemReservaPropriedade}=require('./mensagens');
const {formatarSaldo}=require('../../../utils/carteira');
const {formatarDuracao}=require('../../../utils/tempo');
const {logError}=require('../../../utils/logging');
const isEnabled=groupId=>obterAtivacaoGrupo('economy',groupId);
const careEnabled=groupId=>obterAtivacaoGrupo('progression',groupId);
const MENSAGENS=Object.freeze({
 FEATURE_DISABLED:'A economia de criaturas ainda não está habilitada neste grupo.',
 INVALID_REQUEST:'Mensagem sem identificação. Envie o comando novamente.',
 INVALID_ITEM:'Item ou quantidade inválidos. Consulte !lojacriatura.',
 GOLD_INSUFICIENTE:'Prata insuficiente. Nenhum item foi comprado.',
 AMBIGUOUS_WALLET:'Há mais de uma carteira vinculada à sua identidade. A compra foi bloqueada para preservar o saldo.',
 WALLET_NOT_FOUND:'Você não possui carteira de Prata neste grupo.',
 IDENTITY_CHANGED:'Identidade alterada. Tente novamente após atualizar sua sessão.',
 TRANSACTION_UNAVAILABLE:'A operação está temporariamente indisponível. Nenhum débito ou item foi aplicado.',
 INVENTORY_FULL:'O estoque atingiria o limite de 99 unidades. Libere espaço e tente novamente.',
 ITEM_INSUFFICIENT:'Você não possui esse item no inventário.',
 REQUEST_CONFLICT:'A mensagem já está associada a outra operação.',
 CREATURE_NOT_FOUND:'Essa criatura não pertence à sua coleção neste grupo.',
 INVALID_ACTION:'Item incompatível ou mensagem inválida.',
 NO_CHANGE:'Esse estado já está completo; o item foi preservado.',
 DAILY_LIMIT:'O limite diário já foi atingido.',
 COOLDOWN:'Aguarde antes de repetir esse cuidado; o item foi preservado.',
 LOW_ENERGY:'A criatura precisa descansar primeiro.',
 CONFLICT_RETRY:'Ocorreu uma alteração simultânea; tente novamente.',
 INVALID_ROUTE:'Rota ou criatura inválida. Consulte !expedicaocriatura rotas.',
 NOT_FOUND:'Expedição não encontrada neste grupo ou na sua coleção.',
 EMPTY:'Você não tem uma expedição pessoal ativa.',
 RECOVERY_PENDING:'A entrega está pendente. Repita o resgate pelo mesmo código; não haverá duplicação.',
 ALREADY_CLAIMED:'Os recursos dessa expedição já foram creditados.',
});
function criarHandlersEconomia({economia=criarServicoEconomia({isEnabled,careEnabled}),expedicoes=criarServicoExpedicoes({isEnabled}),resolverContexto=resolverContextoExplorador,consultas=criarConsultas()}={}){
 async function handleEconomiaCriatura(sock,msg,jid,command,arg='',dependencias={}){
  const responder=text=>sock.sendMessage(jid,{text},{quoted:msg});
  const feedback=r=>responder(formatarFeedbackCriatura((MENSAGENS[r.status]||'Não consegui concluir esta operação.')+(r.remainingMs?' '+formatarDuracao(r.remainingMs):''),'aviso'));
  const expCard=(expedition,status)=>{
    const remaining=Math.max(0,new Date(expedition.readyAt)-Date.now());
    const resumo={STARTED:'Expedição iniciada!',ACTIVE_EXISTS:'Já existe uma expedição ativa.',REPLAYED:'Esta expedição já foi iniciada.',NOT_READY:'A expedição ainda está em andamento.',CLAIMED:'Expedição concluída! Recursos entregues.'};
    const lines=[resumo[status]||'Estado da expedição',ROTAS[expedition.routeId]?.nome||expedition.routeId,'Recompensa: '+expedition.quantity+' × '+ITENS[expedition.itemId]?.nome+' e '+expedition.xp+' XP de criatura.',''];
    if(expedition.status!=='COMPLETED')lines.push(remaining>0?'Tempo restante: '+formatarDuracao(remaining):'Pronta para resgate.','!expedicaocriatura resgatar '+expedition.expeditionId);
    return responder(formatarCartaoCriatura('🧭 EXPEDIÇÃO PESSOAL',lines));
  };
  try{
    const ctx=await resolverContexto(msg,jid,dependencias.identityContext||null);if(!ctx)return feedback({status:'CREATURE_NOT_FOUND'});
    const args=String(arg||'').trim().toLowerCase().split(/\s+/u).filter(Boolean);const requestId=String(msg?.key?.id||'');
    if(command==='shop'||command==='inventory'){
      const result=await economia.consultar(ctx);if(result.status!=='OK')return feedback(result);
      const lines=Object.entries(ITENS).flatMap(([id,item])=>['✦ *'+item.nome+'* · '+(command==='shop'?formatarSaldo(item.preco):result.inventory[id]+'/'+LIMITE_ESTOQUE),'   '+item.descricao+(command==='shop'?' · !compraritemcriatura '+id+' 1':'')]);
      lines.push('','As esferas gratuitas do kit são usadas primeiro. O estoque comprado ou coletado não expira.','!kitcriatura · Kit gratuito','!expedicaocriatura rotas · Missões');
      return responder(formatarCartaoCriatura(command==='shop'?'🛍️ LOJA DE CRIATURAS':'🎒 INVENTÁRIO DE CRIATURAS',lines));
    }
    if(command==='buy'){
      const qty=args.length===1?1:Number(args[1]);
      if(args.length<1||args.length>2||!Object.hasOwn(ITENS,args[0])||(args.length===2&&!/^\d{1,2}$/u.test(args[1]))||!Number.isSafeInteger(qty)||qty<1||qty>LIMITE_COMPRA)return feedback({status:'INVALID_ITEM'});
      const r=await economia.comprarItem(ctx,{itemId:args[0],quantity:qty,requestId});
      if(r.status==='REPLAYED')return responder(formatarFeedbackCriatura('Esta compra já foi concluída. Nenhum novo débito foi feito.','info'));
      if(r.status!=='PURCHASED')return feedback(r);
      return responder(formatarCartaoCriatura('🛍️ COMPRA CONFIRMADA',[qty+' × '+ITENS[args[0]].nome,'Total: '+formatarSaldo(r.total),'Saldo: '+formatarSaldo(r.balance),'Estoque: '+r.inventory[args[0]],'!inventariocriatura']));
    }
    if(command==='use'){
      const index=interpretarIndice(args[1]);if(args.length!==2||!index||!Object.hasOwn(ITENS,args[0])||!ITENS[args[0]].care)return feedback({status:'INVALID_ITEM'});
      const creature=(await consultas.consultarCriaturaPorIndice(ctx.ownerKey,ctx.groupId,index)).criatura;if(!creature)return feedback({status:'CREATURE_NOT_FOUND'});
      const r=await economia.usarItem(ctx,{itemId:args[0],creatureId:creature.creatureId,requestId});
      if(r.status==='REPLAYED')return responder(formatarFeedbackCriatura('Este uso já foi processado. Nenhum item adicional foi consumido.','info'));
      if(r.status!=='USED')return feedback(r);
      return responder(formatarFeedbackCriatura(ITENS[args[0]].nome+' utilizado! Estoque: '+r.inventory[args[0]]+'. Consulte !cuidarcriatura '+index+'.','sucesso'));
    }
    if(command==='expedition'){
      const action=args[0]||'status';
      if(action==='rotas'&&args.length===1){
        const gate=await expedicoes.consultar(ctx);if(gate.status==='FEATURE_DISABLED')return feedback(gate);
        const lines=Object.values(ROTAS).flatMap(r=>['✦ *'+r.nome+'* · '+r.minutos+' min',r.quantidade+' × '+ITENS[r.itemId].nome+' · '+r.xp+' XP de criatura','!expedicaocriatura iniciar '+r.id+' <número>','']);
        return responder(formatarCartaoCriatura('🧭 ROTAS DE EXPEDIÇÃO',lines.concat(['Uma expedição pessoal por dia e grupo. Sem custo, sem perda de itens, sem Prata extra.','!criaturas · Escolher criatura','!expedicaocriatura status'])));
      }
      if(action==='iniciar'&&args.length===3){
        const index=interpretarIndice(args[2]);if(!index||!Object.hasOwn(ROTAS,args[1]))return feedback({status:'INVALID_ROUTE'});
        const creature=(await consultas.consultarCriaturaPorIndice(ctx.ownerKey,ctx.groupId,index)).criatura;if(!creature)return feedback({status:'CREATURE_NOT_FOUND'});
        const r=await expedicoes.iniciar(ctx,{routeId:args[1],creatureId:creature.creatureId,requestId});
        return r.expedition?expCard(r.expedition,r.status):feedback(r);
      }
      if(action==='resgatar'&&args.length===2){
        const r=await expedicoes.resgatar(ctx,args[1]);
        if(['CLAIMED','NOT_READY'].includes(r.status))return expCard(r.expedition,r.status);return feedback(r);
      }
      if(action==='status'&&args.length<=1){const r=await expedicoes.consultar(ctx);return r.expedition?expCard(r.expedition,r.status):feedback(r);}
      return feedback({status:'INVALID_ROUTE'});
    }
    return feedback({status:'INVALID_ITEM'});
  }catch(error){logError('TicoCriaturas.economia',error);return responder(formatarFeedbackCriatura(mensagemReservaPropriedade(error)||'Não consegui confirmar a ação. Consulte o inventário ou a expedição antes de tentar novamente.','erro'));}
 }
 return {handleEconomiaCriatura};
}
module.exports={criarHandlersEconomia,...criarHandlersEconomia()};
