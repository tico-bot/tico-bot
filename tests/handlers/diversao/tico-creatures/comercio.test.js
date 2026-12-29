'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { handleComercioCriatura } = require('../../../../src/handlers/diversao/tico-creatures/comercio');
const { juntarContinuacoesVisuais } = require('../../../helpers/texto-formatado');
const ctx = { ownerKey: '5511999999999@s.whatsapp.net', groupId: 'market@g.us' };
const offer = { code: 'ABCDEF123456', kind: 'SALE', state: 'OPEN', price: 200, expiresAt: new Date(), snapshot: { name: 'Faisca', species: 'Cendril', level: 1, rarity: 'Comum', form: 'Base' } };
function fixture(service, extra = {}) {
  const sent = [];
  return { sent, run: (command, args) => handleComercioCriatura({ sendMessage: async (_, payload) => sent.push(juntarContinuacoesVisuais(payload.text)) }, { key: { id: 'message' } }, ctx.groupId, command, args,
    { resolverContexto: async () => ctx, service, ...extra }) };
}
test('anuncio usa individuo consultado, preco e recibo da mensagem', async () => {
  let received;
  const f = fixture({ announce: async (context, args) => { received = [context, args]; return offer; } }, { queries: { consultarCriaturaPorIndice: async (owner, group, index) => { assert.deepEqual([owner, group, index], [ctx.ownerKey, ctx.groupId, 2]); return { criatura: { creatureId: 'individual' } }; } } });
  await f.run('anunciarcriatura', '2 200');
  assert.equal(received[1].creatureId, 'individual'); assert.equal(received[1].requestId, 'message'); assert.equal(received[1].price, 200);
  assert.match(f.sent[0], /OFERTA REGISTRADA/); assert.match(f.sent[0], /ABCDEF123456/);
});
test('mercado encaminha filtros e apresenta pagina compacta', async () => {
  let filters;
  const f = fixture({ list: async (_, options) => { filters = options; return { rows: [offer], page: 2, total: 6 }; } });
  await f.run('mercadocriaturas', 'cendril min=10 max=300 nivel=1 raridade=comum pagina=2');
  assert.deepEqual(filters, { mine: false, query: 'cendril', min: 10, max: 300, level: 1, rarity: 'comum', page: 2 });
  assert.match(f.sent[0], /Página 2 de 2/);
});
test('aceite e recusa nao podem ser usados para modalidade diferente', async () => {
  let mutations = 0;
  const f = fixture({ inspect: async () => offer, settle: async () => { mutations++; return offer; }, cancel: async () => { mutations++; return offer; } });
  for (const command of ['aceitartrocacriatura', 'aceitardoacaocriatura', 'recusartrocacriatura', 'recusardoacaocriatura']) await f.run(command, offer.code);
  assert.equal(mutations, 0);
  await f.run('comprarcriatura', offer.code); assert.equal(mutations, 1);
});
test('doacao sem destinatario verificado nao consulta colecao alheia nem cria convite', async () => {
  let calls = 0;
  const f = fixture({ announce: async () => { throw Error('must not create'); } }, { resolverMembro: async () => null, queries: { consultarCriaturaPorIndice: async () => { calls++; return { criatura: { creatureId: 'owned' } }; } } });
  await f.run('proportrocacriatura', '1 2'); assert.equal(calls, 1); assert.match(f.sent[0], /Mencione outro membro/);
});

test('anuncio rejeita notação científica e argumentos extras, sem publicar',async()=>{
 const f=fixture({announce:async()=>{throw Error('não publicar')}},{queries:{consultarCriaturaPorIndice:async()=>({criatura:{creatureId:'individual'}})}});
 await f.run('anunciarcriatura','1 1e3');await f.run('anunciarcriatura','1 200 extra');
 assert.ok(f.sent.every(s=>s.includes('preço inteiro')));
});
test('oferta de troca exibe snapshot do indivíduo pedido sem nova consulta alheia',async()=>{
 const swap={...offer,kind:'SWAP',requestedSnapshot:{name:'Brisa',species:'Lutrim',level:4,form:'Base'}};
 const f=fixture({inspect:async()=>swap});await f.run('ofertacriatura',swap.code);
 assert.match(f.sent[0],/Brisa/);assert.match(f.sent[0],/Lutrim/);
});
