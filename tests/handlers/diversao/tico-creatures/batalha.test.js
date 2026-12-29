'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { juntarContinuacoesVisuais } = require('../../../helpers/texto-formatado');
const {
  criarHandlersBatalha,
  extrairMencoes,
  interpretarBattleId,
  interpretarPosicao,
  obterAtivacaoBatalhaPadrao,
} = require('../../../../src/handlers/diversao/tico-creatures/batalha');

function criarAmbiente(overrides = {}) {
  const mensagens = [];
  const chamadas = [];
  const servico = {
    criarDesafio: async () => ({
      status: 'CREATED',
      battle: {
        battleId: 'battle-id-123',
        teamSize: 1,
      },
    }),
    aceitarDesafio: async () => ({ status: 'ACCEPTED' }),
    recusarDesafio: async () => ({ status: 'DECLINED' }),
    consultarBatalha: async () => ({
      status: 'OK',
      battle: {
        battleId: 'battle-id-123',
        status: 'WAITING_ACTIONS',
        turnNumber: 1,
        role: 'challenger',
        opponentKey: '5511888888888@s.whatsapp.net',
        team: [],
        opponentTeam: [],
        turnDeadline: new Date(Date.now() + 30000),
        actionSubmitted: false,
        actionCount: 0,
        lastEvents: [],
      },
    }),
    submeterAcao: async args => {
      chamadas.push(args);
      return {
        status: 'ACTION_RECORDED',
        battle: {
          battleId: 'battle-id-123',
          status: 'WAITING_ACTIONS',
          turnNumber: 1,
          role: 'challenger',
          team: [],
          opponentTeam: [],
          actionSubmitted: true,
          actionCount: 1,
          turnDeadline: new Date(Date.now() + 30000),
          lastEvents: [],
        },
      };
    },
    consultarHistorico: async () => [],
  };
  const handlers = criarHandlersBatalha({
    servico: { ...servico, ...(overrides.servico || {}) },
    resolverContexto: async () => ({
      ownerKey: '5511999999999@s.whatsapp.net',
      groupId: 'grupo@g.us',
    }),
    targetResolver: async () => '5511888888888@s.whatsapp.net',
    isEnabled: () => true,
  });
  const sock = {
    sendMessage: async (_jid, payload) => {
      mensagens.push(payload.text);
      return payload;
    },
  };
  return { handlers, sock, mensagens, chamadas };
}

test('extrai uma menção do contexto Baileys e rejeita identificadores de texto', () => {
  const msg = {
    message: {
      extendedTextMessage: {
        contextInfo: { mentionedJid: ['5511888888888@s.whatsapp.net'] },
      },
    },
  };
  assert.deepEqual(extrairMencoes(msg), ['5511888888888@s.whatsapp.net']);
  assert.deepEqual(extrairMencoes({ message: { conversation: '@alguem' } }), []);
});

test('os parsers validam o código e posição da batalha', () => {
  assert.equal(interpretarBattleId('battle-id-123'), 'battle-id-123');
  assert.equal(interpretarBattleId('x'), null);
  assert.equal(interpretarPosicao('2'), 2);
  assert.equal(interpretarPosicao('0'), null);
  assert.equal(interpretarPosicao('muitos'), null);
});

test('a flag das batalhas permanece desligada por padrão e respeita allowlist exacta', async () => {
  const anteriorAtivo = process.env.TICO_CREATURES_BATTLE_ENABLED;
  const anteriorGrupos = process.env.TICO_CREATURES_BATTLE_GROUPS;
  try {
    delete process.env.TICO_CREATURES_BATTLE_ENABLED;
    delete process.env.TICO_CREATURES_BATTLE_GROUPS;
    assert.equal(await obterAtivacaoBatalhaPadrao('12345-67890@g.us', { loadConfig: async () => ({ ticoCriaturasAtivo: true, botAtivo: true }) }), false);

    process.env.TICO_CREATURES_BATTLE_ENABLED = 'true';
    process.env.TICO_CREATURES_BATTLE_GROUPS = '77777-66666@g.us, 12345-67890@g.us';
    assert.equal(await obterAtivacaoBatalhaPadrao('12345-67890@g.us', { loadConfig: async () => ({ ticoCriaturasAtivo: true, botAtivo: true }) }), true);
    assert.equal(await obterAtivacaoBatalhaPadrao('22222-11111@g.us', { loadConfig: async () => ({ ticoCriaturasAtivo: true, botAtivo: true }) }), false);
  } finally {
    if (anteriorAtivo === undefined) delete process.env.TICO_CREATURES_BATTLE_ENABLED;
    else process.env.TICO_CREATURES_BATTLE_ENABLED = anteriorAtivo;
    if (anteriorGrupos === undefined) delete process.env.TICO_CREATURES_BATTLE_GROUPS;
    else process.env.TICO_CREATURES_BATTLE_GROUPS = anteriorGrupos;
  }
});

test('os comandos e respostas de combate apresentam sempre o prefixo !', async () => {
  const ambiente = criarAmbiente();
  await ambiente.handlers.handleAceitar(
    ambiente.sock, {}, 'grupo@g.us', 'battle-id-123', '/', { identityContext: {} }
  );
  assert.match(juntarContinuacoesVisuais(ambiente.mensagens[0]), /!batalha/u);
  assert.match(juntarContinuacoesVisuais(ambiente.mensagens[0]), /!tecnica/u);
});

test('um desafio exige exactamente uma menção validada', async () => {
  const ambiente = criarAmbiente();
  const msg = {
    message: {
      extendedTextMessage: {
        contextInfo: { mentionedJid: [] },
      },
    },
  };
  await ambiente.handlers.handleDesafiar(
    ambiente.sock, msg, 'grupo@g.us', '!', { identityContext: {} }
  );
  assert.match(juntarContinuacoesVisuais(ambiente.mensagens[0]), /Marque exactamente um adversário/u);
});

test('a flag desligada impede convites e não chama o serviço', async () => {
  let chamadas = 0;
  const ambiente = criarAmbiente({
    servico: { criarDesafio: async () => { chamadas++; return { status: 'CREATED' }; } },
  });
  const handlers = criarHandlersBatalha({
    servico: { criarDesafio: async () => { chamadas++; return { status: 'CREATED' }; } },
    resolverContexto: async () => ({
      ownerKey: '5511999999999@s.whatsapp.net',
      groupId: 'grupo@g.us',
    }),
    isEnabled: () => false,
  });
  await handlers.handleDesafiar(
    ambiente.sock,
    { message: { extendedTextMessage: { contextInfo: { mentionedJid: ['5511888888888@s.whatsapp.net'] } } } },
    'grupo@g.us',
    '!',
    { identityContext: {} }
  );
  assert.equal(chamadas, 0);
  assert.match(juntarContinuacoesVisuais(ambiente.mensagens[0]), /ainda não foram activadas/u);
});

test('a escolha de técnica é encaminhada por posição e mantém o prefixo ! nas mensagens', async () => {
  const ambiente = criarAmbiente();
  await ambiente.handlers.handleTecnica(
    ambiente.sock, {key:{id:'technique-message'}}, 'grupo@g.us', '1', '/', { identityContext: {} }
  );
  assert.equal(ambiente.chamadas[0].type, 'MOVE');
  assert.equal(ambiente.chamadas[0].value, 1);
  assert.equal(ambiente.chamadas[0].requestId,'technique-message');
  assert.match(juntarContinuacoesVisuais(ambiente.mensagens[0]), /!batalha/u);
});


test('o convite por menção mostra os comandos ! de aceitação e recusa', async () => {
  const ambiente = criarAmbiente();
  const msg = {
    key: { id: 'message-challenge-1' },
    message: {
      extendedTextMessage: {
        contextInfo: { mentionedJid: ['5511888888888@s.whatsapp.net'] },
      },
    },
  };
  await ambiente.handlers.handleDesafiar(
    ambiente.sock, msg, 'grupo@g.us', '/', { identityContext: {} }
  );
  assert.match(juntarContinuacoesVisuais(ambiente.mensagens[0]), /!aceitarbatalha/u);
  assert.match(juntarContinuacoesVisuais(ambiente.mensagens[0]), /!recusarbatalha/u);
  assert.doesNotMatch(juntarContinuacoesVisuais(ambiente.mensagens[0]), /\/aceitarbatalha/u);
});

test('sem ID da mensagem, nenhuma ação mutável é encaminhada',async()=>{const env=criarAmbiente();await env.handlers.handleGuardar(env.sock,{},'grupo@g.us','!');assert.equal(env.chamadas.length,0);});

test('comando chefão exige menção real para dupla e reutiliza o resolvedor de alvo',async()=>{const calls=[];const env=criarAmbiente({servico:{criarDesafio:async a=>{calls.push(a);return {status:'CREATED',battle:{battleId:'battle-id-123',status:'INVITED',mode:'COOP',team:[]}};}}});await env.handlers.handleChefe(env.sock,{key:{id:'unverified'}},'grupo@g.us','eco @aliado','!');assert.equal(calls.length,0);await env.handlers.handleChefe(env.sock,{key:{id:'valid'},message:{extendedTextMessage:{contextInfo:{mentionedJid:['5511888888888@s.whatsapp.net']}}}},'grupo@g.us','eco @aliado','!');assert.equal(calls[0].mode,'COOP');assert.equal(calls[0].opponentKey,'5511888888888@s.whatsapp.net');assert.equal(calls[0].requestId,'valid');});
