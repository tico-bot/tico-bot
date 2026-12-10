'use strict';

module.exports = {
  ...require('./atividade-semanal.servico'),
  ...require('./atividade-semanal.comandos'),
  ...require('./atividade-semanal.agendador'),
};
