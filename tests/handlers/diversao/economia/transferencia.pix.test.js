'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const stringWidth = require('string-width');
const { criarMensagemAjudaPix, criarMensagemConfirmacaoPix, criarMensagemConfirmacaoDoacao, criarMensagemResumoPixMulti } = require('../../../../src/handlers/diversao/economia/transferencia');

test('confirmação do PIX usa cabeçalho próprio dentro da moldura Tico', () => {
  const targetJid = '5511999999999@s.whatsapp.net';
  const userId = '5511888888888@s.whatsapp.net';
  const mensagem = criarMensagemConfirmacaoPix({
    quantia: 125,
    resultado: { de: { gold: 875 } },
    targetJid,
    userId,
  });

  const linhas = mensagem.text.split('\n');
  const ornamento = '⋆｡𖦹°⭒✦⭒°𖦹｡⋆';
  assert.ok(linhas[0].startsWith('┏┉┉┉┉┉'));
  assert.ok(linhas[0].includes(ornamento));
  assert.ok(linhas[0].endsWith('┓'));
  assert.equal(linhas[1], '┋✦ ✅ TRANSFERÊNCIA REALIZADA ✅ ✦');
  assert.ok(linhas[2].startsWith('┗┉┉┉┉┉'));
  assert.ok(linhas[2].includes(ornamento));
  assert.ok(linhas[2].endsWith('┛'));
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas[2]));
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas.at(-1)));
  assert.ok(linhas[3].includes('┋• 💸 *Valor:*'));
  assert.ok(linhas[4].includes('┋• 👤 *Destinatário:*'));
  assert.ok(linhas[5].includes('┋• 💰 *Novo saldo:*'));
  assert.match(mensagem.text, /125 prata/u);
  assert.match(mensagem.text, /@5511999999999/u);
  assert.match(mensagem.text, /875 prata/u);
  assert.doesNotMatch(mensagem.text, /RESPOSTA|undefined|null/u);
  assert.deepEqual(mensagem.mentions, [targetJid, userId]);
});

test('doação anónima e PIX múltiplo usam o cabeçalho ornamentado oficial', () => {
  const destinatario = '5511999999999@s.whatsapp.net';
  const doacao = criarMensagemConfirmacaoDoacao({
    quantia: 100,
    resultado: { de: { gold: 900 } },
    destinatarioJid: destinatario,
  });
  const verificarCartao = texto => {
    const linhas = texto.split('\n');
    const ornamento = '⋆｡𖦹°⭒✦⭒°𖦹｡⋆';
    assert.ok(linhas[0].startsWith('┏┉┉┉┉┉'));
    assert.ok(linhas[0].includes(ornamento));
    assert.ok(linhas[0].endsWith('┓'));
    assert.ok(linhas[2].startsWith('┗┉┉┉┉┉'));
    assert.ok(linhas[2].includes(ornamento));
    assert.ok(linhas[2].endsWith('┛'));
    assert.equal(stringWidth(linhas[0]), stringWidth(linhas[2]));
    assert.equal(stringWidth(linhas[0]), stringWidth(linhas.at(-1)));
    return linhas;
  };
  const linhasDoacao = verificarCartao(doacao.text);
  assert.equal(linhasDoacao[1], '┋✦ 🎁 DOAÇÃO ANÔNIMA DE PRATA ✦');
  assert.ok(linhasDoacao[3].startsWith('┋• Um membro do grupo doou'));
  assert.ok(linhasDoacao[4].startsWith('┋• 💰 Novo saldo do doador:'));
  assert.deepEqual(doacao.mentions, [destinatario]);

  const resumo = criarMensagemResumoPixMulti({
    enviados: 2,
    falhas: 1,
    transferenciasRestritas: true,
    quantiaPorPessoa: 50,
    carteiraFinal: { gold: 800 },
  });
  const linhasResumo = verificarCartao(resumo);
  assert.equal(linhasResumo[1], '┋✦ ⚠️ PIX MÚLTIPLO PARCIAL ✦');
  assert.ok(linhasResumo.some(linha => linha.includes('🎁 *2* pessoa(s) receberam *50 Prata* cada!')));
  assert.ok(linhasResumo.some(linha => linha.includes('⚠️ 1 transferência(s) não foram concluídas.')));
  assert.ok(linhasResumo.some(linha => linha.includes('Algumas transferências exigiam que ambas as contas estivessem vinculadas ao app.')));
  assert.ok(linhasResumo.slice(3).every(linha => linha === '┋' || linha.startsWith('┋• ') || /^┋━+$/u.test(linha)));
  assert.equal(stringWidth(linhasResumo[0]), stringWidth(linhasResumo.at(-1)));

  const sucesso = criarMensagemResumoPixMulti({
    enviados: 3,
    falhas: 0,
    transferenciasRestritas: false,
    quantiaPorPessoa: 40,
    carteiraFinal: { gold: 700 },
  });
  assert.equal(verificarCartao(sucesso)[1], '┋✦ ✅ PIX MÚLTIPLO CONCLUÍDO ✦');

  const falha = criarMensagemResumoPixMulti({
    enviados: 0,
    falhas: 3,
    transferenciasRestritas: false,
    quantiaPorPessoa: 40,
    carteiraFinal: { gold: 700 },
  });
  assert.equal(verificarCartao(falha)[1], '┋✦ ❌ PIX MÚLTIPLO NÃO CONCLUÍDO ✦');
});

test('ajuda do PIX usa cabeçalho compacto e mantém as três formas de uso', () => {
  const mensagem = criarMensagemAjudaPix();
  const linhas = mensagem.split(/\r?\n/u);

  assert.equal(linhas[0], '┏━ ⚠️ COMO USAR O PIX ━┓');
  assert.equal(linhas[1], '┋• Marcação: *!pix @pessoa quantia*');
  assert.equal(linhas[2], '┋• Resposta: *!pix quantia* (respondendo à mensagem)');
  assert.equal(linhas[3], '┋• Exemplo: *!pix @Felipe 30*');
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas.at(-1)));
});

test('confirmação do PIX tolera saldo ausente e destinatário sem JID', () => {
  const mensagem = criarMensagemConfirmacaoPix({
    quantia: 20,
    resultado: null,
    targetJid: null,
    userId: null,
  });

  assert.match(mensagem.text, /20 prata/u);
  assert.match(mensagem.text, /0 prata/u);
  assert.doesNotMatch(mensagem.text, /undefined|null/u);
  assert.deepEqual(mensagem.mentions, []);
});
