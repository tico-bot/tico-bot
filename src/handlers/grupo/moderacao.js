'use strict';

const { handleBan } = require('./moderacao/banimento');
const { handleMute, handleMutados, handleDesmute } = require('./moderacao/silenciamento');
const { handlePromoverRebaixar } = require('./moderacao/cargos');
const { handleReportar, handleRemoverReporte } = require('./moderacao/reportes');
const { handleApagarMsg, handleLimparWarns } = require('./moderacao/limpeza');

module.exports = {
  handleBan,
  handleMute,
  handleMutados,
  handleDesmute,
  handlePromoverRebaixar,
  handleReportar,
  handleRemoverReporte,
  handleApagarMsg,
  handleLimparWarns,
};
