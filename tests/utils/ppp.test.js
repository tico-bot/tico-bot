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
} = require('../../src/utils/ppp');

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

test('o cartão do perfil mostra a idade exata declarada sem revelar o número do WhatsApp', () => {
  const texto = formatarPerfilPPP({
    nome: 'Alex',
    idade: 16,
    faixaEtaria: '13-17',
    codigo: 'A1B2C3D4',
    fotoTipo: 'whatsapp',
    bio: 'Gosto de música.',
    userJid: '5511999999999@s.whatsapp.net',
  });
  assert.match(texto, /Idade declarada: \*16 anos\*/);
  assert.doesNotMatch(texto, /13-17/);
  assert.match(texto, /!pego A1B2C3D4/);
  assert.match(texto, /pode ter origem noutro grupo/);
  assert.match(texto, /grupo onde o cartão foi apresentado/);
  assert.doesNotMatch(texto, /5511999999999/);
  assert.match(texto, /Foto de perfil do WhatsApp/);
});

test('preferências PPP respeitam a faixa etária, o intervalo de idade e a escolha mútua de gênero', () => {
  const { perfilAtendePreferenciasPPP } = require('../../src/utils/ppp');
  const menorA={idade:16,faixaEtaria:'13-17',idadeBuscaMin:14,idadeBuscaMax:17,preferenciaGenero:'mulher',genero:'homem'};
  const menorB={idade:15,faixaEtaria:'13-17',idadeBuscaMin:13,idadeBuscaMax:17,preferenciaGenero:'homem',genero:'mulher'};
  assert.equal(perfilAtendePreferenciasPPP(menorA,menorB),true);
  assert.equal(perfilAtendePreferenciasPPP(menorA,{...menorB,idade:13}),false);
  assert.equal(perfilAtendePreferenciasPPP(menorA,{...menorB,preferenciaGenero:'mulher'}),false);
  assert.equal(perfilAtendePreferenciasPPP(menorA,{...menorB,faixaEtaria:'18+',idade:20}),false);
  assert.equal(perfilAtendePreferenciasPPP({...menorA,preferenciaGenero:'todos'}, {...menorB,preferenciaGenero:'todos'}),true);
});

test('orientação sexual só aparece nos cartões de perfis 18+', () => {
  const adulto=formatarPerfilPPP({nome:'Jo',idade:22,faixaEtaria:'18+',codigo:'D1D2D3D4',orientacaoSexual:'bissexual',fotoTipo:'none'});
  const menor=formatarPerfilPPP({nome:'Jo',idade:16,faixaEtaria:'13-17',codigo:'D1D2D3D5',orientacaoSexual:'bissexual',fotoTipo:'none'});
  assert.match(adulto,/Orientação: \*Bissexual\*/);
  assert.doesNotMatch(menor,/Orientação:/);
});
