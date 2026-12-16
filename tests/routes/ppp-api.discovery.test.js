'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { listarMatches } = require('../../src/routes/ppp-api.discovery');

function queryResult(value) {
  return {
    sort() { return this; },
    limit() { return this; },
    select() { return this; },
    lean: async () => value,
  };
}

test('Matches incluem o arroba e o identificador público do perfil social, sem divulgar telefone', async () => {
  const group = '120363000000000001@g.us';
  const own = {
    codigo: 'AAAAAAAA', userJid: '5511999999999@s.whatsapp.net',
    idade: 16, faixaEtaria: '13-17', permitirContato: true, bloqueados: [],
  };
  const partner = {
    codigo: 'BBBBBBBB', userJid: '5511888888888@s.whatsapp.net',
    idade: 17, faixaEtaria: '13-17', nome: 'Sam', bio: 'Música', permitirContato: true, bloqueados: [],
  };
  const sock = {
    groupFetchAllParticipating: async () => ({ [group]: { id: group } }),
    groupMetadata: async () => ({ participants: [{ id: own.userJid }, { id: partner.userJid }] }),
  };
  const PPPMatch = {
    find: () => queryResult([{ codigoA: own.codigo, codigoB: partner.codigo, createdAt: new Date() }]),
  };
  const PPPPerfil = {
    find: () => queryResult([partner]),
  };
  const Usuario = {
    find: filter => {
      assert.deepEqual(filter.idWhatsApp.$in, [partner.userJid]);
      return queryResult([{
        idWhatsApp: partner.userJid,
        uid: '0123456789abcdef01234567',
        username: 'sam_profile',
      }]);
    },
  };

  const [match] = await listarMatches({
    profiles: [own],
    aliases: [own.userJid],
    sock,
    Usuario,
    PPPMatchModel: PPPMatch,
    PPPPerfilModel: PPPPerfil,
  });

  assert.equal(match.username, 'sam_profile');
  assert.equal(match.profileId, '0123456789abcdef01234567');
  assert.equal(match.contactAvailable, true);
  assert.equal(Object.hasOwn(match, 'phone'), false);
  assert.equal(Object.hasOwn(match, 'userJid'), false);
});