'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const grupo = '120363000000000001@g.us';
const botJid = '5511999999999@s.whatsapp.net';
const ownerJid = '5511888888888@s.whatsapp.net';
const adminJid = '5511666666666@s.whatsapp.net';
const membroA = '5511777777777@s.whatsapp.net';
const membroB = '5511555555555@s.whatsapp.net';

test('o encerramento numera participantes, oferece escolhas interativas e só remove após aprovação', async () => {
  const GrupoConfig = require('../../../src/models/GrupoConfig');
  const AtividadeSemanal = require('../../../src/models/AtividadeSemanal');
  const AtividadeGrupoMembro = require('../../../src/models/AtividadeGrupoMembro');
  const ExtraState = require('../../../src/models/ExtraState');
  const helpers = require('../../../src/handlers/grupo/helpers');

  const originais = {
    metadata: helpers.getGroupMetadataCached,
    extraFindById: ExtraState.findById,
    extraFindOne: ExtraState.findOne,
    extraFind: ExtraState.find,
    extraUpdateOne: ExtraState.updateOne,
    atividadeFind: AtividadeSemanal.find,
    membroFind: AtividadeGrupoMembro.find,
    configFindOne: GrupoConfig.findOne,
  };

  const metadata = {
    owner: ownerJid,
    participants: [
      { id: botJid, admin: 'admin' },
      { id: ownerJid, admin: 'superadmin' },
      { id: adminJid, admin: 'admin' },
      { id: membroA, admin: null, notify: 'Membro A' },
      { id: membroB, admin: null, notify: 'Membro B' },
    ],
  };
  helpers.getGroupMetadataCached = async () => metadata;

  let estadoPersistido = null;
  let chavePersistida = null;
  ExtraState.findById = id => ({
    lean: async () => estadoPersistido ? { _id: id, value: estadoPersistido } : null,
  });
  ExtraState.findOne = filtro => ({
    lean: async () => {
      if (!estadoPersistido || filtro['value.idGrupo'] !== grupo) return null;
      const numero = filtro['value.pendencias.numero'];
      return Number.isSafeInteger(numero) &&
        estadoPersistido.status === 'aguardando_decisao' &&
        estadoPersistido.pendencias.some(item => item.numero === numero)
        ? { _id: chavePersistida, value: estadoPersistido }
        : null;
    },
  });
  ExtraState.find = filtro => ({
    lean: async () => filtro['value.idGrupo'] === grupo && estadoPersistido
      ? [{ _id: chavePersistida, value: estadoPersistido }]
      : [],
  });
  ExtraState.updateOne = async (filtro, actualizacao, opcoes = {}) => {
    if (actualizacao?.$set?.value) {
      estadoPersistido = actualizacao.$set.value;
      chavePersistida = filtro._id;
      return { modifiedCount: 1 };
    }

    let modificado = false;
    for (const [caminho, valor] of Object.entries(actualizacao?.$set || {})) {
      if (caminho === 'value.status') {
        estadoPersistido.status = valor;
        modificado = true;
        continue;
      }
      if (caminho === 'value.concluidoEm') {
        estadoPersistido.concluidoEm = valor;
        modificado = true;
        continue;
      }
      const match = caminho.match(/^value\.pendencias\.\$\[pendencia\]\.(.+)$/u);
      if (!match) continue;
      const numero = opcoes.arrayFilters?.[0]?.['pendencia.numero'];
      const status = opcoes.arrayFilters?.[0]?.['pendencia.status'];
      const item = estadoPersistido.pendencias.find(p => p.numero === numero && p.status === status);
      if (!item) continue;
      item[match[1]] = valor;
      modificado = true;
    }
    return { modifiedCount: modificado ? 1 : 0 };
  };

  AtividadeSemanal.find = () => ({
    lean: async () => [
      { idWhatsApp: membroA, mensagens: 12 },
      { idWhatsApp: membroB, mensagens: 25 },
    ],
  });
  AtividadeGrupoMembro.find = () => ({
    lean: async () => [
      { idWhatsApp: membroA, vigenciaDesde: new Date('2026-11-20T00:00:00.000Z') },
      { idWhatsApp: membroB, vigenciaDesde: new Date('2026-11-20T00:00:00.000Z') },
    ],
  });
  GrupoConfig.findOne = () => ({
    select() {
      return { lean: async () => ({ atividadeMinimaSemanal: 100, modoInterface: 'interativo' }) };
    },
  });

  const mensagens = [];
  const relayed = [];
  const remocoes = [];
  const sock = {
    user: { id: botJid },
    sendMessage: async (jid, payload) => {
      mensagens.push({ jid, payload });
      return {};
    },
    relayMessage: async (jid, message, options) => {
      relayed.push({ jid, message, options });
    },
    groupParticipantsUpdate: async (...args) => {
      remocoes.push(args);
      return [{ jid: args[1][0], status: 200 }];
    },
  };

  try {
    const caminhoServico = require.resolve('../../../src/handlers/grupo/atividade-semanal.servico');
    const caminhoDecisao = require.resolve('../../../src/handlers/grupo/atividade-semanal.decisao');
    const caminhoAgendador = require.resolve('../../../src/handlers/grupo/atividade-semanal.agendador');
    delete require.cache[caminhoServico];
    delete require.cache[caminhoDecisao];
    delete require.cache[caminhoAgendador];

    const { verificarFiscalizacao } = require('../../../src/handlers/grupo/atividade-semanal.agendador');
    const decisao = require('../../../src/handlers/grupo/atividade-semanal.decisao');
    const resultado = await verificarFiscalizacao(sock, grupo, {
      id: '2026-12-06',
      inicio: new Date('2026-12-07T00:00:00.000Z'),
      fim: new Date('2026-12-14T00:00:00.000Z'),
    });

    assert.equal(resultado.aguardandoDecisao, true);
    assert.equal(resultado.pendentes, 2);
    assert.equal(estadoPersistido.status, 'aguardando_decisao');
    assert.equal(estadoPersistido.pendencias.length, 2);
    assert.equal(remocoes.length, 0, 'o agendador não pode remover participantes');
    assert.equal(mensagens.length, 3, 'envia o aviso, a lista numerada e o seletor interativo');
    assert.equal(relayed.length, 0, 'o grupo utiliza sendMessage no Baileys atual');
    assert.deepEqual(mensagens[0].payload.mentions.sort(), [ownerJid, adminJid, botJid].sort());
    assert.match(mensagens[0].payload.text, /DECISÃO DOS ADMINISTRADORES/u);
    assert.match(mensagens[0].payload.text, /\/remover NÚMERO/u);
    assert.match(mensagens[1].payload.text, /1 - \*Membro A\*/u);
    assert.match(mensagens[1].payload.text, /2 - \*Membro B\*/u);

    const botao = mensagens[2].payload.interactive.nativeFlow.buttons[0];
    assert.equal(botao.type, 'single_select');
    const opcoes = botao.sections[0].rows;
    assert.deepEqual(opcoes.map(item => item.id), [
      'tico:atividade:remover:1', 'tico:atividade:manter:1',
      'tico:atividade:remover:2', 'tico:atividade:manter:2',
    ]);
    assert.deepEqual(opcoes.map(item => item.title), [
      'Remover 1 - Membro A', 'Manter 1 - Membro A',
      'Remover 2 - Membro B', 'Manter 2 - Membro B',
    ]);

    const numeroA = estadoPersistido.pendencias.find(item => item.idWhatsApp === membroA).numero;
    const numeroB = estadoPersistido.pendencias.find(item => item.idWhatsApp === membroB).numero;

    const mantido = await decisao.decidirRemocaoSemanal(sock, grupo, numeroB, 'manter', adminJid);
    assert.equal(mantido.mantido, true);
    assert.equal(estadoPersistido.pendencias.find(item => item.numero === numeroB).status, 'mantido');
    assert.equal(remocoes.length, 0, 'a decisão de manter não pode chamar a API de remoção');

    const removido = await decisao.decidirRemocaoSemanal(sock, grupo, numeroA, 'remover', adminJid);
    assert.equal(removido.removido, true);
    assert.equal(estadoPersistido.pendencias.find(item => item.numero === numeroA).status, 'removido');
    assert.equal(remocoes.length, 1);
    assert.deepEqual(remocoes[0], [grupo, [membroA], 'remove']);
    assert.ok(mensagens.some(item => /REMOÇÃO APROVADA E CONFIRMADA/u.test(item.payload.text)));

    const repetida = await decisao.decidirRemocaoSemanal(sock, grupo, numeroA, 'remover', adminJid);
    assert.equal(repetida.naoEncontrado, true);
    assert.equal(remocoes.length, 1, 'um número já decidido não pode disparar uma segunda remoção');
  } finally {
    helpers.getGroupMetadataCached = originais.metadata;
    ExtraState.findById = originais.extraFindById;
    ExtraState.findOne = originais.extraFindOne;
    ExtraState.find = originais.extraFind;
    ExtraState.updateOne = originais.extraUpdateOne;
    AtividadeSemanal.find = originais.atividadeFind;
    AtividadeGrupoMembro.find = originais.membroFind;
    GrupoConfig.findOne = originais.configFindOne;
    delete require.cache[require.resolve('../../../src/handlers/grupo/atividade-semanal.servico')];
    delete require.cache[require.resolve('../../../src/handlers/grupo/atividade-semanal.decisao')];
    delete require.cache[require.resolve('../../../src/handlers/grupo/atividade-semanal.agendador')];
  }
});