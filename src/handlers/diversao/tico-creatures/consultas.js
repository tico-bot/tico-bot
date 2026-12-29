'use strict';

const catalogo = require('../../../config/tico-creatures');
const { regexNome } = require('../../../utils/formatting/text-search');
const { formatarNumeroBR } = require('../../../utils/numberFormat');
const { calcularProgressoCriatura, calcularAtributosDesenvolvidos } = require('../../../utils/games/tico-creatures/progressao');
const {atributosBaseCriatura,obterForma}=require('../../../config/tico-creatures/desenvolvimento');
const {resumirCuidados}=require('../../../utils/games/tico-creatures/cuidados-regras');
const { logError } = require('../../../utils/logging');
const Creature = require('../../../models/games/tico-creatures/Creature');
const CreatureCollection = require('../../../models/games/tico-creatures/CreatureCollection');
const {
  getSenderJid,
  resolveMessageIdentity,
  normalizarJidUsuario,
  isGroupJid,
  normalizarJid,
} = require('../../../utils/identity');
const {
  formatarCartaoCriatura,
  formatarFichaCriatura,
  enviarFichaComArte,
  formatarFeedbackCriatura,
  textoSeguro,
} = require('./mensagens');

const { normalizarContexto } = require('../../../utils/games/tico-creatures/contexto');
const TAMANHO_PAGINA = 10;

function criarConsultas({
  CreatureModel = Creature,
  CreatureCollectionModel = CreatureCollection,
} = {}) {
  const criarFiltro = normalizarContexto;

  async function consultarColecao(ownerKey, groupId, pagina = 1, { busca = null } = {}) {
    const filtro = criarFiltro(ownerKey, groupId);
    const page = Number(pagina);
    if (!Number.isSafeInteger(page) || page < 1 || page > 10000) {
      throw new RangeError('A página deve ser um número inteiro positivo.');
    }

    const termo = busca === null ? null : String(busca).normalize("NFC").trim();
    if (termo !== null && (termo.length < 2 || termo.length > 80 || /[\u0000-\u001f\u007f]/u.test(termo))) throw new RangeError("A busca deve ter de 2 a 80 caracteres.");
    const where = termo ? { ...filtro, $or: [ { speciesId: { $in: catalogo.buscarEspecies(termo).map(e => e.speciesId) } }, { nickname: regexNome(termo) } ] } : filtro;
    const deslocamento = (page - 1) * TAMANHO_PAGINA;
    const leitura = CreatureModel.find(where)
      .sort({ createdAt: 1, _id: 1 })
      .skip(deslocamento)
      .limit(TAMANHO_PAGINA)
      .lean();

    const [criaturas, total, colecao, speciesIds, totalColecao] = await Promise.all([
      leitura,
      CreatureModel.countDocuments(where),
      CreatureCollectionModel.findOne(filtro).lean(),
      typeof CreatureModel.distinct === 'function' ? consultarEspeciesDaColecao(filtro.ownerKey, filtro.groupId) : [],
      termo ? CreatureModel.countDocuments(filtro) : null,
    ]);
    const itens = Array.isArray(criaturas) ? criaturas : [];
    // Não trocar a numeração real da coleção ao filtrar: ações existentes usam
    // a ordem de aquisição, inclusive treino e equipe.
    const posicoes = termo ? await Promise.all(itens.map(async criatura =>
      1 + await CreatureModel.countDocuments({
        ...filtro,
        $or: [{ createdAt: { $lt: criatura.createdAt } }, { createdAt: criatura.createdAt, _id: { $lt: criatura._id } }],
      })
    )) : itens.map((_, i) => deslocamento + i + 1);

    return {
      criaturas: itens,
      posicoes,
      speciesIds: [...new Set((speciesIds || []).filter(id => catalogo.obterEspeciePorId(id)))],
      totalColecao: totalColecao ?? total,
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

  async function consultarEspeciesDaColecao(ownerKey, groupId) {
    const filtro = criarFiltro(ownerKey, groupId);
    return CreatureModel.distinct("speciesId", filtro);
  }
  return { consultarColecao, consultarCriaturaPorIndice, consultarEspeciesDaColecao };
}

const consultas = criarConsultas();

async function resolverContextoExplorador(
  msg,
  jid,
  identityContext = null,
  resolverIdentidade = resolveMessageIdentity
) {
  const grupo = normalizarJid(jid);
  if (!isGroupJid(grupo)) return null;
  // Um contexto de grupo não pode ser utilizado para uma mensagem de outro chat.
  if (msg?.key?.remoteJid && normalizarJid(msg.key.remoteJid) !== grupo) return null;

  const remetente = normalizarJidUsuario(getSenderJid(msg));
  if (!remetente) return null;

  let identidade = identityContext;
  if (typeof identityContext === 'function') {
    const canonicalUserId = await identityContext(remetente).catch(() => null);
    identidade = { senderJid: remetente, canonicalUserId };
  } else if (!identidade || normalizarJidUsuario(identidade.senderJid) !== remetente) {
    identidade = await resolverIdentidade(msg, { strict: true }).catch(() => null);
  }

  if (identidade?.identityUnavailable === true || (typeof identityContext !== 'function' && !identidade)) return null;
  const ownerKey = normalizarJidUsuario(identidade?.canonicalUserId) || remetente;
  return { ownerKey, groupId: grupo };
}

function prefixoSeguro() {
  return '!';
}

async function responder(sock, jid, msg, texto) {
  return sock.sendMessage(jid, { text: texto }, { quoted: msg });
}

function habitatDaEspecie(especie) {
  return especie.habitatIds.map(id => catalogo.HABITATS.find(h => h.habitatId === id)?.nome).filter(Boolean).join(', ');
}

function montarFichaEspecie(especie) {
  return formatarFichaCriatura({
    titulo: '📖 FICHA DA ESPÉCIE', nome: especie.name, afinidade: especie.affinity,
    raridade: especie.rarity, ...especie.baseStats, habilidade: especie.signatureAbility.name,
    habitat: habitatDaEspecie(especie), comportamento: especie.behavior, papel: especie.role,
  });
}

function montarFichaIndividual(criatura, especie, { companheiro = false } = {}) {
  const progresso = calcularProgressoCriatura(Number(criatura.xp) || 0);
  const atributos = calcularAtributosDesenvolvidos(atributosBaseCriatura(criatura), criatura.allocatedStats || {}, progresso.nivel);
  const cuidados=resumirCuidados(criatura); const forma=obterForma(criatura.speciesId,criatura.currentFormId);
  return formatarFichaCriatura({
    nome: criatura.nickname || especie.name, especie: especie.name,
    afinidade: especie.affinity, raridade: especie.rarity,
    nivel: progresso.nivel, xp: progresso.xp, progresso: progresso.progresso,
    xpRestante: progresso.xpRestante, ...atributos,
    vinculo: cuidados.bond, temperamento:cuidados.temperamento, forma:forma?.nome, foco:criatura.trainingFocus,
    habilidade: especie.signatureAbility.name,
    habitat: habitatDaEspecie(especie), companheiro,
  });
}

async function handleBestiario(sock, msg, jid, argumento = '', prefixo = '!', dependencias = {}) {
  const termo = catalogo.normalizarBusca(argumento);
  if (termo.length > 80) return responder(sock, jid, msg, formatarFeedbackCriatura('Informe uma busca de até 80 caracteres.', 'aviso'));
  const exata = catalogo.resolverEspecieExata(termo);
  if (exata) return (dependencias.enviarFicha || enviarFichaComArte)(sock, jid, msg, exata.speciesId, montarFichaEspecie(exata));
  let especies = catalogo.buscarEspecies(termo);
  let descricao = termo ? 'Resultado da busca' : 'Catálogo completo';
  if (['minhas', 'faltam'].includes(termo)) {
    try {
      const contexto = await (dependencias.resolverContexto || resolverContextoExplorador)(msg, jid, dependencias.identityContext || null);
      if (!contexto) return responder(sock, jid, msg, formatarFeedbackCriatura('Consulte a coleção em um grupo com sua identidade confirmada.', 'aviso'));
      const ids = new Set(await (dependencias.consultarEspecies || consultas.consultarEspeciesDaColecao)(contexto.ownerKey, contexto.groupId));
      especies = catalogo.CATALOGO_ESPECIES.filter(e => termo === 'minhas' ? ids.has(e.speciesId) : !ids.has(e.speciesId));
      descricao = termo === 'minhas' ? 'Espécies na sua coleção' : 'Espécies que faltam na coleção';
    } catch (error) {
      logError('TicoCriaturas.bestiario', error);
      return responder(sock, jid, msg, formatarFeedbackCriatura('Não foi possível consultar sua coleção agora.', 'erro'));
    }
  }
  if (!especies.length) return responder(sock, jid, msg, formatarFeedbackCriatura(
    ['minhas', 'faltam'].includes(termo) ? 'Nenhuma espécie nesta categoria da sua coleção.' : 'Não encontrei espécies, afinidades, raridades ou habitats correspondentes.', 'aviso'));
  const linhas = ['🌍 *Universo:* Teralume', '📚 *' + descricao + ':* ' + especies.length + '/' + catalogo.CATALOGO_ESPECIES.length, 'Catálogo ' + catalogo.VERSAO_CATALOGO, ''];
  for (const afinidade of catalogo.AFINIDADES) {
    const grupo = especies.filter(e => e.affinity === afinidade);
    if (!grupo.length) continue;
    linhas.push('*' + afinidade.toLocaleUpperCase('pt-BR') + '*');
    for (const e of grupo) linhas.push(String(e.catalogNumber).padStart(2, '0') + '. *' + e.name + '* — ' + e.rarity);
  }
  linhas.push('', '📖 *!dex 1* · Ficha ilustrada', '🔎 *!dex chama* · Pesquisar', '🐾 *!dex minhas* / *!dex faltam*', '↩️ *!menucriaturas*');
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
  const contexto = await resolverContexto(msg, jid, dependencias.identityContext || null);
  if (!contexto) {
    return responder(sock, jid, msg, formatarFeedbackCriatura(
      'Esta coleção é vinculada ao grupo. Envie o comando dentro de um grupo do Tico.',
      'aviso'
    ));
  }

  const entrada = String(argumento || '').trim();
  const filtro = entrada.match(/^buscar\s+([^|]+?)(?:\s*\|\s*(\d{1,5}))?$/iu);
  const busca = filtro ? filtro[1].trim() : null;
  const pagina = interpretarPagina(filtro ? filtro[2] : entrada);
  if (!pagina || (busca !== null && (busca.length < 2 || busca.length > 80))) {
    return responder(sock, jid, msg, formatarFeedbackCriatura(
      'Use !criaturas [página] ou !criaturas buscar <nome, afinidade ou raridade> | 2.',
      'aviso'
    ));
  }

  try {
    const resultado = await consultarColecao(
      contexto.ownerKey,
      contexto.groupId,
      pagina,
      ...(busca ? [{ busca }] : [])
    );

    if (resultado.total === 0) {
      if (busca) return responder(sock, jid, msg, formatarFeedbackCriatura("Nenhuma criatura corresponde a esse filtro. Use !criaturas para voltar.", "info"));
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        'Sua coleção está vazia neste grupo. Use !encontro para consultar um encontro e !sintonizar para tentar capturar. Conheça as espécies com !dex.',
        'info'
      ));
    }

    if (pagina > resultado.paginas) {
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        'A sua coleção tem ' + resultado.paginas + ' página(s). Consulte ' +
        prefixoSeguro(prefixo) + 'criaturas ' + (busca ? 'buscar ' + textoSeguro(busca, 80) + ' | ' : '') + resultado.paginas + '.',
        'aviso'
      ));
    }

    const inicio = (pagina - 1) * TAMANHO_PAGINA;
    const linhas = [
      '📦 *' + (busca ? 'Encontradas' : 'Total de criaturas') + ':* ' + formatarNumeroBR(resultado.total),
      ...(Array.isArray(resultado.speciesIds) ? ['📚 *Espécies na coleção:* ' + resultado.speciesIds.length + '/' + catalogo.CATALOGO_ESPECIES.length] : []),
      ...(busca ? ['🔎 *Busca:* ' + textoSeguro(busca, 80)] : []),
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
        marcas.push('⚔️ Na equipe');
      }

      linhas.push(
        (resultado.posicoes?.[indice] ?? (inicio + indice + 1)) + '. *' + nome + '* — Nv. ' + (Number(criatura.level) || 1),
        '   Espécie: ' + textoSeguro(nomeEspecie, 40) + ' · ' +
        textoSeguro(especie?.affinity || '—', 20) + ' · ' +
        textoSeguro(especie?.rarity || '—', 20),
        '   ✨ ' + formatarNumeroBR(criatura.xp || 0) + ' XP' + (marcas.length ? ' · ' + marcas.join(' · ') : ''),
        ''
      );
    });

    linhas.push('Use *' + prefixoSeguro(prefixo) + 'ver <número>* para abrir uma ficha.');
    if (pagina < resultado.paginas) {
      linhas.push('Próxima página: *!criaturas ' + (busca ? 'buscar ' + textoSeguro(busca, 80) + ' | ' : '') + (pagina + 1) + '*.');
    }

    linhas.push('🔎 !criaturas buscar <termo>', '↩️ !menucriaturas');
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
  const contexto = await resolverContexto(msg, jid, dependencias.identityContext || null);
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

    const ficha = montarFichaIndividual(criatura, especie);
    return (dependencias.enviarFicha || enviarFichaComArte)(sock, jid, msg, especie.speciesId, ficha,{formId:criatura.currentFormId});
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
  montarFichaIndividual,
  handleBestiario,
  handleListarCriaturas,
  handleVerCriatura,
};
