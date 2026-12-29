'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const sharp = require('sharp');
const {
  validarCamposPerfil,
  perfilPublico,
  perfilAdultoSeguro,
  perfilCompativel,
  bloqueioEntre,
  isGroupJid,
  obterMembrosDaRede,
  obterSocket,
  exigirIdentidadeNaRede,
} = require('../../src/routes/ppp-api.shared');
process.env.JWT_SECRET = 'ppp-api-test-secret-2026-with-enough-length';
process.env.ADMIN_KEY = 'ppp-api-admin-test-key';
process.env.CONTAS_KEY = 'ppp-api-contas-test-key';
const { createPppRouter, assertProfileSlotAvailable, validarCadastroPerfil } = require('../../src/routes/api.ppp');
const { processarFotoPPP } = require('../../src/routes/api.ppp.mutations');
const apiRouter = require('../../src/routes/api');

test('cadastro PPP valida idade declarada e mantém as duas faixas isoladas', () => {
  const menor = validarCamposPerfil({}, { nome: 'Alex', idade: 17, fotoTipo: 'whatsapp' }, { creating: true });
  const adulto = validarCamposPerfil({}, { nome: 'Sam', idade: 18, fotoTipo: 'whatsapp' }, { creating: true });
  assert.equal(menor.faixaEtaria, '13-17');
  assert.equal(adulto.faixaEtaria, '18+');
  assert.throws(() => validarCamposPerfil({}, { nome: 'Inválido', idade: 12, fotoTipo: 'whatsapp' }, { creating: true }), /idade declarada/i);
});

test('edição não permite mover perfil entre faixas etárias', () => {
  const menor = { faixaEtaria: '13-17', idade: 17 };
  const adulto = { faixaEtaria: '18+', idade: 18 };
  assert.throws(() => validarCamposPerfil(menor, { idade: 18 }), /não pode transferir/i);
  assert.throws(() => validarCamposPerfil(adulto, { idade: 17 }), /não pode transferir/i);
  assert.equal(validarCamposPerfil(menor, { idade: 16 }).idade, 16);
});

test('orientação sexual continua restrita a adultos e consentimento telefónico está disponível nas duas faixas', () => {
  const menor = { faixaEtaria: '13-17', idade: 16 };
  assert.throws(() => validarCamposPerfil(menor, { orientacaoSexual: 'bissexual' }), /somente para perfis 18\+/i);
  assert.throws(() => validarCamposPerfil(menor, { permitirContato: true }), /reservada a perfis adultos/i);
  const adulto = { faixaEtaria: '18+', idade: 22 };
  assert.deepEqual(
    validarCamposPerfil(adulto, { orientacaoSexual: 'bissexual', permitirContato: true }),
    { orientacaoSexual: 'bissexual', permitirContato: true }
  );
});

test('filtros de idade não atravessam os limites da faixa do perfil', () => {
  const menor = { faixaEtaria: '13-17', idade: 16 };
  const adulto = { faixaEtaria: '18+', idade: 24 };
  assert.equal(validarCamposPerfil(menor, { idadeBuscaMin: 14, idadeBuscaMax: 17 }).idadeBuscaMax, 17);
  assert.throws(() => validarCamposPerfil(menor, { idadeBuscaMin: 16, idadeBuscaMax: 19 }), /dentro da sua faixa/i);
  assert.throws(() => validarCamposPerfil(adulto, { idadeBuscaMin: 17, idadeBuscaMax: 24 }), /dentro da sua faixa/i);
});

test('cartão público não revela JIDs, aliases, bloqueios ou preferências privadas', () => {
  const card = perfilPublico({
    codigo: 'A1B2C3D4',
    nome: 'Pessoa',
    idade: 16,
    faixaEtaria: '13-17',
    bio: 'Olá',
    sexo: 'feminino',
    genero: 'mulher',
    orientacaoSexual: 'bissexual',
    permitirContato: true,
    preferenciaGenero: 'todos',
    idadeBuscaMin: 14,
    idadeBuscaMax: 17,
    userJid: '5511999999999@s.whatsapp.net',
    identificadores: ['123456@lid'],
    grupoId: '120363000000000000@g.us',
    bloqueados: ['outro@s.whatsapp.net'],
    fotoCustom: Buffer.from('private-image'),
  });
  assert.equal(card.ageIsSelfDeclared, true);
  assert.equal(card.orientation, null);
  for (const key of ['userJid', 'identificadores', 'grupoId', 'bloqueados', 'preferenciaGenero', 'idadeBuscaMin', 'permitirContato', 'fotoCustom']) {
    assert.equal(Object.hasOwn(card, key), false, 'campo privado vazou: ' + key);
  }
});

test('descoberta não aceita compatibilidade entre faixas e respeita bloqueios', () => {
  const adulto = { idade: 25, faixaEtaria: '18+', preferenciaGenero: 'todos' };
  const menor = { idade: 17, faixaEtaria: '13-17', preferenciaGenero: 'todos' };
  assert.equal(perfilCompativel(adulto, menor), false);
  const left = { userJid: '5511888888888@s.whatsapp.net', identificadores: [], bloqueados: ['5511999999999@s.whatsapp.net'] };
  const right = { userJid: '5511999999999@s.whatsapp.net', identificadores: [], bloqueados: [] };
  assert.equal(bloqueioEntre(left, right), true);
});

test('dados legados com idade e faixa inconsistentes nunca recebem permissões adultas', () => {
  const legacy = {
    codigo: 'A1B2C3D4', nome: 'Pessoa', idade: 17, faixaEtaria: '18+',
    orientacaoSexual: 'bissexual', permitirContato: true,
  };
  const card = perfilPublico(legacy);
  assert.equal(card.ageBand, null);
  assert.equal(card.orientation, null);
  assert.equal(perfilAdultoSeguro(legacy), false);
  assert.throws(() => validarCamposPerfil(legacy, { permitirContato: true }), /inconsistentes/i);
  assert.equal(perfilCompativel(legacy, { idade: 23, faixaEtaria: '18+', preferenciaGenero: 'todos' }), false);
});

test('identificadores de grupo precisam ter o domínio de grupo do WhatsApp', () => {
  assert.equal(isGroupJid('120363000000000000@g.us'), true);
  assert.equal(isGroupJid('5511999999999@s.whatsapp.net'), false);
  assert.equal(isGroupJid('120363000000000000@s.whatsapp.net'), false);
});

test('o cadastro universal aceita apenas apelido e idade, sem grupo de origem', () => {
  const fields = validarCadastroPerfil({ nome: 'Pessoa', idade: 21, fotoTipo: 'whatsapp' });
  assert.deepEqual(fields, { nome: 'Pessoa', idade: 21, faixaEtaria: '18+', fotoTipo: 'whatsapp' });
  assert.throws(
    () => validarCadastroPerfil({ nome: 'Pessoa', idade: 21, groupId: '120363000000000000@g.us' }),
    error => error.status === 400 && error.code === 'UNKNOWN_FIELDS'
  );
});

test('cadastro universal aceita os campos opcionais já existentes no Tico', () => {
  const fields = validarCadastroPerfil({
    nome: 'Pessoa',
    idade: 24,
    bio: 'Gosto de cinema e música.',
    sexo: 'feminino',
    genero: 'outro',
    generoOutro: 'Identidade pessoal',
    preferenciaGenero: 'mulher',
    idadeBuscaMin: 20,
    idadeBuscaMax: 30,
    orientacaoSexual: 'bissexual',
    permitirContato: true,
    fotoTipo: 'whatsapp',
  });
  assert.equal(fields.bio, 'Gosto de cinema e música.');
  assert.equal(fields.sexo, 'feminino');
  assert.equal(fields.genero, 'outro');
  assert.equal(fields.generoOutro, 'Identidade pessoal');
  assert.equal(fields.preferenciaGenero, 'mulher');
  assert.equal(fields.idadeBuscaMin, 20);
  assert.equal(fields.idadeBuscaMax, 30);
  assert.equal(fields.orientacaoSexual, 'bissexual');
  assert.equal(fields.permitirContato, true);
  assert.equal(fields.fotoTipo, 'whatsapp');
});

test('cadastro bloqueia orientação sexual e partilha telefônica em perfis 13-17', () => {
  assert.throws(
    () => validarCadastroPerfil({ nome: 'Pessoa', idade: 16, fotoTipo: 'whatsapp', orientacaoSexual: 'bissexual' }),
    error => error.status === 403 && error.code === 'ADULT_ONLY_FIELD'
  );
  assert.throws(
    () => validarCadastroPerfil({ nome: 'Pessoa', idade: 16, fotoTipo: 'whatsapp', permitirContato: true }),
    error => error.status === 403 && error.code === 'ADULT_ONLY_CONTACT'
  );
});

test('foto personalizada é convertida para WebP e respeita o limite final', async () => {
  const input = await sharp({
    create: { width: 48, height: 32, channels: 3, background: { r: 40, g: 80, b: 120 } },
  }).png().toBuffer();
  const output = await processarFotoPPP(input);
  const metadata = await sharp(output).metadata();
  assert.equal(metadata.format, 'webp');
  assert.equal(metadata.width, 48);
  assert.ok(output.length <= 360 * 1024);
  await assert.rejects(
    () => processarFotoPPP(Buffer.from('não é uma imagem')),
    error => error.status === 400 && error.code === 'PHOTO_PROCESSING_FAILED'
  );
});

test('a rede global reconhece membros de qualquer grupo em que o Tico participa', async () => {
  const groupA = '120363000000000001@g.us';
  const groupB = '120363000000000002@g.us';
  const memberA = '5511999999999@s.whatsapp.net';
  const memberB = '5511888888888@s.whatsapp.net';
  const sock = {
    async groupFetchAllParticipating() {
      return { [groupA]: { id: groupA }, [groupB]: { id: groupB } };
    },
    async groupMetadata(groupId) {
      return {
        participants: [{ id: groupId === groupA ? memberA : memberB }],
      };
    },
  };
  const network = await obterMembrosDaRede(sock);
  assert.equal(network.verifiedGroups, 2);
  assert.equal(network.members.has(memberA), true);
  assert.equal(network.members.has(memberB), true);
  await assert.doesNotReject(() => exigirIdentidadeNaRede(sock, [memberB], network));
  await assert.rejects(
    () => exigirIdentidadeNaRede(sock, ['5511777777777@s.whatsapp.net'], network),
    error => error.status === 403 && error.code === 'NETWORK_MEMBERSHIP_REQUIRED'
  );
});

test('socket PPP só fica disponível depois de o WhatsApp autenticar a conexão', async () => {
  const readySocket = {
    user: { id: '5511999999999@s.whatsapp.net' },
    groupMetadata() {},
    groupFetchAllParticipating() {},
  };
  assert.equal(await obterSocket(() => readySocket), readySocket);

  await assert.rejects(
    () => obterSocket(() => ({ ...readySocket, user: null })),
    error => error.status === 503 && error.code === 'WHATSAPP_UNAVAILABLE'
  );
  await assert.rejects(
    () => obterSocket(() => null),
    error => error.status === 503 && error.code === 'WHATSAPP_UNAVAILABLE'
  );
});

test('rede PPP repete uma consulta transitória e reutiliza o snapshot do mesmo socket', async () => {
  const groupId = '120363000000009999@g.us';
  const memberId = '5511999999999@s.whatsapp.net';
  let fetchCalls = 0;
  let metadataCalls = 0;
  const sock = {
    async groupFetchAllParticipating() {
      fetchCalls++;
      if (fetchCalls === 1) throw new Error('Connection Closed');
      return { [groupId]: { id: groupId } };
    },
    async groupMetadata() {
      metadataCalls++;
      return { participants: [{ id: memberId }] };
    },
  };

  const first = await obterMembrosDaRede(sock);
  const second = await obterMembrosDaRede(sock);
  assert.strictEqual(second, first);
  assert.equal(fetchCalls, 2);
  assert.equal(metadataCalls, 1);
  assert.equal(first.members.has(memberId), true);
});

test('consultas simultâneas à rede PPP compartilham uma única leitura do WhatsApp', async () => {
  const groupId = '120363000000008888@g.us';
  let fetchCalls = 0;
  let releaseFetch;
  const gate = new Promise(resolve => { releaseFetch = resolve; });
  const sock = {
    async groupFetchAllParticipating() {
      fetchCalls++;
      await gate;
      return { [groupId]: { id: groupId } };
    },
    async groupMetadata() {
      return { participants: [{ id: '5511888888888@s.whatsapp.net' }] };
    },
  };

  const firstPromise = obterMembrosDaRede(sock);
  const secondPromise = obterMembrosDaRede(sock);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(fetchCalls, 1);
  releaseFetch();
  const [first, second] = await Promise.all([firstPromise, secondPromise]);
  assert.strictEqual(first, second);
  assert.equal(fetchCalls, 1);
});

test('um número só pode manter um perfil PPP ativo, mesmo em grupos diferentes', async () => {
  const aliases = ['5511999999999@s.whatsapp.net', '123456@lid'];
  let capturedFilter = null;
  const model = {
    findOne(filter) {
      capturedFilter = filter;
      return { lean: async () => ({ codigo: 'A1B2C3D4', grupoId: '120363000000000000@g.us' }) };
    },
  };

  await assert.rejects(
    () => assertProfileSlotAvailable(model, aliases),
    error => error.status === 409 && error.code === 'PROFILE_ALREADY_EXISTS'
      && /apenas um perfil/i.test(error.message)
  );
  assert.deepEqual(capturedFilter, {
    ativo: true,
    $or: [
      { userJid: { $in: aliases } },
      { identificadores: { $in: aliases } },
    ],
  });
  assert.equal(Object.hasOwn(capturedFilter, 'grupoId'), false);
});

test('API principal protege /api/ppp com a autenticação JWT existente', async t => {
  const app = express();
  app.use(express.json());
  app.use('/api', apiRouter);
  const server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/ppp');
  assert.equal(response.status, 401);
  assert.match((await response.json()).error, /Token ausente/i);
});

test('router PPP rejeita token de link de perfil como sessão de painel', async t => {
  const app = express();
  app.use((req, res, next) => {
    req.user = { idWhatsApp: '5511999999999@s.whatsapp.net', tokenType: 'profile' };
    next();
  });
  app.use('/ppp', createPppRouter({
    Usuario: { findOne() { throw new Error('não deveria consultar conta para token de perfil'); } },
    getBotSock: () => null,
  }));
  const server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const response = await fetch('http://127.0.0.1:' + server.address().port + '/ppp');
  assert.equal(response.status, 403);
  assert.match((await response.json()).error, /usuário e senha/i);
});


const { exigirFotoWhatsApp, obterFotoWhatsAppPPP } = require('../../src/routes/api.ppp');

test('o cadastro verifica se o Tico consegue baixar a foto do WhatsApp', async () => {
  const image = await sharp({
    create: { width: 48, height: 32, channels: 3, background: { r: 40, g: 80, b: 120 } },
  }).png().toBuffer();
  const jid = '5511999999999@s.whatsapp.net';
  let downloaded = false;
  const available = await exigirFotoWhatsApp({
    async profilePictureUrl(requestedJid, type) {
      assert.equal(requestedJid, jid);
      assert.equal(type, 'image');
      return 'https://mmg.whatsapp.net/profile.jpg';
    },
  }, [jid], async (url, options) => {
    assert.equal(url, 'https://mmg.whatsapp.net/profile.jpg');
    assert.equal(options.timeout, 10_000);
    downloaded = true;
    return image;
  });
  assert.equal(available, true);
  assert.equal(downloaded, true);
});

test('a API entrega a foto do WhatsApp em WebP para o perfil PPP', async () => {
  const image = await sharp({ create: { width: 48, height: 32, channels: 3, background: { r: 40, g: 80, b: 120 } } }).png().toBuffer();
  const jid = '5511999999999@s.whatsapp.net';
  let downloaded = false;
  const photo = await obterFotoWhatsAppPPP({ async profilePictureUrl(requestedJid, type) { assert.equal(requestedJid, jid); assert.equal(type, 'image'); return 'https://mmg.whatsapp.net/profile.jpg'; } }, [jid], async (url, options) => {
    assert.equal(url, 'https://mmg.whatsapp.net/profile.jpg'); assert.equal(options.timeout, 10_000); downloaded = true; return image;
  });
  assert.equal(downloaded, true);
  assert.equal((await sharp(photo).metadata()).format, 'webp');
});

test('a API não entrega foto PPP WhatsApp quando ela deixa de estar disponível', async () => {
  const photo = await obterFotoWhatsAppPPP({ async profilePictureUrl() { return null; } }, ['5511999999999@s.whatsapp.net'], async () => null);
  assert.equal(photo, null);
});

test('o cadastro rejeita foto do WhatsApp que o Tico não consegue obter', async () => {
  await assert.rejects(
    () => exigirFotoWhatsApp({
      async profilePictureUrl() { return null; },
    }, ['5511999999999@s.whatsapp.net'], async () => null),
    error => error.status === 422 && error.code === 'WHATSAPP_PHOTO_UNAVAILABLE'
  );
});

test('rede PPP não repete imediatamente uma consulta após rate-overlimit', async () => {
  let fetchCalls = 0;
  const sock = {
    async groupFetchAllParticipating() {
      fetchCalls += 1;
      throw new Error('rate-overlimit');
    },
  };

  await assert.rejects(
    () => obterMembrosDaRede(sock),
    error => error.status === 503 && error.code === 'NETWORK_GROUPS_UNAVAILABLE',
  );
  assert.equal(fetchCalls, 1);
});
