'use strict';
const { criarComercio } = require('../../../utils/games/tico-creatures/comercio');
const { resolverContextoExplorador, criarConsultas } = require('./consultas');
const { resolverMembroCriatura, extrairMencoesCriatura } = require('../../../utils/games/tico-creatures/contexto');
const { formatarCartaoCriatura, formatarFeedbackCriatura, textoSeguro } = require('./mensagens');
const { formatarSaldo } = require('../../../utils/carteira');
const { PAGE_SIZE } = require('../../../config/tico-creatures/comercio');
const messages = {
  FEATURE_DISABLED: 'O comércio de criaturas ainda não está habilitado neste grupo.',
  TRANSACTION_UNAVAILABLE: 'O banco precisa oferecer transações. Nenhuma transferência foi concluída.',
  CREATURE_RESERVED: 'A criatura está reservada ou mudou de proprietário.',
  CREATURE_BUSY: 'Conclua o treino, batalha ou expedição antes de negociar.',
  REWARD_PENDING: 'Resgate a recompensa pendente da batalha antes de negociar.',
  INVALID_PRICE: 'Informe um preço inteiro entre 1 e 1.000.000 Prata.',
  INVALID_REQUEST: 'Confira os parâmetros no !menucriaturas comercio.',
  INVALID_FILTER: 'Confira os filtros e a página informados.',
  INVALID_RECIPIENT: 'Mencione outro membro verificado do mesmo grupo.',
  IDENTITY_UNVERIFIED: 'Não foi possível confirmar a identidade e participação no grupo.',
  CREATURE_NOT_FOUND: 'Criatura não encontrada na coleção indicada.',
  OFFER_NOT_FOUND: 'Oferta não encontrada neste grupo ou indisponível para você.',
  OFFER_UNAVAILABLE: 'A oferta já foi encerrada ou expirou.',
  OFFER_CHANGED:'Os dados de uma criatura mudaram após o anúncio. Cancele e crie uma nova oferta para confirmar as condições atuais.',
  NOT_RECIPIENT: 'Somente o destinatário pode aceitar este convite.',
  SELF_TRANSFER: 'Você não pode negociar consigo mesmo.',
  OFFER_LIMIT: 'Você já possui cinco ofertas ativas.',
  REQUEST_CONFLICT: 'Esta mensagem já foi usada para outra oferta.',
  AMBIGUOUS_WALLET: 'Há carteiras equivalentes ambíguas. A compra foi bloqueada.',
  WALLET_NOT_FOUND: 'Uma das pessoas não possui carteira de Prata neste grupo.',
  INVALID_BALANCE: 'A carteira precisa de conferência antes de concluir esta compra.',
  GOLD_INSUFICIENTE: 'Saldo insuficiente.',
};
const stateNames = { OPEN: 'Disponível', SETTLED: 'Concluída', CANCELLED: 'Cancelada', DECLINED: 'Recusada', EXPIRED: 'Expirada' };
async function handleComercioCriatura(sock, msg, jid, command, argument = '', dependencies = {}) {
  const send = text => sock.sendMessage(jid, { text }, { quoted: msg });
  try {
    const ctx = await (dependencies.resolverContexto || resolverContextoExplorador)(msg, jid, dependencies.identityContext);
    if (!ctx) return send(formatarFeedbackCriatura(messages.IDENTITY_UNVERIFIED, 'erro'));
    const service = dependencies.service || criarComercio({ verifyMember: (id, group) => resolverMembroCriatura(id, sock, group) });
    const queries = dependencies.queries || criarConsultas();
    const args = String(argument).trim().split(/\s+/u).filter(Boolean);
    const creatureAt = async (ownerKey, index) => {
      if (!/^[1-9]\d{0,5}$/u.test(String(index))) throw Object.assign(Error(), { code: 'INVALID_REQUEST' });
      const creature = (await queries.consultarCriaturaPorIndice(ownerKey, ctx.groupId, Number(index))).criatura;
      if (!creature) throw Object.assign(Error(), { code: 'CREATURE_NOT_FOUND' });
      return creature;
    };
    const describe = offer => [
      '*' + textoSeguro(offer.snapshot.name,35) + '* · ' + textoSeguro(offer.snapshot.species,35),
      'Nível ' + offer.snapshot.level + ' · ' + textoSeguro(offer.snapshot.rarity,20) + ' · Forma ' + textoSeguro(offer.snapshot.form,25),
      (offer.kind === 'SALE' ? formatarSaldo(offer.price) : offer.kind === 'SWAP' ? 'Troca consentida' : 'Doação consentida'),
      'Código: *' + offer.code + '* · ' + stateNames[offer.state],
      'Validade: ' + new Date(offer.expiresAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }),
      ...(offer.changed?['⚠️ Dados alterados. Crie uma nova oferta.']:[]),
    ];
    if (['mercadocriaturas', 'meusanuncioscriatura'].includes(command)) {
      const options = { mine: command === 'meusanuncioscriatura' };
      const text = [];
      for (const arg of args) {
        const match = /^(pagina|min|max|nivel|raridade)=(.+)$/u.exec(arg);
        if (!match) text.push(arg);
        else if (match[1] === 'raridade') options.rarity = match[2];
        else options[{ pagina: 'page', min: 'min', max: 'max', nivel: 'level' }[match[1]]] = Number(match[2]);
      }
      options.query = text.join(' ');
      const result = await service.list(ctx, options);
      const lines = result.rows.flatMap(offer => [...describe(offer), '']);
      if (!lines.length) lines.push('Nenhuma oferta encontrada.');
      lines.push('Página ' + result.page + ' de ' + Math.max(1, Math.ceil(result.total / PAGE_SIZE)),
        '!ofertacriatura <código> · Detalhes', '!menucriaturas comercio · Ajuda');
      return send(formatarCartaoCriatura('🏷️ MERCADO DE CRIATURAS', lines));
    }
    if (command === 'ofertacriatura') {
      if(args.length!==1)throw Object.assign(Error(),{code:'INVALID_REQUEST'});
      const offer = await service.inspect(ctx, (args[0] || '').toUpperCase());
      const lines = describe(offer);
      if (offer.kind === 'SWAP') {
        const requested=offer.requestedSnapshot;
        lines.push('Em troca de: '+(requested?textoSeguro(requested.name,35)+' · '+textoSeguro(requested.species,35)+' · nível '+requested.level+' · '+textoSeguro(requested.form,25):'Oferta precisa ser recriada'));
      }
      if(offer.state==='OPEN'){
        if(offer.ownerKey===ctx.ownerKey)lines.push('!cancelaranunciocriatura '+offer.code+' · Cancelar oferta');
        else if(offer.kind==='SALE'&&!offer.changed)lines.push('!comprarcriatura '+offer.code+' · Comprar');
        else if(offer.recipientKey===ctx.ownerKey){
          if(!offer.changed)lines.push((offer.kind==='GIFT'?'!aceitardoacaocriatura ':'!aceitartrocacriatura ')+offer.code+' · Aceitar');
          lines.push((offer.kind==='GIFT'?'!recusardoacaocriatura ':'!recusartrocacriatura ')+offer.code+' · Recusar');
        }
      }
      return send(formatarCartaoCriatura('📋 OFERTA DE CRIATURA', lines));
    }
    if (['anunciarcriatura','doarcriatura','proportrocacriatura'].includes(command)) {
      const creature = await creatureAt(ctx.ownerKey, args[0]);
      const kind = command === 'anunciarcriatura' ? 'SALE' : command === 'doarcriatura' ? 'GIFT' : 'SWAP';
      if(kind==='SALE'&&(args.length!==2||!/^\d{1,7}$/u.test(args[1]||'')))throw Object.assign(Error(),{code:'INVALID_PRICE'});
      const mentions=kind==='SALE'?[]:extrairMencoesCriatura(msg);
      if(kind!=='SALE'&&mentions.length!==1)throw Object.assign(Error(),{code:'INVALID_RECIPIENT'});
      const numbers=args.filter(a=>!a.startsWith('@'));
      if(kind!=='SALE'&&numbers.length!==(kind==='SWAP'?2:1))throw Object.assign(Error(),{code:'INVALID_REQUEST'});
      const target = kind === 'SALE' ? null : await (dependencies.resolverMembro || resolverMembroCriatura)(mentions[0], sock, jid);
      if (kind !== 'SALE' && !target) throw Object.assign(Error(), { code: 'INVALID_RECIPIENT' });
      const requested = kind === 'SWAP' ? await creatureAt(target, numbers[1]) : null;
      const offer = await service.announce(ctx, { kind, creatureId: creature.creatureId, price: kind === 'SALE' ? Number(args[1]) : 0,
        recipientKey: target, requestedCreatureId: requested?.creatureId || null, requestId: String(msg.key?.id || '') });
      return send(formatarCartaoCriatura('🏷️ OFERTA REGISTRADA', [...describe(offer), '!ofertacriatura ' + offer.code]));
    }
    const code = (args[0] || '').toUpperCase();
    if (args.length !== 1 || !/^[A-F0-9]{12}$/u.test(code)) throw Object.assign(Error(), { code: 'INVALID_REQUEST' });
    const offer = await service.inspect(ctx, code);
    const declinedKind = { recusartrocacriatura: 'SWAP', recusardoacaocriatura: 'GIFT' }[command];
    if (declinedKind && offer.kind !== declinedKind) throw Object.assign(Error(), { code: 'INVALID_REQUEST' });
    const expected = { comprarcriatura: 'SALE', aceitardoacaocriatura: 'GIFT', aceitartrocacriatura: 'SWAP' }[command];
    if (expected && offer.kind !== expected) throw Object.assign(Error(), { code: 'INVALID_REQUEST' });
    const result = expected ? await service.settle(ctx, code) :
      await service.cancel(ctx, code, command.startsWith('recusar'));
    return send(formatarCartaoCriatura('📋 OFERTA ATUALIZADA', describe(result)));
  } catch (error) {
    return send(formatarFeedbackCriatura(messages[error.code] || 'Não foi possível concluir a operação. Consulte a oferta antes de tentar novamente.', 'erro'));
  }
}
module.exports = { handleComercioCriatura };
