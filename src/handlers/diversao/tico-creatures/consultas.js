'use strict';

const catalogo = require('../../../config/tico-creatures');
const Creature = require('../../../models/games/tico-creatures/Creature');
const CreatureCollection = require('../../../models/games/tico-creatures/CreatureCollection');
const {
  getSenderJid,
  resolveMessageIdentity,
  normalizarJidUsuario,
} = require('../../../utils/identity');
const {
  formatarCartaoCriatura,
  formatarFichaCriatura,
  formatarFeedbackCriatura,
  textoSeguro,
} = require('./mensagens');

const TAMANHO_PAGINA = 10;

function criarConsultas({
  CreatureModel = Creature,
  CreatureCollectionModel = CreatureCollection,
} = {}) {
  function criarFiltro(ownerKey, groupId) {
    const owner = normalizarJidUsuario(ownerKey);
    const grupo = typeof groupId === 'string' ? groupId.trim().toLowerCase() : '';
    if (!owner || !grupo.endsWith('@g.us')) {
      throw new TypeError('É necessário informar um proprietário e um grupo válidos.');
    }
    return { ownerKey: owner, groupId: grupo };
  }

  async function consultarColecao(ownerKey, groupId, pagina = 1) {
    const filtro = criarFiltro(ownerKey, groupId);
    const page = Number(pagina);
    if (!Number.isSafeInteger(page) || page < 1 || page > 10000) {
      throw new RangeError('A página deve ser um número inteiro positivo.');
    }

    const deslocamento = (page - 1) * TAMANHO_PAGINA;
    const leitura = CreatureModel.find(filtro)
      .sort({ createdAt: 1, _id: 1 })
      .skip(deslocamento)
      .limit(TAMANHO_PAGINA)
      .lean();

    const [criaturas, total, colecao] = await Promise.all([
      leitura,
      CreatureModel.countDocuments(filtro),
      CreatureCollectionModel.findOne(filtro).lean(),
    ]);

    return {
      criaturas: Array.isArray(criaturas) ? criaturas : [],
      total: Number.isSafeInteger(total) && total >= 0 ? total : 0,
      pagina: page,
      paginas: Math.max(1, Math.ceil((Number.isSafeInteger(total) && total >= 0 ? total : 0) / TAMANHO_PAGINA)),
      colecao: colecao || null,
    };
  }

  async function consultarCriaturaPorIndice(ownerKey, groupId, indice) {
    const filtro = criarFiltro(ownerKey, groupId);
    const numero = Number(indice);
    if (!Number.isSafeInteger(numero) || numero < 1 || numero > 1000000) {
      throw new RangeError('Informe o número de uma criatura válido.');
    }

    const leitura = CreatureModel.find(filtro)
      .sort({ createdAt: 1, _id: 1 })
      .skip(numero - 1)
      .limit(1)
      .lean();

    const [resultado, total] = await Promise.all([
      leitura,
      CreatureModel.countDocuments(filtro),
    ]);

    return {
      criatura: Array.isArray(resultado) ? resultado[0] || null : null,
      indice: numero,
      total: Number.isSafeInteger(total) && total >= 0 ? total : 0,
    };
  }

  return { consultarColecao, consultarCriaturaPorIndice };
}

const consultas = criarConsultas();

async function resolverContextoExplorador(
  msg,
  jid,
  identityContext = null,
  resolverIdentidade = resolveMessageIdentity
) {
  const grupo = typeof jid === 'string' ? jid.trim().toLowerCase() : '';
  if (!grupo.endsWith('@g.us')) return null;

  const remetente = normalizarJidUsuario(getSenderJid(msg));
  if (!remetente) return null;

  let identidade = identityContext;
  if (typeof identityContext === 'function') {
    const canonicalUserId = await identityContext(remetente).catch(() => null);
    identidade = { senderJid: remetente, canonicalUserId };
  } else if (!identidade || normalizarJidUsuario(identidade.senderJid) !== remetente) {
    identidade = await resolverIdentidade(msg).catch(() => null);
  }

  const ownerKey = normalizarJidUsuario(identidade?.canonicalUserId) || remetente;
  return { ownerKey, groupId: grupo };
}

function normalizarBusca(valor) {
  return String(valor ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .trim()
    .toLocaleLowerCase('pt-BR');
}

function prefixoSeguro() {
  return '!';
}

async function responder(sock, jid, msg, texto) {
  return sock.sendMessage(jid, { text: texto }, { quoted: msg });
}

async function handleBestiario(sock, msg, jid, argumento = '', prefixo = '!') {
  const termo = normalizarBusca(argumento);
  const especies = termo
    ? catalogo.CATALOGO_ESPECIES.filter(especie =>
      [especie.name, especie.affinity, especie.rarity]
        .some(valor => normalizarBusca(valor).includes(termo))
    )
    : catalogo.CATALOGO_ESPECIES;

  if (termo && especies.length === 0) {
    return responder(sock, jid, msg, formatarFeedbackCriatura(
      'Não encontrei espécies, afinidades ou raridades correspondentes a essa pesquisa.',
      'aviso'
    ));
  }

  const linhas = [
    '🌍 *Universo:* Teralume',
    '📚 *Espécies registadas:* ' + especies.length + (termo ? ' (resultado da busca)' : ''),
    '✦ Catálogo inicial 0.1 — conteúdo ainda provisório.',
    '',
    ...especies.map(especie =>
      especie.catalogNumber + '. *' + textoSeguro(especie.name, 40) + '* — ' +
      textoSeguro(especie.affinity, 20) + ' · ' + textoSeguro(especie.rarity, 20) +
      '\n   ✧ ' + textoSeguro(especie.signatureAbility?.name || 'Habilidade em definição', 60)
    ),
    '',
    'Use *' + prefixoSeguro(prefixo) + 'dex <termo>* para filtrar por espécie, afinidade ou raridade.',
    'No grupo, use *' + prefixoSeguro(prefixo) + 'criaturas* para ver a coleção e *' + prefixoSeguro(prefixo) + 'ver <número>* para abrir uma ficha.',
  ];

  return responder(sock, jid, msg, formatarCartaoCriatura('📚 BESTIÁRIO DE TERALUME', linhas));
}

function interpretarPagina(argumento) {
  const valor = String(argumento ?? '').trim();
  if (!valor) return 1;
  if (!/^\d{1,5}$/u.test(valor)) return null;
  const pagina = Number(valor);
  return Number.isSafeInteger(pagina) && pagina >= 1 ? pagina : null;
}

async function handleListarCriaturas(sock, msg, jid, argumento = '', prefixo = '!', dependencias = {}) {
  const resolverContexto = dependencias.resolverContexto || resolverContextoExplorador;
  const consultarColecao = dependencias.consultarColecao || consultas.consultarColecao;
  const contexto = await resolverContexto(msg, jid);
  if (!contexto) {
    return responder(sock, jid, msg, formatarFeedbackCriatura(
      'Esta coleção é vinculada ao grupo. Envie o comando dentro de um grupo do Tico.',
      'aviso'
    ));
  }

  const pagina = interpretarPagina(argumento);
  if (!pagina) {
    return responder(sock, jid, msg, formatarFeedbackCriatura(
      'Informe uma página válida. Exemplo: ' + prefixoSeguro(prefixo) + 'criaturas 2.',
      'aviso'
    ));
  }

  try {
    const resultado = await consultarColecao(
      contexto.ownerKey,
      contexto.groupId,
      pagina
    );

    if (resultado.total === 0) {
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        'A sua coleção neste grupo ainda está vazia. Use ' + prefixoSeguro(prefixo) + 'encontro para consultar uma criatura disponível e, quando houver um encontro activo, tente ' + prefixoSeguro(prefixo) + 'sintonizar. Os personagens de Tico Pets continuam separados.',
        'info'
      ));
    }

    if (pagina > resultado.paginas) {
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        'A sua coleção tem ' + resultado.paginas + ' página(s). Consulte ' +
        prefixoSeguro(prefixo) + 'criaturas ' + resultado.paginas + '.',
        'aviso'
      ));
    }

    const inicio = (pagina - 1) * TAMANHO_PAGINA;
    const linhas = [
      '📦 *Total de criaturas:* ' + resultado.total,
      '📄 *Página:* ' + pagina + '/' + resultado.paginas,
      '',
    ];

    resultado.criaturas.forEach((criatura, indice) => {
      const especie = catalogo.obterEspeciePorId(criatura.speciesId);
      const nomeEspecie = especie?.name || 'Espécie não identificada';
      const nome = textoSeguro(criatura.nickname || nomeEspecie, 40);
      const marcas = [];
      if (resultado.colecao?.companionCreatureId === criatura.creatureId) {
        marcas.push('✦ Companheiro principal');
      }
      if ((resultado.colecao?.teamCreatureIds || []).includes(criatura.creatureId)) {
        marcas.push('⚔️ Na equipa');
      }

      linhas.push(
        (inicio + indice + 1) + '. *' + nome + '* — Nv. ' + (Number(criatura.level) || 1),
        '   Espécie: ' + textoSeguro(nomeEspecie, 40) + ' · ' +
        textoSeguro(especie?.affinity || '—', 20) + ' · ' +
        textoSeguro(especie?.rarity || '—', 20),
        '   ✨ ' + (Number(criatura.xp) || 0) + ' XP' + (marcas.length ? ' · ' + marcas.join(' · ') : ''),
        ''
      );
    });

    linhas.push('Use *' + prefixoSeguro(prefixo) + 'ver <número>* para abrir uma ficha.');
    if (pagina < resultado.paginas) {
      linhas.push('Próxima página: *' + prefixoSeguro(prefixo) + 'criaturas ' + (pagina + 1) + '*.');
    }

    return responder(sock, jid, msg, formatarCartaoCriatura('🐾 SUA COLEÇÃO DE CRIATURAS', linhas));
  } catch (error) {
    console.error('[TicoCreatures] Falha ao consultar a coleção:', error?.message || error);
    return responder(sock, jid, msg, formatarFeedbackCriatura(
      'Não consegui consultar a sua coleção agora. Tente novamente mais tarde.',
      'erro'
    ));
  }
}

async function handleVerCriatura(sock, msg, jid, argumento = '', prefixo = '!', dependencias = {}) {
  const resolverContexto = dependencias.resolverContexto || resolverContextoExplorador;
  const consultarCriaturaPorIndice = dependencias.consultarCriaturaPorIndice || consultas.consultarCriaturaPorIndice;
  const contexto = await resolverContexto(msg, jid);
  if (!contexto) {
    return responder(sock, jid, msg, formatarFeedbackCriatura(
      'As fichas individuais são vinculadas à coleção do grupo. Envie o comando dentro de um grupo do Tico.',
      'aviso'
    ));
  }

  const indice = interpretarPagina(argumento);
  if (!indice) {
    return responder(sock, jid, msg, formatarFeedbackCriatura(
      'Use ' + prefixoSeguro(prefixo) + 'ver <número>. Consulte primeiro ' + prefixoSeguro(prefixo) + 'criaturas.',
      'aviso'
    ));
  }

  try {
    const resultado = await consultarCriaturaPorIndice(
      contexto.ownerKey,
      contexto.groupId,
      indice
    );

    if (!resultado.criatura) {
      const detalhe = resultado.total
        ? 'A sua coleção tem ' + resultado.total + ' criatura(s); o número ' + indice + ' não existe.'
        : 'A sua coleção neste grupo ainda está vazia.';
      return responder(sock, jid, msg, formatarFeedbackCriatura(detalhe, 'aviso'));
    }

    const criatura = resultado.criatura;
    const especie = catalogo.obterEspeciePorId(criatura.speciesId);
    if (!especie) {
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        'A espécie associada a esta criatura não está disponível no catálogo.',
        'erro'
      ));
    }

    const distribuicao = criatura.allocatedStats || {};
    const stats = especie.baseStats || {};
    const habitat = (especie.habitatIds || [])
      .map(id => catalogo.HABITATS.find(item => item.habitatId === id)?.nome)
      .filter(Boolean)
      .join(', ');

    const ficha = formatarFichaCriatura({
      nome: criatura.nickname || especie.name,
      especie: especie.name,
      afinidade: especie.affinity,
      raridade: especie.rarity,
      nivel: Number(criatura.level) || 1,
      xp: Number(criatura.xp) || 0,
      vigor: (Number(stats.vigor) || 0) + (Number(distribuicao.vigor) || 0),
      ataque: (Number(stats.attack) || 0) + (Number(distribuicao.attack) || 0),
      defesa: (Number(stats.defense) || 0) + (Number(distribuicao.defense) || 0),
      agilidade: (Number(stats.agility) || 0) + (Number(distribuicao.agility) || 0),
      vinculo: Number(criatura.bond) || 0,
      habilidade: especie.signatureAbility?.name || 'Em definição',
      habitat: habitat || 'A definir',
    });

    return responder(sock, jid, msg, ficha);
  } catch (error) {
    console.error('[TicoCreatures] Falha ao consultar a ficha:', error?.message || error);
    return responder(sock, jid, msg, formatarFeedbackCriatura(
      'Não consegui abrir esta ficha agora. Tente novamente mais tarde.',
      'erro'
    ));
  }
}

module.exports = {
  TAMANHO_PAGINA,
  criarConsultas,
  resolverContextoExplorador,
  handleBestiario,
  handleListarCriaturas,
  handleVerCriatura,
};
