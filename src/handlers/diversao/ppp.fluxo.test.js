'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const shared = require('./ppp.shared');
const PPPPerfil = shared.PPPPerfil;
const PPPAcao = shared.PPPAcao;
const PPPMatch = shared.PPPMatch;
const { handleCommand } = require('./ppp');

function substituir(t, objeto, chave, valor) {
  const original = objeto[chave];
  objeto[chave] = valor;
  t.after(() => { objeto[chave] = original; });
}

function criarPerfil(userJid, nome, codigo) {
  return {
    grupoId: '120363000000000000@g.us',
    userJid,
    identificadores: [userJid],
    codigo,
    nome,
    idade: 24,
    faixaEtaria: '18+',
    fotoTipo: 'none',
    bio: '',
    bloqueados: [],
    ativo: true,
  };
}

function criarSocket() {
  const enviados = [];
  return {
    enviados,
    sock: {
      sendMessage: async (jid, payload) => {
        enviados.push({ jid, payload });
      },
      groupMetadata: async () => ({
        participants: [
          { id: '5511999999999@s.whatsapp.net' },
          { id: '5511888888888@s.whatsapp.net' },
        ],
      }),
    },
  };
}

test('/ppp publica o perfil directamente no grupo', async t => {
  const autor = criarPerfil('5511999999999@s.whatsapp.net', 'Alex', 'AAAAAAAA');
  const alvo = criarPerfil('5511888888888@s.whatsapp.net', 'Sam', 'BBBBBBBB');

  substituir(t, PPPPerfil, 'findOne', async query => (
    query.grupoId ? autor : query.codigo === alvo.codigo ? alvo : null
  ));
  substituir(t, PPPPerfil, 'find', () => ({ lean: async () => [alvo] }));
  substituir(t, PPPAcao, 'find', () => ({
    select: () => ({ lean: async () => [] }),
  }));

  const { sock, enviados } = criarSocket();
  const msg = { key: { remoteJid: autor.grupoId, participant: autor.userJid } };
  const handled = await handleCommand(
    sock, msg, autor.grupoId, autor.userJid, [autor.userJid],
    autor.nome, '/ppp', () => '/'
  );

  assert.equal(handled, true);
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].jid, autor.grupoId);
  assert.match(enviados[0].payload.text, /Sam/);
  assert.match(enviados[0].payload.text, /pego BBBBBBBB/i);
  assert.match(enviados[0].payload.text, /penso BBBBBBBB/i);
  assert.match(enviados[0].payload.text, /passo BBBBBBBB/i);
});

test('quando há Match, o Tico avisa apenas no grupo e não envia alerta privado', async t => {
  const autor = criarPerfil('5511999999999@s.whatsapp.net', 'Alex', 'AAAAAAAA');
  const alvo = criarPerfil('5511888888888@s.whatsapp.net', 'Sam', 'BBBBBBBB');

  substituir(t, PPPPerfil, 'findOne', async query => (
    query.codigo ? alvo : autor
  ));
  let consultasAcao = 0;
  substituir(t, PPPAcao, 'findOne', () => ({
    lean: async () => (++consultasAcao === 1 ? null : { escolha: 'pega' }),
  }));
  substituir(t, PPPAcao, 'create', async () => ({}));
  substituir(t, PPPMatch, 'findOne', () => ({ lean: async () => null }));
  substituir(t, PPPMatch, 'findOneAndUpdate', async () => ({ chave: 'match-teste' }));

  const { sock, enviados } = criarSocket();
  const msg = { key: { remoteJid: autor.grupoId, participant: autor.userJid } };
  const handled = await handleCommand(
    sock, msg, autor.grupoId, autor.userJid, [autor.userJid],
    autor.nome, '!pego BBBBBBBB', () => '!'
  );

  assert.equal(handled, true);
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].jid, autor.grupoId);
  assert.match(enviados[0].payload.text, /MATCH CONFIRMADO/);
  assert.match(enviados[0].payload.text, /!matchs/);
  assert.doesNotMatch(enviados[0].payload.text, /Alex|Sam|AAAAAAAA|BBBBBBBB|5511999999999|5511888888888/);
});
test('/matchs no privado revela a identidade do Match apenas para o participante', async t => {
  const autor = criarPerfil('5511999999999@s.whatsapp.net', 'Alex', 'AAAAAAAA');
  const alvo = criarPerfil('5511888888888@s.whatsapp.net', 'Sam', 'BBBBBBBB');
  const match = {
    participanteA: autor.userJid,
    participanteB: alvo.userJid,
    codigoA: autor.codigo,
    codigoB: alvo.codigo,
    ativo: true,
  };

  substituir(t, PPPPerfil, 'find', query => ({
    lean: async () => query.codigo ? [alvo] : [autor],
  }));
  substituir(t, PPPMatch, 'find', () => ({
    sort: () => ({
      limit: () => ({ lean: async () => [match] }),
    }),
  }));

  const { sock, enviados } = criarSocket();
  const handled = await handleCommand(
    sock, { key: { remoteJid: autor.userJid } },
    autor.userJid, autor.userJid, [autor.userJid],
    autor.nome, '/matchs', () => '!'
  );

  assert.equal(handled, true);
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].jid, autor.userJid);
  assert.match(enviados[0].payload.text, /SEUS MATCHES PPP/);
  assert.match(enviados[0].payload.text, /Sam/);
});