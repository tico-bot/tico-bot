'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const Filho = require('../../../src/models/Filho');
const AdocaoSolicitacao = require('../../../src/models/AdocaoSolicitacao');
const Usuario = require('../../../src/models/Usuario');
const CarteiraGrupo = require('../../../src/models/CarteiraGrupo');
const { criarFilhoRepository } = require('../../../src/repositories/familia/filho.repository');
const { criarAdocaoRepository } = require('../../../src/repositories/familia/adocao.repository');
const { criarUsuarioFamiliaRepository } = require('../../../src/repositories/familia/usuario.repository');
const { criarSaudeService } = require('../../../src/services/familia/saude.service');
const { criarCapacidadeService } = require('../../../src/services/familia/capacidade.service');

const GRUPO = 'tico-familia-integracao@g.us';
const RESPONSAVEL_A = '5511999999991@s.whatsapp.net';
const RESPONSAVEL_B = '5511999999992@s.whatsapp.net';
const EXPECT_TRANSACTIONS = process.env.TICO_FAMILIA_TEST_EXPECT_TRANSACTIONS || 'auto';

function validarDestinoIsolado(uri) {
  if (!uri) {
    throw new Error('Defina TICO_FAMILIA_TEST_MONGO_URI para o MongoDB local isolado na porta 27018.');
  }

  let parsed;
  try {
    parsed = new URL(uri);
  } catch {
    throw new Error('A URI de integração do Tico Família não é válida.');
  }

  const databaseName = decodeURIComponent(parsed.pathname.slice(1));
  const allowed = parsed.protocol === 'mongodb:' &&
    parsed.hostname === '127.0.0.1' &&
    parsed.port === '27018' &&
    /^tico_familia_it_[a-z0-9_]+$/u.test(databaseName) &&
    !parsed.username &&
    !parsed.password &&
    !parsed.search &&
    !parsed.hash;

  if (!allowed) {
    throw new Error(
      'Destino recusado: use mongodb://127.0.0.1:27018/tico_familia_it_<sufixo>, sem credenciais ou parâmetros.'
    );
  }

  return databaseName;
}

async function aguardarPrimarioReplicaSet() {
  const admin = mongoose.connection.db.admin();
  for (let tentativa = 0; tentativa < 80; tentativa++) {
    try {
      const hello = await admin.command({ hello: 1 });
      if (hello.setName === 'ticoFamiliaIT' && hello.isWritablePrimary === true) return hello;
    } catch {
      // A eleição inicial pode deixar o nó brevemente indisponível.
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('O MongoDB de teste não elegeu o primário do replica set ticoFamiliaIT.');
}

const testUri = process.env.TICO_FAMILIA_TEST_MONGO_URI;
const databaseName = validarDestinoIsolado(testUri);
let transacoesEsperadas = false;

if (!['auto', 'required', 'forbidden'].includes(EXPECT_TRANSACTIONS)) {
  throw new Error('TICO_FAMILIA_TEST_EXPECT_TRANSACTIONS deve ser auto, required ou forbidden.');
}

mongoose.set('bufferCommands', false);

test.before(async () => {
  await mongoose.connect(testUri, {
    directConnection: true,
    serverSelectionTimeoutMS: 5000,
    connectTimeoutMS: 5000,
    maxPoolSize: 8,
  });

  assert.equal(mongoose.connection.name, databaseName);

  let hello = await mongoose.connection.db.admin().command({ hello: 1 });
  if (EXPECT_TRANSACTIONS === 'required' && !hello.setName) {
    await mongoose.connection.db.admin().command({
      replSetInitiate: {
        _id: 'ticoFamiliaIT',
        members: [{ _id: 0, host: '127.0.0.1:27018' }],
      },
    });
    hello = await aguardarPrimarioReplicaSet();
  } else if (EXPECT_TRANSACTIONS === 'required') {
    hello = await aguardarPrimarioReplicaSet();
  }

  if (EXPECT_TRANSACTIONS === 'required') {
    assert.equal(hello.setName, 'ticoFamiliaIT');
    assert.equal(hello.isWritablePrimary, true);
  } else if (EXPECT_TRANSACTIONS === 'forbidden') {
    assert.equal(hello.setName, undefined, 'O modo standalone não pode estar num replica set.');
  }
  transacoesEsperadas = Boolean(hello.setName);

  await mongoose.connection.dropDatabase();
  await Promise.all([
    Filho.init(),
    AdocaoSolicitacao.init(),
    Usuario.init(),
    CarteiraGrupo.init(),
  ]);
});

test.after(async () => {
  if (mongoose.connection.readyState === 1 &&
      mongoose.connection.name === databaseName &&
      /^tico_familia_it_[a-z0-9_]+$/u.test(databaseName)) {
    await mongoose.connection.dropDatabase();
  }
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
});

function identidadeDeTeste() {
  const normalizarListaJids = valores => {
    const lista = Array.isArray(valores) ? valores : [valores];
    return [...new Set(lista.filter(valor =>
      typeof valor === 'string' && (valor.endsWith('@s.whatsapp.net') || valor.endsWith('@lid'))
    ))];
  };

  return {
    normalizarListaJids,
    async resolverIdentidadesRemetente() {
      return [RESPONSAVEL_A];
    },
    async resolverIdentidadesJid(ids) {
      return normalizarListaJids(ids);
    },
    identidadesSeSobrepoem(idsA, idsB) {
      const a = new Set(normalizarListaJids(idsA));
      return normalizarListaJids(idsB).some(id => a.has(id));
    },
  };
}

function dadosFilho(overrides = {}) {
  return {
    idGrupo: GRUPO,
    jidA: RESPONSAVEL_A,
    jidB: RESPONSAVEL_B,
    nome: 'Filho de Integração',
    sexo: 'pessoa',
    personalidade: 'curiosa',
    ...overrides,
  };
}

function dadosPedido(overrides = {}) {
  return {
    idGrupo: GRUPO,
    codigo: 'FAMILIAIT' + new mongoose.Types.ObjectId().toString().slice(-8).toUpperCase(),
    solicitanteId: RESPONSAVEL_A,
    parceiroId: RESPONSAVEL_B,
    chaveCasal: [RESPONSAVEL_A, RESPONSAVEL_B].sort().join('|'),
    nome: 'Criança de Teste',
    sexo: 'pessoa',
    personalidade: 'alegre',
    expiresAt: new Date(Date.now() + 15 * 60 * 1000),
    status: 'pendente',
    ...overrides,
  };
}

test('os índices reais dos modelos preservam unicidade de adoção e vínculo adotivo', async () => {
  const indexesFilho = await Filho.collection.indexes();
  const indexesAdocao = await AdocaoSolicitacao.collection.indexes();

  assert.ok(indexesFilho.some(index => index.unique && index.key?.adocaoSolicitacaoId === 1));
  assert.ok(indexesFilho.some(index =>
    index.unique && index.key?.idGrupo === 1 && index.key?.adotadoUsuarioId === 1
  ));
  assert.ok(indexesAdocao.some(index =>
    index.unique && index.key?.idGrupo === 1 && index.key?.chaveCasal === 1
  ));
});

test('repositório protege alimentação atómica concorrente e mantém o escopo do grupo', async () => {
  const repository = criarFilhoRepository({ Filho });
  const filho = await Filho.create(dadosFilho({
    felicidade: 50,
    fome: 50,
    sono: 50,
    alegria: 50,
  }));
  const agora = new Date('2026-12-18T20:00:00.000Z');
  const args = {
    idGrupo: GRUPO,
    filhoId: filho._id,
    identidades: [RESPONSAVEL_A],
    agora,
    atributo: 'fome',
    ganho: 30,
    campoCooldown: 'ultimoAlimento',
    cooldownMs: 30 * 60 * 1000,
  };

  const resultados = await Promise.all([
    repository.aplicarAcaoFamiliaAtomico(args),
    repository.aplicarAcaoFamiliaAtomico(args),
  ]);

  assert.equal(resultados.filter(Boolean).length, 1);
  const persistido = await Filho.findById(filho._id).lean();
  assert.deepEqual(
    [persistido.felicidade, persistido.fome, persistido.sono, persistido.alegria],
    [50, 80, 50, 50]
  );
  assert.equal(persistido.ultimoAlimento.getTime(), agora.getTime());

  const foraDoGrupo = await repository.aplicarAcaoFamiliaAtomico({
    ...args,
    idGrupo: 'outro-grupo@g.us',
    agora: new Date('2026-12-19T20:00:00.000Z'),
  });
  assert.equal(foraDoGrupo, null);
});

test('inventário familiar consome e devolve na mesma carteira resolvida pelos aliases PN/LID', async () => {
  const repository = criarFilhoRepository({ Filho, CarteiraGrupo });
  await CarteiraGrupo.create({
    idWhatsApp: RESPONSAVEL_B,
    idGrupo: GRUPO,
    itensFamilia: { papinha: 1 },
  });
  const identidades = [RESPONSAVEL_B, '123456789012345@lid'];

  const consumo = await repository.consumirItemFamilia({
    idGrupo: GRUPO,
    identidades,
    item: 'papinha',
  });
  assert.ok(consumo);
  assert.equal(consumo.idWhatsApp, RESPONSAVEL_B);

  let carteira = await CarteiraGrupo.findOne({
    idWhatsApp: RESPONSAVEL_B,
    idGrupo: GRUPO,
  }).lean();
  assert.equal(carteira.itensFamilia?.papinha ?? carteira.itensFamilia?.get?.('papinha'), 0);

  await repository.devolverItemFamilia({
    idGrupo: GRUPO,
    identidades,
    idWhatsApp: consumo.idWhatsApp,
    item: 'papinha',
  });
  carteira = await CarteiraGrupo.findOne({
    idWhatsApp: RESPONSAVEL_B,
    idGrupo: GRUPO,
  }).lean();
  assert.equal(carteira.itensFamilia?.papinha ?? carteira.itensFamilia?.get?.('papinha'), 1);

  const outroGrupo = await repository.consumirItemFamilia({
    idGrupo: 'outro-grupo@g.us',
    identidades,
    item: 'papinha',
  });
  assert.equal(outroGrupo, null);
});

test('repositório de adoção faz transição CAS e impede dois pedidos activos do mesmo casal', async () => {
  const repository = criarAdocaoRepository({ AdocaoSolicitacao });
  const pedido = await repository.criar(dadosPedido());

  const transicoes = await Promise.all([
    repository.atualizarEstadoCondicional({
      idGrupo: GRUPO,
      pedidoId: pedido._id,
      estadoEsperado: 'pendente',
      estadoNovo: 'processando',
    }),
    repository.atualizarEstadoCondicional({
      idGrupo: GRUPO,
      pedidoId: pedido._id,
      estadoEsperado: 'pendente',
      estadoNovo: 'processando',
    }),
  ]);

  assert.equal(transicoes.filter(Boolean).length, 1);
  const persistido = await AdocaoSolicitacao.findById(pedido._id).lean();
  assert.equal(persistido.status, 'processando');

  await assert.rejects(
    AdocaoSolicitacao.create(dadosPedido()),
    erro => erro?.code === 11000
  );
});

test('reserva persistente do cooldown de nascimento aceita apenas um concorrente', async () => {
  const repository = criarUsuarioFamiliaRepository({ Usuario });
  await Usuario.create({ idWhatsApp: RESPONSAVEL_A, nome: 'Responsável de Teste' });
  const agora = new Date('2026-12-18T21:00:00.000Z');

  const reservas = await Promise.all([
    repository.reservarCooldownTentativaFilho({
      idUsuario: RESPONSAVEL_A,
      agora,
      cooldownMs: 20 * 60 * 1000,
    }),
    repository.reservarCooldownTentativaFilho({
      idUsuario: RESPONSAVEL_A,
      agora,
      cooldownMs: 20 * 60 * 1000,
    }),
  ]);

  assert.equal(reservas.filter(resultado => resultado.reservado).length, 1);
  assert.equal(reservas.filter(resultado => !resultado.reservado).length, 1);
  const persistido = await Usuario.findOne({ idWhatsApp: RESPONSAVEL_A }).lean();
  assert.equal(persistido.ultimaTentativaFilho.getTime(), agora.getTime());
});

test('serviço de saúde debita a carteira central e cura no mesmo modo transacional do MongoDB', async () => {
  await CarteiraGrupo.create({
    idWhatsApp: RESPONSAVEL_A,
    idGrupo: GRUPO,
    gold: 900,
  });
  const filho = await Filho.create(dadosFilho({
    nome: 'Filho Doente de Integração',
    doente: true,
    felicidade: 10,
    fome: 20,
    sono: 30,
    alegria: 40,
  }));

  const identidade = identidadeDeTeste();
  const service = criarSaudeService({
    mongoose,
    filhoRepository: criarFilhoRepository({ Filho }),
    identidade,
    capacidadeService: criarCapacidadeService({ identidade }),
    logger: { warn() {}, error() {} },
  });

  const resultado = await service.comprarRemedio({
    idGrupo: GRUPO,
    msg: { key: { participant: RESPONSAVEL_A } },
    nomeFilho: 'Filho Doente de Integração',
  });

  assert.equal(resultado.status, 'curado');
  assert.equal(resultado.transacaoMongo, transacoesEsperadas);
  assert.equal(resultado.custo, 300);
  assert.equal(resultado.filho.doente, false);

  const [filhoPersistido, carteira] = await Promise.all([
    Filho.findById(filho._id).lean(),
    CarteiraGrupo.findOne({ idWhatsApp: RESPONSAVEL_A, idGrupo: GRUPO }).lean(),
  ]);

  assert.deepEqual(
    [filhoPersistido.felicidade, filhoPersistido.fome, filhoPersistido.sono, filhoPersistido.alegria],
    [60, 60, 60, 60]
  );
  assert.equal(filhoPersistido.doente, false);
  assert.equal(carteira.gold, 600);
  assert.ok(carteira.goldHistory.some(item => item.item === 'Remédio para filho'));
});
