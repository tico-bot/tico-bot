'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  criarHandlersEquipaTecnicas,
  analisarAcaoEquipa,
  analisarTecnicas,
  obterAtivacaoEquipaPadrao,
} = require('../../../../src/handlers/diversao/tico-creatures/equipa-tecnicas');

function criarAmbiente(overrides = {}) {
  const mensagens = [];
  const criatura = {
    creatureId: 'c1',
    speciesId: 'tc_chama_cendril',
    nickname: 'Cendril',
    level: 1,
  };
  const servico = {
    consultarEquipe: async () => ({
      status: 'OK',
      companionCreatureId: 'c1',
      team: [criatura],
    }),
    adicionarCriatura: async () => ({ status: 'ADDED' }),
    removerCriatura: async () => ({ status: 'REMOVED' }),
    definirCompanheiro: async () => ({ status: 'COMPANION_SET' }),
    consultarTecnicas: async () => ({
      status: 'OK',
      slots: 2,
      equippedCount: 2,
      tecnicas: [{
        moveId: 'tc_impacto_basico',
        name: 'Impacto Básico',
        affinity: 'Neutra',
        description: 'Ação simples.',
        equipped: true,
      }],
    }),
    equiparTecnica: async () => ({ status: 'EQUIPPED' }),
    desequiparTecnica: async () => ({ status: 'UNEQUIPPED' }),
  };
  const consultas = {
    consultarCriaturaPorIndice: async () => ({ criatura }),
  };
  const handlers = criarHandlersEquipaTecnicas({
    servico: { ...servico, ...(overrides.servico || {}) },
    consultas: { ...consultas, ...(overrides.consultas || {}) },
    resolverContexto: async () => ({
      ownerKey: '5511999999999@s.whatsapp.net',
      groupId: 'grupo@g.us',
    }),
    isEnabled: () => true,
  });
  const sock = {
    sendMessage: async (_jid, payload) => {
      mensagens.push(payload.text);
      return payload;
    },
  };
  return { handlers, sock, mensagens, criatura };
}

test('parser de equipa aceita acções curtas e rejeita números inválidos', () => {
  assert.deepEqual(analisarAcaoEquipa(''), { acao: 'LISTAR' });
  assert.deepEqual(analisarAcaoEquipa('add 2'), { acao: 'ADICIONAR', indice: 2 });
  assert.deepEqual(analisarAcaoEquipa('rm 3'), { acao: 'REMOVER', indice: 3 });
  assert.equal(analisarAcaoEquipa('add zero'), null);
});

test('parser de técnicas aceita consulta, equipar e retirar por posição', () => {
  assert.deepEqual(analisarTecnicas('1'), {
    indiceCriatura: 1, acao: 'LISTAR', indiceTecnica: null,
  });
  assert.deepEqual(analisarTecnicas('1 equipar 2'), {
    indiceCriatura: 1, acao: 'EQUIPAR', indiceTecnica: 2,
  });
  assert.deepEqual(analisarTecnicas('1 retirar 1'), {
    indiceCriatura: 1, acao: 'RETIRAR', indiceTecnica: 1,
  });
  assert.equal(analisarTecnicas('1 equipar 0'), null);
});

test('todos os cinco prefixos podem chamar a equipa, mas a resposta só mostra !', async () => {
  const ambiente = criarAmbiente();
  for (const prefixo of ['.', '/', '!', '#', ',']) {
    await ambiente.handlers.handleEquipe(
      ambiente.sock, {}, 'grupo@g.us', '', prefixo, { identityContext: {} }
    );
    const texto = ambiente.mensagens.at(-1);
    assert.match(texto, /!equipe/u);
    assert.match(texto, /!companheiro/u);
    if (prefixo !== '!') assert.equal(texto.includes(prefixo + 'equipe'), false);
  }
});

test('menu de técnicas apresenta comandos curtos e não usa o prefixo recebido', async () => {
  const ambiente = criarAmbiente();
  await ambiente.handlers.handleTecnicas(
    ambiente.sock, {}, 'grupo@g.us', '1', '/', { identityContext: {} }
  );
  const texto = ambiente.mensagens[0];

  assert.match(texto, /!tecnicas 1 equipar/u);
  assert.doesNotMatch(texto, /\/tecnicas/u);
});

test('activação por grupo permanece desligada por padrão e exige allowlist exacta', async () => {
  const anteriorHabilitado = process.env.TICO_CREATURES_TEAM_ENABLED;
  const anteriorGrupos = process.env.TICO_CREATURES_TEAM_GROUPS;
  try {
    delete process.env.TICO_CREATURES_TEAM_ENABLED;
    delete process.env.TICO_CREATURES_TEAM_GROUPS;
    assert.equal(await obterAtivacaoEquipaPadrao('12345-67890@g.us', { loadConfig: async () => ({ ticoCriaturasAtivo: true, botAtivo: true }) }), false);

    process.env.TICO_CREATURES_TEAM_ENABLED = 'true';
    process.env.TICO_CREATURES_TEAM_GROUPS = '77777-66666@g.us, 12345-67890@g.us';
    assert.equal(await obterAtivacaoEquipaPadrao('12345-67890@g.us', { loadConfig: async () => ({ ticoCriaturasAtivo: true, botAtivo: true }) }), true);
    assert.equal(await obterAtivacaoEquipaPadrao('22222-11111@g.us', { loadConfig: async () => ({ ticoCriaturasAtivo: true, botAtivo: true }) }), false);
  } finally {
    if (anteriorHabilitado === undefined) delete process.env.TICO_CREATURES_TEAM_ENABLED;
    else process.env.TICO_CREATURES_TEAM_ENABLED = anteriorHabilitado;
    if (anteriorGrupos === undefined) delete process.env.TICO_CREATURES_TEAM_GROUPS;
    else process.env.TICO_CREATURES_TEAM_GROUPS = anteriorGrupos;
  }
});

test('desactivação por grupo impede qualquer alteração de equipa', async () => {
  let chamadas = 0;
  const ambiente = criarAmbiente();
  const handlers = criarHandlersEquipaTecnicas({
    servico: {
      adicionarCriatura: async () => { chamadas++; return { status: 'ADDED' }; },
    },
    consultas: {
      consultarCriaturaPorIndice: async () => ({
        criatura: { creatureId: 'c1' },
      }),
    },
    resolverContexto: async () => ({
      ownerKey: '5511999999999@s.whatsapp.net',
      groupId: 'grupo@g.us',
    }),
    isEnabled: () => false,
  });
  await handlers.handleEquipe(
    ambiente.sock, {}, 'grupo@g.us', 'add 1', '!', { identityContext: {} }
  );
  assert.equal(chamadas, 0);
  assert.match(ambiente.mensagens[0], /não foi activada/u);
});
