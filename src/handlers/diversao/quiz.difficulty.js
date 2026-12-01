'use strict';

const NIVEIS_DIFICULDADE_QUIZ = Object.freeze({
  FACIL: 'facil',
  MEDIO: 'medio',
  DIFICIL: 'dificil',
});

const ROTULOS_DIFICULDADE_QUIZ = Object.freeze({
  facil: 'FÁCIL',
  medio: 'MÉDIO',
  dificil: 'DIFÍCIL',
});

function normalizarTexto(valor) {
  return String(valor || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9%+*/=×÷.,:;()\-\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function pontuarComplexidade(pergunta) {
  const enunciadoOriginal = String(pergunta?.p || '');
  const enunciado = normalizarTexto(enunciadoOriginal);
  const resposta = normalizarTexto(pergunta?.r || '');
  const tema = normalizarTexto(pergunta?.d || '');
  let pontos = 0;

  // Cálculos, demonstrações e problemas com várias operações exigem mais etapas.
  if (/\b(resolva|calcule|determine|demonstre|estime|interprete|analise|compare|encontre)\b/.test(enunciado)) pontos += 2;
  if (/\b(equacao|sistema linear|funcao|probabilidade|permutacao|combinacao|derivada|integral|logaritmo|raiz quadrada|desvio padrao|variancia|media ponderada|area|volume|perimetro)\b/.test(enunciado)) pontos += 2;
  if (/(\d\s*[×÷*/+]\s*\d)|(\d\s*[−-]\s*\d)|(\d\s*%)/.test(enunciado)) pontos += 1;
  if (/\b(duas etapas|em seguida|ao mesmo tempo|proporcao|regra de tres|fracao|decimal)\b/.test(enunciado)) pontos += 1;

  // Vocabulário especializado costuma indicar conteúdo menos introdutório.
  if (/\b(isotopo|entalpia|eletromagnetismo|termodinamica|relatividade|orbital|nucleotideo|genotipo|fenotipo|recessivo|dominante|mitocondria|meiose|mitose|criptografia|protocolo|arquitetura|criptograf|vetor|matriz|integral|derivada|fotossintese|placas tectonicas|tectonicas|isomeria|estequiometria|radioatividade|espectro eletromagnetico)\b/.test(enunciado)) pontos += 2;
  if (/\b(teorema|principio da incerteza|selecao natural|equilibrio quimico|ligacao covalente|ligacao ionica|lei de ohm|leis de newton)\b/.test(enunciado)) pontos += 1;

  // Datas exatas, recordes, premiações e relações históricas específicas elevam a exigência.
  if (/\b(em que ano|em qual ano|em que batalha|qual tratado|qual documento|qual acordo|qual conferencia|qual premio|qual recorde|qual foi o primeiro|qual foi a primeira|qual foi o ultimo|qual foi a ultima)\b/.test(enunciado)) pontos += 1;
  if (/\b(artilheiro|goleador|recordista|fundado|fundada|fundacao|estreou|estreia|assumiu o poder|promulgada|proclamada|assinou|sediou)\b/.test(enunciado)) pontos += 1;
  if (/\b(alem de|antes de|depois de|durante|a partir de|em relacao a|comparado com|sob qual|em qual contexto|qual a diferenca)\b/.test(enunciado)) pontos += 1;

  // Perguntas muito específicas ou com resposta nominal extensa pedem recordação mais precisa.
  if (enunciadoOriginal.length > 125) pontos += 1;
  if (enunciadoOriginal.length > 180) pontos += 1;
  if (resposta.length > 18) pontos += 1;
  if (resposta.length > 32) pontos += 1;

  // Conteúdos normalmente introdutórios recebem um pequeno ajuste para baixo.
  if (/\b(quantos jogadores|quantos minutos|qual e a capital|em qual continente|qual orgao|qual formula da agua|qual planeta|qual esporte|qual e o simbolo|o que significa a sigla|qual e o nome do protagonista|quem desenvolveu|qual pais venceu a copa do mundo de 20\d\d)\b/.test(enunciado)) pontos -= 1;

  // Algumas áreas têm uma densidade técnica naturalmente maior.
  if (['calculo', 'estatistica'].includes(tema) && /\b(calculo|estatistica)\b/.test(enunciado)) pontos += 1;
  if (['tecidos e materiais', 'eventos e conceitos'].includes(tema)) pontos += 1;

  return Math.max(0, pontos);
}

function classificarDificuldadeQuiz(pergunta) {
  const pontos = pontuarComplexidade(pergunta);
  if (pontos >= 3) return NIVEIS_DIFICULDADE_QUIZ.DIFICIL;
  if (pontos >= 1) return NIVEIS_DIFICULDADE_QUIZ.MEDIO;
  return NIVEIS_DIFICULDADE_QUIZ.FACIL;
}

function hashEstavel(valor) {
  let hash = 2166136261;
  for (const caractere of String(valor || '')) {
    hash ^= caractere.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function prepararBancoComDificuldade(perguntas) {
  if (!Array.isArray(perguntas)) return [];

  // A classificação é relativa a cada subtema: o grupo mais acessível fica em
  // Fácil, a faixa intermediária em Médio e as perguntas mais exigentes em
  // Difícil. Assim, até bancos temáticos menores oferecem os três níveis.
  const grupos = new Map();
  for (const pergunta of perguntas) {
    if (!pergunta || typeof pergunta !== 'object') continue;
    const tema = String(pergunta.d || 'Geral');
    if (!grupos.has(tema)) grupos.set(tema, []);
    grupos.get(tema).push(pergunta);
  }

  for (const grupo of grupos.values()) {
    const ordenadas = [...grupo].sort((a, b) => {
      const diferencaPontuacao = pontuarComplexidade(a) - pontuarComplexidade(b);
      if (diferencaPontuacao) return diferencaPontuacao;

      const diferencaEnunciado = normalizarTexto(a.p).length - normalizarTexto(b.p).length;
      if (diferencaEnunciado) return diferencaEnunciado;

      const diferencaResposta = normalizarTexto(a.r).length - normalizarTexto(b.r).length;
      if (diferencaResposta) return diferencaResposta;

      return hashEstavel(a.p) - hashEstavel(b.p);
    });

    const limiteFacil = Math.ceil(ordenadas.length * 0.40);
    const limiteMedio = Math.ceil(ordenadas.length * 0.75);
    ordenadas.forEach((pergunta, indice) => {
      pergunta.nivel = indice < limiteFacil
        ? NIVEIS_DIFICULDADE_QUIZ.FACIL
        : indice < limiteMedio
          ? NIVEIS_DIFICULDADE_QUIZ.MEDIO
          : NIVEIS_DIFICULDADE_QUIZ.DIFICIL;
    });
  }

  return perguntas;
}

function contarNiveisDificuldade(perguntas) {
  const contagem = { facil: 0, medio: 0, dificil: 0 };
  for (const pergunta of perguntas || []) {
    const nivel = pergunta?.nivel || classificarDificuldadeQuiz(pergunta);
    if (Object.prototype.hasOwnProperty.call(contagem, nivel)) contagem[nivel] += 1;
  }
  return contagem;
}

function rotuloDificuldadeQuiz(nivel) {
  return ROTULOS_DIFICULDADE_QUIZ[nivel] || 'MÉDIO';
}

module.exports = {
  NIVEIS_DIFICULDADE_QUIZ,
  ROTULOS_DIFICULDADE_QUIZ,
  pontuarComplexidade,
  classificarDificuldadeQuiz,
  prepararBancoComDificuldade,
  contarNiveisDificuldade,
  rotuloDificuldadeQuiz,
};
