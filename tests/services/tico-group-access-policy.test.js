'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  getGroupAccessStatus,
  invalidateGroupAccessCache,
  buildLimitedGroupAccessNotice,
  FREE_GROUP_COMMANDS,
  FREE_GROUP_COMMAND_DEPENDENCIES,
  isFreeGroupCommandAllowed,
} = require('../../src/services/tico-group-access-policy');
const { formatarSaidaTico } = require('../../src/services/tico-messages/socket');
const { extractInteractiveCommand } = require('../../src/services/tico-messages');

const groupId = '120363000000000001@g.us';
const now = new Date('2026-12-16T12:00:00.000Z');

test('libera grupos com assinatura Básica ativa', async () => {
  const Subscription = {
    findOne: async query => {
      assert.equal(query.groupId, groupId);
      assert.equal(query.status, 'active');
      assert.ok(query.expiresAt.$gt instanceof Date);
      return { plan: 'basic', status: 'active', expiresAt: new Date('2027-01-16T12:00:00.000Z') };
    },
  };

  assert.equal(
    await getGroupAccessStatus(groupId, { Subscription, now }),
    'full'
  );
});

test('libera grupos com Tico VIP ativo', async () => {
  const Subscription = {
    findOne: async () => ({
      plan: 'support',
      status: 'active',
      expiresAt: new Date('2027-01-16T12:00:00.000Z'),
    }),
  };

  assert.equal(await getGroupAccessStatus(groupId, { Subscription, now }), 'full');
});

test('VIP manual concede acesso completo no número principal sem alterar cobrança', async () => {
  const Subscription = { findOne: async () => null };
  const GroupConfig = {
    findOne: query => {
      assert.equal(query.idGrupo, groupId);
      const result = {
        select: field => {
          assert.equal(field, 'planoAcessoManual');
          return result;
        },
        lean: async () => ({ planoAcessoManual: 'vip' }),
      };
      return result;
    },
  };

  assert.equal(await getGroupAccessStatus(groupId, {
    GroupConfig, Subscription, instanceRole: 'primary', now, skipCache: true,
  }), 'full');
});

test('plano manual automático respeita assinatura e VIP manual não se aplica à instância secundária', async () => {
  const Subscription = { findOne: async () => null };
  const GroupConfig = {
    findOne: () => ({
      select() { return this; },
      lean: async () => ({ planoAcessoManual: 'vip' }),
    }),
  };

  const automatic = await getGroupAccessStatus(groupId, {
    GroupConfig: { findOne: () => ({ select() { return this; }, lean: async () => ({ planoAcessoManual: 'automatico' }) }) },
    Subscription, instanceRole: 'primary', now, skipCache: true,
  });
  const secondary = await getGroupAccessStatus(groupId, {
    GroupConfig, Subscription, instanceRole: 'secondary', now, skipCache: true,
  });

  assert.equal(automatic, 'limited');
  assert.equal(secondary, 'limited');
});

test('restringe grupos sem assinatura ativa ou com assinatura vencida', async () => {
  const noSubscription = { findOne: async () => null };
  const expiredSubscription = {
    findOne: async () => ({
      plan: 'basic',
      status: 'active',
      expiresAt: new Date('2026-12-15T12:00:00.000Z'),
    }),
  };

  assert.equal(await getGroupAccessStatus(groupId, { Subscription: noSubscription, now }), 'limited');
  assert.equal(await getGroupAccessStatus(groupId, { Subscription: expiredSubscription, now }), 'limited');
});

test('preserva o acesso permanente dos grupos incluídos no Tico VIP', async () => {
  const Subscription = { findOne: async () => { throw new Error('não deve consultar'); } };
  for (const includedGroupId of [
    '120363409568918044@g.us',
    '120363428035975980@g.us',
    '120363412598798040@g.us',
    '120363414994479898@g.us',
  ]) {
    assert.equal(await getGroupAccessStatus(includedGroupId, { Subscription, now }), 'full');
  }
});

test('não bloqueia comandos quando o banco está indisponível', async () => {
  const Subscription = { findOne: async () => { throw new Error('database offline'); } };
  assert.equal(
    await getGroupAccessStatus(groupId, { Subscription, now }),
    'unavailable'
  );
});

test('monta o aviso com os comandos liberados e a orientação dos planos', () => {
  const notice = buildLimitedGroupAccessNotice('!');
  assert.match(notice, /65 COMANDOS PRINCIPAIS \+ 14 AUXILIARES/u);
  assert.match(notice, /!menu/u);
  assert.match(notice, /!planos/u);
  assert.doesNotMatch(notice, /!sa — Figurinha/u);

  const formatted = formatarSaidaTico(notice);
  const headerLines = formatted.split(/\r?\n/u).filter(line => line.startsWith('┏'));
  assert.equal(headerLines.length, 1, 'o aviso deve ter somente uma moldura superior');
  assert.equal(formatted.split(/\r?\n/u)[0], '┏━ ⚠️ MODO GRÁTIS ━┓');
  const duplicatedSidebars = formatted.split('\n').filter(line =>
    [...line].filter(char => char === '┋').length > 1
  );
  assert.deepEqual(duplicatedSidebars, [], 'cada linha deve ter no máximo um marcador lateral');
  assert.doesNotMatch(formatted, /⋆｡𖦹°✦/u, 'não deve preservar a moldura manual antiga');
});

test('o catálogo do modo grátis contém exactamente 65 comandos públicos únicos', () => {
  assert.equal(FREE_GROUP_COMMANDS.length, 65);
  assert.equal(new Set(FREE_GROUP_COMMANDS).size, 65);
  assert.equal(isFreeGroupCommandAllowed('/msg'), false);
});

test('há 14 comandos auxiliares para completar os recursos liberados', () => {
  assert.equal(FREE_GROUP_COMMAND_DEPENDENCIES.size, 14);
  for (const command of [
    'lojafood', 'lojapet', 'lojafamilia', 'lojatec', 'lojacasal',
    'pescar', 'varas', 'iscas', 'buypesca', 'inventariopesca',
    'sellpesca', 'givepesca', 'rankingpesca', 'statspesca',
  ]) assert.equal(FREE_GROUP_COMMAND_DEPENDENCIES.has(command), true, command);
});

test('libera comandos gratuitos, aliases oficiais e navegação de menus', () => {
  for (const command of [
    '!s', '/sa', '!ping', '.piada', '#prata', '!quiz', '!quizfutebol',
    '!gold', '!rankgold', '!inv', '!codigomorse', '!charadas', '!nivel',
    '!menu', '!menu categoria admin', '/menujogos', '!menuadm', '!menuvip', '!lojafamilia',
    '!menubaixar', '!planos', '!lojafood', '!lojapet', '!lojatec', '!lojacasal',
    '!pescar', '!varas', '!lojavara', '!iscas', '!lojaisca', '!buypesca Vara de Bambu',
    '!fazenda', '!invfazenda', '!lojasementes', '!plantar milho 3', '!colher',
    '!inventariopesca', '!invpesca', '!sellpesca peixe', '!givepesca',
    '!rankingpesca', '!statspesca', '!level on', '/level off',
  ]) {
    assert.equal(isFreeGroupCommandAllowed(command), true, command + ' should be allowed');
  }
});

test('bloqueia comandos fora do catálogo e subcomandos administrativos', () => {
  for (const command of [
    '!antilink', '!promover', '!som', '!tiktok https://example.com',
    '!level enable', '!nivel qualquer-coisa', '!suportevip', '!planos vip',
  ]) {
    assert.equal(isFreeGroupCommandAllowed(command), false, command + ' should be blocked');
  }
  assert.equal(isFreeGroupCommandAllowed('!level'), true);
  assert.equal(isFreeGroupCommandAllowed('!level on'), true);
  assert.equal(isFreeGroupCommandAllowed('!level off'), true);
});

test('aceita a resposta interna do Quiz somente quando veio de botão interactivo', () => {
  assert.equal(isFreeGroupCommandAllowed('/quizresposta A'), false);
  assert.equal(isFreeGroupCommandAllowed('/quizresposta A', {
    interactiveCommand: '/quizresposta A',
  }), true);
  assert.equal(isFreeGroupCommandAllowed('/quizresposta B', {
    interactiveCommand: '/quizresposta A',
  }), false);
  const shopCallbacks = [
    '/ticoloja-categoria food 1',
    '/ticoloja-item item_key',
    '/ticoloja-confirm abc123def4567890',
    '/ticoloja-cancel abc123def4567890',
  ];
  for (const callback of shopCallbacks) {
    assert.equal(isFreeGroupCommandAllowed(callback), false, 'typed internal callback must be blocked');
    assert.equal(isFreeGroupCommandAllowed(callback, { interactiveCommand: callback }), true,
      'trusted button callback must pass: ' + callback);
  }
});

test('converte os botões reais da loja em callbacks internos autorizados', () => {
  const callbacks = [
    ['tico:shop:category:food', '/ticoloja-categoria food 1'],
    ['tico:shop:category:pets:2', '/ticoloja-categoria pets 2'],
    ['tico:shop:item:pao_de_queijo', '/ticoloja-item pao_de_queijo'],
    ['tico:shop:confirm:0123456789abcdef', '/ticoloja-confirm 0123456789abcdef'],
    ['tico:shop:cancel:0123456789abcdef', '/ticoloja-cancel 0123456789abcdef'],
  ];

  for (const [id, expected] of callbacks) {
    const extracted = extractInteractiveCommand({
      interactiveResponseMessage: {
        nativeFlowResponseMessage: { paramsJson: JSON.stringify({ id }) },
      },
    });
    assert.equal(extracted, expected, 'unexpected callback mapping for ' + id);
    assert.equal(isFreeGroupCommandAllowed(extracted), false,
      'internal command text must not be executable manually');
    assert.equal(isFreeGroupCommandAllowed(extracted, { interactiveCommand: extracted }), true,
      'trusted Native Flow response should pass: ' + id);
  }
});

test('permite invalidar o cache de um grupo ou de todos', () => {
  invalidateGroupAccessCache(groupId);
  invalidateGroupAccessCache();
});


test('o plano comunitário não libera os grupos no número principal', async () => {
  let communityLookups = 0;
  const Subscription = { findOne: async () => null };
  const status = await getGroupAccessStatus(groupId, {
    Subscription,
    now,
    instanceRole: 'primary',
    secondaryMongoUri: 'mongodb://secondary/tico_vip_comunidade',
    getCommunitySubscription: async () => {
      communityLookups += 1;
      return {
        status: 'active',
        expiresAt: new Date('2027-01-16T12:00:00.000Z'),
        dedicatedNumber: '+5511999999999',
      };
    },
  });

  assert.equal(status, 'limited');
  assert.equal(communityLookups, 0);
});

test('libera o grupo comunitário somente no processo secundário com número cadastrado', async () => {
  const Subscription = { findOne: async () => null };
  const status = await getGroupAccessStatus(groupId, {
    Subscription,
    now,
    instanceRole: 'secondary',
    instanceId: 'community-001',
    secondaryMongoUri: 'mongodb://secondary/tico_vip_comunidade',
    getCommunitySubscription: async requestedGroup => {
      assert.equal(requestedGroup, groupId);
      return {
        instanceId: 'community-001',
        status: 'active',
        expiresAt: new Date('2027-01-16T12:00:00.000Z'),
        dedicatedNumber: '+5511999999999',
      };
    },
  });

  assert.equal(status, 'full');
});

test('não libera plano comunitário secundário sem número dedicado comprado/cadastrado', async () => {
  const Subscription = { findOne: async () => null };
  const status = await getGroupAccessStatus(groupId, {
    Subscription,
    now,
    instanceRole: 'secondary',
    instanceId: 'community-001',
    secondaryMongoUri: 'mongodb://secondary/tico_vip_comunidade',
    getCommunitySubscription: async () => ({
      instanceId: 'community-001',
      status: 'active',
      expiresAt: new Date('2027-01-16T12:00:00.000Z'),
      dedicatedNumber: null,
    }),
  });

  assert.equal(status, 'limited');
});

test('não consulta o banco comunitário secundário quando a URI não está configurada', async () => {
  let communityLookups = 0;
  const Subscription = { findOne: async () => null };
  const status = await getGroupAccessStatus(groupId, {
    Subscription,
    now,
    instanceRole: 'secondary',
    secondaryMongoUri: '',
    getCommunitySubscription: async () => {
      communityLookups += 1;
      return null;
    },
  });

  assert.equal(status, 'limited');
  assert.equal(communityLookups, 0);
});


test('permite a gestão comunitária nos grupos gratuitos, preservando validação de titular e admin', () => {
  for (const command of [
    '!comunidade', '!comgrupos', '!comadd COM-AB12CD34',
    '!comrem COM-AB12CD34', '!comlimites', '!compainel',
    '!comstatus', '!comsuporte', '!comnumero COM-AB12CD34 +5511999999999', '!botconfig COM-AB12CD34', '!botnome COM-AB12CD34 Tico', '!botfoto COM-AB12CD34',
  ]) {
    assert.equal(isFreeGroupCommandAllowed(command), true, command);
  }
});


test('os grupos VIP permanentes do número principal não liberam recursos em processos secundários', async () => {
  const includedGroupId = '120363431499204883@g.us';
  const Subscription = { findOne: async () => null };
  assert.equal(
    await getGroupAccessStatus(includedGroupId, {
      Subscription,
      now,
      instanceRole: 'secondary',
      secondaryMongoUri: '',
    }),
    'limited'
  );
});


test('não libera grupo comunitário de outra instanceId no processo secundário', async () => {
  const Subscription = { findOne: async () => null };
  const status = await getGroupAccessStatus(groupId, {
    Subscription,
    now,
    instanceRole: 'secondary',
    instanceId: 'community-001',
    secondaryMongoUri: 'mongodb://secondary/tico_vip_comunidade',
    getCommunitySubscription: async () => ({
      instanceId: 'community-002',
      status: 'active',
      expiresAt: new Date('2027-01-16T12:00:00.000Z'),
      dedicatedNumber: '+5511999999999',
    }),
  });

  assert.equal(status, 'limited');
});

test('não libera comunidade secundária sem instanceId configurada', async () => {
  let communityLookups = 0;
  const Subscription = { findOne: async () => null };
  const status = await getGroupAccessStatus(groupId, {
    Subscription,
    now,
    instanceRole: 'secondary',
    secondaryMongoUri: 'mongodb://secondary/tico_vip_comunidade',
    getCommunitySubscription: async () => {
      communityLookups += 1;
      return {
        instanceId: 'community-001',
        status: 'active',
        expiresAt: new Date('2027-01-16T12:00:00.000Z'),
        dedicatedNumber: '+5511999999999',
      };
    },
  });

  assert.equal(status, 'limited');
  assert.equal(communityLookups, 0);
});

test('libera somente a consulta pessoal /atividade nos grupos gratuitos', () => {
  assert.equal(isFreeGroupCommandAllowed('!atividade'), true);
  assert.equal(isFreeGroupCommandAllowed('/actividade'), true);
  for (const command of [
    '!atividade semanal',
    '!atividade ranking',
    '!atividade on',
    '!atividade off',
  ]) {
    assert.equal(isFreeGroupCommandAllowed(command), false, command);
  }
});


test('comandos públicos do evento de Natal funcionam nos grupos gratuitos', () => {
  for (const command of [
    '!arvore',
    '!arvore status',
    '!arvore periodo 2026-12-25T09:00:00-03:00 2026-12-26T00:00:00-03:00',
    '!arvore encerrar',
    '!enfeite',
    '!presente',
  ]) {
    assert.equal(
      isFreeGroupCommandAllowed(command),
      true,
      'Natal command must pass the free-group gate: ' + command,
    );
  }
});

test('separa o cache por instância e invalida todas as entradas do grupo', async t => {
  const { Subscription } = require('../../src/models/billing/TicoBilling');
  const group = '120363777777770009@g.us';
  const options = { instanceRole: 'secondary', instanceId: 'a', now };
  t.after(() => invalidateGroupAccessCache(group));
  let calls = 0;
  t.mock.method(Subscription, 'findOne', async () => {
    calls++;
    return calls === 1 ? { plan: 'basic', status: 'active', expiresAt: new Date(+now + 60000) } : null;
  });
  const oldUri = process.env.TICO_SECONDARY_MONGO_URI;
  delete process.env.TICO_SECONDARY_MONGO_URI;
  t.after(() => {
    if (oldUri !== undefined) process.env.TICO_SECONDARY_MONGO_URI = oldUri;
  });
  assert.equal(await getGroupAccessStatus(group, options), 'full');
  assert.equal(await getGroupAccessStatus(group, options), 'full');
  assert.equal(calls, 1);
  assert.equal(await getGroupAccessStatus(group, { ...options, instanceId: 'b' }), 'limited');
  invalidateGroupAccessCache(group);
  assert.equal(await getGroupAccessStatus(group, options), 'limited');
  assert.equal(calls, 3);
});
