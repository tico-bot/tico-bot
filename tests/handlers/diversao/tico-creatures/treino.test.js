'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { juntarContinuacoesVisuais } = require('../../../helpers/texto-formatado');
const { jaEstaFormatada } = require('../../../../src/utils/mensagens');
const { criarHandlersProgressao, obterAtivacaoProgressaoPadrao } =
  require('../../../../src/handlers/diversao/tico-creatures/treino');
const {
  analisarTreino,
  analisarDistribuicao,
  interpretarIndice,
} = require('../../../../src/handlers/diversao/tico-creatures/treino-regras');

const GROUP = '12345-67890@g.us';
const CONTEXTO = {
  ownerKey: '5511999999999@s.whatsapp.net',
  groupId: GROUP,
};
const CRIATURA = {
  creatureId: 'creature-1',
  speciesId: 'tc_chama_cendril',
  nickname: 'Faísca',
  xp: 188,
  level: 5,
};

function criarAmbiente(overrides = {}) {
  const mensagens = [];
  const chamadas = [];
  const servico = {
    async iniciarTreino(args) {
      chamadas.push(['iniciarTreino', args]);
      return {
        status: 'STARTED',
        session: { focus: args.focus, completesAt: new Date(Date.now() + 30 * 60 * 1000) },
      };
    },
    async resgatarTreino(args) {
      chamadas.push(['resgatarTreino', args]);
      return {
        status: 'CLAIMED',
        session: { focus: 'potencia' },
        xp: { xpAnterior: 30, xpAtual: 65, nivelAnterior: 1, nivelAtual: 2 },
      };
    },
    async distribuirPontos(args) {
      chamadas.push(['distribuirPontos', args]);
      return {
        status: 'ALLOCATED',
        allocatedStats: { vigor: 0, attack: 2, defense: 0, agility: 0 },
        attributes: { vigor: 50, attack: 67, defense: 40, agility: 45 },
        pointsRemaining: 0,
      };
    },
    consultarProgresso(criatura) {
      chamadas.push(['consultarProgresso', criatura.creatureId]);
      return {
        species: 'Cendril',
        level: 5,
        maxLevel: 100,
        xp: { xp: 188, xpRestante: 38, progresso: 0 },
        developmentPoints: 1,
        pointsAllocated: 0,
        pointsAvailable: 1,
        attributes: { vigor: 50, attack: 65, defense: 40, agility: 45 },
      };
    },
    async consultarTreino() {
      return null;
    },
    ...overrides.servico,
  };
  const consultas = {
    async consultarCriaturaPorIndice(ownerKey, groupId, indice) {
      chamadas.push(['consultarCriaturaPorIndice', ownerKey, groupId, indice]);
      return {
        criatura: indice === 1 ? CRIATURA : null,
        total: 1,
      };
    },
    ...overrides.consultas,
  };
  const handlers = criarHandlersProgressao({
    servico,
    consultas,
    resolverContexto: overrides.resolverContexto || (async () => CONTEXTO),
    isEnabled: overrides.isEnabled || (() => true),
  });
  const sock = { async sendMessage(...args) { mensagens.push(args); } };
  const msg = { key: { id: 'progress-message-1' } };
  return { handlers, sock, msg, mensagens, chamadas };
}

test('os parsers aceitam índices, focos e atributos previstos e rejeitam argumentos inválidos', () => {
  assert.equal(interpretarIndice('2'), 2);
  assert.equal(interpretarIndice('0'), null);
  assert.equal(analisarTreino('3 potencia').foco, 'potencia');
  assert.equal(analisarTreino('3').foco, 'equilibrio');
  assert.equal(analisarTreino('3 potência').foco, 'potencia');
  assert.equal(analisarTreino('3 equilíbrio').foco, 'equilibrio');
  assert.equal(analisarTreino('3 sorte'), null);
  assert.deepEqual(analisarDistribuicao('2 ataque 3'), {
    indice: 2,
    atributo: 'attack',
    quantidade: 3,
  });
  assert.equal(analisarDistribuicao('1 sorte'), null);
  assert.equal(analisarDistribuicao('1 defesa 9'), null);
});

test('a progressão permanece desligada por padrão e só aceita grupos da allowlist', async t => {
  const antigaFlag = process.env.TICO_CREATURES_PROGRESS_ENABLED;
  const antigaLista = process.env.TICO_CREATURES_PROGRESS_GROUPS;
  t.after(() => {
    if (antigaFlag === undefined) delete process.env.TICO_CREATURES_PROGRESS_ENABLED;
    else process.env.TICO_CREATURES_PROGRESS_ENABLED = antigaFlag;
    if (antigaLista === undefined) delete process.env.TICO_CREATURES_PROGRESS_GROUPS;
    else process.env.TICO_CREATURES_PROGRESS_GROUPS = antigaLista;
  });

  delete process.env.TICO_CREATURES_PROGRESS_ENABLED;
  delete process.env.TICO_CREATURES_PROGRESS_GROUPS;
  assert.equal(await obterAtivacaoProgressaoPadrao(GROUP, { loadConfig: async () => ({ ticoCriaturasAtivo: true, botAtivo: true }) }), false);

  process.env.TICO_CREATURES_PROGRESS_ENABLED = 'true';
  process.env.TICO_CREATURES_PROGRESS_GROUPS = GROUP + ',99999-88888@g.us';
  assert.equal(await obterAtivacaoProgressaoPadrao(GROUP, { loadConfig: async () => ({ ticoCriaturasAtivo: true, botAtivo: true }) }), true);
  assert.equal(await obterAtivacaoProgressaoPadrao('88888-77777@g.us', { loadConfig: async () => ({ ticoCriaturasAtivo: true, botAtivo: true }) }), false);
});

test('o comando inicia treino com foco escolhido e cartão no estilo Tico', async () => {
  const ambiente = criarAmbiente();
  const identityContext = {
    senderJid: '123456789012345@lid',
    canonicalUserId: CONTEXTO.ownerKey,
  };
  await ambiente.handlers.handleIniciarTreinoCriatura(
    ambiente.sock, ambiente.msg, GROUP, '1 potencia', '!',
    { identityContext }
  );

  const inicio = ambiente.chamadas.find(item => item[0] === 'iniciarTreino');
  assert.equal(inicio[1].ownerKey, CONTEXTO.ownerKey);
  assert.equal(inicio[1].groupId, GROUP);
  assert.equal(inicio[1].creatureId, CRIATURA.creatureId);
  assert.equal(inicio[1].focus, 'potencia');

  const texto = ambiente.mensagens[0][1].text;
  assert.ok(jaEstaFormatada(texto));
  assert.match(juntarContinuacoesVisuais(texto), /^┏━ 🏋️ TREINO INICIADO ━┓/u);
  assert.match(juntarContinuacoesVisuais(texto), /30 minutos/u);
  assert.match(juntarContinuacoesVisuais(texto), /35 XP/u);
  assert.match(juntarContinuacoesVisuais(texto), /!treino 1 resgatar/u);
});

test('o comando de resgate apresenta XP e subida de nível confirmados pelo serviço', async () => {
  const ambiente = criarAmbiente();
  await ambiente.handlers.handleResgatarTreinoCriatura(
    ambiente.sock, ambiente.msg, GROUP, '1', '!'
  );

  const chamada = ambiente.chamadas.find(item => item[0] === 'resgatarTreino');
  assert.deepEqual(chamada[1], {
    ...CONTEXTO,
    creatureId: CRIATURA.creatureId,
  });
  const texto = ambiente.mensagens[0][1].text;
  assert.ok(jaEstaFormatada(texto));
  assert.match(juntarContinuacoesVisuais(texto), /TREINO RESGATADO/u);
  assert.match(juntarContinuacoesVisuais(texto), /35 XP/u);
  assert.match(juntarContinuacoesVisuais(texto), /1 → 2/u);
  assert.match(juntarContinuacoesVisuais(texto), /subiu de nível/u);
});

test('a distribuição encaminha atributo e quantidade e apresenta o resultado', async () => {
  const ambiente = criarAmbiente();
  await ambiente.handlers.handleDistribuirPontosCriatura(
    ambiente.sock, ambiente.msg, GROUP, '1 ataque 2', '!'
  );

  const chamada = ambiente.chamadas.find(item => item[0] === 'distribuirPontos');
  assert.equal(chamada[1].creatureId, CRIATURA.creatureId);
  assert.equal(chamada[1].attribute, 'attack');
  assert.equal(chamada[1].amount, 2);
  const texto = ambiente.mensagens[0][1].text;
  assert.ok(jaEstaFormatada(texto));
  assert.match(juntarContinuacoesVisuais(texto), /PONTOS DISTRIBUÍDOS/u);
  assert.match(juntarContinuacoesVisuais(texto), /Ataque \+2/u);
  assert.match(juntarContinuacoesVisuais(texto), /Agilidade 45/u);
});

test('o comando de progresso combina XP, pontos e treino activo', async () => {
  const ambiente = criarAmbiente({
    servico: {
      async consultarTreino() {
        return {
          status: 'RUNNING',
          focus: 'guarda',
          completesAt: new Date(Date.now() + 10 * 60 * 1000),
        };
      },
    },
  });
  await ambiente.handlers.handleProgressoCriatura(
    ambiente.sock, ambiente.msg, GROUP, '1', '!'
  );

  const texto = ambiente.mensagens[0][1].text;
  assert.ok(jaEstaFormatada(texto));
  assert.match(juntarContinuacoesVisuais(texto), /PROGRESSO DA CRIATURA/u);
  assert.match(juntarContinuacoesVisuais(texto), /Nível:\* 5\/100/u);
  assert.match(juntarContinuacoesVisuais(texto), /Pontos:\* 0\/1/u);
  assert.match(juntarContinuacoesVisuais(texto), /Treino:\* Guarda/u);
  assert.match(juntarContinuacoesVisuais(texto), /!treino 1 resgatar/u);
});

test('a flag por grupo bloqueia mutações e comandos fora do grupo não consultam coleção', async () => {
  const bloqueado = criarAmbiente({ isEnabled: () => false });
  await bloqueado.handlers.handleIniciarTreinoCriatura(
    bloqueado.sock, bloqueado.msg, GROUP, '1', '!'
  );
  assert.equal(bloqueado.chamadas.length, 0);
  assert.match(juntarContinuacoesVisuais(bloqueado.mensagens[0][1].text), /não foi activada/u);

  const privado = criarAmbiente({ resolverContexto: async () => null });
  await privado.handlers.handleResgatarTreinoCriatura(
    privado.sock, privado.msg, '5511999999999@s.whatsapp.net', '1', '!'
  );
  assert.equal(privado.chamadas.length, 0);
  assert.match(privado.mensagens[0][1].text, /dentro do grupo/u);
});
