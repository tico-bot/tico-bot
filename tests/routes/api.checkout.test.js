'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createCheckoutRouter } = require('../../src/routes/api/checkout');
const { createCheckoutService } = require('../../src/services/tico-billing/checkout');
const { createGroupPanelAccess } = require('../../src/services/tico-group-panel-access');
const { Payment } = require('../../src/models/billing/TicoBilling');
const { createPayment } = require('../../src/handlers/financeiro/cobranca/pagamento');
const { handleInviteMessage } = require('../../src/handlers/financeiro/cobranca/convites');
const { buildIdentity } = require('../../src/handlers/financeiro/cobranca/utilidades');
const { calculatePackagePrice } = require('../../src/services/tico-billing/renovacao');

const A = '5511000000001@s.whatsapp.net';
const L = '100000000001@lid';
const B = '5511000000002@s.whatsapp.net';
const BOT = '5511000000003@s.whatsapp.net';
const GA = '12345001@g.us';
const GB = '12345002@g.us';
const GC = '12345003@g.us';
const KEY = 'test-checkout-key-0001';
const K2 = 'test-checkout-key-0002';
const K3 = 'test-checkout-key-0003';
const invite = code => 'https://chat.whatsapp.com/' + code;

function valueMatch(value, expected) {
  if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
    if (Object.hasOwn(expected, '$in')) return Array.isArray(value)
      ? value.some(v => expected.$in.includes(v)) : expected.$in.includes(value);
  }
  return expected === null ? value == null : Array.isArray(value) ? value.includes(expected) : value === expected;
}
function matches(row, filter) {
  return Object.entries(filter).every(([key, expected]) => key === '$and'
    ? expected.every(q => matches(row, q)) : key === '$or'
      ? expected.some(q => matches(row, q)) : valueMatch(row[key], expected));
}
function query(value) {
  return { sort() { return this; }, select() { return this; }, skip(n) { if (Array.isArray(value)) value = value.slice(n); return this; },
    limit(n) { if (Array.isArray(value)) value = value.slice(0, n); return this; },
    lean: async () => value, then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) };
}
function fixture(legalRelease={status:'draft',version:'fixture-draft',effectiveAt:null,documentSetHash:null}) {
  const orders = [], subs = [], sends = [];
  const state = { disconnected: false, owned: [], notifyFail: false, noInvite: false, banned: false };
  const groups = {
    [GA]: { id: GA, subject: 'Grupo Alfa', participants: [{ id: A, admin: 'superadmin' }, { id: BOT, admin: 'admin' }] },
    [GB]: { id: GB, subject: 'Grupo Beta', participants: [{ id: B, admin: 'superadmin' }, { id: BOT, admin: 'admin' }, { id: A }] },
  };
  const links = { AlphaInvite01: GA, BetaInvite02: GB, ExternalInvite03: GC };
  const sock = {
    user: { id: BOT },
    async groupMetadata(id) { if (!groups[id]) throw Error('not participating'); return groups[id]; },
    async groupFetchAllParticipating() { return groups; },
    async groupInviteCode(id) { if (state.noInvite) throw Error('no invite permission'); return Object.keys(links).find(k => links[k] === id); },
    async groupGetInviteInfo(code) { if (!links[code]) throw Error('expired'); return { id: links[code], subject: groups[links[code]]?.subject || 'Grupo externo' }; },
    async groupAcceptInvite() { assert.fail('checkout must not join groups'); },
    async sendMessage(...args) { sends.push(args); if (state.notifyFail) throw Error('socket unavailable'); return {}; },
  };
  const active = ['awaiting_payment', 'pending_review', 'processing'];
  const models = {
    Payment: {
      async init() {},
      findOne: filter => query(orders.find(row => matches(row, filter)) || null),
      find: filter => query(orders.filter(row => matches(row, filter))),
      countDocuments: async filter => orders.filter(row => matches(row, filter)).length,
      async create(record) {
        if (orders.some(row => row.checkoutKey && row.checkoutKey === record.checkoutKey)
          || orders.some(row => row.checkoutScope && [record.checkoutScope].flat().some(scope => [row.checkoutScope].flat().includes(scope)) && active.includes(row.status))) {
          throw Object.assign(Error('duplicate'), { code: 11000 });
        }
        const row = { _id: String(orders.length + 1), fulfillmentStatus: 'not_required', createdAt: new Date(), updatedAt: new Date(), ...record };
        orders.push(row);
        return row;
      },
      async findOneAndUpdate(filter, update) {
        const row = orders.find(r => matches(r, filter));
        if (!row) return null;
        const target = update.$set.checkoutScope;
        if (target && orders.some(other => other !== row && [target].flat().some(scope => [other.checkoutScope].flat().includes(scope)) && active.includes(other.status))) {
          throw Object.assign(Error('duplicate scope'), { code: 11000, keyPattern: { checkoutScope: 1 } });
        }
        Object.assign(row, update.$set, { updatedAt: new Date() });
        return row;
      },
    },
    Subscription: { findOne: filter => query(subs.find(row => matches(row, filter)) || null), find: filter => query(subs.filter(row => matches(row, filter))) },
    InviteIntent: { findOneAndUpdate: async () => ({}), updateOne: async () => ({ matchedCount: 1 }) },
  };
  const getBotSock = () => state.disconnected ? null : sock;
  const service = createCheckoutService({
    models, getBotSock, legalRelease,
    resolveAliases: async ([id]) => id === A || id === L ? [A, L] : [id],
    access: createGroupPanelAccess({ getBotSock, loadConfig: async () => ({}) }),
    communityRuntime: { async listCommunitySubscriptionsForOwner() { return state.owned; } },
  });
  const Usuario = { findOne({ idWhatsApp }) { return query({ idWhatsApp, nome: 'Teste', username: 'teste', passwordHash: 'stub', tokenVersion: 1, banido: state.banned }); } };
  return { orders, subs, state, service, Usuario, getBotSock, sends, groups, models };
}
async function serve(t, f) {
  const app = express();
  app.use(express.json());
  const auth = (req, res, next) => {
    const token = req.headers.authorization;
    if (!token) return res.status(401).json({ error: 'Missing' });
    req.user = { idWhatsApp: token === 'other' ? B : token === 'lid' ? L : A, tokenVersion: 1 };
    if (token === 'profile' || token === 'admin') req.user.tokenType = token;
    next();
  };
  app.use('/api/checkout', createCheckoutRouter({ auth, accountAuth: (_req, _res, next) => next(), ...f }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return async (url, { method = 'GET', body, token = 'normal' } = {}) => {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = token;
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/checkout' + url, {
      method, headers, ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, data: await response.json().catch(() => null), cache: response.headers.get('cache-control') };
  };
}
const post = (body, token) => ({ method: 'POST', body, ...(token ? { token } : {}) });
const orderInput = extra => ({ plan: 'basic', months: 3, requestKey: KEY, ...extra });

test('authenticated checkout uses canonical prices and one order per retry across PN/LID; no approval even without socket', async t => {
  const f = fixture(); f.state.disconnected = true; const req = await serve(t, f);
  const pre = await req('/context');
  assert.equal(pre.status, 200); assert.deepEqual(pre.data, { groups: [], groupsAvailable: false, pendingOrders: [] });
  const first = await req('/orders', post(orderInput()));
  assert.equal(first.status, 201); assert.equal(first.cache, 'private, no-store');
  const { order } = first.data;
  assert.equal(order.amountCents, calculatePackagePrice(499, 3).amountCents);
  assert.equal(order.status, 'awaiting_payment'); assert.equal(order.canReportPaid, true);
  assert.ok(typeof order.pixKey === 'string' && order.pixKey.length > 0);
  assert.equal('ownerJid' in order, false); assert.equal('ownerAliases' in order, false);
  assert.equal('inviteCode' in order, false); assert.equal('checkoutKey' in order, false);
  assert.equal(f.orders.length, 1); assert.equal(f.sends.length, 0);
  const retry = await req('/orders', post(orderInput(), 'lid'));
  assert.equal(retry.status, 200); assert.equal(retry.data.order.requestId, order.requestId);
  assert.equal((await req('/orders', post(orderInput({ months: 6 })))).status, 409);
  assert.equal((await req('/orders', post(orderInput({ requestKey: K2 })))).status, 409);
  assert.equal((await req('/orders/' + order.requestId, { token: 'other' })).status, 404);
  assert.equal((await req('/context', { token: 'other' })).data.pendingOrders.length, 0);
  assert.equal((await req('/orders/' + order.requestId + '/report-paid', post({}, 'other'))).status, 404);
  const reported = await req('/orders/' + order.requestId + '/report-paid', post({}, 'lid'));
  assert.equal(reported.status, 200); assert.equal(reported.data.order.status, 'pending_review');
  assert.equal('pixKey' in reported.data.order, false);
  assert.equal(reported.data.order.canCancel, false);
  assert.equal(f.orders[0].status, 'pending_review');
  assert.ok(f.orders[0].paymentReportedAt instanceof Date);
  assert.equal((await req('/orders/' + order.requestId + '/report-paid', post({}))).status, 200);
  assert.equal((await req('/orders/' + order.requestId + '/cancel', post({}))).status, 409);
  assert.equal((await req('/orders/' + order.requestId + '/approve', post({}))).status, 404);
  assert.equal((await req('/context')).data.pendingOrders[0].requestId, order.requestId);
});

test('rejects profile/admin sessions, bans and client price/owner injection', async t => {
  const f = fixture(), req = await serve(t, f);
  for (const token of ['profile', 'admin']) {
    const result = await req('/context', { token });
    assert.equal(result.status, 403);
    assert.equal(result.data.code, 'ACCOUNT_REQUIRED');
  }
  assert.equal((await req('/context', { token: '' })).status, 401);
  for (const body of [orderInput({ amountCents: 1 }), orderInput({ ownerJid: B }),
    orderInput({ plan: 'transfer' }), orderInput({ months: 5 }), orderInput({ requestKey: 'short' }),
    orderInput({ inviteLink: 'https://evil.invalid/chat.whatsapp.com/AlphaInvite01' })]) {
    assert.equal((await req('/orders', post(body))).status, 400);
  }
  f.state.banned = true;
  assert.equal((await req('/orders', post(orderInput()))).status, 403);
  assert.equal(f.orders.length, 0);
});

test('group selection requires current administrator and validates matching invite without joining', async t => {
  const f = fixture(), req = await serve(t, f);
  const ctx = await req('/context');
  assert.equal(ctx.data.groupsAvailable, true);
  assert.deepEqual(ctx.data.groups, [{ id: GA, name: 'Grupo Alfa' }]);
  const denied = await req('/orders', post(orderInput({ groupId: GB })));
  assert.equal(denied.status, 403); assert.equal(denied.data.code, undefined);
  assert.equal((await req('/orders', post(orderInput({ inviteLink: invite('BetaInvite02') })))).status, 403);
  assert.equal((await req('/orders', post(orderInput({ groupId: GA, inviteLink: invite('BetaInvite02') })))).status, 400);
  f.state.noInvite = true;
  assert.equal((await req('/orders', post(orderInput({ groupId: GA })))).status, 409);
  f.state.noInvite = false;
  const result = await req('/orders', post(orderInput({ groupId: GA })));
  assert.equal(result.status, 201);
  assert.equal(result.data.order.groupId, GA);
  assert.equal(result.data.order.groupName, 'Grupo Alfa'); assert.equal(result.data.order.inviteLinked, true);
  assert.equal('inviteLink' in result.data.order, false);
  assert.equal(f.orders[0].inviteCode, 'AlphaInvite01');
  assert.equal(f.orders[0].status, 'awaiting_payment');
  const cancelled = await req('/orders/' + result.data.order.requestId + '/cancel', post({}));
  assert.equal(cancelled.data.order.status, 'cancelled'); assert.equal('pixKey' in cancelled.data.order, false);
  assert.equal((await req('/orders/' + result.data.order.requestId + '/cancel', post({}))).status, 200);
  assert.equal((await req('/orders/' + result.data.order.requestId + '/report-paid', post({}))).status, 409);
  f.groups[GA].participants[0].admin = null;
  assert.equal((await req('/orders', post(orderInput({ groupId: GA, requestKey: K2 })))).status, 403);
  assert.equal((await req('/orders', post(orderInput({ inviteLink: invite('ExternalInvite03'), requestKey: K2 })))).status, 201);
});

test('existing groups, pending legacy paid requests and other owners prevent duplicate Pix', async t => {
  const f = fixture(), req = await serve(t, f);
  f.subs.push({ groupId: GA, ownerJid: A });
  assert.deepEqual((await req('/context')).data.groups, []);
  assert.equal((await req('/orders', post(orderInput({ groupId: GA })))).status, 409);
  f.subs.length = 0;
  f.orders.push({ kind: 'new', plan: 'basic', ownerJid: A, ownerAliases: [A], status: 'approved',
    fulfillmentStatus: 'awaiting_invite', requestId: 'TK-AAAAAAAA', groupId: null, amountCents: 499 });
  assert.equal((await req('/orders', post(orderInput({ groupId: GA })))).status, 409);
  assert.equal((await req('/context')).data.pendingOrders[0].requestId, 'TK-AAAAAAAA');
  f.orders[0].fulfillmentStatus = 'completed'; f.orders[0].groupId = GB;
  assert.equal((await req('/orders', post(orderInput({ groupId: GA })))).status, 201);
  assert.equal((await req('/orders', post(orderInput({ groupId: GA, requestKey: K2 })))).status, 409);
});

test('simultaneous requests replay one order and competing request keys do not mint another', async t => {
  const f = fixture(); const req = await serve(t, f);
  const results = await Promise.all([
    req('/orders', post(orderInput())), req('/orders', post(orderInput(), 'lid')),
    req('/orders', post(orderInput({ requestKey: K2 }))),
  ]);
  assert.equal(f.orders.length, 1);
  assert.equal(results.filter(r => r.status === 201).length, 1);
  assert.equal(results.filter(r => r.status === 409).length + results.filter(r => r.status === 200).length, 2);
  for (const r of results.filter(r => r.status < 300)) assert.equal(r.data.order.requestId, f.orders[0].requestId);
  assert.ok(Payment.schema.indexes().some(([keys, opts]) => keys.checkoutKey && opts.unique && opts.sparse));
  assert.ok(Payment.schema.indexes().some(([keys, opts]) => keys.checkoutScope && opts.unique && opts.partialFilterExpression));
});

test('community order uses existing dedicated provisioning record, manual review and notification failure is safe', async t => {
  const f = fixture(), req = await serve(t, f);
  assert.equal((await req('/orders', post(orderInput({ plan: 'community', groupId: GA })))).status, 400);
  f.state.owned = [{ communityId: 'COM-00000000' }];
  assert.equal((await req('/orders', post(orderInput({ plan: 'community' })))).status, 409);
  f.state.owned = [];
  const created = await req('/orders', post(orderInput({ plan: 'community', months: 6 })));
  assert.equal(created.status, 201);
  assert.equal(created.data.order.amountCents, calculatePackagePrice(1190, 6).amountCents);
  assert.match(f.orders[0].communityId, /^COM-[A-F0-9]{8}$/);
  assert.equal(f.orders[0].kind, 'community');
  assert.equal('instanceId' in created.data.order, false);
  assert.equal(f.sends.length, 0);
  f.state.notifyFail = true;
  const id = created.data.order.requestId;
  const reported = await req('/orders/' + id + '/report-paid', post({}));
  assert.equal(reported.status, 200);
  assert.equal(reported.data.order.status, 'pending_review');
  assert.equal(f.sends.length, 1);
  assert.equal((await req('/orders/' + id + '/report-paid', post({}))).status, 200);
  assert.equal(f.sends.length, 1);
  assert.equal(f.orders[0].status, 'pending_review');
});

test('mounted API rejects unauthenticated checkout before accessing the database', async t => {
  const apiRouter = require('../../src/routes/api');
  const app = express(); app.use('/api', apiRouter);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/checkout/context');
  assert.equal(res.status, 401);
});

test('web and WhatsApp share the unresolved purchase guard; bound targets cannot be replaced', async t => {
  const f = fixture(), req = await serve(t, f);
  const created = await req('/orders', post(orderInput({ groupId: GA })));
  assert.equal(created.status, 201);
  const identity = buildIdentity(A, [L]);
  const second = await createPayment(f.getBotSock(), {}, A, identity, f.models, { kind: 'new', plan: 'basic', groupId: GA }, '/');
  assert.equal(second, false); assert.equal(f.orders.length, 1);
  const attached = await handleInviteMessage(f.getBotSock(), {}, A, invite('BetaInvite02'), identity, f.models, '/');
  assert.equal(attached, true);
  assert.equal(f.orders[0].groupId, GA); assert.equal(f.orders[0].inviteCode, 'AlphaInvite01');
});

test('blank and selected group purchases serialize per owner; conflict does not prevent two distinct group purchases', async t => {
  const f = fixture(), req = await serve(t, f);
  const results = await Promise.all([req('/orders', post(orderInput())), req('/orders', post(orderInput({ groupId: GA, requestKey: K2 })))]);
  assert.deepEqual(results.map(r => r.status).sort(), [201, 409]);
  const existing = results.find(r => r.status === 201).data.order;
  await req('/orders/' + existing.requestId + '/cancel', post({}));
  const candidates = await Promise.all([req('/orders', post(orderInput({ groupId: GA, requestKey: K3 }))), req('/orders', post(orderInput({ inviteLink: invite('ExternalInvite03'), requestKey: 'test-checkout-key-0004' })))]);
  assert.deepEqual(candidates.map(r => r.status), [201, 201]);
});

 test('subscription center lists owner subscriptions and paginated history, not unrelated accounts', async t => {
   const f = fixture(); const req = await serve(t, f);
   const expiry = new Date(Date.now()+86400000);
   f.subs.push({ groupId: GA, groupName: 'Alfa', ownerJid: A, plan: 'basic', amountCents: 499, status: 'active', expiresAt: expiry }, { groupId: GB, groupName: 'Beta', ownerJid: B, plan: 'support', amountCents: 699, status: 'active', expiresAt: expiry });
   f.state.owned = [{ communityId: 'COM-AB12CD34', instanceId: 'hidden', ownerJid: A, status: 'suspended', groups: [{ groupId: GC, groupName: 'Comunidade' }], amountCents: 1190, expiresAt: expiry }];
   const subs = await req('/subscriptions'); assert.equal(subs.status, 200); assert.ok(subs.data.communityAvailable); assert.deepEqual(subs.data.subscriptions.map(s=>s.id), [GA, 'COM-AB12CD34']);
   assert.equal(subs.data.subscriptions[0].canTransfer, true); assert.equal(subs.data.subscriptions[1].canRenew, false); assert.equal('instanceId' in subs.data.subscriptions[1], false);
   const renewal = await req('/renewals', post({ subscriptionId: GA, months: 2, requestKey: KEY })); assert.equal(renewal.status, 201); assert.equal(renewal.data.order.kind,'renewal'); assert.equal(renewal.data.order.amountCents,calculatePackagePrice(499,2).amountCents);
   assert.equal((await req('/renewals', post({ subscriptionId: GB, months: 2, requestKey: K2 }))).status,404);
   assert.equal((await req('/transfers', post({ subscriptionId: GA, inviteLink: invite('ExternalInvite03'), requestKey: K2 }))).status,409);
   const hist=await req('/history?page=1&limit=1&status=awaiting_payment'); assert.equal(hist.status,200);assert.equal(hist.data.total,1);assert.equal(hist.data.orders[0].requestId,renewal.data.order.requestId);
   assert.equal((await req('/history',{token:'other'})).data.total,0);
   const reported=await req('/orders/'+renewal.data.order.requestId+'/report-paid',post({}));assert.equal(reported.data.order.status,'pending_review');assert.equal('pixKey' in reported.data.order,false);
 });

 test('expired renewal validates original group; ordinary transfer reserves source and destination and does not join', async t => {
   const f=fixture(),req=await serve(t,f);f.subs.push({groupId:GA,ownerJid:A,plan:'support',status:'expired',expiresAt:new Date(Date.now()-1000),amountCents:699});
   const sub=(await req('/subscriptions')).data.subscriptions[0];assert.equal(sub.renewRequiresInvite,true);assert.equal(sub.canTransfer,false);
   assert.equal((await req('/renewals',post({subscriptionId:GA,months:2,requestKey:KEY}))).status,409);
   assert.equal((await req('/renewals',post({subscriptionId:GA,months:2,requestKey:KEY,inviteLink:invite('BetaInvite02')}))).status,400);
   const renewed=await req('/renewals',post({subscriptionId:GA,months:2,requestKey:KEY,inviteLink:invite('AlphaInvite01')}));assert.equal(renewed.status,201);assert.equal(renewed.data.order.kind,'renewal');assert.equal(f.orders[0].kind,'new');assert.equal(f.orders[0].purpose,'renewal');
   await req('/orders/'+renewed.data.order.requestId+'/cancel',post({}));
   f.subs[0].status='active';f.subs[0].expiresAt=new Date(Date.now()+86400000);
   const transfer=await req('/transfers',post({subscriptionId:GA,inviteLink:invite('ExternalInvite03'),requestKey:K2}));assert.equal(transfer.status,201);assert.equal(transfer.data.order.kind,'transfer');assert.equal(transfer.data.order.months,null);assert.equal(transfer.data.order.amountCents,199);assert.equal(f.orders[1].checkoutScope.length,2);assert.equal(f.orders[1].destinationGroupId,GC);assert.equal(f.orders[1].status,'awaiting_payment');
   const blocked=await req('/orders',post(orderInput({inviteLink:invite('ExternalInvite03'),requestKey:K3})));assert.equal(blocked.status,409);
   assert.equal((await req('/orders/'+transfer.data.order.requestId)).status,200);
 });

test('community renewal retains dedicated IDs; web transfer cannot bypass dedicated instance rules; permanent access read-only', async t=>{
 const f=fixture(),req=await serve(t,f);f.state.owned=[{communityId:'COM-AB12CD34',instanceId:'community-ab12cd34',ownerJid:A,status:'active',expiresAt:new Date(Date.now()+86400000),amountCents:1190,groups:[{groupId:GA,groupName:'Alfa'}]}];
 const result=await req('/transfers',post({subscriptionId:'COM-AB12CD34',sourceGroupId:GA,inviteLink:invite('ExternalInvite03'),requestKey:KEY}));assert.equal(result.status,409);assert.equal(result.data.code,'COMMUNITY_TRANSFER_WHATSAPP');assert.equal(f.orders.length,0);
 f.state.disconnected=true;const renew=await req('/renewals',post({subscriptionId:'COM-AB12CD34',months:3,requestKey:K2}));assert.equal(renew.status,201);assert.equal(renew.data.order.kind,'renewal');assert.equal(f.orders[0].instanceId,'community-ab12cd34');assert.equal(f.orders[0].status,'awaiting_payment');assert.equal('instanceId' in renew.data.order,false);
 const {TICO_VIP_INCLUDED_GROUPS}=require('../../src/config/tico-vip-groups');const permanent=TICO_VIP_INCLUDED_GROUPS[0];const owner={idWhatsApp:permanent.ownerJid,username:'owner'};const list=await f.service.subscriptions(owner);const row=list.subscriptions.find(s=>s.id===permanent.groupId);assert.equal(row.kind,'permanent');assert.equal(row.canRenew,false);assert.equal(row.canTransfer,false);assert.equal(row.amountCents,0);
 await assert.rejects(()=>f.service.renew(owner,{subscriptionId:row.id,months:1,requestKey:K3}),error=>error.status===409);
});

test('active web policy rejects missing/stale or unconfirmed acknowledgments before any order write; receipt is atomic',async t=>{
 const {RELEASE}=require('../../src/config/tico-legal');const f=fixture(RELEASE);const req=await serve(t,f);
 const acceptance={version:RELEASE.version,documentSetHash:RELEASE.documentSetHash,termsAccepted:true,privacyAcknowledged:true,commercialAccepted:true};
 for(const [value,status] of [[undefined,428],[{...acceptance,version:'old'},409],[{...acceptance,commercialAccepted:false},428],[{...acceptance,acceptedAt:'fake'},428]]){
  const result=await req('/orders',post(orderInput(value===undefined?{}:{legalAcceptance:value})));
  assert.equal(result.status,status);assert.equal(f.orders.length,0);
 }
 const first=await req('/orders',post(orderInput({legalAcceptance:acceptance})));assert.equal(first.status,201);
 assert.equal(f.orders.length,1);assert.equal(f.orders[0].legalAcceptance.version,RELEASE.version);assert.equal(f.orders[0].legalAcceptance.context,'checkout');assert.equal(f.orders[0].legalAcceptance.documentSetHash,RELEASE.documentSetHash);
 assert.ok(f.orders[0].legalAcceptance.acceptedAt instanceof Date);assert.ok(f.orders[0].legalAcceptance.acceptedDocuments.includes('subscriptions'));
 assert.equal('legalAcceptance' in first.data.order,false);
 const contract=await req('/orders/'+first.data.order.requestId+'/contract');assert.equal(contract.status,200);assert.equal(contract.data.scope,'order-contract');assert.equal(contract.data.receipt.documentSetHash,RELEASE.documentSetHash);assert.equal(contract.data.documents.length,6);assert.equal('pixKey' in contract.data.order,false);assert.equal('ownerJid' in contract.data.order,false);assert.equal((await req('/orders/'+first.data.order.requestId+'/contract',{token:'other'})).status,404);
 assert.equal((await req('/orders',post(orderInput({legalAcceptance:acceptance})))).status,200);
 assert.equal(f.orders.length,1);
 const missingRenew=await req('/renewals',post({subscriptionId:GA,months:1,requestKey:K2}));assert.equal(missingRenew.status,428);
 const missingTransfer=await req('/transfers',post({subscriptionId:GA,inviteLink:invite('ExternalInvite03'),requestKey:K3}));assert.equal(missingTransfer.status,428);
});