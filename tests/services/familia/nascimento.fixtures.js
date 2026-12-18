'use strict';

const {
  criarNascimentoService,
} = require('../../../src/services/familia').nascimento;
const {
  criarCapacidadeService,
} = require('../../../src/services/familia').capacidade;

const GRUPO = '120363000000000101@g.us';
const OUTRO_GRUPO = '120363000000000202@g.us';
const PN_A = '5511999999991@s.whatsapp.net';
const LID_A = '123456789012345@lid';
const PN_B = '5511999999992@s.whatsapp.net';
const PN_C = '5511999999993@s.whatsapp.net';
const AGORA = new Date('2026-12-18T16:00:00.000Z');
const COOLDOWN = 20 * 60 * 1000;

function criarIdentidade() {
  const normalizarListaJids = valores => {
    const lista = Array.isArray(valores) ? valores : [valores];
    return [...new Set(lista.filter(value =>
      typeof value === 'string' && /@(s\.whatsapp\.net|lid)$/u.test(value)
    ))];
  };
  const aliases = {
    [PN_A]: [PN_A, LID_A],
    [LID_A]: [LID_A, PN_A],
  };

  return {
    normalizarListaJids,
    resolverIdentidadesJid: async valores => {
      const principal = normalizarListaJids(valores)[0];
      return normalizarListaJids(aliases[principal] || [principal]);
    },
    identidadesSeSobrepoem: (idsA, idsB) => {
      const a = new Set(normalizarListaJids(idsA));
      return normalizarListaJids(idsB).some(id => a.has(id));
    },
  };
}

function criarFamiliaFake({
  casal = true,
  actorIds = null,
  resolverCasalAtual = null,
} = {}) {
  const identidade = criarIdentidade();
  const chamadas = [];

  return {
    chamadas,
    identidade,
    async resolverCasalAtual(args) {
      chamadas.push(args);
      if (resolverCasalAtual) return resolverCasalAtual(args);
      if (!casal) return { identidadesParticipante: actorIds || [PN_A], casalAtual: null };

      const remetente = args.msg?.key?.participant;
      const ids = actorIds || await identidade.resolverIdentidadesJid([remetente]);
      return {
        identidadesParticipante: ids,
        casalAtual: {
          jidA: PN_A,
          jidB: PN_B,
          identidadesA: [PN_A, LID_A],
          identidadesB: [PN_B],
          tipo: 'casamento',
        },
      };
    },
  };
}

function criarUsuarioRepository({
  ultimas = {},
  forcarReservaFalha = false,
} = {}) {
  const chamadas = { obter: [], reservar: [] };
  const estado = new Map(Object.entries(ultimas));

  return {
    chamadas,
    estado,
    async obterUltimaTentativaFilho({ idUsuario }) {
      chamadas.obter.push(idUsuario);
      return estado.get(idUsuario) || null;
    },
    async reservarCooldownTentativaFilho({ idUsuario, agora, cooldownMs }) {
      chamadas.reservar.push({ idUsuario, agora, cooldownMs });
      if (forcarReservaFalha) {
        return {
          reservado: false,
          ultimaTentativaFilho: estado.get(idUsuario) || null,
        };
      }
      const ultima = estado.get(idUsuario);
      if (ultima && agora.getTime() - new Date(ultima).getTime() < cooldownMs) {
        return { reservado: false, ultimaTentativaFilho: ultima };
      }
      estado.set(idUsuario, new Date(agora));
      return { reservado: true, ultimaTentativaFilho: new Date(agora) };
    },
  };
}

function criarFilhoRepository({ total = 0, atrasoCriacao = 0 } = {}) {
  const chamadas = { contar: [], criar: [] };
  const filhos = [];

  return {
    chamadas,
    filhos,
    async contarPorCasal(args) {
      chamadas.contar.push(args);
      return total + filhos.length;
    },
    async criar(dados) {
      chamadas.criar.push(dados);
      if (atrasoCriacao) await new Promise(resolve => setTimeout(resolve, atrasoCriacao));
      const filho = { _id: 'filho-' + (filhos.length + 1), ...dados };
      filhos.push(filho);
      return filho;
    },
  };
}

function criarService({
  familia,
  usuarioRepository,
  filhoRepository,
  random = () => 0.1,
  capacidadeService,
  modoRepublicaAtivo,
  registrarLicencasNascimento,
  now = () => new Date(AGORA),
} = {}) {
  const familiaUsada = familia || criarFamiliaFake();
  const identidade = familiaUsada.identidade || criarIdentidade();

  return criarNascimentoService({
    familiaService: familiaUsada,
    identidade,
    capacidadeService: capacidadeService || criarCapacidadeService({ identidade }),
    usuarioRepository: usuarioRepository || criarUsuarioRepository(),
    filhoRepository: filhoRepository || criarFilhoRepository(),
    now,
    random,
    modoRepublicaAtivo,
    registrarLicencasNascimento,
  });
}

module.exports = {
  GRUPO,
  OUTRO_GRUPO,
  PN_A,
  LID_A,
  PN_B,
  PN_C,
  AGORA,
  COOLDOWN,
  criarIdentidade,
  criarFamiliaFake,
  criarUsuarioRepository,
  criarFilhoRepository,
  criarService,
  criarCapacidadeService,
};
