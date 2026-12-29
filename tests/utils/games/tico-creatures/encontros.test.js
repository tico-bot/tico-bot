'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const catalogo = require('../../../../src/config/tico-creatures');
const {
  MAX_TENTATIVAS,
  CHANCES_BASE,
  HABITATS_REGULARES,
  calcularChanceCaptura,
  selecionarEspecieParaHabitat,
  proximoHabitat,
  criarSistemaEncontros,
} = require('../../../../src/utils/games/tico-creatures/encontros');

function clonar(valor) {
  return valor === undefined ? undefined : structuredClone(valor);
}

function compararValor(valor, condicao) {
  if (condicao && typeof condicao === 'object' && !(condicao instanceof Date) && !Array.isArray(condicao)) {
    for (const [operador, esperado] of Object.entries(condicao)) {
      if (operador === '$ne') {
        if (Array.isArray(valor) ? valor.includes(esperado) : valor === esperado) return false;
      } else if (operador === '$in') {
        if (!esperado.includes(valor)) return false;
      } else if (operador === '$lt' && !(valor < esperado)) return false;
      else if (operador === '$lte' && !(new Date(valor).getTime() <= new Date(esperado).getTime())) return false;
      else if (operador === '$gt' && !(new Date(valor).getTime() > new Date(esperado).getTime())) return false;
    }
    return true;
  }
  return valor === condicao;
}

function corresponde(documento, filtro) {
  return Object.entries(filtro).every(([campo, valor]) => {
    if (campo === '$or') return valor.some(alternativa => corresponde(documento, alternativa));
    return compararValor(documento[campo], valor);
  });
}

function criarModeloMemoria() {
  const encontros = [];
  const criaturas = [];
  let falharProximaCriacaoDeCriatura = false;

  const EncounterModel = {
    findOne(filtro) {
      let ordenacao = null;
      const consulta = {
        sort(valor) { ordenacao = valor; return consulta; },
        async lean() {
          let encontrados = encontros.filter(item => corresponde(item, filtro));
          if (ordenacao?.createdAt) {
            encontrados = [...encontrados].sort((a, b) =>
              new Date(b.createdAt) - new Date(a.createdAt)
            );
          }
          return clonar(encontrados[0] || null);
        },
      };
      return consulta;
    },
    async create(dados) {
      if (dados.activeSlot && encontros.some(item => item.groupId === dados.groupId && item.activeSlot)) {
        const erro = new Error('índice único de encontro activo');
        erro.code = 11000;
        throw erro;
      }
      const criado = {
        attemptCount: 0,
        attemptedOwnerKeys: [],
        attempts: [],
        ...clonar(dados),
        createdAt: new Date(dados.encounteredAt),
      };
      encontros.push(criado);
      return clonar(criado);
    },
    async findOneAndUpdate(filtro, atualizacao) {
      const documento = encontros.find(item => corresponde(item, filtro));
      if (!documento) return null;
      Object.assign(documento, clonar(atualizacao.$set || {}));
      for (const campo of Object.keys(atualizacao.$unset || {})) delete documento[campo];
      for (const [campo, valor] of Object.entries(atualizacao.$inc || {})) {
        documento[campo] = (documento[campo] || 0) + valor;
      }
      for (const [campo, valor] of Object.entries(atualizacao.$push || {})) {
        documento[campo] ||= [];
        documento[campo].push(clonar(valor));
      }
      for (const [campo, valor] of Object.entries(atualizacao.$addToSet || {})) {
        documento[campo] ||= [];
        if (!documento[campo].includes(valor)) documento[campo].push(valor);
      }
      return clonar(documento);
    },
  };

  const CreatureModel = {
    findOne(filtro) {
      return {
        async lean() {
          return clonar(criaturas.find(item => corresponde(item, filtro)) || null);
        },
      };
    },
    async create(dados) {
      if (falharProximaCriacaoDeCriatura) {
        falharProximaCriacaoDeCriatura = false;
        throw new Error('falha simulada de persistência do indivíduo');
      }
      if (dados.encounterId && criaturas.some(item => item.encounterId === dados.encounterId)) {
        const erro = new Error('índice único de indivíduo por encontro');
        erro.code = 11000;
        throw erro;
      }
      const criado = { ...clonar(dados), createdAt: new Date() };
      criaturas.push(criado);
      return clonar(criado);
    },
  };

  return {
    EncounterModel,
    CreatureModel,
    encontros,
    criaturas,
    falharProximaCriacao() { falharProximaCriacaoDeCriatura = true; },
  };
}

function criarRelogio() {
  return { valor: new Date('2026-12-16T12:00:00.000Z') };
}

function criarSistema(memoria, relogio, random = () => 0) {
  let sequencia = 0;
  return criarSistemaEncontros({
    EncounterModel: memoria.EncounterModel,
    CreatureModel: memoria.CreatureModel,
    agora: () => new Date(relogio.valor),
    random,
    uuid: () => 'id-' + (++sequencia),
  });
}

const GRUPO = '12345-67890@g.us';
const PESSOA_A = '5511999999991@s.whatsapp.net';
const PESSOA_B = '5511999999992@s.whatsapp.net';
const PESSOA_C = '5511999999993@s.whatsapp.net';

test('as chances e os pesos usam a raridade própria da espécie', () => {
  assert.deepEqual(CHANCES_BASE, { Comum: 75, Incomum: 58, Raro: 38, Singular: 18 });
  assert.equal(calcularChanceCaptura(catalogo.obterEspeciePorId('tc_chama_cendril')), 75);
  assert.equal(calcularChanceCaptura(catalogo.obterEspeciePorId('tc_mare_nacoral')), 58);
  assert.throws(() => calcularChanceCaptura(null), /raridade/u);
  assert.equal(calcularChanceCaptura(catalogo.CATALOGO_ESPECIES[0], 'IRIS'), 85);
  assert.equal(calcularChanceCaptura(catalogo.CATALOGO_ESPECIES[0], 'ECLIPSE'), 95);
  assert.throws(() => calcularChanceCaptura(catalogo.CATALOGO_ESPECIES[0], 'invalida'), /Instrumento especial/u);
});

test('a seleção filtra habitat, redistribui pesos disponíveis e exclui Ruínas do Eco', () => {
  assert.equal(selecionarEspecieParaHabitat('campos-de-braseiro', () => 0).speciesId, 'tc_chama_cendril');
  assert.equal(selecionarEspecieParaHabitat('campos-de-braseiro', () => 0.999999).speciesId, 'tc_chama_fulgorim');
  assert.equal(HABITATS_REGULARES.length, 6);
  assert.equal(proximoHabitat('campos-de-braseiro').habitatId, 'delta-das-conchas');
  assert.equal(proximoHabitat('grutas-de-geodo').habitatId, 'campos-de-braseiro');
  assert.throws(() => selecionarEspecieParaHabitat('ruinas-do-eco'), /espécies regulares/u);
});

test('cria um encontro partilhado, roda o habitat e respeita o cooldown', async () => {
  const memoria = criarModeloMemoria();
  const relogio = criarRelogio();
  const sistema = criarSistema(memoria, relogio, () => 0);

  const primeiro = await sistema.criarEncontro(GRUPO);
  assert.equal(primeiro.status, 'CREATED');
  assert.equal(primeiro.encounter.habitatId, 'campos-de-braseiro');
  assert.equal(primeiro.encounter.speciesId, 'tc_chama_cendril');

  const repetido = await sistema.criarEncontro(GRUPO);
  assert.equal(repetido.status, 'ACTIVE_EXISTS');
  assert.equal(memoria.encontros.length, 1);

  memoria.encontros[0].status = 'EXPIRED';
  memoria.encontros[0].activeSlot = false;
  const cooldown = await sistema.criarEncontro(GRUPO);
  assert.equal(cooldown.status, 'COOLDOWN');
  assert.ok(cooldown.remainingMs > 0);

  relogio.valor = new Date(relogio.valor.getTime() + 30 * 60 * 1000 + 1);
  const seguinte = await sistema.criarEncontro(GRUPO);
  assert.equal(seguinte.status, 'CREATED');
  assert.equal(seguinte.encounter.habitatId, 'delta-das-conchas');
  assert.equal(seguinte.encounter.speciesId, 'tc_mare_lutrim');
  assert.equal(memoria.encontros.filter(item => item.activeSlot).length, 1);
});

test('captura bem-sucedida cria um indivíduo e a repetição da mesma mensagem é idempotente', async () => {
  const memoria = criarModeloMemoria();
  const sistema = criarSistema(memoria, criarRelogio(), () => 0);
  const criado = await sistema.criarEncontro(GRUPO);

  const captura = await sistema.sintonizar({
    encounterId: criado.encounter.encounterId,
    groupId: GRUPO,
    ownerKey: PESSOA_A,
    requestId: 'message-capture-1',
  });

  assert.equal(captura.status, 'CAPTURED');
  assert.equal(captura.encounter.status, 'CAPTURED');
  assert.equal(captura.creature.encounterId, criado.encounter.encounterId);
  assert.equal(captura.creature.ownerKey, PESSOA_A);
  assert.equal(captura.creature.groupId, GRUPO);
  assert.equal(memoria.criaturas.length, 1);
  assert.equal(memoria.encontros[0].attemptCount, 1);

  const repeticao = await sistema.sintonizar({
    encounterId: criado.encounter.encounterId,
    groupId: GRUPO,
    ownerKey: PESSOA_A,
    requestId: 'message-capture-1',
  });
  assert.equal(repeticao.status, 'REPLAYED');
  assert.equal(memoria.criaturas.length, 1);
});

test('uma captura encerrada não pode ser ganha por um segundo jogador', async () => {
  const memoria = criarModeloMemoria();
  const sistema = criarSistema(memoria, criarRelogio(), () => 0);
  const criado = await sistema.criarEncontro(GRUPO);

  await sistema.sintonizar({
    encounterId: criado.encounter.encounterId,
    groupId: GRUPO,
    ownerKey: PESSOA_A,
    requestId: 'winner',
  });
  const segundo = await sistema.sintonizar({
    encounterId: criado.encounter.encounterId,
    groupId: GRUPO,
    ownerKey: PESSOA_B,
    requestId: 'late-contender',
  });

  assert.equal(segundo.status, 'ALREADY_CAPTURED');
  assert.equal(memoria.criaturas.length, 1);
  assert.equal(memoria.criaturas[0].ownerKey, PESSOA_A);
});

test('cada explorador só tenta uma vez e a terceira falha encerra o encontro', async () => {
  const memoria = criarModeloMemoria();
  const sistema = criarSistema(memoria, criarRelogio(), () => 0.999999);
  const criado = await sistema.criarEncontro(GRUPO);

  const primeira = await sistema.sintonizar({
    encounterId: criado.encounter.encounterId, groupId: GRUPO,
    ownerKey: PESSOA_A, requestId: 'failure-a',
  });
  assert.equal(primeira.status, 'FAILED');
  assert.equal(primeira.attemptsRemaining, 2);

  const repetida = await sistema.sintonizar({
    encounterId: criado.encounter.encounterId, groupId: GRUPO,
    ownerKey: PESSOA_A, requestId: 'failure-a-new-message',
  });
  assert.equal(repetida.status, 'ALREADY_TRIED');

  const segunda = await sistema.sintonizar({
    encounterId: criado.encounter.encounterId, groupId: GRUPO,
    ownerKey: PESSOA_B, requestId: 'failure-b',
  });
  assert.equal(segunda.status, 'FAILED');

  const terceira = await sistema.sintonizar({
    encounterId: criado.encounter.encounterId, groupId: GRUPO,
    ownerKey: PESSOA_C, requestId: 'failure-c',
  });
  assert.equal(terceira.status, 'ESCAPED');
  assert.equal(terceira.encounter.activeSlot, false);
  assert.equal(terceira.encounter.attemptCount, MAX_TENTATIVAS);
  assert.equal(memoria.criaturas.length, 0);
});

test('uma reserva abandonada é recuperável depois de expirar', async () => {
  const memoria = criarModeloMemoria();
  const relogio = criarRelogio();
  const sistema = criarSistema(memoria, relogio, () => 0);
  const criado = await sistema.criarEncontro(GRUPO);
  Object.assign(memoria.encontros[0], {
    status: 'RESERVED',
    reservedBy: PESSOA_A,
    reservationToken: 'token-antigo',
    reservationRequestId: 'request-antigo',
    reservationUntil: new Date(relogio.valor.getTime() - 1000),
    reservedChance: 75,
    reservedRoll: 99,
  });

  const resultado = await sistema.sintonizar({
    encounterId: criado.encounter.encounterId,
    groupId: GRUPO,
    ownerKey: PESSOA_B,
    requestId: 'request-novo',
  });
  assert.equal(resultado.status, 'CAPTURED');
  assert.equal(resultado.creature.ownerKey, PESSOA_B);
});

test('a reserva concorrente impede duas tentativas simultâneas no mesmo encontro', async () => {
  const memoria = criarModeloMemoria();
  const sistema = criarSistema(memoria, criarRelogio(), () => 0);
  const criado = await sistema.criarEncontro(GRUPO);

  const resultados = await Promise.all([
    sistema.sintonizar({
      encounterId: criado.encounter.encounterId, groupId: GRUPO,
      ownerKey: PESSOA_A, requestId: 'parallel-a',
    }),
    sistema.sintonizar({
      encounterId: criado.encounter.encounterId, groupId: GRUPO,
      ownerKey: PESSOA_B, requestId: 'parallel-b',
    }),
  ]);

  assert.equal(resultados.filter(item => item.status === 'CAPTURED').length, 1);
  assert.ok(resultados.some(item => ['RESERVED', 'ALREADY_CAPTURED'].includes(item.status))); 
  assert.equal(memoria.criaturas.length, 1);
  assert.equal(memoria.encontros[0].attemptCount, 1);
});

test('uma falha ao criar o indivíduo não perde a captura confirmada e pode ser recuperada', async () => {
  const memoria = criarModeloMemoria();
  const sistema = criarSistema(memoria, criarRelogio(), () => 0);
  const criado = await sistema.criarEncontro(GRUPO);
  memoria.falharProximaCriacao();

  const pendente = await sistema.sintonizar({
    encounterId: criado.encounter.encounterId,
    groupId: GRUPO,
    ownerKey: PESSOA_A,
    requestId: 'recover-me',
  });
  assert.equal(pendente.status, 'CAPTURED_PENDING');
  assert.equal(memoria.encontros[0].status, 'CAPTURED');
  assert.equal(memoria.criaturas.length, 0);

  await sistema.consultarEncontro(GRUPO);
  assert.equal(memoria.criaturas.length, 1);
  assert.equal(memoria.criaturas[0].encounterId, criado.encounter.encounterId);
});

test('um encontro expirado liberta a vaga e deixa de aceitar sintonia', async () => {
  const memoria = criarModeloMemoria();
  const relogio = criarRelogio();
  const sistema = criarSistema(memoria, relogio, () => 0);
  const criado = await sistema.criarEncontro(GRUPO);
  relogio.valor = new Date(relogio.valor.getTime() + 60 * 60 * 1000 + 1);

  const ativo = await sistema.consultarEncontro(GRUPO);
  assert.equal(ativo, null);
  assert.equal(memoria.encontros[0].status, 'EXPIRED');
  assert.equal(memoria.encontros[0].activeSlot, false);
});

test('a cria��o de um novo encontro recupera uma captura anterior pendente', async () => {
  const memoria = criarModeloMemoria();
  const relogio = criarRelogio();
  const sistema = criarSistema(memoria, relogio, () => 0);
  const criado = await sistema.criarEncontro(GRUPO);
  memoria.falharProximaCriacao();

  const pendente = await sistema.sintonizar({
    encounterId: criado.encounter.encounterId,
    groupId: GRUPO,
    ownerKey: PESSOA_A,
    requestId: 'recover-before-next-spawn',
  });
  assert.equal(pendente.status, 'CAPTURED_PENDING');
  assert.equal(memoria.criaturas.length, 0);

  relogio.valor = new Date(relogio.valor.getTime() + 30 * 60 * 1000 + 1);
  const seguinte = await sistema.criarEncontro(GRUPO);

  assert.equal(seguinte.status, 'CREATED');
  assert.equal(memoria.criaturas.length, 1);
  assert.equal(memoria.criaturas[0].encounterId, criado.encounter.encounterId);
  assert.equal(seguinte.encounter.habitatId, 'delta-das-conchas');
});
