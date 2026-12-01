'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  CABECALHO_TICO,
  RODAPE_TICO,
  montarCartaoTico,
  enviarMensagemTico,
  envolverSocketTico,
} = require('./tico-ui');

test('monta respostas com título, moldura e identidade visual do Tico', () => {
  const texto = montarCartaoTico('🏦 *BANCO*\n\nSaldo disponível: *500*');
  assert.ok(texto.startsWith(CABECALHO_TICO));
  assert.match(texto, /┏━━〔 BANCO 〕━━┓/);
  assert.match(texto, /┃ Saldo disponível: \*500\*/);
  assert.ok(texto.endsWith(RODAPE_TICO));
});

test('preserva separadores e subtítulos internos da mensagem', () => {
  const texto = montarCartaoTico('🎰 *APOSTA*\n━━━━━━━━━━━━━━━━\n💰 Saldo: *100*\n\n*RESULTADO*\nVocê ganhou!');
  assert.match(texto, /┃ ━━━━━━━━━━━━━━━━/);
  assert.match(texto, /┠──〔 RESULTADO 〕──┨/);
  assert.match(texto, /┃ Você ganhou!/);
  assert.ok(texto.endsWith(RODAPE_TICO));
});

test('a formatação é idempotente e não duplica o cabeçalho', () => {
  const primeira = montarCartaoTico('✅ *DEPÓSITO REALIZADO*');
  assert.equal(montarCartaoTico(primeira), primeira);
  assert.equal(primeira.split(CABECALHO_TICO).length - 1, 1);
});

test('mensagens vazias ainda recebem um cartão válido', () => {
  const texto = montarCartaoTico('  ');
  assert.match(texto, /MENSAGEM DO TICO/);
  assert.ok(texto.endsWith(RODAPE_TICO));
});

test('preserva o layout de perfil já ornamentado sem duplicar molduras', () => {
  const perfil = '╭━━━〔 🔥 TICO BOT 🔥 〕━━━╮\n┏━━〔 👤 PERFIL DO USUÁRIO 〕━━┓';
  assert.equal(montarCartaoTico(perfil), perfil);
});

test('enviarMensagemTico preserva edit, mentions e quoted ao formatar texto', async () => {
  let chamada;
  const sock = { async sendMessage(...args) { chamada = args; return { key: { id: 'message-1' } }; } };
  const payload = {
    text: '🎰 *RESULTADO*\nVocê ganhou!',
    edit: { id: 'message-original' },
    mentions: ['5511999999999@s.whatsapp.net'],
  };
  const opcoes = { quoted: { key: { id: 'quoted-1' } } };
  const retorno = await enviarMensagemTico(sock, 'grupo@g.us', payload, opcoes);
  assert.ok(chamada[1].text.startsWith(CABECALHO_TICO));
  assert.deepEqual(chamada[1].edit, payload.edit);
  assert.deepEqual(chamada[1].mentions, payload.mentions);
  assert.equal(chamada[2], opcoes);
  assert.deepEqual(retorno, { key: { id: 'message-1' } });
  assert.equal(payload.text, '🎰 *RESULTADO*\nVocê ganhou!');
});

test('enviarMensagemTico também decora legendas sem alterar a mídia', async () => {
  let chamada;
  const sock = { async sendMessage(...args) { chamada = args; return true; } };
  const payload = { image: { url: 'https://example.invalid/image.png' }, caption: '🖼️ *FOTO ENVIADA*\nConfira!' };
  await enviarMensagemTico(sock, 'grupo@g.us', payload, {});
  assert.ok(chamada[1].caption.startsWith(CABECALHO_TICO));
  assert.deepEqual(chamada[1].image, payload.image);
  assert.equal(payload.caption, '🖼️ *FOTO ENVIADA*\nConfira!');
});

test('envolverSocketTico formata respostas dos handlers e mantém os outros métodos ligados ao socket original', async () => {
  const chamadas = [];
  const sock = {
    marcador: 'socket-original',
    async sendMessage(...args) { chamadas.push(args); return 'enviado'; },
    async groupMetadata() { return this.marcador; },
  };
  const decorado = envolverSocketTico(sock);
  assert.equal(await decorado.sendMessage('grupo@g.us', { text: '✅ *AÇÃO CONCLUÍDA*\nTudo certo!' }, { quoted: 'msg' }), 'enviado');
  assert.ok(chamadas[0][1].text.startsWith(CABECALHO_TICO));
  assert.ok(chamadas[0][1].text.endsWith(RODAPE_TICO));
  assert.equal(chamadas[0][2].quoted, 'msg');
  assert.equal(await decorado.groupMetadata(), 'socket-original');
});

test('conteúdos sem texto ou legenda são encaminhados sem alteração', async () => {
  let chamada;
  const sock = { async sendMessage(...args) { chamada = args; return true; } };
  const payload = { sticker: Buffer.from('sticker') };
  await enviarMensagemTico(sock, 'grupo@g.us', payload, {});
  assert.deepEqual(chamada[1], payload);
});