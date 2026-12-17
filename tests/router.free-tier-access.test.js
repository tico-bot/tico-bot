'use strict';

process.env.TICO_TEST_MODE = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const router = require('../src/router');
const { Subscription } = require('../src/models/billing/TicoBilling');
const GrupoConfig = require('../src/models/GrupoConfig');
const Usuario = require('../src/models/Usuario');
const LidMapping = require('../src/models/accounts/LidMapping');
const audioStickerHandler = require('../src/handlers/audio-sticker');
const figurinhaHandler = require('../src/handlers/figurinha');
const utilidadeHandler = require('../src/handlers/utilidade');
const { invalidateGroupAccessCache } = require('../src/services/tico-group-access-policy');

test('grupo sem assinatura só executa !sa e !s e recebe aviso nos restantes', async () => {
  const originalSubscriptionFindOne = Subscription.findOne;
  const originalConfigFindOne = GrupoConfig.findOne;
  const originalUserFindOne = Usuario.findOne;
  const originalUserUpdateOne = Usuario.updateOne;
  const originalLidMappingFind = LidMapping.find;
  const originalLidMappingUpdateOne = LidMapping.updateOne;
  const originalSoundSticker = audioStickerHandler.handleVideoSoundSticker;
  const originalSticker = figurinhaHandler.handleSticker;
  const originalSoundImage = audioStickerHandler.handleSoundStickerImage;
  const originalMenu = utilidadeHandler.handleMenu;
  const originalMenuUtil = utilidadeHandler.handleMenuUtil;
  const menuCalls = [];
  const menuUtilCalls = [];
  let metadataTargetGroup = null;
  let metadataParticipant = null;
  const sent = [];
  const soundStickerCalls = [];
  const stickerCalls = [];
  const deniedSoundImageCalls = [];
  const sock = {
    sendMessage: async (...args) => {
      sent.push(args);
      return {};
    },
    groupMetadata: async (groupId) => ({
      participants: groupId === metadataTargetGroup && metadataParticipant ? [metadataParticipant] : [],
    }),
  };

  let subscriptionLookups = 0;
  Subscription.findOne = async () => {
    subscriptionLookups += 1;
    return null;
  };
  Usuario.findOne = () => ({ select() { return this; }, lean: async () => null });
  Usuario.updateOne = async () => ({});
  // Simula que a persistência PN/LID ainda não está disponível: a autorização
  // deve usar a metadata validada desta própria mensagem, sem esperar releitura.
  LidMapping.find = () => ({ select() { return this; }, lean: async () => [] });
  LidMapping.updateOne = async () => ({});
  GrupoConfig.findOne = () => ({ select() { return this; }, lean: async () => null });
  audioStickerHandler.handleVideoSoundSticker = async (...args) => { soundStickerCalls.push(args); };
  figurinhaHandler.handleSticker = async (...args) => { stickerCalls.push(args); };
  audioStickerHandler.handleSoundStickerImage = async (...args) => { deniedSoundImageCalls.push(args); };
  utilidadeHandler.handleMenu = async (...args) => { menuCalls.push(args); };
  utilidadeHandler.handleMenuUtil = async (...args) => { menuUtilCalls.push(args); };
  global._groupMetadataCache = new Map();

  const makeMessage = (groupId, message, label, participant = '5511999999999@s.whatsapp.net') => ({
    key: {
      remoteJid: groupId,
      participant,
      fromMe: false,
      id: 'free-tier-' + label,
    },
    message,
    pushName: 'Teste',
  });

  try {
    const groupMenu = '120363000000000101@g.us';
    invalidateGroupAccessCache(groupMenu);

    for (const prefix of ['!', '.', '/', ',', '#']) {
      await router.handleMessage(
        sock,
        makeMessage(groupMenu, { conversation: prefix }, 'bare-prefix-' + prefix.charCodeAt(0)),
      );
    }
    assert.equal(sent.length, 0, 'prefixos sem comando não devem gerar aviso nem resposta');

    await router.handleMessage(sock, makeMessage(groupMenu, { conversation: '!menu' }, 'menu'));

    assert.equal(menuCalls.length, 1, '!menu deve abrir o menu específico do modo grátis');
    assert.equal(menuCalls[0][6].modoGratis, true, 'o roteador deve informar ao menu que o grupo é gratuito');
    assert.equal(sent.length, 0, '!menu não deve ser bloqueado nem receber o aviso genérico');

    const groupOwner = '120363000000000105@g.us';
    invalidateGroupAccessCache(groupOwner);
    const lookupsBeforeOwner = subscriptionLookups;
    await router.handleMessage(
      sock,
      makeMessage(groupOwner, { conversation: '!menu' }, 'owner-menu', '5565993354137@s.whatsapp.net'),
    );
    assert.equal(menuCalls.length, 2, 'o usuário autorizado deve abrir o menu');
    assert.equal(menuCalls[1][6].modoGratis, false, 'o usuário autorizado recebe o menu completo em grupo sem plano');
    assert.equal(subscriptionLookups, lookupsBeforeOwner, 'a exceção individual não deve consultar a assinatura do grupo');
    assert.equal(sent.length, 0, 'o usuário autorizado não deve receber o aviso de modo grátis');

    const ownerLid = '98765432109876@lid';
    const groupOwnerLid = '120363000000000108@g.us';
    metadataTargetGroup = groupOwnerLid;
    metadataParticipant = {
      id: ownerLid,
      pn: '5565993354137',
    };
    invalidateGroupAccessCache(groupOwnerLid);
    const lookupsBeforeOwnerLid = subscriptionLookups;
    await router.handleMessage(
      sock,
      makeMessage(groupOwnerLid, { conversation: '!menu' }, 'owner-lid-menu', ownerLid),
    );
    assert.equal(menuCalls.length, 3, 'o LID confirmado pela metadata deve abrir o menu');
    assert.equal(menuCalls[2][6].modoGratis, false, 'o menu do LID autorizado deve ser completo');
    assert.equal(subscriptionLookups, lookupsBeforeOwnerLid, 'a metadata confirmada deve liberar sem consultar o plano');

    await router.handleMessage(
      sock,
      makeMessage(groupOwnerLid, { conversation: '!menuutil' }, 'owner-lid-menuutil', ownerLid),
    );
    assert.equal(menuUtilCalls.length, 1, 'o LID autorizado também deve passar do bloqueio de comandos');

    const groupAudio = '120363000000000102@g.us';
    invalidateGroupAccessCache(groupAudio);
    await router.handleMessage(sock, makeMessage(groupAudio, { conversation: '!sa' }, 'sa'));
    assert.equal(soundStickerCalls.length, 1, '!sa deve continuar disponível');

    const groupSticker = '120363000000000103@g.us';
    invalidateGroupAccessCache(groupSticker);
    await router.handleMessage(sock, makeMessage(groupSticker, {
      imageMessage: { caption: '!s', mimetype: 'image/jpeg' },
    }, 's'));
    assert.equal(stickerCalls.length, 1, '!s deve continuar disponível');

    const groupOtherSound = '120363000000000104@g.us';
    invalidateGroupAccessCache(groupOtherSound);
    const noticesBefore = sent.length;
    await router.handleMessage(sock, makeMessage(groupOtherSound, { conversation: '!saudio' }, 'saudio'));
    assert.equal(deniedSoundImageCalls.length, 0, '!saudio não deve executar no acesso gratuito');
    assert.equal(sent.length, noticesBefore + 1);
    assert.match(sent.at(-1)[1].text, /MODO GRÁTIS/u);
  } finally {
    Subscription.findOne = originalSubscriptionFindOne;
    GrupoConfig.findOne = originalConfigFindOne;
    Usuario.findOne = originalUserFindOne;
    Usuario.updateOne = originalUserUpdateOne;
    LidMapping.find = originalLidMappingFind;
    LidMapping.updateOne = originalLidMappingUpdateOne;
    audioStickerHandler.handleVideoSoundSticker = originalSoundSticker;
    figurinhaHandler.handleSticker = originalSticker;
    audioStickerHandler.handleSoundStickerImage = originalSoundImage;
    utilidadeHandler.handleMenu = originalMenu;
    utilidadeHandler.handleMenuUtil = originalMenuUtil;
    invalidateGroupAccessCache();
  }
});
