'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const FazendaColheita = require('../../../../src/models/FazendaColheita');
const { criarServicoColheita, _helpers } = require('../../../../src/handlers/diversao/economia/fazenda-colheita');

const GRUPO = '120363000000000000@g.us';
const PN = '5565993354137@s.whatsapp.net';
const AGORA = new Date('2026-12-26T16:00:00.000Z');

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

function criarCanteiro(numero, dados = {}) {
  return {
    numero,
    estado: 'vazio',
    plantioId: null,
    culturaKey: null,
    plantadaEm: null,
    maturacaoEm: null,
    custoSementes: 0,
    recompensaBruta: 0,
    xpRecompensa: 0,
    colheitaRequestId: null,
    ...dados,
  };
}

function criarAmbiente({ falharLiquidacao = false, semMultiplicador = false } = {}) {
  const estado = {
    fazenda: {
      _id: 'fazenda-1',
      idWhatsApp: PN,
      idGrupo: GRUPO,
      aliasesIdentidade: [PN],
      canteiros: [
        criarCanteiro(1, {
          estado: 'plantado',
          plantioId: 'plantio-milho-1',
          culturaKey: 'milho',
          plantadaEm: new Date('2026-12-26T15:00:00.000Z'),
          maturacaoEm: new Date('2026-12-26T15:50:00.000Z'),
          custoSementes: 80,
          recompensaBruta: 220,
          xpRecompensa: 14,
        }),
        criarCanteiro(2, {
          estado: 'plantado',
          plantioId: 'plantio-batata-2',
          culturaKey: 'batata',
          plantadaEm: new Date('2026-12-26T15:30:00.000Z'),
          maturacaoEm: new Date('2026-12-26T16:40:00.000Z'),
          custoSementes: 110,
          recompensaBruta: 320,
          xpRecompensa: 22,
        }),
        criarCanteiro(3),
      ],
    },
    ledger: [],
    saldo: 100,
    impostoTotal: 0,
    xp: 0,
    chamadasLiquidacao: [],
    chamadasXp: [],
    consultasCarteira: 0,
  };

  const clone = value => structuredClone(value);
  const matches = (canteiro, requisito) => {
    const filtro = requisito.canteiros.$elemMatch;
    if (canteiro.numero !== filtro.numero || canteiro.estado !== filtro.estado) return false;
    if (filtro.plantioId && canteiro.plantioId !== filtro.plantioId) return false;
    if (filtro.colheitaRequestId && canteiro.colheitaRequestId !== filtro.colheitaRequestId) return false;
    if (filtro.maturacaoEm?.$lte && new Date(canteiro.maturacaoEm) > new Date(filtro.maturacaoEm.$lte)) return false;
    return true;
  };

  const Model = {
    async findOneAndUpdate(filtro, update) {
      const todosCorrespondem = (filtro.$and || []).every(requisito =>
        estado.fazenda.canteiros.some(canteiro => matches(canteiro, requisito))
      );
      if (!todosCorrespondem) return null;

      for (const [caminho, valor] of Object.entries(update.$set || {})) {
        const [, indice, campo] = caminho.split('.');
        estado.fazenda.canteiros[Number(indice)][campo] = clone(valor);
      }
      return clone(estado.fazenda);
    },
  };

  let filaTransacoes = Promise.resolve();
  const mongo = {
    async startSession() {
      return {
        async withTransaction(callback) {
          const anterior = filaTransacoes;
          let liberar;
          filaTransacoes = new Promise(resolve => { liberar = resolve; });
          await anterior;
          const snapshot = clone(estado);
          try {
            await callback();
          } catch (error) {
            Object.assign(estado, snapshot);
            throw error;
          } finally {
            liberar();
          }
        },
        async endSession() {},
      };
    },
  };

  const Ledger = {
    async create(documentos, options) {
      assert.ok(options.session);
      for (const doc of documentos) {
        if (estado.ledger.some(item =>
          item.idGrupo === doc.idGrupo && item.plantioId === doc.plantioId
        )) {
          const error = new Error('duplicate key');
          error.code = 11000;
          throw error;
        }
      }
      estado.ledger.push(...clone(documentos));
      return documentos;
    },
  };

  const plantioService = {
    async obterOuCriarFazenda(contexto, session) {
      assert.ok(session);
      return clone(estado.fazenda);
    },
  };

  const servico = criarServicoColheita({
    FazendaGrupo: Model,
    FazendaColheita: Ledger,
    mongoose: mongo,
    getCarteira: async () => { estado.consultasCarteira += 1; },
    plantioService,
    aplicarMultiplicadorRecompensa: async (_grupo, valor) =>
      semMultiplicador ? valor : Math.floor(valor * 1.1),
    liquidarRenda: async (userId, groupId, bruto, baseTributavel, origem, options) => {
      assert.ok(options.session);
      assert.ok(options.requestId.startsWith('fazenda-colheita:'));
      estado.chamadasLiquidacao.push({ userId, groupId, bruto, baseTributavel, origem, requestId: options.requestId });
      if (falharLiquidacao) throw new Error('falha simulada na liquidação fiscal');
      const imposto = Math.round(bruto * 0.1);
      const liquido = bruto - imposto;
      estado.saldo += liquido;
      estado.impostoTotal += imposto;
      return { bruto, imposto, irpf: imposto, adicional: 0, liquido };
    },
    incrementarXp: async (userId, groupId, amount, options) => {
      assert.ok(options.session);
      estado.chamadasXp.push({ userId, groupId, amount });
      estado.xp += amount;
      return { levelUp: false };
    },
    ...depsIdentidade(),
    agora: () => AGORA,
  });

  return { estado, servico };
}

test('o índice único da colheita protege cada plantio e cada requestId no grupo', () => {
  const indices = FazendaColheita.schema.indexes();
  assert.ok(indices.some(([campos, opcoes]) =>
    campos.idGrupo === 1 && campos.plantioId === 1 && opcoes.unique === true
  ));
  assert.ok(indices.some(([campos, opcoes]) =>
    campos.idGrupo === 1 && campos.requestId === 1 && opcoes.unique === true
  ));
});

test('a reserva da colheita exige o plantio correcto e maturação até ao instante da colheita', () => {
  const maturacao = new Date('2026-12-26T15:50:00.000Z');
  const agora = new Date('2026-12-26T16:00:00.000Z');
  const resultado = _helpers.montarClaim(
    { _id: 'fazenda-1', idGrupo: GRUPO },
    [{
      numero: 1,
      plantioId: 'plantio-1',
      maturacaoEm: maturacao,
      requestId: 'fazenda-colheita:plantio-1',
    }],
    agora
  );
  const requisito = resultado.filtro.$and[0].canteiros.$elemMatch;
  assert.equal(requisito.estado, 'plantado');
  assert.equal(requisito.plantioId, 'plantio-1');
  assert.equal(requisito.maturacaoEm.$lte, agora);
  assert.equal(resultado.atualizacao['canteiros.0.estado'], 'colhendo');
  assert.equal(
    resultado.atualizacao['canteiros.0.colheitaRequestId'],
    'fazenda-colheita:plantio-1'
  );
});

test('a limpeza só liberta o canteiro que ainda possui o claim da colheita', () => {
  const resultado = _helpers.montarLimpeza(
    { _id: 'fazenda-1', idGrupo: GRUPO },
    [{
      canteiro: 2,
      plantioId: 'plantio-2',
      requestId: 'fazenda-colheita:plantio-2',
    }]
  );
  assert.equal(resultado.filtro.$and[0].canteiros.$elemMatch.estado, 'colhendo');
  assert.equal(resultado.filtro.$and[0].canteiros.$elemMatch.plantioId, 'plantio-2');
  assert.equal(resultado.atualizacao['canteiros.1.estado'], 'vazio');
  assert.equal(resultado.atualizacao['canteiros.1.plantioId'], null);
  assert.equal(resultado.atualizacao['canteiros.1.colheitaRequestId'], null);
});

test('colheita paga apenas culturas maduras, aplica imposto e entrega XP', async () => {
  const { estado, servico } = criarAmbiente();
  const resultado = await servico.colher(
    { key: { remoteJid: GRUPO, participant: PN } },
    GRUPO
  );

  assert.equal(resultado.colheitas.length, 1);
  assert.equal(resultado.colheitas[0].canteiro, 1);
  assert.equal(resultado.colheitas[0].recompensaBruta, 242);
  assert.equal(resultado.colheitas[0].imposto, 24);
  assert.equal(resultado.colheitas[0].liquido, 218);
  assert.equal(resultado.colheitas[0].xp, 14);
  assert.equal(estado.saldo, 318);
  assert.equal(estado.impostoTotal, 24);
  assert.equal(estado.xp, 14);
  assert.equal(estado.ledger.length, 1);
  assert.equal(estado.ledger[0].requestId, 'fazenda-colheita:plantio-milho-1');
  assert.equal(estado.ledger[0].plantioId, 'plantio-milho-1');
  assert.equal(estado.fazenda.canteiros[0].estado, 'vazio');
  assert.equal(estado.fazenda.canteiros[1].estado, 'plantado');
  assert.equal(resultado.pendentes.length, 1);
});

test('repetir a colheita não paga novamente nem duplica imposto ou XP', async () => {
  const { estado, servico } = criarAmbiente();
  const mensagem = { key: { remoteJid: GRUPO, participant: PN } };

  const primeira = await servico.colher(mensagem, GRUPO);
  const segunda = await servico.colher(mensagem, GRUPO);

  assert.equal(primeira.colheitas.length, 1);
  assert.equal(segunda.colheitas.length, 0);
  assert.equal(estado.ledger.length, 1);
  assert.equal(estado.saldo, 318);
  assert.equal(estado.impostoTotal, 24);
  assert.equal(estado.xp, 14);
  assert.equal(estado.chamadasLiquidacao.length, 1);
  assert.equal(estado.chamadasXp.length, 1);
});

test('duas colheitas concorrentes não conseguem pagar o mesmo plantio', async () => {
  const { estado, servico } = criarAmbiente({ semMultiplicador: true });
  const mensagem = { key: { remoteJid: GRUPO, participant: PN } };
  const resultados = await Promise.all([
    servico.colher(mensagem, GRUPO),
    servico.colher(mensagem, GRUPO),
  ]);

  assert.equal(resultados.reduce((soma, resultado) => soma + resultado.colheitas.length, 0), 1);
  assert.equal(estado.ledger.length, 1);
  assert.equal(estado.chamadasLiquidacao.length, 1);
  assert.equal(estado.chamadasXp.length, 1);
  assert.equal(estado.saldo, 298);
  assert.equal(estado.impostoTotal, 22);
  assert.equal(estado.xp, 14);
});

test('falha durante a liquidação reverte claim, ledger e XP na transação', async () => {
  const { estado, servico } = criarAmbiente({ falharLiquidacao: true });

  await assert.rejects(
    servico.colher({ key: { remoteJid: GRUPO, participant: PN } }, GRUPO),
    /falha simulada/u
  );

  assert.equal(estado.fazenda.canteiros[0].estado, 'plantado');
  assert.equal(estado.fazenda.canteiros[0].colheitaRequestId, null);
  assert.equal(estado.ledger.length, 0);
  assert.equal(estado.saldo, 100);
  assert.equal(estado.impostoTotal, 0);
  assert.equal(estado.xp, 0);
});

test('quando nenhuma cultura amadureceu, informa a próxima data sem liquidar renda', async () => {
  const { estado, servico } = criarAmbiente();
  estado.fazenda.canteiros[0].maturacaoEm = new Date('2026-12-26T17:00:00.000Z');

  const resultado = await servico.colher(
    { key: { remoteJid: GRUPO, participant: PN } },
    GRUPO
  );

  assert.equal(resultado.colheitas.length, 0);
  assert.equal(resultado.pendentes.length, 2);
  assert.equal(estado.chamadasLiquidacao.length, 0);
  assert.equal(estado.xp, 0);
});
