'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { juntarContinuacoesVisuais } = require('../../helpers/texto-formatado');

const AtividadeSemanal = require('../../../src/models/AtividadeSemanal');
const AtividadeGrupoMembro = require('../../../src/models/AtividadeGrupoMembro');
const helpers = require('../../../src/handlers/grupo/helpers');

const grupo = '120363000000000001@g.us';
const pn = '5511999999999@s.whatsapp.net';
const lid = '1234567890@lid';
const botJid = '5511000000000@s.whatsapp.net';

let metadataActual;
let adminActual = false;
helpers.getGroupMetadataCached = async () => metadataActual;
helpers.isAdmin = async () => adminActual;

const {
  processarMensagemAtividade,
  escolherIdentidade,
  montarCartao,
} = require('../../../src/handlers/grupo/atividade-semanal.servico');

function criarHarness({ eventos = [], admin = false, botAdmin = true } = {}) {
  const originais = {
    membroFind: AtividadeGrupoMembro.findOne,
    membroUpdate: AtividadeGrupoMembro.updateOne,
    atividadeUpdate: AtividadeSemanal.findOneAndUpdate,
  };

  adminActual = admin;
  metadataActual = {
    owner: '5511888888888@s.whatsapp.net',
    participants: [
      { id: botJid, admin: botAdmin ? 'admin' : null },
      { id: pn, admin: admin ? 'admin' : null },
    ],
  };

  const membro = {
    nome: 'Participante',
    eventosRecentes: eventos,
    vigenciaDesde: new Date('2026-12-01T00:00:00.000Z'),
  };
  const chamadasMembro = [];
  const chamadasSemana = [];
  const remocoes = [];
  const mensagens = [];

  AtividadeGrupoMembro.findOne = () => ({
    select() {
      return { lean: async () => membro };
    },
  });
  AtividadeGrupoMembro.updateOne = async (filtro, atualizacao) => {
    chamadasMembro.push({ filtro, atualizacao });
    if (atualizacao.$set) Object.assign(membro, atualizacao.$set);
    return { modifiedCount: 1 };
  };
  AtividadeSemanal.findOneAndUpdate = async (filtro, atualizacao, opcoes) => {
    chamadasSemana.push({ filtro, atualizacao, opcoes });
    return {
      mensagens: atualizacao.$inc?.mensagens || 0,
      violacoesAntiFlood: atualizacao.$inc?.violacoesAntiFlood || 0,
    };
  };

  const sock = {
    user: { id: botJid },
    groupParticipantsUpdate: async (...args) => {
      remocoes.push(args);
      return [{ jid: args[1][0], status: 200 }];
    },
    sendMessage: async (jid, payload) => {
      mensagens.push({ jid, payload });
    },
  };

  return {
    sock,
    membro,
    chamadasMembro,
    chamadasSemana,
    remocoes,
    mensagens,
    restaurar() {
      AtividadeGrupoMembro.findOne = originais.membroFind;
      AtividadeGrupoMembro.updateOne = originais.membroUpdate;
      AtividadeSemanal.findOneAndUpdate = originais.atividadeUpdate;
    },
  };
}

test('cartões da actividade usam sempre a moldura compacta', () => {
  const linhas = montarCartao('TESTE DE ACTIVIDADE', ['Mensagem de teste.']).split('\n');
  assert.equal(linhas[0], '┏┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┓');
  assert.equal(linhas[1], '┋✦ TESTE DE ACTIVIDADE ✦');
  assert.equal(linhas[2], '┗┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┛');
  assert.ok(linhas.includes('┋• Mensagem de teste.'));
});
test('prefere a identidade PN quando a mensagem também contém o alias LID', () => {
  assert.equal(escolherIdentidade([lid, pn]), pn);
});

test('conta uma mensagem normal e guarda o evento recente do participante', async () => {
  const h = criarHarness();
  try {
    const agora = new Date('2026-12-07T00:01:00.000Z');
    const resultado = await processarMensagemAtividade({
      sock: h.sock,
      jid: grupo,
      senderJid: lid,
      alternateJids: [pn],
      content: { conversation: 'Olá, grupo!' },
      author: 'Participante',
      enabled: true,
      now: agora,
    });

    assert.equal(resultado.violacao, false);
    assert.equal(resultado.contabilizada, true);
    assert.equal(h.chamadasSemana[0].filtro.idGrupo, grupo);
    assert.equal(h.chamadasSemana[0].filtro.idWhatsApp, pn);
    assert.equal(h.chamadasSemana[0].filtro.semanaId, '2026-12-06');
    assert.equal(h.chamadasSemana[0].atualizacao.$inc.mensagens, 1);
    assert.equal(h.membro.eventosRecentes.length, 1);
    assert.equal(h.membro.eventosRecentes[0].em.toISOString(), agora.toISOString());
    assert.equal(h.remocoes.length, 0);
  } finally {
    h.restaurar();
  }
});

test('remove imediatamente ao detectar a sexta mensagem em cinco segundos', async () => {
  const agora = new Date();
  const h = criarHarness({
    eventos: Array.from({ length: 5 }, (_, indice) => ({
      em: new Date(agora.getTime() - 4_000 + indice * 500),
      hash: 'msg-' + indice,
      figurinha: false,
    })),
  });

  try {
    const resultado = await processarMensagemAtividade({
      sock: h.sock,
      jid: grupo,
      senderJid: pn,
      content: { conversation: 'mensagem final' },
      author: 'Flooder',
      now: agora,
    });

    assert.equal(resultado.violacao, true);
    assert.equal(resultado.motivo, 'volume');
    assert.equal(resultado.removido, true);
    assert.equal(h.remocoes.length, 1);
    assert.deepEqual(h.remocoes[0], [grupo, [pn], 'remove']);
    assert.equal(h.chamadasSemana[0].atualizacao.$inc.violacoesAntiFlood, 1);
    assert.equal(h.chamadasSemana[0].atualizacao.$inc.mensagens, undefined);
    assert.match(juntarContinuacoesVisuais(h.mensagens[0].payload.text), /REMOÇÃO IMEDIATA/u);
  } finally {
    h.restaurar();
  }
});

test('administradores não são removidos e as mensagens continuam válidas', async () => {
  const agora = new Date();
  const hash = require('../../../src/utils/atividade-semanal').extrairMensagemAtividade({
    conversation: 'mensagem repetida',
  }).hash;
  const h = criarHarness({
    admin: true,
    eventos: [
      { em: new Date(agora.getTime() - 2_000), hash, figurinha: false },
      { em: new Date(agora.getTime() - 1_000), hash, figurinha: false },
    ],
  });

  try {
    const resultado = await processarMensagemAtividade({
      sock: h.sock,
      jid: grupo,
      senderJid: pn,
      content: { conversation: 'mensagem repetida' },
      author: 'Administrador',
      now: agora,
    });

    assert.equal(resultado.violacao, false);
    assert.equal(resultado.contabilizada, true);
    assert.equal(h.remocoes.length, 0);
    assert.equal(h.chamadasSemana[0].atualizacao.$inc.mensagens, 1);
    assert.deepEqual(h.membro.eventosRecentes, []);
  } finally {
    h.restaurar();
  }
});

test('não anuncia remoção quando o Tico não tem cargo de administrador', async () => {
  const agora = new Date();
  const pnNovo = '5511666666666@s.whatsapp.net';
  const h = criarHarness({
    botAdmin: false,
    eventos: Array.from({ length: 5 }, (_, indice) => ({
      em: new Date(agora.getTime() - 4_000 + indice * 500),
      hash: 'msg-' + indice,
      figurinha: false,
    })),
  });
  metadataActual.participants[1].id = pnNovo;

  try {
    const resultado = await processarMensagemAtividade({
      sock: h.sock,
      jid: grupo,
      senderJid: pnNovo,
      content: { conversation: 'mensagem final' },
      author: 'Flooder',
      now: agora,
    });

    assert.equal(resultado.violacao, true);
    assert.equal(resultado.removido, false);
    assert.equal(h.remocoes.length, 0);
    assert.match(juntarContinuacoesVisuais(h.mensagens[0].payload.text), /precisa ser administrador/u);
  } finally {
    h.restaurar();
  }
});

test('não processa mensagens privadas ou eventos que não são mensagens', async () => {
  const h = criarHarness();
  try {
    assert.equal(await processarMensagemAtividade({
      sock: h.sock, jid: pn, senderJid: pn, content: { conversation: 'privado' },
    }), null);
    assert.equal(await processarMensagemAtividade({
      sock: h.sock, jid: grupo, senderJid: pn, content: { reactionMessage: {} },
    }), null);
    assert.equal(h.chamadasSemana.length, 0);
    assert.equal(h.remocoes.length, 0);
  } finally {
    h.restaurar();
  }
});
test('remove imediatamente quando a terceira repetição exacta acontece em trinta segundos', async () => {
  const agora = new Date();
  const pnRepeticao = '5511666666665@s.whatsapp.net';
  const hash = require('../../../src/utils/atividade-semanal').extrairMensagemAtividade({
    conversation: 'mesma mensagem repetida',
  }).hash;
  const h = criarHarness({
    eventos: [
      { em: new Date(agora.getTime() - 2_000), hash, figurinha: false },
      { em: new Date(agora.getTime() - 1_000), hash, figurinha: false },
    ],
  });
  metadataActual.participants[1].id = pnRepeticao;

  try {
    const resultado = await processarMensagemAtividade({
      sock: h.sock,
      jid: grupo,
      senderJid: pnRepeticao,
      content: { conversation: 'mesma mensagem repetida' },
      author: 'Repetidor',
      now: agora,
    });

    assert.equal(resultado.violacao, true);
    assert.equal(resultado.motivo, 'repeticao');
    assert.equal(resultado.removido, true);
    assert.equal(h.remocoes.length, 1);
    assert.equal(h.chamadasSemana[0].atualizacao.$inc.violacoesAntiFlood, 1);
    assert.equal(h.chamadasSemana[0].atualizacao.$inc.mensagens, undefined);
  } finally {
    h.restaurar();
  }
});

test('oito figurinhas em dez minutos são contabilizadas sem acionar Anti-Flood', async () => {
  const agora = new Date();
  const pnFigurinhas = '5511666666664@s.whatsapp.net';
  const h = criarHarness({
    eventos: Array.from({ length: 7 }, (_, indice) => ({
      em: new Date(agora.getTime() - 60_000 + indice * 1000),
      hash: null,
      figurinha: true,
    })),
  });
  metadataActual.participants[1].id = pnFigurinhas;

  try {
    const resultado = await processarMensagemAtividade({
      sock: h.sock,
      jid: grupo,
      senderJid: pnFigurinhas,
      content: { stickerMessage: {} },
      author: 'Figurinheiro',
      now: agora,
    });

    assert.equal(resultado.violacao, false);
    assert.equal(resultado.contabilizada, true);
    assert.equal(h.remocoes.length, 0);
    assert.equal(h.chamadasSemana[0].atualizacao.$inc.mensagens, 1);
    assert.equal(h.chamadasSemana[0].atualizacao.$inc.violacoesAntiFlood, undefined);
  } finally {
    h.restaurar();
  }
});

test('remove imediatamente quando a décima sexta figurinha chega em dez minutos', async () => {
  const agora = new Date();
  const pnFigurinhas = '5511666666664@s.whatsapp.net';
  const h = criarHarness({
    eventos: Array.from({ length: 15 }, (_, indice) => ({
      em: new Date(agora.getTime() - 60_000 + indice * 1000),
      hash: null,
      figurinha: true,
    })),
  });
  metadataActual.participants[1].id = pnFigurinhas;

  try {
    const resultado = await processarMensagemAtividade({
      sock: h.sock,
      jid: grupo,
      senderJid: pnFigurinhas,
      content: { stickerMessage: {} },
      author: 'Figurinheiro',
      now: agora,
    });

    assert.equal(resultado.violacao, true);
    assert.equal(resultado.motivo, 'figurinhas');
    assert.equal(resultado.removido, true);
    assert.equal(h.remocoes.length, 1);
    assert.equal(h.chamadasSemana[0].atualizacao.$inc.violacoesAntiFlood, 1);
    assert.equal(h.chamadasSemana[0].atualizacao.$inc.mensagens, undefined);
  } finally {
    h.restaurar();
  }
});
