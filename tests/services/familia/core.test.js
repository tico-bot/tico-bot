'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const Filho = require('../../../src/models/Filho');
const familia = require('../../../src/services/familia');
const formatadorFilho = require('../../../src/handlers/familia/mensagens/filho');
const { ACOES_FAMILIA } = require('../../../src/services/familia/cuidados.service');

test('o novo módulo expõe as regras centrais da família', () => {
  const { REGRAS_FAMILIA } = familia.config;

  assert.equal(REGRAS_FAMILIA.CHANCE_NASCIMENTO, 0.4);
  assert.equal(REGRAS_FAMILIA.MAX_FILHOS_POR_CASAL, 3);
  assert.equal(REGRAS_FAMILIA.DIAS_REAIS_POR_ANO, 3);
  assert.equal(ACOES_FAMILIA.alimentar.cooldownMs, 30 * 60 * 1000);
  assert.equal(ACOES_FAMILIA.carinho.cooldownMs, 30 * 60 * 1000);
  assert.equal(ACOES_FAMILIA.brincar.cooldownMs, 30 * 60 * 1000);
  assert.equal(ACOES_FAMILIA.dormir.cooldownMs, 4 * 60 * 60 * 1000);
  assert.equal(ACOES_FAMILIA.dormir.descansoMs, 2 * 60 * 60 * 1000);
  assert.equal(REGRAS_FAMILIA.COOLDOWN_TENTATIVA_MS, 20 * 60 * 1000);
  assert.equal(REGRAS_FAMILIA.PRAZO_ADOCAO_MS, 15 * 60 * 1000);
  assert.equal(REGRAS_FAMILIA.INTERVALO_ATRIBUTOS_MS, 30 * 60 * 1000);
});

test('o adapter familiar delega a resolução PN/LID à API central', async () => {
  const pn = '5511999999999@s.whatsapp.net';
  const lid = '123456789012345@lid';
  const { criarServicoIdentidade } = familia.identidade;
  const chamadas = [];

  const servico = criarServicoIdentidade({
    normalizarJidUsuario: valor => typeof valor === 'string' && /@(s\.whatsapp\.net|lid)$/u.test(valor)
      ? valor.trim().toLowerCase()
      : null,
    getSenderJid: msg => msg?.key?.participant || null,
    getAlternateSenderJids: () => [lid, lid],
    resolveIdentityAliases: async (ids, options) => {
      chamadas.push({ ids, options });
      return ids.includes(pn) ? [...ids, lid, lid] : ids;
    },
  });

  assert.deepEqual(servico.normalizarListaJids([pn, pn, lid, null, 'invalido']), [pn, lid]);
  assert.equal(servico.identidadesSeSobrepoem([pn, lid], [lid]), true);
  assert.equal(servico.identidadesSeSobrepoem([pn], ['outro@s.whatsapp.net']), false);
  assert.deepEqual(await servico.resolverIdentidadesJid([pn]), [pn, lid]);

  const remetente = await servico.resolverIdentidadesRemetente({
    key: { participant: pn },
  });
  assert.deepEqual(remetente, [pn, lid]);
  assert.equal(chamadas.length, 2);
});

test('falha na API central de aliases conserva a identidade normalizada inicial', async () => {
  const { criarServicoIdentidade } = familia.identidade;
  const servico = criarServicoIdentidade({
    normalizarJidUsuario: valor => typeof valor === 'string' && valor.includes('@') ? valor : null,
    getSenderJid: msg => msg?.key?.participant || null,
    getAlternateSenderJids: () => [],
    resolveIdentityAliases: async () => { throw new Error('identity indisponível'); },
  });

  assert.deepEqual(
    await servico.resolverIdentidadesJid(['pessoa@s.whatsapp.net']),
    ['pessoa@s.whatsapp.net']
  );
});

test('os filtros de consulta mantêm o escopo do grupo e cobrem ambas as ordens do casal', () => {
  const { criarFiltroFilhosDoCasal, criarFiltroFilhosDoResponsavel } = require('../../../src/repositories/familia/filtros');
  const filtroCasal = criarFiltroFilhosDoCasal(
    'grupo@g.us',
    ['5511999999999@s.whatsapp.net', '5511999999999@s.whatsapp.net'],
    ['5521888888888@s.whatsapp.net']
  );

  assert.equal(filtroCasal.idGrupo, 'grupo@g.us');
  assert.deepEqual(filtroCasal.$or, [
    { jidA: { $in: ['5511999999999@s.whatsapp.net'] }, jidB: { $in: ['5521888888888@s.whatsapp.net'] } },
    { jidA: { $in: ['5521888888888@s.whatsapp.net'] }, jidB: { $in: ['5511999999999@s.whatsapp.net'] } },
  ]);

  assert.deepEqual(
    criarFiltroFilhosDoCasal('grupo@g.us', [], ['5521888888888@s.whatsapp.net']),
    { idGrupo: 'grupo@g.us', _id: null }
  );

  assert.deepEqual(
    criarFiltroFilhosDoResponsavel('grupo@g.us', ['5511999999999@s.whatsapp.net', '5511999999999@s.whatsapp.net']),
    {
      idGrupo: 'grupo@g.us',
      $or: [
        { jidA: { $in: ['5511999999999@s.whatsapp.net'] } },
        { jidB: { $in: ['5511999999999@s.whatsapp.net'] } },
      ],
    }
  );

  assert.deepEqual(
    criarFiltroFilhosDoResponsavel('grupo@g.us', []),
    { idGrupo: 'grupo@g.us', _id: null }
  );
});

test('a idade é obtida do virtual do model Filho, sem cálculo paralelo no service', () => {
  const nascimento = new Date(Date.now() - (16 * 24 * 60 * 60 * 1000));
  const filho = new Filho({
    jidA: '5511999999999@s.whatsapp.net',
    jidB: '5521888888888@s.whatsapp.net',
    idGrupo: 'grupo@g.us',
    nome: 'Luna',
    sexo: 'menina',
    personalidade: 'curiosa',
    nascidoEm: nascimento,
  });

  assert.equal(filho.idade, 5);
  assert.equal(filho.ultimaAtualizacaoAtributos, null);
  assert.equal(formatadorFilho.formatarIdade(filho.idade), '5 anos');

  const futuro = new Filho({
    jidA: '5511999999999@s.whatsapp.net',
    jidB: '5521888888888@s.whatsapp.net',
    idGrupo: 'grupo@g.us',
    nome: 'Theo',
    sexo: 'menino',
    personalidade: 'curioso',
    nascidoEm: new Date(Date.now() + 24 * 60 * 60 * 1000),
  });
  assert.equal(futuro.idade, 0);
  assert.equal(formatadorFilho.formatarIdade(futuro.idade), 'menos de 1 ano');
});

test('as operações de cuidado, remédio e decaimento mantêm atributos entre zero e cem', () => {
  const estado = familia.estadoFilho;
  assert.deepEqual(estado.criarAtributosIniciais(), {
    felicidade: 100, fome: 100, sono: 100, alegria: 100,
  });

  assert.deepEqual(estado.aplicarCuidado({
    felicidade: 90, fome: 10, sono: 95, alegria: 50,
  }), {
    felicidade: 100, fome: 35, sono: 100, alegria: 70,
  });

  assert.deepEqual(estado.aplicarRemedio(), {
    felicidade: 60, fome: 60, sono: 60, alegria: 60,
  });

  assert.deepEqual(estado.aplicarDecaimento({
    felicidade: 5, fome: 10, sono: 100, alegria: 0,
  }), {
    felicidade: 0, fome: 0, sono: 90, alegria: 0,
  });
  assert.deepEqual(estado.aplicarDecaimentoBlocos({
    felicidade: 100, fome: 100, sono: 100, alegria: 100,
  }, 3), {
    felicidade: 70, fome: 55, sono: 70, alegria: 70,
  });
  assert.deepEqual(estado.aplicarDecaimentoBlocos({
    felicidade: 5, fome: 10, sono: 10, alegria: 5,
  }, 10), {
    felicidade: 0, fome: 0, sono: 0, alegria: 0,
  });
  assert.equal(estado.estaDoente({ felicidade: 0 }), true);
  assert.equal(estado.estaDoente({ felicidade: 1 }), false);
});

test('a validação do nome e os formatadores de perfil são determinísticos', () => {
  const estado = familia.estadoFilho;

  assert.deepEqual(estado.validarNomeFilho(' Luna '), { valido: true, nome: 'Luna' });
  assert.equal(estado.validarNomeFilho('   ').motivo, 'nome-obrigatorio');
  assert.equal(estado.validarNomeFilho('Nome\ninválido').motivo, 'caracteres-invalidos');
  assert.equal(estado.validarNomeFilho('Nome@inválido').motivo, 'caracteres-invalidos');
  assert.equal(estado.validarNomeFilho('Nome que ultrapassa vinte caracteres').motivo, 'nome-muito-longo');
  assert.equal(formatadorFilho.formatarBarraStatus(50), '[████░░░░] 50%');
  assert.equal(formatadorFilho.formatarBarraStatus(150), '[████████] 100%');
  assert.equal(formatadorFilho.formatarBarraStatus(-1), '[░░░░░░░░] 0%');
  assert.equal(formatadorFilho.obterEmojiSexo('pessoa'), '🧑');
  assert.equal(formatadorFilho.obterEmojiSexo('menino'), '👦');
});
