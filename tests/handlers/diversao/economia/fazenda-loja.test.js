'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { LISTA_CULTURAS_FAZENDA } = require('../../../../src/config/fazenda');
const {
  handleLojaSementes,
  criarServicoCompraSementes,
  _helpers,
} = require('../../../../src/handlers/diversao/economia/fazenda-loja');

const GRUPO = '120363000000000000@g.us';
const PRIVADO = '5565993354137@s.whatsapp.net';
const msgGrupo = { key: { remoteJid: GRUPO, participant: PRIVADO } };

function criarSocket() {
  const chamadas = [];
  return {
    chamadas,
    sock: {
      async sendMessage(...args) {
        chamadas.push(args);
        return {};
      },
    },
  };
}

function obterLinhasNativeFlow(chamada) {
  const botoes = chamada[1]?.interactive?.nativeFlow?.buttons || [];
  const lista = botoes.find(botao => botao.type === 'single_select');
  return lista?.sections?.flatMap(secao => secao.rows) || [];
}

test('a página 1 apresenta nove culturas e a opção para avançar', async () => {
  const { chamadas, sock } = criarSocket();

  await handleLojaSementes(sock, msgGrupo, GRUPO, '!');

  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0][0], GRUPO);
  const interactive = chamadas[0][1].interactive;
  assert.equal(interactive.header.title, '🌱 LOJA DE SEMENTES');
  assert.equal(interactive.nativeFlow.buttons[0].type, 'single_select');

  const rows = obterLinhasNativeFlow(chamadas[0]);
  assert.equal(rows.length, 10, 'nove culturas e uma opção de paginação');
  assert.deepEqual(
    rows.slice(0, 9).map(row => row.id),
    LISTA_CULTURAS_FAZENDA.slice(0, 9).map(cultura => 'tico:fazenda:cultura:' + cultura.key + ':1')
  );
  assert.equal(rows[9].id, 'tico:fazenda:page:2');
  assert.match(rows[0].description, /50min/u);
  assert.match(rows[0].description, /80 Pratas/u);
  assert.match(interactive.body, /adiciona sementes ao inventário/u);
  assert.match(interactive.body, /consome sementes do estoque/u);
  assert.match(interactive.body, /recompensa indicada é bruta/u);
});

test('a página 2 apresenta as sete culturas restantes e o retorno', async () => {
  const { chamadas, sock } = criarSocket();

  await handleLojaSementes(sock, msgGrupo, GRUPO, '!', 'pagina 2');

  assert.equal(chamadas.length, 1);
  const rows = obterLinhasNativeFlow(chamadas[0]);
  assert.equal(rows.length, 8, 'sete culturas e uma opção para voltar');
  assert.deepEqual(
    rows.slice(0, 7).map(row => row.id),
    LISTA_CULTURAS_FAZENDA.slice(9).map(cultura => 'tico:fazenda:cultura:' + cultura.key + ':2')
  );
  assert.equal(rows[7].id, 'tico:fazenda:page:1');
  assert.equal(chamadas[0][1].interactive.header.subtitle, 'Página 2 de 2 · 16 culturas');
});

test('selecionar uma cultura apresenta detalhes e mantém a navegação de retorno', async () => {
  const { chamadas, sock } = criarSocket();

  await handleLojaSementes(sock, msgGrupo, GRUPO, '!', 'cultura pitaya 2');

  assert.equal(chamadas.length, 1);
  const interactive = chamadas[0][1].interactive;
  assert.equal(interactive.header.title, '🌱 DETALHES DA CULTURA');
  assert.match(interactive.header.subtitle, /Pitaya/u);
  assert.match(interactive.body, /1d/u);
  assert.match(interactive.body, /2\.700 Pratas/u);
  assert.match(interactive.body, /11\.400 Pratas/u);
  assert.match(interactive.body, /\+380 XP/u);
  assert.match(interactive.body, /!plantar pitaya \[quantidade\]/u);
  assert.match(interactive.body, /sementes compradas ficam no seu inventário/u);
  assert.match(interactive.body, /!invfazenda/u);

  const rows = obterLinhasNativeFlow(chamadas[0]);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.slice(0, 3).map(row => row.id), [
    'tico:fazenda:comprar:pitaya:1:2',
    'tico:fazenda:comprar:pitaya:2:2',
    'tico:fazenda:comprar:pitaya:3:2',
  ]);
  assert.match(rows[0].description, /2\.700 Pratas/u);
  assert.equal(rows[3].id, 'tico:fazenda:page:2');
});

test('a loja apresenta as 16 culturas a partir do catálogo central, em duas páginas', () => {
  assert.equal(LISTA_CULTURAS_FAZENDA.length, 16);
  assert.equal(_helpers.TAMANHO_PAGINA, 9);
  assert.equal(_helpers.obterPaginaCulturas(1).length, 9);
  assert.equal(_helpers.obterPaginaCulturas(2).length, 7);
  assert.deepEqual(
    [..._helpers.obterPaginaCulturas(1), ..._helpers.obterPaginaCulturas(2)],
    LISTA_CULTURAS_FAZENDA
  );
});

test('o handler não apresenta a loja em conversas privadas', async () => {
  const chamadas = [];
  const sock = {
    async sendMessage(...args) {
      chamadas.push(args);
    },
  };
  const msg = { key: { remoteJid: PRIVADO } };

  await handleLojaSementes(sock, msg, PRIVADO, '!');

  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0][0], PRIVADO);
  assert.match(chamadas[0][1].text, /só pode/u);
  assert.match(chamadas[0][1].text, /dentro de/u);
});

test('falha no Native Flow gera apenas aviso curto, sem catálogo textual de fallback', async () => {
  const chamadas = [];
  let primeira = true;
  const sock = {
    async sendMessage(...args) {
      if (primeira) {
        primeira = false;
        throw new Error('falha Native Flow simulada');
      }
      chamadas.push(args);
      return {};
    },
  };

  await handleLojaSementes(sock, msgGrupo, GRUPO, '!');

  assert.equal(chamadas.length, 1);
  assert.match(chamadas[0][1].text, /navegação/u);
  assert.match(chamadas[0][1].text, /interativa/u);
  assert.doesNotMatch(chamadas[0][1].text, /Pitaya|Morango|Catálogo de culturas/u);
});


function criarAmbienteCompra({ saldo = 1000 } = {}) {
  const estado = { fazenda: null, saldo, debitos: [], consultasCarteira: 0 };
  const clone = value => structuredClone(value);
  const Model = {
    criarCanteirosVazios: require('../../../../src/models/FazendaGrupo').criarCanteirosVazios,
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
            _id: 'fazenda-compra-1',
            idWhatsApp: update.$setOnInsert.idWhatsApp,
            idGrupo: update.$setOnInsert.idGrupo,
            aliasesIdentidade: clone(update.$setOnInsert.aliasesIdentidade),
            sementes: {},
            canteiros: clone(update.$setOnInsert.canteiros),
          };
        }
        return clone(estado.fazenda);
      }
      if (update.$addToSet) {
        const novos = update.$addToSet.aliasesIdentidade.$each;
        estado.fazenda.aliasesIdentidade = [...new Set([...estado.fazenda.aliasesIdentidade, ...novos])];
        return clone(estado.fazenda);
      }
      if (update.$inc) {
        for (const [caminho, valor] of Object.entries(update.$inc)) {
          const culturaKey = caminho.split('.')[1];
          estado.fazenda.sementes[culturaKey] = Number(estado.fazenda.sementes[culturaKey] || 0) + valor;
        }
        return clone(estado.fazenda);
      }
      throw new Error('Operação de compra simulada desconhecida.');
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
        estado.fazenda = antesFazenda;
        estado.saldo = antesSaldo;
        estado.debitos = antesDebitos;
        throw error;
      }
    },
    async endSession() {},
  };

  const servico = criarServicoCompraSementes({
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
    normalizarJid: value => value,
    isGroupJid: value => String(value).endsWith('@g.us'),
    normalizarJidUsuario: value => typeof value === 'string' && value.includes('@') ? value : null,
    resolveMessageIdentity: async () => ({
      senderJid: PRIVADO,
      canonicalUserId: PRIVADO,
      verifiedIdentityMappings: [],
    }),
    resolveIdentityAliases: async values => values,
  });

  return { estado, servico };
}

test('comprar sementes debita Pratas e adiciona a quantidade ao estoque na mesma transação', async () => {
  const { estado, servico } = criarAmbienteCompra({ saldo: 1000 });
  const resultado = await servico.comprar(msgGrupo, GRUPO, 'batata', 2);

  assert.equal(resultado.quantidade, 2);
  assert.equal(resultado.custoTotal, 220);
  assert.equal(resultado.estoque, 2);
  assert.equal(estado.fazenda.sementes.batata, 2);
  assert.equal(estado.saldo, 780);
  assert.equal(estado.debitos.length, 1);
  assert.equal(estado.debitos[0].valor, -220);
  assert.equal(estado.consultasCarteira, 1);
});

test('compra sem saldo suficiente reverte a operação e não adiciona sementes', async () => {
  const { estado, servico } = criarAmbienteCompra({ saldo: 100 });

  await assert.rejects(
    servico.comprar(msgGrupo, GRUPO, 'batata', 1),
    error => error instanceof RangeError
  );

  assert.equal(estado.fazenda, null);
  assert.equal(estado.saldo, 100);
  assert.equal(estado.debitos.length, 0);
});

test('a compra rejeita cultura desconhecida e quantidades fora do limite', async () => {
  const { servico } = criarAmbienteCompra();

  await assert.rejects(
    servico.comprar(msgGrupo, GRUPO, 'banana', 1),
    error => error.code === 'TICO_FAZENDA_COMPRA_INVALIDA'
  );
  await assert.rejects(
    servico.comprar(msgGrupo, GRUPO, 'batata', 100),
    error => error.code === 'TICO_FAZENDA_COMPRA_INVALIDA'
  );
});
