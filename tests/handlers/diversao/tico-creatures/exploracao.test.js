'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { juntarContinuacoesVisuais } = require('../../../helpers/texto-formatado');
const { jaEstaFormatada } = require('../../../../src/utils/mensagens');
const { criarHandlersExploracao, obterAtivacaoPadrao } = require('../../../../src/handlers/diversao/tico-creatures/exploracao');

const GRUPO = '12345-67890@g.us';
const CONTEXTO = {
  ownerKey: '5511999999999@s.whatsapp.net',
  groupId: GRUPO,
};
const ENCONTRO = {
  encounterId: 'encounter-1',
  groupId: GRUPO,
  habitatId: 'campos-de-braseiro',
  speciesId: 'tc_chama_cendril',
  status: 'ACTIVE',
  attemptCount: 0,
  expiresAt: new Date(Date.now() + 60 * 60 * 1000),
};

function criarAmbiente(overrides = {}) {
  const mensagens = [];
  const chamadas = [];
  const sistemaEncontros = {
    async consultarEncontro(groupId) {
      chamadas.push(['consultarEncontro', groupId]);
      return ENCONTRO;
    },
    async criarEncontro(groupId) {
      chamadas.push(['criarEncontro', groupId]);
      return { status: 'CREATED', encounter: ENCONTRO };
    },
    async sintonizar(args) {
      chamadas.push(['sintonizar', args]);
      return {
        status: 'CAPTURED',
        encounter: ENCONTRO,
        creature: { creatureId: 'creature-1' },
      };
    },
    ...overrides.sistemaEncontros,
  };
  const handlers = criarHandlersExploracao({
    sistemaEncontros,
    resolverContexto: overrides.resolverContexto || (async () => CONTEXTO),
    isEnabled: overrides.isEnabled || (() => true),
  });
  const sock = { async sendMessage(...args) { mensagens.push(args); } };
  const msg = { key: { id: 'whatsapp-message-001' } };
  return { handlers, sock, msg, mensagens, chamadas };
}

test('consulta o encontro partilhado e usa a moldura visual Tico', async () => {
  const ambiente = criarAmbiente();
  await ambiente.handlers.handleVerEncontro(
    ambiente.sock, ambiente.msg, GRUPO, '!'
  );

  assert.equal(ambiente.chamadas[0][0], 'consultarEncontro');
  const texto = ambiente.mensagens[0][1].text;
  assert.ok(jaEstaFormatada(texto));
  assert.match(juntarContinuacoesVisuais(texto), /^┏━ 🧭 EXPLORAÇÃO DE TERALUME ━┓/u);
  assert.match(juntarContinuacoesVisuais(texto), /Campos de Braseiro/u);
  assert.match(juntarContinuacoesVisuais(texto), /Cendril/u);
  assert.match(juntarContinuacoesVisuais(texto), /!sintonizar/u);
});

test('o comando de expedição exige autorização de administrador', async () => {
  const ambiente = criarAmbiente();
  await ambiente.handlers.handleCriarExpedicao(
    ambiente.sock, ambiente.msg, GRUPO, '!', { autorizado: false }
  );

  assert.equal(ambiente.chamadas.length, 0);
  assert.match(juntarContinuacoesVisuais(ambiente.mensagens[0][1].text), /Apenas administradores/u);
});

test('a activação por grupo bloqueia a criação e a sintonia por padrão', async () => {
  const ambiente = criarAmbiente({ isEnabled: () => false });
  await ambiente.handlers.handleCriarExpedicao(
    ambiente.sock, ambiente.msg, GRUPO, '!', { autorizado: true }
  );
  await ambiente.handlers.handleSintonizar(
    ambiente.sock, ambiente.msg, GRUPO, '', '!'
  );

  assert.equal(ambiente.chamadas.length, 0);
  assert.match(juntarContinuacoesVisuais(ambiente.mensagens[0][1].text), /Nenhum encontro foi criado/u);
  assert.match(juntarContinuacoesVisuais(ambiente.mensagens[1][1].text), /não está activada/u);
});

test('um administrador autorizado pode criar expedição e a resposta segue o estilo do Tico', async () => {
  const ambiente = criarAmbiente();
  await ambiente.handlers.handleCriarExpedicao(
    ambiente.sock, ambiente.msg, GRUPO, '!', { autorizado: true }
  );

  assert.deepEqual(ambiente.chamadas[0], ['criarEncontro', GRUPO]);
  assert.ok(Buffer.isBuffer(ambiente.mensagens[0][1].image));
  assert.ok(jaEstaFormatada(ambiente.mensagens[0][1].caption));
  assert.match(juntarContinuacoesVisuais(ambiente.mensagens[0][1].caption), /Cendril/u);
});

test('a sintonia encaminha a identidade e a chave idempotente da mensagem', async () => {
  const ambiente = criarAmbiente();
  await ambiente.handlers.handleSintonizar(
    ambiente.sock, ambiente.msg, GRUPO, '', '!'
  );

  const chamada = ambiente.chamadas.find(item => item[0] === 'sintonizar')[1];
  assert.deepEqual(chamada, {
    encounterId: 'encounter-1',
    groupId: GRUPO,
    ownerKey: CONTEXTO.ownerKey,
    requestId: 'whatsapp-message-001',
    instrument: 'NONE',
  });
  assert.match(juntarContinuacoesVisuais(ambiente.mensagens[0][1].text), /A sintonia foi concluída/u);
  assert.match(juntarContinuacoesVisuais(ambiente.mensagens[0][1].text), /!criaturas/u);
});

test('reconhece esfera do sistema novo e recusa argumento desconhecido', async () => {
 const ambiente=criarAmbiente();
 await ambiente.handlers.handleSintonizar(ambiente.sock,ambiente.msg,GRUPO,'iris','!');
 assert.equal(ambiente.chamadas.find(c=>c[0]==='sintonizar')[1].instrument,'IRIS');
 const invalido=criarAmbiente();
 await invalido.handlers.handleSintonizar(invalido.sock,invalido.msg,GRUPO,'inexistente','!');
 assert.equal(invalido.chamadas.length,0);
 assert.match(juntarContinuacoesVisuais(invalido.mensagens[0][1].text),/Esfera desconhecida/u);
});

test('recusa comandos de exploração fora de um grupo', async () => {
  const ambiente = criarAmbiente({
    resolverContexto: async () => null,
  });
  await ambiente.handlers.handleVerEncontro(
    ambiente.sock, ambiente.msg, '5511999999999@s.whatsapp.net', '!'
  );

  assert.equal(ambiente.chamadas.length, 0);
  assert.match(juntarContinuacoesVisuais(ambiente.mensagens[0][1].text), /acontece em grupos/u);
});

test('a explora��o fica desligada por padr�o e exige allowlist exacta por grupo', async t => {
  const antigaFlag = process.env.TICO_CREATURES_EXPLORATION_ENABLED;
  const antigaLista = process.env.TICO_CREATURES_EXPLORATION_GROUPS;
  t.after(() => {
    if (antigaFlag === undefined) delete process.env.TICO_CREATURES_EXPLORATION_ENABLED;
    else process.env.TICO_CREATURES_EXPLORATION_ENABLED = antigaFlag;
    if (antigaLista === undefined) delete process.env.TICO_CREATURES_EXPLORATION_GROUPS;
    else process.env.TICO_CREATURES_EXPLORATION_GROUPS = antigaLista;
  });

  delete process.env.TICO_CREATURES_EXPLORATION_ENABLED;
  delete process.env.TICO_CREATURES_EXPLORATION_GROUPS;
  assert.equal(await obterAtivacaoPadrao(GRUPO, { loadConfig: async () => ({ ticoCriaturasAtivo: true, botAtivo: true }) }), false);

  process.env.TICO_CREATURES_EXPLORATION_ENABLED = 'true';
  process.env.TICO_CREATURES_EXPLORATION_GROUPS = GRUPO + ',99999-88888@g.us';
  assert.equal(await obterAtivacaoPadrao(GRUPO, { loadConfig: async () => ({ ticoCriaturasAtivo: true, botAtivo: true }) }), true);
  assert.equal(await obterAtivacaoPadrao('88888-77777@g.us', { loadConfig: async () => ({ ticoCriaturasAtivo: true, botAtivo: true }) }), false);
});
