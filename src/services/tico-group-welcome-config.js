'use strict';

function obterEstadoBoasVindas(cfg) {
  if (cfg?.boasVindas === false) return { ativo: false, foto: false, texto: false, legado: false };
  const foto = cfg?.boasVindasFotoAtivo === true;
  const legado = !foto && cfg?.bemVindoAtivo === true && cfg?.boasVindasTextoAtivo !== true;
  const texto = !foto && !legado;
  return { ativo: foto || texto || legado, foto, texto, legado };
}
function getWelcomeMode(cfg) {
  const state = obterEstadoBoasVindas(cfg);
  return !state.ativo ? 'off' : state.foto ? 'foto' : 'texto';
}
function buildWelcomeModePatch(mode) {
  if (!['off', 'foto', 'texto'].includes(mode)) throw new TypeError('Modo de boas-vindas inválido.');
  return { boasVindas: mode !== 'off', boasVindasFotoAtivo: mode === 'foto',
    boasVindasTextoAtivo: mode === 'texto', bemVindoAtivo: false };
}
module.exports = { obterEstadoBoasVindas, getWelcomeMode, buildWelcomeModePatch };
