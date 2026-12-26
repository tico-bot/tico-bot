'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const FazendaGrupo = require('../../../../src/models/FazendaGrupo');
const { criarServicoPlantio, _helpers } = require('../../../../src/handlers/diversao/economia/fazenda');

const GRUPO = '120363000000000000@g.us';
const PN = '5565993354137@s.whatsapp.net';
const LID = '123456789012345@lid';
const DATA = new Date('2026-12-26T12:00:00.000Z');

function depsIdentidade(overrides = {}) {
  return {
    normalizarJid: value => value,
    isGroupJid: value => String(value).endsWith('@g.us'),
    normalizarJidUsuario: value => typeof value === 'string' && value.includes('@') ? value : null,
    resolveMessageIdentity: async () => ({
      senderJid: PN,
      canonicalUserId: PN,
      verifiedIdentityMappings: [],
    }),
    resolveIdentityAliases: async values => values,
    ...overrides,
  };
}

test('aceita culturas com acentos e quantidade de até três canteiros', () => {
  const pedido = _helpers.analisarPedidoPlantio('abóbora 3');
  assert.equal(pedido.valido, true);
  assert.equal(pedido.culturaKey, 'abobora');
  assert.equal(pedido.quantidade, 3);
  assert.equal(pedido.cultura.custoSementes, 800);
});

test('aceita uma cultura pelo nome simples ou pelo nome apresentado no catálogo', () => {
  assert.equal(_helpers.analisarPedidoPlantio('milho').culturaKey, 'milho');
  assert.equal(_helpers.analisarPedidoPlantio('🐉 Pitaya').culturaKey, 'pitaya');
});

test('rejeita cultura desconhecida, quantidade zero e quantidade superior a três', () => {
  assert.match(_helpers.analisarPedidoPlantio('banana').motivo, /Não encontrei/u);
  assert.match(_helpers.analisarPedidoPlantio('milho 0').motivo, /entre 1 e 3/u);
  assert.match(_helpers.analisarPedidoPlantio('milho 4').motivo, /entre 1 e 3/u);
  assert.match(_helpers.analisarPedidoPlantio('').motivo, /Informe uma cultura/u);
});

test('usa o PN somente quando o vínculo PN/LID está confirmado', async () => {
  let opcoesAliases;
  const contexto = await _helpers.resolverContextoFazenda(
    { key: { remoteJid: GRUPO, participant: LID } },
    GRUPO,
    depsIdentidade({
      resolveMessageIdentity: async () => ({
        senderJid: LID,
        canonicalUserId: LID,
        verifiedIdentityMappings: [{ lid: LID, pn: PN }],
      }),
      resolveIdentityAliases: async (ids, options) => {
        opcoesAliases = options;
        return [PN, LID];
      },
    })
  );

  assert.equal(contexto.userId, PN);
  assert.equal(contexto.groupId, GRUPO);
  assert.deepEqual(contexto.aliasesIdentidade, [PN, LID]);
  assert.equal(opcoesAliases.verifiedOnly, true);
});

test('não transforma LID em PN quando não há vínculo verificado', async () => {
  const contexto = await _helpers.resolverContextoFazenda(
    { key: { remoteJid: GRUPO, participant: LID } },
    GRUPO,
    depsIdentidade({
      resolveMessageIdentity: async () => ({
        senderJid: LID,
        canonicalUserId: LID,
        alternateJids: [PN],
        verifiedIdentityMappings: [],
      }),
      resolveIdentityAliases: async ids => ids,
    })
  );

  assert.equal(contexto.userId, LID);
  assert.deepEqual(contexto.aliasesIdentidade, [LID]);
});

test('recusa plantio em conversa privada', async () => {
  await assert.rejects(
    _helpers.resolverContextoFazenda(
      { key: { remoteJid: PN } },
      PN,
      depsIdentidade()
    ),
    error => error.code === 'TICO_FAZENDA_APENAS_GRUPO'
  );
});

test('a reserva exige que todos os canteiros escolhidos ainda estejam vazios', () => {
  const fazenda = { _id: 'fazenda-1', idGrupo: GRUPO };
  const filtro = _helpers.criarFiltroReserva(fazenda, [1, 3], 'batata', 2);
  assert.equal(filtro._id, fazenda._id);
  assert.equal(filtro.idGrupo, GRUPO);
  assert.deepEqual(filtro.$and, [
    { canteiros: { $elemMatch: { numero: 1, estado: 'vazio' } } },
    { canteiros: { $elemMatch: { numero: 3, estado: 'vazio' } } },
    { 'sementes.batata': { $gte: 2 } },
  ]);
});

test('o snapshot de plantio grava datas, custo, recompensa e IDs independentes', () => {
  let id = 0;
  const cultura = require('../../../../src/config/fazenda').CULTURAS_FAZENDA.milho;
  const resultado = _helpers.criarAtualizacaoPlantio([1, 2], cultura, DATA, () => `plantio-${++id}`);
  assert.equal(resultado.plantios.length, 2);
  assert.notEqual(resultado.plantios[0].plantioId, resultado.plantios[1].plantioId);
  assert.equal(resultado.plantios[0].maturacaoEm.getTime(), DATA.getTime() + cultura.tempoMs);
  assert.equal(resultado.atualizacao['canteiros.0.estado'], 'plantado');
  assert.equal(resultado.atualizacao['canteiros.1.recompensaBruta'], cultura.recompensaBruta);
});

test('fusão de fazendas PN/LID preserva plantações em canteiros diferentes', () => {
  const vazios = FazendaGrupo.criarCanteirosVazios();
  const fazendas = [
    { canteiros: [{ ...vazios[0], estado: 'plantado', plantioId: 'plantio-1', culturaKey: 'milho' }] },
    { canteiros: [{ ...vazios[0] }, { ...vazios[1], estado: 'plantado', plantioId: 'plantio-2', culturaKey: 'uva' }] },
  ];
  const resultado = _helpers.mesclarCanteirosFazendas(fazendas);
  assert.equal(resultado[0].plantioId, 'plantio-1');
  assert.equal(resultado[1].plantioId, 'plantio-2');
  assert.equal(resultado[2].estado, 'vazio');
});

test('fusão de fazendas bloqueia duas plantações diferentes no mesmo canteiro', () => {
  assert.throws(
    () => _helpers.mesclarCanteirosFazendas([
      { canteiros: [{ numero: 1, estado: 'plantado', plantioId: 'a' }] },
      { canteiros: [{ numero: 1, estado: 'plantado', plantioId: 'b' }] },
    ]),
    error => error.code === 'TICO_FAZENDA_IDENTIDADE_CONFLITANTE'
  );
});

function criarAmbiente({ saldo = 10000, rollback = true, canteirosIniciais = null, sementesIniciais = { milho: 3, batata: 1 } } = {}) {
  const estado = {
    fazenda: null,
    saldo,
    debitos: [],
    consultasCarteira: 0,
  };

  const clone = value => structuredClone(value);
  const Model = {
    criarCanteirosVazios: FazendaGrupo.criarCanteirosVazios,
    find() {
      return {
        session() { return this; },
        async lean() { return estado.fazenda ? [clone(estado.fazenda)] : []; },
      };
    },
    async findOneAndUpdate(filtro, update) {
      if (update.$setOnInsert) {
        if (!estado.fazenda) {
          estado.fazenda = {
            _id: 'fazenda-1',
            idWhatsApp: update.$setOnInsert.idWhatsApp,
            idGrupo: update.$setOnInsert.idGrupo,
            aliasesIdentidade: clone(update.$setOnInsert.aliasesIdentidade),
            sementes: clone(sementesIniciais),
            canteiros: clone(canteirosIniciais || update.$setOnInsert.canteiros),
          };
        }
        return clone(estado.fazenda);
      }

      if (update.$addToSet) {
        const novos = update.$addToSet.aliasesIdentidade.$each;
        estado.fazenda.aliasesIdentidade = [...new Set([...estado.fazenda.aliasesIdentidade, ...novos])];
        return clone(estado.fazenda);
      }

      if (update.$set && filtro.$and) {
        const condicoesCanteiros = filtro.$and.filter(condicao => condicao.canteiros);
        const todosVazios = condicoesCanteiros.every(condicao => {
          const elem = condicao.canteiros.$elemMatch;
          return estado.fazenda.canteiros.some(c =>
            c.numero === elem.numero && c.estado === elem.estado
          );
        });
        const condicaoSementes = filtro.$and.find(condicao => Object.keys(condicao).some(chave => chave.startsWith('sementes.')));
        const chaveSementes = condicaoSementes ? Object.keys(condicaoSementes)[0].slice('sementes.'.length) : null;
        const sementesSuficientes = !condicaoSementes ||
          (Number(estado.fazenda.sementes?.[chaveSementes] || 0) >= condicaoSementes['sementes.' + chaveSementes].$gte);
        if (!todosVazios || !sementesSuficientes) return null;

        for (const [caminho, valor] of Object.entries(update.$set)) {
          const [, indiceRaw, campo] = caminho.split('.');
          estado.fazenda.canteiros[Number(indiceRaw)][campo] = clone(valor);
        }
        for (const [caminho, valor] of Object.entries(update.$inc || {})) {
          const [, chave] = caminho.split('.');
          estado.fazenda.sementes[chave] = Number(estado.fazenda.sementes[chave] || 0) + valor;
        }
        return clone(estado.fazenda);
      }

      throw new Error('Operação de modelo falsa não reconhecida.');
    },
  };

  const session = {
    async withTransaction(callback) {
      const antesFazenda = clone(estado.fazenda);
      const antesSaldo = estado.saldo;
      const antesDebitos = clone(estado.debitos);
      try {
        return await callback();
      } catch (error) {
        if (rollback) {
          estado.fazenda = antesFazenda;
          estado.saldo = antesSaldo;
          estado.debitos = antesDebitos;
        }
        throw error;
      }
    },
    async endSession() {},
  };

  const servico = criarServicoPlantio({
    FazendaGrupo: Model,
    mongoose: { startSession: async () => session },
    getCarteira: async () => { estado.consultasCarteira += 1; },
    alterarGold: async (userId, groupId, valor, descricao, options) => {
      assert.ok(options.session);
      if (estado.saldo < Math.abs(valor)) throw new RangeError('saldo insuficiente');
      estado.saldo += valor;
      estado.debitos.push({ userId, groupId, valor, descricao });
      return { gold: estado.saldo };
    },
    ...depsIdentidade(),
    agora: () => DATA,
    gerarId: (() => { let i = 0; return () => `plantio-${++i}`; })(),
  });

  return { estado, servico };
}

test('planta até três culturas e consome as sementes compradas sem nova cobrança', async () => {
  const { estado, servico } = criarAmbiente({ saldo: 1000, sementesIniciais: { milho: 3 } });
  const resultado = await servico.plantar(
    { key: { remoteJid: GRUPO, participant: PN } },
    GRUPO,
    'milho 3'
  );

  assert.deepEqual(resultado.plantios.map(p => p.numero), [1, 2, 3]);
  assert.equal(resultado.sementesConsumidas, 3);
  assert.equal(estado.fazenda.sementes.milho, 0);
  assert.equal(estado.saldo, 1000);
  assert.equal(estado.debitos.length, 0);
  assert.ok(estado.fazenda.canteiros.every(c => c.estado === 'plantado'));
});

test('quando existem menos canteiros livres, planta apenas nos disponíveis', async () => {
  const vazios = FazendaGrupo.criarCanteirosVazios();
  const canteiros = [
    { ...vazios[0], estado: 'plantado', plantioId: 'existente', culturaKey: 'uva' },
    vazios[1],
    vazios[2],
  ];
  const { estado, servico } = criarAmbiente({ saldo: 1000, canteirosIniciais: canteiros, sementesIniciais: { milho: 2 } });
  const resultado = await servico.plantar(
    { key: { remoteJid: GRUPO, participant: PN } },
    GRUPO,
    'milho 3'
  );

  assert.deepEqual(resultado.plantios.map(p => p.numero), [2, 3]);
  assert.equal(resultado.sementesConsumidas, 2);
  assert.equal(estado.fazenda.sementes.milho, 0);
  assert.equal(estado.saldo, 1000);
});

test('sementes insuficientes não ocupam canteiros nem debitam Pratas', async () => {
  const { estado, servico } = criarAmbiente({ saldo: 100, sementesIniciais: { milho: 1 } });
  await assert.rejects(
    servico.plantar(
      { key: { remoteJid: GRUPO, participant: PN } },
      GRUPO,
      'milho 3'
    ),
    error => error.code === 'TICO_FAZENDA_SEMENTES_INSUFICIENTES'
  );
  assert.equal(estado.fazenda, null);
  assert.equal(estado.saldo, 100);
  assert.equal(estado.debitos.length, 0);
});


test('duas plantações simultâneas nunca ocupam o mesmo canteiro', async () => {
  const { estado, servico } = criarAmbiente({ saldo: 2000, rollback: false, sementesIniciais: { milho: 1, batata: 1 } });
  const mensagem = { key: { remoteJid: GRUPO, participant: PN } };

  const resultados = await Promise.all([
    servico.plantar(mensagem, GRUPO, 'milho'),
    servico.plantar(mensagem, GRUPO, 'batata'),
  ]);

  const numeros = resultados.flatMap(resultado => resultado.plantios.map(plantio => plantio.numero));
  assert.equal(new Set(numeros).size, 2);
  assert.deepEqual([...numeros].sort(), [1, 2]);
  assert.equal(estado.debitos.length, 0);
  assert.equal(estado.saldo, 2000);
  assert.equal(estado.fazenda.sementes.milho, 0);
  assert.equal(estado.fazenda.sementes.batata, 0);
  assert.equal(estado.fazenda.canteiros.filter(canteiro => canteiro.estado === 'plantado').length, 2);
});


test('o plantio não consulta nem altera a carteira: a cobrança ocorre na compra', async () => {
  const { estado, servico } = criarAmbiente({ saldo: 1000, sementesIniciais: { milho: 1 } });
  await servico.plantar(
    { key: { remoteJid: GRUPO, participant: PN } },
    GRUPO,
    'milho'
  );
  assert.equal(estado.consultasCarteira, 0);
  assert.equal(estado.debitos.length, 0);
  assert.equal(estado.saldo, 1000);
});


test('formata correctamente o nome da moeda no singular e no plural', () => {
  assert.equal(_helpers.formatarPratas(1), '1 Prata');
  assert.equal(_helpers.formatarPratas(2), '2 Pratas');
});
