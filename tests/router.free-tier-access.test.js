'use strict';
require('./helpers/group-moderation-store').install();

process.env.TICO_TEST_MODE = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const router = require('../src/router');
const { Subscription } = require('../src/models/billing/TicoBilling');
const GrupoConfig = require('../src/models/GrupoConfig');
const Usuario = require('../src/models/Usuario');
const CarteiraGrupo = require('../src/models/groups/CarteiraGrupo');
const { juntarContinuacoesVisuais } = require('./helpers/texto-formatado');
const LidMapping = require('../src/models/accounts/LidMapping');
const audioStickerHandler = require('../src/handlers/audio-sticker');
const figurinhaHandler = require('../src/handlers/figurinha');
const utilidadeHandler = require('../src/handlers/utilidade');
const diversaoHandler = require('../src/handlers/diversao');
const { invalidateGroupAccessCache } = require('../src/services/tico-group-access-policy');

test('grupo grátis usa o menu Básico e executa apenas o catálogo permitido', async () => {
  const originalSubscriptionFindOne = Subscription.findOne;
  const originalConfigFindOne = GrupoConfig.findOne;
  const originalUserFindOne = Usuario.findOne;
  const originalUserUpdateOne = Usuario.updateOne;
  const originalUserFindOneAndUpdate = Usuario.findOneAndUpdate;
  const originalGroupMessageIncrement = CarteiraGrupo.incrementarMensagem;
  const originalLidMappingFind = LidMapping.find;
  const originalLidMappingUpdateOne = LidMapping.updateOne;
  const originalSoundSticker = audioStickerHandler.handleVideoSoundSticker;
  const originalSticker = figurinhaHandler.handleSticker;
  const originalSoundImage = audioStickerHandler.handleSoundStickerImage;
  const originalMenu = utilidadeHandler.handleMenu;
  const originalMenuUtil = utilidadeHandler.handleMenuUtil;
  const originalMenuJogos = utilidadeHandler.handleMenuJogos;
  const originalPiada = utilidadeHandler.handlePiada;
  const originalLevelToggle = utilidadeHandler.handleLevelToggle;
  const originalFazenda = diversaoHandler.handleFazenda;
  const originalInvFazenda = diversaoHandler.handleInvFazenda;
  assert.equal(typeof originalInvFazenda, 'function', 'a fachada de Diversão deve exportar o inventário da Fazenda');
  const originalLojaSementes = diversaoHandler.handleLojaSementes;
  assert.equal(typeof originalLojaSementes, 'function', 'a fachada de Diversão deve exportar a loja de sementes');
  const originalPlantar = diversaoHandler.handlePlantar;
  const originalColher = diversaoHandler.handleColher;
  const fazendaCalls = [];
  const invFazendaCalls = [];
  const lojaSementesCalls = [];
  const plantarCalls = [];
  const colherCalls = [];
  const menuCalls = [];
  const menuUtilCalls = [];
  const menuJogosCalls = [];
  const piadaCalls = [];
  const levelToggleCalls = [];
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
  // Contagem e XP podem ser gravados em paralelo; nunca acessar Mongo real.
  Usuario.findOneAndUpdate = async () => null;
  CarteiraGrupo.incrementarMensagem = async () => null;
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
  utilidadeHandler.handleMenuJogos = async (...args) => { menuJogosCalls.push(args); };
  utilidadeHandler.handlePiada = async (...args) => { piadaCalls.push(args); };
  utilidadeHandler.handleLevelToggle = async (...args) => { levelToggleCalls.push(args); };
  diversaoHandler.handleFazenda = async (...args) => { fazendaCalls.push(args); };
  diversaoHandler.handleInvFazenda = async (...args) => { invFazendaCalls.push(args); };
  diversaoHandler.handleLojaSementes = async (...args) => { lojaSementesCalls.push(args); };
  diversaoHandler.handlePlantar = async (...args) => { plantarCalls.push(args); };
  diversaoHandler.handleColher = async (...args) => { colherCalls.push(args); };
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

    assert.equal(menuCalls.length, 1, '!menu deve abrir o menu principal do Tico Básico');
    assert.equal(menuCalls[0][6].modoGratis, undefined, 'o menu não deve receber uma versão especial para grupos grátis');
    assert.equal(sent.length, 0, '!menu não deve ser bloqueado nem receber o aviso genérico');

    await router.handleMessage(sock, makeMessage(groupMenu, { conversation: '!menujogos' }, 'free-menujogos'));
    assert.equal(menuJogosCalls.length, 1, 'os grupos grátis podem consultar os submenus do menu Básico');

    await router.handleMessage(sock, makeMessage(groupMenu, { conversation: '!lojasementes' }, 'free-lojasementes'));
    await router.handleMessage(sock, makeMessage(groupMenu, { conversation: '!lojasementes pagina 2' }, 'free-lojasementes-page'));
    await router.handleMessage(sock, makeMessage(groupMenu, { conversation: '!lojasementes cultura pitaya 2' }, 'free-lojasementes-culture'));
    await router.handleMessage(sock, makeMessage(groupMenu, { conversation: '!fazenda' }, 'free-fazenda'));
    await router.handleMessage(sock, makeMessage(groupMenu, { conversation: '!invfazenda' }, 'free-invfazenda'));
    await router.handleMessage(sock, makeMessage(groupMenu, { conversation: '!plantar milho 3' }, 'free-plantar'));
    await router.handleMessage(sock, makeMessage(groupMenu, { conversation: '!colher' }, 'free-colher'));
    assert.equal(lojaSementesCalls.length, 3, 'abertura, paginação e seleção devem chegar ao handler nos grupos grátis');
    assert.equal(lojaSementesCalls[0][2], groupMenu, 'a loja deve receber o grupo de origem');
    assert.equal(lojaSementesCalls[0][4], '', 'a abertura inicial não deve receber argumentos');
    assert.equal(lojaSementesCalls[1][4], 'pagina 2', 'a escolha Native Flow deve encaminhar a página solicitada');
    assert.equal(lojaSementesCalls[2][4], 'cultura pitaya 2', 'a seleção de uma cultura deve encaminhar a chave e a página de retorno');
    assert.equal(fazendaCalls.length, 1, '!fazenda deve chegar ao handler nos grupos grátis');
    assert.equal(invFazendaCalls.length, 1, '!invfazenda deve chegar ao handler nos grupos grátis');
    assert.equal(invFazendaCalls[0][2], groupMenu, 'o inventário deve receber o grupo de origem');
    assert.equal(plantarCalls.length, 1, '!plantar deve chegar ao handler nos grupos grátis');
    assert.equal(plantarCalls[0][3], 'milho 3', 'o router deve preservar a cultura e a quantidade');
    assert.equal(colherCalls.length, 1, '!colher deve chegar ao handler nos grupos grátis');

    await router.handleMessage(sock, makeMessage(groupMenu, { conversation: '!piada' }, 'free-piada'));
    assert.equal(piadaCalls.length, 1, 'um comando da lista de 65 deve chegar ao handler normalmente');

    await router.handleMessage(sock, makeMessage(groupMenu, { conversation: '!level on' }, 'free-level-on'));
    assert.equal(levelToggleCalls.length, 1, 'level on deve chegar ao handler com a verificação de administrador');
    assert.equal(levelToggleCalls[0][3], 'on');
    assert.equal(levelToggleCalls[0][4], false, 'um membro comum não deve ganhar permissões administrativas');

    const restrictedBefore = sent.length;
    await router.handleMessage(sock, makeMessage(groupMenu, { conversation: '!level enable' }, 'free-level-invalid'));
    assert.equal(sent.length, restrictedBefore + 1, 'argumentos inválidos de level continuam bloqueados');
    assert.match(sent.at(-1)[1].text, /65 COMANDOS PRINCIPAIS \+ 14 AUXILIARES/u);
    sent.length = 0;

    const groupOwner = '120363000000000105@g.us';
    invalidateGroupAccessCache(groupOwner);
    const lookupsBeforeOwner = subscriptionLookups;
    await router.handleMessage(
      sock,
      makeMessage(groupOwner, { conversation: '!menu' }, 'owner-menu', '5565993354137@s.whatsapp.net'),
    );
    assert.equal(menuCalls.length, 2, 'o usuário autorizado deve abrir o menu');
    assert.equal(menuCalls[1][6].modoGratis, undefined, 'o usuário autorizado também usa o menu principal normal');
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
    assert.equal(menuCalls[2][6].modoGratis, undefined, 'o LID autorizado também usa o menu principal normal');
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

    const privateAudio = '5511999999999@s.whatsapp.net';
    await router.handleMessage(sock, {
      key: { remoteJid: privateAudio, fromMe: false, id: 'sa25-route' },
      message: { conversation: '!sa25' },
      pushName: 'Teste',
    });
    assert.equal(soundStickerCalls.length, 2, '!sa25 deve chegar ao handler pelo roteador');
    assert.equal(soundStickerCalls[1][6], 'long25', '!sa25 deve selecionar o modo experimental de 25 segundos');

    await router.handleMessage(sock, {
      key: { remoteJid: privateAudio, fromMe: false, id: 'sa15-route' },
      message: { conversation: '/sa15' },
      pushName: 'Teste',
    });
    assert.equal(soundStickerCalls.length, 3, '/sa15 deve chegar ao handler pelo roteador');
    assert.equal(soundStickerCalls[2][6], 'long15');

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

    // Concessões vitalícias comunitárias do número principal também liberam
    // recursos premium na mesma política central de acesso ao grupo.
    const lifetimeCommunityGroup = '120363413321662016@g.us';
    invalidateGroupAccessCache(lifetimeCommunityGroup);
    const lookupsBeforeLifetimeGrant = subscriptionLookups;
    await router.handleMessage(
      sock,
      makeMessage(lifetimeCommunityGroup, { conversation: '!saudio' }, 'lifetime-community-grant'),
    );
    assert.equal(deniedSoundImageCalls.length, 1, 'a concessão vitalícia deve permitir o recurso premium');
    assert.equal(sent.length, noticesBefore + 1, 'o grupo comunitário vitalício não deve receber aviso de modo grátis');
    assert.equal(subscriptionLookups, lookupsBeforeLifetimeGrant, 'a concessão não deve consultar o banco de assinaturas pagas');
    // Private PN/LID chats retain all ordinary utilities without a paid plan.
    const lookupsBeforePrivate = subscriptionLookups;
    const menuUtilBeforePrivate = menuUtilCalls.length;
    const soundBeforePrivate = deniedSoundImageCalls.length;
    const sentBeforePrivate = sent.length;
    for (const [index, privateJid] of ['5511888888888@s.whatsapp.net', '123456789043210@lid'].entries()) {
      const privateMessage = (conversation, label) => ({
        key: { remoteJid: privateJid, fromMe: false, id: 'private-free-' + index + '-' + label },
        message: { conversation },
        pushName: 'Teste',
      });
      // A normal submenu and a media command outside the free group catalogue.
      await router.handleMessage(sock, privateMessage('/menuutil', 'menu'));
      await router.handleMessage(sock, privateMessage('/saudio', 'audio'));
      assert.equal(menuUtilCalls.at(-1)[2], privateJid);
      assert.equal(deniedSoundImageCalls.at(-1)[3], privateJid);
    }
    assert.equal(menuUtilCalls.length, menuUtilBeforePrivate + 2);
    assert.equal(deniedSoundImageCalls.length, soundBeforePrivate + 2);
    assert.equal(sent.length, sentBeforePrivate, 'no commercial notice in private');
    assert.equal(subscriptionLookups, lookupsBeforePrivate, 'PN/LID private chats must not query group subscription');

    // Free private access never turns a group-only moderation command into
    // an authorized action; the production ban handler must reject this chat.
    const privateBan = '5511888888888@s.whatsapp.net';
    await router.handleMessage(sock, {
      key: { remoteJid: privateBan, fromMe: false, id: 'private-free-ban' },
      message: { conversation: '/ban @all' },
      pushName: 'Teste',
    });
    assert.equal(sent.length, sentBeforePrivate + 1);
    assert.equal(sent.at(-1)[0], privateBan);
    assert.match(juntarContinuacoesVisuais(sent.at(-1)[1].text), /APENAS EM GRUPOS|banimento s\u00f3 pode ser usado em grupos/iu);
    assert.equal(subscriptionLookups, lookupsBeforePrivate);
  } finally {
    Subscription.findOne = originalSubscriptionFindOne;
    GrupoConfig.findOne = originalConfigFindOne;
    Usuario.findOne = originalUserFindOne;
    Usuario.updateOne = originalUserUpdateOne;
    Usuario.findOneAndUpdate = originalUserFindOneAndUpdate;
    CarteiraGrupo.incrementarMensagem = originalGroupMessageIncrement;
    LidMapping.find = originalLidMappingFind;
    LidMapping.updateOne = originalLidMappingUpdateOne;
    audioStickerHandler.handleVideoSoundSticker = originalSoundSticker;
    figurinhaHandler.handleSticker = originalSticker;
    audioStickerHandler.handleSoundStickerImage = originalSoundImage;
    utilidadeHandler.handleMenu = originalMenu;
    utilidadeHandler.handleMenuUtil = originalMenuUtil;
    utilidadeHandler.handleMenuJogos = originalMenuJogos;
    utilidadeHandler.handlePiada = originalPiada;
    utilidadeHandler.handleLevelToggle = originalLevelToggle;
    diversaoHandler.handleFazenda = originalFazenda;
    diversaoHandler.handleInvFazenda = originalInvFazenda;
    diversaoHandler.handleLojaSementes = originalLojaSementes;
    diversaoHandler.handlePlantar = originalPlantar;
    diversaoHandler.handleColher = originalColher;
    invalidateGroupAccessCache();
  }
});
