'use strict';

const LETRAS_QUIZ = Object.freeze(['A', 'B', 'C', 'D']);
const APELIDOS_RESPOSTAS = Object.freeze({
  h2o: 'H₂O',
  dna: 'DNA',
  rna: 'RNA',
  nba: 'NBA',
  fifa: 'FIFA',
  uefa: 'UEFA',
  fyp: 'FYP',
  pov: 'POV',
  cpu: 'CPU',
  usa: 'USA',
  eua: 'EUA',
  cr7: 'CR7',
  uk: 'UK',
  urss: 'URSS',
  ac: 'a.C.',
  dc: 'd.C.',
});

function normalizar(valor) {
  return String(valor ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function respostaPrincipal(valor) {
  return String(valor ?? '').split(/[\/|]/)[0].trim();
}

function formatarOpcao(valor) {
  const texto = respostaPrincipal(valor);
  if (!texto) return texto;

  const chave = normalizar(texto);
  if (APELIDOS_RESPOSTAS[chave]) return APELIDOS_RESPOSTAS[chave];
  if (/^[A-Z0-9 .:+/%×÷-]+$/.test(texto)) return texto;

  const palavrasMenores = new Set(['a', 'as', 'o', 'os', 'de', 'da', 'das', 'do', 'dos', 'e', 'em', 'no', 'na', 'nos', 'nas', 'ao', 'aos', 'por', 'para', 'com', 'sobre', 'entre', 'pela', 'pelas', 'pelo', 'pelos', 'the', 'and', 'of', 'to', 'in', 'on']);
  return texto.split(/(\s+)/).map((parte, indice, partes) => {
    if (!parte.trim()) return parte;
    const normal = normalizar(parte);
    if (APELIDOS_RESPOSTAS[normal]) return APELIDOS_RESPOSTAS[normal];
    if (/^\d{1,4}(?:[.,]\d+)?$/.test(parte)) return parte;
    if (parte.toLowerCase() === 'x' || parte.toLowerCase() === 'y') return parte.toLowerCase();
    const primeiraPalavra = partes.slice(0, indice).every(item => !item.trim());
    if (!primeiraPalavra && palavrasMenores.has(parte.toLowerCase())) return parte.toLowerCase();
    return parte.charAt(0).toLocaleUpperCase('pt-BR') + parte.slice(1).toLocaleLowerCase('pt-BR');
  }).join('');
}

function familiaPergunta(pergunta) {
  const texto = normalizar(pergunta?.p);
  const tema = normalizar(pergunta?.d);

  if (/\b(em que ano|em qual ano|qual ano|em que decada|qual decada)\b/.test(texto)) return 'ano';
  if (/\b(derivada|integral|equacao|sistema linear|logaritmo|matriz|vetor|teorema|funcao matematica)\b/.test(texto)) return 'matematica';
  if (/\b(quantos|quantas|quanto e|quanto vale|qual numero|qual valor|calcule|resolva|determine|perimetro|area de|volume de)\b/.test(texto)) return 'numero';
  if (/\bqual selecao\b/.test(texto)) return 'selecao';
  if (/\b(time|clube|equipe|liga profissional|campeonato|qual clube|qual time)\b/.test(texto)) return 'equipe';
  if (/\b(capital|cidade|em qual cidade|qual cidade|onde fica)\b/.test(texto)) return 'cidade';
  if (/\b(continente|hemisferio)\b/.test(texto)) return 'continente';
  if (/\b(qual pais|em qual pais|que pais|qual nacao|qual territorio)\b/.test(texto)) return 'pais';
  if (/\b(qual empresa|qual companhia|qual aplicativo|qual plataforma|qual grupo musical|qual banda|qual marca|quem desenvolveu|quem fundou)\b/.test(texto)) return 'organizacao';
  if (/\b(quem|qual jogador|qual tecnico|qual treinador|qual estilista|qual criador|qual cantora|qual cantor|qual atriz|qual ator|qual personalidade|qual imperador|qual filosofo|qual rei|qual rainha|qual presidente|qual farao|quem canta|quem criou|quem assinou|quem venceu|quem ganhou|quem foi)\b/.test(texto)) return 'pessoa';

  if (/\b(tecido|fibra|material|malha|trama|modelagem|corte de cabelo|estilo de moda|estetica)\b/.test(texto)) return 'moda';
  if (/\b(personagem|protagonista|vilao|anime|manga|tita|saiyajin|transformacao)\b/.test(texto) || tema === 'anime') return 'anime';
  if (/\b(trend|meme|tiktok|viral|viralizou|danca|coreografia|fyp|famoso|criadora|criador)\b/.test(texto) || tema === 'casos famosos') return 'internet';

  return 'tema';
}

function respostasUnicas(perguntas, perguntaAtual, validarCorreta, limite = 12) {
  const vistos = new Set();
  const respostas = [];

  for (const pergunta of perguntas) {
    if (!pergunta || pergunta === perguntaAtual) continue;
    const valor = respostaPrincipal(pergunta.r);
    const chave = normalizar(valor);
    if (!valor || !chave || vistos.has(chave)) continue;
    if (normalizar(respostaPrincipal(perguntaAtual.r)) === chave) continue;
    if (typeof validarCorreta === 'function' && validarCorreta(valor)) continue;
    vistos.add(chave);
    respostas.push(valor);
    if (respostas.length >= limite) break;
  }

  return respostas;
}

function embaralhar(valores) {
  const resultado = [...valores];
  for (let i = resultado.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [resultado[i], resultado[j]] = [resultado[j], resultado[i]];
  }
  return resultado;
}

function gerarOpcoesQuiz(pergunta, bancoTema, bancoCompleto, validarCorreta) {
  const bancoDoTema = Array.isArray(bancoTema) ? bancoTema : [];
  const bancoGeral = Array.isArray(bancoCompleto) ? bancoCompleto : bancoDoTema;
  const familia = familiaPergunta(pergunta);
  const mesmoTemaEFamilia = bancoDoTema.filter(item =>
    item.d === pergunta.d && familiaPergunta(item) === familia
  );
  const mesmaFamiliaGlobal = bancoGeral.filter(item => familiaPergunta(item) === familia);
  const mesmoTema = bancoDoTema;

  const candidatos = [];
  const vistos = new Set();
  for (const grupo of [mesmoTemaEFamilia, mesmaFamiliaGlobal, mesmoTema, bancoGeral]) {
    const restantes = Math.max(0, 12 - candidatos.length);
    if (!restantes) break;
    const respostas = respostasUnicas(grupo, pergunta, validarCorreta, restantes);
    for (const resposta of respostas) {
      const chave = normalizar(resposta);
      if (!chave || vistos.has(chave)) continue;
      vistos.add(chave);
      candidatos.push(resposta);
    }
  }

  const unicos = embaralhar(candidatos).slice(0, 3);

  if (unicos.length < 3) {
    // Último recurso para bancos muito pequenos: opções numéricas plausíveis.
    const numero = String(respostaPrincipal(pergunta.r)).match(/^(-?\d+(?:[.,]\d+)?)(.*)$/);
    if (numero) {
      const valor = Number(numero[1].replace(',', '.'));
      const sufixo = numero[2] || '';
      for (const delta of [-1, 1, 2, -2, 5, -5]) {
        const alternativa = String(valor + delta) + sufixo;
        const chave = normalizar(alternativa);
        if (!vistos.has(chave) && !(validarCorreta && validarCorreta(alternativa))) {
          vistos.add(chave);
          unicos.push(alternativa);
        }
        if (unicos.length >= 3) break;
      }
    }
  }

  if (unicos.length < 3) {
    throw new Error('Banco insuficiente para criar três alternativas: ' + String(pergunta?.p || 'pergunta sem enunciado'));
  }

  const correta = respostaPrincipal(pergunta.r);
  const distratores = embaralhar(unicos).slice(0, 3);
  const indiceCorreto = Math.floor(Math.random() * 4);
  const respostas = [...distratores];
  respostas.splice(indiceCorreto, 0, correta);

  const opcoes = respostas.map((valor, indice) => ({
    letra: LETRAS_QUIZ[indice],
    texto: formatarOpcao(valor),
  }));

  return {
    opcoes,
    respostaCorreta: LETRAS_QUIZ[indiceCorreto],
    textoCorreto: formatarOpcao(correta),
  };
}

module.exports = {
  LETRAS_QUIZ,
  normalizar,
  formatarOpcao,
  familiaPergunta,
  gerarOpcoesQuiz,
};
