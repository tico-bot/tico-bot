'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  obterFaixaEtaria,
  sanitizarTexto,
  gerarCodigoPPP,
  gerarChaveMatch,
  obterSexoPPP,
  obterGeneroPPP,
  formatarSexoPPP,
  formatarGeneroPPP,
  formatarPerfilPPP,
} = require('./ppp');

test('o PPP separa menores e adultos e recusa idades fora do intervalo', () => {
  assert.equal(obterFaixaEtaria(13), '13-17');
  assert.equal(obterFaixaEtaria(17), '13-17');
  assert.equal(obterFaixaEtaria(18), '18+');
  assert.equal(obterFaixaEtaria(100), '18+');
  assert.equal(obterFaixaEtaria(12), null);
  assert.equal(obterFaixaEtaria(101), null);
  assert.equal(obterFaixaEtaria('dezoito'), null);
});

test('o texto do perfil remove quebras, marcações e menções', () => {
  assert.equal(sanitizarTexto('Alex\n*teste*@todos', 40), 'Alex teste＠todos');
  assert.equal(sanitizarTexto('x'.repeat(200), 32).length, 32);
});

test('o código de perfil tem oito caracteres hexadecimais', () => {
  const codigo = gerarCodigoPPP();
  assert.match(codigo, /^[A-F0-9]{8}$/);
});

test('a chave do Match não depende da ordem dos participantes', () => {
  assert.equal(
    gerarChaveMatch('grupo@g.us', 'a@s.whatsapp.net', 'b@s.whatsapp.net'),
    gerarChaveMatch('grupo@g.us', 'b@s.whatsapp.net', 'a@s.whatsapp.net')
  );
});

test('sexo e gênero são campos distintos e aceitam apenas opções reconhecidas', () => {
  assert.equal(obterSexoPPP('masculino'), 'masculino');
  assert.equal(obterSexoPPP('FEMININO'), 'feminino');
  assert.equal(obterSexoPPP('intersexo'), 'intersexo');
  assert.equal(obterSexoPPP('outro'), null);
  assert.equal(obterGeneroPPP('homem'), 'homem');
  assert.equal(obterGeneroPPP('não-binário'), 'nao-binario');
  assert.equal(obterGeneroPPP('agênero'), 'agenero');
  assert.equal(obterGeneroPPP('outro'), 'outro');
  assert.equal(obterGeneroPPP('intersexo'), null);
  assert.equal(formatarSexoPPP('feminino'), 'Feminino');
  assert.equal(formatarGeneroPPP('nao-binario'), 'Não-binário');
  assert.equal(formatarGeneroPPP('outro', 'identidade própria'), 'Outro: identidade própria');
});

test('o cartão mostra apenas sexo e gênero que a pessoa decidiu preencher', () => {
  const basico = formatarPerfilPPP({
    nome: 'Alex',
    idade: 16,
    faixaEtaria: '13-17',
    codigo: 'A1B2C3D4',
    fotoTipo: 'none',
    bio: 'Gosto de música.',
    userJid: '5511999999999@s.whatsapp.net',
  });
  assert.doesNotMatch(basico, /Sexo:|Gênero:/);

  const completo = formatarPerfilPPP({
    nome: 'Alex',
    idade: 16,
    faixaEtaria: '13-17',
    codigo: 'A1B2C3D4',
    fotoTipo: 'custom',
    sexo: 'feminino',
    genero: 'nao-binario',
    bio: 'Gosto de música.',
  });
  assert.match(completo, /Sexo: \*Feminino\*/);
  assert.match(completo, /Gênero: \*Não-binário\*/);
  assert.match(completo, /Foto personalizada/);
});

test('o cartão do perfil nunca exibe idade exata ou número do WhatsApp', () => {
  const texto = formatarPerfilPPP({
    nome: 'Alex',
    idade: 16,
    faixaEtaria: '13-17',
    codigo: 'A1B2C3D4',
    fotoTipo: 'whatsapp',
    bio: 'Gosto de música.',
    userJid: '5511999999999@s.whatsapp.net',
  });
  assert.match(texto, /13-17/);
  assert.match(texto, /!pega A1B2C3D4/);
  assert.doesNotMatch(texto, /16|5511999999999/);
  assert.match(texto, /Foto de perfil do WhatsApp/);
});
