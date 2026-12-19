'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  buildPlaylistMessages,
  getDurationLabel,
  getUnavailableMessage,
} = require('../../../src/handlers/utilidade/playlist');

test('mostra a playlist vazia sem exigir um segundo comando de listagem', () => {
  const messages = buildPlaylistMessages([], 20);

  assert.equal(messages.length, 1);
  assert.match(messages[0], /\*PLAYLIST\* · 0\/20/u);
  assert.match(messages[0], /Nenhuma música salva/u);
  assert.match(messages[0], /Use \/play/u);
  assert.doesNotMatch(messages[0], /playlist ver/u);
});

test('lista automaticamente todas as 20 músicas, dividindo mensagens sem paginação', () => {
  const tracks = Array.from({ length: 20 }, (_, index) => ({
    title: 'Música ' + (index + 1) + ' — ' + 'Título longo '.repeat(12),
    artist: 'Artista ' + (index + 1),
    duration: 180 + index,
  }));
  const messages = buildPlaylistMessages(tracks, 20);
  const joined = messages.join('\n');

  assert.ok(messages.length > 1, 'uma coleção longa deve ser enviada em partes automáticas');
  assert.match(messages[0], /\*PLAYLIST\* · 20\/20/u);
  for (let position = 1; position <= 20; position++) {
    assert.ok(joined.includes(position + '. *Música ' + position), 'a posição ' + position + ' deve aparecer');
  }
  assert.doesNotMatch(joined, /próxima página|continuar para ver/u);
  assert.ok(messages.every(message => message.length <= 3500));
});

test('formata duração e mensagens de acesso indisponível', () => {
  assert.equal(getDurationLabel(0), '0:00');
  assert.equal(getDurationLabel(187), '3:07');
  assert.equal(getDurationLabel(null), '');
  assert.match(getUnavailableMessage('COMMUNITY_ONLY'), /VIP Comunidade/u);
  assert.equal(getUnavailableMessage('LOCAL_ONLY'), '⚠️ O Tico Playlist não está disponível no momento.');
  assert.doesNotMatch(getUnavailableMessage('LOCAL_ONLY'), /Windows|D:|localmente|armazenamento/iu);
  assert.match(getUnavailableMessage('INACTIVE_SUBSCRIPTION'), /assinatura ativa/u);
});
