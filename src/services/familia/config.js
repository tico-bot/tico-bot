'use strict';

const UM_DIA_MS = 24 * 60 * 60 * 1000;

// Regras transcritas do sistema actual. Alterações de balanceamento devem
// acontecer aqui e ser acompanhadas por testes próprios.
const REGRAS_FAMILIA = Object.freeze({
  CHANCE_NASCIMENTO: 0.40,
  MAX_FILHOS_POR_CASAL: 3,
  DIAS_REAIS_POR_ANO: 3,
  COOLDOWN_TENTATIVA_MS: 20 * 60 * 1000,
  // 300 Pratas na apresentação; o ledger central persiste a moeda no campo legado gold.
  CUSTO_REMEDIO: 300,
  TAMANHO_MAXIMO_NOME: 20,
  PRAZO_ADOCAO_MS: 15 * 60 * 1000,
  INTERVALO_ATRIBUTOS_MS: 30 * 60 * 1000,
  COOLDOWN_CUIDADO_INDIVIDUAL_MS: 30 * 60 * 1000,
  COOLDOWN_DESCANSO_MS: 4 * 60 * 60 * 1000,
  DURACAO_DESCANSO_MS: 2 * 60 * 60 * 1000,
});

const ATRIBUTOS_FILHO = Object.freeze({
  felicidade: Object.freeze({ inicial: 100, cuidado: 20, decaimento: 10, remedio: 60 }),
  fome: Object.freeze({ inicial: 100, cuidado: 25, decaimento: 15, remedio: 60 }),
  sono: Object.freeze({ inicial: 100, cuidado: 20, decaimento: 10, remedio: 60 }),
  alegria: Object.freeze({ inicial: 100, cuidado: 20, decaimento: 10, remedio: 60 }),
});

const PERSONALIDADES = Object.freeze([
  'curioso 🔍', 'agitado ⚡', 'tímido 🌸', 'corajoso 🦁',
  'preguiçoso 😴', 'esperto 🧠', 'carinhoso 💕', 'teimoso 😤',
]);

const NOMES_MENINO = Object.freeze([
  'Miguel', 'Arthur', 'Heitor', 'Davi', 'Gabriel',
  'Pedro', 'Lucas', 'Matheus', 'Rafael', 'Enzo',
  'Bernardo', 'Théo', 'Gael', 'Noah', 'Samuel',
  'Benício', 'Joaquim', 'Anthony', 'Ravi', 'Lorenzo',
  'Vicente', 'Henrique', 'Bryan', 'Daniel', 'Caio',
  'Nicolas', 'Felipe', 'Thiago', 'Eduardo', 'Vinícius',
]);

const NOMES_MENINA = Object.freeze([
  'Alice', 'Sofia', 'Isabella', 'Valentina', 'Júlia',
  'Laura', 'Manuela', 'Luiza', 'Heloísa', 'Lívia',
  'Helena', 'Maria Alice', 'Maite', 'Cecília', 'Eloá',
  'Lorena', 'Beatriz', 'Maria Clara', 'Mariana', 'Antonella',
  'Liz', 'Isadora', 'Yasmin', 'Clara', 'Esther',
  'Giovanna', 'Melissa', 'Gabriela', 'Rafaela', 'Letícia',
]);

module.exports = {
  UM_DIA_MS,
  REGRAS_FAMILIA,
  ATRIBUTOS_FILHO,
  PERSONALIDADES,
  NOMES_MENINO,
  NOMES_MENINA,
};
