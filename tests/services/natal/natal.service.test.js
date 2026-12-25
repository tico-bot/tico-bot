'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  criarServicoNatal,
  TIPO_EVENTO,
  TIPO_PARTICIPANTE,
} = require('../../../src/services/natal/natal.service');

const GRUPO_A = '120363012345678901@g.us';
const GRUPO_B = '120363098765432109@g.us';
const USUARIO = '5511999999999@s.whatsapp.net';

function clonar(valor) {
  return valor == null ? valor : structuredClone(valor);
}

function obterCaminho(objeto, caminho) {
  return caminho.split('.').reduce((atual, parte) => atual?.[parte], objeto);
}

function definirCaminho(objeto, caminho, valor) {
  const partes = caminho.split('.');
  let atual = objeto;
  while (partes.length > 1) {
    const parte = partes.shift();
    if (!atual[parte] || typeof atual[parte] !== 'object') atual[parte] = {};
    atual = atual[parte];
  }
  atual[partes[0]] = valor;
}

function correspondeValor(atual, esperado) {
  if (esperado && typeof esperado === 'object' && !Array.isArray(esperado) && !(esperado instanceof Date)) {
    if ('$in' in esperado) {
      const valores = Array.isArray(atual) ? atual : [atual];
      return valores.some(valor => esperado.$in.includes(valor));
    }
    if ('$gt' in esperado) return atual != null && new Date(atual).getTime() > new Date(esperado.$gt).getTime();
    if ('$lte' in esperado) return atual != null && new Date(atual).getTime() <= new Date(esperado.$lte).getTime();
    if ('$exists' in esperado) return esperado.$exists ? atual !== undefined : atual === undefined;
    return false;
  }
  return atual instanceof Date && esperado instanceof Date
    ? atual.getTime() === esperado.getTime()
    : atual === esperado;
}

function corresponde(documento, filtro) {
  for (const [chave, esperado] of Object.entries(filtro)) {
    if (chave === '$or') {
      if (!esperado.some(item => corresponde(documento, item))) return false;
      continue;
    }
    if (!correspondeValor(obterCaminho(documento, chave), esperado)) return false;
  }
  return true;
}

function criarExtraStateFalso() {
  const documentos = new Map();

  return {
    documentos,
    findById(id) {
      return { lean: async () => clonar(documentos.get(id) || null) };
    },
    findOne(filtro) {
      return {
        lean: async () => {
          const encontrado = [...documentos.values()].find(documento => corresponde(documento, filtro));
          return clonar(encontrado || null);
        },
      };
    },
    find(filtro) {
      let ordenacao = null;
      let limite = null;
      const consulta = {
        sort(valor) {
          ordenacao = valor;
          return consulta;
        },
        limit(valor) {
          limite = valor;
          return consulta;
        },
        lean: async () => {
          const encontrados = [...documentos.values()].filter(documento => corresponde(documento, filtro));
          if (ordenacao) {
            const [campo, direcao] = Object.entries(ordenacao)[0];
            encontrados.sort((a, b) => {
              const av = new Date(obterCaminho(a, campo) || 0).getTime();
              const bv = new Date(obterCaminho(b, campo) || 0).getTime();
              return (av - bv) * direcao;
            });
          }
          return clonar(limite ? encontrados.slice(0, limite) : encontrados);
        },
      };
      return consulta;
    },
    async updateOne(filtro, atualizacao, opcoes = {}) {
      let documento = documentos.get(filtro._id);
      if (!documento) {
        if (!opcoes.upsert) return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
        const valor = atualizacao.$setOnInsert?.value;
        documento = { _id: filtro._id, value: clonar(valor) };
        documentos.set(filtro._id, documento);
        return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1, upsertedId: filtro._id };
      }
      if (!corresponde(documento, filtro)) return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };

      for (const [caminho, incremento] of Object.entries(atualizacao.$inc || {})) {
        definirCaminho(documento, caminho, Number(obterCaminho(documento, caminho) || 0) + incremento);
      }
      for (const [caminho, valor] of Object.entries(atualizacao.$set || {})) {
        definirCaminho(documento, caminho, clonar(valor));
      }
      return { matchedCount: 1, modifiedCount: 1, upsertedCount: 0 };
    },
    async deleteOne(filtro) {
      const removido = documentos.delete(filtro._id);
      return { deletedCount: removido ? 1 : 0 };
    },
  };
}

function criarServico({ agora = new Date('2026-12-25T12:00:00.000Z') } = {}) {
  const ExtraState = criarExtraStateFalso();
  const servico = criarServicoNatal({
    ExtraState,
    now: () => new Date(agora),
    resolvePhoneAndJidFn: async jid => ({
      resolvedJid: jid,
      pnJid: jid.endsWith('@s.whatsapp.net') ? jid : null,
      lidJid: jid.endsWith('@lid') ? jid : null,
    }),
    resolveIdentityAliasesFn: async valores => valores,
    resolveCanonicalUserIdFn: async jid => jid,
  });
  return { ExtraState, servico };
}

test('cria o estado do evento no ExtraState existente e não duplica a criação', async () => {
  const { ExtraState, servico } = criarServico();

  const primeiro = await servico.criarEventoGrupo({ idGrupo: GRUPO_A });
  const segundo = await servico.criarEventoGrupo({ idGrupo: GRUPO_A });

  assert.equal(primeiro.ok, true);
  assert.equal(primeiro.criado, true);
  assert.equal(primeiro.evento.tipo, TIPO_EVENTO);
  assert.equal(primeiro.evento.idGrupo, GRUPO_A);
  assert.equal(primeiro.evento.totalEnfeites, 0);
  assert.equal(segundo.criado, false);
  assert.equal(ExtraState.documentos.size, 1);
});

test('recupera evento criado por outra requisição após conflito de upsert', async () => {
  const ExtraStateBase = criarExtraStateFalso();
  let simularDuplicidade = true;
  const ExtraState = {
    findById: id => ExtraStateBase.findById(id),
    async updateOne(filtro, atualizacao, opcoes) {
      const resultado = await ExtraStateBase.updateOne(filtro, atualizacao, opcoes);
      if (simularDuplicidade && opcoes?.upsert) {
        simularDuplicidade = false;
        const erro = new Error('E11000 duplicate key: outra requisição criou o evento');
        erro.code = 11000;
        throw erro;
      }
      return resultado;
    },
  };
  const servico = criarServicoNatal({
    ExtraState,
    now: () => new Date('2026-12-25T12:00:00.000Z'),
    resolvePhoneAndJidFn: async jid => ({ resolvedJid: jid }),
    resolveIdentityAliasesFn: async valores => valores,
    resolveCanonicalUserIdFn: async jid => jid,
  });

  const resultado = await servico.criarEventoGrupo({ idGrupo: GRUPO_A });

  assert.equal(resultado.ok, true);
  assert.equal(resultado.criado, false);
  assert.equal(resultado.evento.idGrupo, GRUPO_A);
  assert.equal(ExtraStateBase.documentos.size, 1);
});

test('rejeita destinos que não sejam grupos do WhatsApp', async () => {
  const { servico } = criarServico();

  assert.deepEqual(
    await servico.criarEventoGrupo({ idGrupo: USUARIO }),
    { ok: false, motivo: 'GRUPO_INVALIDO' },
  );
  assert.deepEqual(
    await servico.registrarEnfeite({ idGrupo: GRUPO_A, idWhatsApp: '5511999999999@broadcast' }),
    { ok: false, motivo: 'USUARIO_INVALIDO' },
  );
});

test('registra um enfeite uma única vez e incrementa o contador uma única vez', async () => {
  const { servico } = criarServico();
  await servico.criarEventoGrupo({ idGrupo: GRUPO_A });

  const primeiro = await servico.registrarEnfeite({
    idGrupo: GRUPO_A,
    idWhatsApp: USUARIO,
    nome: '  Felipe   ',
  });
  const segundo = await servico.registrarEnfeite({
    idGrupo: GRUPO_A,
    idWhatsApp: USUARIO,
    nome: 'Felipe',
  });

  assert.equal(primeiro.ok, true);
  assert.equal(primeiro.criado, true);
  assert.equal(primeiro.participante.nome, 'Felipe');
  assert.equal(primeiro.evento.totalEnfeites, 1);
  assert.equal(segundo.ok, true);
  assert.equal(segundo.criado, false);
  assert.equal(segundo.jaParticipava, true);
  assert.equal(segundo.evento.totalEnfeites, 1);
  assert.equal((await servico.listarEnfeites(GRUPO_A)).length, 1);
});

test('isola a participação do mesmo utilizador entre grupos diferentes', async () => {
  const { servico } = criarServico();
  await servico.criarEventoGrupo({ idGrupo: GRUPO_A });
  await servico.criarEventoGrupo({ idGrupo: GRUPO_B });

  const a = await servico.registrarEnfeite({ idGrupo: GRUPO_A, idWhatsApp: USUARIO });
  const b = await servico.registrarEnfeite({ idGrupo: GRUPO_B, idWhatsApp: USUARIO });

  assert.equal(a.criado, true);
  assert.equal(b.criado, true);
  assert.equal((await servico.listarEnfeites(GRUPO_A)).length, 1);
  assert.equal((await servico.listarEnfeites(GRUPO_B)).length, 1);
});

test('não aceita novas participações depois da data de encerramento', async () => {
  let agora = new Date('2026-12-25T12:00:00.000Z');
  const ExtraState = criarExtraStateFalso();
  const servico = criarServicoNatal({
    ExtraState,
    now: () => new Date(agora),
    resolvePhoneAndJidFn: async jid => ({ resolvedJid: jid }),
    resolveIdentityAliasesFn: async valores => valores,
    resolveCanonicalUserIdFn: async jid => jid,
  });

  await servico.criarEventoGrupo({
    idGrupo: GRUPO_A,
    dataFim: new Date('2026-12-25T13:00:00.000Z'),
  });
  agora = new Date('2026-12-25T14:00:00.000Z');

  const resultado = await servico.registrarEnfeite({ idGrupo: GRUPO_A, idWhatsApp: USUARIO });
  assert.equal(resultado.ok, false);
  assert.equal(resultado.motivo, 'EVENTO_ENCERRADO');
  assert.equal((await servico.listarEnfeites(GRUPO_A)).length, 0);
});

test('lida com várias tentativas simultâneas sem duplicar participante ou contador', async () => {
  const { servico } = criarServico();
  await servico.criarEventoGrupo({ idGrupo: GRUPO_A });

  const resultados = await Promise.all(Array.from({ length: 12 }, () =>
    servico.registrarEnfeite({ idGrupo: GRUPO_A, idWhatsApp: USUARIO }),
  ));

  assert.equal(resultados.filter(resultado => resultado.criado).length, 1);
  assert.equal(resultados.filter(resultado => resultado.jaParticipava).length, 11);
  assert.equal((await servico.obterEventoGrupo(GRUPO_A)).totalEnfeites, 1);
  assert.equal((await servico.listarEnfeites(GRUPO_A)).length, 1);
});

test('reconhece PN e LID mapeados como a mesma pessoa', async () => {
  const ExtraState = criarExtraStateFalso();
  const PN = '5511999999999@s.whatsapp.net';
  const LID = '123456789012345@lid';
  const servico = criarServicoNatal({
    ExtraState,
    now: () => new Date('2026-12-25T12:00:00.000Z'),
    resolvePhoneAndJidFn: async jid => ({ resolvedJid: jid.endsWith('@lid') ? PN : jid }),
    resolveIdentityAliasesFn: async valores => [...new Set([...valores, PN, LID])],
    resolveCanonicalUserIdFn: async jid => jid === PN ? LID : jid,
  });

  await servico.criarEventoGrupo({ idGrupo: GRUPO_A });
  const porPn = await servico.registrarEnfeite({ idGrupo: GRUPO_A, idWhatsApp: PN });
  const porLid = await servico.registrarEnfeite({ idGrupo: GRUPO_A, idWhatsApp: LID });

  assert.equal(porPn.criado, true);
  assert.equal(porPn.participante.idWhatsApp, LID);
  assert.equal(porLid.criado, false);
  assert.equal(porLid.jaParticipava, true);
  assert.equal(porLid.participante.idWhatsApp, LID);
  assert.equal((await servico.obterEventoGrupo(GRUPO_A)).totalEnfeites, 1);
});

test('configura o período e impede alterar o início depois da primeira participação', async () => {
  const { servico } = criarServico();
  const inicio = new Date('2026-12-25T11:00:00.000Z');
  const fim = new Date('2026-12-25T14:00:00.000Z');

  const configuracao = await servico.atualizarPeriodoEventoGrupo({
    idGrupo: GRUPO_A,
    dataInicio: inicio,
    dataFim: fim,
  });

  assert.equal(configuracao.ok, true);
  assert.equal(configuracao.criado, true);
  assert.equal(new Date(configuracao.evento.dataInicio).getTime(), inicio.getTime());
  assert.equal(new Date(configuracao.evento.dataFim).getTime(), fim.getTime());

  const participacao = await servico.registrarEnfeite({
    idGrupo: GRUPO_A,
    idWhatsApp: USUARIO,
  });
  assert.equal(participacao.criado, true);

  const inicioAlterado = await servico.atualizarPeriodoEventoGrupo({
    idGrupo: GRUPO_A,
    dataInicio: new Date('2026-12-25T10:59:00.000Z'),
    dataFim: new Date('2026-12-25T15:00:00.000Z'),
  });
  assert.equal(inicioAlterado.ok, false);
  assert.equal(inicioAlterado.motivo, 'EVENTO_JA_INICIADO');

  const prazoEstendido = await servico.atualizarPeriodoEventoGrupo({
    idGrupo: GRUPO_A,
    dataInicio: inicio,
    dataFim: new Date('2026-12-25T15:00:00.000Z'),
  });
  assert.equal(prazoEstendido.ok, true);
  assert.equal(new Date(prazoEstendido.evento.dataFim).toISOString(), '2026-12-25T15:00:00.000Z');
});

test('não permite participar antes da data de início agendada', async () => {
  const { servico } = criarServico();
  await servico.criarEventoGrupo({
    idGrupo: GRUPO_A,
    dataInicio: new Date('2026-12-25T13:00:00.000Z'),
    dataFim: new Date('2026-12-25T15:00:00.000Z'),
  });

  const resultado = await servico.registrarEnfeite({
    idGrupo: GRUPO_A,
    idWhatsApp: USUARIO,
  });

  assert.equal(resultado.ok, false);
  assert.equal(resultado.motivo, 'EVENTO_NAO_INICIADO');
  assert.equal((await servico.listarEnfeites(GRUPO_A)).length, 0);
});

test('encerra automaticamente por prazo e persiste o total final sem duplicar o fechamento', async () => {
  let agora = new Date('2026-12-25T12:00:00.000Z');
  const ExtraState = criarExtraStateFalso();
  const servico = criarServicoNatal({
    ExtraState,
    now: () => new Date(agora),
    resolvePhoneAndJidFn: async jid => ({ resolvedJid: jid }),
    resolveIdentityAliasesFn: async valores => valores,
    resolveCanonicalUserIdFn: async jid => jid,
  });

  await servico.criarEventoGrupo({
    idGrupo: GRUPO_A,
    dataInicio: new Date('2026-12-25T11:00:00.000Z'),
    dataFim: new Date('2026-12-25T13:00:00.000Z'),
  });
  await servico.registrarEnfeite({ idGrupo: GRUPO_A, idWhatsApp: USUARIO });

  agora = new Date('2026-12-25T14:00:00.000Z');
  const encerrado = await servico.obterEventoGrupo(GRUPO_A);
  const encerradoNovamente = await servico.obterEventoGrupo(GRUPO_A);

  assert.equal(encerrado.status, 'encerrado');
  assert.equal(encerrado.motivoEncerramento, 'prazo');
  assert.equal(new Date(encerrado.encerradoEm).toISOString(), '2026-12-25T14:00:00.000Z');
  assert.equal(encerrado.totalEnfeitesFinal, 1);
  assert.equal(encerradoNovamente.totalEnfeitesFinal, 1);
  assert.equal((await servico.listarEnfeites(GRUPO_A)).length, 1);
});

test('encerramento manual é idempotente e bloqueia novas participações', async () => {
  const { servico } = criarServico();
  await servico.criarEventoGrupo({ idGrupo: GRUPO_A });
  await servico.registrarEnfeite({ idGrupo: GRUPO_A, idWhatsApp: USUARIO });

  const primeiro = await servico.encerrarEventoGrupo({ idGrupo: GRUPO_A });
  const segundo = await servico.encerrarEventoGrupo({ idGrupo: GRUPO_A });
  const novaParticipacao = await servico.registrarEnfeite({
    idGrupo: GRUPO_A,
    idWhatsApp: '5511888888888@s.whatsapp.net',
  });

  assert.equal(primeiro.ok, true);
  assert.equal(primeiro.encerrado, true);
  assert.equal(primeiro.evento.motivoEncerramento, 'manual');
  assert.equal(primeiro.evento.totalEnfeitesFinal, 1);
  assert.equal(segundo.ok, true);
  assert.equal(segundo.jaEncerrado, true);
  assert.equal(novaParticipacao.ok, false);
  assert.equal(novaParticipacao.motivo, 'EVENTO_ENCERRADO');
});


test('encerramento simultâneo à participação mantém contador e lista consistentes', async () => {
  const { servico } = criarServico();
  await servico.criarEventoGrupo({ idGrupo: GRUPO_A });

  const [participacao, encerramento] = await Promise.all([
    servico.registrarEnfeite({ idGrupo: GRUPO_A, idWhatsApp: USUARIO }),
    servico.encerrarEventoGrupo({ idGrupo: GRUPO_A }),
  ]);

  const eventoFinal = await servico.obterEventoGrupo(GRUPO_A);
  const participantes = await servico.listarEnfeites(GRUPO_A);
  assert.equal(encerramento.ok, true);
  assert.equal(eventoFinal.status, 'encerrado');
  assert.equal(eventoFinal.totalEnfeitesFinal, participantes.length);
  assert.equal(participacao.ok, participantes.length === 1);
  assert.equal(eventoFinal.totalEnfeitesFinal, participacao.ok ? 1 : 0);
});


test('lista avisos automáticos pendentes e marca o envio uma única vez', async () => {
  let agora = new Date('2026-12-25T12:00:00.000Z');
  const ExtraState = criarExtraStateFalso();
  const servico = criarServicoNatal({
    ExtraState,
    now: () => new Date(agora),
    resolvePhoneAndJidFn: async jid => ({ resolvedJid: jid }),
    resolveIdentityAliasesFn: async valores => valores,
    resolveCanonicalUserIdFn: async jid => jid,
  });

  await servico.criarEventoGrupo({
    idGrupo: GRUPO_A,
    dataInicio: new Date('2026-12-25T11:00:00.000Z'),
    dataFim: new Date('2026-12-25T13:00:00.000Z'),
  });
  await servico.criarEventoGrupo({
    idGrupo: GRUPO_B,
    dataInicio: new Date('2026-12-25T11:00:00.000Z'),
    dataFim: new Date('2026-12-25T15:00:00.000Z'),
  });
  await servico.registrarEnfeite({ idGrupo: GRUPO_A, idWhatsApp: USUARIO });

  agora = new Date('2026-12-25T14:00:00.000Z');
  await servico.obterEventoGrupo(GRUPO_A);
  const pendentes = await servico.listarAnunciosEncerramentoPendentes(20);

  assert.equal(pendentes.length, 1);
  assert.equal(pendentes[0].idGrupo, GRUPO_A);
  assert.equal(pendentes[0].totalEnfeitesFinal, 1);

  const primeiro = await servico.marcarAnuncioEncerramentoEnviado(GRUPO_A);
  const segundo = await servico.marcarAnuncioEncerramentoEnviado(GRUPO_A);

  assert.equal(primeiro.ok, true);
  assert.equal(primeiro.marcado, true);
  assert.equal(segundo.ok, true);
  assert.equal(segundo.jaMarcado, true);
  assert.equal((await servico.listarAnunciosEncerramentoPendentes()).length, 0);
});

test('não agenda anúncio automático para encerramento manual', async () => {
  const { servico } = criarServico();
  await servico.criarEventoGrupo({ idGrupo: GRUPO_A });
  await servico.encerrarEventoGrupo({ idGrupo: GRUPO_A, motivo: 'manual' });

  assert.deepEqual(await servico.listarAnunciosEncerramentoPendentes(), []);
});


test('agendador encerra eventos vencidos mesmo sem nova interação no grupo', async () => {
  let agora = new Date('2026-12-25T12:00:00.000Z');
  const ExtraState = criarExtraStateFalso();
  const servico = criarServicoNatal({
    ExtraState,
    now: () => new Date(agora),
    resolvePhoneAndJidFn: async jid => ({ resolvedJid: jid }),
    resolveIdentityAliasesFn: async valores => valores,
    resolveCanonicalUserIdFn: async jid => jid,
  });

  await servico.criarEventoGrupo({
    idGrupo: GRUPO_A,
    dataInicio: new Date('2026-12-25T11:00:00.000Z'),
    dataFim: new Date('2026-12-25T13:00:00.000Z'),
  });
  await servico.registrarEnfeite({ idGrupo: GRUPO_A, idWhatsApp: USUARIO });
  agora = new Date('2026-12-25T14:00:00.000Z');

  const primeiroCiclo = await servico.encerrarEventosVencidos(50);
  const segundoCiclo = await servico.encerrarEventosVencidos(50);
  const evento = await servico.obterEventoGrupo(GRUPO_A);

  assert.deepEqual(primeiroCiclo, { encontrados: 1, encerrados: 1 });
  assert.deepEqual(segundoCiclo, { encontrados: 0, encerrados: 0 });
  assert.equal(evento.status, 'encerrado');
  assert.equal(evento.motivoEncerramento, 'prazo');
  assert.equal(evento.totalEnfeitesFinal, 1);
  assert.equal((await servico.listarAnunciosEncerramentoPendentes()).length, 1);
});


test('encerramento por prazo respeita extensão concorrente da data final', async () => {
  let agora = new Date('2026-12-25T12:00:00.000Z');
  const ExtraState = criarExtraStateFalso();
  const servico = criarServicoNatal({
    ExtraState,
    now: () => new Date(agora),
    resolvePhoneAndJidFn: async jid => ({ resolvedJid: jid }),
    resolveIdentityAliasesFn: async valores => valores,
    resolveCanonicalUserIdFn: async jid => jid,
  });

  await servico.criarEventoGrupo({
    idGrupo: GRUPO_A,
    dataInicio: new Date('2026-12-25T11:00:00.000Z'),
    dataFim: new Date('2026-12-25T13:00:00.000Z'),
  });
  agora = new Date('2026-12-25T14:00:00.000Z');

  const originalUpdateOne = ExtraState.updateOne.bind(ExtraState);
  let estendeuPrazo = false;
  ExtraState.updateOne = async (filtro, atualizacao, opcoes) => {
    if (
      !estendeuPrazo &&
      filtro['value.status'] === 'ativo' &&
      atualizacao.$set?.['value.status'] === 'encerrado'
    ) {
      estendeuPrazo = true;
      const documento = ExtraState.documentos.get(filtro._id);
      documento.value.dataFim = new Date('2026-12-25T15:00:00.000Z');
    }
    return originalUpdateOne(filtro, atualizacao, opcoes);
  };

  const resultado = await servico.encerrarEventosVencidos(50);
  const evento = await servico.obterEventoGrupo(GRUPO_A);

  assert.deepEqual(resultado, { encontrados: 1, encerrados: 0 });
  assert.equal(evento.status, 'ativo');
  assert.equal(evento.motivoEncerramento, undefined);
  assert.equal(evento.dataFim.toISOString(), '2026-12-25T15:00:00.000Z');
});
