'use strict';

const BONUS_RARIDADE = {
  'COMUM': 0,
  'RARO': 3,
  'ULTRA-RARO': 6,
  'LENDÁRIO': 10,
};

function limitarStat(valor, minimo = 1, maximo = 200) {
  const numero = Number(valor);
  if (!Number.isFinite(numero)) return minimo;
  return Math.max(minimo, Math.min(maximo, Math.round(numero)));
}

function gerarAtributosIniciais(personagem, raridade = 'COMUM') {
  const bonus = BONUS_RARIDADE[raridade] ?? 0;
  return {
    attack: limitarStat((personagem?.attack ?? 50) + bonus),
    defense: limitarStat((personagem?.defense ?? 50) + bonus),
    speed: limitarStat((personagem?.speed ?? 50) + bonus),
    ability: personagem?.ability || 'Instinto de Batalha',
  };
}

function obterAtributosCombate(pet, personagem = {}) {
  const nivel = Math.max(1, Math.floor(Number(pet?.level) || 1));
  const crescimento = Math.floor((nivel - 1) / 10) * 2;
  const skills = new Set(Array.isArray(pet?.skills) ? pet.skills : []);
  let attack = limitarStat(pet?.attack ?? personagem?.attack ?? 50) + crescimento;
  let defense = limitarStat(pet?.defense ?? personagem?.defense ?? 50) + crescimento;
  let speed = limitarStat(pet?.speed ?? personagem?.speed ?? 50) + crescimento;

  if (skills.has('Truques')) attack += 5;
  if (skills.has('Agilidade')) speed += 6;
  if (skills.has('Companheiro Experiente')) defense += 5;
  if (skills.has('Lenda do Grupo')) {
    attack += 3;
    defense += 3;
    speed += 3;
  }

  const passiva = personagem?.passiveStat;
  const bonusPassivo = Math.max(0, Number(personagem?.passiveBonus) || 0);
  if (passiva === 'attack') attack += bonusPassivo;
  if (passiva === 'defense') defense += bonusPassivo;
  if (passiva === 'speed') speed += bonusPassivo;

  return {
    attack: limitarStat(attack),
    defense: limitarStat(defense),
    speed: limitarStat(speed),
  };
}

function calcularPoderCombate(pet, modalidade = 'duelo', variacao = 0, personagem = {}) {
  const stats = obterAtributosCombate(pet, personagem);
  const nivel = Math.max(1, Number(pet?.level) || 1);
  const energia = limitarStat(pet?.energy ?? 100, 0, 100);
  const saude = limitarStat(pet?.health ?? 100, 1, 100);

  if (modalidade === 'corrida') {
    return stats.speed * 0.58 + stats.attack * 0.08 + stats.defense * 0.06
      + energia * 0.18 + nivel * 0.55 + variacao;
  }

  return stats.attack * 0.38 + stats.defense * 0.28 + stats.speed * 0.12
    + saude * 0.08 + energia * 0.08 + nivel * 1.2 + variacao;
}

/**
 * Simula uma competição com variação simétrica: nenhum participante recebe
 * vantagem por ter iniciado o comando. A função aceita um sorteador injetável
 * para tornar os resultados reproduzíveis nos testes.
 */
function calcularResultadoCompeticao(
  petA,
  petB,
  modalidade = 'duelo',
  personagemA = {},
  personagemB = {},
  aleatorio = Math.random
) {
  if (!['duelo', 'corrida'].includes(modalidade)) {
    throw new RangeError(`Modalidade de competição inválida: ${modalidade}`);
  }

  const sortearVariacao = () => {
    const valor = Number(aleatorio());
    const sorteio = Number.isFinite(valor) ? Math.max(0, Math.min(1, valor)) : 0.5;
    return (sorteio * 2 - 1) * 7.5;
  };

  const brutoA = calcularPoderCombate(petA, modalidade, sortearVariacao(), personagemA);
  const brutoB = calcularPoderCombate(petB, modalidade, sortearVariacao(), personagemB);
  const diferenca = brutoA - brutoB;
  const empate = Math.abs(diferenca) < 0.01;

  return {
    modalidade,
    pontosA: Math.round(brutoA * 10) / 10,
    pontosB: Math.round(brutoB * 10) / 10,
    diferenca: Math.round(Math.abs(diferenca) * 10) / 10,
    vencedor: empate ? null : (diferenca > 0 ? 'a' : 'b'),
    empate,
  };
}

function calcularXpTreino(pet) {
  const nivel = Math.max(1, Number(pet?.level) || 1);
  const multiplicador = Math.max(0.1, Number(pet?.xpMult) || 1);
  return Math.max(1, Math.round((40 + nivel * 2) * multiplicador));
}

module.exports = {
  BONUS_RARIDADE,
  gerarAtributosIniciais,
  obterAtributosCombate,
  calcularPoderCombate,
  calcularResultadoCompeticao,
  calcularXpTreino,
};
