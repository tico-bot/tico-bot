'use strict';

const Usuario = require('../../../models/Usuario');
const { normalizeJidBase } = require('../helpers');
const { enviarCartaoModeracao } = require('./acesso');

const LIMITE_ADVERTENCIAS = 3;

function campoAdvertencia(idGrupo) {
  return 'warnings.' + idGrupo.replace(/\./g, '_');
}

async function registrarAdvertenciaGrupo(idGrupo, idWhatsApp) {
  const campo = campoAdvertencia(idGrupo);
  const usuario = await Usuario.findOneAndUpdate(
    { idWhatsApp },
    { $inc: { [campo]: 1 } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  );
  const chave = campo.slice('warnings.'.length);
  const total = Number(usuario?.warnings?.get?.(chave) ?? usuario?.warnings?.[chave] ?? 0);
  if (!Number.isSafeInteger(total) || total < 1) throw new Error('Advertência não confirmada pelo registro.');
  return total;
}

async function limparAdvertenciasGrupo(idGrupo, idWhatsApp) {
  return Usuario.updateOne({ idWhatsApp }, { $unset: { [campoAdvertencia(idGrupo)]: '' } });
}

function enviarAdvertenciaGrupo(sock, idGrupo, participante, total, extras = []) {
  const nivelEmoji = total === 1 ? '🟡' : '🟠';
  const nivelLabel = total === 1 ? 'PRIMEIRA' : 'SEGUNDA';
  return enviarCartaoModeracao(sock, idGrupo, null, '⚠️ ' + nivelLabel + ' ADVERTÊNCIA', [
    '👤 Usuário: *@' + normalizeJidBase(participante) + '*',
    nivelEmoji + ' Advertências: *' + total + '/' + LIMITE_ADVERTENCIAS + '*',
    '⏳ Mais *' + (LIMITE_ADVERTENCIAS - total) + '* para ser removido!',
    ...extras.filter(Boolean),
    '_Respeite as regras do grupo!_ 📜',
  ], { mentions: [participante] });
}

function enviarResultadoLimiteAdvertencias(sock, idGrupo, participante, nome, {
  removido, advertenciasLimpas = true, detalheFalha = '', motivoExtra = null, msg = null,
} = {}) {
  const linhas = removido
    ? [
      '👤 *' + nome + '* foi removido(a)!',
      '_Motivo: ' + LIMITE_ADVERTENCIAS + ' advertências acumuladas. Mereceu!_ 👋',
      ...(!advertenciasLimpas ? ['A remoção foi confirmada, mas a limpeza das advertências está pendente.'] : []),
    ]
    : [
      '*' + nome + '* chegou a ' + LIMITE_ADVERTENCIAS + ' advertências, mas não consegui removê-lo(a).',
      'As advertências permanecem registradas. ' + detalheFalha,
    ];
  if (motivoExtra) linhas.push(motivoExtra);
  return enviarCartaoModeracao(sock, idGrupo, removido ? null : msg,
    removido ? '🚫 PARTICIPANTE REMOVIDO' : '⚠️ FALHA NA REMOÇÃO',
    linhas, { mentions: [participante] });
}

module.exports = {
  LIMITE_ADVERTENCIAS,
  registrarAdvertenciaGrupo,
  limparAdvertenciasGrupo,
  enviarAdvertenciaGrupo,
  enviarResultadoLimiteAdvertencias,
};
