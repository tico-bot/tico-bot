'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const AdocaoSolicitacao = require('../../../src/models/AdocaoSolicitacao');
const Filho = require('../../../src/models/Filho');
const Usuario = require('../../../src/models/Usuario');
const RepublicaLicenca = require('../../../src/models/RepublicaLicenca');
const social = require('../../../src/handlers/republica/social');
const filhosHandler = require('../../../src/handlers/diversao/filhos');

test('o pedido de adoção mantém participantes, prazo e dados da criança', () => {
  const doc = new AdocaoSolicitacao({
    idGrupo: 'grupo@g.us',
    codigo: 'A1B2C3D4',
    solicitanteId: 'a@s.whatsapp.net',
    parceiroId: 'b@s.whatsapp.net',
    chaveCasal: 'a@s.whatsapp.net|b@s.whatsapp.net',
    nome: 'Luna',
    sexo: 'menina',
    personalidade: 'carinhosa',
    expiresAt: new Date(Date.now() + 60_000),
  });
  assert.equal(doc.validateSync(), undefined);
  assert.deepEqual(AdocaoSolicitacao.schema.path('status').enumValues,
    ['pendente', 'processando', 'aceita', 'recusada', 'cancelada', 'expirada']);
  assert.ok(AdocaoSolicitacao.schema.path('codigo').options.unique);
  const indiceCasal = AdocaoSolicitacao.schema.indexes().find(([keys]) =>
    keys.idGrupo === 1 && keys.chaveCasal === 1
  );
  assert.ok(indiceCasal);
  assert.equal(indiceCasal[1].unique, true);
  assert.deepEqual(indiceCasal[1].partialFilterExpression.status.$in, ['pendente', 'processando']);
});

test('o registo de uma criança identifica adoção sem alterar o padrão biológico', () => {
  const doc = new Filho({
    jidA: 'a@s.whatsapp.net',
    jidB: 'b@s.whatsapp.net',
    idGrupo: 'grupo@g.us',
    nome: 'Luna',
    sexo: 'menina',
    personalidade: 'carinhosa',
  });
  assert.equal(doc.adotado, false);
  doc.adotado = true;
  doc.adotadoEm = new Date();
  assert.equal(doc.adotado, true);
  assert.equal(doc.validateSync(), undefined);
  assert.ok(Filho.schema.path('adocaoSolicitacaoId'));
  assert.ok(Filho.schema.indexes().some(([keys, options]) =>
    keys.adocaoSolicitacaoId === 1 && options.unique === true
  ));
  assert.ok(Filho.schema.path('adotadoUsuarioId'));
  const indicePessoaAdotada = Filho.schema.indexes().find(([keys]) =>
    keys.idGrupo === 1 && keys.adotadoUsuarioId === 1
  );
  assert.ok(indicePessoaAdotada);
  assert.equal(indicePessoaAdotada[1].unique, true);
  assert.deepEqual(indicePessoaAdotada[1].partialFilterExpression.adotadoUsuarioId, { $type: 'string' });
});


test('a adoção de uma pessoa do grupo aguarda o consentimento do adotado', () => {
  const pedido = new AdocaoSolicitacao({
    idGrupo: 'grupo@g.us', codigo: 'PESSOA01',
    solicitanteId: 'a@s.whatsapp.net', parceiroId: 'b@s.whatsapp.net',
    adotadoUsuarioId: 'c@s.whatsapp.net',
    chaveCasal: 'a@s.whatsapp.net|b@s.whatsapp.net',
    nome: 'Caio', sexo: 'pessoa', personalidade: 'integrante da família',
    status: 'processando', aguardandoAdotado: true, expiresAt: new Date(Date.now() + 60000),
  });
  assert.equal(pedido.validateSync(), undefined);
  assert.equal(pedido.adotadoUsuarioId, 'c@s.whatsapp.net');
  assert.equal(pedido.aguardandoAdotado, true);
});

test('a pessoa marcada identifica automaticamente seu único convite ativo', () => {
  const agora = new Date('2026-12-06T12:00:00.000Z');
  const pedidoAtivo = { _id: 'pedido-ativo', expiresAt: new Date(agora.getTime() + 60_000) };
  const pedidoExpirado = { _id: 'pedido-expirado', expiresAt: new Date(agora.getTime() - 60_000) };

  const resultado = filhosHandler._selecionarConviteAdocao(
    [pedidoExpirado, pedidoAtivo],
    '',
    agora
  );

  assert.equal(resultado.pedido, pedidoAtivo);
  assert.equal(resultado.ambiguo, false);
});

test('a pessoa marcada escolhe por número quando há mais de um convite ativo', () => {
  const agora = new Date('2026-12-06T12:00:00.000Z');
  const pedidos = [
    { _id: 'pedido-1', expiresAt: new Date(agora.getTime() + 60_000) },
    { _id: 'pedido-2', expiresAt: new Date(agora.getTime() + 120_000) },
  ];

  const semEscolha = filhosHandler._selecionarConviteAdocao(pedidos, '', agora);
  const escolha = filhosHandler._selecionarConviteAdocao(pedidos, '2', agora);

  assert.equal(semEscolha.pedido, null);
  assert.equal(semEscolha.ambiguo, true);
  assert.deepEqual(semEscolha.pedidos.map(pedido => pedido._id), ['pedido-1', 'pedido-2']);
  assert.equal(escolha.pedido, pedidos[1]);
  assert.equal(escolha.ambiguo, false);
});

test('um único convite expirado continua identificado para informar o prazo encerrado', () => {
  const agora = new Date('2026-12-06T12:00:00.000Z');
  const pedido = { _id: 'pedido-expirado', expiresAt: new Date(agora.getTime() - 60_000) };

  const resultado = filhosHandler._selecionarConviteAdocao([pedido], '', agora);

  assert.equal(resultado.pedido, pedido);
  assert.equal(resultado.ambiguo, false);
});

test('a pessoa adotada usa identidade própria e emoji neutro', () => {
  const pessoa = new Filho({
    jidA: 'a@s.whatsapp.net', jidB: 'b@s.whatsapp.net', idGrupo: 'grupo@g.us',
    nome: 'Caio', sexo: 'pessoa', personalidade: 'integrante da família',
    adotado: true, adotadoUsuarioId: 'c@s.whatsapp.net',
  });
  assert.equal(pessoa.validateSync(), undefined);
  assert.equal(filhosHandler._obterEmojiSexo('pessoa'), '🧑');
  assert.equal(filhosHandler._obterEmojiSexo('menino'), '👦');
});

test('as menções são extraídas também de mensagens temporárias', () => {
  const pessoa = '5511999999999@s.whatsapp.net';
  const msg = { message: { ephemeralMessage: { message: { extendedTextMessage: {
    text: '!adotarfilho', contextInfo: { mentionedJid: [pessoa, pessoa] },
  } } } } };
  assert.deepEqual(filhosHandler._obterMencoesMensagem(msg), [pessoa]);
});

test('a licença parental aceita adoção e mantém exactamente 48 horas', () => {
  assert.ok(RepublicaLicenca.schema.path('tipo').enumValues.includes('adocao'));
  assert.equal(social.LICENCA_MS, 48 * 60 * 60 * 1000);
  assert.equal(typeof social.registrarLicencasAdocao, 'function');
});


test('a resolução de identidade mantém os aliases PN/LID do mesmo participante', () => {
  const pn = '5511999999999@s.whatsapp.net';
  const lid = '123456789012345@lid';

  assert.deepEqual(
    filhosHandler._normalizarListaJids([pn, lid, pn, null, '']),
    [pn, lid]
  );
  assert.equal(filhosHandler._identidadesSeSobrepoem([pn, lid], [lid]), true);
  assert.equal(filhosHandler._identidadesSeSobrepoem([pn], [lid]), false);
});

test('o limite do casal considera PN/LID em qualquer ordem dos responsáveis', () => {
  const filtro = filhosHandler._filtroFilhos(
    'grupo@g.us',
    ['5511999999999@s.whatsapp.net', '123456789012345@lid'],
    ['5521888888888@s.whatsapp.net', '987654321098765@lid']
  );

  assert.equal(filtro.idGrupo, 'grupo@g.us');
  assert.equal(filtro.$or.length, 2);
  assert.deepEqual(filtro.$or[0].jidA.$in, [
    '5511999999999@s.whatsapp.net',
    '123456789012345@lid',
  ]);
  assert.deepEqual(filtro.$or[0].jidB.$in, [
    '5521888888888@s.whatsapp.net',
    '987654321098765@lid',
  ]);
  assert.deepEqual(filtro.$or[1].jidA.$in, filtro.$or[0].jidB.$in);
  assert.deepEqual(filtro.$or[1].jidB.$in, filtro.$or[0].jidA.$in);
});

test('a consulta de filhos por responsável aceita todos os aliases sem abrir a busca', () => {
  const ids = ['5511999999999@s.whatsapp.net', '123456789012345@lid'];
  const filtro = filhosHandler._filtroFilhosPorPai('grupo@g.us', ids);

  assert.equal(filtro.idGrupo, 'grupo@g.us');
  assert.equal(filtro.$or.length, 2);
  assert.deepEqual(filtro.$or[0].jidA.$in, ids);
  assert.deepEqual(filtro.$or[1].jidB.$in, ids);

  assert.deepEqual(
    filhosHandler._filtroFilhosPorPai('grupo@g.us', []),
    { idGrupo: 'grupo@g.us', _id: null }
  );
  assert.deepEqual(
    filhosHandler._filtroFilhos('grupo@g.us', [], ids),
    { idGrupo: 'grupo@g.us', _id: null }
  );
});

test('o cooldown de /tentarfilho está declarado no modelo de usuário', () => {
  assert.ok(Usuario.schema.path('ultimaTentativaFilho'));
  assert.equal(Usuario.schema.path('ultimaTentativaFilho').instance, 'Date');
});

test('o solicitante pode cancelar e o responsável convidado pode aceitar ou recusar', () => {
  const solicitante = [
    '5511999999999@s.whatsapp.net',
    '123456789012345@lid',
  ];
  const convidado = [
    '5521888888888@s.whatsapp.net',
    '987654321098765@lid',
  ];

  const solicitanteAtual = filhosHandler._avaliarParticipacaoPedidoAdocao(
    solicitante, convidado, solicitante, convidado
  );
  assert.equal(solicitanteAtual.pertenceAoCasal, true);
  assert.equal(solicitanteAtual.usuarioEhSolicitante, true);
  assert.equal(solicitanteAtual.usuarioEhConvidado, false);

  const convidadoAtual = filhosHandler._avaliarParticipacaoPedidoAdocao(
    solicitante, convidado, convidado, solicitante
  );
  assert.equal(convidadoAtual.pertenceAoCasal, true);
  assert.equal(convidadoAtual.usuarioEhSolicitante, false);
  assert.equal(convidadoAtual.usuarioEhConvidado, true);

  const terceiro = filhosHandler._avaliarParticipacaoPedidoAdocao(
    solicitante, convidado, ['9999999999999@s.whatsapp.net'], convidado
  );
  assert.equal(terceiro.pertenceAoCasal, false);
});

test('as mensagens de ajuda identificam o prefixo usado no comando', () => {
  assert.equal(
    filhosHandler._obterPrefixoComando({ message: { conversation: '/filho' } }),
    '/'
  );
  assert.equal(
    filhosHandler._obterPrefixoComando({ message: { extendedTextMessage: { text: '.renomearfilho Luna' } } }),
    '.'
  );
  assert.equal(
    filhosHandler._obterPrefixoComando({ message: { conversation: '#filho' } }),
    '#'
  );
  assert.equal(
    filhosHandler._obterPrefixoComando({
      message: { ephemeralMessage: { message: { viewOnceMessageV2: { message: { conversation: ',remediofil' } } } } },
    }),
    ','
  );
  assert.equal(filhosHandler._obterPrefixoComando({ message: {} }), '!');
});

test('o anúncio de nascimento usa um título curto', () => {
  const source = fs.readFileSync(
    path.resolve(__dirname, '../../../src/handlers/diversao/filhos.js'),
    'utf8'
  );

  assert.ok(source.includes('BEB\u00CA NASCEU!'));
  assert.ok(!source.includes('NASCEU UM(A) FILHO(A)!'));
});

test('!familia está exportado, encaminhado pelo router e listado no menu de filhos', () => {
  const diversaoHandler = require('../../../src/handlers/diversao');
  const routerSource = fs.readFileSync(
    path.resolve(__dirname, '../../../src/router.js'),
    'utf8'
  );
  const menuSource = fs.readFileSync(
    path.resolve(__dirname, '../../../src/handlers/menus/casal.js'),
    'utf8'
  );

  assert.equal(typeof filhosHandler.handleAdotarFilho, 'function');
  assert.equal(typeof filhosHandler.handleFamilia, 'function');
  assert.equal(typeof diversaoHandler.handleFamilia, 'function');
  assert.ok(routerSource.includes('await diversaoHandler.handleFamilia(sock, msg, jid)'));
  assert.ok(menuSource.includes('${P}familia — ver o casal, os responsáveis e todos os filhos'));
});
