'use strict';
require('../helpers/group-moderation-store').install();

const test = require('node:test');
const assert = require('node:assert/strict');
const { getSenderJid, getAlternateSenderJids, getParticipantJids, registrarLidEMapping, resolveIdentityMappings, formatarTelefone } = require('../../src/utils/identity');
const { normalizarJid, normalizarJidUsuario } = require('../../src/utils/jid');
const { isAdmin } = require('../../src/handlers/grupo/helpers');
const grupoHandler = require('../../src/handlers/grupo');
const router = require('../../src/router');

test('preserva números internacionais completos ao formatar telefones', () => {
  assert.equal(formatarTelefone('351912345678'), '+351 912 345 678');
  assert.equal(formatarTelefone('358401234567'), '+358401234567');
});

test('extrai e normaliza o JID telefônico alternativo em mensagens LID', () => {
  const result = getAlternateSenderJids({
    key: {
      participant: '123456789012345@lid',
      participantPn: '5565993354137:4@s.whatsapp.net',
      senderPn: '5565993354137@s.whatsapp.net',
    },
  });
  assert.deepEqual(result, ['5565993354137@s.whatsapp.net']);
});

test('ignora aliases ausentes ou inválidos', () => {
  assert.deepEqual(getAlternateSenderJids({ key: { participant: '123@lid', participantPn: '' } }), []);
  assert.deepEqual(getAlternateSenderJids(null), []);
});

test('reconhece o ADM supremo por meio do participante confirmado na metadata do grupo', async () => {
  const group = '120363000000000000@g.us';
  const lid = '123456789012345@lid';
  const ownerPn = '5565993354137@s.whatsapp.net';
  const msg = {
    key: {
      remoteJid: group,
      participant: lid,
      senderPn: ownerPn,
      senderLid: lid,
      participantLid: lid,
    },
  };

  const aliases = getAlternateSenderJids(msg);
  const originalCache = global._groupMetadataCache;
  global._groupMetadataCache = new Map([[
    group,
    { meta: { participants: [{ id: lid, pn: ownerPn, admin: null }] }, fetchedAt: Date.now() },
  ]]);
  try {
    assert.ok(aliases.includes(ownerPn));
    assert.equal(await isAdmin(null, group, lid, aliases), true);
  } finally {
    global._groupMetadataCache = originalCache;
  }
});

test('não concede administração quando apenas um alias da mensagem aponta para o administrador', async () => {
  const group = '120363000000000000@g.us';
  const ownerPn = '5565993354137@s.whatsapp.net';
  const memberPn = '5565991111222@s.whatsapp.net';
  const originalCache = global._groupMetadataCache;
  global._groupMetadataCache = new Map([[
    group,
    {
      meta: {
        participants: [
          { id: ownerPn, admin: 'superadmin' },
          { id: memberPn, admin: null },
        ],
      },
      fetchedAt: Date.now(),
    },
  ]]);
  try {
    assert.equal(await isAdmin(null, group, memberPn, [ownerPn]), false);
  } finally {
    global._groupMetadataCache = originalCache;
  }
});

test('persiste o par PN/LID quando o Baileys v2 entrega o telefone em senderPn', async () => {
  const LidMapping = require('../../src/models/LidMapping');
  const Usuario = require('../../src/models/Usuario');
  const originalMappingUpdate = LidMapping.updateOne;
  const originalUsuarioUpdate = Usuario.updateOne;
  const updates = [];
  let mappingUpdate;

  LidMapping.updateOne = async (...args) => { mappingUpdate = args; return {}; };
  Usuario.updateOne = async (...args) => { updates.push(args); return {}; };

  try {
    await registrarLidEMapping({
      key: {
        remoteJid: '120363000000000000@g.us',
        participant: '123456789012345@lid',
        senderPn: '5565993354137@s.whatsapp.net',
        senderLid: '123456789012345@lid',
      },
    }, 'ADM Supremo', {
      id: '123456789012345@lid',
      pn: '5565993354137',
      admin: 'superadmin',
    });

    assert.deepEqual(mappingUpdate[0], { lid: '123456789012345@lid' });
    assert.equal(mappingUpdate[1].$set.pn, '5565993354137@s.whatsapp.net');
    assert.equal(mappingUpdate[1].$set.source, 'group_metadata');
    assert.ok(mappingUpdate[1].$set.verifiedAt instanceof Date);
    assert.deepEqual(mappingUpdate[2], { upsert: true });
    assert.equal(updates.length, 2);
    assert.equal(updates[0][1].$set.telefone, '5565993354137');
  } finally {
    LidMapping.updateOne = originalMappingUpdate;
    Usuario.updateOne = originalUsuarioUpdate;
  }
});

test('não persiste um par PN/LID que aparece apenas nos campos da mensagem', async () => {
  const LidMapping = require('../../src/models/LidMapping');
  const originalMappingUpdate = LidMapping.updateOne;
  let mappingUpdate = null;
  LidMapping.updateOne = async (...args) => { mappingUpdate = args; return {}; };
  try {
    await registrarLidEMapping({
      key: {
        remoteJid: '120363000000000000@g.us',
        participant: '123456789012345@lid',
        participantPn: '5565993354137@s.whatsapp.net',
        senderPn: '5565993354137@s.whatsapp.net',
        senderLid: '123456789012345@lid',
      },
    }, 'Membro');
    assert.equal(mappingUpdate, null);
  } finally {
    LidMapping.updateOne = originalMappingUpdate;
  }
});

test('roteador autoriza /bot off do ADM supremo quando o Baileys v2 envia senderPn', async () => {
  const LidMapping = require('../../src/models/LidMapping');
  const Usuario = require('../../src/models/Usuario');
  const originalMappingUpdate = LidMapping.updateOne;
  const originalUsuarioUpdate = Usuario.updateOne;
  const originalHandleBotToggle = grupoHandler.handleBotToggle;
  const originalFindOne = Usuario.findOne;
  const originalFind = LidMapping.find;
  const originalLidFindOne = LidMapping.findOne;
  const query = value => ({ select() { return this; }, lean: async () => value });
  Usuario.findOne = () => query(null);
  LidMapping.find = () => query([]);
  LidMapping.findOne = () => query(null);
  let argsRecebidos;

  LidMapping.updateOne = async () => ({});
  Usuario.updateOne = async () => ({});
  grupoHandler.handleBotToggle = async (...args) => { argsRecebidos = args; };

  try {
    const group = '120363000000000000@g.us';
    const lid = '123456789012345@lid';
    const ownerPn = '5565993354137@s.whatsapp.net';
    const msg = {
      key: {
        remoteJid: group,
        participant: lid,
        senderPn: ownerPn,
        senderLid: lid,
        participantLid: lid,
      },
      pushName: 'ADM Supremo',
      message: { conversation: '/bot off' },
    };

    await router.handleMessage({
      async sendMessage() {},
      getName: () => 'ADM Supremo',
      async groupMetadata() {
        return {
          participants: [{
            id: lid,
            pn: ownerPn,
            admin: null,
          }],
        };
      },
    }, msg);

    assert.ok(argsRecebidos, 'o roteador deve encaminhar /bot off ao handler');
    assert.equal(argsRecebidos[2], group);
    assert.equal(argsRecebidos[3], 'off');
    assert.equal(argsRecebidos[4], true, 'o ADM supremo deve passar na autorização global');
  } finally {
    LidMapping.updateOne = originalMappingUpdate;
    Usuario.updateOne = originalUsuarioUpdate;
    Usuario.findOne = originalFindOne;
    LidMapping.find = originalFind;
    LidMapping.findOne = originalLidFindOne;
    grupoHandler.handleBotToggle = originalHandleBotToggle;
  }
});

test('normaliza campos participant.pn e participant.lid com os respectivos domínios', () => {
  assert.deepEqual(getParticipantJids({
    id: '123456789012345@lid',
    pn: '5565993354137',
    lid: '123456789012345',
  }), ['123456789012345@lid', '5565993354137@s.whatsapp.net']);
  assert.deepEqual(getParticipantJids({ id: '123456789012345' }), []);
});

test('rejeita campos senderPn/senderLid com domínio contrário ao declarado', () => {
  assert.deepEqual(getAlternateSenderJids({ key: { participantPn: '123456789012345@lid' } }), []);
  assert.deepEqual(getAlternateSenderJids({ key: { senderLid: '5565993354137@s.whatsapp.net' } }), []);
});

test('normaliza PN sem domínio como telefone, sem confundi-lo com LID', () => {
  const pn = getAlternateSenderJids({
    key: { participantPn: '5565993354137' },
  });
  const lid = getAlternateSenderJids({
    key: { senderLid: '5565993354137' },
  });
  assert.deepEqual(pn, ['5565993354137@s.whatsapp.net']);
  assert.deepEqual(lid, ['5565993354137@lid']);
});
test('normalização rejeita JIDs com separadores e sufixos malformados', () => {
  assert.equal(normalizarJid('5511999999999:4@s.whatsapp.net'), '5511999999999@s.whatsapp.net');
  assert.equal(normalizarJid('5511999999999@s.whatsapp.net@evil'), null);
  assert.equal(normalizarJid('5511999999999:device@s.whatsapp.net'), null);
  assert.equal(normalizarJidUsuario('5511999999999@dominio-invalido'), null);
  assert.equal(normalizarJid('120363000000000000-123@g.us'), '120363000000000000-123@g.us');
});

test('não mistura aliases do chat com a identidade do remetente em grupos', () => {
  const group = '120363000000000000@g.us';
  const pn = '5565993354137@s.whatsapp.net';
  const lid = '123456789012345@lid';
  assert.deepEqual(getAlternateSenderJids({
    key: { remoteJid: group, participant: lid, remoteJidPn: pn, remoteJidAlt: pn },
  }), []);
});

test('descarta aliases PN conflitantes em vez de usar qualquer um para permissões', () => {
  assert.deepEqual(getAlternateSenderJids({
    key: {
      remoteJid: '120363000000000000@g.us',
      participant: '123456789012345@lid',
      participantPn: '5565993354137@s.whatsapp.net',
      senderPn: '5565991111222@s.whatsapp.net',
    },
  }), []);
});

test('não grava mapeamentos a partir de mensagens privadas enviadas pelo próprio bot', async () => {
  const LidMapping = require('../../src/models/LidMapping');
  const originalMappingUpdate = LidMapping.updateOne;
  let mappingUpdate = null;
  LidMapping.updateOne = async (...args) => { mappingUpdate = args; return {}; };
  try {
    await registrarLidEMapping({
      key: { remoteJid: '5565993354137@s.whatsapp.net', fromMe: true },
    }, 'Tico Bot');
    assert.equal(mappingUpdate, null);
  } finally {
    LidMapping.updateOne = originalMappingUpdate;
  }
});
test('remoteJidAlt só é alias do remetente em conversa privada recebida', () => {
  const pn = '5565993354137@s.whatsapp.net';
  const lid = '123456789012345@lid';
  assert.deepEqual(getAlternateSenderJids({
    key: { remoteJid: pn, remoteJidAlt: lid, fromMe: false },
  }), [lid]);
  assert.deepEqual(getAlternateSenderJids({
    key: { remoteJid: pn, remoteJidAlt: lid, fromMe: true },
  }), []);
});

test('não trata o destinatário como remetente de mensagem privada enviada pelo bot', () => {
  assert.equal(getSenderJid({ key: { remoteJid: '5565993354137@s.whatsapp.net', fromMe: true } }), null);
  assert.equal(getSenderJid({ key: { remoteJid: '5565993354137@s.whatsapp.net', fromMe: false } }), '5565993354137@s.whatsapp.net');
});

test('não resolve vínculos PN/LID ambíguos que apontam para contas diferentes', async () => {
  const LidMapping = require('../../src/models/LidMapping');
  const originalFind = LidMapping.find;
  const pn = '5565993354137@s.whatsapp.net';
  LidMapping.find = () => ({
    select() { return this; },
    async lean() {
      return [
        { lid: '111111111111111@lid', pn },
        { lid: '222222222222222@lid', pn },
      ];
    },
  });
  try {
    assert.deepEqual(await resolveIdentityMappings([pn]), []);
  } finally {
    LidMapping.find = originalFind;
  }
});

test('confirma se o PN de um LID também está ligado a outro LID antes de aceitá-lo', async () => {
  const LidMapping = require('../../src/models/LidMapping');
  const originalFind = LidMapping.find;
  const pn = '5565993354137@s.whatsapp.net';
  const lid = '123456789012345@lid';
  const outroLid = '222222222222222@lid';
  LidMapping.find = query => ({
    select() { return this; },
    async lean() {
      if (query?.$or?.some(condition => condition?.lid?.$in?.includes(lid))) return [{ lid, pn }];
      if (query?.pn?.$in?.includes(pn)) return [{ lid, pn }, { lid: outroLid, pn }];
      return [];
    },
  });
  try {
    assert.deepEqual(await resolveIdentityMappings([lid]), []);
  } finally {
    LidMapping.find = originalFind;
  }
});

test('não grava um vínculo PN/LID quando a mensagem contém PNs alternativos contraditórios', async () => {
  const LidMapping = require('../../src/models/LidMapping');
  const originalMappingUpdate = LidMapping.updateOne;
  let mappingUpdate = null;
  LidMapping.updateOne = async (...args) => { mappingUpdate = args; return {}; };
  try {
    await registrarLidEMapping({
      key: {
        remoteJid: '120363000000000000@g.us',
        participant: '123456789012345@lid',
        participantPn: '5565993354137@s.whatsapp.net',
        senderPn: '5565991111222@s.whatsapp.net',
        participantLid: '123456789012345@lid',
      },
    });
    assert.equal(mappingUpdate, null);
  } finally {
    LidMapping.updateOne = originalMappingUpdate;
  }
});
