'use strict';

const {
  escolherChaveParticipante,
} = require('../../utils/group-rate-limits');
const { normalizarJidUsuario } = require('../../utils/identity');
const { classifyMessageTypes } = require('../../utils/message-content');

const JANELA_REINCIDENCIA_MS = 10 * 60 * 1000;
const DURACAO_RESTRICAO_MS = 60 * 1000;
const TENTATIVAS_MAXIMAS_DURANTE_RESTRICAO = 3;
const sancoes = new Map();

function criarChave(grupoJid, userJid, alternateJids = []) {
  if (typeof grupoJid !== 'string' || !grupoJid.endsWith('@g.us')) return null;
  const participante = escolherChaveParticipante(
    userJid,
    alternateJids,
    normalizarJidUsuario,
  );
  if (!participante) return null;
  return JSON.stringify([grupoJid, participante]);
}

function classificarTipoMensagem(content) {
  const tipos = classifyMessageTypes(content);
  if (tipos.has('sticker')) return 'figurinha';
  if (['image', 'video', 'audio', 'document'].some(tipo => tipos.has(tipo))) return 'midia';
  return 'texto';
}

function limparExpirados(now = Date.now()) {
  for (const [key, state] of sancoes) {
    if (!state || !Number.isFinite(state.expiresAt) || state.expiresAt <= now) {
      sancoes.delete(key);
    }
  }
}

function registrarViolacao(grupoJid, userJid, alternateJids = [], now = Date.now()) {
  const key = criarChave(grupoJid, userJid, alternateJids);
  if (!key) return { acao: 'nenhuma', strikes: 0, restanteMs: 0 };

  limparExpirados(now);
  const anterior = sancoes.get(key);
  const state = anterior && anterior.expiresAt > now
    ? anterior
    : {
        strikes: 0,
        expiresAt: now + JANELA_REINCIDENCIA_MS,
        restrictionUntil: 0,
        tentativas: 0,
        remocaoReivindicada: false,
      };

  state.strikes += 1;
  state.expiresAt = now + JANELA_REINCIDENCIA_MS;
  state.lastSeen = now;

  let acao = 'aviso';
  let restanteMs = 0;
  if (state.strikes >= 2) {
    // Reincidência gera nova restrição; a remoção só ocorre se continuar
    // enviando mensagens enquanto a restrição está efectivamente activa.
    acao = 'restricao';
    state.restrictionUntil = now + DURACAO_RESTRICAO_MS;
    state.tentativas = 0;
    state.remocaoReivindicada = false;
    restanteMs = DURACAO_RESTRICAO_MS;
  }

  sancoes.set(key, state);
  if (sancoes.size > 20_000) sancoes.delete(sancoes.keys().next().value);
  return { acao, strikes: state.strikes, restanteMs };
}

function temRestricao(grupoJid, userJid, alternateJids = [], now = Date.now()) {
  const key = criarChave(grupoJid, userJid, alternateJids);
  if (!key) return false;
  limparExpirados(now);
  const state = sancoes.get(key);
  return Boolean(
    state &&
    Number.isFinite(state.restrictionUntil) &&
    state.restrictionUntil > now
  );
}

function verificarRestricao(grupoJid, userJid, alternateJids = [], now = Date.now()) {
  const key = criarChave(grupoJid, userJid, alternateJids);
  if (!key) return { ativo: false, restanteMs: 0, tentativas: 0, remover: false };

  limparExpirados(now);
  const state = sancoes.get(key);
  if (!state || !Number.isFinite(state.restrictionUntil) || state.restrictionUntil <= now) {
    return { ativo: false, restanteMs: 0, tentativas: 0, remover: false };
  }

  state.tentativas = (state.tentativas || 0) + 1;
  state.lastSeen = now;
  const remover =
    state.tentativas >= TENTATIVAS_MAXIMAS_DURANTE_RESTRICAO &&
    state.remocaoReivindicada !== true;
  if (remover) state.remocaoReivindicada = true;
  sancoes.set(key, state);

  return {
    ativo: true,
    restanteMs: Math.max(0, state.restrictionUntil - now),
    tentativas: state.tentativas,
    remover,
  };
}

function limpar(grupoJid, userJid, alternateJids = []) {
  const key = criarChave(grupoJid, userJid, alternateJids);
  if (key) sancoes.delete(key);
}

function listarRestricoesAtivas(grupoJid, now = Date.now()) {
  if (typeof grupoJid !== 'string' || !grupoJid.endsWith('@g.us')) return [];
  limparExpirados(now);
  const resultado = [];

  for (const [key, state] of sancoes) {
    let dados;
    try { dados = JSON.parse(key); } catch { continue; }
    if (
      dados[0] !== grupoJid ||
      !Number.isFinite(state?.restrictionUntil) ||
      state.restrictionUntil <= now
    ) continue;

    resultado.push({
      userJid: dados[1],
      expiresAt: state.restrictionUntil,
      remainingMs: Math.max(0, state.restrictionUntil - now),
      attempts: Number(state.tentativas) || 0,
      strikes: Number(state.strikes) || 0,
    });
  }

  return resultado.sort((a, b) => a.remainingMs - b.remainingMs);
}

function limparGrupo(grupoJid) {
  if (typeof grupoJid !== 'string') return;
  for (const key of sancoes.keys()) {
    let dados;
    try { dados = JSON.parse(key); } catch { continue; }
    if (dados[0] === grupoJid) sancoes.delete(key);
  }
}

module.exports = {
  classificarTipoMensagem,
  registrarViolacao,
  temRestricao,
  verificarRestricao,
  listarRestricoesAtivas,
  limpar,
  limparGrupo,
  JANELA_REINCIDENCIA_MS,
  DURACAO_RESTRICAO_MS,
  TENTATIVAS_MAXIMAS_DURANTE_RESTRICAO,
};
