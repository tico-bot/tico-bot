'use strict';

const fs   = require('fs');
const path = require('path');
const { resolveDisplayName, sameWhatsAppIdentity, getAlternateSenderJids } = require('../../../utils/identity');
const { CANTADAS_EXTRAS } = require('../cantadas');
const { FORTUNAS_EXTRA } = require('../brincadeiras-extra');
const { montarCartaoJogo } = require('../cartao-jogo');
const { MALDICOES_EXTRA } = require('../maldizer-extra');

const { getAlvo, avisarSeSomenteGrupo, buildBar, montarCartaoMedidorBrincadeira } = require('./comum');

// ─── !ship
async function handleShip(sock, msg, content, jid, contactNames) {
  if (await avisarSeSomenteGrupo(sock, msg, jid, '/ship', 'Esta brincadeira precisa de duas pessoas diferentes marcadas na mesma mensagem.')) return;

  const contextInfo = content?.extendedTextMessage?.contextInfo;
  const mencionados = contextInfo?.mentionedJid || [];

  if (mencionados.length < 2) {
    await sock.sendMessage(jid, {
      text:
        '💘 *CENTRAL DO SHIP* 💘\n\n' +
        'Para criar uma análise, marque *duas pessoas diferentes*.\n\n' +
        '📊 O Tico vai gerar uma porcentagem de compatibilidade, classificação, química, sintonia e um veredito do Cupido.\n\n' +
        '*Exemplo:* !ship @fulano @ciclano\n\n' +
        '_Cada resultado é aleatório e feito apenas para diversão._',
    }, { quoted: msg });
    return;
  }

  const [jid1, jid2] = mencionados;
  const mesmaIdentidade = jid1 === jid2 || (
    (String(jid1).endsWith('@lid') || String(jid2).endsWith('@lid')) &&
    await sameWhatsAppIdentity(jid1, jid2, sock)
  );
  if (mesmaIdentidade) {
    await sock.sendMessage(jid, {
      text: '😂 O Cupido precisa de duas pessoas diferentes! Marque dois participantes para criar o ship.',
    }, { quoted: msg });
    return;
  }

  const [nome1, nome2] = await Promise.all([
    resolveDisplayName(jid1, sock, contactNames),
    resolveDisplayName(jid2, sock, contactNames),
  ]);

  const metade1 = nome1.slice(0, Math.ceil(nome1.length / 2));
  const metade2 = nome2.slice(Math.floor(nome2.length / 2));
  const nomeShip = (metade1 + metade2).toLowerCase();

  const pct = Math.floor(Math.random() * 101);
  const barra = buildBar(pct, '💘');

  const faixas = [
    {
      max: 10,
      emoji: '💀',
      nivel: 'Conexão quase impossível',
      quimica: 'Nenhuma faísca detectada ⚡',
      sintonia: 'Os sinais estão completamente desencontrados 📡',
      potencial: 'Muito baixo — talvez seja melhor começar pela amizade.',
      frases: [
        'Nem em universo paralelo... é um desastre total!',
        'A bola 8 chorou de pena. Não vai rolar jamais.',
        'Incompatíveis no nível molecular. Esquece.',
        'O próprio Cupido jogou o arco fora ao ver esse ship.',
        'O destino tentou cruzar os caminhos, mas mudou de ideia no último segundo.',
        'Até os algoritmos desistiram de encontrar um ponto em comum.',
      ],
      analises: [
        'O Cupido analisou os sinais e encontrou mais desencontros do que afinidades.',
        'A combinação parece precisar de um milagre, três conselhos e uma boa conversa.',
        'Os dois podem até se dar bem, mas o romance ainda está muito distante.',
      ],
      conselhos: [
        'Sem pressão: uma boa amizade já pode ser um ótimo começo.',
        'Não forcem o destino. Deixem a convivência falar mais alto.',
        'O Cupido recomenda paciência e expectativas bem baixas.',
      ],
    },
    {
      max: 25,
      emoji: '😬',
      nivel: 'Dupla improvável',
      quimica: 'Faísca tímida e instável ✨',
      sintonia: 'Poucos pontos em comum por enquanto 🎧',
      potencial: 'Baixo — seria preciso bastante entrosamento.',
      frases: [
        'Muito difícil... melhor nem tentar!',
        'Tem mais chance de cair um raio. Desiste.',
        'Seria necessário um milagre. E milagres são raros.',
        'O grupo torce, mas a matemática diz não.',
        'O Cupido está fazendo hora extra para tentar entender essa combinação.',
        'Pode existir uma história aqui, mas o primeiro capítulo está complicado.',
      ],
      analises: [
        'A compatibilidade é baixa, mas ainda existe espaço para surpresas.',
        'A dupla parece seguir ritmos diferentes e precisaria encontrar um meio-termo.',
        'Os sinais são tímidos; falta descobrir se existe interesse dos dois lados.',
      ],
      conselhos: [
        'Uma conversa sincera vale mais do que qualquer porcentagem.',
        'Comecem sem pressa e descubram o que realmente têm em comum.',
        'O Cupido sugere não confundir curiosidade com paixão.',
      ],
    },
    {
      max: 40,
      emoji: '🤷',
      nivel: 'Amizade em potencial',
      quimica: 'Alguns sinais de química 🔎',
      sintonia: 'Entrosamento moderado 🤝',
      potencial: 'Moderado — a amizade parece mais promissora que o romance.',
      frases: [
        'Tem mais chance de virar amizade do que namoro.',
        'Dá para ser colega de trabalho no máximo.',
        'Nada de mais. Talvez uns dois dias de conversa.',
        'Ship fraquinho. Existe esperança, mas pouca.',
        'O Cupido vê uma possibilidade, mas não está comprando as alianças ainda.',
        'Pode dar certo como dupla, desde que ninguém apresse as coisas.',
      ],
      analises: [
        'Existe alguma afinidade, mas ela ainda não se transformou em química romântica.',
        'A dupla pode funcionar muito bem na amizade e surpreender com o tempo.',
        'Há pontos em comum, porém ainda falta aquela conexão especial.',
      ],
      conselhos: [
        'Invistam em boas conversas e deixem a afinidade crescer naturalmente.',
        'Não pulem etapas: conheçam um ao outro primeiro.',
        'O Cupido recomenda um rolê de amigos antes de qualquer declaração.',
      ],
    },
    {
      max: 55,
      emoji: '🤝',
      nivel: 'Sintonia em construção',
      quimica: 'Química equilibrada 💫',
      sintonia: 'Boa possibilidade de conversa 🗣️',
      potencial: 'Intermediário — depende da dedicação dos dois.',
      frases: [
        'Uma amizade improvável, mas possível!',
        'Pode rolar algo, mas alguém vai ter que se esforçar muito.',
        'Na média. Com dedicação pode evoluir!',
        'Nem ótimo, nem ruim. Depende da vibe do dia.',
        'O resultado ficou no meio-termo: o Cupido não aprova nem reprova.',
        'A história pode começar devagar e ganhar força com o tempo.',
      ],
      analises: [
        'A dupla tem uma base razoável e pode desenvolver uma conexão mais forte.',
        'Existe equilíbrio entre os dois, mas ainda falta um pouco de ousadia.',
        'A compatibilidade está aberta: pequenas atitudes podem mudar o rumo da história.',
      ],
      conselhos: [
        'Se houver interesse, demonstrem com respeito e sem joguinhos.',
        'Uma boa conversa pode revelar muito mais do que este teste.',
        'O Cupido recomenda dar uma chance ao diálogo.',
      ],
    },
    {
      max: 70,
      emoji: '👀',
      nivel: 'Clima promissor',
      quimica: 'Faísca bem visível 🔥',
      sintonia: 'Boa sintonia e troca de energia 🎶',
      potencial: 'Bom — há espaço para algo especial.',
      frases: [
        'Esse ship tem potencial! Alguém incentiva!',
        'Tem algo aí. Só falta o empurrãozinho certo.',
        'A faísca existe. Alguém precisa soprar.',
        'O grupo já está vendo o que eles ainda não perceberam.',
        'O Cupido está observando de perto. Essa dupla merece atenção!',
        'A combinação tem tudo para render boas histórias.',
      ],
      analises: [
        'Os sinais são positivos e a dupla parece ter bastante coisa em comum.',
        'A química está aparecendo; agora falta descobrir se a sintonia é recíproca.',
        'Existe potencial para transformar uma boa conexão em algo maior.',
      ],
      conselhos: [
        'Não deixem a timidez atrapalhar uma boa oportunidade.',
        'Se o interesse for mútuo, um convite pode ser o próximo passo.',
        'O Cupido recomenda investir em momentos juntos.',
      ],
    },
    {
      max: 85,
      emoji: '🔥',
      nivel: 'Casal de respeito',
      quimica: 'Química intensa ❤️‍🔥',
      sintonia: 'Sintonia acima da média 🎯',
      potencial: 'Muito bom — combinação forte.',
      frases: [
        'Está pegando fogo esse ship! Vai em frente!',
        'Quente demais! Só falta oficializar!',
        'Combinação explosiva. O grupo aprova com entusiasmo.',
        'Deu match nos astros. Não desperdicem isso!',
        'O Cupido já está separando as melhores músicas para a história.',
        'Essa dupla tem presença, energia e um potencial enorme.',
      ],
      analises: [
        'A combinação apresenta sinais fortes de afinidade e interesse.',
        'A dupla parece se complementar e tem boas chances de se entender.',
        'O nível de sintonia é alto; o próximo passo depende dos envolvidos.',
      ],
      conselhos: [
        'Aproveitem a conexão, mas mantenham sempre o respeito e a sinceridade.',
        'Uma iniciativa na hora certa pode transformar o clima em algo real.',
        'O Cupido recomenda não deixar uma boa oportunidade passar.',
      ],
    },
    {
      max: 95,
      emoji: '💍',
      nivel: 'Quase almas gêmeas',
      quimica: 'Química de cinema 🎬',
      sintonia: 'Sintonia quase perfeita 💞',
      potencial: 'Altíssimo — o grupo já pode começar a torcer.',
      frases: [
        'SHIP CONFIRMADO! Alguém avisa logo!',
        'Isso é praticamente um noivado. Falta só o anel.',
        'Nível casamento civil. O cartório está esperando.',
        'O universo inteiro torce por esse casal. Não decepcionem!',
        'O Cupido está sorrindo: essa combinação é especial.',
        'Se depender da torcida do grupo, esse casal já está formado.',
      ],
      analises: [
        'A afinidade é muito alta e a dupla parece combinar em vários aspectos.',
        'O resultado aponta para uma conexão marcante e cheia de possibilidades.',
        'Os sinais são fortes: existe uma boa chance de essa dupla render uma história bonita.',
      ],
      conselhos: [
        'Valorizem a conexão e conversem abertamente sobre o que sentem.',
        'O Cupido recomenda coragem, carinho e reciprocidade.',
        'Está na hora de descobrir se a sintonia do teste também existe fora dele.',
      ],
    },
    {
      max: 101,
      emoji: '👑',
      nivel: 'Almas gêmeas lendárias',
      quimica: 'Química máxima — faíscas por todos os lados 💥',
      sintonia: 'Sintonia de outro universo 🌌',
      potencial: 'Extraordinário — o Cupido está de pé aplaudindo.',
      frases: [
        'AMOR PERFEITO! Feitos um para o outro! 🌹',
        'ALMAS GÊMEAS CONFIRMADAS! Isso é raro demais!',
        'Nível épico! Esse ship vai entrar para a história do grupo!',
        '100%! O destino já escolheu. É inevitável. 💫',
        'O Cupido pediu férias: encontrou a combinação perfeita!',
        'Até as estrelas parecem estar torcendo por essa dupla. ✨',
      ],
      analises: [
        'A análise fictícia encontrou uma combinação extraordinária em todos os aspectos.',
        'A dupla alcançou o topo do medidor: o Cupido não tem mais nada a acrescentar.',
        'É o tipo de resultado que vira assunto no grupo por muito tempo.',
      ],
      conselhos: [
        'Se existir interesse dos dois lados, não tenham medo de demonstrar.',
        'Cuidem da conexão com carinho, respeito e reciprocidade.',
        'O Cupido recomenda guardar este resultado para a história do casal.',
      ],
    },
  ];

  const faixa = faixas.find(item => pct < item.max);
  const escolher = lista => lista[Math.floor(Math.random() * lista.length)];
  const comentario = escolher(faixa.frases);
  const analise = escolher(faixa.analises);
  const conselho = escolher(faixa.conselhos);

  await sock.sendMessage(jid, {
    text:
      '💘 *RELATÓRIO DE COMPATIBILIDADE* 💘\n\n' +
      '👥 *Dupla analisada:* *' + nome1 + '* 💞 *' + nome2 + '*\n' +
      '🏷️ *Nome do ship:* _' + nomeShip + '_\n\n' +
      '📊 *Compatibilidade:* *' + pct + '%*\n' +
      barra + '\n\n' +
      '🏆 *Classificação:* ' + faixa.emoji + ' ' + faixa.nivel + '\n' +
      '🔥 *Química:* ' + faixa.quimica + '\n' +
      '🗣️ *Sintonia:* ' + faixa.sintonia + '\n' +
      '🚀 *Potencial:* ' + faixa.potencial + '\n\n' +
      '🧠 *Análise do Cupido:*\n_' + analise + '_\n\n' +
      '💬 *Veredito:* _' + comentario + '_\n\n' +
      '💌 *Conselho do Cupido:*\n_' + conselho + '_\n\n' +
      '_Resultado aleatório, criado apenas para diversão. O Cupido não é responsável por declarações inesperadas._',
    mentions: [jid1, jid2],
  }, { quoted: msg });
}

// ─── !xingar ──────────────────────────────────────────────────────────────────
async function handleXingar(sock, msg, content, jid, author, contactNames) {
  const contextInfo = content?.extendedTextMessage?.contextInfo;
  const senderJid   = msg.key.participant || msg.key.remoteJid;
  const { alvoJid, mentionedJid, nome } = await getAlvo(contextInfo, senderJid, contactNames, sock);
  const display = mentionedJid ? nome : author;

    const xingamentos = [
  // 🍑 Picantes mas engraçados
  'Viado sem graça! 🏳️‍🌈',
  'Corno feliz! 🦌',
  'Arrombado(a) de primeira viagem! 🚪',
  'Filho(a) de uma égua! 🐴',
  'Bosta embrulhada em celofane! 🎁',
  'Otário(a) com diploma! 🎓',
  'Porra nenhuma em forma humana! 💀',
  'Cu de frango assado! 🍗',
  'Merda com perna! 💩',
  'Inútil até pra encher linguiça! 🌭',
  'Babaca de carteirinha! 💳',
  'Idiota com WiFi! 📶',
  'Bundão com autoestima! 🍑',
  'Trouxa graduado(a)! 🎓',
  'Palhaço(a) sem circo! 🤡',
  'Lixo com pretensão! 🗑️',
  'Cretino(a) de luxo! 💎',
  'Imbecil com charme! ✨',
  'Retardado(a) funcional! 🧠',
  'Bocó com celular novo! 📱',
  'Pateta profissional! 🤪',
  'Panaca com aspirações! 🚀',
  'Zé mané evoluído! 🦧',
  'Energúmeno(a) simpático(a)! 😊',
  'Jumento(a) alfabetizado(a)! 🫏',
  'Animal irracional com conta no Insta! 🐒',
  'Desgraçado(a) querido(a)! 🥰',
  'Vagabundo(a) com horário! ⏰',
  'Lazarento(a) cheiroso(a)! 🌸',
  'Safado(a) sem coragem! 😏',
];

  const xingamento = xingamentos[Math.floor(Math.random() * xingamentos.length)];

  await sock.sendMessage(jid, {
    text:
      `🤬 *${display.toUpperCase()}*, você é um(a):\n\n` +
      `*${xingamento}*\n\n` +
      `_Só na brincadeira, não leva a sério! 😂_`,
    mentions: mentionedJid ? [alvoJid] : [],
  }, { quoted: msg });
}

// ─── !elogio ──────────────────────────────────────────────────────────────────
async function handleElogio(sock, msg, content, jid, author, contactNames) {
  const contextInfo = content?.extendedTextMessage?.contextInfo;
  const senderJid   = msg.key.participant || msg.key.remoteJid;
  const { alvoJid, mentionedJid, nome } = await getAlvo(contextInfo, senderJid, contactNames, sock);
  const display = mentionedJid ? nome : author;

  const elogios = [
    { emoji: '🌟', texto: 'Uma das pessoas mais incríveis que já conheci!' },
    { emoji: '💡', texto: 'Tem uma inteligência que impressiona todo mundo.' },
    { emoji: '😄', texto: 'Seu sorriso ilumina qualquer ambiente!' },
    { emoji: '💪', texto: 'Tem uma força interior que poucos possuem.' },
    { emoji: '🎨', texto: 'Criativo(a) de um jeito que ninguém consegue copiar.' },
    { emoji: '❤️', texto: 'Uma das pessoas mais generosas que existem.' },
    { emoji: '🚀', texto: 'Vai longe! O sucesso é inevitável pra você.' },
    { emoji: '🌈', texto: 'Alegra o dia de todos ao redor simplesmente existindo.' },
    { emoji: '🧠', texto: 'Resolve qualquer problema com uma facilidade absurda.' },
    { emoji: '🎯', texto: 'Quando foca em algo, não tem quem pare!' },
    { emoji: '🌺', texto: 'Tem uma energia que contagia todo mundo positivamente.' },
    { emoji: '💎', texto: 'Uma pessoa rara — dessas que aparecem uma vez na vida.' },
    { emoji: '🦁', texto: 'Tem coragem pra encarar qualquer desafio de frente.' },
    { emoji: '🎵', texto: 'Deixa tudo ao redor mais bonito só com sua presença.' },
    { emoji: '🌙', texto: 'Brilha mesmo nas situações mais difíceis.' },
    { emoji: '🤝', texto: 'É o tipo de pessoa que nunca abandona quem precisa.' },
    { emoji: '⭐', texto: 'Uma estrela que ninguém consegue apagar.' },
    { emoji: '🍀', texto: 'Quem te tem por perto tem muita sorte!' },
  ];

  const { emoji, texto } = elogios[Math.floor(Math.random() * elogios.length)];

  await sock.sendMessage(jid, {
    text:
      `💐 *ELOGIO PARA ${display.toUpperCase()}* 💐\n\n` +
      `${emoji} _${texto}_\n\n` +
      `_Elogio 100% verdadeiro e merecido! ✨_`,
    mentions: mentionedJid ? [alvoJid] : [],
  }, { quoted: msg });
}

// ─── !crush ──────────────────────────────────────────────────────────────────
async function handleCrush(sock, msg, content, jid, author, contactNames) {
  if (await avisarSeSomenteGrupo(sock, msg, jid, '/crush', 'É necessário marcar outra pessoa para calcular a compatibilidade do crush.')) return;

  const contextInfo  = content?.extendedTextMessage?.contextInfo;
  const mentionedJid = contextInfo?.mentionedJid?.[0] || null;

  if (!mentionedJid) {
    await sock.sendMessage(jid, {
      text: '💘 Marca seu crush!\nExemplo: *!crush @fulano*',
    }, { quoted: msg });
    return;
  }

  const senderJid = msg.key.participant || msg.key.remoteJid;
  if (await sameWhatsAppIdentity(mentionedJid, senderJid, sock, [], getAlternateSenderJids(msg))) {
    await sock.sendMessage(jid, {
      text: '😂 Narcisista! Você não pode ser seu próprio crush! 💀',
    }, { quoted: msg });
    return;
  }

  const nomeAlvo = await resolveDisplayName(mentionedJid, sock, contactNames);
  const chance   = Math.floor(Math.random() * 101);

  const faixas = [
    {
      max: 10, emoji: '💀',
      frases: [
        'Nem em sonho vai rolar... Desiste logo!',
        'O universo gargalhou quando você pensou nisso. 😭',
        `${nomeAlvo} nem sabe que você existe nesse nível. 💀`,
        'Zero chance. Nem com muito esforço. Parte pra próxima.',
      ],
    },
    {
      max: 25, emoji: '💔',
      frases: [
        'Não vai rolar. Parte pra próxima! 😬',
        `${nomeAlvo} te vê como... nada. Infelizmente. 😅`,
        'A chance é tão pequena que nem aparece no gráfico.',
        'Amor não correspondido clássico. Chora e segue em frente.',
      ],
    },
    {
      max: 45, emoji: '🤷',
      frases: [
        'Talvez! Ninguém sabe. Tenta a sorte! 😅',
        'Cinquenta por cento de esperança, cinquenta de decepção.',
        `${nomeAlvo} pode até ter notado você. Ou não. Vai saber.`,
        'Incerto. O destino tá de mau humor hoje.',
      ],
    },
    {
      max: 65, emoji: '💕',
      frases: [
        `Tem uma boa chance! Vai lá falar com ${nomeAlvo}! 👀`,
        'A energia tá favorável! Só falta você tomar coragem.',
        `${nomeAlvo} provavelmente já te notou. Aproveita! 😏`,
        'Dá pra rolar sim! Para de procrastinar e age logo!',
      ],
    },
    {
      max: 85, emoji: '🔥',
      frases: [
        'Tá pegando fogo! Só falta dar o primeiro passo!',
        `${nomeAlvo} tá esperando sem saber que tá esperando. Corre!`,
        'A faísca já existe. Só falta você soprar. 🔥',
        'Quente demais! O grupo todo já viu que tem clima!',
      ],
    },
    {
      max: 99, emoji: '💍',
      frases: [
        'Casamento confirmado pelo universo! 😍✨',
        `${nomeAlvo} e você foram feitos um pro outro. Fica claro.`,
        'Nível noivado. Só falta o anel e a festa. 💍',
        'O destino já decidiu. Você só precisa aparecer.',
      ],
    },
    {
      max: 101, emoji: '👑',
      frases: [
        'ALMA GÊMEA! Escritos nas estrelas! 🌟',
        `${nomeAlvo} é sua pessoa. Sem discussão. O cosmos confirmou.`,
        '100%! Isso é raro demais. Não desperdiça essa chance! 👑',
        'Amor épico nível filme. O grupo inteiro vai vibrar com isso. 🎊',
      ],
    },
  ];

  const faixa  = faixas.find(f => chance < f.max);
  const resposta = faixa.frases[Math.floor(Math.random() * faixa.frases.length)];
  const barra  = buildBar(chance, '💘');

  await sock.sendMessage(jid, {
    text:
      `💘 *CRUSH REPORT* 💘\n\n` +
      `*${author}* tem crush em *${nomeAlvo}*\n\n` +
      `${barra} *${chance}%* ${faixa.emoji}\n\n` +
      `💬 _${resposta}_`,
    mentions: [mentionedJid],
  }, { quoted: msg });
}

// ─── !cantada ─────────────────────────────────────────────────────────────────
async function handleCantada(sock, msg, content, jid, author, contactNames) {
  const contextInfo  = content?.extendedTextMessage?.contextInfo;
  const mentionedJid = contextInfo?.mentionedJid?.[0] || null;
  const nomeAlvo = mentionedJid
    ? await resolveDisplayName(mentionedJid, sock, contactNames)
    : null;

  const cantadas = [
    'Você é tão bonito(a) que até o WiFi fica mais rápido perto de você. 📶',
    'Sabe que você me lembra minha conta bancária? Sempre no meu pensamento. 💭',
    'Posso te seguir no Instagram? Minha mãe sempre me disse pra seguir meus sonhos. 😏',
    'Você tem GPS? Porque me perdi nos seus olhos. 👀',
    'Você é chef? Porque tá destruindo meu coração igual a um prato gourmet. 👨‍🍳',
    'Se beleza fosse crime, você estaria preso(a) há anos. 🔒',
    'Você é Google? Porque tem tudo que eu tava procurando. 🔍',
    'Seu pai é ladrão? Porque você roubou meu coração. 💔',
    'Você é anestesista? Porque me deixou completamente apaixonado(a). 💉',
    'Sabe programar? Porque você travou meu coração com um bug de amor. 💻',
    'Você é um alarme? Porque você é a primeira coisa que quero ver de manhã. ⏰',
    'É de outro planeta? Porque uma pessoa assim não existe na Terra. 🪐',
    'Você é espelho? Porque me vejo com você. 🪞',
    'Sabe fazer macarrão? Porque você é macarrão. 🍝',
    'Você é elevador? Porque me eleva só de te ver. 🛗',
    'É músico(a)? Porque você tem o ritmo do meu coração. 🎵',
    'Você gosta de redes sociais? Porque você tem todos os meus likes. ❤️',
    'É médico(a)? Porque meu coração acelera quando você aparece. 💓',
    'Você é wi-fi? Porque sinto sua conexão de longe. 📡',
    'É padeiro(a)? Porque você é um pão. 🍞',
    ...CANTADAS_EXTRAS,
  ];

  const cantada = cantadas[Math.floor(Math.random() * cantadas.length)];
  const destino = nomeAlvo ? ` para *${nomeAlvo}*` : '';

  const reacoes = [
    '😏 Funcionou ou deu cringe?',
    '🤡 Pode apostar que não vai funcionar.',
    '😂 Quem escreveu isso merece um prêmio.',
    '👀 Aguardando a resposta...',
    '🫣 Coragem! Pelo menos tentou!',
  ];

  const reacao = reacoes[Math.floor(Math.random() * reacoes.length)];

  await sock.sendMessage(jid, {
    text:
      `💋 *CANTADA${destino ? ` DE ${author.toUpperCase()}` : ''}*${destino}\n\n` +
      `_"${cantada}"_\n\n` +
      `${reacao}`,
    mentions: mentionedJid ? [mentionedJid] : [],
  }, { quoted: msg });
}

// ─── !safadeza ───────────────────────────────────────────────────────────────
async function handleSafadeza(sock, msg, content, jid, author, contactNames) {
  const contextInfo = content?.extendedTextMessage?.contextInfo;
  const senderJid   = msg.key.participant || msg.key.remoteJid;
  const { alvoJid, mentionedJid, nome } = await getAlvo(contextInfo, senderJid, contactNames, sock);
  const pct     = Math.floor(Math.random() * 101);
  const display = mentionedJid ? nome : author;

  const faixas = [
    {
      max: 10, emoji: '😇',
      frases: [
        'Santinho(a)! Nem sabe o que é safadeza!',
        'Puro(a) como água de nascente. Impressionante.',
        'Inocente demais. O grupo te protege. 🕊️',
        'Zero safadeza. Nem por acidente.',
      ],
    },
    {
      max: 25, emoji: '🥺',
      frases: [
        'Inocentinho(a) demais! Precisa se soltar!',
        'Tem um potencial aí escondido, mas ainda não acordou.',
        'Certinho(a) na teoria. Na prática... talvez. 👀',
        'Ainda na fase de corar com piada de duplo sentido.',
      ],
    },
    {
      max: 40, emoji: '😊',
      frases: [
        'Certinho(a) por fora, mas tem um olhar suspeito! 👀',
        'Na rua é educado(a), mas no zap já mandou umas coisas... 😏',
        'Parece inocente mas o histórico de conversa diz outra coisa.',
        'Safadinho(a) envergonhado(a). O pior tipo. 😂',
      ],
    },
    {
      max: 55, emoji: '😏',
      frases: [
        'Na média! Safado(a) na medida certa!',
        'Nem santo(a) nem demônio. Um equilíbrio suspeito.',
        'Safadeza controlada. Sabe a hora certa de liberar.',
        'O grupo já desconfia mas não tem prova ainda.',
      ],
    },
    {
      max: 70, emoji: '🔥',
      frases: [
        'Bastante safado(a)! Todo mundo já desconfia!',
        'Safadeza em nível avançado. O grupo já sabe de tudo.',
        'Tá no top 3 mais safados(as) do grupo facilmente.',
        'Ninguém se surpreende mais com as histórias dessa pessoa. 😂',
      ],
    },
    {
      max: 84, emoji: '😈',
      frases: [
        'Muito safado(a)! Uma lenda viva do grupo!',
        'Nível lendário. As histórias já viraram folclore.',
        'Devia ter um aviso de conteúdo adulto antes de falar.',
        'O grupo usa como referência de safadeza. Orgulho duvidoso. 🏅',
      ],
    },
    {
      max: 92, emoji: '👹',
      frases: [
        'Nível absurdo! Deveria ter vergonha... mas não tem!',
        'Safadeza que assusta até os mais experientes do grupo.',
        'Ultrapassou limites que nem sabíamos que existiam.',
        'A psicologia ainda não tem nome pra esse nível. 💀',
      ],
    },
    {
      max: 99, emoji: '☠️',
      frases: [
        'PERIGO EXTREMO! Fuja enquanto é tempo!',
        'Safadeza biónica. Um fenômeno da natureza.',
        'Nem o diabo acredita no que essa pessoa já fez.',
        'O grupo considera colocar uma placa de aviso antes de responder. ☠️',
      ],
    },
    {
      max: 101, emoji: '🏆',
      frases: [
        '100% SAFADO(A)! Campeão(ã) absoluto(a) do grupo! 🎊',
        'Hall da fama da safadeza. Intocável. Lendário(a).',
        'Número um. Inigualável. O grupo nunca viu igual.',
        'RECORDE MUNDIAL! Precisam criar uma categoria nova só pra essa pessoa. 👑',
      ],
    },
  ];

  const faixa = faixas.find(f => pct < f.max);
  const frase = faixa.frases[Math.floor(Math.random() * faixa.frases.length)];
  const barra = buildBar(pct, '🟥');

  await sock.sendMessage(jid, {
    text: montarCartaoMedidorBrincadeira({ emoji: faixa.emoji, titulo: 'SAFADÔMETRO', display, indicador: barra + ' *' + pct + '%*', frase }),
    mentions: mentionedJid ? [alvoJid] : [],
  }, { quoted: msg });
}

// ─── !maldizer
async function handleMaldizer(sock, msg, jid, author, content, contactNames) {
  const contextInfo = content?.extendedTextMessage?.contextInfo;
  const senderJid = msg.key.participant || msg.key.remoteJid;
  const { alvoJid, mentionedJid, nome } = await getAlvo(contextInfo, senderJid, contactNames, sock);
  const display = mentionedJid ? nome : author;

  const maldicoes = [
    `*${display}* vai pisar em LEGO descalço(a) todo dia pelo resto da vida! 😱`,
    `*${display}* está condenado(a) a ter Wi-Fi lento exatamente na hora de mandar mensagem importante! 📵`,
    `Os carregadores de *${display}* vão quebrar sempre na hora mais crítica! 🔌`,
    `Uma música irritante vai ficar presa na cabeça de *${display}* por toda a eternidade! 🎵`,
    `*${display}* vai errar a cama toda vez que se jogar nela de noite! 🛏️`,
    `A bateria de *${display}* vai sempre chegar a 1% longe de qualquer tomada! 🔋`,
    `Todo sorvete de *${display}* vai cair antes da primeira lambida! 🍦`,
    `*${display}* vai chegar um minuto atrasado(a) pra tudo pelo resto da vida! ⏰`,
    `Os fones de *${display}* vão enrolar do nada pra sempre! 🎧`,
    `*${display}* vai morder a língua pelo menos uma vez por dia! 😬`,
    `*${display}* sempre vai mandar mensagem pra pessoa errada no pior momento! 📱`,
    `O dedo mindinho de *${display}* vai encontrar cada quina de móvel existente! 🦶`,
    `*${display}* vai abrir embalagem de salgadinho e ela vai rasgar pelo lado errado pra sempre! 🍿`,
    `*${display}* sempre vai esquecer o que ia falar exatamente quando abrir a boca! 🗣️`,
    `Toda vez que *${display}* deitar pra dormir, vai lembrar de uma vergonha de 10 anos atrás! 😳`,
    `*${display}* vai sempre colocar a roupa ao contrário na pressa! 👕`,
    `O último biscoito do pacote de *${display}* vai sempre quebrar dentro da embalagem! 🍪`,
    ...MALDICOES_EXTRA.map(frase => frase.replaceAll('{nome}', '*' + display + '*')),
  ];

  const maldicao = maldicoes[Math.floor(Math.random() * maldicoes.length)];

  const encerramentos = [
    '_Que o universo tenha piedade! 💀_',
    '_Está lançada. Sem volta. ☠️_',
    '_O destino anotou. Boa sorte. 🔮_',
    '_Rezem por *' + display + '*. Vai precisar. 😈_',
    '_Nem simpatia resolve isso. 💀_',
  ];

  const encerramento = encerramentos[Math.floor(Math.random() * encerramentos.length)];

  await sock.sendMessage(jid, {
    text: `🔮 *MALDIÇÃO DE ${display.toUpperCase()}* 🔮\n\n☠️ _${maldicao}_\n\n${encerramento}`,
    mentions: mentionedJid ? [alvoJid] : [],
  }, { quoted: msg });
}

// ─── !fortuna
async function handleFortuna(sock, msg, jid, author, content, contactNames) {
  const contextInfo = content?.extendedTextMessage?.contextInfo;
  const senderJid = msg.key.participant || msg.key.remoteJid;
  const { alvoJid, mentionedJid, nome } = await getAlvo(contextInfo, senderJid, contactNames, sock);
  const display = mentionedJid ? nome : author;

  const fortunas = [
    { emoji: '💎', texto: `*${display}* encontrará riqueza em um lugar completamente inesperado. Fique atento(a).` },
    { emoji: '😊', texto: `Uma alegria enorme está chegando pra *${display}* sem avisar. Prepare o coração.` },
    { emoji: '✨', texto: `O destino conspira completamente a favor de *${display}* agora. Não desperdice.` },
    { emoji: '🌟', texto: `Algo muito bom está prestes a acontecer com *${display}*. O universo já decidiu.` },
    { emoji: '🍀', texto: `A sorte está do lado de *${display}* hoje. Tudo que tentar vai fluir. Aproveite.` },
    { emoji: '❤️', texto: `Alguém especial vai aparecer na vida de *${display}* em breve. Os sinais já estão aí.` },
    { emoji: '📈', texto: `Uma oportunidade única está chegando pra *${display}*. Quem hesitar vai perder.` },
    { emoji: '🎁', texto: `Uma surpresa agradável está a caminho de *${display}*. Pode ser hoje mesmo.` },
    { emoji: '🌙', texto: `A noite reserva algo especial pra *${display}*. Não duerma cedo.` },
    { emoji: '🤝', texto: `Uma velha amizade vai se renovar na vida de *${display}*. Talvez mais do que amizade.` },
    { emoji: '🚀', texto: `*${display}* está prestes a dar um salto que vai surpreender todo mundo, inclusive você.` },
    { emoji: '🌊', texto: `Uma onda de mudança está chegando pra *${display}*. Surfe ou afunda. A escolha é sua.` },
    { emoji: '🎯', texto: `*${display}* vai acertar em cheio em algo que tentou antes e não deu certo. Tente de novo.` },
    { emoji: '🦋', texto: `Uma transformação silenciosa está acontecendo com *${display}*. Em breve todos vão notar.` },
    { emoji: '🔑', texto: `*${display}* vai encontrar a resposta que procura onde menos espera. Preste atenção.` },
  ];

  fortunas.push(...FORTUNAS_EXTRA.map(item => ({
    emoji: item.emoji,
    texto: item.texto.replaceAll('{nome}', display),
  })));

  const { emoji, texto } = fortunas[Math.floor(Math.random() * fortunas.length)];

  const encerramentos = [
    '_O universo falou. Acredite._',
    '_O biscoito nunca mente. Confie._',
    '_Está escrito. É pra acontecer._',
    '_Guarda essa mensagem. Você vai lembrar dela._',
  ];

  const encerramento = encerramentos[Math.floor(Math.random() * encerramentos.length)];

  await sock.sendMessage(jid, {
    text: montarCartaoJogo('🥠 *BISCOITO DA FORTUNA*', [
      `👤 *Destinatário:* ${display}`,
      '',
      `${emoji} _${texto}_`,
      '',
      encerramento,
      '_Mensagem aleatória para entretenimento; não é uma previsão real._',
    ]),
    mentions: mentionedJid ? [alvoJid] : [],
  }, { quoted: msg });
}

// ─── !compatibilidade
async function handleCompatibilidade(sock, msg, content, jid, author, contactNames) {
  if (await avisarSeSomenteGrupo(sock, msg, jid, '/compatibilidade', 'A análise compara você com outra pessoa marcada na conversa.')) return;

  const contextInfo = content?.extendedTextMessage?.contextInfo;
  const mentionedJid = contextInfo?.mentionedJid?.[0] || null;

  if (!mentionedJid) {
    await sock.sendMessage(jid, {
      text: '⚠️ Marca alguém!\nExemplo: *!compatibilidade @fulano*',
    }, { quoted: msg });
    return;
  }

  const nomeAlvo = await resolveDisplayName(mentionedJid, sock, contactNames);
  const pct = Math.floor(Math.random() * 101);
  const barra = buildBar(pct, '❤️');

  const faixas = [
    {
      max: 11,
      emoji: '💔',
      frases: [
        `Incompatíveis demais! *${author}* e *${nomeAlvo}* nem como vizinhos funcionariam. 😬`,
        `O universo disse não. *${author}* e *${nomeAlvo}* são forças opostas que não se atraem. 💔`,
        `*${author}* e *${nomeAlvo}* juntos? Os astros riram e voltaram a dormir. 😂`,
        `Menos de 10%! *${author}* e *${nomeAlvo}* dariam errado em qualquer dimensão paralela. 💀`,
      ],
    },
    {
      max: 31,
      emoji: '😅',
      frases: [
        `*${author}* e *${nomeAlvo}* são bem diferentes... mas impossível nunca é, né? Com muito esforço. 😅`,
        `Baixa compatibilidade. *${author}* e *${nomeAlvo}* precisariam de milagre e terapia. 🙏`,
        `*${author}* e *${nomeAlvo}* têm potencial zero, mas o coração é teimoso. Boa sorte. 😬`,
        `Difícil, mas não impossível. *${author}* e *${nomeAlvo}* só precisam de paciência infinita. ☕`,
      ],
    },
    {
      max: 51,
      emoji: '🤝',
      frases: [
        `*${author}* e *${nomeAlvo}* dão uma boa amizade! Romance é arriscado demais pra esse nível. 😅`,
        `50/50! *${author}* e *${nomeAlvo}* se dão bem, mas um relacionamento seria uma aposta. 🎲`,
        `*${author}* e *${nomeAlvo}* têm química de colega de trabalho. Funciona no horário comercial. 🤝`,
        `Na metade! *${author}* e *${nomeAlvo}* provavelmente já tiveram uma discussão estranha. Convivem bem assim mesmo. 😂`,
      ],
    },
    {
      max: 71,
      emoji: '💕',
      frases: [
        `Boa compatibilidade! *${author}* e *${nomeAlvo}* se combinam mais do que admitem. 😊`,
        `*${author}* e *${nomeAlvo}* têm futuro! Alguém precisa dar o primeiro passo. 💕`,
        `Acima da média! *${author}* e *${nomeAlvo}* provavelmente já pensaram nisso antes. 👀`,
        `*${author}* e *${nomeAlvo}* se completam de um jeito que o grupo já percebeu faz tempo. 😏`,
      ],
    },
    {
      max: 90,
      emoji: '💖',
      frases: [
        `Excelente match! *${author}* e *${nomeAlvo}* têm tudo pra dar muito certo! 🔥`,
        `*${author}* e *${nomeAlvo}* são compatíveis demais. Alguém tá fingindo não perceber. 💖`,
        `Alto nível! *${author}* e *${nomeAlvo}* foram feitos um pro outro e tão enrolando. 😤`,
        `*${author}* e *${nomeAlvo}* combinam tanto que dá inveja. O grupo aprova. 👏`,
      ],
    },
    {
      max: 100,
      emoji: '💗',
      frases: [
        `Quase almas gêmeas! *${author}* e *${nomeAlvo}* não pode deixar escapar isso! 😍`,
        `99%! *${author}* e *${nomeAlvo}* foram separados no nascimento e o destino quer reunir. 💗`,
        `*${author}* e *${nomeAlvo}* têm compatibilidade absurda! O 1% restante é só frescura. 😂`,
        `Praticamente perfeitos! *${author}* e *${nomeAlvo}* tão perdendo tempo separados. 💀`,
      ],
    },
    {
      max: 101,
      emoji: '💑',
      frases: [
        `100%! Almas gêmeas confirmadas! *${author}* e *${nomeAlvo}* casem logo! ✨`,
        `MÁXIMO ABSOLUTO! *${author}* e *${nomeAlvo}* foram escritos nas estrelas. Literalmente. 🌟`,
        `*${author}* e *${nomeAlvo}* são 100% compatíveis. O grupo vai ao casamento? 💒`,
        `Perfeitos um pro outro! *${author}* e *${nomeAlvo}* precisam parar de enrolar agora. 💑`,
      ],
    },
  ];

  const faixa = faixas.find(f => pct < f.max);
  const comentario = faixa.frases[Math.floor(Math.random() * faixa.frases.length)];

  await sock.sendMessage(jid, {
    text: `💕 *COMPATIBILIDADE* 💕\n\n*${author}* ${faixa.emoji} *${nomeAlvo}*\n\n${barra} *${pct}%*\n\n_${comentario}_`,
    mentions: [mentionedJid],
  }, { quoted: msg });
}

// ─── !sexo
async function handleSexo(sock, msg, content, jid, author, contactNames) {
  if (await avisarSeSomenteGrupo(sock, msg, jid, '/sexo', 'Esta brincadeira compara você com outra pessoa marcada na conversa.')) return;

  const contextInfo  = content?.extendedTextMessage?.contextInfo;
  const mentionedJid = contextInfo?.mentionedJid?.[0] || null;

  if (!mentionedJid) {
    await sock.sendMessage(jid, {
      text: '🔥 Marca alguém!\nExemplo: *!sexo @fulano*',
    }, { quoted: msg });
    return;
  }

  const senderJid = msg.key.participant || msg.key.remoteJid;
  if (await sameWhatsAppIdentity(mentionedJid, senderJid, sock, [], getAlternateSenderJids(msg))) {
    await sock.sendMessage(jid, {
      text: '😂 Narcisista! Você não pode fazer isso consigo mesmo(a)! 💀',
    }, { quoted: msg });
    return;
  }

  const nomeAlvo = await resolveDisplayName(mentionedJid, sock, contactNames);
  const pct      = Math.floor(Math.random() * 101);
  const barra    = buildBar(pct, '🟥');

  const faixas = [
    {
      max: 11,
      emoji: '😇',
      frases: [
        `*${author}* e *${nomeAlvo}* são tão inocentes que dormem de mãos dadas e acham que foi longe demais. 🕊️`,
        `*${author}* e *${nomeAlvo}* se tocaram por acidente e pediram desculpa três vezes. 😇`,
        `*${author}* mandou um "oi" pra *${nomeAlvo}* e já achou que era demais. Puro demais pra esse mundo. 💀`,
        `*${author}* e *${nomeAlvo}* acham que beijo na boca é coisa séria. É quase que literalmente nada rolou. 😂`,
      ],
    },
    {
      max: 26,
      emoji: '🥺',
      frases: [
        `*${author}* e *${nomeAlvo}* ficaram a sós uma vez e o máximo que rolou foi uma mão no joelho. 😅`,
        `*${author}* colocou a mão no ombro de *${nomeAlvo}* e os dois ficaram vermelhos. Quase nada. 🥺`,
        `*${author}* e *${nomeAlvo}* chegaram perto... mas alguém disse "tá tarde" e foi embora. Clássico. 😂`,
        `*${author}* e *${nomeAlvo}* trocaram um beijo rápido e ficaram uma semana sem se falar de vergonha. 😬`,
      ],
    },
    {
      max: 46,
      emoji: '😏',
      frases: [
        `*${author}* e *${nomeAlvo}* ficaram num canto escuro da festa. O que rolou lá, ficou lá... ou não. 😏`,
        `*${author}* e *${nomeAlvo}* "só conversaram" por duas horas com a porta fechada. Tá bom. 👀`,
        `Rolou um esquenta entre *${author}* e *${nomeAlvo}*, mas alguém deu frio na barriga na hora H. 😂`,
        `*${author}* e *${nomeAlvo}* foram "só tomar uma água" e voltaram meia hora depois com o cabelo desarrumado. 🔥`,
      ],
    },
    {
      max: 66,
      emoji: '🔥',
      frases: [
        `*${author}* e *${nomeAlvo}* têm uma história que o grupo inteiro quer ouvir mas nenhum dos dois conta completo. 🔥`,
        `*${author}* e *${nomeAlvo}* quando ficam no mesmo cômodo o termômetro sobe sozinho. 😅`,
        `*${author}* e *${nomeAlvo}* já passaram de conversa faz muito tempo. O grupo sabe, só finge que não. 😏`,
        `*${author}* sumiu com *${nomeAlvo}* numa festa e ninguém perguntou onde foram porque já sabiam. 😂🔥`,
      ],
    },
    {
      max: 81,
      emoji: '😈',
      frases: [
        `*${author}* e *${nomeAlvo}* têm mais capítulos que a bíblia e nenhum é PG-13. 😈`,
        `*${author}* e *${nomeAlvo}* quando somem juntos, o grupo já manda mensagem perguntando "vai demorar?". 😂`,
        `*${author}* e *${nomeAlvo}* têm um histórico tão longo que precisaria de índice remissivo pra organizar. 🔥`,
        `*${author}* e *${nomeAlvo}* já esgotaram o assunto em todos os cômodos possíveis. Várias vezes. 😈`,
      ],
    },
    {
      max: 96,
      emoji: '☠️',
      frases: [
        `*${author}* e *${nomeAlvo}* são lendas! As histórias chegaram no grupo antes deles. ☠️`,
        `*${author}* e *${nomeAlvo}* deveriam pagar royalties pro grupo pelo entretenimento que proporcionam. 💀`,
        `O que *${author}* e *${nomeAlvo}* já fizeram juntos daria pra envergonhar até quem acha que viu de tudo. 😂☠️`,
        `*${author}* e *${nomeAlvo}* quebraram recordes que o grupo nem sabia que existiam. A ciência registrou. 💀🔥`,
      ],
    },
    {
      max: 101,
      emoji: '🏆',
      frases: [
        `100%! *${author}* e *${nomeAlvo}* são campeões absolutos! O grupo aplaude de pé e com respeito! 🎊🏆`,
        `RECORDE HISTÓRICO! *${author}* e *${nomeAlvo}* zeraram o medidor! Isso vai pro folclore do grupo pra sempre. 💀`,
        `*${author}* e *${nomeAlvo}* chegaram nos 100%! Nesse ponto já não tem mais nada a esconder do grupo. 🎊`,
        `Máximo absoluto! *${author}* e *${nomeAlvo}* não precisam de apresentação. O currículo fala por si só. 😂👑`,
      ],
    },
  ];

  const faixa = faixas.find(f => pct < f.max);
  const frase = faixa.frases[Math.floor(Math.random() * faixa.frases.length)];

  const mensagem =
    `${faixa.emoji} *SEXÔMETRO* ${faixa.emoji}\n\n` +
    `*${author}* 🔥 *${nomeAlvo}*\n\n` +
    `${barra} *${pct}%*\n\n` +
    `_${frase}_`;

  if (pct > 60) {
    try {
      const videoPath = path.join(__dirname, '../../../..', 'Audio-Image', 'comandosexo.mp4');
      const video = fs.readFileSync(videoPath);
      await sock.sendMessage(jid, {
        video,
        caption: mensagem,
        mentions: [mentionedJid],
      }, { quoted: msg });
      return;
    } catch (error) {
      console.warn('[handleSexo] Não consegui enviar o vídeo comandosexo.mp4:', error.message);
    }
  }

  await sock.sendMessage(jid, {
    text: mensagem,
    mentions: [mentionedJid],
  }, { quoted: msg });
}

module.exports = {
  handleShip,
  handleXingar,
  handleElogio,
  handleCrush,
  handleCantada,
  handleSafadeza,
  handleMaldizer,
  handleFortuna,
  handleCompatibilidade,
  handleSexo,
};
