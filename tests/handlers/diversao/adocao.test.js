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
const identidade = require('../../../src/services/familia/identidade');
const { criarContextoAdocao } = require('../../../src/services/familia/adocao.contexto');
const { selecionarConviteAdocao } = require('../../../src/services/familia/adocao.dados');
const {
  obterMencoesMensagem,
  comandoDoGrupo,
} = require('../../../src/handlers/familia/contexto');
const { obterEmojiSexo } = require('../../../src/handlers/familia/mensagens/filho');
const { criarHandlerNascimento } = require('../../../src/handlers/familia/nascimento');
const {
  criarFiltroFilhosDoCasal,
  criarFiltroFilhosDoResponsavel,
} = require('../../../src/repositories/familia/filtros');

const PN_A = '5511999999999@s.whatsapp.net';
const LID_A = '123456789012345@lid';
const PN_B = '5521888888888@s.whatsapp.net';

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

test('a seleção de convites activos usa o serviço de adoção actual', () => {
  const agora = new Date('2026-12-06T12:00:00.000Z');
  const pedidoAtivo = { _id: 'pedido-ativo', expiresAt: new Date(agora.getTime() + 60_000) };
  const pedidoExpirado = { _id: 'pedido-expirado', expiresAt: new Date(agora.getTime() - 60_000) };

  const resultado = selecionarConviteAdocao([pedidoExpirado, pedidoAtivo], '', agora);
  assert.equal(resultado.pedido, pedidoAtivo);
  assert.equal(resultado.ambiguo, false);
});

test('a pessoa marcada escolhe numericamente entre convites activos', () => {
  const agora = new Date('2026-12-06T12:00:00.000Z');
  const pedidos = [
    { _id: 'pedido-1', expiresAt: new Date(agora.getTime() + 60_000) },
    { _id: 'pedido-2', expiresAt: new Date(agora.getTime() + 120_000) },
  ];

  const semEscolha = selecionarConviteAdocao(pedidos, '', agora);
  const escolha = selecionarConviteAdocao(pedidos, '2', agora);

  assert.equal(semEscolha.pedido, null);
  assert.equal(semEscolha.ambiguo, true);
  assert.deepEqual(semEscolha.pedidos.map(pedido => pedido._id), ['pedido-1', 'pedido-2']);
  assert.equal(escolha.pedido, pedidos[1]);
});

test('convite único expirado continua identificável para informar o prazo encerrado', () => {
  const agora = new Date('2026-12-06T12:00:00.000Z');
  const pedido = { _id: 'pedido-expirado', expiresAt: new Date(agora.getTime() - 60_000) };
  const resultado = selecionarConviteAdocao([pedido], '', agora);
  assert.equal(resultado.pedido, pedido);
  assert.equal(resultado.ambiguo, false);
});

test('a pessoa adoptada usa identidade própria e emoji neutro da apresentação actual', () => {
  const pessoa = new Filho({
    jidA: 'a@s.whatsapp.net', jidB: 'b@s.whatsapp.net', idGrupo: 'grupo@g.us',
    nome: 'Caio', sexo: 'pessoa', personalidade: 'integrante da família',
    adotado: true, adotadoUsuarioId: 'c@s.whatsapp.net',
  });
  assert.equal(pessoa.validateSync(), undefined);
  assert.equal(obterEmojiSexo('pessoa'), '🧑');
  assert.equal(obterEmojiSexo('menino'), '👦');
  assert.equal(obterEmojiSexo('menina'), '👧');
});

test('menções em mensagens temporárias são extraídas pelo contexto novo', () => {
  const pessoa = '5511999999999@s.whatsapp.net';
  const msg = { message: { ephemeralMessage: { message: { extendedTextMessage: {
    text: '!adotarfilho', contextInfo: { mentionedJid: [pessoa, pessoa] },
  } } } } };
  assert.deepEqual(obterMencoesMensagem(msg), [pessoa]);
});

test('a licença parental aceita adoção e mantém exactamente 48 horas', () => {
  assert.ok(RepublicaLicenca.schema.path('tipo').enumValues.includes('adocao'));
  assert.equal(social.LICENCA_MS, 48 * 60 * 60 * 1000);
  assert.equal(typeof social.registrarLicencasAdocao, 'function');
});

test('o adaptador central preserva aliases PN/LID e impede inferências entre identidades distintas', () => {
  assert.deepEqual(identidade.normalizarListaJids([PN_A, LID_A, PN_A, null, '']), [PN_A, LID_A]);
  assert.equal(identidade.identidadesSeSobrepoem([PN_A, LID_A], [LID_A]), true);
  assert.equal(identidade.identidadesSeSobrepoem([PN_A], [PN_B]), false);
});

test('filtros do repositório procuram ambos os sentidos do casal e todos os responsáveis', () => {
  const idsA = [PN_A, LID_A];
  const idsB = [PN_B, '987654321098765@lid'];
  const filtroCasal = criarFiltroFilhosDoCasal('grupo@g.us', idsA, idsB);

  assert.equal(filtroCasal.idGrupo, 'grupo@g.us');
  assert.equal(filtroCasal.$or.length, 2);
  assert.deepEqual(filtroCasal.$or[0].jidA.$in, idsA);
  assert.deepEqual(filtroCasal.$or[0].jidB.$in, idsB);
  assert.deepEqual(filtroCasal.$or[1].jidA.$in, idsB);
  assert.deepEqual(filtroCasal.$or[1].jidB.$in, idsA);

  const filtroResponsavel = criarFiltroFilhosDoResponsavel('grupo@g.us', idsA);
  assert.deepEqual(filtroResponsavel.$or[0].jidA.$in, idsA);
  assert.deepEqual(filtroResponsavel.$or[1].jidB.$in, idsA);
  assert.deepEqual(criarFiltroFilhosDoResponsavel('grupo@g.us', []), {
    idGrupo: 'grupo@g.us',
    _id: null,
  });
});

test('o cooldown persistente de /tentarfilho continua declarado no model Usuario', () => {
  assert.ok(Usuario.schema.path('ultimaTentativaFilho'));
  assert.equal(Usuario.schema.path('ultimaTentativaFilho').instance, 'Date');
});

test('a identificação do papel no pedido usa os aliases do adaptador central', async () => {
  const contexto = criarContextoAdocao({
    familiaService: { async resolverCasalAtual() { return null; } },
    identidade,
  });
  const pedido = {
    solicitanteId: PN_A,
    parceiroId: PN_B,
  };

  // O Tico Identity já entrega o conjunto de aliases resolvidos ao contexto.
  assert.equal(contexto.identificarPapelNoPedido(pedido, {
    identidadesAtor: [PN_A, LID_A],
  }), 'solicitante');
  assert.equal(contexto.identificarPapelNoPedido(pedido, {
    identidadesAtor: [PN_B],
  }), 'convidado');
  assert.equal(contexto.identificarPapelNoPedido(pedido, {
    identidadesAtor: ['9999999999999@s.whatsapp.net'],
  }), null);
});

test('a ajuda da adoção conserva o prefixo enviado no grupo', () => {
  const msg = { message: { conversation: '/adotarfilho aceitar' } };
  assert.equal(comandoDoGrupo(msg, 'adotarfilho', 'aceitar'), '/adotarfilho aceitar');
  assert.equal(
    comandoDoGrupo({ message: { conversation: '.renomearfilho Lua' } }, 'renomearfilho'),
    '.renomearfilho'
  );
  assert.equal(comandoDoGrupo({ message: {} }, 'filho'), '!filho');
});

test('o anúncio de nascimento vem do novo handler e usa o título curto', async () => {
  const mensagens = [];
  const handler = criarHandlerNascimento({
    nascimentoService: {
      async tentarNascimento() {
        return {
          status: 'nascido',
          filho: {
            nome: 'Luna',
            sexo: 'menina',
            personalidade: 'carinhosa',
            jidA: PN_A,
            jidB: PN_B,
          },
          licencas: [],
        };
      },
    },
    enviarMensagemTico: async (sock, jid, payload) => {
      mensagens.push({ jid, payload });
    },
  });

  await handler.handleTentarFilho({}, { key: {} }, 'grupo@g.us');
  assert.match(mensagens[0].payload.text, /BEBÉ NASCEU!/u);
  assert.match(mensagens[0].payload.text, /👧 \*Luna\*/u);
  assert.deepEqual(mensagens[0].payload.mentions, [PN_A, PN_B]);
});

test('!familia é exportado, encaminhado pelo Router e listado no menu sem handler legado', () => {
  const diversaoHandler = require('../../../src/handlers/diversao');
  const familiaHandler = require('../../../src/handlers/familia');
  const routerSource = fs.readFileSync(
    path.resolve(__dirname, '../../../src/router.js'),
    'utf8'
  );
  const menuSource = fs.readFileSync(
    path.resolve(__dirname, '../../../src/handlers/menus/casal.js'),
    'utf8'
  );

  assert.equal(typeof familiaHandler.handleAdotarFilho, 'function');
  assert.equal(typeof familiaHandler.handleFamilia, 'function');
  assert.equal(typeof diversaoHandler.handleFamilia, 'function');
  assert.ok(routerSource.includes('await diversaoHandler.handleFamilia(sock, msg, jid)'));
  assert.ok(menuSource.includes('${P}familia — ver o casal, os responsáveis e todos os filhos'));
});
