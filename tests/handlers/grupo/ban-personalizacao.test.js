'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const GrupoConfig = require('../../../src/models/GrupoConfig');
const {
  identificarMidia,
  substituirMarcadoresBan,
  extrairArgumentos,
  LIMITE_MSG_BAN,
  LIMITE_MIDIA_BAN,
} = require('../../../src/handlers/grupo/ban-personalizacao');

test('personalização do ban aplica os marcadores de pessoa, menção, grupo e descrição', () => {
  const resultado = substituirMarcadoresBan(
    'Olá, {nome}! (#numerodele#) foi removido de #nomedogp#. #descrição#',
    {
      numero: '55 (11) 99999-9999',
      nome: 'Membro de teste',
      nomeGrupo: 'Grupo de testes',
      descricao: 'Respeite as regras.',
    },
  );

  assert.equal(
    resultado,
    'Olá, Membro de teste! (@5511999999999) foi removido de Grupo de testes. Respeite as regras.',
  );
});

test('comando legendaban extrai o texto depois do nome do comando', () => {
  assert.equal(
    extrairArgumentos('!legendaban Mensagem personalizada para o grupo', 'legendaban'),
    'Mensagem personalizada para o grupo',
  );
  assert.equal(extrairArgumentos('!legendaban', 'legendaban'), '');
});

test('personalização do ban aceita imagem, vídeo e GIF, mas rejeita outros tipos', () => {
  assert.deepEqual(
    identificarMidia({ mimetype: 'image/jpeg' }, 'image'),
    { tipo: 'image', mimetype: 'image/jpeg', gif: false },
  );
  assert.deepEqual(
    identificarMidia({ mimetype: 'video/mp4' }, 'video'),
    { tipo: 'video', mimetype: 'video/mp4', gif: false },
  );
  assert.deepEqual(
    identificarMidia({ mimetype: 'video/mp4', gifPlayback: true }, 'video'),
    { tipo: 'video', mimetype: 'video/mp4', gif: true },
  );
  assert.equal(identificarMidia({ mimetype: 'audio/ogg' }, 'audio'), null);
  assert.equal(identificarMidia({ mimetype: 'application/pdf' }, 'image'), null);
});

test('limites de armazenamento da personalização do ban são definidos', () => {
  assert.equal(LIMITE_MSG_BAN, 5000);
  assert.equal(LIMITE_MIDIA_BAN, 8 * 1024 * 1024);
});

test('GrupoConfig mantém a personalização do ban opcional e limitada por grupo', () => {
  const config = new GrupoConfig({ idGrupo: '120363000000000000@g.us' });
  assert.equal(config.banMensagem, null);
  assert.equal(config.banMidia, null);
  assert.equal(config.banMidiaTipo, null);
  assert.equal(config.banMidiaGif, false);

  const invalida = new GrupoConfig({
    idGrupo: '120363000000000000@g.us',
    banMensagem: 'x'.repeat(5001),
    banMidiaTipo: 'audio',
  });
  const erro = invalida.validateSync();
  assert.ok(erro?.errors?.banMensagem);
  assert.ok(erro?.errors?.banMidiaTipo);
});
