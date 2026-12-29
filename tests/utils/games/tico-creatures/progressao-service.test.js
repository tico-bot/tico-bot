'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DURACAO_TREINO_MS,
  XP_POR_TREINO,
  MAX_RESGATES_TREINO_DIA,
  obterPeriodoDiario,
  criarServicoProgressao,
} = require('../../../../src/utils/games/tico-creatures/progressao-service');
const { xpTotalParaNivel } = require('../../../../src/utils/games/tico-creatures/progressao');

const OWNER = '5511999999999@s.whatsapp.net';
const GROUP = '12345-67890@g.us';

function clone(value) {
  return value === undefined ? undefined : structuredClone(value);
}

function comparar(valor, condicao) {
  if (condicao && typeof condicao === 'object' && !(condicao instanceof Date) && !Array.isArray(condicao)) {
    for (const [op, esperado] of Object.entries(condicao)) {
      if (op === '$ne') {
        if (Array.isArray(valor) ? valor.includes(esperado) : valor === esperado) return false;
      } else if (op === '$in') {
        if (!esperado.some(item => item === valor || (item === null && valor === undefined))) return false;
      } else if (op === '$lte') {
        if (new Date(valor).getTime() > new Date(esperado).getTime()) return false;
      } else if (op === '$gt') {
        if (new Date(valor).getTime() <= new Date(esperado).getTime()) return false;
      } else if (op === '$exists') {
        if ((valor !== undefined) !== Boolean(esperado)) return false;
      }
    }
    return true;
  }
  if (valor instanceof Date || condicao instanceof Date) {
    return new Date(valor).getTime() === new Date(condicao).getTime();
  }
  return valor === condicao;
}

function corresponde(documento, filtro) {
  return Object.entries(filtro).every(([campo, condicao]) => {
    if (campo === '$or') return condicao.some(item => corresponde(documento, item));
    return comparar(documento[campo], condicao);
  });
}

function criarQuery(resolver) {
  let ordenacao = null;
  const query = {
    sort(valor) { ordenacao = valor; return query; },
    async lean() {
      const resultado = resolver(ordenacao);
      return clone(resultado);
    },
  };
  return query;
}

function aplicarAtualizacao(documento, update) {
  Object.assign(documento, clone(update.$set || {}));
  for (const [campo, incremento] of Object.entries(update.$inc || {})) {
    documento[campo] = (Number(documento[campo]) || 0) + incremento;
  }
  for (const [campo, valor] of Object.entries(update.$addToSet || {})) {
    documento[campo] ||= [];
    if (!documento[campo].includes(valor)) documento[campo].push(valor);
  }
}

function criarAmbiente({ xp = 0, now = '2026-12-16T12:00:00.000Z' } = {}) {
  const memoria = {
    criaturas: [{
      creatureId: 'creature-1',
      speciesId: 'tc_chama_cendril',
      ownerKey: OWNER,
      groupId: GROUP,
      xp,
      level: 1,
      allocatedStats: { vigor: 0, attack: 0, defense: 0, agility: 0 },
      xpRewardReceipts: [],
      progressionRevision: 0,
      trainingFocus: null,
      createdAt: new Date('2026-12-15T10:00:00.000Z'),
    }],
    treinos: [],
    recompensas: [],
    falharAoMarcarAplicada: false,
  };
  const relogio = { valor: new Date(now) };

  const CreatureModel = {
    findOne(filtro) {
      return criarQuery(() => memoria.criaturas.find(item => corresponde(item, filtro)) || null);
    },
    async findOneAndUpdate(filtro, update) {
      const documento = memoria.criaturas.find(item => corresponde(item, filtro));
      if (!documento) return null;
      aplicarAtualizacao(documento, update);
      return clone(documento);
    },
  };

  const TrainingModel = {
    findOne(filtro) {
      return criarQuery(ordem => {
        const resultados = memoria.treinos.filter(item => corresponde(item, filtro));
        if (ordem?.createdAt === -1) resultados.sort((a, b) => b.createdAt - a.createdAt);
        return resultados[0] || null;
      });
    },
    async create(dados) {
      if (dados.activeSlot && memoria.treinos.some(item =>
        item.creatureId === dados.creatureId && item.activeSlot
      )) {
        const erro = new Error('unique active training');
        erro.code = 11000;
        throw erro;
      }
      const documento = {
        status: 'RUNNING',
        activeSlot: true,
        createdAt: new Date(relogio.valor),
        ...clone(dados),
      };
      memoria.treinos.push(documento);
      return clone(documento);
    },
    async findOneAndUpdate(filtro, update) {
      const documento = memoria.treinos.find(item => corresponde(item, filtro));
      if (!documento) return null;
      aplicarAtualizacao(documento, update);
      return clone(documento);
    },
  };

  const RewardModel = {
    findOne(filtro) {
      return criarQuery(() => memoria.recompensas.find(item => corresponde(item, filtro)) || null);
    },
    async create(dados) {
      const repetida = memoria.recompensas.some(item =>
        item.rewardId === dados.rewardId ||
        (item.sourceType === dados.sourceType && item.sourceId === dados.sourceId &&
          item.ownerKey === dados.ownerKey && item.groupId === dados.groupId &&
          item.creatureId === dados.creatureId && item.rewardType === dados.rewardType) ||
        (dados.sourceType === 'TRAINING' && item.sourceType === 'TRAINING' &&
          item.creatureId === dados.creatureId && item.periodKey === dados.periodKey &&
          item.periodSlot === dados.periodSlot)
      );
      if (repetida) {
        const erro = new Error('duplicate reward key');
        erro.code = 11000;
        throw erro;
      }
      const documento = {
        status: 'PENDING',
        createdAt: new Date(relogio.valor),
        ...clone(dados),
      };
      memoria.recompensas.push(documento);
      return clone(documento);
    },
    async findOneAndUpdate(filtro, update) {
      if (memoria.falharAoMarcarAplicada && update.$set?.status === 'APPLIED') {
        memoria.falharAoMarcarAplicada = false;
        throw new Error('falha simulada após gravar o XP');
      }
      const documento = memoria.recompensas.find(item => corresponde(item, filtro));
      if (!documento) return null;
      aplicarAtualizacao(documento, update);
      return clone(documento);
    },
  };

  let sequencia = 0;
  const servico = criarServicoProgressao({ reserveOwnership: async (_targets, callback) => callback(null),
    CreatureModel,
    TrainingModel,
    RewardModel,
    agora: () => new Date(relogio.valor),
    uuid: () => 'training-' + (++sequencia),
  });

  return { memoria, relogio, servico };
}

async function iniciarEAvancar(ambiente, focus = 'equilibrio') {
  const inicio = await ambiente.servico.iniciarTreino({
    ownerKey: OWNER,
    groupId: GROUP,
    creatureId: 'creature-1',
    focus,
  });
  assert.equal(inicio.status, 'STARTED');
  ambiente.relogio.valor = new Date(ambiente.relogio.valor.getTime() + DURACAO_TREINO_MS);
  return inicio;
}

test('período diário usa o fuso de São Paulo e o treino dura 30 minutos', () => {
  assert.equal(DURACAO_TREINO_MS, 30 * 60 * 1000);
  assert.equal(XP_POR_TREINO, 35);
  assert.equal(MAX_RESGATES_TREINO_DIA, 2);
  assert.equal(obterPeriodoDiario(new Date('2026-12-16T02:30:00.000Z')), '2026-12-15');
  assert.equal(obterPeriodoDiario(new Date('2026-12-16T15:00:00.000Z')), '2026-12-16');
});

test('inicia treino único, mantém o foco e não permite uma segunda sessão activa', async () => {
  const ambiente = criarAmbiente();
  const inicio = await ambiente.servico.iniciarTreino({
    ownerKey: OWNER,
    groupId: GROUP,
    creatureId: 'creature-1',
    focus: 'potencia',
  });
  assert.equal(inicio.status, 'STARTED');
  assert.equal(inicio.session.focus, 'potencia');

  const repetida = await ambiente.servico.iniciarTreino({
    ownerKey: OWNER,
    groupId: GROUP,
    creatureId: 'creature-1',
    focus: 'guarda',
  });
  assert.equal(repetida.status, 'SESSION_EXISTS');
  assert.equal(ambiente.memoria.treinos.length, 1);
});

test('não permite iniciar treino fora da propriedade e valida o foco', async () => {
  const ambiente = criarAmbiente();
  const ausente = await ambiente.servico.iniciarTreino({
    ownerKey: '5511888888888@s.whatsapp.net',
    groupId: GROUP,
    creatureId: 'creature-1',
  });
  assert.equal(ausente.status, 'CREATURE_NOT_FOUND');

  await assert.rejects(
    ambiente.servico.iniciarTreino({
      ownerKey: OWNER, groupId: GROUP, creatureId: 'creature-1', focus: 'sorte',
    }),
    /foco deve ser/u
  );
});

test('o treino não pode ser resgatado antes do prazo e concede 35 XP uma vez depois dele', async () => {
  const ambiente = criarAmbiente({ xp: 25 });
  await ambiente.servico.iniciarTreino({
    ownerKey: OWNER, groupId: GROUP, creatureId: 'creature-1', focus: 'guarda',
  });

  const cedo = await ambiente.servico.resgatarTreino({
    ownerKey: OWNER, groupId: GROUP, creatureId: 'creature-1',
  });
  assert.equal(cedo.status, 'NOT_READY');
  assert.equal(ambiente.memoria.criaturas[0].xp, 25);
  assert.equal(ambiente.memoria.recompensas.length, 0);

  ambiente.relogio.valor = new Date(ambiente.relogio.valor.getTime() + DURACAO_TREINO_MS);
  const resgate = await ambiente.servico.resgatarTreino({
    ownerKey: OWNER, groupId: GROUP, creatureId: 'creature-1',
  });
  assert.equal(resgate.status, 'CLAIMED');
  assert.equal(resgate.xp.xpAnterior, 25);
  assert.equal(resgate.xp.xpAtual, 60);
  assert.equal(resgate.xp.nivelAtual, 2);
  assert.equal(ambiente.memoria.recompensas[0].status, 'APPLIED');
  assert.equal(ambiente.memoria.criaturas[0].xpRewardReceipts.length, 1);

  const repetido = await ambiente.servico.resgatarTreino({
    ownerKey: OWNER, groupId: GROUP, creatureId: 'creature-1',
  });
  assert.equal(repetido.status, 'ALREADY_CLAIMED');
  assert.equal(ambiente.memoria.criaturas[0].xp, 60);
  assert.equal(ambiente.memoria.recompensas.length, 1);
});

test('o limite diário permite dois resgates e bloqueia o terceiro para a mesma criatura', async () => {
  const ambiente = criarAmbiente();

  for (let numero = 1; numero <= 3; numero++) {
    await iniciarEAvancar(ambiente);
    const resultado = await ambiente.servico.resgatarTreino({
      ownerKey: OWNER, groupId: GROUP, creatureId: 'creature-1',
    });
    assert.equal(resultado.status, numero <= 2 ? 'CLAIMED' : 'DAILY_LIMIT');
    if (numero < 3) {
      ambiente.relogio.valor = new Date(ambiente.relogio.valor.getTime() + 60 * 60 * 1000);
    }
  }

  assert.equal(ambiente.memoria.criaturas[0].xp, 70);
  assert.equal(ambiente.memoria.recompensas.length, 2);
  assert.deepEqual(ambiente.memoria.recompensas.map(item => item.periodSlot), [1, 2]);
});

test('a repetição concorrente do mesmo resgate só credita XP uma vez', async () => {
  const ambiente = criarAmbiente();
  await iniciarEAvancar(ambiente);

  const resultados = await Promise.all([
    ambiente.servico.resgatarTreino({ ownerKey: OWNER, groupId: GROUP, creatureId: 'creature-1' }),
    ambiente.servico.resgatarTreino({ ownerKey: OWNER, groupId: GROUP, creatureId: 'creature-1' }),
  ]);

  assert.ok(resultados.every(item => ['CLAIMED', 'ALREADY_CLAIMED'].includes(item.status)));
  assert.equal(ambiente.memoria.criaturas[0].xp, 35);
  assert.equal(ambiente.memoria.criaturas[0].xpRewardReceipts.length, 1);
  assert.equal(ambiente.memoria.recompensas.length, 1);
});

test('recupera uma falha após creditar XP sem repetir o crédito', async () => {
  const ambiente = criarAmbiente();
  await iniciarEAvancar(ambiente);
  ambiente.memoria.falharAoMarcarAplicada = true;

  const primeira = await ambiente.servico.resgatarTreino({
    ownerKey: OWNER, groupId: GROUP, creatureId: 'creature-1',
  });
  assert.equal(primeira.status, 'RECOVERY_PENDING');
  assert.equal(ambiente.memoria.criaturas[0].xp, 35);
  assert.equal(ambiente.memoria.recompensas[0].status, 'FAILED_RETRYABLE');

  const recuperada = await ambiente.servico.resgatarTreino({
    ownerKey: OWNER, groupId: GROUP, creatureId: 'creature-1',
  });
  assert.equal(recuperada.status, 'CLAIMED');
  assert.equal(recuperada.xp.status, 'ALREADY_APPLIED');
  assert.equal(ambiente.memoria.criaturas[0].xp, 35);
  assert.equal(ambiente.memoria.recompensas[0].status, 'APPLIED');
  assert.equal(ambiente.memoria.treinos[0].status, 'CLAIMED');
});

test('a distribuição respeita marcos, disponibilidade e limite de oito por atributo', async () => {
  const ambiente = criarAmbiente({ xp: xpTotalParaNivel(45) });
  const alocado = await ambiente.servico.distribuirPontos({
    ownerKey: OWNER, groupId: GROUP, creatureId: 'creature-1',
    attribute: 'attack', amount: 8,
  });
  assert.equal(alocado.status, 'ALLOCATED');
  assert.equal(alocado.pointsRemaining, 1);
  assert.equal(alocado.attributes.attack, 73);

  const limite = await ambiente.servico.distribuirPontos({
    ownerKey: OWNER, groupId: GROUP, creatureId: 'creature-1',
    attribute: 'attack', amount: 1,
  });
  assert.equal(limite.status, 'ATTRIBUTE_LIMIT');
  assert.equal(ambiente.memoria.criaturas[0].allocatedStats.attack, 8);
});

test('não distribui pontos antes do nível 5 nem permite acesso a criatura de outro grupo', async () => {
  const ambiente = criarAmbiente({ xp: xpTotalParaNivel(4) });
  const semPontos = await ambiente.servico.distribuirPontos({
    ownerKey: OWNER, groupId: GROUP, creatureId: 'creature-1',
    attribute: 'vigor', amount: 1,
  });
  assert.equal(semPontos.status, 'NOT_ENOUGH_POINTS');
  assert.equal(semPontos.available, 0);

  const foraGrupo = await ambiente.servico.distribuirPontos({
    ownerKey: OWNER, groupId: '99999-88888@g.us', creatureId: 'creature-1',
    attribute: 'vigor', amount: 1,
  });
  assert.equal(foraGrupo.status, 'CREATURE_NOT_FOUND');
});

test('duas distribuições concorrentes não consomem o mesmo ponto duas vezes', async () => {
  const ambiente = criarAmbiente({ xp: xpTotalParaNivel(5) });
  const resultados = await Promise.all([
    ambiente.servico.distribuirPontos({
      ownerKey: OWNER, groupId: GROUP, creatureId: 'creature-1',
      attribute: 'attack', amount: 1,
    }),
    ambiente.servico.distribuirPontos({
      ownerKey: OWNER, groupId: GROUP, creatureId: 'creature-1',
      attribute: 'defense', amount: 1,
    }),
  ]);

  assert.equal(resultados.filter(item => item.status === 'ALLOCATED').length, 1);
  assert.equal(ambiente.memoria.criaturas[0].allocatedStats.attack +
    ambiente.memoria.criaturas[0].allocatedStats.defense, 1);
});

test('consulta o progresso derivado a partir do XP e dos pontos já alocados', () => {
  const ambiente = criarAmbiente({ xp: xpTotalParaNivel(5) });
  const progresso = ambiente.servico.consultarProgresso(ambiente.memoria.criaturas[0]);

  assert.equal(progresso.level, 5);
  assert.equal(progresso.developmentPoints, 1);
  assert.equal(progresso.pointsAllocated, 0);
  assert.equal(progresso.pointsAvailable, 1);
  assert.equal(progresso.attributes.attack, 65);
});
