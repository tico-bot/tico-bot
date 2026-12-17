'use strict';

// Regras puras de progressão de Tico Creatures.
// Não importa modelos, socket, handlers ou os utilitários do Tico Pets.

const NIVEL_INICIAL = 1;
const NIVEL_MAXIMO = 100;
const PONTOS_POR_MARCO = 5;
const MAXIMO_POR_ATRIBUTO = 8;

const ATRIBUTOS = Object.freeze([
  'vigor',
  'attack',
  'defense',
  'agility',
]);

const PATENTES_EXPLORADOR = Object.freeze([
  { rankId: 'iniciante', nome: 'Iniciante', xpNecessario: 0 },
  { rankId: 'observador', nome: 'Observador', xpNecessario: 250 },
  { rankId: 'rastreador', nome: 'Rastreador', xpNecessario: 700 },
  { rankId: 'pesquisador', nome: 'Pesquisador', xpNecessario: 1400 },
  { rankId: 'cartografo', nome: 'Cartógrafo', xpNecessario: 2400 },
  { rankId: 'guardiao-da-ressonancia', nome: 'Guardião da Ressonância', xpNecessario: 3800 },
].map(item => Object.freeze(item)));

function validarInteiroNaoNegativo(valor, nome) {
  if (!Number.isSafeInteger(valor) || valor < 0) {
    throw new RangeError(nome + ' deve ser um inteiro seguro igual ou superior a zero.');
  }
  return valor;
}

function validarNivel(nivel) {
  if (!Number.isInteger(nivel) || nivel < NIVEL_INICIAL || nivel > NIVEL_MAXIMO) {
    throw new RangeError('Nível deve ser um inteiro entre 1 e ' + NIVEL_MAXIMO + '.');
  }
  return nivel;
}

// XP acumulado necessário para alcançar o nível indicado.
function xpTotalParaNivel(nivel) {
  validarNivel(nivel);
  const etapa = nivel - 1;
  return 35 * etapa + 3 * etapa * etapa;
}

// XP adicional para avançar do nível indicado para o seguinte.
function xpNecessarioParaProximoNivel(nivel) {
  validarNivel(nivel);
  if (nivel === NIVEL_MAXIMO) return null;
  return 6 * nivel + 32;
}

function nivelPorXp(xp) {
  validarInteiroNaoNegativo(xp, 'XP');

  let inferior = NIVEL_INICIAL;
  let superior = NIVEL_MAXIMO;

  while (inferior < superior) {
    const meio = Math.ceil((inferior + superior) / 2);
    if (xpTotalParaNivel(meio) <= xp) inferior = meio;
    else superior = meio - 1;
  }

  return inferior;
}

function calcularProgressoCriatura(xp) {
  validarInteiroNaoNegativo(xp, 'XP');

  const nivel = nivelPorXp(xp);
  const xpNoNivel = xp - xpTotalParaNivel(nivel);
  const xpNecessario = xpNecessarioParaProximoNivel(nivel);
  const noNivelMaximo = nivel === NIVEL_MAXIMO;
  const progresso = noNivelMaximo
    ? 100
    : Math.min(100, Math.floor((xpNoNivel / xpNecessario) * 100));

  return {
    xp,
    nivel,
    xpNoNivel: noNivelMaximo ? 0 : xpNoNivel,
    xpNecessario: xpNecessario ?? 0,
    xpRestante: xpNecessario === null ? 0 : Math.max(0, xpNecessario - xpNoNivel),
    progresso,
    nivelMaximo: noNivelMaximo,
    xpExcedente: noNivelMaximo ? xpNoNivel : 0,
  };
}

function pontosDesenvolvimentoConquistados(nivel) {
  validarNivel(nivel);
  return Math.floor(nivel / PONTOS_POR_MARCO);
}

function validarDistribuicaoAtributos(baseStats, allocatedStats = {}, nivel = NIVEL_INICIAL) {
  validarNivel(nivel);

  if (!baseStats || typeof baseStats !== 'object' || Array.isArray(baseStats)) {
    throw new TypeError('Atributos-base devem ser um objeto.');
  }

  if (Object.keys(baseStats).some(chave => !ATRIBUTOS.includes(chave))) {
    throw new RangeError('Os atributos-base contêm uma chave desconhecida.');
  }

  const valoresBase = ATRIBUTOS.map(atributo => baseStats[atributo]);
  if (!valoresBase.every(valor => Number.isInteger(valor) && valor >= 30 && valor <= 75)) {
    throw new RangeError('Cada atributo-base deve ser um inteiro entre 30 e 75.');
  }
  if (valoresBase.reduce((total, valor) => total + valor, 0) !== 200) {
    throw new RangeError('O orçamento de atributos-base deve somar exatamente 200 pontos.');
  }

  if (!allocatedStats || typeof allocatedStats !== 'object' || Array.isArray(allocatedStats)) {
    throw new TypeError('A distribuição de atributos deve ser um objeto.');
  }

  if (Object.keys(allocatedStats).some(chave => !ATRIBUTOS.includes(chave))) {
    throw new RangeError('A distribuição contém um atributo desconhecido.');
  }

  const distribuicao = {};
  for (const atributo of ATRIBUTOS) {
    const valor = allocatedStats[atributo] ?? 0;
    if (!Number.isInteger(valor) || valor < 0 || valor > MAXIMO_POR_ATRIBUTO) {
      throw new RangeError('A distribuição de ' + atributo + ' deve ser um inteiro entre 0 e ' + MAXIMO_POR_ATRIBUTO + '.');
    }
    distribuicao[atributo] = valor;
  }

  const totalDistribuido = ATRIBUTOS.reduce((total, atributo) => total + distribuicao[atributo], 0);
  const totalConquistado = pontosDesenvolvimentoConquistados(nivel);
  if (totalDistribuido > totalConquistado) {
    throw new RangeError('A distribuição ultrapassa os pontos de desenvolvimento conquistados.');
  }

  return {
    allocatedStats: distribuicao,
    totalDistribuido,
    totalConquistado,
    pontosDisponiveis: totalConquistado - totalDistribuido,
  };
}

function calcularAtributosDesenvolvidos(baseStats, allocatedStats = {}, nivel = NIVEL_INICIAL) {
  const validacao = validarDistribuicaoAtributos(baseStats, allocatedStats, nivel);
  const atributos = {};

  for (const atributo of ATRIBUTOS) {
    atributos[atributo] = baseStats[atributo] + validacao.allocatedStats[atributo];
  }

  return atributos;
}

function calcularProgressoExplorador(xp) {
  validarInteiroNaoNegativo(xp, 'XP do Explorador');

  let indice = 0;
  for (let i = 1; i < PATENTES_EXPLORADOR.length; i++) {
    if (xp >= PATENTES_EXPLORADOR[i].xpNecessario) indice = i;
    else break;
  }

  const patente = PATENTES_EXPLORADOR[indice];
  const proximaPatente = PATENTES_EXPLORADOR[indice + 1] || null;
  const xpNaPatente = xp - patente.xpNecessario;
  const xpNecessario = proximaPatente
    ? proximaPatente.xpNecessario - patente.xpNecessario
    : 0;

  return {
    xp,
    rankId: patente.rankId,
    patente: patente.nome,
    proximaPatente: proximaPatente?.nome || null,
    xpNaPatente,
    xpNecessario,
    xpRestante: proximaPatente ? Math.max(0, proximaPatente.xpNecessario - xp) : 0,
    progresso: proximaPatente
      ? Math.min(100, Math.floor((xpNaPatente / xpNecessario) * 100))
      : 100,
    patenteMaxima: !proximaPatente,
  };
}

module.exports = {
  NIVEL_INICIAL,
  NIVEL_MAXIMO,
  PONTOS_POR_MARCO,
  MAXIMO_POR_ATRIBUTO,
  ATRIBUTOS,
  PATENTES_EXPLORADOR,
  xpTotalParaNivel,
  xpNecessarioParaProximoNivel,
  nivelPorXp,
  calcularProgressoCriatura,
  pontosDesenvolvimentoConquistados,
  validarDistribuicaoAtributos,
  calcularAtributosDesenvolvidos,
  calcularProgressoExplorador,
};
