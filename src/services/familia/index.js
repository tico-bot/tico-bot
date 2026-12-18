'use strict';

module.exports = {
  config: require('./config'),
  identidade: require('./identidade'),
  estadoFilho: require('./estado-filho'),
  familia: require('./familia.service'),
  capacidade: require('./capacidade.service'),
  nascimento: require('./nascimento.service'),
  adocao: require('./adocao.service'),
  adocaoDados: require('./adocao.dados'),
  cicloVida: require('./ciclo-vida.service'),
  cuidados: require('./cuidados.service'),
  saude: require('./saude.service'),
  filho: require('./filho.service'),
};
