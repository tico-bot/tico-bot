'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  RECOMPENSAS_NATAL,
  criarServicoPresentesNatal,
} = require('../../../src/services/natal/natal.presentes');

const GRUPO_A = '120363012345678901@g.us';
const GRUPO_B = '120363098765432109@g.us';
const USUARIO = '5511999999999@s.whatsapp.net';
const USUARIO_LID = '123456789012345@lid';

function lerCaminho(objeto, caminho) {
  return caminho.split('.').reduce((atual, parte) => atual?.[parte], objeto);
}

function escreverCaminho(objeto, caminho, valor) {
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
  if (esperado && typeof esperado === 'object' && !Array.isArray(esperado)) {
    if ('$in' in esperado) return esperado.$in.includes(atual);
    if ('$ne' in esperado) return Array.isArray(atual) ? !atual.includes(esperado.$ne) : atual !== esperado.$ne;
  }
  return atual === esperado;
}

function corresponde(documento, filtro) {
  return Object.entries(filtro).every(([chave, esperado]) =>
    correspondeValor(lerCaminho(documento, chave), esperado)
  );
}

function criarUsuarioFalso() {
  const usuarios = new Map();

  return {
    usuarios,
    async updateOne(filtro, atualizacao, opcoes = {}) {
      const id = filtro.idWhatsApp;
      let documento = usuarios.get(id);
      if (!documento && opcoes.upsert) {
        documento = { idWhatsApp: id, inventory: {}, natalRewardClaims: [] };
        usuarios.set(id, documento);
      }
      if (!documento || !corresponde(documento, filtro)) {
        return { matchedCount: 0, modifiedCount: 0, upsertedCount: documento ? 0 : 1 };
      }

      for (const [caminho, quantidade] of Object.entries(atualizacao.$inc || {})) {
        escreverCaminho(documento, caminho, Number(lerCaminho(documento, caminho) || 0) + quantidade);
      }
      for (const [campo, valor] of Object.entries(atualizacao.$push || {})) {
        const lista = documento[campo] || (documento[campo] = []);
        if (valor && typeof valor === 'object' && '$each' in valor) {
          lista.push(...valor.$each);
          if (Number.isFinite(valor.$slice) && valor.$slice < 0) {
            documento[campo] = lista.slice(valor.$slice);
          }
        } else {
          lista.push(valor);
        }
      }
      return { matchedCount: 1, modifiedCount: 1, upsertedCount: 0 };
    },
    findOne(filtro) {
      const consulta = {
        select() { return consulta; },
        lean: async () => {
          const documento = [...usuarios.values()].find(item => corresponde(item, filtro));
          return documento ? structuredClone(documento) : null;
        },
      };
      return consulta;
    },
  };
}

function criarExtraStateFalso() {
  const documentos = new Map();
  return {
    documentos,
    async updateOne(filtro, atualizacao, opcoes = {}) {
      let documento = documentos.get(filtro._id);
      if (!documento && opcoes.upsert) {
        documento = { _id: filtro._id, value: structuredClone(atualizacao.$setOnInsert.value) };
        documentos.set(filtro._id, documento);
        return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1, upsertedId: filtro._id };
      }
      if (!documento || !corresponde(documento, filtro)) {
        return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
      }

      for (const [caminho, valor] of Object.entries(atualizacao.$set || {})) {
        escreverCaminho(documento, caminho, structuredClone(valor));
      }
      return { matchedCount: 1, modifiedCount: 1, upsertedCount: 0 };
    },
    findById(id) {
      return { lean: async () => {
        const documento = documentos.get(id);
        return documento ? structuredClone(documento) : null;
      } };
    },
  };
}

function criarCenario({
  sortear = lista => lista.find(item => item.key === 'chocolate'),
  resolvePhoneAndJidFn = async jid => ({
    resolvedJid: jid,
    pnJid: jid.endsWith('@s.whatsapp.net') ? jid : null,
    lidJid: jid.endsWith('@lid') ? jid : null,
  }),
  resolveCanonicalUserIdFn = async jid => jid,
} = {}) {
  const Usuario = criarUsuarioFalso();
  const ExtraState = criarExtraStateFalso();
  const servico = criarServicoPresentesNatal({
    Usuario,
    ExtraState,
    normalizarJidUsuarioFn: valor => valor,
    resolvePhoneAndJidFn,
    resolveIdentityAliasesFn: async valores => valores,
    resolveCanonicalUserIdFn,
    sortearRecompensa: sortear,
    now: () => new Date('2026-12-25T12:00:00.000Z'),
    logger: { error() {} },
  });
  return { Usuario, ExtraState, servico };
}

test('entrega um item real do catálogo no inventário global do participante', async () => {
  const cenario = criarCenario();

  const resultado = await cenario.servico.resgatarPresente({
    idGrupo: GRUPO_A,
    idWhatsApp: USUARIO,
    nome: 'Felipe',
  });

  const conta = cenario.Usuario.usuarios.get(USUARIO);
  assert.equal(resultado.ok, true);
  assert.equal(resultado.jaResgatado, false);
  assert.equal(resultado.recompensa.key, 'chocolate');
  assert.equal(conta.inventory.chocolate, 1);
  assert.equal(conta.natalRewardClaims.length, 1);
  assert.equal([...cenario.ExtraState.documentos.values()][0].value.status, 'entregue');
});

test('um segundo resgate devolve o mesmo presente sem creditar outro item', async () => {
  const cenario = criarCenario();

  const primeiro = await cenario.servico.resgatarPresente({ idGrupo: GRUPO_A, idWhatsApp: USUARIO });
  const segundo = await cenario.servico.resgatarPresente({ idGrupo: GRUPO_A, idWhatsApp: USUARIO });

  assert.equal(primeiro.recompensa.key, segundo.recompensa.key);
  assert.equal(segundo.jaResgatado, true);
  assert.equal(cenario.Usuario.usuarios.get(USUARIO).inventory.chocolate, 1);
});

test('tentativas simultâneas não duplicam o crédito no inventário', async () => {
  const cenario = criarCenario();

  const resultados = await Promise.all(Array.from({ length: 12 }, () =>
    cenario.servico.resgatarPresente({ idGrupo: GRUPO_A, idWhatsApp: USUARIO }),
  ));

  assert.equal(cenario.Usuario.usuarios.get(USUARIO).inventory.chocolate, 1);
  assert.equal(cenario.Usuario.usuarios.get(USUARIO).natalRewardClaims.length, 1);
  assert.equal(resultados.every(resultado => resultado.ok), true);
  assert.equal(cenario.ExtraState.documentos.size, 1);
});

test('PN e LID da mesma conta usam uma única chave de resgate no mesmo grupo', async () => {
  const cenario = criarCenario({
    resolvePhoneAndJidFn: async jid => ({
      resolvedJid: jid === USUARIO_LID ? USUARIO : jid,
      pnJid: USUARIO,
      lidJid: USUARIO_LID,
    }),
    resolveCanonicalUserIdFn: async jid => {
      assert.equal(jid, USUARIO);
      return USUARIO_LID;
    },
  });

  const primeiro = await cenario.servico.resgatarPresente({
    idGrupo: GRUPO_A,
    idWhatsApp: USUARIO_LID,
    aliases: [USUARIO],
  });
  const segundo = await cenario.servico.resgatarPresente({
    idGrupo: GRUPO_A,
    idWhatsApp: USUARIO,
    aliases: [USUARIO_LID],
  });

  assert.equal(primeiro.recompensa.key, segundo.recompensa.key);
  assert.equal(primeiro.jaResgatado, false);
  assert.equal(segundo.jaResgatado, true);
  assert.equal(cenario.Usuario.usuarios.get(USUARIO_LID).inventory.chocolate, 1);
  assert.equal(cenario.Usuario.usuarios.get(USUARIO_LID).natalRewardClaims.length, 1);
  assert.equal(cenario.ExtraState.documentos.size, 1);
  assert.equal([...cenario.ExtraState.documentos.values()][0].value.idWhatsApp, USUARIO_LID);
});

test('o mesmo participante pode receber um prémio em grupos diferentes', async () => {
  const cenario = criarCenario();

  await cenario.servico.resgatarPresente({ idGrupo: GRUPO_A, idWhatsApp: USUARIO });
  await cenario.servico.resgatarPresente({ idGrupo: GRUPO_B, idWhatsApp: USUARIO });

  assert.equal(cenario.Usuario.usuarios.get(USUARIO).inventory.chocolate, 2);
  assert.equal(cenario.Usuario.usuarios.get(USUARIO).natalRewardClaims.length, 2);
  assert.equal(cenario.ExtraState.documentos.size, 2);
});

test('mantém recibos antigos para impedir crédito duplicado após mais de 50 resgates noutros grupos', async () => {
  const Usuario = criarUsuarioFalso();
  const ExtraStateBase = criarExtraStateFalso();
  let falharPrimeiraConfirmacao = true;
  const ExtraState = {
    async updateOne(filtro, atualizacao, opcoes) {
      if (falharPrimeiraConfirmacao && filtro['value.claimId']) {
        falharPrimeiraConfirmacao = false;
        throw new Error('falha simulada ao confirmar recibo');
      }
      return ExtraStateBase.updateOne(filtro, atualizacao, opcoes);
    },
    findById(id) {
      return ExtraStateBase.findById(id);
    },
  };
  const servico = criarServicoPresentesNatal({
    Usuario,
    ExtraState,
    normalizarJidUsuarioFn: valor => valor,
    resolvePhoneAndJidFn: async jid => ({
      resolvedJid: jid,
      pnJid: jid.endsWith('@s.whatsapp.net') ? jid : null,
      lidJid: jid.endsWith('@lid') ? jid : null,
    }),
    resolveIdentityAliasesFn: async valores => valores,
    resolveCanonicalUserIdFn: async jid => jid,
    sortearRecompensa: lista => lista.find(item => item.key === 'chocolate'),
    now: () => new Date('2026-12-25T12:00:00.000Z'),
    logger: { error() {} },
  });

  await assert.rejects(
    servico.resgatarPresente({ idGrupo: GRUPO_A, idWhatsApp: USUARIO }),
    /falha simulada ao confirmar recibo/u,
  );
  assert.equal(Usuario.usuarios.get(USUARIO).inventory.chocolate, 1);

  for (let indice = 0; indice < 55; indice += 1) {
    const idGrupo = String(120363000000000000n + BigInt(indice)) + '@g.us';
    await servico.resgatarPresente({ idGrupo, idWhatsApp: USUARIO });
  }

  const contaAntesDaRecuperacao = Usuario.usuarios.get(USUARIO);
  assert.equal(contaAntesDaRecuperacao.natalRewardClaims.length, 56);
  assert.ok(contaAntesDaRecuperacao.natalRewardClaims.includes(
    [...ExtraStateBase.documentos.values()][0].value.claimId,
  ));

  const recuperado = await servico.resgatarPresente({ idGrupo: GRUPO_A, idWhatsApp: USUARIO });

  assert.equal(recuperado.ok, true);
  assert.equal(recuperado.jaResgatado, true);
  assert.equal(Usuario.usuarios.get(USUARIO).inventory.chocolate, 56);
  assert.equal(
    [...ExtraStateBase.documentos.values()][0].value.status,
    'entregue',
  );
});

test('o catálogo de recompensas contém apenas itens existentes e categorias permitidas', () => {
  const cenario = criarCenario();
  for (const recompensa of RECOMPENSAS_NATAL) {
    assert.ok(cenario.servico.resolverItem(recompensa.key), recompensa.key + ' deve existir no catálogo');
  }
  assert.equal(cenario.servico.resolverItem('racao'), null);
  assert.equal(cenario.servico.resolverItem('papinha'), null);
  assert.equal(cenario.servico.resolverItem('item-inventado'), null);
});

test('recusa resgate fora de um grupo', async () => {
  const cenario = criarCenario();
  const resultado = await cenario.servico.resgatarPresente({
    idGrupo: USUARIO,
    idWhatsApp: USUARIO,
  });
  assert.deepEqual(resultado, { ok: false, motivo: 'GRUPO_INVALIDO' });
  const grupoMalformado = await cenario.servico.resgatarPresente({
    idGrupo: 'nao-e-um-grupo@g.us',
    idWhatsApp: USUARIO,
  });
  assert.deepEqual(grupoMalformado, { ok: false, motivo: 'GRUPO_INVALIDO' });
  assert.equal(cenario.Usuario.usuarios.size, 0);
});
