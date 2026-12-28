'use strict';

const test = require('node:test');
const { normalizarTextoFormatado } = require('../../helpers/texto-formatado');
const assert = require('node:assert/strict');
const stringWidth = require('string-width');
const { envolverSocketTico } = require('../../../src/handlers/diversao/tico-ui');
const {
  handleBan,
  handleMute,
  handleDesmute,
  handlePromoverRebaixar,
} = require('../../../src/handlers/grupo/moderacao');

const group = '120363111111111111@g.us';
const admin = '5511888888888@s.whatsapp.net';
const target = '5511999999999@s.whatsapp.net';
const bot = '5511777777777@s.whatsapp.net';

function makeHarness(participants = [
  { id: admin, admin: 'admin' },
  { id: target, admin: null },
], updateResponse = null) {
  global._groupMetadataCache?.delete(group);
  const updates = [];
  const replies = [];
  const sock = {
    async groupMetadata() { return { participants }; },
    async groupParticipantsUpdate(jid, jids, action) {
      updates.push({ jid, jids, action });
      return typeof updateResponse === 'function'
        ? updateResponse(jids, action)
        : jids.map(participant => ({ jid: participant, status: '200' }));
    },
    async sendMessage(_jid, payload) { replies.push(payload); },
    getName(jid) { return jid === target ? 'Membro teste' : null; },
  };
  const msg = {
    key: { remoteJid: group, participant: admin },
    message: {},
  };
  const content = {
    extendedTextMessage: {
      text: '',
      contextInfo: { mentionedJid: [target] },
    },
  };
  return { sock: envolverSocketTico(sock), msg, content, updates, replies };
}

function assertCartaoCompacto(texto, titulo) {
  const linhas = String(texto || '').split(/\r?\n/u);
  const cabecalho = `┏━ ${titulo} ━┓`;
  const separador = `┋${'━'.repeat(Math.max(1, stringWidth(cabecalho) - 1))}`;

  assert.equal(linhas[0], cabecalho);
  assert.equal(linhas.at(-1), separador);
  assert.equal(linhas.filter(linha => linha === cabecalho).length, 1);
  assert.doesNotMatch(texto, /⋆｡𖦹|⭒/u);
}

function assertCartaoGeral(texto, titulo) {
  const linhas = String(texto || '').split(/\r?\n/u);
  assert.match(linhas[0] || '', /^┏┉{3,}.*┓$/u);
  assert.equal(linhas[1], `┋✦ ${titulo} ✦`);
  assert.match(linhas[2] || '', /^┗┉{3,}.*┛$/u);
  assert.match(linhas.at(-1) || '', /^┋━+$/u);
  assert.doesNotMatch(texto, /┏━ /u);
}

test('ADM comum pode usar /promover sem autorização especial e não é rebaixado', async () => {
  const h = makeHarness();
  h.content.extendedTextMessage.text = '/promover @5511999999999';

  await handlePromoverRebaixar(h.sock, h.msg, h.content, group, 'promote', bot, {});

  assert.deepEqual(h.updates, [{ jid: group, jids: [target], action: 'promote' }]);
  assert.match(normalizarTextoFormatado(h.replies.at(-1).text), /@5511999999999 agora é administrador\(a\) do grupo\./);
  assert.equal(h.updates.some(update => update.jids.includes(admin) && update.action === 'demote'), false);
  assert.equal(h.replies.some(reply => /sem permissão especial|rebaixado automaticamente/.test(reply.text || '')), false);
});

test('ADM comum pode usar /rebaixar', async () => {
  const h = makeHarness([
    { id: admin, admin: 'admin' },
    { id: target, admin: 'admin' },
  ]);
  h.content.extendedTextMessage.text = '/rebaixar @5511999999999';

  await handlePromoverRebaixar(h.sock, h.msg, h.content, group, 'demote', bot, {});

  assert.deepEqual(h.updates, [{ jid: group, jids: [target], action: 'demote' }]);
  assert.match(normalizarTextoFormatado(h.replies.at(-1).text), /ADMIN REMOVIDO/);
});

test('ADM comum pode usar /mute e /desmute com o cabeçalho geral', async () => {
  const h = makeHarness();
  h.content.extendedTextMessage.text = '/mute @5511999999999';
  await handleMute(h.sock, h.msg, h.content, group, bot, {});
  assert.match(normalizarTextoFormatado(h.replies.at(-1).text), /foi silenciado/);
  assertCartaoGeral(h.replies.at(-1).text, '🔇 PARTICIPANTE SILENCIADO');

  h.content.extendedTextMessage.text = '/desmute @5511999999999';
  await handleDesmute(h.sock, h.msg, h.content, group, bot, {});
  assert.match(normalizarTextoFormatado(h.replies.at(-1).text), /foi desmutado/);
  assertCartaoGeral(h.replies.at(-1).text, '🔊 PARTICIPANTE LIBERADO');
});

test('membro comum continua sem permissão para /mute e recebe o cabeçalho geral', async () => {
  const nonAdmin = '5511666666666@s.whatsapp.net';
  const h = makeHarness([
    { id: nonAdmin, admin: null },
    { id: target, admin: null },
  ]);
  h.msg.key.participant = nonAdmin;
  h.content.extendedTextMessage.text = '/mute @5511999999999';

  await handleMute(h.sock, h.msg, h.content, group, bot, {});

  assert.deepEqual(h.updates, []);
  assertCartaoGeral(h.replies.at(-1).text, '🔒 ACESSO RESTRITO');
  assert.match(normalizarTextoFormatado(h.replies.at(-1).text), /Apenas administradores ou moderadores autorizados/);
});

test('ADM comum pode usar /ban', async () => {
  const h = makeHarness();
  h.content.extendedTextMessage.text = '/ban @5511999999999';

  await handleBan(h.sock, h.msg, h.content, group, bot, {});

  assert.deepEqual(h.updates, [{ jid: group, jids: [target], action: 'remove' }]);
});

test('/mute @all e /desmute @all usam o cabeçalho do formatador geral', async () => {
  const h = makeHarness();
  h.content.extendedTextMessage.text = '/mute @all';
  h.content.extendedTextMessage.contextInfo.mentionedJid = [];

  await handleMute(h.sock, h.msg, h.content, group, bot, {});
  assertCartaoGeral(h.replies.at(-1).text, '🔇 PARTICIPANTES SILENCIADOS');
  assert.match(normalizarTextoFormatado(h.replies.at(-1).text), /administradores.*preservados/i);

  h.content.extendedTextMessage.text = '/desmute @all';
  await handleDesmute(h.sock, h.msg, h.content, group, bot, {});
  assertCartaoGeral(h.replies.at(-1).text, '🔊 PARTICIPANTES LIBERADOS');
});

test('/mute sem alvo mostra a ajuda com o cabeçalho geral', async () => {
  const h = makeHarness();
  h.content.extendedTextMessage.text = '/mute';
  h.content.extendedTextMessage.contextInfo.mentionedJid = [];

  await handleMute(h.sock, h.msg, h.content, group, bot, {});

  assertCartaoGeral(h.replies.at(-1).text, '🔇 SILENCIAR PARTICIPANTES');
  assert.match(normalizarTextoFormatado(h.replies.at(-1).text), /COMO USAR/u);
});

test('/ban sem alvo mostra a ajuda com cabeçalho compacto', async () => {
  const h = makeHarness();
  h.content.extendedTextMessage.text = '/ban';
  h.content.extendedTextMessage.contextInfo.mentionedJid = [];

  await handleBan(h.sock, h.msg, h.content, group, bot, {});

  assertCartaoCompacto(h.replies.at(-1).text, '🔨 REMOVER UM PARTICIPANTE');
  assert.match(normalizarTextoFormatado(h.replies.at(-1).text), /@all/u);
});

test('/ban não permite remover o próprio Tico', async () => {
  const h = makeHarness();
  h.content.extendedTextMessage.text = '/ban @5511777777777';
  h.content.extendedTextMessage.contextInfo.mentionedJid = [bot];

  await handleBan(h.sock, h.msg, h.content, group, bot, {});

  assert.deepEqual(h.updates, []);
  assertCartaoCompacto(h.replies.at(-1).text, '🤖 BOT PROTEGIDO');
});

test('/mute não permite silenciar o próprio Tico', async () => {
  const h = makeHarness();
  h.content.extendedTextMessage.text = '/mute @5511777777777';
  h.content.extendedTextMessage.contextInfo.mentionedJid = [bot];

  await handleMute(h.sock, h.msg, h.content, group, bot, {});

  assertCartaoGeral(h.replies.at(-1).text, '🤖 BOT PROTEGIDO');
});


test('não anuncia /ban como sucesso quando o WhatsApp devolve status 403', async () => {
  const h = makeHarness(undefined, jids =>
    jids.map(jid => ({ jid, status: '403' }))
  );
  h.content.extendedTextMessage.text = '/ban @5511999999999';

  await handleBan(h.sock, h.msg, h.content, group, bot, {});

  assert.deepEqual(h.updates, [{ jid: group, jids: [target], action: 'remove' }]);
  assert.match(normalizarTextoFormatado(h.replies.at(-1).text), /não consegui confirmar a remoção/i);
  assert.match(normalizarTextoFormatado(h.replies.at(-1).text), /status 403/i);
  assertCartaoCompacto(h.replies.at(-1).text, '❌ REMOÇÃO NÃO CONFIRMADA');
  assert.equal(h.replies.some(reply => /foi banido/.test(reply.text || '')), false);
});

test('não considera o /ban concluído quando a API não devolve confirmação', async () => {
  const h = makeHarness(undefined, () => undefined);
  h.content.extendedTextMessage.text = '/ban @5511999999999';

  await handleBan(h.sock, h.msg, h.content, group, bot, {});

  assert.match(normalizarTextoFormatado(h.replies.at(-1).text), /não consegui confirmar a remoção/i);
  assert.match(normalizarTextoFormatado(h.replies.at(-1).text), /não confirmou a remoção/i);
  assertCartaoCompacto(h.replies.at(-1).text, '❌ REMOÇÃO NÃO CONFIRMADA');
});

test('/ban @all conta apenas os participantes confirmados pelo WhatsApp', async () => {
  const h = makeHarness([
    { id: admin, admin: 'admin' },
    { id: target, admin: null },
    { id: '5511777777666@s.whatsapp.net', admin: null },
  ], jids => jids.map((jid, index) => ({
    jid,
    status: index === 0 ? '200' : '403',
  })));
  h.content.extendedTextMessage.text = '/ban @all';

  await handleBan(h.sock, h.msg, h.content, group, bot, {});

  const resposta = h.replies.at(-1).text;
  assert.match(normalizarTextoFormatado(resposta), /Removidos confirmados: \*1\*/);
  assert.match(normalizarTextoFormatado(resposta), /Não removidos\/sem confirmação: \*1\*/);
  assertCartaoCompacto(resposta, '🔨 BANIMENTO EM MASSA CONCLUÍDO');
  assert.equal(h.updates.length, 1);
  assert.deepEqual(h.updates[0].jids, [target, '5511777777666@s.whatsapp.net']);
});

test('/ban não espera o envio do vídeo e do áudio para confirmar a remoção', async () => {
  const fs = require('fs');
  const leituraOriginal = fs.promises.readFile;
  const h = makeHarness();
  let tentativaDeMidia = false;
  h.content.extendedTextMessage.text = '/ban @5511999999999';

  h.sock.sendMessage = async (_jid, payload) => {
    if (payload.video || payload.image) {
      tentativaDeMidia = true;
      assertCartaoCompacto(payload.caption, '🔨 PARTICIPANTE BANIDO');
      return new Promise(() => {});
    }
    if (payload.audio) return new Promise(() => {});
    h.replies.push(payload);
  };
  fs.promises.readFile = async () => Buffer.from('media');

  try {
    await handleBan(h.sock, h.msg, h.content, group, bot, {});
    await Promise.resolve();
    assert.deepEqual(h.updates, [{ jid: group, jids: [target], action: 'remove' }]);
    assert.equal(tentativaDeMidia, true);
    assert.equal(h.replies.some(reply => /foi banido/.test(reply.text || '')), false);
    assert.equal(h.replies.length, 0, 'não deve enviar um aviso textual além da legenda da mídia');
  } finally {
    fs.promises.readFile = leituraOriginal;
  }
});

test('/ban usa a mensagem e a mídia personalizadas do grupo', async () => {
  const fs = require('fs');
  const leituraOriginal = fs.promises.readFile;
  const h = makeHarness();
  const enviados = [];
  h.content.extendedTextMessage.text = '/ban @5511999999999';
  h.sock.sendMessage = async (_jid, payload) => enviados.push(payload);
  fs.promises.readFile = async () => Buffer.from('audio personalizado');

  const configBanLoader = async () => ({
    banMensagem: '{nome} foi removido de #nomedogp#! #numerodele#',
    banMidia: Buffer.from('imagem personalizada').toString('base64'),
    banMidiaTipo: 'image',
    banMidiaMime: 'image/jpeg',
    banMidiaGif: false,
  });

  try {
    await handleBan(h.sock, h.msg, h.content, group, bot, {}, configBanLoader);
    await new Promise(resolve => setImmediate(resolve));

    assert.deepEqual(h.updates, [{ jid: group, jids: [target], action: 'remove' }]);
    const imagem = enviados.find(payload => payload.image);
    assert.ok(imagem, 'deve enviar a mídia visual personalizada');
    assert.match(imagem.caption, /Membro teste foi removido/);
    assert.match(imagem.caption, /@5511999999999/);
    assert.deepEqual(imagem.mentions, [target]);
    assert.ok(enviados.some(payload => payload.audio), 'deve manter o áudio complementar');
    assert.equal(enviados.some(payload => payload.video), false);
  } finally {
    fs.promises.readFile = leituraOriginal;
  }
});

test('/ban envia aviso textual apenas quando o vídeo e a imagem não podem ser enviados', async () => {
  const fs = require('fs');
  const leituraOriginal = fs.promises.readFile;
  const h = makeHarness();
  h.content.extendedTextMessage.text = '/ban @5511999999999';
  h.sock.sendMessage = async (_jid, payload) => h.replies.push(payload);
  fs.promises.readFile = async () => {
    const erro = new Error('arquivo de mídia indisponível');
    erro.code = 'ENOENT';
    throw erro;
  };

  try {
    await handleBan(h.sock, h.msg, h.content, group, bot, {});
    await new Promise(resolve => setImmediate(resolve));

    assert.deepEqual(h.updates, [{ jid: group, jids: [target], action: 'remove' }]);
    const avisos = h.replies.filter(reply => typeof reply.text === 'string' && /foi banido/.test(reply.text));
    assert.equal(avisos.length, 1);
    assertCartaoCompacto(avisos[0].text, '🔨 PARTICIPANTE BANIDO');
  } finally {
    fs.promises.readFile = leituraOriginal;
  }
});

test('membro comum continua sem permissão para /promover', async () => {
  const nonAdmin = '5511666666666@s.whatsapp.net';
  const h = makeHarness([
    { id: nonAdmin, admin: null },
    { id: target, admin: null },
  ]);
  h.msg.key.participant = nonAdmin;
  h.content.extendedTextMessage.text = '/promover @5511999999999';

  await handlePromoverRebaixar(h.sock, h.msg, h.content, group, 'promote', bot, {});

  assert.deepEqual(h.updates, []);
  assert.match(normalizarTextoFormatado(h.replies.at(-1).text), /Apenas admins podem usar/);
});

test('/ban bloqueia auto-ban quando o remetente chega como LID e a marcação como PN', async () => {
  const senderLid = '104535947214891@lid';
  const senderPn = '5561999999999@s.whatsapp.net';
  const h = makeHarness([
    { id: senderLid, lid: senderLid, pn: senderPn, admin: 'admin' },
    { id: target, admin: null },
  ]);
  h.msg.key.participant = senderLid;
  h.content.extendedTextMessage.text = '/ban @5561999999999';
  h.content.extendedTextMessage.contextInfo.mentionedJid = [senderPn];

  await handleBan(h.sock, h.msg, h.content, group, bot, {});

  assert.deepEqual(h.updates, []);
  assert.match(normalizarTextoFormatado(h.replies.at(-1).text), /Você não pode banir a si mesmo/);
});

test('/ban remove o autor da mensagem respondida sem exigir menção', async () => {
  const h = makeHarness();
  h.content.extendedTextMessage.text = '/ban';
  h.content.extendedTextMessage.contextInfo = {
    stanzaId: 'quoted-message-123',
    participant: target,
    mentionedJid: [],
    quotedMessage: { conversation: 'Mensagem da pessoa que será banida' },
  };

  await handleBan(h.sock, h.msg, h.content, group, bot, {});

  assert.deepEqual(h.updates, [{ jid: group, jids: [target], action: 'remove' }]);
});

test('/ban em resposta resolve o PN quando a mensagem citada usa LID', async () => {
  const targetLid = '104535947214892@lid';
  const targetPn = '5511999999999@s.whatsapp.net';
  const h = makeHarness([
    { id: admin, admin: 'admin' },
    { id: targetLid, lid: targetLid, pn: targetPn, admin: null },
  ]);
  h.content.extendedTextMessage.text = '/ban';
  h.content.extendedTextMessage.contextInfo = {
    stanzaId: 'quoted-lid-message-123',
    participant: targetLid,
    mentionedJid: [],
    quotedMessage: { conversation: 'Mensagem de participante identificado por LID' },
  };

  await handleBan(h.sock, h.msg, h.content, group, bot, {});

  assert.deepEqual(h.updates, [{ jid: group, jids: [targetPn], action: 'remove' }]);
});


test('/promover so anuncia sucesso depois da confirmacao do WhatsApp', async () => {
  const h = makeHarness();
  h.content.extendedTextMessage.text = '/promover @5511999999999';

  await handlePromoverRebaixar(h.sock, h.msg, h.content, group, 'promote', bot, {});

  const resposta = h.replies.at(-1).text;
  assert.match(normalizarTextoFormatado(resposta), /NOVO ADMIN/);
  assert.match(normalizarTextoFormatado(resposta), /agora é administrador\(a\) do grupo\./);
  assert.match(normalizarTextoFormatado(resposta), /@5511999999999/);
});

test('/rebaixar confirma de forma compacta que a pessoa continua no grupo', async () => {
  const h = makeHarness([{ id: admin, admin: 'admin' }, { id: target, admin: 'admin' }]);
  h.content.extendedTextMessage.text = '/rebaixar @5511999999999';

  await handlePromoverRebaixar(h.sock, h.msg, h.content, group, 'demote', bot, {});

  const resposta = h.replies.at(-1).text;
  assert.match(normalizarTextoFormatado(resposta), /ADMIN REMOVIDO/);
  assert.match(normalizarTextoFormatado(resposta), /@5511999999999 agora \u00e9 participante do grupo/);
  assert.doesNotMatch(resposta, /deixou de ser administrador|permiss\u00f5es administrativas|confirmada pelo WhatsApp/);
});

test('/promover nao anuncia sucesso quando o WhatsApp recusa a alteracao', async () => {
  const h = makeHarness(undefined, jids => jids.map(jid => ({ jid, status: '403' })));
  h.content.extendedTextMessage.text = '/promover @5511999999999';

  await handlePromoverRebaixar(h.sock, h.msg, h.content, group, 'promote', bot, {});

  const resposta = h.replies.at(-1).text;
  assert.match(normalizarTextoFormatado(resposta), /N\u00e3o foi poss\u00edvel confirmar a altera\u00e7\u00e3o/);
  assert.match(normalizarTextoFormatado(resposta), /status 403/);
  assert.doesNotMatch(resposta, /NOVO ADMIN/);
});

test('/promover @all apresenta contagens confirmadas e falhas reais', async () => {
  const secondTarget = '5511222222222@s.whatsapp.net';
  const h = makeHarness([
    { id: admin, admin: 'admin' },
    { id: target, admin: null },
    { id: secondTarget, admin: null },
  ], jids => jids.map((jid, index) => ({ jid, status: index === 0 ? '200' : '403' })));
  h.content.extendedTextMessage.text = '/promover @all';

  await handlePromoverRebaixar(h.sock, h.msg, h.content, group, 'promote', bot, {});

  const resposta = h.replies.at(-1).text;
  assert.match(normalizarTextoFormatado(resposta), /PROMO\u00c7\u00c3O EM MASSA FINALIZADA/);
  assert.match(normalizarTextoFormatado(resposta), /Promo\u00e7\u00f5es confirmadas: \*1\*/);
  assert.match(normalizarTextoFormatado(resposta), /N\u00e3o confirmados: \*1\*/);
  assert.match(normalizarTextoFormatado(resposta), /5511222222222.*status 403/);
});


test('/rebaixar @all preserves the command sender and Tico', async () => {
  const secondAdmin = '5511222222222@s.whatsapp.net';
  const h = makeHarness([
    { id: admin, admin: 'admin' },
    { id: target, admin: 'admin' },
    { id: bot, admin: 'admin' },
    { id: secondAdmin, admin: 'admin' },
  ]);
  h.content.extendedTextMessage.text = '/rebaixar @all';

  await handlePromoverRebaixar(h.sock, h.msg, h.content, group, 'demote', bot, {});

  assert.deepEqual(h.updates, [{ jid: group, jids: [target, secondAdmin], action: 'demote' }]);
  assert.match(normalizarTextoFormatado(h.replies.at(-1).text), /REBAIXAMENTO EM MASSA FINALIZADO/);
  assert.match(normalizarTextoFormatado(h.replies.at(-1).text), /Rebaixamentos confirmados: \*2\*/);
});
