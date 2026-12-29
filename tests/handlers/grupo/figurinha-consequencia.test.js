'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const GrupoConfig = require('../../../src/models/GrupoConfig');
const Usuario = require('../../../src/models/Usuario');
const LidMapping = require('../../../src/models/LidMapping');
const { assertLinhaCompacta } = require('../../helpers/cabecalho-cartao');
const { normalizarTextoFormatado } = require('../../helpers/texto-formatado');
const {
  MODOS,
  obterModoConsequencia,
  sistemaFigurinhasAtivo,
  configurarSistemaFigurinhas,
  configurarConsequencia,
  aplicarConsequenciaFigurinha,
} = require('../../../src/handlers/grupo/figurinha-consequencia');
const { invalidateGrupoConfigCache } = require('../../../src/services/tico-router/group-config-cache');

const GRUPO_A = '120363111111111111@g.us';
const GRUPO_B = '120363222222222222@g.us';
const ADMIN = '5511888888888@s.whatsapp.net';
const MEMBRO = '5511999999999@s.whatsapp.net';
const BOT = '5511777777777@s.whatsapp.net';

function mockarBanco() {
  const configs = new Map();
  const warnings = new Map();
  const mappings = [];
  const originais = {
    configFindOne: GrupoConfig.findOne,
    configFindOneAndUpdate: GrupoConfig.findOneAndUpdate,
    usuarioFindOneAndUpdate: Usuario.findOneAndUpdate,
    usuarioUpdateOne: Usuario.updateOne,
    usuarioFindOne: Usuario.findOne,
    lidFind: LidMapping.find,
    lidFindOne: LidMapping.findOne,
  };

  GrupoConfig.findOne = filtro => ({
    select() { return this; },
    lean: async () => configs.get(filtro.idGrupo) || null,
  });
  GrupoConfig.findOneAndUpdate = async (filtro, update) => {
    const atual = configs.get(filtro.idGrupo) || {
      idGrupo: filtro.idGrupo,
      figurinhaBanidaConsequencia: MODOS.ADVERTENCIA,
      figurinhaBanidaAtiva: true,
    };
    Object.assign(atual, update.$set || {});
    configs.set(filtro.idGrupo, atual);
    return atual;
  };
  LidMapping.find = () => ({ select() { return this; }, lean: async () => mappings });
  LidMapping.findOne = () => ({ lean: async () => null });
  Usuario.findOne = filtro => ({ lean: async () => {
    const ids = (filtro.$or || [filtro]).map(condition => condition.idWhatsApp).filter(Boolean);
    const id = ids.find(candidate => warnings.has(candidate));
    return id ? { idWhatsApp: id, warnings: warnings.get(id) } : null;
  } });
  Usuario.findOneAndUpdate = async (filtro, update) => {
    const atual = warnings.get(filtro.idWhatsApp) || {};
    const campo = Object.keys(update.$inc || {})[0];
    const chave = campo?.replace(/^warnings\./u, '');
    if (chave) atual[chave] = Number(atual[chave] || 0) + Number(update.$inc[campo] || 0);
    warnings.set(filtro.idWhatsApp, atual);
    return { warnings: { ...atual } };
  };
  Usuario.updateOne = async (filtro, update) => {
    const atual = warnings.get(filtro.idWhatsApp) || {};
    for (const campo of Object.keys(update.$unset || {})) {
      delete atual[campo.replace(/^warnings\./u, '')];
    }
    warnings.set(filtro.idWhatsApp, atual);
    return { modifiedCount: 1 };
  };

  return {
    configs,
    warnings,
    mappings,
    restaurar() {
      GrupoConfig.findOne = originais.configFindOne;
      GrupoConfig.findOneAndUpdate = originais.configFindOneAndUpdate;
      Usuario.findOneAndUpdate = originais.usuarioFindOneAndUpdate;
      Usuario.updateOne = originais.usuarioUpdateOne;
      Usuario.findOne = originais.usuarioFindOne;
      LidMapping.find = originais.lidFind;
      LidMapping.findOne = originais.lidFindOne;
    },
  };
}

function criarContexto({ grupo = GRUPO_A, remetente = ADMIN, admin = true, sucessoRemocao = true } = {}) {
  const msg = {
    key: { remoteJid: grupo, participant: remetente, id: 'mensagem-teste' },
    pushName: 'Participante de teste',
    message: { extendedTextMessage: { text: '!figadv' } },
  };
  const mensagens = [];
  const remocoes = [];
  const sock = {
    user: { id: BOT },
    async groupMetadata() {
      return {
        participants: [{
          id: remetente,
          ...(admin ? { admin: 'admin' } : {}),
        }],
      };
    },
    async sendMessage(jid, payload, options) {
      mensagens.push({ jid, payload, options });
    },
    async groupParticipantsUpdate(jid, participantes, acao) {
      remocoes.push({ jid, participantes, acao });
      return [{ jid: participantes[0], status: sucessoRemocao ? '200' : '403' }];
    },
    getName() { return 'Participante de teste'; },
  };
  global._groupMetadataCache?.delete(grupo);
  return { msg, sock, mensagens, remocoes };
}

test('fiscalização fica activa por padrão e continua activa em registos antigos sem o campo', async t => {
  const banco = mockarBanco();
  t.after(banco.restaurar);
  assert.equal(await sistemaFigurinhasAtivo(GRUPO_A), true);
  banco.configs.set(GRUPO_A, { idGrupo: GRUPO_A });
  assert.equal(await sistemaFigurinhasAtivo(GRUPO_A), true);
});

test('fig off e fig on guardam o estado separadamente por grupo', async t => {
  const banco = mockarBanco();
  t.after(banco.restaurar);
  const a = criarContexto({ grupo: GRUPO_A });
  const b = criarContexto({ grupo: GRUPO_B });

  await configurarSistemaFigurinhas(a.sock, a.msg, GRUPO_A, false, '!');
  assert.equal(await sistemaFigurinhasAtivo(GRUPO_A), false);
  assert.equal(await sistemaFigurinhasAtivo(GRUPO_B), true);
  assert.match(a.mensagens.at(-1).payload.text, /DESACTIVADA/u);

  await configurarSistemaFigurinhas(a.sock, a.msg, GRUPO_A, true, '!');
  assert.equal(await sistemaFigurinhasAtivo(GRUPO_A), true);
  assert.match(a.mensagens.at(-1).payload.text, /ACTIVADA/u);
});

test('membro comum não pode desligar a fiscalização', async t => {
  const banco = mockarBanco();
  t.after(banco.restaurar);
  const h = criarContexto({ remetente: MEMBRO, admin: false });

  await configurarSistemaFigurinhas(h.sock, h.msg, GRUPO_A, false, '!');
  assert.equal(await sistemaFigurinhasAtivo(GRUPO_A), true);
  assert.match(h.mensagens.at(-1).payload.text, /ACESSO NÃO AUTORIZADO/u);
});

test('moderador Tico pode activar/desactivar fiscalização e configurar a consequência', async t => {
  const banco = mockarBanco();
  t.after(() => {
    banco.restaurar();
    invalidateGrupoConfigCache(GRUPO_A);
  });
  banco.configs.set(GRUPO_A, {
    idGrupo: GRUPO_A,
    moderadores: [MEMBRO],
    figurinhaBanidaAtiva: true,
    figurinhaBanidaConsequencia: MODOS.ADVERTENCIA,
  });
  invalidateGrupoConfigCache(GRUPO_A);
  const h = criarContexto({ remetente: MEMBRO, admin: false });

  await configurarSistemaFigurinhas(h.sock, h.msg, GRUPO_A, false, '!');
  assert.equal(await sistemaFigurinhasAtivo(GRUPO_A), false);
  assert.match(h.mensagens.at(-1).payload.text, /DESACTIVADA/u);

  await configurarSistemaFigurinhas(h.sock, h.msg, GRUPO_A, true, '!');
  assert.equal(await sistemaFigurinhasAtivo(GRUPO_A), true);

  await configurarConsequencia(h.sock, h.msg, GRUPO_A, MODOS.BANIMENTO, '!');
  assert.equal(await obterModoConsequencia(GRUPO_A), MODOS.BANIMENTO);
  assert.match(h.mensagens.at(-1).payload.text, /BANIMENTO IMEDIATO ACTIVADO/u);
});

test('falha ao guardar o estado não confirma que a fiscalização foi desligada', async t => {
  const banco = mockarBanco();
  t.after(banco.restaurar);
  const h = criarContexto();
  GrupoConfig.findOneAndUpdate = async () => { throw new Error('Mongo indisponível'); };

  await configurarSistemaFigurinhas(h.sock, h.msg, GRUPO_A, false, '!');

  assert.equal(await sistemaFigurinhasAtivo(GRUPO_A), true);
  assert.match(h.mensagens.at(-1).payload.text, /FALHA NA CONFIGURAÇÃO/u);
});

test('consequência começa em advertência quando o grupo ainda não tem configuração', async t => {
  const banco = mockarBanco();
  t.after(banco.restaurar);
  assert.equal(await obterModoConsequencia(GRUPO_A), MODOS.ADVERTENCIA);
});

test('figadv e figban guardam modos independentes para cada grupo', async t => {
  const banco = mockarBanco();
  t.after(banco.restaurar);
  const a = criarContexto({ grupo: GRUPO_A });
  const b = criarContexto({ grupo: GRUPO_B });

  await configurarConsequencia(a.sock, a.msg, GRUPO_A, MODOS.BANIMENTO, '!');
  assert.equal(await obterModoConsequencia(GRUPO_A), MODOS.BANIMENTO);
  assert.equal(await obterModoConsequencia(GRUPO_B), MODOS.ADVERTENCIA);

  await configurarConsequencia(a.sock, a.msg, GRUPO_A, MODOS.ADVERTENCIA, '!');
  assert.equal(await obterModoConsequencia(GRUPO_A), MODOS.ADVERTENCIA);
  assert.match(a.mensagens.at(-1).payload.text, /ADVERTÊNCIA ACTIVADO/u);
  assert.equal(b.mensagens.length, 0);
});

test('somente administradores podem alterar a consequência', async t => {
  const banco = mockarBanco();
  t.after(banco.restaurar);
  const h = criarContexto({ remetente: MEMBRO, admin: false });

  await configurarConsequencia(h.sock, h.msg, GRUPO_A, MODOS.BANIMENTO, '!');
  assert.equal(await obterModoConsequencia(GRUPO_A), MODOS.ADVERTENCIA);
  assert.match(h.mensagens.at(-1).payload.text, /ACESSO NÃO AUTORIZADO/u);
});

test('falha ao guardar modo é comunicada sem confirmar a alteração', async t => {
  const banco = mockarBanco();
  t.after(banco.restaurar);
  const h = criarContexto();
  GrupoConfig.findOneAndUpdate = async () => { throw new Error('Mongo indisponível'); };

  await configurarConsequencia(h.sock, h.msg, GRUPO_A, MODOS.BANIMENTO, '!');

  assert.equal(banco.configs.has(GRUPO_A), false);
  assert.match(h.mensagens.at(-1).payload.text, /FALHA NA CONFIGURAÇÃO/u);
});

test('modo de advertência incrementa a contagem por grupo sem remover na primeira ocorrência', async t => {
  const banco = mockarBanco();
  t.after(banco.restaurar);
  const h = criarContexto({ remetente: MEMBRO, admin: false });

  const resultado = await aplicarConsequenciaFigurinha(h.sock, h.msg, GRUPO_A);
  const chave = GRUPO_A.replace(/\./g, '_');

  assert.equal(resultado.modo, MODOS.ADVERTENCIA);
  assert.equal(resultado.advertencias, 1);
  assert.equal(h.remocoes.length, 0);
  assert.equal(banco.warnings.get(MEMBRO)[chave], 1);
  assertLinhaCompacta(h.mensagens.at(-1).payload.text, '┏━ ⚠️ PRIMEIRA ADVERTÊNCIA ━┓');
  assert.match(h.mensagens.at(-1).payload.text, /1\/3/u);
});

test('terceira advertência remove o participante e limpa apenas o contador daquele grupo', async t => {
  const banco = mockarBanco();
  t.after(banco.restaurar);
  const h = criarContexto({ remetente: MEMBRO, admin: false });
  const chaveA = GRUPO_A.replace(/\./g, '_');
  const chaveB = GRUPO_B.replace(/\./g, '_');
  banco.warnings.set(MEMBRO, { [chaveA]: 2, [chaveB]: 1 });

  const resultado = await aplicarConsequenciaFigurinha(h.sock, h.msg, GRUPO_A);

  assert.equal(resultado.advertencias, 3);
  assert.equal(resultado.removido, true);
  assert.deepEqual(h.remocoes, [{ jid: GRUPO_A, participantes: [MEMBRO], acao: 'remove' }]);
  assert.equal(banco.warnings.get(MEMBRO)[chaveA], undefined);
  assert.equal(banco.warnings.get(MEMBRO)[chaveB], 1);
  assertLinhaCompacta(h.mensagens.at(-1).payload.text, '┏━ 🚫 PARTICIPANTE REMOVIDO ━┓');
});

test('se o WhatsApp recusar a remoção na terceira advertência, mantém o contador', async t => {
  const banco = mockarBanco();
  t.after(banco.restaurar);
  const h = criarContexto({ remetente: MEMBRO, admin: false, sucessoRemocao: false });
  const chave = GRUPO_A.replace(/\./g, '_');
  banco.warnings.set(MEMBRO, { [chave]: 2 });

  const resultado = await aplicarConsequenciaFigurinha(h.sock, h.msg, GRUPO_A);

  assert.equal(resultado.removido, false);
  assert.equal(banco.warnings.get(MEMBRO)[chave], 3);
  assert.match(h.mensagens.at(-1).payload.text, /FALHA|ADVERTÊNCIAS ATINGIDO/u);
});

test('modo de banimento remove imediatamente sem criar advertência', async t => {
  const banco = mockarBanco();
  t.after(banco.restaurar);
  banco.configs.set(GRUPO_A, { idGrupo: GRUPO_A, figurinhaBanidaConsequencia: MODOS.BANIMENTO });
  const h = criarContexto({ remetente: MEMBRO, admin: false });

  const resultado = await aplicarConsequenciaFigurinha(h.sock, h.msg, GRUPO_A);

  assert.equal(resultado.modo, MODOS.BANIMENTO);
  assert.equal(resultado.removido, true);
  assert.equal(h.remocoes.length, 1);
  assert.equal(banco.warnings.has(MEMBRO), false);
  assert.match(h.mensagens.at(-1).payload.text, /PARTICIPANTE BANIDO/u);
});

test('banimento imediato só é confirmado quando o WhatsApp retorna sucesso', async t => {
  const banco = mockarBanco();
  t.after(banco.restaurar);
  banco.configs.set(GRUPO_A, { idGrupo: GRUPO_A, figurinhaBanidaConsequencia: MODOS.BANIMENTO });
  const h = criarContexto({ remetente: MEMBRO, admin: false, sucessoRemocao: false });

  const resultado = await aplicarConsequenciaFigurinha(h.sock, h.msg, GRUPO_A);

  assert.equal(resultado.removido, false);
  assert.match(h.mensagens.at(-1).payload.text, /FALHA NO BANIMENTO/u);
});


test('figurinha usa o contador do /reportar e seu modelo compacto na segunda advertência', async t => {
  const banco = mockarBanco();
  t.after(banco.restaurar);
  const h = criarContexto({ remetente: MEMBRO, admin: false });
  const chave = GRUPO_A.replace(/\./g, '_');
  banco.warnings.set(MEMBRO, { [chave]: 1 });
  const resultado = await aplicarConsequenciaFigurinha(h.sock, h.msg, GRUPO_A);
  assert.equal(resultado.advertencias, 2);
  assert.equal(banco.warnings.get(MEMBRO)[chave], 2);
  assertLinhaCompacta(h.mensagens.at(-1).payload.text, '┏━ ⚠️ SEGUNDA ADVERTÊNCIA ━┓');
  assert.match(h.mensagens.at(-1).payload.text, /2\/3/u);
  assert.match(normalizarTextoFormatado(h.mensagens.at(-1).payload.text), /figurinha bloqueada/u);
});


test('figurinha em PN reaproveita a advertência de cadastro LID resolvido pelo identificador central', async t => {
  const banco = mockarBanco();
  t.after(banco.restaurar);
  const lid = '123456789012346@lid';
  const chave = GRUPO_A.replace(/\./g, '_');
  banco.mappings.push({ lid, pn: MEMBRO, source: 'group_metadata' });
  banco.warnings.set(lid, { [chave]: 1 });
  const h = criarContexto({ remetente: MEMBRO, admin: false });
  const resultado = await aplicarConsequenciaFigurinha(h.sock, h.msg, GRUPO_A);
  assert.equal(resultado.advertencias, 2);
  assert.equal(banco.warnings.get(lid)[chave], 2);
  assert.equal(banco.warnings.has(MEMBRO), false);
});
