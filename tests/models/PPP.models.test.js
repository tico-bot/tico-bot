'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const PPPPerfil = require('../../src/models/PPPPerfil');
const PPPAcao = require('../../src/models/PPPAcao');
const PPPMatch = require('../../src/models/PPPMatch');
const PPPDenuncia = require('../../src/models/PPPDenuncia');

test('perfil PPP exige idade mínima e faixa etária coerente', () => {
  const base = {
    grupoId: 'grupo@g.us',
    userJid: '5511999999999@s.whatsapp.net',
    codigo: 'A1B2C3D4',
    nome: 'Alex',
  };
  const menor = new PPPPerfil({ ...base, idade: 17, faixaEtaria: '13-17' });
  assert.equal(menor.validateSync(), undefined);

  const adulto = new PPPPerfil({ ...base, codigo: 'B1B2C3D4', idade: 18, faixaEtaria: '18+' });
  assert.equal(adulto.validateSync(), undefined);

  const idadeInvalida = new PPPPerfil({ ...base, codigo: 'C1B2C3D4', idade: 12, faixaEtaria: '13-17' });
  assert.ok(idadeInvalida.validateSync());

  const faixaIncoerente = new PPPPerfil({ ...base, codigo: 'D1B2C3D4', idade: 18, faixaEtaria: '13-17' });
  assert.ok(faixaIncoerente.validateSync());
});

test('perfil PPP universal não exige grupo de origem', () => {
  const perfil = new PPPPerfil({
    userJid: '5511999999998@s.whatsapp.net',
    codigo: 'A1B2C3D9',
    nome: 'Universal',
    idade: 22,
    faixaEtaria: '18+',
  });
  assert.equal(perfil.validateSync(), undefined);
  assert.equal(perfil.grupoId, undefined);
});

test('perfil PPP aceita sexo, género e origem de foto opcionais', () => {
  const perfil = new PPPPerfil({
    grupoId: 'grupo@g.us',
    userJid: '5511888888888@s.whatsapp.net',
    codigo: 'E1B2C3D4',
    nome: 'Sam',
    idade: 23,
    faixaEtaria: '18+',
    sexo: 'intersexo',
    genero: 'nao-binario',
    fotoTipo: 'custom',
    fotoCustom: Buffer.from('imagem-webp'),
  });
  assert.equal(perfil.validateSync(), undefined);

  const generoInvalido = new PPPPerfil({
    grupoId: 'grupo@g.us',
    userJid: '5511777777777@s.whatsapp.net',
    codigo: 'F1B2C3D4',
    nome: 'Taylor',
    idade: 23,
    faixaEtaria: '18+',
    genero: 'intersexo',
  });
  assert.ok(generoInvalido.validateSync());
});

test('ações PPP só aceitam Pega, Pensa ou Passa', () => {
  const base = {
    grupoId: 'grupo@g.us',
    avaliadorJid: 'a@s.whatsapp.net',
    avaliadoJid: 'b@s.whatsapp.net',
    perfilCodigo: 'A1B2C3D4',
  };
  assert.equal(new PPPAcao({ ...base, escolha: 'pega' }).validateSync(), undefined);
  assert.equal(new PPPAcao({ ...base, escolha: 'pensa' }).validateSync(), undefined);
  assert.equal(new PPPAcao({ ...base, escolha: 'passa' }).validateSync(), undefined);
  assert.ok(new PPPAcao({ ...base, escolha: 'talvez' }).validateSync());
});

test('Match e denúncia exigem dados mínimos válidos', () => {
  const match = new PPPMatch({
    grupoId: 'grupo@g.us',
    chave: 'grupo:a:b',
    participanteA: 'a@s.whatsapp.net',
    participanteB: 'b@s.whatsapp.net',
    codigoA: 'A1B2C3D4',
    codigoB: 'B1B2C3D4',
  });
  assert.equal(match.validateSync(), undefined);

  const denuncia = new PPPDenuncia({
    grupoId: 'grupo@g.us',
    denuncianteJid: 'a@s.whatsapp.net',
    denunciadoJid: 'b@s.whatsapp.net',
    perfilCodigo: 'B1B2C3D4',
    motivo: 'Comportamento inadequado',
  });
  assert.equal(denuncia.validateSync(), undefined);
});

test('perfil PPP aceita preferências opcionais e filtro de idade dentro da faixa etária', () => {
  const perfil=new PPPPerfil({grupoId:'grupo@g.us',userJid:'5511222222222@s.whatsapp.net',codigo:'A9B8C7D6',nome:'Rafa',idade:16,faixaEtaria:'13-17',preferenciaGenero:'mulher',idadeBuscaMin:14,idadeBuscaMax:17});
  assert.equal(perfil.validateSync(),undefined);
  const preferenciaInvalida=new PPPPerfil({grupoId:'grupo@g.us',userJid:'5511333333333@s.whatsapp.net',codigo:'A9B8C7D7',nome:'Jo',idade:16,faixaEtaria:'13-17',preferenciaGenero:'adultos'});
  assert.ok(preferenciaInvalida.validateSync());
});

test('orientação sexual é adulta e consentimento de contacto pode ser activado em ambas as faixas', () => {
  const adulto=new PPPPerfil({grupoId:'grupo@g.us',userJid:'5511444444444@s.whatsapp.net',codigo:'D1D2D3D4',nome:'Adulto',idade:21,faixaEtaria:'18+',orientacaoSexual:'bissexual',permitirContato:true});
  assert.equal(adulto.validateSync(),undefined);
  const orientacaoMenor=new PPPPerfil({grupoId:'grupo@g.us',userJid:'5511555555555@s.whatsapp.net',codigo:'D1D2D3D5',nome:'Menor',idade:16,faixaEtaria:'13-17',orientacaoSexual:'homossexual'});
  assert.ok(orientacaoMenor.validateSync());
  const contatoMenor=new PPPPerfil({grupoId:'grupo@g.us',userJid:'5511666666666@s.whatsapp.net',codigo:'D1D2D3D6',nome:'Menor',idade:16,faixaEtaria:'13-17',permitirContato:true});
  assert.equal(contatoMenor.validateSync(),undefined);
});
