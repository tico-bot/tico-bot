'use strict';

const { ATRIBUTOS_FILHO, REGRAS_FAMILIA } = require('./config');

function limitarAtributo(valor, valorInicial = 100) {
  const numero = valor === null || valor === undefined || valor === ''
    ? NaN
    : Number(valor);
  const base = Number.isFinite(numero) ? numero : valorInicial;
  return Math.max(0, Math.min(100, base));
}

function criarAtributosIniciais() {
  return Object.fromEntries(
    Object.entries(ATRIBUTOS_FILHO).map(([nome, regra]) => [nome, regra.inicial])
  );
}

function aplicarIncrementoAtributos(estado, campoIncremento) {
  return Object.fromEntries(
    Object.entries(ATRIBUTOS_FILHO).map(([nome, regra]) => [
      nome,
      limitarAtributo(
        limitarAtributo(estado?.[nome], regra.inicial) + regra[campoIncremento]
      ),
    ])
  );
}

function aplicarCuidado(estado = {}) {
  return aplicarIncrementoAtributos(estado, 'cuidado');
}

function aplicarRemedio() {
  return Object.fromEntries(
    Object.entries(ATRIBUTOS_FILHO).map(([nome, regra]) => [nome, regra.remedio])
  );
}

function aplicarDecaimento(estado = {}) {
  return aplicarDecaimentoBlocos(estado, 1);
}

function aplicarDecaimentoBlocos(estado = {}, blocos = 1) {
  const quantidade = Math.max(0, Math.floor(Number(blocos) || 0));
  return Object.fromEntries(
    Object.entries(ATRIBUTOS_FILHO).map(([nome, regra]) => [
      nome,
      limitarAtributo(
        limitarAtributo(estado?.[nome], regra.inicial) -
        (regra.decaimento * quantidade)
      ),
    ])
  );
}

function estaDoente(estado = {}) {
  return limitarAtributo(
    estado?.felicidade,
    ATRIBUTOS_FILHO.felicidade.inicial
  ) === 0;
}

function validarNomeFilho(valor) {
  if (typeof valor !== 'string' || !valor.trim()) {
    return { valido: false, motivo: 'nome-obrigatorio' };
  }

  const nome = valor.trim();
  if (/[\r\n@]/u.test(nome)) {
    return { valido: false, motivo: 'caracteres-invalidos' };
  }
  if (nome.length > REGRAS_FAMILIA.TAMANHO_MAXIMO_NOME) {
    return { valido: false, motivo: 'nome-muito-longo' };
  }

  return { valido: true, nome };
}

module.exports = {
  limitarAtributo,
  criarAtributosIniciais,
  aplicarCuidado,
  aplicarRemedio,
  aplicarDecaimento,
  aplicarDecaimentoBlocos,
  estaDoente,
  validarNomeFilho,
};
