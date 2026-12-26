'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const billing = require('../../src/handlers/cobranca');

function pixKey() {
  return billing.PIX_RANDOM_KEY;
}

test('identifica somente links do host oficial de convite de grupos WhatsApp', () => {
  assert.equal(billing.extractGroupInviteCode('Convite: https://chat.whatsapp.com/AbCdEf_123456'), 'AbCdEf_123456');
  assert.equal(billing.extractGroupInviteCode('chat.whatsapp.com/AbCdEf_123456'), 'AbCdEf_123456');
  assert.equal(billing.extractGroupInviteCode('https://chat.whatsapp.com.evil.example/AbCdEf_123456'), null);
  assert.equal(billing.extractGroupInviteCode('https://example.com/chat.whatsapp.com/AbCdEf_123456'), null);
});

test('usa a mesma chave Pix aleatória nos três tipos de cobrança', () => {
  assert.equal(billing.PIX_RANDOM_KEY, '0b885308-773f-4c89-aa86-e0269f6a3575');
  assert.equal(billing.PIX_KEY_DISPLAY, '0b885308-773f-4c89-aa86-e0269f6a3575');
  for (const plan of ['basic', 'support', 'transfer']) {
    assert.deepEqual(billing.getConfiguredPixKey(plan), {
      key: '0b885308-773f-4c89-aa86-e0269f6a3575',
      reason: null,
    });
  }
  assert.deepEqual(billing.getConfiguredPixKey('invalid'), {
    key: null,
    reason: 'PLANO_INVALIDO',
  });
});

test('só autoriza o número administrativo confirmado e apenas no privado', () => {
  const admin = '5565993354137@s.whatsapp.net';
  assert.equal(billing.isAuthorizedAdminSender({
    isPrivate: true,
    senderJid: admin,
  }), true);

  assert.equal(billing.isAuthorizedAdminSender({
    isPrivate: true,
    senderJid: '12345678901@lid',
    alternateJids: [admin],
  }), true);

  assert.equal(billing.isAuthorizedAdminSender({
    isPrivate: false,
    senderJid: admin,
  }), false);

  assert.equal(billing.isAuthorizedAdminSender({
    isPrivate: true,
    senderJid: '5565993354138@s.whatsapp.net',
  }), false);
});

test('normaliza os nomes de planos, valores e comandos com prefixo', () => {
  assert.equal(billing.planFromInput('básico'), 'basic');
  assert.equal(billing.planFromInput('SUPORTE'), 'support');
  assert.equal(billing.planFromInput('VIP'), 'support');
  assert.equal(billing.planFromInput('Tico VIP'), 'support');
  assert.equal(billing.planFromInput('transferência'), 'transfer');
  assert.equal(billing.formatMoney(499), 'R$ 4,99');
  assert.deepEqual(billing.parseCommand('/pagamento basico', ['/']), {
    prefix: '/',
    name: 'pagamento',
    args: ['basico'],
    rawArgs: 'basico',
  });
});

test('adiciona um mês-calendário sem avançar indevidamente o dia', () => {
  const result = billing.addOneCalendarMonth(new Date(2026, 0, 31, 12, 0, 0));
  assert.equal(result.getFullYear(), 2026);
  assert.equal(result.getMonth(), 1);
  assert.equal(result.getDate(), 28);
  assert.equal(result.getHours(), 12);
});

test('convite recebido no privado cria uma intenção e informa planos e condições', async () => {
  let saved = null;
  const sent = [];
  const models = {
    InviteIntent: {
      findOneAndUpdate: async (filter, update, options) => {
        saved = { filter, update, options };
        return { _id: 'invite-1' };
      },
    },
  };
  const sock = {
    sendMessage: async (...args) => sent.push(args),
    groupGetInviteInfo: async () => ({ subject: 'Grupo de Teste' }),
  };
  const msg = { pushName: 'Cliente', key: { remoteJid: '5511999999999@s.whatsapp.net' } };

  const handled = await billing.handleBillingMessage(sock, msg, {
    jid: '5511999999999@s.whatsapp.net',
    caption: 'https://chat.whatsapp.com/AbCdEf_123456',
    senderJid: '5511999999999@s.whatsapp.net',
    alternateJids: [],
    isPrivate: true,
    prefixes: ['/'],
    models,
  });

  assert.equal(handled, true);
  assert.equal(saved.update.$set.inviteCode, 'AbCdEf_123456');
  assert.equal(saved.update.$set.inviteLink, 'https://chat.whatsapp.com/AbCdEf_123456');
  assert.match(sent[0][1].text, /R\$ 4,99\/mês por grupo/);
  assert.match(sent[0][1].text, /R\$ 6,99\/mês por grupo/);
  assert.match(sent[0][1].text, /TICO VIP/);
  assert.match(sent[0][1].text, /suporte prioritário/i);
  assert.match(sent[0][1].text, /backupvip/);
  assert.match(sent[0][1].text, /suportevip/);
  assert.doesNotMatch(sent[0][1].text, /CONFIRMAÇÃO MANUAL|conferência manual/i);
  assert.match(sent[0][1].text, /TRANSFERÊNCIA DE GRUPO[\s\S]*R\$ 1,99/i);
});

test('extrai convite nativo groupInviteMessage inclusive dentro de mensagem efêmera', () => {
  const expiresAt = Math.floor(Date.now() / 1000) + 3600;
  const content = {
    ephemeralMessage: {
      message: {
        groupInviteMessage: {
          groupJid: '120363000000000000@g.us',
          inviteCode: 'NativeCode_123456',
          inviteExpiration: expiresAt,
          groupName: 'Grupo Nativo',
          caption: 'Convite para participar do meu grupo no WhatsApp',
        },
      },
    },
  };

  const invite = billing.extractGroupInviteDetails('', content);
  assert.equal(invite.inviteCode, 'NativeCode_123456');
  assert.equal(invite.inviteLink, 'https://chat.whatsapp.com/NativeCode_123456');
  assert.equal(invite.groupId, '120363000000000000@g.us');
  assert.equal(invite.groupName, 'Grupo Nativo');
  assert.equal(invite.source, 'native');
  assert.equal(invite.expired, false);
  assert.equal(invite.expiresAt.getTime(), expiresAt * 1000);
});

test('cartão nativo de convite recebe a resposta completa de planos no prefixo padrão !', async () => {
  let saved = null;
  const sent = [];
  const ownerJid = '5511999999999@s.whatsapp.net';
  const content = {
    groupInviteMessage: {
      groupJid: '120363000000000000@g.us',
      inviteCode: 'NativeCode_123456',
      inviteExpiration: Math.floor(Date.now() / 1000) + 3600,
      groupName: 'Grupo Nativo',
    },
  };
  const models = {
    InviteIntent: {
      findOneAndUpdate: async (filter, update, options) => {
        saved = { filter, update, options };
        return { _id: 'native-invite-1' };
      },
    },
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const msg = { pushName: 'Cliente', key: { remoteJid: ownerJid } };

  const handled = await billing.handleBillingMessage(sock, msg, {
    jid: ownerJid,
    caption: '',
    senderJid: ownerJid,
    alternateJids: [],
    isPrivate: true,
    prefixes: ['!', '.', '/', ',', '#'],
    messageContent: content,
    models,
  });

  assert.equal(handled, true);
  assert.equal(saved.update.$set.inviteCode, 'NativeCode_123456');
  assert.equal(saved.update.$set.inviteLink, 'https://chat.whatsapp.com/NativeCode_123456');
  assert.equal(saved.update.$set.groupId, '120363000000000000@g.us');
  assert.equal(saved.update.$set.groupName, 'Grupo Nativo');
  assert.equal(sent.length, 1);
  assert.equal(sent[0][1].text, billing._helpers.inviteResponse('!'));
  assert.match(sent[0][1].text, /!pagamento basico/);
  assert.match(sent[0][1].text, /!pagamento vip/);
  assert.match(sent[0][1].text, /!paguei CODIGO/);
  assert.match(sent[0][1].text, /!minhamensalidade/);
});

test('convite nativo em envelopes aninhados recebe exatamente a mensagem de /planos', async () => {
  const ownerJid = '5511999999999@s.whatsapp.net';
  const sent = [];
  let saved = null;
  const wrappedContent = {
    deviceSentMessage: {
      message: {
        ephemeralMessage: {
          message: {
            editedMessage: {
              message: {
                groupInviteMessage: {
                  groupJid: '120363000000000000@g.us',
                  inviteCode: 'WrappedNative_123456',
                  inviteExpiration: Math.floor(Date.now() / 1000) + 3600,
                  groupName: 'Grupo Nativo',
                },
              },
            },
          },
        },
      },
    },
  };
  const models = {
    InviteIntent: {
      findOneAndUpdate: async (filter, update, options) => {
        saved = { filter, update, options };
        return { _id: 'native-wrapped-invite' };
      },
    },
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const msg = { pushName: 'Cliente', key: { remoteJid: ownerJid } };

  const handled = await billing.handleBillingMessage(sock, msg, {
    jid: ownerJid,
    caption: '',
    senderJid: ownerJid,
    alternateJids: [],
    isPrivate: true,
    prefixes: ['!'],
    messageContent: wrappedContent,
    models,
  });

  assert.equal(handled, true);
  assert.equal(saved.update.$set.inviteCode, 'WrappedNative_123456');
  assert.equal(saved.update.$set.groupId, '120363000000000000@g.us');
  assert.equal(sent.length, 1);
  assert.equal(sent[0][1].text, billing._helpers.plansResponse('!'));
  assert.match(sent[0][1].text, /PLANOS DO TICO/);
  const linhasPlanos = sent[0][1].text.split(String.fromCharCode(10));
  assert.equal(linhasPlanos[0], '┏━━ ⋆｡𖦹°⭒✦⭒°𖦹｡⋆ ━━┓');
  assert.equal(linhasPlanos[1], '┋✦ 💳 PLANOS DO TICO ✦');
  assert.equal(linhasPlanos[2], '┋   VALORES E CONTRATAÇÃO');
  assert.equal(linhasPlanos[3], '┗━━ ⋆｡𖦹°⭒✦⭒°𖦹｡⋆ ━━┛');
  assert.doesNotMatch(sent[0][1].text, /PAGAMENTOS/);
  assert.ok(!sent[0][1].text.includes('┏━━〔') && !sent[0][1].text.includes('┃ '));
  assert.match(sent[0][1].text, /POLÍTICA DE ESTORNO/);
});

test('guarda convite nativo expirado sem avisar antes da aprovação manual do pagamento', async () => {
  let saved = null;
  const sent = [];
  const ownerJid = '5511999999999@s.whatsapp.net';
  const expiredAt = new Date(Math.floor((Date.now() - 60 * 1000) / 1000) * 1000);
  const models = {
    InviteIntent: {
      findOneAndUpdate: async (filter, update) => {
        saved = { filter, update };
        return { _id: 'expired-invite-intent' };
      },
    },
  };
  const sock = {
    sendMessage: async (...args) => sent.push(args),
    groupGetInviteInfo: async () => {
      throw new Error('Não deve consultar um convite que já expirou');
    },
  };
  const msg = { key: { remoteJid: ownerJid } };

  const handled = await billing.handleBillingMessage(sock, msg, {
    jid: ownerJid,
    caption: '',
    senderJid: ownerJid,
    isPrivate: true,
    prefixes: ['!'],
    messageContent: {
      groupInviteMessage: {
        groupJid: '120363000000000000@g.us',
        inviteCode: 'ExpiredCode_123456',
        inviteExpiration: Math.floor(expiredAt.getTime() / 1000),
        groupName: 'Grupo Expirado',
      },
    },
    models,
  });

  assert.equal(handled, true);
  assert.equal(saved.update.$set.inviteCode, 'ExpiredCode_123456');
  assert.equal(saved.update.$set.inviteExpiresAt.getTime(), expiredAt.getTime());
  assert.equal(sent.length, 1);
  assert.match(sent[0][1].text, /PLANOS DO TICO/);
  assert.match(sent[0][1].text, /!pagamento basico/);
  assert.doesNotMatch(sent[0][1].text, /CONVITE EXPIRADO|O convite nativo do grupo expirou/i);
});

test('convite válido substitui convite antigo numa solicitação que ainda aguarda pagamento', async () => {
  let attached = null;
  let savedInvite = null;
  const sent = [];
  const ownerJid = '5511999999999@s.whatsapp.net';
  const payment = { _id: 'payment-pending', requestId: 'TK-AB12CD34', inviteCode: 'OldExpiredCode_123' };
  const models = {
    InviteIntent: {
      findOneAndUpdate: async (filter, update) => {
        savedInvite = { filter, update };
        return { _id: 'intent' };
      },
      updateOne: async () => {},
    },
    Payment: {
      findOne: async filter => {
        assert.equal(filter.kind, 'new');
        assert.deepEqual(filter.status.$in, ['awaiting_payment', 'pending_review']);
        assert.equal(Object.prototype.hasOwnProperty.call(filter, 'inviteCode'), false);
        return payment;
      },
      findOneAndUpdate: async (filter, update) => {
        attached = { filter, update };
        return { ...payment, requestId: 'TK-AB12CD34' };
      },
    },
  };
  const sock = {
    sendMessage: async (...args) => sent.push(args),
    groupGetInviteInfo: async () => ({
      id: '120363000000000001@g.us',
      subject: 'Grupo Atualizado',
    }),
  };
  const msg = { key: { remoteJid: ownerJid } };

  const handled = await billing.handleBillingMessage(sock, msg, {
    jid: ownerJid,
    caption: '',
    senderJid: ownerJid,
    isPrivate: true,
    prefixes: ['!'],
    messageContent: {
      groupInviteMessage: {
        groupJid: '120363000000000001@g.us',
        inviteCode: 'FreshInviteCode_12345',
        inviteExpiration: Math.floor(Date.now() / 1000) + 3600,
        groupName: 'Grupo Atualizado',
      },
    },
    models,
  });

  assert.equal(handled, true);
  assert.equal(savedInvite.update.$set.inviteCode, 'FreshInviteCode_12345');
  assert.equal(attached.filter._id, payment._id);
  assert.equal(Object.prototype.hasOwnProperty.call(attached.filter, 'inviteCode'), false);
  assert.equal(attached.update.$set.inviteCode, 'FreshInviteCode_12345');
  assert.equal(attached.update.$set.groupId, '120363000000000001@g.us');
  assert.match(sent[0][1].text, /CONVITE VINCULADO À SOLICITAÇÃO/);
});

test('/planos apresenta os valores e instruções com a identidade visual do Tico', async () => {
  const sent = [];
  const sock = { sendMessage: async (...args) => sent.push(args) };

  const handled = await billing.handleBillingMessage(sock, { key: {} }, {
    jid: '5511999999999@s.whatsapp.net',
    caption: '/planos',
    senderJid: '5511999999999@s.whatsapp.net',
    isPrivate: true,
    prefixes: ['/'],
    models: {},
  });

  assert.equal(handled, true);
  assert.equal(sent.length, 1);
  const message = sent[0][1].text;
  assert.match(message, /^┏━━ ⋆｡𖦹°⭒✦⭒°𖦹｡⋆ ━━┓/);
  assert.match(message, /┋✦ 💳 PLANOS DO TICO ✦/);
  assert.match(message, /┋   VALORES E CONTRATAÇÃO/);
  assert.doesNotMatch(message, /PAGAMENTOS/);
  assert.ok(message.includes('┋✦ 💳 PLANOS DO TICO ✦'));
  assert.ok(!message.includes('┏━━〔') && !message.includes('┃ '));
  const messageLines = message.split(String.fromCharCode(10));
  const basicPriceLine = messageLines.findIndex(line => line.includes('R$ 4,99/mês por grupo'));
  assert.ok(basicPriceLine > 0);
  const communitySectionLine = messageLines.findIndex(line => line.includes('TICO VIP COMUNIDADE'));
  const discountSectionLine = messageLines.findIndex(line => line.includes('DESCONTOS POR PAGAMENTO ANTECIPADO'));
  const renewalSectionLine = messageLines.findIndex(line => line.includes('RENOVAÇÃO E CONSULTA'));
  const sectionDivider = '┋━━━━━━━━━━━━━━━━━━━━';
  assert.ok(discountSectionLine > communitySectionLine, 'descontos devem ficar depois dos planos');
  assert.ok(discountSectionLine < renewalSectionLine, 'descontos devem ficar imediatamente antes da renovação');
  assert.equal(messageLines[discountSectionLine - 1], sectionDivider);
  assert.equal(messageLines[renewalSectionLine - 1], sectionDivider);
  assert.equal(messageLines.at(-1), '┗━━ ⋆｡𖦹°⭒✦⭒°𖦹｡⋆ ━━┛');
  assert.match(message, /MAIS DE 600 COMANDOS/);
  assert.match(message, /Jogos, figurinhas, downloads, relacionamentos, ferramentas administrativas/i);
  assert.match(message, /R\$ 4,99\/mês por grupo/);
  assert.match(message, /R\$ 6,99\/mês por grupo/);
  assert.match(message, /Recebe as atualizações do Tico primeiro/);
  assert.match(message, /TICO VIP/);
  assert.match(message, /backupvip/);
  assert.match(message, /suportevip/);
  assert.match(message, /CONTRATAR: \*\/pagamento basico\*/);
  assert.match(message, /CONTRATAR: \*\/pagamento vip\*/);
  assert.match(message, /┋⟡ \/transferirgrupo LINK_DO_NOVO_GRUPO/);
  assert.match(message, /┋⟡ \/backupvip/);
  assert.match(message, /┋⟡ \/restaurarvip/);
  assert.match(message, /Consulte todos os benefícios e limites/);
  assert.ok(message.includes('/menuvip'));
  assert.match(message, /R\$ 1,99 por transferência/);
  assert.match(message, /cobrança única, não mensal/i);
  assert.match(message, /transferência de grupo gratuita a cada 7 dias/);
  assert.match(message, /2 meses: 10% de desconto/);
  assert.match(message, /6 meses ou mais: 30% de desconto/);
  assert.doesNotMatch(message, /DURAÇÃO: 1 mês/);
  assert.match(message, /paguei CODIGO/);
  assert.doesNotMatch(message, /CONVITE DO GRUPO|antes de pagar ou depois que o pagamento for confirmado/i);
  assert.doesNotMatch(message, /CONFIRMAÇÃO MANUAL|conferência manual/i);
  assert.match(message, /POLÍTICA DE ESTORNO/i);
  assert.match(message, /não fazemos estornos nem devoluções de valores/i);
});

test('cartões de cobrança preservam dados financeiros e usam os cabeçalhos corretos', () => {
  const formatar = billing._helpers.decorarMensagemPagamento;
  const pedido = formatar('SOLICITAÇÃO PIX', [
    '🧾 *CÓDIGO DO PEDIDO*',
    '*TK-1A2B3C4D*',
    '',
    '💰 Valor: *R$ 4,99*',
    '📲 Chave: *0b885308-773f-4c89-aa86-e0269f6a3575*',
    '',
    '🛑 *CANCELAMENTO*',
    '*DEPOIS DE PAGAR*',
    '*!paguei TK-1A2B3C4D*',
  ], { icon: '💳' });

  const linhasPedido = pedido.split('\n');
  assert.equal(linhasPedido[0], '┏━━ ⋆｡𖦹°⭒✦⭒°𖦹｡⋆ ━━┓');
  assert.equal(linhasPedido[1], '┋✦ 💳 SOLICITAÇÃO PIX ✦');
  assert.equal(linhasPedido[2], '┗━━ ⋆｡𖦹°⭒✦⭒°𖦹｡⋆ ━━┛');
  assert.equal(linhasPedido.at(-1), '┗━━ ⋆｡𖦹°⭒✦⭒°𖦹｡⋆ ━━┛');
  assert.doesNotMatch(pedido, /PAGAMENTOS/);
  assert.match(pedido, /┋✦ 🧾 CÓDIGO DO PEDIDO/);
  assert.match(pedido, /┋✦ 🛑 CANCELAMENTO/);
  assert.match(pedido, /┋✦ DEPOIS DE PAGAR/);
  assert.match(pedido, /TK-1A2B3C4D/);
  assert.doesNotMatch(pedido, /┋✦ TK-1A2B3C4D ✦/);
  assert.match(pedido, /R\$ 4,99/);
  assert.match(pedido, /0b885308-773f-4c89-aa86-e0269f6a3575/);
  assert.match(pedido, /┋⟡ !paguei TK-1A2B3C4D/);

  const avisoAdmin = formatar('NOVO PAGAMENTO', [
    'Pedido: *TK-1A2B3C4D*',
    'Valor: *R$ 4,99*',
  ], { icon: '🔔' });

  assert.match(avisoAdmin, /┋✦ 🔔 NOVO PAGAMENTO/);
  assert.doesNotMatch(avisoAdmin, /ADM PAGAMENTOS/);
  assert.match(avisoAdmin, /TK-1A2B3C4D/);
  assert.match(avisoAdmin, /R\$ 4,99/);
});

test('comandos administrativos não executam em grupos nem para outros números', async () => {
  let reads = 0;
  const models = {
    Payment: { find: async () => { reads += 1; return []; } },
    Subscription: { find: async () => { reads += 1; return []; } },
  };
  const sent = [];
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const msg = { key: {} };

  const groupHandled = await billing.handleBillingMessage(sock, msg, {
    jid: '120363000000000000@g.us',
    caption: '/pagamentos',
    senderJid: '5565993354137@s.whatsapp.net',
    isPrivate: false,
    prefixes: ['/'],
    models,
  });
  const otherHandled = await billing.handleBillingMessage(sock, msg, {
    jid: '5511888888888@s.whatsapp.net',
    caption: '/mensalidades',
    senderJid: '5511888888888@s.whatsapp.net',
    isPrivate: true,
    prefixes: ['/'],
    models,
  });

  assert.equal(groupHandled, true);
  assert.equal(otherHandled, true);
  assert.equal(reads, 0);
  assert.equal(sent.length, 2);
  assert.match(sent[0][1].text, /só funcionam no privado/i);
  assert.match(sent[1][1].text, /só pode ser utilizado pelo responsável/i);
});

test('comandos administrativos funcionam no privado do número autorizado', async () => {
  const sent = [];
  const models = {
    Subscription: { find: async () => [] },
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const handled = await billing.handleBillingMessage(sock, {
    key: { remoteJid: '5565993354137@s.whatsapp.net' },
  }, {
    jid: '5565993354137@s.whatsapp.net',
    caption: '/mensalidades',
    senderJid: '5565993354137@s.whatsapp.net',
    isPrivate: true,
    prefixes: ['/'],
    models,
  });

  assert.equal(handled, true);
  assert.match(sent[0][1].text, /não existem mensalidades/i);
});

test('comandos administrativos aceitam a variante brasileira do telefone autorizado sem nono dígito', async () => {
  const sent = [];
  let queryCount = 0;
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const phoneWithoutNinthDigit = '556593354137@s.whatsapp.net';
  const handled = await billing.handleBillingMessage(sock, {
    key: { remoteJid: phoneWithoutNinthDigit },
  }, {
    jid: phoneWithoutNinthDigit,
    caption: '/mensalidades',
    senderJid: phoneWithoutNinthDigit,
    isPrivate: true,
    prefixes: ['/'],
    models: { Subscription: { find: async () => { queryCount += 1; return []; } } },
  });

  assert.equal(handled, true);
  assert.equal(queryCount, 1, 'a consulta administrativa deve ser executada');
  assert.match(sent[0][1].text, /não existem mensalidades/i);
});

test('/pagamentos reconhece o telefone administrativo no JID privado mesmo quando o remetente chega como LID', async () => {
  const sent = [];
  let queryCount = 0;
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const models = {
    Payment: {
      find: async (filter) => {
        queryCount += 1;
        assert.deepEqual(filter, { status: 'pending_review' });
        return [];
      },
    },
  };
  const adminPhoneJid = '5565993354137@s.whatsapp.net';
  const handled = await billing.handleBillingMessage(sock, {
    key: { remoteJid: adminPhoneJid },
  }, {
    jid: adminPhoneJid,
    caption: '/pagamentos',
    senderJid: '10485760000123@lid',
    alternateJids: [],
    isPrivate: true,
    prefixes: ['/'],
    models,
  });

  assert.equal(handled, true);
  assert.equal(queryCount, 1, 'a fila de pagamentos deve ser consultada');
  assert.match(sent[0][1].text, /não há pagamentos aguardando conferência/i);
  assert.doesNotMatch(sent[0][1].text, /ADM PAGAMENTOS/);
});

test('gera solicitação usando a chave Pix aleatória sem depender dos antigos códigos de ambiente', async () => {
  const original = process.env.TICO_PIX_BASIC;
  delete process.env.TICO_PIX_BASIC;
  let consumed = 0;
  let created = 0;
  const sent = [];
  const models = {
    InviteIntent: {
      findOne: async () => ({ _id: 'invite-2', inviteCode: 'AbCdEf_123456', inviteLink: 'https://chat.whatsapp.com/AbCdEf_123456' }),
      updateOne: async () => { consumed += 1; },
    },
    Payment: { create: async () => { created += 1; } },
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };

  try {
    const handled = await billing.handleBillingMessage(sock, {}, {
      jid: '5511999999999@s.whatsapp.net',
      caption: '/pagamento basico',
      senderJid: '5511999999999@s.whatsapp.net',
      isPrivate: true,
      prefixes: ['/'],
      models,
    });
    assert.equal(handled, true);
    assert.equal(created, 1);
    assert.equal(consumed, 1);
    assert.ok(sent[0][1].text.includes('CHAVE PIX — ALEATÓRIA'));
    assert.ok(sent[0][1].text.includes('0b885308-773f-4c89-aa86-e0269f6a3575'));
    assert.doesNotMatch(sent[0][1].text, /5565993354137|99335-4137/);
    assert.match(sent[1][1].text, /^TK-[A-F0-9]{8}$/);
    assert.equal(sent[2][1].text, '0b885308-773f-4c89-aa86-e0269f6a3575');
  } finally {
    if (original === undefined) delete process.env.TICO_PIX_BASIC;
    else process.env.TICO_PIX_BASIC = original;
  }
});

test('vencimento marca a mensalidade como expirada e retira o bot do grupo', async () => {
  const expired = {
    _id: 'subscription-1',
    groupId: '120363000000000000@g.us',
    ownerJid: '5511999999999@s.whatsapp.net',
    groupName: 'Grupo de teste',
    expiresAt: new Date('2026-11-01T12:00:00.000Z'),
  };
  const updates = [];
  const left = [];
  const sent = [];
  const models = {
    Subscription: {
      find: async () => [expired],
      findOneAndUpdate: async (filter, update) => {
        updates.push({ filter, update });
        return { ...expired, status: 'expired' };
      },
    },
  };
  const sock = {
    sendMessage: async (...args) => sent.push(args),
    groupLeave: async groupId => left.push(groupId),
  };

  await billing.processBillingMaintenance(sock, models, new Date('2026-11-29T12:00:00.000Z'));

  assert.equal(updates.length, 1);
  assert.equal(updates[0].update.$set.status, 'expired');
  assert.deepEqual(left, [expired.groupId]);
  assert.equal(sent.length, 2);
});


test('cria solicitação com valor correto e envia a chave Pix aleatória', async () => {
  const original = process.env.TICO_PIX_BASIC;
  process.env.TICO_PIX_BASIC = pixKey();
  let created = null;
  let consumed = 0;
  const sent = [];
  const models = {
    InviteIntent: {
      findOne: async () => ({ _id: 'invite-3', inviteCode: 'AbCdEf_123456', inviteLink: 'https://chat.whatsapp.com/AbCdEf_123456' }),
      updateOne: async () => { consumed += 1; },
    },
    Payment: {
      create: async values => {
        created = values;
        return values;
      },
    },
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };

  try {
    const handled = await billing.handleBillingMessage(sock, {}, {
      jid: '5511999999999@s.whatsapp.net',
      caption: '/pagamento basico',
      senderJid: '5511999999999@s.whatsapp.net',
      isPrivate: true,
      prefixes: ['/'],
      models,
    });

    assert.equal(handled, true);
    assert.equal(created.plan, 'basic');
    assert.equal(created.kind, 'new');
    assert.equal(created.amountCents, 499);
    assert.equal(created.status, 'awaiting_payment');
    assert.match(created.requestId, /^TK-[A-F0-9]{8}$/);
    assert.equal(consumed, 1);
    assert.equal(sent.length, 3);
    assert.match(sent[0][1].text, /R\$\s*4,99/);
    assert.ok(sent[0][1].text.includes(billing.PIX_KEY_DISPLAY), 'a mensagem principal deve exibir a chave Pix aleatória');
    assert.ok(sent[0][1].text.includes('Tipo de chave: *Aleatória*'));
    assert.doesNotMatch(sent[0][1].text, /5565993354137|99335-4137/);
    assert.match(sent[0][1].text, new RegExp(created.requestId));
    assert.match(sent[0][1].text, /paguei/);
    assert.ok(sent[0][1].text.includes('/cancelarpagamento ' + created.requestId));
    assert.match(sent[0][1].text, new RegExp('┋⟡ /cancelarpagamento ' + created.requestId));
    assert.equal(sent[1][1].text, created.requestId, 'a segunda mensagem deve conter somente o código do pedido');
    assert.equal(sent[2][1].text, pixKey(), 'a terceira mensagem deve conter somente a chave Pix em formato copiável');
  } finally {
    if (original === undefined) delete process.env.TICO_PIX_BASIC;
    else process.env.TICO_PIX_BASIC = original;
  }
});

test('leva a data de expiração do convite nativo para a solicitação PIX', async () => {
  const original = process.env.TICO_PIX_BASIC;
  process.env.TICO_PIX_BASIC = pixKey();
  const ownerJid = '5511999999999@s.whatsapp.net';
  const inviteExpiresAt = new Date(Date.now() - 60 * 1000);
  let created = null;
  let consumed = 0;
  const sent = [];
  const models = {
    InviteIntent: {
      findOne: async () => ({
        _id: 'intent-expired',
        ownerJid,
        inviteCode: 'ExpiredNative_12345',
        inviteLink: 'https://chat.whatsapp.com/ExpiredNative_12345',
        inviteExpiresAt,
        groupId: null,
      }),
      updateOne: async () => { consumed += 1; },
    },
    Payment: {
      create: async values => { created = values; return values; },
    },
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };

  try {
    const handled = await billing.handleBillingMessage(sock, {}, {
      jid: ownerJid,
      caption: '!pagamento basico',
      senderJid: ownerJid,
      isPrivate: true,
      prefixes: ['!'],
      models,
    });

    assert.equal(handled, true);
    assert.equal(created.inviteCode, 'ExpiredNative_12345');
    assert.equal(created.inviteExpiresAt.getTime(), inviteExpiresAt.getTime());
    assert.equal(created.status, 'awaiting_payment');
    assert.equal(consumed, 1);
    assert.equal(sent.length, 3);
    assert.match(sent[1][1].text, /^TK-[A-F0-9]{8}$/);
    assert.equal(sent[2][1].text, pixKey());
    assert.doesNotMatch(sent[0][1].text, /convite.*expirado/i);
  } finally {
    if (original === undefined) delete process.env.TICO_PIX_BASIC;
    else process.env.TICO_PIX_BASIC = original;
  }
});

test('Tico VIP também envia a chave Pix isolada sem removê-la da mensagem principal', async () => {
  const original = process.env.TICO_PIX_SUPPORT;
  const payload = pixKey();
  process.env.TICO_PIX_SUPPORT = payload;
  const sent = [];
  const models = {
    InviteIntent: { findOne: async () => null },
    Subscription: { find: async () => [] },
    Payment: { create: async values => values },
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const identity = '5511999999999@s.whatsapp.net';

  try {
    const handled = await billing.handleBillingMessage(sock, {}, {
      jid: identity,
      caption: '/pagamento vip',
      senderJid: identity,
      isPrivate: true,
      prefixes: ['/'],
      models,
    });

    assert.equal(handled, true);
    assert.equal(sent.length, 3);
    assert.ok(sent[0][1].text.includes(billing.PIX_KEY_DISPLAY), 'a mensagem principal deve exibir a chave Pix aleatória');
    assert.ok(sent[0][1].text.includes('Tipo de chave: *Aleatória*'));
    assert.doesNotMatch(sent[0][1].text, /5565993354137|99335-4137/);
    assert.match(sent[1][1].text, /^TK-[A-F0-9]{8}$/);
    assert.ok(sent[0][1].text.includes('/cancelarpagamento ' + sent[1][1].text));
    assert.equal(sent[2][1].text, payload, 'a terceira mensagem deve conter somente a chave Pix copiável');
  } finally {
    if (original === undefined) delete process.env.TICO_PIX_SUPPORT;
    else process.env.TICO_PIX_SUPPORT = original;
  }
});

test('/cancelarpagamento cancela somente a solicitação do próprio usuário que aguarda pagamento', async () => {
  const identity = '5511999999999@s.whatsapp.net';
  let update = null;
  const sent = [];
  const models = {
    Payment: {
      findOneAndUpdate: async (filter, change, options) => {
        update = { filter, change, options };
        return { requestId: 'TK-AB12CD34', status: 'cancelled' };
      },
      findOne: async () => null,
    },
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };

  const handled = await billing.handleBillingMessage(sock, {}, {
    jid: identity,
    caption: '/cancelarpagamento TK-AB12CD34',
    senderJid: identity,
    isPrivate: true,
    prefixes: ['/'],
    models,
  });

  assert.equal(handled, true);
  assert.equal(update.filter.requestId, 'TK-AB12CD34');
  assert.equal(update.filter.status, 'awaiting_payment');
  assert.ok(update.filter.$or.some(item => item.ownerJid.$in.includes(identity)));
  assert.equal(update.change.$set.status, 'cancelled');
  assert.ok(update.change.$set.cancelledAt instanceof Date);
  assert.match(sent[0][1].text, /PEDIDO CANCELADO/);
});

test('/cancelarpagamento não cancela pedido já enviado para conferência', async () => {
  const identity = '5511999999999@s.whatsapp.net';
  const sent = [];
  let updates = 0;
  const models = {
    Payment: {
      findOneAndUpdate: async () => { updates += 1; return null; },
      findOne: async () => ({ requestId: 'TK-AB12CD34', status: 'pending_review', fulfillmentStatus: 'not_required' }),
    },
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };

  const handled = await billing.handleBillingMessage(sock, {}, {
    jid: identity,
    caption: '/cancelarpagamento TK-AB12CD34',
    senderJid: identity,
    isPrivate: true,
    prefixes: ['/'],
    models,
  });

  assert.equal(handled, true);
  assert.equal(updates, 1);
  assert.match(sent[0][1].text, /NÃO FOI POSSÍVEL CANCELAR/);
  assert.match(sent[0][1].text, /Aguardando conferência manual/);
});

test('mensalidade vencida exige novo convite antes de emitir pagamento para reativação', async () => {
  let paymentsCreated = 0;
  const sent = [];
  const models = {
    InviteIntent: { findOne: async () => null },
    Subscription: {
      find: async () => [{
        groupId: '120363000000000000@g.us',
        plan: 'basic',
        status: 'expired',
        expiresAt: new Date('2026-10-01T12:00:00.000Z'),
      }],
    },
    Payment: { findOne: async () => null, create: async () => { paymentsCreated += 1; } },
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };

  const handled = await billing.handleBillingMessage(sock, {}, {
    jid: '5511999999999@s.whatsapp.net',
    caption: '/renovar 2m',
    senderJid: '5511999999999@s.whatsapp.net',
    isPrivate: true,
    prefixes: ['/'],
    models,
  });

  assert.equal(handled, true);
  assert.equal(paymentsCreated, 0);
  assert.match(sent[0][1].text, /CONVITE NECESSÁRIO PARA REATIVAR/);
  assert.match(sent[0][1].text, /convite atualizado/i);
});


test('pagamento de plano existente direciona a renovação para o novo comando', async () => {
  const original = process.env.TICO_PIX_BASIC;
  process.env.TICO_PIX_BASIC = pixKey();
  let paymentCreated = null;
  let intentConsumed = 0;
  let subscriptionQuery = null;
  const sent = [];
  const identity = '5511999999999@s.whatsapp.net';
  const groupId = '120363000000000000@g.us';
  const models = {
    InviteIntent: {
      findOne: async () => ({
        _id: 'invite-active',
        groupId,
        inviteCode: 'AbCdEf_123456',
        inviteLink: 'https://chat.whatsapp.com/AbCdEf_123456',
      }),
      updateOne: async () => { intentConsumed += 1; },
    },
    Subscription: {
      findOne: async query => {
        subscriptionQuery = query;
        return {
          groupId,
          ownerJid: identity,
          status: 'active',
          expiresAt: new Date(Date.now() + 86400000),
        };
      },
    },
    Payment: {
      create: async value => { paymentCreated = value; },
    },
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };

  try {
    await billing.handleBillingMessage(sock, {}, {
      jid: identity,
      caption: '/pagamento basico',
      senderJid: identity,
      isPrivate: true,
      prefixes: ['/'],
      models,
    });

    assert.equal(subscriptionQuery.groupId, groupId);
    assert.equal(subscriptionQuery.$or[0].ownerJid.$in.includes(identity), true);
    assert.equal(paymentCreated, null);
    assert.equal(intentConsumed, 0);
    assert.match(sent[0][1].text, /ASSINATURA JÁ EXISTENTE/);
    assert.match(sent[0][1].text, /renovar/);
  } finally {
    if (original === undefined) delete process.env.TICO_PIX_BASIC;
    else process.env.TICO_PIX_BASIC = original;
  }
});

test('confirmação administrativa aprova o PIX e registra a assinatura do grupo após aceitar o convite', async () => {
  const adminJid = '5565993354137@s.whatsapp.net';
  const ownerJid = '5511999999999@s.whatsapp.net';
  const groupId = '120363000000000000@g.us';
  const payment = {
    _id: 'payment-1',
    requestId: 'TK-AB12CD34',
    ownerJid,
    ownerAliases: [ownerJid],
    ownerPhone: '5511999999999',
    ownerName: 'Cliente',
    kind: 'new',
    plan: 'basic',
    amountCents: 499,
    status: 'processing',
    inviteCode: 'AbCdEf_123456',
    inviteLink: 'https://chat.whatsapp.com/AbCdEf_123456',
  };
  let paymentStatusUpdate = null;
  let subscriptionUpdate = null;
  const sent = [];
  const models = {
    Payment: {
      findOneAndUpdate: async () => ({ ...payment, status: 'processing' }),
      updateOne: async (filter, update) => { paymentStatusUpdate = { filter, update }; },
    },
    Subscription: {
      findOne: async () => null,
      findOneAndUpdate: async (filter, update) => {
        subscriptionUpdate = { filter, update };
        return { groupId, ...update.$set };
      },
    },
  };
  const sock = {
    sendMessage: async (...args) => sent.push(args),
    groupGetInviteInfo: async () => ({ id: groupId, subject: 'Grupo Pago' }),
    groupFetchAllParticipating: async () => ({}),
    groupAcceptInvite: async () => groupId,
  };

  const handled = await billing.handleBillingMessage(sock, {}, {
    jid: adminJid,
    caption: '/confirmarpagamento TK-AB12CD34',
    senderJid: adminJid,
    isPrivate: true,
    prefixes: ['/'],
    models,
  });

  assert.equal(handled, true);
  assert.equal(subscriptionUpdate.filter.groupId, groupId);
  assert.equal(subscriptionUpdate.update.$set.ownerJid, ownerJid);
  assert.equal(subscriptionUpdate.update.$set.plan, 'basic');
  assert.equal(subscriptionUpdate.update.$set.amountCents, 499);
  assert.ok(subscriptionUpdate.update.$set.expiresAt instanceof Date);
  assert.equal(paymentStatusUpdate.update.$set.status, 'approved');
  assert.equal(sent.some(call => call[0] === ownerJid && /PAGAMENTO CONFIRMADO/.test(call[1].text)), true);
  assert.equal(sent.some(call => call[0] === adminJid && /aprovado/.test(call[1].text)), true);
});


test('ao confirmar pagamento com convite nativo expirado, mantém aprovação e pede novo convite', async () => {
  const adminJid = '5565993354137@s.whatsapp.net';
  const ownerJid = '5511999999999@s.whatsapp.net';
  const payment = {
    _id: 'payment-expired-native',
    requestId: 'TK-EXPIRED01',
    ownerJid,
    ownerAliases: [ownerJid],
    ownerPhone: '5511999999999',
    ownerName: 'Cliente',
    kind: 'new',
    plan: 'basic',
    amountCents: 499,
    status: 'processing',
    inviteCode: 'ExpiredNative_12345',
    inviteLink: 'https://chat.whatsapp.com/ExpiredNative_12345',
    inviteExpiresAt: new Date(Date.now() - 60 * 1000),
    groupId: '120363000000000000@g.us',
    groupName: 'Grupo Expirado',
  };
  let approvalUpdate = null;
  let inviteLookupCalls = 0;
  let joinCalls = 0;
  const sent = [];
  const models = {
    Payment: {
      findOneAndUpdate: async () => ({ ...payment, status: 'processing' }),
      updateOne: async (filter, update) => { approvalUpdate = { filter, update }; },
    },
  };
  const sock = {
    sendMessage: async (...args) => sent.push(args),
    groupGetInviteInfo: async () => { inviteLookupCalls += 1; throw new Error('Convite expirado'); },
    groupAcceptInvite: async () => { joinCalls += 1; throw new Error('Não deveria tentar entrar'); },
  };

  const handled = await billing.handleBillingMessage(sock, {}, {
    jid: adminJid,
    caption: '/confirmarpagamento TK-EXPIRED01',
    senderJid: adminJid,
    isPrivate: true,
    prefixes: ['/'],
    models,
  });

  assert.equal(handled, true);
  assert.equal(approvalUpdate.update.$set.status, 'approved');
  assert.equal(approvalUpdate.update.$set.fulfillmentStatus, 'awaiting_invite');
  assert.equal(approvalUpdate.update.$set.inviteCode, null);
  assert.equal(approvalUpdate.update.$set.inviteLink, null);
  assert.equal(approvalUpdate.update.$set.inviteExpiresAt, null);
  assert.equal(approvalUpdate.update.$set.groupId, payment.groupId);
  assert.equal(inviteLookupCalls, 0);
  assert.equal(joinCalls, 0);
  const ownerMessage = sent.find(call => call[0] === ownerJid)?.[1]?.text || '';
  const adminMessage = sent.find(call => call[0] === adminJid)?.[1]?.text || '';
  assert.match(ownerMessage, /pagamento está confirmado/i);
  assert.match(ownerMessage, /convite nativo.*expirou/i);
  assert.match(ownerMessage, /Reenvie um novo convite/i);
  assert.match(ownerMessage, /não é necessário realizar outro pagamento/i);
  assert.match(adminMessage, /solicitação permanece aprovada/i);
});

test('mantém o Tico no grupo enquanto uma renovação aguarda conferência manual', async () => {
  const expiredSoon = {
    _id: 'subscription-pending',
    groupId: '120363000000000001@g.us',
    ownerJid: '5511999999999@s.whatsapp.net',
    expiresAt: new Date('2026-11-28T12:00:00.000Z'),
  };
  let expirationUpdates = 0;
  let pendingQuery = null;
  const left = [];
  const sent = [];
  const models = {
    Subscription: {
      find: async () => [expiredSoon],
      findOneAndUpdate: async () => { expirationUpdates += 1; return expiredSoon; },
    },
    Payment: {
      findOne: async query => {
        pendingQuery = query;
        return { requestId: 'TK-PENDING01', status: 'pending_review' };
      },
    },
  };
  const sock = {
    sendMessage: async (...args) => sent.push(args),
    groupLeave: async groupId => left.push(groupId),
  };

  await billing.processBillingMaintenance(sock, models, new Date('2026-11-29T12:00:00.000Z'));

  assert.equal(pendingQuery.groupId, expiredSoon.groupId);
  assert.equal(pendingQuery.kind, 'renewal');
  assert.deepEqual(pendingQuery.status.$in, ['pending_review', 'processing']);
  assert.equal(expirationUpdates, 0);
  assert.deepEqual(left, []);
  assert.deepEqual(sent, []);
});


test('permite solicitar plano básico sem enviar o link do grupo antes do pagamento', async () => {
  const original = process.env.TICO_PIX_BASIC;
  process.env.TICO_PIX_BASIC = pixKey();
  let created = null;
  const sent = [];
  const identity = '5511999999999@s.whatsapp.net';
  const models = {
    InviteIntent: { findOne: async () => null },
    Subscription: { find: async () => [] },
    Payment: { create: async values => { created = values; return values; } },
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };

  try {
    const handled = await billing.handleBillingMessage(sock, {}, {
      jid: identity,
      caption: '/pagamento basico',
      senderJid: identity,
      isPrivate: true,
      prefixes: ['/'],
      models,
    });

    assert.equal(handled, true);
    assert.equal(created.kind, 'new');
    assert.equal(created.plan, 'basic');
    assert.equal(created.inviteCode, null);
    assert.equal(created.inviteLink, null);
    assert.match(sent[0][1].text, /depois que o pagamento for confirmado/i);
  } finally {
    if (original === undefined) delete process.env.TICO_PIX_BASIC;
    else process.env.TICO_PIX_BASIC = original;
  }
});

test('ao confirmar pagamento sem convite, informa o cliente e aguarda o link sem tentar entrar em grupo', async () => {
  const adminJid = '5565993354137@s.whatsapp.net';
  const ownerJid = '5511999999999@s.whatsapp.net';
  const payment = {
    _id: 'payment-no-invite',
    requestId: 'TK-NOLINK01',
    ownerJid,
    ownerAliases: [ownerJid],
    ownerPhone: '5511999999999',
    ownerName: 'Cliente',
    kind: 'new',
    plan: 'basic',
    amountCents: 499,
    status: 'processing',
    inviteCode: null,
    inviteLink: null,
  };
  let confirmationUpdate = null;
  const sent = [];
  const models = {
    Payment: {
      findOneAndUpdate: async () => ({ ...payment, status: 'processing' }),
      updateOne: async (filter, update) => { confirmationUpdate = { filter, update }; },
    },
  };
  const sock = {
    sendMessage: async (...args) => sent.push(args),
    groupAcceptInvite: async () => { throw new Error('Não deveria tentar entrar sem convite'); },
  };

  const handled = await billing.handleBillingMessage(sock, {}, {
    jid: adminJid,
    caption: '/confirmarpagamento TK-NOLINK01',
    senderJid: adminJid,
    isPrivate: true,
    prefixes: ['/'],
    models,
  });

  assert.equal(handled, true);
  assert.equal(confirmationUpdate.update.$set.status, 'approved');
  assert.equal(confirmationUpdate.update.$set.fulfillmentStatus, 'awaiting_invite');
  assert.equal(sent.some(call => call[0] === ownerJid && /PAGAMENTO CONFIRMADO/.test(call[1].text)), true);
  assert.equal(sent.some(call => call[0] === ownerJid && /envie agora.*link de convite/i.test(call[1].text)), true);
  assert.equal(sent.some(call => call[0] === adminJid && /precisa enviar o link do grupo/i.test(call[1].text)), true);
});

test('adiciona automaticamente o Tico quando o cliente envia o link após a confirmação do pagamento', async () => {
  const ownerJid = '5511999999999@s.whatsapp.net';
  const groupId = '120363000000000009@g.us';
  const payment = {
    _id: 'payment-awaiting-link',
    requestId: 'TK-LINK1234',
    ownerJid,
    ownerAliases: [ownerJid],
    ownerPhone: '5511999999999',
    ownerName: 'Cliente',
    kind: 'new',
    plan: 'support',
    amountCents: 2097,
    durationMonths: 3,
    status: 'approved',
    fulfillmentStatus: 'awaiting_invite',
  };
  const paymentUpdates = [];
  const invitationUpdates = [];
  const subscriptionCreated = [];
  const sent = [];
  const models = {
    InviteIntent: {
      findOneAndUpdate: async () => ({ _id: 'invite-after-payment' }),
      updateOne: async (...args) => invitationUpdates.push(args),
    },
    Payment: {
      findOne: async query => {
        if (query.status?.$in) return null;
        assert.equal(query.status, 'approved');
        assert.equal(query.fulfillmentStatus, 'awaiting_invite');
        assert.equal(query.$or[0].ownerJid.$in.includes(ownerJid), true);
        return payment;
      },
      findOneAndUpdate: async (filter, update) => {
        paymentUpdates.push({ filter, update });
        return { ...payment, ...update.$set };
      },
      updateOne: async (...args) => paymentUpdates.push(args),
    },
    Subscription: {
      findOne: async () => null,
      create: async values => {
        subscriptionCreated.push(values);
        return values;
      },
    },
  };
  const sock = {
    sendMessage: async (...args) => sent.push(args),
    groupGetInviteInfo: async () => ({ id: groupId, subject: 'Grupo Depois do Pagamento' }),
    groupFetchAllParticipating: async () => ({}),
    groupAcceptInvite: async code => {
      assert.equal(code, 'AbCdEf_123456');
      return groupId;
    },
  };

  const expectedExpiry = billing.addCalendarMonths(new Date(), 3);
  const handled = await billing.handleBillingMessage(sock, {}, {
    jid: ownerJid,
    caption: 'https://chat.whatsapp.com/AbCdEf_123456',
    senderJid: ownerJid,
    isPrivate: true,
    prefixes: ['/'],
    models,
  });

  assert.equal(handled, true);
  assert.equal(subscriptionCreated.length, 1);
  assert.equal(subscriptionCreated[0].groupId, groupId);
  assert.equal(subscriptionCreated[0].ownerJid, ownerJid);
  assert.equal(subscriptionCreated[0].plan, 'support');
  assert.equal(subscriptionCreated[0].amountCents, 699);
  assert.ok(Math.abs(subscriptionCreated[0].expiresAt.getTime() - expectedExpiry.getTime()) < 2000);
  assert.equal(paymentUpdates.some(item => item.update?.$set?.fulfillmentStatus === 'processing'), true);
  assert.equal(paymentUpdates.some(item => item.update?.$set?.fulfillmentStatus === 'completed'), true);
  assert.equal(paymentUpdates.some(item => item.update?.$set?.groupId === groupId), true);
  assert.equal(invitationUpdates.length, 1);
  assert.equal(sock.groupAcceptInvite instanceof Function, true);
  assert.equal(sent.some(call => call[0] === ownerJid && /PAGAMENTO CONFIRMADO E TICO ADICIONADO/.test(call[1].text)), true);
});


test('após a aprovação, avisa sobre convite nativo expirado e aceita o novo convite', async () => {
  const ownerJid = '5511999999999@s.whatsapp.net';
  const groupId = '120363000000000011@g.us';
  const payment = {
    _id: 'payment-approved-awaiting-invite',
    requestId: 'TK-APPROVED1',
    ownerJid,
    ownerAliases: [ownerJid],
    ownerPhone: '5511999999999',
    ownerName: 'Cliente',
    kind: 'new',
    plan: 'basic',
    amountCents: 499,
    status: 'approved',
    fulfillmentStatus: 'awaiting_invite',
    inviteCode: null,
  };
  const sent = [];
  const acceptedCodes = [];
  const paymentUpdates = [];
  const subscriptionCreated = [];
  let intentUpdates = 0;
  const models = {
    InviteIntent: {
      findOneAndUpdate: async () => ({ _id: 'new-intent' }),
      updateOne: async () => { intentUpdates += 1; },
    },
    Payment: {
      findOne: async query => query.status?.$in ? null : payment,
      findOneAndUpdate: async (filter, update) => {
        paymentUpdates.push({ filter, update });
        return { ...payment, ...update.$set };
      },
      updateOne: async (...args) => paymentUpdates.push(args),
    },
    Subscription: {
      findOne: async () => null,
      create: async values => {
        subscriptionCreated.push(values);
        return values;
      },
    },
  };
  const sock = {
    sendMessage: async (...args) => sent.push(args),
    groupFetchAllParticipating: async () => ({}),
    groupAcceptInvite: async code => {
      acceptedCodes.push(code);
      return groupId;
    },
  };

  const expiredHandled = await billing.handleBillingMessage(sock, {}, {
    jid: ownerJid,
    caption: '',
    senderJid: ownerJid,
    isPrivate: true,
    prefixes: ['!'],
    messageContent: {
      groupInviteMessage: {
        groupJid: groupId,
        inviteCode: 'ExpiredNative_12345',
        inviteExpiration: Math.floor(Date.now() / 1000) - 60,
        groupName: 'Grupo Expirado',
      },
    },
    models,
  });

  assert.equal(expiredHandled, true);
  assert.equal(sent.length, 1);
  assert.match(sent[0][1].text, /CONVITE EXPIRADO/);
  assert.match(sent[0][1].text, /pagamento.*confirmado/i);
  assert.match(sent[0][1].text, /Envie novamente um convite atualizado/i);
  assert.deepEqual(acceptedCodes, []);
  assert.equal(paymentUpdates.length, 0);

  sent.length = 0;
  const freshExpiration = Math.floor(Date.now() / 1000) + 3600;
  const freshHandled = await billing.handleBillingMessage(sock, {}, {
    jid: ownerJid,
    caption: '',
    senderJid: ownerJid,
    isPrivate: true,
    prefixes: ['!'],
    messageContent: {
      groupInviteMessage: {
        groupJid: groupId,
        inviteCode: 'FreshNative_123456',
        inviteExpiration: freshExpiration,
        groupName: 'Grupo Atualizado',
      },
    },
    models,
  });

  assert.equal(freshHandled, true);
  assert.deepEqual(acceptedCodes, ['FreshNative_123456']);
  assert.equal(subscriptionCreated.length, 1);
  assert.equal(subscriptionCreated[0].groupId, groupId);
  assert.equal(subscriptionCreated[0].ownerJid, ownerJid);
  assert.equal(paymentUpdates.some(item =>
    item.update?.$set?.fulfillmentStatus === 'completed' &&
    item.update?.$set?.inviteCode === 'FreshNative_123456' &&
    item.update?.$set?.inviteExpiresAt instanceof Date
  ), true);
  assert.equal(sent.some(call => /PAGAMENTO CONFIRMADO E TICO ADICIONADO/.test(call[1].text)), true);
  assert.equal(intentUpdates, 1);
});

test('guarda o link enviado após solicitar o PIX para usá-lo quando o pagamento for aprovado', async () => {
  const ownerJid = '5511999999999@s.whatsapp.net';
  const groupId = '120363000000000010@g.us';
  let attachedUpdate = null;
  let consumed = 0;
  const sent = [];
  const models = {
    InviteIntent: {
      findOneAndUpdate: async () => ({ _id: 'invite-awaiting-payment' }),
      updateOne: async () => { consumed += 1; },
    },
    Payment: {
      findOne: async query => {
        assert.equal(query.status.$in.includes('awaiting_payment'), true);
        assert.equal(Object.prototype.hasOwnProperty.call(query, 'inviteCode'), false);
        return {
          _id: 'payment-awaiting-payment',
          requestId: 'TK-BEFORE01',
          kind: 'new',
        };
      },
      findOneAndUpdate: async (filter, update) => {
        attachedUpdate = { filter, update };
        return { requestId: 'TK-BEFORE01', ...update.$set };
      },
    },
  };
  const sock = {
    sendMessage: async (...args) => sent.push(args),
    groupGetInviteInfo: async () => ({ id: groupId, subject: 'Grupo informado antes da aprovação' }),
  };

  const handled = await billing.handleBillingMessage(sock, {}, {
    jid: ownerJid,
    caption: 'https://chat.whatsapp.com/AbCdEf_123456',
    senderJid: ownerJid,
    isPrivate: true,
    prefixes: ['/'],
    models,
  });

  assert.equal(handled, true);
  assert.equal(attachedUpdate.update.$set.inviteCode, 'AbCdEf_123456');
  assert.equal(attachedUpdate.update.$set.inviteLink, 'https://chat.whatsapp.com/AbCdEf_123456');
  assert.equal(attachedUpdate.update.$set.groupId, groupId);
  assert.equal(consumed, 1);
  assert.match(sent[0][1].text, /Link do grupo registrado na solicitação/);
  assert.match(sent[0][1].text, /entrará automaticamente nesse grupo/);
});

test('/suportevip é encaminhado pelo fluxo de cobrança e exige assinatura VIP ativa', async () => {
  const ownerJid = '5511999999999@s.whatsapp.net';
  const groupId = '120363000000000088@g.us';
  const sent = [];
  let ticketCreated = null;
  const models = {
    Subscription: {
      find: async () => [{
        groupId,
        plan: 'support',
        status: 'active',
        expiresAt: new Date(Date.now() + 86400000),
      }],
    },
    Payment: {},
  };
  const vipModels = {
    Ticket: {
      findOne: async () => null,
      create: async values => {
        ticketCreated = { ...values, createdAt: new Date() };
        return ticketCreated;
      },
    },
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };

  const handled = await billing.handleBillingMessage(sock, { pushName: 'Cliente VIP' }, {
    jid: ownerJid,
    caption: '/suportevip Preciso de ajuda para configurar o grupo.',
    senderJid: ownerJid,
    isPrivate: true,
    prefixes: ['/'],
    models,
    vipModels,
  });

  assert.equal(handled, true);
  assert.equal(ticketCreated.groupIds[0], groupId);
  assert.equal(ticketCreated.status, 'open');
  assert.equal(sent[0][0], billing.ADMIN_JID);
  assert.match(sent[0][1].text, /NOVO CHAMADO — PRIORIDADE VIP/);
  assert.match(sent[1][1].text, /CHAMADO VIP REGISTRADO/);
});


test('convite do Eitcha não cria cobrança nem intenção de contratação', async () => {
  const sent = [];
  let inviteWrites = 0;
  const ownerJid = '5565993354137@s.whatsapp.net';
  const models = {
    InviteIntent: {
      findOneAndUpdate: async () => { inviteWrites += 1; },
    },
    Payment: { findOne: async () => null },
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const handled = await billing.handleBillingMessage(sock, {
    pushName: 'Responsável',
    key: { remoteJid: ownerJid },
    message: {
      groupInviteMessage: {
        groupJid: '120363431499204883@g.us',
        inviteCode: 'Eitcha_12345',
        groupName: 'Eitcha',
      },
    },
  }, {
    jid: ownerJid,
    caption: '',
    senderJid: ownerJid,
    alternateJids: [],
    isPrivate: true,
    prefixes: ['!'],
    models,
  });

  assert.equal(handled, true);
  assert.equal(inviteWrites, 0);
  assert.match(sent[0][1].text, /ACESSO VIP/);
  assert.match(sent[0][1].text, /Grupo inclu/);
  assert.match(sent[0][1].text, /gere PIX/);
  assert.match(sent[0][1].text, /PIX realizado ou cobran/);
  assert.match(sent[0][1].text, /menuvip/);
});

test('convite do Eitcha cancela somente solicitação que ainda aguardava pagamento', async () => {
  const sent = [];
  let update = null;
  const ownerJid = '5565993354137@s.whatsapp.net';
  const models = {
    InviteIntent: { findOneAndUpdate: async () => { throw new Error('não deve criar intenção'); } },
    Payment: {
      findOne: async () => ({ _id: 'payment-1', status: 'awaiting_payment' }),
      findOneAndUpdate: async (...args) => { update = args; return { _id: 'payment-1' }; },
    },
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };
  await billing.handleBillingMessage(sock, {
    key: { remoteJid: ownerJid },
    message: { groupInviteMessage: {
      groupJid: '120363431499204883@g.us',
      inviteCode: 'Eitcha_67890',
      groupName: 'Eitcha',
    } },
  }, {
    jid: ownerJid, caption: '', senderJid: ownerJid, alternateJids: [],
    isPrivate: true, prefixes: ['!'], models,
  });

  assert.equal(update[0].status, 'awaiting_payment');
  assert.equal(update[1].$set.status, 'cancelled');
  assert.match(update[1].$set.rejectionReason, /VIP permanente incluído/);
  assert.match(sent[0][1].text, /ACESSO VIP/);
  assert.match(sent[0][1].text, /Cobrança pendente cancelada/);
  assert.match(sent[0][1].text, /PIX realizado ou cobrança em aberto/);
});

test('pagamento direcionado a grupo VIP incluído não gera PIX', async () => {
  const sent = [];
  const ownerJid = '5565993354137@s.whatsapp.net';
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const handled = await billing.handleBillingMessage(sock, { key: { remoteJid: ownerJid } }, {
    jid: ownerJid,
    caption: '!pagamento vip 120363431499204883@g.us',
    senderJid: ownerJid,
    alternateJids: [],
    isPrivate: true,
    prefixes: ['!'],
    models: {},
  });

  assert.equal(handled, true);
  assert.equal(sent.length, 1);
  assert.match(sent[0][1].text, /ACESSO VIP/);
  assert.match(sent[0][1].text, /PIX realizado ou cobrança em aberto/);
  assert.doesNotMatch(sent[0][1].text, /chave Pix|R\$ 6,99/);
});

test('transferirgrupo informa que o VIP permanente pertence ao grupo e não pode ser transferido', async () => {
  const sent = [];
  const ownerJid = '5565993354137@s.whatsapp.net';
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const handled = await billing.handleBillingMessage(sock, { key: { remoteJid: ownerJid } }, {
    jid: ownerJid,
    caption: '!transferirgrupo 120363431499204883@g.us https://chat.whatsapp.com/AbCdEf_123456',
    senderJid: ownerJid,
    alternateJids: [],
    isPrivate: true,
    prefixes: ['!'],
    models: { Subscription: { find: async () => [] } },
  });

  assert.equal(handled, true);
  assert.equal(sent.length, 1);
  assert.match(sent[0][1].text, /ACESSO VIP/);
  assert.ok(sent[0][1].text.endsWith('┗━━ ⋆｡𖦹°⭒✦⭒°𖦹｡⋆ ━━┛'));
  assert.match(sent[0][1].text, /não pode ser transferido/);
  assert.match(sent[0][1].text, /!planos/);
  assert.doesNotMatch(sent[0][1].text, /TRANSFERÊNCIA NÃO NECESSÁRIA/);
});

test('transferirgrupo explica que os grupos incluídos já têm VIP sem taxa de transferência', async () => {
  const sent = [];
  const ownerJid = '5565993354137@s.whatsapp.net';
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const handled = await billing.handleBillingMessage(sock, { key: { remoteJid: ownerJid } }, {
    jid: ownerJid,
    caption: '!transferirgrupo https://chat.whatsapp.com/AbCdEf_123456',
    senderJid: ownerJid,
    alternateJids: [],
    isPrivate: true,
    prefixes: ['!'],
    models: { Subscription: { find: async () => [] } },
  });

  assert.equal(handled, true);
  assert.equal(sent.length, 1);
  assert.match(sent[0][1].text, /ACESSO VIP/);
  assert.ok(sent[0][1].text.endsWith('┗━━ ⋆｡𖦹°⭒✦⭒°𖦹｡⋆ ━━┛'));
  assert.match(sent[0][1].text, /vinculado aos grupos contemplados/);
  assert.match(sent[0][1].text, /R\$ 1,99/);
  assert.match(sent[0][1].text, /!planos/);
});

test('minhamensalidade orienta a obter o ID do grupo com o comando idgrupo', async () => {
  const sent = [];
  const ownerJid = '5511999999999@s.whatsapp.net';
  const groupId = '120363000000000088@g.us';
  const subscription = {
    groupId,
    groupName: 'Grupo de teste',
    ownerJid,
    plan: 'basic',
    amountCents: 499,
    status: 'active',
    expiresAt: new Date('2027-01-18T20:00:00.000Z'),
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };

  await billing.handleBillingMessage(sock, { key: { remoteJid: ownerJid } }, {
    jid: ownerJid,
    caption: '!minhamensalidade',
    senderJid: ownerJid,
    alternateJids: [],
    isPrivate: true,
    prefixes: ['!'],
    models: { Subscription: { find: async () => [subscription] } },
  });

  const message = sent[0][1].text;
  assert.match(message, /ID: 120363000000000088@g\.us/);
  assert.match(message, /Para obter o ID do grupo, use \*!idgrupo\* dentro dele/);
  assert.match(message, /!renovar 120363000000000088@g\.us/);
});

test('minhamensalidade apresenta os sete grupos incluídos como VIP permanente e sem vencimento', async () => {
  const sent = [];
  const ownerJid = '5565993354137@s.whatsapp.net';
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const handled = await billing.handleBillingMessage(sock, { key: { remoteJid: ownerJid } }, {
    jid: ownerJid,
    caption: '!minhamensalidade',
    senderJid: ownerJid,
    alternateJids: [],
    isPrivate: true,
    prefixes: ['!'],
    models: { Subscription: { find: async () => [] } },
  });

  assert.equal(handled, true);
  const message = sent[0][1].text;
  assert.match(message, /SEUS ACESSOS VIP/);
  assert.match(message, /Resenha Obscura/);
  assert.match(message, /Resenha Obscura 2/);
  assert.match(message, /Eitcha/);
  assert.match(message, /𝐋𝐈𝐕𝐈𝐄𝐒/);
  assert.match(message, /Chat'da resenha/);
  assert.match(message, /𝐔𝐍𝐈𝐀̃𝐎 𝐃𝐎𝐒 𝟕/);
  assert.match(message, /suruba goletiva/);
  assert.equal((message.match(/Sem mensalidade, renovação ou vencimento/g) || []).length, 7);
  assert.equal((message.match(/Tico VIP permanente/g) || []).length, 7);
  assert.match(message, /Acesso permanente/);
  assert.match(message, /!menuvip/);
});

test('a manutenção de cobrança nunca expira nem remove os grupos VIP incluídos', async () => {
  let updates = 0;
  let leaves = 0;
  let messages = 0;
  const includedGroupIds = [
    '120363409568918044@g.us',
    '120363431760137347@g.us',
    '120363431499204883@g.us',
    '120363428035975980@g.us',
    '120363412598798040@g.us',
    '120363412361310676@g.us',
    '120363414994479898@g.us',
  ];
  await billing.processBillingMaintenance({
    sendMessage: async () => { messages += 1; },
    groupLeave: async () => { leaves += 1; },
  }, {
    Subscription: {
      find: async () => includedGroupIds.map((groupId, index) => ({
        _id: 'included-sub-' + index,
        groupId,
        ownerJid: '5565993354137@s.whatsapp.net',
        status: 'active',
        expiresAt: new Date('2026-01-01T00:00:00.000Z'),
      })),
      findOneAndUpdate: async () => { updates += 1; },
    },
    Payment: { findOne: async () => null },
  }, new Date('2026-12-01T12:00:00.000Z'));

  assert.equal(updates, 0);
  assert.equal(leaves, 0);
  assert.equal(messages, 0);
});
