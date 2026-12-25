'use strict';

const crypto = require('crypto');
const UsuarioPadrao = require('../../models/Usuario');
const ExtraStatePadrao = require('../../models/ExtraState');
const { ITENS_LOJA } = require('../../config/economia');
const {
  normalizarJidUsuario,
  isGroupJid,
  resolvePhoneAndJid,
  resolveIdentityAliases,
  resolveCanonicalUserId,
} = require('../../utils/identity');

const PREFIXO_RESGATE = 'natal:presente:v1:';
const RECOMPENSAS_NATAL = Object.freeze([
  Object.freeze({ key: 'chocolate', emoji: '🍫' }),
  Object.freeze({ key: 'pizza', emoji: '🍕' }),
  Object.freeze({ key: 'bolo', emoji: '🎂' }),
  Object.freeze({ key: 'refrigerante', emoji: '🥤' }),
  Object.freeze({ key: 'flores', emoji: '🌹' }),
  Object.freeze({ key: 'carta', emoji: '💌' }),
  Object.freeze({ key: 'morango', emoji: '🍓' }),
  Object.freeze({ key: 'vela', emoji: '🕯️' }),
  Object.freeze({ key: 'urso', emoji: '🧸' }),
  Object.freeze({ key: 'caixa', emoji: '🎁' }),
  Object.freeze({ key: 'trofeu', emoji: '🏆' }),
  Object.freeze({ key: 'pocaoenergia', emoji: '🧪' }),
  Object.freeze({ key: 'gema', emoji: '💎' }),
  Object.freeze({ key: 'cristal', emoji: '🔮' }),
  Object.freeze({ key: 'camiseta', emoji: '👕' }),
  Object.freeze({ key: 'sapato', emoji: '👟' }),
]);

function criarChaveResgate(idGrupo, idWhatsApp) {
  const hash = crypto
    .createHash('sha256')
    .update(String(idGrupo) + '|' + String(idWhatsApp))
    .digest('hex');
  return PREFIXO_RESGATE + hash;
}

function criarServicoPresentesNatal({
  Usuario = UsuarioPadrao,
  ExtraState = ExtraStatePadrao,
  itensLoja = ITENS_LOJA,
  recompensas = RECOMPENSAS_NATAL,
  normalizarJidUsuarioFn = normalizarJidUsuario,
  isGroupJidFn = isGroupJid,
  resolvePhoneAndJidFn = resolvePhoneAndJid,
  resolveIdentityAliasesFn = resolveIdentityAliases,
  resolveCanonicalUserIdFn = resolveCanonicalUserId,
  sortearRecompensa = lista => lista[Math.floor(Math.random() * lista.length)],
  now = () => new Date(),
  logger = console,
} = {}) {
  if (!Usuario || typeof Usuario.updateOne !== 'function' || typeof Usuario.findOne !== 'function') {
    throw new TypeError('O serviço de presentes precisa do modelo Usuario.');
  }
  if (!ExtraState || typeof ExtraState.updateOne !== 'function' || typeof ExtraState.findById !== 'function') {
    throw new TypeError('O serviço de presentes precisa do modelo ExtraState.');
  }
  if (!Array.isArray(recompensas) || !recompensas.length) {
    throw new TypeError('O serviço de presentes precisa de uma lista de recompensas.');
  }

  function resolverItem(itemKey) {
    const item = recompensas.find(recompensa => recompensa?.key === itemKey);
    if (!item || !Object.prototype.hasOwnProperty.call(itensLoja, item.key)) return null;

    const definicao = itensLoja[item.key];
    const categoria = String(definicao?.categoria || '');
    if (!definicao?.nome || !['comida', 'especial', 'casal', 'estilo'].includes(categoria)) {
      return null;
    }

    return {
      key: item.key,
      nome: String(definicao.nome),
      emoji: String(item.emoji || '🎁'),
      categoria,
    };
  }

  function normalizarIdentidades(idWhatsApp, aliases = []) {
    const principal = normalizarJidUsuarioFn(idWhatsApp);
    if (!principal) return null;

    const listaAliases = Array.isArray(aliases) ? aliases : [aliases];
    return [...new Set([
      principal,
      ...listaAliases.map(normalizarJidUsuarioFn).filter(Boolean),
    ])];
  }

  async function resolverIdentidadeConta(identidades) {
    let expandidas = [...identidades];
    try {
      const resolvidas = await resolveIdentityAliasesFn(expandidas);
      if (Array.isArray(resolvidas)) {
        expandidas = [...new Set([
          ...expandidas,
          ...resolvidas.map(normalizarJidUsuarioFn).filter(Boolean),
        ])];
      }
    } catch {
      // Os aliases já validados pelo chamador continuam disponíveis.
    }

    // A fachada central resolve PN/LID e escolhe a conta canónica do Tico.
    // Primeiro convertemos o identificador recebido para a identidade resolvida;
    // depois pedimos ao resolver central que aplique a regra oficial de conta.
    const infoIdentidade = await resolvePhoneAndJidFn(expandidas[0]);
    const identidadeBase = normalizarJidUsuarioFn(infoIdentidade?.resolvedJid) ||
      normalizarJidUsuarioFn(infoIdentidade?.pnJid) ||
      expandidas[0];
    const idConta = normalizarJidUsuarioFn(
      await resolveCanonicalUserIdFn(identidadeBase),
    );
    if (!idConta) {
      throw new Error('Não foi possível resolver a identidade canónica do participante.');
    }

    const identidadesResolvidas = [
      ...expandidas,
      normalizarJidUsuarioFn(infoIdentidade?.resolvedJid),
      normalizarJidUsuarioFn(infoIdentidade?.pnJid),
      normalizarJidUsuarioFn(infoIdentidade?.lidJid),
      idConta,
    ].filter(Boolean);

    return {
      idConta,
      identidades: [...new Set(identidadesResolvidas)],
    };
  }

  async function obterResgate({ idGrupo, idWhatsApp, identidades, nome = '' }) {
    const chave = criarChaveResgate(idGrupo, idWhatsApp);
    const itemSorteado = sortearRecompensa(recompensas);
    const itemInicial = resolverItem(itemSorteado?.key);

    if (!itemInicial) throw new Error('A recompensa sorteada não pertence ao catálogo permitido.');

    const dataCriacao = now();
    const valorInicial = {
      tipo: 'presente_natal',
      versao: 1,
      claimId: chave.slice(PREFIXO_RESGATE.length),
      idGrupo,
      idWhatsApp,
      identidades,
      nome: String(nome || '').slice(0, 80) || null,
      status: 'reservado',
      itemKey: itemInicial.key,
      itemNome: itemInicial.nome,
      emoji: itemInicial.emoji,
      criadoEm: dataCriacao,
      entregueEm: null,
    };

    await ExtraState.updateOne(
      { _id: chave },
      { $setOnInsert: { value: valorInicial } },
      { upsert: true },
    );

    const consulta = ExtraState.findById(chave);
    const documento = consulta?.lean ? await consulta.lean() : await consulta;
    if (documento?.value?.tipo !== 'presente_natal' || documento.value.idGrupo !== idGrupo) {
      throw new Error('O registo do presente de Natal não pôde ser validado.');
    }

    const recompensa = resolverItem(documento.value.itemKey);
    if (!recompensa || documento.value.claimId !== valorInicial.claimId) {
      throw new Error('O presente guardado não corresponde ao catálogo permitido.');
    }

    return {
      chave,
      claimId: documento.value.claimId,
      documento: documento.value,
      recompensa,
    };
  }

  async function garantirConta(idConta) {
    try {
      await Usuario.updateOne(
        { idWhatsApp: idConta },
        { $setOnInsert: { idWhatsApp: idConta } },
        { upsert: true, setDefaultsOnInsert: true },
      );
    } catch (error) {
      if (error?.code !== 11000) throw error;
      // Outra operação criou a mesma conta ao mesmo tempo.
    }
  }

  async function usuarioJaRecebeu(idConta, claimId) {
    const consulta = Usuario.findOne({ idWhatsApp: idConta });
    const selecionada = consulta?.select
      ? consulta.select('+natalRewardClaims inventory')
      : consulta;
    const documento = selecionada?.lean ? await selecionada.lean() : await selecionada;
    return Array.isArray(documento?.natalRewardClaims) &&
      documento.natalRewardClaims.includes(claimId);
  }

  async function marcarEntregue(chave, claimId) {
    const dataEntrega = now();
    const resultado = await ExtraState.updateOne(
      {
        _id: chave,
        'value.tipo': 'presente_natal',
        'value.claimId': claimId,
      },
      {
        $set: {
          'value.status': 'entregue',
          'value.entregueEm': dataEntrega,
          'value.atualizadoEm': dataEntrega,
        },
      },
    );
    const modificado = Number(resultado?.modifiedCount ?? resultado?.nModified ?? 0) > 0;
    const encontrado = Number(resultado?.matchedCount ?? resultado?.n ?? 0) > 0;
    if (!modificado && !encontrado) {
      throw new Error('O presente foi creditado, mas o recibo não pôde ser finalizado.');
    }
  }

  async function creditarRecompensa(idConta, claimId, recompensa) {
    await garantirConta(idConta);

    const caminhoItem = 'inventory.' + recompensa.key;
    await Usuario.updateOne(
      {
        idWhatsApp: idConta,
        natalRewardClaims: { $ne: claimId },
      },
      {
        $inc: { [caminhoItem]: 1 },
        $push: { natalRewardClaims: claimId },
      },
    );

    // O recibo fica no mesmo documento do inventário. Assim, mesmo num Mongo
    // standalone, o crédito e a marca de idempotência são uma única escrita.
    const recebeu = await usuarioJaRecebeu(idConta, claimId);
    if (!recebeu) {
      throw new Error('Não foi possível confirmar a entrega do presente no inventário.');
    }
  }

  async function resgatarPresente({
    idGrupo,
    idWhatsApp,
    aliases = [],
    nome = '',
  } = {}) {
    if (!isGroupJidFn(idGrupo)) {
      return { ok: false, motivo: 'GRUPO_INVALIDO' };
    }

    const identidades = normalizarIdentidades(idWhatsApp, aliases);
    if (!identidades) return { ok: false, motivo: 'USUARIO_INVALIDO' };

    const identidadeConta = await resolverIdentidadeConta(identidades);
    const idConta = identidadeConta.idConta;
    const chaveResgate = await obterResgate({
      idGrupo,
      idWhatsApp: identidadeConta.idConta,
      identidades: identidadeConta.identidades,
      nome,
    });

    const { chave, claimId, documento, recompensa } = chaveResgate;
    if (documento.status === 'entregue') {
      return {
        ok: true,
        jaResgatado: true,
        recompensa,
        entregueEm: documento.entregueEm || null,
      };
    }

    const jaTinhaRecebido = await usuarioJaRecebeu(idConta, claimId);
    if (!jaTinhaRecebido) {
      await creditarRecompensa(idConta, claimId, recompensa);
    }

    try {
      await marcarEntregue(chave, claimId);
    } catch (error) {
      logger?.error?.('[Natal] O item foi creditado, mas o recibo do resgate não foi finalizado:', error?.message || error);
      throw error;
    }

    return {
      ok: true,
      jaResgatado: jaTinhaRecebido,
      recompensa,
      entregueEm: now(),
    };
  }

  return {
    resgatarPresente,
    resolverItem,
    criarChaveResgate,
  };
}

const servico = criarServicoPresentesNatal();

module.exports = {
  PREFIXO_RESGATE,
  RECOMPENSAS_NATAL,
  criarChaveResgate,
  criarServicoPresentesNatal,
  ...servico,
};
