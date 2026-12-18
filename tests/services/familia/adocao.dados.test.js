'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  gerarDadosCriancaAdocao,
  criarDadosPessoaAdotada,
  selecionarConviteAdocao,
  criarDocumentoFilhoAdotivo,
} = require('../../../src/services/familia').adocaoDados;

const GRUPO = '120363000000000101@g.us';
const PN_A = '5511999999991@s.whatsapp.net';
const PN_B = '5511999999992@s.whatsapp.net';
const PEDIDO_ID = 'pedido-123';

test('a geração de criança fictícia preserva sexo, nomes e personalidades configurados', () => {
  const valores = [0.1, 0.2, 0.2];
  const dados = gerarDadosCriancaAdocao({
    random: () => valores.shift(),
  });

  assert.equal(dados.sexo, 'menino');
  assert.equal(dados.nome, 'Lucas');
  assert.equal(dados.personalidade, 'agitado ⚡');
});

test('a geração de criança fictícia normaliza espaço e caracteres de controlo sem alterar a regra de @', () => {
  const dados = gerarDadosCriancaAdocao({
    nome: '  Lua\nNova  ',
    random: () => 0.1,
  });

  assert.equal(dados.nome, 'Lua Nova');
  assert.equal(dados.sexo, 'menino');

  const comArroba = gerarDadosCriancaAdocao({
    nome: 'Luna@Casa',
    random: () => 0.1,
  });
  assert.equal(comArroba.nome, 'Luna@Casa');
});

test('nomes acima de vinte caracteres são rejeitados', () => {
  assert.throws(
    () => gerarDadosCriancaAdocao({
      nome: 'Nome maior que vinte caracteres',
      random: () => 0.1,
    }),
    error => error.code === 'NOME_ADOCAO_INVALIDO' &&
      error.motivo === 'nome-muito-longo'
  );
});

test('uma pessoa real adoptada é registada com sexo neutro e identidade própria', () => {
  assert.deepEqual(criarDadosPessoaAdotada({
    id: PN_A,
    nome: '  Caio  ',
  }), {
    nome: 'Caio',
    sexo: 'pessoa',
    personalidade: 'integrante da família',
    adotadoUsuarioId: PN_A,
  });

  assert.throws(
    () => criarDadosPessoaAdotada({ id: 'invalido', nome: 'Caio' }),
    error => error.code === 'IDENTIDADE_ADOTADO_INVALIDA'
  );
});

test('a seleção de convites resolve pedido único, escolha numérica e ambiguidades', () => {
  const agora = new Date('2026-12-18T16:00:00.000Z');
  const pedidos = [
    { _id: 'pedido-1', expiresAt: new Date(agora.getTime() + 60_000) },
    { _id: 'pedido-2', expiresAt: new Date(agora.getTime() + 120_000) },
    { _id: 'pedido-expirado', expiresAt: new Date(agora.getTime() - 60_000) },
  ];

  const ambiguo = selecionarConviteAdocao(pedidos, '', agora);
  const segundo = selecionarConviteAdocao(pedidos, '2', agora);
  const invalido = selecionarConviteAdocao(pedidos, 'x', agora);
  const unico = selecionarConviteAdocao([pedidos[0]], '', agora);
  const expirado = selecionarConviteAdocao([pedidos[2]], '', agora);

  assert.equal(ambiguo.ambiguo, true);
  assert.equal(ambiguo.pedidos.length, 2);
  assert.equal(segundo.pedido, pedidos[1]);
  assert.equal(invalido.invalido, true);
  assert.equal(unico.pedido, pedidos[0]);
  assert.equal(expirado.pedido, pedidos[2]);
});

test('a seleção com múltiplos convites expirados não aponta para nenhum pedido activo', () => {
  const agora = new Date('2026-12-18T16:00:00.000Z');
  const pedidos = [
    { _id: 'a', expiresAt: new Date(agora.getTime() - 1000) },
    { _id: 'b', expiresAt: new Date(agora.getTime() - 2000) },
  ];

  const resultado = selecionarConviteAdocao(pedidos, '', agora);
  assert.equal(resultado.pedido, null);
  assert.equal(resultado.ambiguo, false);
});

test('o documento Filho adoptivo mantém pais, origem, pedido, atributos e timestamps', () => {
  const pedido = {
    _id: PEDIDO_ID,
    idGrupo: GRUPO,
    solicitanteId: PN_A,
    parceiroId: PN_B,
    nome: 'Luna',
    sexo: 'menina',
    personalidade: 'carinhosa',
    adotadoUsuarioId: '5511999999993@s.whatsapp.net',
  };
  const agora = new Date('2026-12-18T16:00:00.000Z');
  const filho = criarDocumentoFilhoAdotivo(pedido, agora);

  assert.equal(filho.idGrupo, GRUPO);
  assert.equal(filho.jidA, PN_A);
  assert.equal(filho.jidB, PN_B);
  assert.equal(filho.adotado, true);
  assert.equal(filho.nome, 'Luna');
  assert.equal(filho.sexo, 'menina');
  assert.equal(filho.adotadoUsuarioId, pedido.adotadoUsuarioId);
  assert.equal(filho.adocaoSolicitacaoId, PEDIDO_ID);
  assert.deepEqual(
    [filho.felicidade, filho.fome, filho.sono, filho.alegria],
    [100, 100, 100, 100]
  );
  assert.equal(filho.doente, false);
  assert.equal(filho.guardaAtual, null);
  assert.equal(filho.nascidoEm.getTime(), agora.getTime());
  assert.equal(filho.adotadoEm.getTime(), agora.getTime());
  assert.equal(filho.ultimaAtualizacaoAtributos.getTime(), agora.getTime());
});
