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
  if (/\b(duracao|quanto tempo|quantos minutos|quantas horas|quantos segundos)\b/.test(texto)) return 'duracao';
  if (/\b(quantos|quantas|quanto e|quanto vale|qual numero|qual valor|calcule|resolva|determine|perimetro|area de|volume de|velocidade|temperatura|distancia)\b/.test(texto)) return 'numero';

  // Identifique a entidade pedida antes de considerar a competição citada.
  // Assim, sede, cidade da final e entidade organizadora não viram "seleção".
  if (/\b(qual jogador|qual tecnico|qual treinador|artilheiro|chuteira de ouro|bola de ouro|quem marcou|quem fez o gol|quem criou|quem assinou|qual pessoa|qual personalidade|qual imperador|qual filosofo|qual rei|qual rainha|qual presidente|qual farao)\b/.test(texto)) return 'pessoa';
  if (/\b(qual empresa|qual companhia|qual aplicativo|qual plataforma|qual grupo musical|qual banda|qual marca|qual entidade|qual organizacao|quem desenvolveu|quem fundou)\b/.test(texto)) return 'organizacao';
  if (/\b(qual continente|em qual continente|que continente)\b/.test(texto)) return 'continente';
  if (/\b(qual planeta|que planeta|em qual planeta|maior planeta|menor planeta|planeta mais)\b/.test(texto)) return 'planeta';
  if (/\b(ponto mais baixo da terra|menor altitude terrestre|ponto de menor altitude)\b/.test(texto)) return 'ponto_baixo_terra';
  if (/\b(ponto mais fundo do oceano|fossa oceanica|fossa das marianas|qual fossa)\b/.test(texto)) return 'fossa_oceanica';
  if (/\b(qual oceano|maior oceano|menor oceano|oceano mais)\b/.test(texto) && !/ciencia que estuda os oceanos/.test(texto)) return 'oceano';
  if (/\b(qual mar|maior mar|menor mar|mar mais)\b/.test(texto)) return 'mar';
  if (/\b(qual rio|maior rio|menor rio|rio mais|qual e o rio)\b/.test(texto) && !/rio de janeiro/.test(texto)) return 'rio';
  if (/\b(qual lago|maior lago|menor lago|lago mais)\b/.test(texto)) return 'lago';
  if (/\b(qual montanha|maior montanha|menor montanha|montanha mais|pico mais alto)\b/.test(texto)) return 'montanha';
  if (/\b(qual ilha|maior ilha|menor ilha|ilha mais)\b/.test(texto)) return 'ilha';
  if (/\b(qual deserto|maior deserto|menor deserto|deserto mais)\b/.test(texto)) return 'deserto';
  if (/\b(qual estreito|estreito que separa|estreito mais)\b/.test(texto)) return 'estreito';
  if (/\b(qual linha imaginaria|linha imaginaria|linha que divide a terra|linha que divide os hemisferios)\b/.test(texto)) return 'linha_geografica';
  if (/\b(qual estado|maior estado|menor estado|estado brasileiro)\b/.test(texto)) return 'estado';
  if (/\b(qual pais|em qual pais|de qual pais|que pais|qual nacao|qual territorio|primeiro pais|ultimo pais|maior pais|menor pais|pais mais|pais menos)\b/.test(texto)) return 'pais';
  if (/\b(capital|cidade|em qual cidade|qual cidade|onde fica|mais populosa)\b/.test(texto)) return 'cidade';
  if (/\b(estadio|arena esportiva|campo de futebol)\b/.test(texto)) return 'estadio';
  if (/\b(posicao|posicional)\b/.test(texto)) return 'posicao';
  if (/\b(time|clube|equipe|liga profissional|qual clube|qual time|em que clube)\b/.test(texto)) return 'equipe';

  // Competições de seleções: "quem derrotou o Brasil" e "quem venceu a Copa".
  // A pergunta precisa pedir o vencedor/adversário, não apenas mencionar o torneio.
  if (/\b(qual selecao|que selecao)\b/.test(texto)) return 'selecao';
  if (/\b(copa do mundo|copa america|copa de|eurocopa|copa das confederacoes|liga dos campeoes|champions league|mundial|semifinal|final)\b/.test(texto) &&
      /\b(quem derrotou|quem venceu|quem ganhou|quem eliminou|quem foi campeao|quem foi campea)\b/.test(texto)) return 'selecao';

  if (/\b(qual apelido|como e conhecido|como e chamada|qual e o nome|qual o nome)\b/.test(texto)) return 'apelido';
  if (/\b(quem|qual pessoa|qual estilista|qual criador|qual cantora|qual cantor|qual atriz|qual ator|qual personalidade|qual imperador|qual filosofo|qual rei|qual rainha|qual presidente|qual farao|quem canta|quem criou|quem assinou|quem venceu|quem ganhou|quem foi)\b/.test(texto)) return 'pessoa';

  if (/\b(tecido|fibra|material|malha|trama|modelagem|corte de cabelo|estilo de moda|estetica)\b/.test(texto) || tema === 'moda') return 'moda';
  if (/\b(personagem|protagonista|vilao|anime|manga|tita|saiyajin|transformacao)\b/.test(texto) || tema === 'anime') return 'anime';
  if (/\b(trend|meme|tiktok|viral|viralizou|danca|coreografia|fyp|criadora de conteudo|criador de conteudo|influenciador|rede social)\b/.test(texto) || tema.startsWith('trend') || tema === 'casos famosos') return 'internet';

  return 'tema';
}

function classificarFormatoResposta(valor) {
  const texto = respostaPrincipal(valor).trim().toLowerCase().replace(',', '.');
  if (/^[-+]?\d+(?:\.\d+)?$/.test(texto)) return 'numero';

  const medida = texto.match(/^[-+]?\d+(?:\.\d+)?\s*(metros?|quilometros?|centimetros?|milimetros?|minutos?|horas?|segundos?|dias?|semanas?|meses?|anos?|graus|km|cm|mm|m|h|s)$/i);
  if (medida) return 'medida:' + normalizar(medida[1]).replace(/s$/, '');

  if (/^[-+]?\d+(?:\.\d+)?\s*(?:a\.?c\.?|d\.?c\.?)$/i.test(texto)) return 'ano-era';
  return 'texto';
}

function respostasUnicas(perguntas, perguntaAtual, validarCorreta, limite = 12, vistosCompartilhados = new Set(), formatoEsperado = null) {
  const respostas = [];
  const respostaAtual = normalizar(respostaPrincipal(perguntaAtual?.r));

  for (const pergunta of perguntas) {
    if (!pergunta || pergunta === perguntaAtual) continue;
    const valor = respostaPrincipal(pergunta.r);
    const chave = normalizar(valor);
    if (!valor || !chave || vistosCompartilhados.has(chave) || respostaAtual === chave) continue;
    if (formatoEsperado && classificarFormatoResposta(valor) !== formatoEsperado) continue;
    if (typeof validarCorreta === 'function' && validarCorreta(valor)) continue;

    // O conjunto é partilhado entre os bancos: uma resposta repetida no tema
    // não consome uma vaga do lote global e não força fallback para outro tipo.
    vistosCompartilhados.add(chave);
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

function gerarDistratoresNumericos(pergunta, formatoEsperado, vistos, validarCorreta) {
  const texto = respostaPrincipal(pergunta?.r).trim();
  const numero = texto.match(/^(-?\d+(?:[.,]\d+)?)(\s*(?:metros?|quilometros?|centimetros?|milimetros?|minutos?|horas?|segundos?|dias?|semanas?|meses?|anos?|graus|km|cm|mm|m|h|s|a\.?c\.?|d\.?c\.?))?$/i);
  if (!numero || classificarFormatoResposta(texto) !== formatoEsperado) return [];

  const valor = Number(numero[1].replace(',', '.'));
  const sufixo = numero[2] || '';
  const casasDecimais = (numero[1].split(/[.,]/)[1] || '').length;
  const deltas = casasDecimais ? [-1, 1, -2, 2, -3, 3, -5, 5] : [-1, 1, 2, -2, 3, -3, 5, -5, 10, -10, 20, -20];
  const respostas = [];

  for (const delta of deltas) {
    const proximo = valor + delta;
    if (!Number.isFinite(proximo) || proximo === valor) continue;
    const representacao = casasDecimais ? proximo.toFixed(casasDecimais).replace('.', ',') : String(proximo);
    const alternativa = representacao + sufixo;
    const chave = normalizar(alternativa);
    if (!chave || vistos.has(chave) || (validarCorreta && validarCorreta(alternativa))) continue;
    vistos.add(chave);
    respostas.push(alternativa);
    if (respostas.length >= 8) break;
  }

  return respostas;
}

const DISTRATORES_COMPATIVEIS = Object.freeze({
  continente: ['América do Norte', 'Europa', 'Ásia', 'África', 'Oceania', 'Antártida', 'América do Sul'],
  planeta: ['Mercúrio', 'Vênus', 'Terra', 'Marte', 'Júpiter', 'Saturno', 'Urano', 'Netuno'],
  oceano: ['Atlântico', 'Índico', 'Ártico', 'Antártico'],
  mar: ['Mar de Coral', 'Mar da Arábia', 'Mar do Caribe', 'Mar do Sul da China'],
  rio: ['Nilo', 'Yangtzé', 'Mississippi', 'Congo'],
  lago: ['Tanganica', 'Superior', 'Malawi', 'Michigan'],
  montanha: ['K2', 'Kangchenjunga', 'Lhotse', 'Makalu'],
  ilha: ['Nova Guiné', 'Bornéu', 'Madagascar', 'Baffin'],
  deserto: ['Kalahari', 'Gobi', 'Atacama', 'Deserto da Arábia'],
  estreito: ['Bering', 'Bósforo', 'Malaca', 'Ormuz'],
  fossa_oceanica: ['Fossa de Tonga', 'Fossa das Filipinas', 'Fossa das Curilas', 'Fossa de Porto Rico'],
  ponto_baixo_terra: ['Depressão de Turpan', 'Depressão de Qattara', 'Vale da Morte', 'Depressão de Danakil'],
  estado: ['Pará', 'Mato Grosso', 'Minas Gerais', 'Bahia'],
  linha_geografica: ['Meridiano de Greenwich', 'Trópico de Câncer', 'Trópico de Capricórnio', 'Círculo Polar Ártico'],
});

function gerarDistratoresDeCategoria(familia, vistos, validarCorreta) {
  const respostas = [];
  for (const valor of DISTRATORES_COMPATIVEIS[familia] || []) {
    const chave = normalizar(valor);
    if (!chave || vistos.has(chave) || (validarCorreta && validarCorreta(valor))) continue;
    vistos.add(chave);
    respostas.push(valor);
  }
  return respostas;
}

function gerarOpcoesQuiz(pergunta, bancoTema, bancoCompleto, validarCorreta) {
  const bancoDoTema = Array.isArray(bancoTema) ? bancoTema : [];
  const bancoGeral = Array.isArray(bancoCompleto) ? bancoCompleto : bancoDoTema;
  const familia = familiaPergunta(pergunta);
  const formatoEsperado = classificarFormatoResposta(pergunta?.r);
  const mesmoTemaEFamilia = bancoDoTema.filter(item =>
    item.d === pergunta.d && familiaPergunta(item) === familia
  );
  const mesmaFamiliaGlobal = bancoGeral.filter(item => familiaPergunta(item) === familia);

  const candidatos = [];
  const vistos = new Set([normalizar(respostaPrincipal(pergunta?.r))]);

  // Primeiro esgota as respostas compatíveis do mesmo tema. Só recorre ao
  // banco global quando esse tema não tem três distratores, evitando misturar
  // Pelé com perguntas de Matemática ou nomes de áreas completamente alheias.
  candidatos.push(...respostasUnicas(
    mesmoTemaEFamilia,
    pergunta,
    validarCorreta,
    12,
    vistos,
    formatoEsperado
  ));

  if (candidatos.length < 3) {
    candidatos.push(...respostasUnicas(
      mesmaFamiliaGlobal,
      pergunta,
      validarCorreta,
      12 - candidatos.length,
      vistos,
      formatoEsperado
    ));
  }

  const suficientes = embaralhar(candidatos);
  if (suficientes.length < 3 && ['numero', 'medida', 'ano-era'].some(prefixo => formatoEsperado === prefixo || formatoEsperado.startsWith(prefixo + ':'))) {
    suficientes.push(...gerarDistratoresNumericos(pergunta, formatoEsperado, vistos, validarCorreta));
  }
  if (suficientes.length < 3) {
    suficientes.push(...gerarDistratoresDeCategoria(familia, vistos, validarCorreta));
  }

  if (suficientes.length < 3) {
    throw new Error(
      'Banco insuficiente para criar três alternativas compatíveis (' + familia + '): ' +
      String(pergunta?.p || 'pergunta sem enunciado')
    );
  }

  const correta = respostaPrincipal(pergunta.r);
  const distratores = suficientes.slice(0, 3);
  const indiceCorreto = Math.floor(Math.random() * 4);
  const respostas = [...distratores];
  respostas.splice(indiceCorreto, 0, correta);

  const opcoes = respostas.map((valor, indice) => ({
    letra: LETRAS_QUIZ[indice],
    texto: formatarOpcao(valor),
  }));
  const opcoesVisiveis = new Set(opcoes.map(opcao => normalizar(opcao.texto)));
  if (opcoesVisiveis.size !== 4) {
    throw new Error('As alternativas ficaram repetidas após a formatação: ' + String(pergunta?.p || 'pergunta sem enunciado'));
  }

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
  classificarFormatoResposta,
  gerarOpcoesQuiz,
};
