'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  formatarCartaoTicoOrnamentado,
  compactarCabecalhoCartaoTico,
  compactarEstruturaCartaoTico,
  formatarSaidaTico,
  envolverSocketTico,
  enviarMensagemSemCartao,
  buildNativeFlowMessage,
} = require('../../../src/services/tico-messages');
const { assertOrnamentadoCompacto, assertLinhaCompacta, assertLarguraEstrutural } = require('../../helpers/cabecalho-cartao');

const tituloBan = '❌ REMOÇÃO NÃO CONFIRMADA';
const destinatario = '120363000000000000@g.us';

test('limita cabeçalho compacto de remoção e rodapé no socket sem dividir a menção', async () => {
  const original = compactarCabecalhoCartaoTico(formatarCartaoTicoOrnamentado(
    tituloBan, ['Não consegui confirmar a remoção de @5511999999999.', 'O WhatsApp não confirmou.'],
  ));
  let envio;
  const sock = envolverSocketTico({ async sendMessage(...args) { envio = args; return true; } });
  const mentions = ['5511999999999@s.whatsapp.net'];
  const opcoes = { quoted: { key: { id: 'teste-ban' } } };
  const meta = Symbol('meta');
  const payload = { text: original, mentions };
  Object.defineProperty(payload, meta, { value: 'interno', enumerable: false });
  await enviarMensagemSemCartao(sock, destinatario, payload, opcoes);

  assertLinhaCompacta(envio[1].text, '┏━ ' + tituloBan + ' ━┓');
  assert.ok(envio[1].text.includes('@5511999999999.'));
  assert.equal(envio[1].mentions, mentions);
  assert.equal(envio[1][meta], 'interno');
  assert.equal(envio[2], opcoes);
  assert.equal(payload.text, original);
  assert.equal(formatarSaidaTico(envio[1].text), envio[1].text);
});

test('limita o perfil e outros cartões ornamentados, incluindo legendas e divisórias internas', async () => {
  const titulo = '👤 PERFIL DO USUÁRIO';
  const original = formatarCartaoTicoOrnamentado(titulo, [
    '👤 Nome: *Nome de teste*',
    '┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
    'https://example.com/um-link-preservado',
    '@5511999999999',
  ]);
  const img = Buffer.from('imagem');
  const messages = [];
  const sock = envolverSocketTico({ async sendMessage(jid, payload) { messages.push(payload); } });
  await sock.sendMessage(destinatario, { image: img, caption: original });
  const out = messages[0].caption;
  assertOrnamentadoCompacto(out, titulo);
  assertLarguraEstrutural(out.split('\n').filter(line => /^┋━+$/u.test(line)));
  assert.ok(out.includes('https://example.com/um-link-preservado'));
  assert.ok(out.includes('@5511999999999'));
  assert.equal(messages[0].image, img);
  assert.equal(compactarEstruturaCartaoTico(out), out);
});

test('envio sem cartão não muda textos, código, arte ou objetos de layout próprio', async () => {
  const cerca = String.fromCharCode(96).repeat(3);
  const samples = [
    '  https://example.com/path\n',
    cerca + 'js\n┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\nconsole.log(1)\n' + cerca,
    '┏━━━━━┓\n┃ tabuleiro ┃\n┗━━━━━┛',
  ];
  const messages = [];
  const sock = envolverSocketTico({ async sendMessage(jid, payload) { messages.push(payload); } });
  for (const text of samples) {
    const payload = { text };
    await enviarMensagemSemCartao(sock, destinatario, payload);
    assert.equal(messages.at(-1), payload);
    assert.equal(messages.at(-1).text, text);
  }
  const codigoDentro = [
    '┏┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┓',
    '┋✦ EXEMPLO ✦',
    '┗┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┛',
    '┋• ' + cerca,
    '┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
    '┋• ' + cerca,
    '┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
  ].join('\n');
  const compacto = compactarEstruturaCartaoTico(codigoDentro);
  assert.ok(compacto.includes(codigoDentro.split('\n')[4]));
  assertLarguraEstrutural([compacto.split('\n').at(-1)]);
});

test('Native Flow ajusta apenas o cartão do corpo sem mudar título, botões ou identificadores', () => {
  const titulo = '👤 PERFIL DO USUÁRIO';
  const bodyText = formatarCartaoTicoOrnamentado(titulo, ['https://example.com/teste']);
  const message = buildNativeFlowMessage(destinatario, null, {
    title: 'Opções', subtitle: 'Perfil', bodyText, footer: 'Tico',
    buttons: [{ id: 'tico:perfil:teste', label: 'Consultar' }],
  });
  const source = message.message?.viewOnceMessageV2?.message
    || message.message?.viewOnceMessage?.message || message.message;
  const interactive = source.interactiveMessage;
  assertOrnamentadoCompacto(interactive.body.text, titulo, {
    topo: compactarEstruturaCartaoTico(bodyText).split('\n')[0],
    base: compactarEstruturaCartaoTico(bodyText).split('\n').find(line => line.startsWith('┗')),
  });
  assert.equal(interactive.header.title, 'Opções');
  assert.equal(interactive.header.subtitle, 'Perfil');
  assert.equal(interactive.footer.text, 'Tico');
  assert.equal(JSON.parse(interactive.nativeFlowMessage.buttons[0].buttonParamsJson).id, 'tico:perfil:teste');
  assert.equal(interactive.body.text.includes('https://example.com/teste'), true);
});