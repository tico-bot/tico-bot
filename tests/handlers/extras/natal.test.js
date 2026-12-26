'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const {
  criarHandlerNatal,
  limparCacheFotos,
  parsearDataIsoComFuso,
  compactarFotoNatal,
  MAX_FOTO_NATAL_BYTES,
} = require('../../../src/handlers/extras/natal');
const {
  MAX_PARTICIPANTES_VISIVEIS,
  MAX_TOTAL_FOTOS_BYTES,
  prepararParticipantes,
} = require('../../../src/services/natal/natal.renderer');

test.beforeEach(() => limparCacheFotos(Number.POSITIVE_INFINITY));

const ID_GRUPO = '120363000000000000-1234567890@g.us';
const ID_USUARIO = '5565999999999@s.whatsapp.net';
const FOTO_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/rZcAAAAASUVORK5CYII=',
  'base64',
);

function criarCenario({ obterFoto = async () => ({ buffer: FOTO_PNG, mimetype: 'image/png' }) } = {}) {
  let evento = null;
  const participantes = [];
  const chamadas = {
    criacoes: [],
    registros: [],
    arvores: [],
    mensagens: [],
    fotos: [],
  };

  const natalService = {
    async obterEventoGrupo() {
      return evento;
    },
    async criarEventoGrupo(dados) {
      chamadas.criacoes.push(dados);
      if (!evento) {
        evento = {
          tipo: 'evento_natal',
          idGrupo: dados.idGrupo,
          status: dados.status,
          totalEnfeites: 0,
          dataInicio: dados.dataInicio,
          dataFim: null,
        };
      }
      return { ok: true, criado: chamadas.criacoes.length === 1, evento };
    },
    async registrarEnfeite(dados) {
      chamadas.registros.push(dados);
      const existente = participantes.find(p => p.idWhatsApp === dados.idWhatsApp);
      if (existente) {
        return { ok: true, criado: false, jaParticipava: true, participante: existente, evento };
      }
      const participante = {
        tipo: 'participante_natal',
        idGrupo: dados.idGrupo,
        idWhatsApp: dados.idWhatsApp,
        identidades: [dados.idWhatsApp, ...(dados.aliases || [])],
        nome: dados.nome,
        status: 'ativo',
        participouEm: new Date(),
      };
      participantes.push(participante);
      evento.totalEnfeites += 1;
      return { ok: true, criado: true, jaParticipava: false, participante, evento };
    },
    async listarEnfeites() {
      return participantes.slice();
    },
  };

  const natalRenderer = {
    async enviarArvore(sock, jid, dados, opcoes) {
      const dadosRenderizados = typeof opcoes?.resolverParticipantes === 'function'
        ? await opcoes.resolverParticipantes()
        : null;
      chamadas.arvores.push({ sock, jid, dados, dadosRenderizados, opcoes });
      return { key: { id: 'rendered' } };
    },
  };

  const sock = {
    async groupMetadata() {
      return { subject: 'Grupo de Natal' };
    },
    async sendMessage(jid, payload, options) {
      chamadas.mensagens.push({ jid, payload, options });
    },
  };

  const handler = criarHandlerNatal({
    natalService,
    natalRenderer,
    obterFotoPerfilFn: async (...args) => {
      chamadas.fotos.push(args);
      return obterFoto(...args);
    },
    resolverTelefoneFn: async id => ({
      resolvedJid: id,
      pnJid: id,
      lidJid: null,
    }),
    now: () => new Date('2026-12-25T12:00:00.000Z'),
    logger: { warn() {}, error() {} },
  });

  const msg = {
    key: { remoteJid: ID_GRUPO, participant: ID_USUARIO, id: 'MSG-1' },
    pushName: 'Felipe',
  };

  return { handler, sock, msg, chamadas, natalService, participantes };
}

test('!arvore cria o evento automaticamente e renderiza a árvore vazia', async () => {
  const cenario = criarCenario();

  const resultado = await cenario.handler.handleCommand(
    cenario.sock, cenario.msg, ID_GRUPO, ID_USUARIO, [], 'Felipe', 'arvore',
  );

  assert.equal(resultado, true);
  assert.equal(cenario.chamadas.criacoes.length, 1);
  assert.equal(cenario.chamadas.arvores.length, 1);
  assert.equal(cenario.chamadas.arvores[0].dados.grupoNome, 'Grupo de Natal');
  assert.equal(cenario.chamadas.arvores[0].dados.totalEnfeites, 0);
  assert.deepEqual(cenario.chamadas.arvores[0].dados.participantes, []);
  assert.deepEqual(cenario.chamadas.arvores[0].opcoes.caption.split('\n'), [
    '🎄 *ÁRVORE DE NATAL DO TICO*',
    '✨ Uma árvore colectiva, feita por todos nós!',
    'Cada participante deixa sua marca e ajuda a tornar este Natal ainda mais especial.',
    '',
    '🎅 *COMANDOS DO EVENTO*',
    '🌲 `!arvore` — Ver a árvore de Natal.',
    '✨ `!enfeite` — Adicionar seu enfeite.',
    '🎁 `!presente` — Resgatar seu presente.',
    '',
    '🎄 *Vamos encher nossa árvore de alegria!* ❤️',
  ]);
  assert.doesNotMatch(cenario.chamadas.arvores[0].opcoes.caption, /[┏┗┋]/u);
  assert.equal(cenario.chamadas.arvores[0].opcoes.quoted, cenario.msg);
});

test('!enfeite regista o participante, carrega a fotografia e actualiza a árvore', async () => {
  const cenario = criarCenario();
  const alias = '5565999999999@lid';

  const resultado = await cenario.handler.handleCommand(
    cenario.sock, cenario.msg, ID_GRUPO, ID_USUARIO, [alias], 'Felipe', 'enfeite',
  );

  assert.equal(resultado, true);
  assert.equal(cenario.chamadas.criacoes.length, 1);
  assert.equal(cenario.chamadas.registros.length, 1);
  assert.deepEqual(cenario.chamadas.registros[0].aliases, [alias]);
  assert.equal(cenario.chamadas.registros[0].nome, 'Felipe');
  assert.equal(cenario.participantes.length, 1);
  assert.equal(cenario.chamadas.arvores.length, 1);
  assert.equal(cenario.chamadas.arvores[0].dados.totalEnfeites, 1);
  const fotoPreparada = cenario.chamadas.arvores[0].dadosRenderizados.participantes[0].fotoBuffer;
  assert.ok(Buffer.isBuffer(fotoPreparada));
  assert.deepEqual(fotoPreparada.subarray(0, 3), Buffer.from([0xff, 0xd8, 0xff]));
  assert.ok(fotoPreparada.length <= MAX_FOTO_NATAL_BYTES);
  assert.deepEqual(cenario.chamadas.fotos[0][4], ['image', 'preview']);
  assert.match(cenario.chamadas.arvores[0].opcoes.caption, /adicionado à árvore/u);
});

test('participante sem fotografia continua na árvore com fallback de iniciais', async () => {
  const cenario = criarCenario({ obterFoto: async () => null });

  const resultado = await cenario.handler.handleEnfeite(
    cenario.sock, cenario.msg, ID_GRUPO, ID_USUARIO, [], 'Felipe',
  );

  assert.equal(resultado, true);
  assert.equal(cenario.chamadas.arvores[0].dados.participantes.length, 1);
  assert.equal(cenario.chamadas.arvores[0].dadosRenderizados.participantes[0].fotoBuffer, null);
});

test('participação repetida não cria um segundo enfeite', async () => {
  const cenario = criarCenario();
  await cenario.handler.handleEnfeite(cenario.sock, cenario.msg, ID_GRUPO, ID_USUARIO, [], 'Felipe');
  await cenario.handler.handleEnfeite(cenario.sock, cenario.msg, ID_GRUPO, ID_USUARIO, [], 'Felipe');

  assert.equal(cenario.participantes.length, 1);
  assert.equal(cenario.chamadas.registros.length, 2);
  assert.match(cenario.chamadas.arvores[1].opcoes.caption, /Já fazes parte/u);
});

test('comando fora de grupo é recusado sem criar evento ou renderizar imagem', async () => {
  const cenario = criarCenario();
  const jidPrivado = ID_USUARIO;

  const resultado = await cenario.handler.handleArvore(
    cenario.sock, cenario.msg, jidPrivado, ID_USUARIO,
  );

  assert.equal(resultado, false);
  assert.equal(cenario.chamadas.criacoes.length, 0);
  assert.equal(cenario.chamadas.arvores.length, 0);
  assert.equal(cenario.chamadas.mensagens.length, 1);
  assert.match(cenario.chamadas.mensagens[0].payload.text, /dentro dos grupos/u);
});


test('!presente fora do evento mantém o handler antigo de relacionamento', async () => {
  let fallbackChamado = 0;
  let resgateChamado = 0;
  const handler = criarHandlerNatal({
    natalService: { async obterEventoGrupo() { return null; } },
    natalRenderer: { async enviarArvore() { return null; } },
    presentesService: { async resgatarPresente() { resgateChamado += 1; return null; } },
    now: () => new Date('2026-12-25T12:00:00.000Z'),
    logger: { warn() {}, error() {} },
  });
  const sock = { async sendMessage() {} };

  await handler.handlePresente(
    sock, {}, ID_GRUPO, ID_USUARIO, [], 'Felipe', '!',
    async () => { fallbackChamado += 1; },
  );

  assert.equal(fallbackChamado, 1);
  assert.equal(resgateChamado, 0);
});

test('!presente informa quando não consegue consultar o evento e não executa fallback', async () => {
  let fallbackChamado = 0;
  let resgateChamado = 0;
  const mensagens = [];
  const handler = criarHandlerNatal({
    natalService: {
      async obterEventoGrupo() { throw new Error('database offline'); },
    },
    natalRenderer: { async enviarArvore() {} },
    presentesService: {
      async resgatarPresente() { resgateChamado += 1; },
    },
    logger: { warn() {}, error() {} },
  });
  const sock = {
    async sendMessage(jid, payload) { mensagens.push({ jid, payload }); },
  };

  const resultado = await handler.handlePresente(
    sock, {}, ID_GRUPO, ID_USUARIO, [], 'Felipe', '!',
    async () => { fallbackChamado += 1; },
  );

  assert.equal(resultado, false);
  assert.equal(fallbackChamado, 0);
  assert.equal(resgateChamado, 0);
  assert.equal(mensagens.length, 1);
  assert.match(mensagens[0].payload.text, /Não consegui verificar o evento de Natal/u);
  assert.match(mensagens[0].payload.text, /não foi resgatado/u);
});

test('!presente exige que a pessoa esteja na árvore antes do resgate', async () => {
  let resgateChamado = 0;
  const mensagens = [];
  const handler = criarHandlerNatal({
    natalService: {
      async obterEventoGrupo() {
        return { status: 'ativo', dataInicio: new Date('2026-12-25T10:00:00.000Z'), dataFim: null };
      },
      async obterEnfeite() { return null; },
    },
    natalRenderer: { async enviarArvore() { return null; } },
    presentesService: { async resgatarPresente() { resgateChamado += 1; return null; } },
    now: () => new Date('2026-12-25T12:00:00.000Z'),
    logger: { warn() {}, error() {} },
  });
  const sock = { async sendMessage(jid, payload) { mensagens.push({ jid, payload }); } };

  const resultado = await handler.handlePresente(sock, {}, ID_GRUPO, ID_USUARIO, [], 'Felipe', '!');

  assert.equal(resultado, false);
  assert.equal(resgateChamado, 0);
  assert.match(mensagens[0].payload.text, /!enfeite/u);
});

test('!presente entrega o prémio ao participante registado e confirma o inventário', async () => {
  const chamadas = [];
  const mensagens = [];
  const handler = criarHandlerNatal({
    natalService: {
      async obterEventoGrupo() {
        return { status: 'ativo', dataInicio: new Date('2026-12-25T10:00:00.000Z'), dataFim: null };
      },
      async obterEnfeite() {
        return {
          idWhatsApp: ID_USUARIO,
          identidades: [ID_USUARIO, '5565999999999@lid'],
          nome: 'Felipe',
        };
      },
    },
    natalRenderer: { async enviarArvore() { return null; } },
    presentesService: {
      async resgatarPresente(dados) {
        chamadas.push(dados);
        return {
          ok: true,
          jaResgatado: false,
          recompensa: { key: 'chocolate', nome: 'Chocolate', emoji: '🍫' },
        };
      },
    },
    now: () => new Date('2026-12-25T12:00:00.000Z'),
    logger: { warn() {}, error() {} },
  });
  const sock = { async sendMessage(jid, payload) { mensagens.push({ jid, payload }); } };

  const resultado = await handler.handlePresente(
    sock, {}, ID_GRUPO, ID_USUARIO, ['5565999999999@lid'], 'Felipe', '!',
  );

  assert.equal(resultado, true);
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].idGrupo, ID_GRUPO);
  assert.equal(chamadas[0].idWhatsApp, ID_USUARIO);
  assert.deepEqual(chamadas[0].aliases, [ID_USUARIO, '5565999999999@lid']);
  assert.match(mensagens[0].payload.text, /Chocolate/u);
  assert.match(mensagens[0].payload.text, /adicionado ao teu inventário/u);
});


test('gestão do período por !arvore exige administrador e persiste datas com fuso', async () => {
  const chamadas = [];
  const mensagens = [];
  const natalService = {
    async obterEventoGrupo() { return null; },
    async atualizarPeriodoEventoGrupo(dados) {
      chamadas.push(dados);
      return {
        ok: true,
        criado: true,
        evento: {
          status: 'ativo',
          dataInicio: dados.dataInicio,
          dataFim: dados.dataFim,
          totalEnfeites: 0,
        },
      };
    },
  };
  const handler = criarHandlerNatal({
    natalService,
    natalRenderer: { async enviarArvore() {} },
    presentesService: { async resgatarPresente() {} },
    now: () => new Date('2026-12-25T12:00:00.000Z'),
    logger: { warn() {}, error() {} },
  });
  const sock = { async sendMessage(jid, payload) { mensagens.push({ jid, payload }); } };
  const inicio = '2026-12-25T09:00:00-03:00';
  const fim = '2026-12-26T00:00:00-03:00';

  const semPermissao = await handler.handleCommand(
    sock, {}, ID_GRUPO, ID_USUARIO, [], 'Felipe', 'arvore',
    'periodo ' + inicio + ' ' + fim, false,
  );
  assert.equal(semPermissao, false);
  assert.equal(chamadas.length, 0);
  assert.match(mensagens[0].payload.text, /Apenas administradores/u);

  const resultado = await handler.handleCommand(
    sock, {}, ID_GRUPO, ID_USUARIO, [], 'Felipe', 'arvore',
    'periodo ' + inicio + ' ' + fim, true,
  );
  assert.equal(resultado, true);
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].idGrupo, ID_GRUPO);
  assert.equal(chamadas[0].dataInicio.toISOString(), '2026-12-25T12:00:00.000Z');
  assert.equal(chamadas[0].dataFim.toISOString(), '2026-12-26T03:00:00.000Z');
  assert.match(mensagens[1].payload.text, /PERÍODO DA ÁRVORE ACTUALIZADO/u);
  assert.match(mensagens[1].payload.text, /UTC/u);
});

test('ajuda administrativa respeita todos os tipos de prefixo aceites pelo Tico', async () => {
  const mensagens = [];
  const handler = criarHandlerNatal({
    natalService: {
      async obterEventoGrupo() { return null; },
      async atualizarPeriodoEventoGrupo() { return { ok: true }; },
    },
    natalRenderer: { async enviarArvore() {} },
    presentesService: { async resgatarPresente() {} },
    logger: { warn() {}, error() {} },
  });
  const sock = { async sendMessage(jid, payload) { mensagens.push(payload); } };

  for (const prefixo of ['!', '#', '$', '?', '7', '🎄']) {
    const resultado = await handler.handleCommand(
      sock, {}, ID_GRUPO, ID_USUARIO, [], 'Felipe', 'arvore',
      'periodo', true, prefixo,
    );

    assert.equal(resultado, false);
    const mensagem = mensagens.at(-1).text;
    assert.ok(mensagem.includes(prefixo + 'arvore periodo <início ISO> <fim ISO>'));
    assert.ok(mensagem.includes(prefixo + 'arvore periodo 2027-01-01'));
    if (prefixo !== '!') assert.doesNotMatch(mensagem, /!arvore/u);
  }
});

test('!arvore periodo rejeita data sem fuso e não altera o evento', async () => {
  let atualizacoes = 0;
  const mensagens = [];
  const handler = criarHandlerNatal({
    natalService: {
      async obterEventoGrupo() { return null; },
      async atualizarPeriodoEventoGrupo() { atualizacoes += 1; return { ok: true }; },
    },
    natalRenderer: { async enviarArvore() {} },
    presentesService: { async resgatarPresente() {} },
    logger: { warn() {}, error() {} },
  });
  const sock = { async sendMessage(jid, payload) { mensagens.push(payload); } };

  const resultado = await handler.handleCommand(
    sock, {}, ID_GRUPO, ID_USUARIO, [], 'Felipe', 'arvore',
    'periodo 2026-12-25T09:00 2026-12-26T00:00', true,
  );

  assert.equal(resultado, false);
  assert.equal(atualizacoes, 0);
  assert.match(mensagens[0].text, /Data inválida/u);
});

test('!arvore encerrar fecha o evento e apresenta a árvore definitiva', async () => {
  const mensagens = [];
  const imagens = [];
  let evento = {
    status: 'ativo',
    dataInicio: new Date('2026-12-25T10:00:00.000Z'),
    dataFim: null,
    totalEnfeites: 2,
  };
  const natalService = {
    async obterEventoGrupo() { return evento; },
    async encerrarEventoGrupo() {
      evento = {
        ...evento,
        status: 'encerrado',
        motivoEncerramento: 'manual',
        totalEnfeitesFinal: 2,
        encerradoEm: new Date('2026-12-25T12:00:00.000Z'),
      };
      return { ok: true, encerrado: true, evento };
    },
    async listarEnfeites() {
      return [
        { idWhatsApp: ID_USUARIO, nome: 'Felipe' },
        { idWhatsApp: '5565888888888@s.whatsapp.net', nome: 'Ana' },
      ];
    },
  };
  const natalRenderer = {
    async enviarArvore(sock, jid, dados, opcoes) {
      const renderizados = await opcoes.resolverParticipantes();
      imagens.push({ dados, renderizados, caption: opcoes.caption });
    },
  };
  const handler = criarHandlerNatal({
    natalService,
    natalRenderer,
    presentesService: { async resgatarPresente() {} },
    obterFotoPerfilFn: async () => null,
    resolverTelefoneFn: async id => ({ resolvedJid: id }),
    now: () => new Date('2026-12-25T12:00:00.000Z'),
    logger: { warn() {}, error() {} },
  });
  const sock = {
    async groupMetadata() { return { subject: 'Grupo de Natal' }; },
    async sendMessage(jid, payload) { mensagens.push(payload); },
  };

  const resultado = await handler.handleCommand(
    sock, {}, ID_GRUPO, ID_USUARIO, [], 'Felipe', 'arvore', 'encerrar', true,
  );

  assert.equal(resultado, true);
  assert.equal(evento.status, 'encerrado');
  assert.equal(imagens.length, 1);
  assert.equal(imagens[0].renderizados.participantes.length, 2);
  assert.match(imagens[0].caption, /ÁRVORE DE NATAL FINALIZADA/u);
  assert.match(imagens[0].caption, /2 pessoa/u);
});


test('parser de datas exige calendário e fuso ISO 8601 válidos', () => {
  assert.equal(
    parsearDataIsoComFuso('2026-12-25T09:00:00-03:00').toISOString(),
    '2026-12-25T12:00:00.000Z',
  );
  assert.equal(parsearDataIsoComFuso('2028-02-29T09:00Z').toISOString(), '2028-02-29T09:00:00.000Z');
  assert.equal(parsearDataIsoComFuso('2026-02-29T09:00Z'), null);
  assert.equal(parsearDataIsoComFuso('2026-02-31T09:00Z'), null);
  assert.equal(parsearDataIsoComFuso('2026-12-25T09:00'), null);
  assert.equal(parsearDataIsoComFuso('2026-12-25T24:00Z'), null);
  assert.equal(parsearDataIsoComFuso('2026-12-25T09:60Z'), null);
  assert.equal(parsearDataIsoComFuso('2026-12-25T09:00+14:30'), null);
  assert.equal(parsearDataIsoComFuso('2026-12-25T09:00+15:00'), null);
});


test('processa anúncios automáticos, envia a árvore final e confirma o aviso', async () => {
  const evento = {
    tipo: 'evento_natal',
    idGrupo: ID_GRUPO,
    status: 'encerrado',
    motivoEncerramento: 'prazo',
    dataInicio: new Date('2026-12-25T10:00:00.000Z'),
    dataFim: new Date('2026-12-25T11:00:00.000Z'),
    encerradoEm: new Date('2026-12-25T11:00:00.000Z'),
    totalEnfeites: 2,
    totalEnfeitesFinal: 2,
  };
  const participantes = [
    { idWhatsApp: ID_USUARIO, nome: 'Felipe' },
    { idWhatsApp: '5565888888888@s.whatsapp.net', nome: 'Ana' },
  ];
  const imagens = [];
  let pendentes = [evento];
  let marcacoes = 0;
  const natalService = {
    async encerrarEventosVencidos() { return { encontrados: 0, encerrados: 0 }; },
    async listarAnunciosEncerramentoPendentes() { return pendentes.slice(); },
    async obterEventoGrupo() { return evento; },
    async listarEnfeites() { return participantes; },
    async marcarAnuncioEncerramentoEnviado() {
      marcacoes += 1;
      pendentes = [];
      return { ok: true, marcado: true };
    },
  };
  const natalRenderer = {
    async enviarArvore(sock, jid, dados, opcoes) {
      const renderizados = await opcoes.resolverParticipantes();
      imagens.push({ jid, dados, renderizados, caption: opcoes.caption });
      return { key: { id: 'final-tree' } };
    },
  };
  const handler = criarHandlerNatal({
    natalService,
    natalRenderer,
    presentesService: { async resgatarPresente() {} },
    obterFotoPerfilFn: async () => null,
    resolverTelefoneFn: async id => ({ resolvedJid: id }),
    now: () => new Date('2026-12-25T12:00:00.000Z'),
    logger: { warn() {}, error() {} },
  });
  const sock = {
    async groupMetadata() { return { subject: 'Grupo de Natal' }; },
    async sendMessage() {},
  };

  const resultado = await handler.processarAnunciosEncerramentoPendentes(sock);

  assert.deepEqual(resultado, {
    encontrados: 1,
    encerrados: 0,
    enviados: 1,
    falhas: 0,
  });
  assert.equal(imagens.length, 1);
  assert.equal(imagens[0].jid, ID_GRUPO);
  assert.equal(imagens[0].renderizados.participantes.length, 2);
  assert.match(imagens[0].caption, /ÁRVORE DE NATAL FOI FINALIZADA/u);
  assert.match(imagens[0].caption, /2 pessoa/u);
  assert.equal(marcacoes, 1);
  assert.deepEqual(pendentes, []);
});

test('falha ao enviar anúncio mantém evento pendente para nova tentativa', async () => {
  const evento = {
    tipo: 'evento_natal',
    idGrupo: ID_GRUPO,
    status: 'encerrado',
    motivoEncerramento: 'prazo',
    dataInicio: new Date('2026-12-25T10:00:00.000Z'),
    dataFim: new Date('2026-12-25T11:00:00.000Z'),
    totalEnfeites: 0,
    totalEnfeitesFinal: 0,
  };
  let marcacoes = 0;
  const handler = criarHandlerNatal({
    natalService: {
      async encerrarEventosVencidos() { return { encontrados: 0, encerrados: 0 }; },
      async listarAnunciosEncerramentoPendentes() { return [evento]; },
      async obterEventoGrupo() { return evento; },
      async listarEnfeites() { return []; },
      async marcarAnuncioEncerramentoEnviado() { marcacoes += 1; return { ok: true }; },
    },
    natalRenderer: { async enviarArvore() { throw new Error('WhatsApp indisponível'); } },
    presentesService: { async resgatarPresente() {} },
    logger: { warn() {}, error() {} },
  });
  const sock = {
    async groupMetadata() { return { subject: 'Grupo de Natal' }; },
    async sendMessage() {},
  };

  const resultado = await handler.processarAnunciosEncerramentoPendentes(sock);

  assert.equal(resultado.encontrados, 1);
  assert.equal(resultado.enviados, 0);
  assert.equal(resultado.falhas, 1);
  assert.equal(marcacoes, 0);
});


test('compacta fotografias grandes para o tamanho de avatar e faz caber 30 no limite colectivo', async () => {
  const largura = 256;
  const altura = 256;
  const canais = 3;
  const pixels = Buffer.alloc(largura * altura * canais);
  for (let indice = 0; indice < pixels.length; indice += 1) {
    pixels[indice] = (indice * 73 + Math.floor(indice / 11) * 29 + 17) % 256;
  }
  const fotoOriginal = await sharp(pixels, {
    raw: { width: largura, height: altura, channels: canais },
  }).png({ compressionLevel: 0 }).toBuffer();

  assert.ok(fotoOriginal.length > 40 * 1024, 'a amostra deve ultrapassar o antigo limite por foto');
  assert.ok(fotoOriginal.length <= 320 * 1024, 'a amostra deve respeitar o limite de obtenção');

  const compactada = await compactarFotoNatal(fotoOriginal);
  assert.ok(Buffer.isBuffer(compactada));
  assert.deepEqual(compactada.subarray(0, 3), Buffer.from([0xff, 0xd8, 0xff]));
  assert.ok(compactada.length <= MAX_FOTO_NATAL_BYTES);

  const participantes = Array.from({ length: MAX_PARTICIPANTES_VISIVEIS }, (_, indice) => ({
    nome: 'Pessoa ' + (indice + 1),
    fotoBuffer: compactada,
  }));
  const preparados = prepararParticipantes(participantes);
  const fotosIncluidas = preparados.filter(participante => participante.fotoDataUrl);
  const totalBytes = fotosIncluidas.reduce(
    (total, participante) => total + Buffer.from(participante.fotoDataUrl.split(',')[1], 'base64').length,
    0,
  );

  assert.equal(fotosIncluidas.length, MAX_PARTICIPANTES_VISIVEIS);
  assert.ok(totalBytes <= MAX_TOTAL_FOTOS_BYTES);
});

test('descarta uma fotografia inválida sem impedir o participante de aparecer com iniciais', async () => {
  assert.equal(await compactarFotoNatal(Buffer.from('isto não é uma imagem válida')), null);
  assert.equal(await compactarFotoNatal(Buffer.alloc(0)), null);
});
