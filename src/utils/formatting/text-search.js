'use strict';

// Funções puras de busca, extraídas da central de usuários do Tico.
const classesLatinas = Object.freeze({
  a: '[aáàâãäå]', e: '[eéèêë]', i: '[iíìîï]', o: '[oóòôõö]',
  u: '[uúùûü]', c: '[cç]', n: '[nñ]', y: '[yýÿ]',
});
function fold(valor) {
  return String(valor || '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');
}
function regexLiteral(valor) {
  return String(valor).replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
}
function regexNome(valor) {
  // Classe fixa de caracteres; toda entrada que não seja uma letra conhecida
  // é escapada literalmente, inclusive metacaracteres de expressão regular.
  const pattern = [...fold(valor)].map(char => classesLatinas[char]
    ? classesLatinas[char] + '[\u0300-\u036f]*'
    : regexLiteral(char)).join('');
  return new RegExp(pattern, 'iu');
}

module.exports = { fold, regexLiteral, regexNome };
