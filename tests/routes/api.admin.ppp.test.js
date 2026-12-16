'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
process.env.JWT_SECRET = 'ppp-admin-route-test-secret-2026-long-enough';
process.env.ADMIN_KEY = 'ppp-admin-test-key';
process.env.CONTAS_KEY = 'ppp-contas-test-key';

const { createAdminPppRouter } = require('../../src/routes/api.admin.ppp');
const mainApiRouter = require('../../src/routes/api');

function query(value) {
  return {
    sort() { return this; },
    limit() { return this; },
    select() { return this; },
    lean: async () => value,
  };
}

function fixture(t, options = {}) {
  const calls = { profileUpdates: [], matchUpdates: [], reportUpdates: [] };
  const profile = {
    _id: 'profile-id',
    codigo: 'A1B2C3D4',
    userJid: '5511999999999@s.whatsapp.net',
    identificadores: ['5511999999999@s.whatsapp.net'],
    nome: 'Pessoa',
    idade: 25,
    faixaEtaria: '18+',
    bio: 'Perfil de teste',
    sexo: 'feminino',
    genero: 'mulher',
    orientacaoSexual: 'bissexual',
    preferenciaGenero: 'todos',
    idadeBuscaMin: 20,
    idadeBuscaMax: 35,
    permitirContato: false,
    fotoTipo: options.photoType || 'none',
    fotoCustom: options.photoBuffer,
    ativo: true,
    createdAt: new Date('2026-12-01T12:00:00Z'),
    updatedAt: new Date('2026-12-02T12:00:00Z'),
  };
  const report = {
    _id: '64a000000000000000000001',
    denuncianteJid: 'denouncer-private@s.whatsapp.net',
    denunciadoJid: profile.userJid,
    perfilCodigo: profile.codigo,
    motivo: 'Este perfil está a enviar conteúdo impróprio.',
    origem: 'usuario',
    status: 'pendente',
    createdAt: new Date('2026-12-03T12:00:00Z'),
  };
  const models = {
    PPPPerfil: {
      countDocuments: async filter => {
        if (filter.ativo === true) return 8;
        if (filter.ativo === false) return 2;
        return 10;
      },
      find: filter => {
        calls.profileListFilter = filter;
        return query(filter.codigo?.$in
          ? [profile]
          : [profile]);
      },
      findOne: filter => query(filter.codigo === profile.codigo && (!filter.ativo || profile.ativo)
        ? { ...profile }
        : null),
      updateOne: async (filter, update) => {
        calls.profileUpdates.push({ filter, update });
        if (options.matchProfile === false) return { matchedCount: 0 };
        profile.ativo = false;
        profile.bloqueioAdminPor = update.$set.bloqueioAdminPor;
        return { matchedCount: 1 };
      },
    },
    PPPDenuncia: {
      countDocuments: async filter => filter.status === 'pendente' ? 3 : 14,
      find: filter => {
        calls.reportListFilter = filter;
        const rows = filter.perfilCodigo ? [report] : [report];
        return query(rows);
      },
      findByIdAndUpdate: (id, update) => {
        calls.reportUpdates.push({ id, update });
        if (id !== report._id) return query(null);
        report.status = update.$set.status;
        return query({ ...report });
      },
      updateMany: async (filter, update) => {
        calls.reportBulkUpdate = { filter, update };
        return { modifiedCount: 1 };
      },
    },
    PPPMatch: {
      updateMany: async (filter, update) => {
        calls.matchUpdates.push({ filter, update });
        return { modifiedCount: 2 };
      },
    },
  };
  const adminAuth = (req, res, next) => {
    req.admin = { idWhatsApp: 'admin@s.whatsapp.net' };
    return next();
  };
  const app = express();
  app.use(express.json());
  app.use('/api/admin/ppp', createAdminPppRouter({
    ...models,
    adminAuth,
    getBotSock: () => options.sock || null,
    fetchBuffer: options.fetchBuffer,
    normalizePhoto: options.normalizePhoto,
  }));
  const server = app.listen(0, '127.0.0.1');
  const ready = new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const request = async (method, path, body) => {
    await ready;
    return fetch('http://127.0.0.1:' + server.address().port + '/api/admin/ppp' + path, {
      method,
      headers: { 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  };
  return { calls, request, profile, report };
}

test('resumo PPP calcula perfis, bloqueios e denúncias pendentes', async t => {
  const { request } = fixture(t);
  const response = await request('GET', '/summary');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    profilesTotal: 10,
    profilesActive: 8,
    profilesBlocked: 2,
    reportsTotal: 14,
    reportsPending: 3,
  });
});

test('fila de denúncias relaciona o perfil e não expõe identificadores privados', async t => {
  const { request } = fixture(t);
  const response = await request('GET', '/reports?status=pendente');
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.reports.length, 1);
  assert.equal(data.reports[0].profileCode, 'A1B2C3D4');
  assert.equal(data.reports[0].profile.name, 'Pessoa');
  assert.equal(data.reports[0].status, 'pendente');
  assert.equal(JSON.stringify(data).includes('denouncer-private'), false);
  assert.equal(JSON.stringify(data).includes('5511999999999'), false);
});

test('lista de perfis permite filtrar pelo estado e não devolve JID nem aliases', async t => {
  const { request, calls } = fixture(t);
  const response = await request('GET', '/profiles?status=ativos&q=Pessoa');
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.profiles[0].code, 'A1B2C3D4');
  assert.equal(data.profiles[0].name, 'Pessoa');
  assert.equal(JSON.stringify(data).includes('userJid'), false);
  assert.equal(JSON.stringify(data).includes('5511999999999'), false);
  assert.equal(calls.profileListFilter.ativo, true);
  assert.ok(calls.profileListFilter.$or);
});

test('detalhe do perfil inclui dados de averiguação e o histórico de denúncias', async t => {
  const { request } = fixture(t);
  const response = await request('GET', '/profiles/A1B2C3D4');
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.profile.age, 25);
  assert.equal(data.profile.bio, 'Perfil de teste');
  assert.equal(data.reports.length, 1);
  assert.equal(data.reports[0].reason, 'Este perfil está a enviar conteúdo impróprio.');
  assert.equal(JSON.stringify(data).includes('5511999999999'), false);
});

test('foto personalizada do PPP é servida como imagem apenas pela rota administrativa', async t => {
  const source = Buffer.from('custom-ppp-image');
  const { request } = fixture(t, {
    photoType: 'custom',
    photoBuffer: source,
    normalizePhoto: async buffer => buffer,
  });
  const response = await request('GET', '/profiles/A1B2C3D4/photo');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/webp');
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), source);
});

test('foto do WhatsApp é obtida pelo socket e baixada somente de CDN HTTPS permitida', async t => {
  const source = Buffer.from('whatsapp-ppp-image');
  let downloadArgs = null;
  let requestedJid = null;
  const { request } = fixture(t, {
    photoType: 'whatsapp',
    sock: {
      profilePictureUrl: async jid => {
        requestedJid = jid;
        return 'https://pps.whatsapp.net/avatar.jpg';
      },
    },
    fetchBuffer: async (url, options) => {
      downloadArgs = { url, options };
      return source;
    },
    normalizePhoto: async buffer => buffer,
  });
  const response = await request('GET', '/profiles/A1B2C3D4/photo');
  assert.equal(response.status, 200);
  assert.equal(requestedJid, '5511999999999@s.whatsapp.net');
  assert.equal(downloadArgs.url, 'https://pps.whatsapp.net/avatar.jpg');
  assert.deepEqual(downloadArgs.options.allowedHosts, ['.whatsapp.net', '.fbcdn.net']);
  assert.equal(downloadArgs.options.maxBytes, 6 * 1024 * 1024);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), source);
});

test('perfil sem foto ou foto indisponível não retorna conteúdo de imagem', async t => {
  const { request } = fixture(t);
  const response = await request('GET', '/profiles/A1B2C3D4/photo');
  assert.equal(response.status, 404);
  assert.match((await response.json()).error, /não possui uma foto/i);
});

test('admin pode marcar denúncia como analisada ou descartada', async t => {
  const { request, calls } = fixture(t);
  const response = await request('PATCH', '/reports/64a000000000000000000001/status', { status: 'analisada' });
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.status, 'analisada');
  assert.deepEqual(calls.reportUpdates[0].update, { $set: { status: 'analisada' } });
});

test('admin PPP rejeita filtros, estados e campos inválidos', async t => {
  const { request, calls } = fixture(t);
  assert.equal((await request('GET', '/reports?status=qualquer')).status, 400);
  assert.equal((await request('GET', '/profiles?status=qualquer')).status, 400);
  assert.equal((await request('PATCH', '/reports/64a000000000000000000001/status', { status: 'banido' })).status, 400);
  assert.equal((await request('PATCH', '/reports/64a000000000000000000001/status', { status: 'descartada', jid: 'private' })).status, 400);
  assert.equal(calls.reportUpdates.length, 0);
});

test('bloquear perfil PPP encerra Matches e resolve denúncias pendentes sem banir WhatsApp', async t => {
  const { request, calls, profile } = fixture(t);
  const response = await request('POST', '/profiles/A1B2C3D4/block', {});
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.blocked, true);
  assert.equal(profile.ativo, false);
  assert.equal(calls.profileUpdates[0].update.$set.ativo, false);
  assert.equal(calls.profileUpdates[0].update.$set.bloqueioAdminPor, 'admin@s.whatsapp.net');
  assert.deepEqual(calls.matchUpdates[0].filter, {
    $or: [{ codigoA: 'A1B2C3D4' }, { codigoB: 'A1B2C3D4' }],
  });
  assert.equal(calls.matchUpdates[0].update.$set.ativo, false);
  assert.equal(calls.reportBulkUpdate.update.$set.status, 'analisada');
});

test('bloqueio exige código válido, corpo vazio e sessão administrativa', async t => {
  const { request, calls } = fixture(t);
  assert.equal((await request('POST', '/profiles/invalid/block', {})).status, 400);
  assert.equal((await request('POST', '/profiles/A1B2C3D4/block', { reason: 'Not allowed' })).status, 400);
  assert.equal(calls.profileUpdates.length, 0);
});

test('admin PPP exige middleware de autenticação administrativa', () => {
  assert.throws(() => createAdminPppRouter(), /autenticação administrativa/i);
});

test('rota real /api/admin/ppp exige sessão administrativa', async t => {
  const app = express();
  app.use(express.json());
  app.use('/api', mainApiRouter);
  const server = app.listen(0, '127.0.0.1');
  const ready = new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  await ready;
  const response = await fetch(
    'http://127.0.0.1:' + server.address().port + '/api/admin/ppp/reports',
  );
  assert.equal(response.status, 401);
  assert.match((await response.json()).error, /sessão administrativa ausente/i);
});
