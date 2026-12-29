'use strict';
require('../../helpers/group-moderation-store').install();

const assert = require('node:assert/strict');
const { assertTituloCabecalhoContem } = require('../../helpers/cabecalho-cartao');
const test = require('node:test');
const FigurinhaBanida = require('../../../src/models/FigurinhaBanida');
const GrupoConfig = require('../../../src/models/GrupoConfig');
const {
  normalizarHashFigurinha,
  isFigurinhaBanida,
  moderarFigurinhaBanida,
  extrairFigurinhaRespondida,
  handleFigBanir,
  handleFigDesbanir,
  handleFigBanidas,
} = require('../../../src/handlers/grupo/figurinha-banidas');
const { extractInteractiveCommand } = require('../../../src/handlers/utilidade/play-interactive');
const { invalidateGrupoConfigCache } = require('../../../src/services/tico-router/group-config-cache');

const GRUPO_A = '120363111111111111@g.us';
const GRUPO_B = '120363222222222222@g.us';
const ADMIN = '5511888888888@s.whatsapp.net';
const MODERADOR = '5511999999999@s.whatsapp.net';
const HASH = Buffer.alloc(32, 7);
const HASH_HEX = HASH.toString('hex');

function mockarModelo() {
  const armazenamento = new Map();
  const originais = {
    updateOne: FigurinhaBanida.updateOne,
    findOne: FigurinhaBanida.findOne,
    deleteOne: FigurinhaBanida.deleteOne,
    countDocuments: FigurinhaBanida.countDocuments,
    find: FigurinhaBanida.find,
    exists: FigurinhaBanida.exists,
    configFindOne: GrupoConfig.findOne,
  };
  const chave = (grupo, hash) => grupo + ':' + hash;
  const configuracoes = new Map();

  GrupoConfig.findOne = filtro => ({
    select() { return this; },
    lean: async () => configuracoes.get(filtro.idGrupo) || null,
  });

  FigurinhaBanida.updateOne = async (filtro, actualizacao) => {
    const id = chave(filtro.idGrupo, filtro.hash);
    if (armazenamento.has(id)) return { upsertedCount: 0 };
    armazenamento.set(id, {
      ...actualizacao.$setOnInsert,
      _id: 'mock-' + armazenamento.size,
      createdAt: new Date('2026-12-10T12:00:00.000Z'),
    });
    return { upsertedCount: 1 };
  };
  FigurinhaBanida.findOne = filtro => ({
    lean: async () => {
      if (filtro.hash) return armazenamento.get(chave(filtro.idGrupo, filtro.hash)) || null;
      return [...armazenamento.values()].find(item =>
        item.idGrupo === filtro.idGrupo && item.codigo === filtro.codigo
      ) || null;
    },
  });
  FigurinhaBanida.deleteOne = async filtro => {
    const item = [...armazenamento.entries()].find(([, valor]) =>
      valor.idGrupo === filtro.idGrupo && valor._id === filtro._id
    );
    if (!item) return { deletedCount: 0 };
    armazenamento.delete(item[0]);
    return { deletedCount: 1 };
  };
  FigurinhaBanida.countDocuments = async filtro =>
    [...armazenamento.values()].filter(item => item.idGrupo === filtro.idGrupo).length;
  FigurinhaBanida.exists = async filtro =>
    [...armazenamento.values()].some(item =>
      item.idGrupo === filtro.idGrupo && item.hash === filtro.hash
    );
  FigurinhaBanida.find = filtro => {
    let inicio = 0;
    let limite = 8;
    return {
      sort() { return this; },
      skip(valor) { inicio = valor; return this; },
      limit(valor) { limite = valor; return this; },
      lean: async () => [...armazenamento.values()]
        .filter(item => item.idGrupo === filtro.idGrupo)
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(inicio, inicio + limite),
    };
  };

  return {
    armazenamento,
    configuracoes,
    restaurar() {
      Object.assign(FigurinhaBanida, {
        updateOne: originais.updateOne,
        findOne: originais.findOne,
        deleteOne: originais.deleteOne,
        countDocuments: originais.countDocuments,
        find: originais.find,
        exists: originais.exists,
      });
      GrupoConfig.findOne = originais.configFindOne;
    },
  };
}

function criarContexto(grupo = GRUPO_A, hash = HASH, { remetente = ADMIN, admin = true } = {}) {
  const sticker = { fileSha256: hash };
  const quotedMessage = { stickerMessage: sticker };
  const content = {
    extendedTextMessage: {
      text: '/rmfig',
      contextInfo: { quotedMessage },
    },
  };
  const msg = {
    key: { remoteJid: grupo, participant: remetente, id: 'cmd-' + grupo },
    message: content,
    pushName: 'Participante de teste',
  };
  const respostas = [];
  const relays = [];
  const sock = {
    user: { id: '5511777777777@s.whatsapp.net' },
    async groupMetadata() {
      return {
        participants: [{
          id: remetente,
          ...(admin ? { admin: 'admin' } : {}),
        }],
      };
    },
    async sendMessage(jid, payload, options) {
      respostas.push({ jid, payload, options });
    },
    async relayMessage(jid, message, options) {
      relays.push({ jid, message, options });
    },
  };
  global._groupMetadataCache?.delete(grupo);
  return { msg, content, sock, respostas, relays, sticker };
}

test('normaliza SHA-256 binário, Base64 e hexadecimal', () => {
  assert.equal(normalizarHashFigurinha(HASH), HASH_HEX);
  assert.equal(normalizarHashFigurinha(HASH.toString('base64')), HASH_HEX);
  assert.equal(normalizarHashFigurinha(HASH_HEX.toUpperCase()), HASH_HEX);
  assert.equal(normalizarHashFigurinha(Buffer.alloc(12, 1)), null);
  assert.equal(normalizarHashFigurinha('hash inválido'), null);
});

test('extrai a figurinha respondida, inclusive em mensagem temporária', () => {
  const quotedMessage = {
    ephemeralMessage: { message: { stickerMessage: { fileSha256: HASH } } },
  };
  const content = { extendedTextMessage: { contextInfo: { quotedMessage } } };
  assert.equal(extrairFigurinhaRespondida(content, { message: content }).hash, HASH_HEX);
  assert.equal(extrairFigurinhaRespondida({}, {}), null);
});

test('figurinhas não banidas são permitidas por padrão', async t => {
  const banco = mockarModelo();
  t.after(banco.restaurar);
  assert.equal(await isFigurinhaBanida(GRUPO_A, HASH), false);
  const h = criarContexto();
  const tratada = await moderarFigurinhaBanida(h.sock, {
    key: { remoteJid: GRUPO_A, id: 'sticker-1' },
  }, { stickerMessage: { fileSha256: HASH } }, GRUPO_A);
  assert.equal(tratada, false);
  assert.equal(h.respostas.length, 0);
});

test('com /fig off, figurinhas da lista deixam de ser removidas e continuam registadas', async t => {
  const banco = mockarModelo();
  t.after(banco.restaurar);
  const h = criarContexto();
  await handleFigBanir(h.sock, h.msg, h.content, GRUPO_A, '/');
  banco.configuracoes.set(GRUPO_A, { figurinhaBanidaAtiva: false });

  const msg = { key: { remoteJid: GRUPO_A, id: 'sticker-while-off' } };
  const antes = h.respostas.length;
  const tratada = await moderarFigurinhaBanida(
    h.sock, msg, { stickerMessage: { fileSha256: HASH } }, GRUPO_A,
  );

  assert.equal(tratada, false);
  assert.equal(banco.armazenamento.size, 1);
  assert.equal(h.respostas.slice(antes).some(item => item.payload.delete === msg.key), false);
});

test('banimento é isolado por grupo e só bloqueia o hash escolhido', async t => {
  const banco = mockarModelo();
  t.after(banco.restaurar);
  const a = criarContexto(GRUPO_A);
  await handleFigBanir(a.sock, a.msg, a.content, GRUPO_A, '/');
  assert.equal(await isFigurinhaBanida(GRUPO_A, HASH), true);
  assert.equal(await isFigurinhaBanida(GRUPO_B, HASH), false);
  assert.equal(await isFigurinhaBanida(GRUPO_A, Buffer.alloc(32, 8)), false);
  assert.match(a.respostas.at(-1).payload.text, /FIGURINHA BANIDA/);
});

test('não duplica uma figurinha já banida no mesmo grupo', async t => {
  const banco = mockarModelo();
  t.after(banco.restaurar);
  const h = criarContexto();
  await handleFigBanir(h.sock, h.msg, h.content, GRUPO_A, '/');
  await handleFigBanir(h.sock, h.msg, h.content, GRUPO_A, '/');
  assert.equal(banco.armazenamento.size, 1);
  assert.match(h.respostas.at(-1).payload.text, /JÁ BANIDA/);
});

test('remove automaticamente apenas a figurinha banida no grupo correspondente', async t => {
  const banco = mockarModelo();
  t.after(banco.restaurar);
  const h = criarContexto();
  await handleFigBanir(h.sock, h.msg, h.content, GRUPO_A, '/');

  const msg = { key: { remoteJid: GRUPO_A, id: 'incoming-sticker' } };
  const respostasAntes = h.respostas.length;
  assert.equal(
    await moderarFigurinhaBanida(h.sock, msg, { stickerMessage: { fileSha256: HASH } }, GRUPO_A),
    true,
  );
  assert.ok(h.respostas.some(item => item.payload.delete === msg.key));
  assert.equal(h.respostas.slice(respostasAntes).filter(item => item.payload?.text).length, 0);

  assert.equal(
    await moderarFigurinhaBanida(h.sock, msg, { stickerMessage: { fileSha256: HASH } }, GRUPO_B),
    false,
  );
});

test('desbanir por resposta permite novamente a figurinha', async t => {
  const banco = mockarModelo();
  t.after(banco.restaurar);
  const h = criarContexto();
  await handleFigBanir(h.sock, h.msg, h.content, GRUPO_A, '/');
  await handleFigDesbanir(h.sock, h.msg, h.content, GRUPO_A, '', '/');
  assert.equal(await isFigurinhaBanida(GRUPO_A, HASH), false);
  assert.match(h.respostas.at(-1).payload.text, /FIGURINHA DESBANIDA/);
});

test('cabeçalho de /permfig usa ornamento compacto sem alterar /rmfig', async t => {
  const banco = mockarModelo();
  t.after(banco.restaurar);
  const desbanir = criarContexto();
  const contentSemCitacao = { extendedTextMessage: { text: '/permfig' } };
  desbanir.msg.message = contentSemCitacao;
  await handleFigDesbanir(desbanir.sock, desbanir.msg, contentSemCitacao, GRUPO_A, '', '/');
  const cabecalhoDesbanir = desbanir.respostas.at(-1).payload.text.split('\n')[0];
  assert.match(cabecalhoDesbanir, /⋆｡𖦹°⭒✦⭒°𖦹｡⋆/u);
  assert.equal((cabecalhoDesbanir.match(/┉/gu) || []).length, 2);

  const banir = criarContexto();
  await handleFigBanir(banir.sock, banir.msg, banir.content, GRUPO_A, '/');
  const cabecalhoBanir = banir.respostas.at(-1).payload.text.split('\n')[0];
  assert.match(cabecalhoBanir, /⋆｡𖦹°⭒✦⭒°𖦹｡⋆/u);
  assert.ok(cabecalhoDesbanir.length < cabecalhoBanir.length);
});

test('desbanir também aceita código curto sem afectar outros grupos', async t => {
  const banco = mockarModelo();
  t.after(banco.restaurar);
  const a = criarContexto(GRUPO_A);
  const b = criarContexto(GRUPO_B);
  await handleFigBanir(a.sock, a.msg, a.content, GRUPO_A, '/');
  await handleFigBanir(b.sock, b.msg, b.content, GRUPO_B, '/');
  const registro = [...banco.armazenamento.values()].find(item => item.idGrupo === GRUPO_A);
  await handleFigDesbanir(a.sock, a.msg, {}, GRUPO_A, registro.codigo, '/');
  assert.equal(await isFigurinhaBanida(GRUPO_A, HASH), false);
  assert.equal(await isFigurinhaBanida(GRUPO_B, HASH), true);
});

test('lista interactiva oferece desbanimento e não expõe hashes', async t => {
  const banco = mockarModelo();
  t.after(banco.restaurar);
  const h = criarContexto();
  await handleFigBanir(h.sock, h.msg, h.content, GRUPO_A, '/');
  await handleFigBanidas(h.sock, h.msg, GRUPO_A, '', '/', 'interativo');

  const interactive = h.respostas.at(-1).payload.interactive;
  const row = interactive.nativeFlow.buttons[0].sections[0].rows[0];
  const registro = [...banco.armazenamento.values()][0];
  assert.equal(row.id, 'tico:figban:desbanir:' + registro.codigo);
  assert.doesNotMatch(JSON.stringify(interactive), new RegExp(HASH_HEX));
  assertTituloCabecalhoContem(interactive.body, /FIGURINHAS BANIDAS/u);
});

test('respostas interactivas convertem-se nos comandos da lista de bloqueio', () => {
  const resposta = id => ({
    interactiveResponseMessage: {
      nativeFlowResponseMessage: { paramsJson: JSON.stringify({ id }) },
    },
  });
  assert.equal(extractInteractiveCommand(resposta('tico:figban:desbanir:deadbeef')), '/permfig deadbeef');
  assert.equal(extractInteractiveCommand(resposta('tico:figban:pagina:2')), '/figbanidas 2');
  assert.equal(extractInteractiveCommand(resposta('tico:figban:desbanir:inválido')), '');
});

test('moderador Tico pode bloquear, consultar e desbloquear figurinhas banidas', async t => {
  const banco = mockarModelo();
  t.after(() => {
    banco.restaurar();
    invalidateGrupoConfigCache(GRUPO_A);
  });
  banco.configuracoes.set(GRUPO_A, {
    idGrupo: GRUPO_A,
    moderadores: [MODERADOR],
  });
  invalidateGrupoConfigCache(GRUPO_A);

  const h = criarContexto(GRUPO_A, HASH, { remetente: MODERADOR, admin: false });
  await handleFigBanir(h.sock, h.msg, h.content, GRUPO_A, '/');

  assert.equal(await isFigurinhaBanida(GRUPO_A, HASH), true);
  const registro = [...banco.armazenamento.values()][0];
  assert.ok(registro);

  await handleFigBanidas(h.sock, h.msg, GRUPO_A, '', '/', 'interativo');
  assert.ok(h.respostas.at(-1)?.payload?.interactive?.nativeFlow, 'o moderador deve poder consultar a lista interactiva');

  await handleFigDesbanir(h.sock, h.msg, {}, GRUPO_A, registro.codigo, '/');
  assert.equal(await isFigurinhaBanida(GRUPO_A, HASH), false);
  assert.match(h.respostas.at(-1).payload.text, /FIGURINHA DESBANIDA/u);
});

test('membro sem cargo de moderador continua sem acesso à gestão de figurinhas banidas', async t => {
  const banco = mockarModelo();
  t.after(() => {
    banco.restaurar();
    invalidateGrupoConfigCache(GRUPO_A);
  });
  banco.configuracoes.set(GRUPO_A, { idGrupo: GRUPO_A, moderadores: [] });
  invalidateGrupoConfigCache(GRUPO_A);

  const h = criarContexto(GRUPO_A, HASH, { remetente: MODERADOR, admin: false });
  await handleFigBanir(h.sock, h.msg, h.content, GRUPO_A, '/');

  assert.equal(await isFigurinhaBanida(GRUPO_A, HASH), false);
  assert.match(h.respostas.at(-1).payload.text, /ACESSO NÃO AUTORIZADO/u);
});

test('modelo exige grupo, hash, código e administrador válidos', () => {
  const valido = new FigurinhaBanida({
    idGrupo: GRUPO_A, hash: HASH_HEX, codigo: 'a1b2c3d4', banidoPor: ADMIN,
  });
  assert.equal(valido.validateSync(), undefined);
  const invalido = new FigurinhaBanida({
    idGrupo: ADMIN, hash: 'hash-inválido', codigo: 'curto', banidoPor: ADMIN,
  });
  const erro = invalido.validateSync();
  assert.ok(erro?.errors?.idGrupo);
  assert.ok(erro?.errors?.hash);
  assert.ok(erro?.errors?.codigo);
});

test('índices únicos usam sempre o identificador do grupo', () => {
  const indices = FigurinhaBanida.schema.indexes().map(([fields]) => fields);
  assert.ok(indices.some(fields => fields.idGrupo === 1 && fields.hash === 1));
  assert.ok(indices.some(fields => fields.idGrupo === 1 && fields.codigo === 1));
  assert.equal(indices.some(fields => fields.hash === 1 && Object.keys(fields).length === 1), false);
});
