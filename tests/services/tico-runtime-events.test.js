'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Filho = require('../../src/models/Filho');
const { EventEmitter } = require('node:events');
const {
  registerContactEvents,
  registerGroupParticipantsUpdateEvent,
} = require('../../src/services/tico-runtime');

function createSocket(user = {}) {
  const messages = [];
  return {
    ev: new EventEmitter(),
    user,
    messages,
    async sendMessage(jid, payload) {
      messages.push({ jid, payload });
      return {};
    },
  };
}

test('eventos de contactos actualizam o cache PN/LID e podem ser removidos', () => {
  const socket = createSocket();
  const contactNames = {};
  const dispose = registerContactEvents(socket, {
    contactNames,
    getParticipantJids: contact => contact.ids || [],
  });

  socket.ev.emit('contacts.upsert', [
    { name: 'Ana', ids: ['ana@s.whatsapp.net', 'ana@lid'] },
    { notify: 'Bia', ids: ['bia@s.whatsapp.net'] },
    { name: '   ', notify: 'Ignorada', ids: ['ignored@lid'] },
  ]);
  socket.ev.emit('contacts.update', [
    { name: 'Carla', ids: ['carla@s.whatsapp.net'] },
  ]);

  assert.deepEqual(contactNames, {
    'ana@s.whatsapp.net': 'Ana',
    'ana@lid': 'Ana',
    'bia@s.whatsapp.net': 'Bia',
    'carla@s.whatsapp.net': 'Carla',
  });
  assert.equal(dispose(), true);
  assert.equal(dispose(), false);
  assert.equal(socket.ev.listenerCount('contacts.upsert'), 0);
  assert.equal(socket.ev.listenerCount('contacts.update'), 0);
});

test('entrada de participante mantém registo de actividade e boas-vindas em sequência', async () => {
  const socket = createSocket();
  const calls = [];
  const dispose = registerGroupParticipantsUpdateEvent(socket, {
    invalidateGroupMetadataCached: id => calls.push(['invalidate', id]),
    atividadeSemanalHandler: {
      registrarEntradaGrupo: async (id, participant) => calls.push(['entry', id, participant]),
      registrarSaidaGrupo: async () => {},
      limparGrupoAtividade: async () => {},
    },
    relacionamentoHandler: { handleGroupParticipantLeave: async () => 0 },
    relacionamentos: {},
    saveData() {},
    processarBemVindo: async (...args) => calls.push(['welcome', ...args.slice(1)]),
    getParticipantJids: participant => participant.ids || [],
    normalizarJidUsuario: value => value,
    normalizarJidComDominio: value => value,
    resolveIdentityAliases: async ids => ids,
    Filho: {},
    CarteiraGrupo: { deleteMany: async () => ({ deletedCount: 0 }) },
    GrupoConfig: { deleteOne: async () => ({}) },
    logger: { log() {}, error() {} },
  });

  const listener = socket.ev.listeners('group-participants.update')[0];
  const participant = {
    ids: ['person@lid', '5511999999999@s.whatsapp.net'],
    notify: 'Pessoa',
  };
  await listener({ id: 'grupo@g.us', participants: [participant], action: 'add' });

  assert.equal(calls[0][0], 'invalidate');
  assert.deepEqual(calls.slice(1), [
    ['entry', 'grupo@g.us', participant],
    ['welcome', 'grupo@g.us', '5511999999999@s.whatsapp.net', 'Pessoa', participant.ids],
  ]);
  assert.equal(dispose(), true);
  assert.equal(socket.ev.listenerCount('group-participants.update'), 0);
});

test('saída de membro resolve aliases, encerra relações e remove entradas do ranking', async () => {
  const socket = createSocket({
    id: 'bot@s.whatsapp.net',
    lid: 'bot@lid',
  });
  const calls = [];
  const dependencies = {
    invalidateGroupMetadataCached: id => calls.push(['invalidate', id]),
    atividadeSemanalHandler: {
      registrarEntradaGrupo: async () => {},
      registrarSaidaGrupo: async (id, participants) => calls.push(['activity-leave', id, participants]),
      limparGrupoAtividade: async id => calls.push(['clear-activity', id]),
    },
    relacionamentoHandler: {
      handleGroupParticipantLeave: async (...args) => {
        calls.push(['relationship-leave', ...args.slice(1)]);
        return 2;
      },
    },
    relacionamentos: { active: true },
    saveData: () => calls.push(['save-data']),
    processarBemVindo: async () => {},
    getParticipantJids: participant => participant.ids || [],
    normalizarJidUsuario: value => value,
    normalizarJidComDominio: value => value,
    resolveIdentityAliases: async (ids, options) => {
      calls.push(['resolve-aliases', ids, options]);
      return [...ids, 'resolved@s.whatsapp.net'];
    },
    Filho: {
      find: filter => ({
        select() { return this; },
        lean: async () => {
          calls.push(['find-adopted-child', filter]);
          return [{ _id: 'adopted-child', nome: 'Caio' }];
        },
      }),
      deleteMany: async filter => {
        calls.push(['delete-adopted-child', filter]);
        return { deletedCount: 1 };
      },
    },
    CarteiraGrupo: {
      deleteMany: async filter => {
        calls.push(['delete-wallet', filter]);
        return { deletedCount: 1 };
      },
    },
    GrupoConfig: { deleteOne: async filter => calls.push(['delete-config', filter]) },
    logger: { log: (...args) => calls.push(['log', ...args]), error() {} },
  };

  registerGroupParticipantsUpdateEvent(socket, dependencies);
  const listener = socket.ev.listeners('group-participants.update')[0];
  const participants = [{ ids: ['member@s.whatsapp.net', 'member@lid'] }];

  await listener({ id: 'grupo@g.us', participants, action: 'remove' });

  assert.ok(calls.some(call => call[0] === 'relationship-leave'));
  assert.ok(calls.some(call => call[0] === 'save-data'));
  assert.ok(calls.some(call => call[0] === 'resolve-aliases' &&
    call[1].includes('member@lid') &&
    call[2].includeBrazilianVariants === true));
  assert.ok(calls.some(call => call[0] === 'delete-wallet' &&
    call[1].idWhatsApp.$in.includes('resolved@s.whatsapp.net')));

  const consultaFilhosAdotivos = calls.find(call => call[0] === 'find-adopted-child');
  assert.equal(consultaFilhosAdotivos[1].idGrupo, 'grupo@g.us');
  assert.equal(consultaFilhosAdotivos[1].adotado, true);
  assert.ok(consultaFilhosAdotivos[1].adotadoUsuarioId.$in.includes('resolved@s.whatsapp.net'));

  const remocaoFilho = calls.find(call => call[0] === 'delete-adopted-child');
  assert.deepEqual(remocaoFilho[1]._id.$in, ['adopted-child']);
  assert.equal(remocaoFilho[1].idGrupo, 'grupo@g.us');
  assert.equal(remocaoFilho[1].adotado, true);
  assert.equal(socket.messages.length, 1);
  assert.equal(socket.messages[0].jid, 'grupo@g.us');
  assert.match(socket.messages[0].payload.text, /Caio.*saiu do grupo/su);
  assert.match(socket.messages[0].payload.text, /vínculo de filho adotivo foi removido/u);

  calls.length = 0;
  await listener({
    id: 'grupo@g.us',
    participants: [{ ids: ['bot@s.whatsapp.net'] }],
    action: 'leave',
  });

  assert.ok(calls.some(call => call[0] === 'clear-activity'));
  assert.ok(calls.some(call => call[0] === 'delete-wallet'));
  assert.ok(calls.some(call => call[0] === 'delete-config'));
});

test('saída de participante delega ao Tico Família quando o serviço novo está injectado', async () => {
  const socket = createSocket({
    id: 'bot@s.whatsapp.net',
    lid: 'bot@lid',
  });
  const calls = [];
  registerGroupParticipantsUpdateEvent(socket, {
    invalidateGroupMetadataCached: id => calls.push(['invalidate', id]),
    atividadeSemanalHandler: {
      registrarEntradaGrupo: async () => {},
      registrarSaidaGrupo: async (id, participants) => calls.push(['activity-leave', id, participants]),
      limparGrupoAtividade: async () => {},
    },
    relacionamentoHandler: {
      handleGroupParticipantLeave: async () => 0,
    },
    relacionamentos: {},
    saveData() {},
    processarBemVindo: async () => {},
    getParticipantJids: participant => participant.ids || [],
    normalizarJidUsuario: value => value,
    normalizarJidComDominio: value => value,
    resolveIdentityAliases: async ids => [...ids, 'resolved@s.whatsapp.net'],
    Filho: {
      find() { throw new Error('Não deve consultar o model legado'); },
      deleteMany() { throw new Error('Não deve remover directamente pelo Runtime'); },
    },
    CarteiraGrupo: { deleteMany: async () => ({ deletedCount: 0 }) },
    GrupoConfig: { deleteOne: async () => ({}) },
    tratarSaidaPessoaAdotada: async args => {
      calls.push(['familia-service', args]);
      return {
        filhos: [{ _id: 'filho-adotivo-1', nome: 'Caio' }],
        quantidadeRemovida: 1,
      };
    },
    logger: { log() {}, error() {} },
  });

  const listener = socket.ev.listeners('group-participants.update')[0];
  await listener({
    id: 'grupo@g.us',
    participants: [{ ids: ['pessoa@lid', '5511999999999@s.whatsapp.net'] }],
    action: 'remove',
  });

  const chamadaFamilia = calls.find(call => call[0] === 'familia-service');
  assert.ok(chamadaFamilia);
  assert.equal(chamadaFamilia[1].idGrupo, 'grupo@g.us');
  assert.ok(chamadaFamilia[1].identidades.includes('pessoa@lid'));
  assert.ok(chamadaFamilia[1].identidades.includes('resolved@s.whatsapp.net'));
  assert.equal(socket.messages.length, 1);
  assert.match(socket.messages[0].payload.text, /Caio.*saiu do grupo/su);
});
