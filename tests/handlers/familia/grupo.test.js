'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  criarContextoParticipantesGrupo,
} = require('../../../src/handlers/familia/grupo');

const GRUPO = '120363000000000101@g.us';
const PN_A = '5511999999991@s.whatsapp.net';
const LID_A = '123456789012345@lid';
const PN_B = '5511999999992@s.whatsapp.net';

function criarDependencias({
  participantes = [],
  aliases = {},
  metadata = null,
} = {}) {
  const chamadas = {
    metadata: [],
    aliases: [],
  };

  return {
    chamadas,
    getGroupMetadataCached: async (sock, idGrupo, forceRefresh) => {
      chamadas.metadata.push({ sock, idGrupo, forceRefresh });
      return metadata || { participants: participantes };
    },
    getParticipantJids: participante => participante.identidades || [],
    normalizarJidUsuario: valor =>
      typeof valor === 'string' && /@(s\.whatsapp\.net|lid)$/u.test(valor)
        ? valor.trim().toLowerCase()
        : null,
    resolveIdentityAliases: async (jids, options) => {
      chamadas.aliases.push({ jids, options });
      const principal = jids[0];
      return aliases[principal] || jids;
    },
  };
}

test('o contexto resolve um LID para a menção PN confirmada na metadata actual', async () => {
  const sock = { id: 'socket-test' };
  const dependencias = criarDependencias({
    participantes: [
      { identidades: [PN_A, LID_A] },
      { identidades: [PN_B] },
    ],
    aliases: {
      [LID_A]: [LID_A, PN_A],
    },
  });

  const contexto = await criarContextoParticipantesGrupo(sock, GRUPO, dependencias);

  assert.equal(contexto.idGrupo, GRUPO);
  assert.equal(contexto.totalParticipantes, 2);
  assert.equal(await contexto.resolverJidMencao(LID_A), PN_A);
  assert.equal(await contexto.estaNoGrupo(LID_A), true);
  assert.equal(await contexto.resolverJidMencao('5511999999999@s.whatsapp.net'), null);

  assert.equal(dependencias.chamadas.metadata.length, 1);
  assert.equal(dependencias.chamadas.metadata[0].forceRefresh, true);
  assert.equal(dependencias.chamadas.aliases[0].options.includeBrazilianVariants, true);
});

test('o contexto não cria menção quando a identidade não pertence ao grupo', async () => {
  const dependencias = criarDependencias({
    participantes: [{ identidades: [PN_A, LID_A] }],
  });
  const contexto = await criarContextoParticipantesGrupo({}, GRUPO, dependencias);

  assert.equal(await contexto.resolverJidMencao(PN_B), null);
  assert.equal(await contexto.estaNoGrupo(PN_B), false);
});

test('aliases ambíguos associados a mais de um participante não autorizam menção', async () => {
  const dependencias = criarDependencias({
    participantes: [
      { identidades: [PN_A, LID_A] },
      { identidades: [PN_B, LID_A] },
    ],
  });
  const contexto = await criarContextoParticipantesGrupo({}, GRUPO, dependencias);

  assert.equal(await contexto.resolverJidMencao(LID_A), null);
  assert.equal(await contexto.resolverJidMencao(PN_A), PN_A);
  assert.equal(await contexto.resolverJidMencao(PN_B), PN_B);
});

test('o contexto falha de forma explícita quando a metadata actual não pode ser confirmada', async () => {
  const dependencias = criarDependencias({ metadata: null });
  dependencias.getGroupMetadataCached = async () => null;

  await assert.rejects(
    criarContextoParticipantesGrupo({}, GRUPO, dependencias),
    /participantes actuais/u
  );
});

test('o contexto rejeita grupos inválidos antes de consultar metadata', async () => {
  const dependencias = criarDependencias();

  await assert.rejects(
    criarContextoParticipantesGrupo({}, PN_A, dependencias),
    /idGrupo válido/u
  );
  assert.equal(dependencias.chamadas.metadata.length, 0);
});
