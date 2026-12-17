'use strict';

// ─── Jogos extras: forca, adivinha, velha, contas ─────────────────────────────
// Estado em memória, um jogo por grupo. Expira sozinho (TTL) se ninguém jogar.

const { normalizarJid, getAlternateSenderJids, sameWhatsAppIdentity } = require('../../utils/identity');

const TTL_MS          = 10 * 60 * 1000;
const TTL_PENDENTE_MS = 2 * 60 * 1000;
const TTL_CONTAS_MS   = 30 * 1000;
const TTL_CHARADA_MS  = 60 * 1000;

// ─── Helpers ──────────────────────────────────────────────────────────────────
const num      = j => (j || '').split(':')[0].split('@')[0];
const sender   = msg => msg.key.participant || msg.key.remoteJid;
const norm     = j => { try { const r = normalizarJid(j); return typeof r === 'string' && r ? r : j; } catch { return j; } };
const mesmo    = (a, b, sock, aliasesA = [], aliasesB = []) => sameWhatsAppIdentity(a, b, sock, aliasesA, aliasesB);
const limparResp = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z0-9 ]/g, '').replace(/^(a|o|um|uma)\s+/, '').trim();
function encerrar(map, jid) {
  const g = map.get(jid);
  if (g?.timer) clearTimeout(g.timer);
  map.delete(jid);
}
const semAcento = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const isGrupo  = jid => jid.endsWith('@g.us');
const pref     = (getPrefix, jid) => (typeof getPrefix === 'function' ? getPrefix(jid) : '!');
const argsDe   = caption => caption.trim().split(/\s+/).slice(1).join(' ').trim();
const rand     = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const pick     = arr => arr[Math.floor(Math.random() * arr.length)];
const dizer    = (pool, ...args) => pick(pool)(...args);

// ─── Banco de frases (uma é sorteada a cada resposta) ─────────────────────────
const F = {
  letraCerta: [
    l => `✅ Boa! Tem a letra *${l}*!`,
    l => `🎯 Acertou! A letra *${l}* está na palavra.`,
    l => `👏 Isso aí! O *${l}* está lá.`,
    l => `🔥 Mandou bem! Tem *${l}*!`,
    l => `✨ Positivo! A letra *${l}* existe.`,
  ],
  letraErrada: [
    l => `❌ Não tem a letra *${l}*.`,
    l => `🙈 Errou! Nada de *${l}* por aqui.`,
    l => `😬 Ih... o *${l}* não está na palavra.`,
    l => `🥶 Frio! A letra *${l}* não existe.`,
    l => `💔 Perdeu uma vida! Sem *${l}*.`,
  ],
  forcaVitoria: [
    (q, p) => `🎉 *@${q}* completou a palavra *${p}*! Vitória do grupo!`,
    (q, p) => `🏆 *@${q}* fechou a palavra: *${p}*! Grupo campeão!`,
    (q, p) => `🥳 É isso! *${p}*! Valeu, *@${q}*!`,
    (q, p) => `👑 *@${q}* deu o golpe final: *${p}*!`,
  ],
  forcaDerrota: [
    p => `💀 Fim de jogo! A palavra era *${p}*.`,
    p => `⚰️ Enforcados! Era *${p}*.`,
    p => `😵 Não deu! A resposta: *${p}*.`,
    p => `🪦 O boneco não resistiu... era *${p}*.`,
  ],
  chuteErrado: [
    c => `❌ *${c}* não é a palavra.`,
    c => `🤔 Quase... mas *${c}* não é.`,
    c => `🙅 Não foi dessa vez: *${c}* não é a palavra.`,
  ],
  adivinhaAcerto: [
    (q, n, t, m) => `🎉 *@${q}* acertou! Era *${n}* (palpite ${t}/${m}).`,
    (q, n, t, m) => `🧠 Cérebro! *@${q}* cravou o *${n}* no palpite ${t}/${m}!`,
    (q, n, t, m) => `🎯 Na mosca, *@${q}*! Era *${n}* (${t}/${m}).`,
    (q, n, t, m) => `🔮 *@${q}* leu minha mente: *${n}*! (${t}/${m})`,
  ],
  adivinhaDerrota: [
    n => `💀 Acabaram os palpites! O número era *${n}*.`,
    n => `😅 Ninguém acertou! Eu pensei no *${n}*.`,
    n => `🤷 Fim dos palpites. Era o *${n}*!`,
  ],
  adivinhaMaior: [
    (n, r) => `⬆️ É *maior* que *${n}*. Restam *${r}* palpites.`,
    (n, r) => `📈 Sobe mais! Maior que *${n}*. Restam *${r}*.`,
    (n, r) => `🔼 Mais alto que *${n}*! Restam *${r}* palpites.`,
  ],
  adivinhaMenor: [
    (n, r) => `⬇️ É *menor* que *${n}*. Restam *${r}* palpites.`,
    (n, r) => `📉 Desce um pouco! Menor que *${n}*. Restam *${r}*.`,
    (n, r) => `🔽 Mais baixo que *${n}*! Restam *${r}* palpites.`,
  ],
  velhaVitoria: [
    (q, t) => `🏆 *@${q}* venceu!\n\n${t}`,
    (q, t) => `👑 Aula de estratégia! *@${q}* ganhou!\n\n${t}`,
    (q, t) => `🎉 Três em linha! *@${q}* levou a partida!\n\n${t}`,
    (q, t) => `😎 Sem chance pro adversário! *@${q}* venceu!\n\n${t}`,
  ],
  velhaEmpate: [
    t => `🤝 *Deu velha!* Empate.\n\n${t}`,
    t => `😐 Ninguém levou essa! Empate.\n\n${t}`,
    t => `⚖️ Partida equilibrada: *empate*!\n\n${t}`,
  ],
  velhaVez: [
    (t, p, s) => `${t}\n\nVez de @${p} ${s}`,
    (t, p, s) => `${t}\n\nSua jogada, @${p} ${s}`,
    (t, p, s) => `${t}\n\n@${p}, pense bem ${s}`,
  ],
  contasTempo: [
    r => `⏰ Tempo esgotado! A resposta era *${r}*.`,
    r => `⌛ Acabou o tempo! Era *${r}*.`,
    r => `😴 Ninguém acertou... a resposta era *${r}*.`,
  ],
  contasAcerto: [
    (q, t, r) => `🎉 *@${q}* acertou! *${t} = ${r}*`,
    (q, t, r) => `⚡ Rápido! *@${q}* resolveu: *${t} = ${r}*`,
    (q, t, r) => `🧮 *@${q}* é uma calculadora! *${t} = ${r}*`,
    (q, t, r) => `🥇 Primeiro lugar pra *@${q}*! *${t} = ${r}*`,
  ],
  charadaTempo: [
    r => `⏰ Tempo esgotado! A resposta era *${r}*.`,
    r => `⌛ Ninguém descobriu... era *${r}*!`,
    r => `🤯 Difícil, né? A resposta: *${r}*.`,
  ],
  charadaAcerto: [
    (q, r) => `🎉 *@${q}* acertou! A resposta era *${r}*.`,
    (q, r) => `🧠 *@${q}* desvendou o mistério: *${r}*!`,
    (q, r) => `🕵️ Boa, detetive *@${q}*! Era *${r}*.`,
    (q, r) => `💡 Sacada genial de *@${q}*: *${r}*!`,
  ],
  termoVitoria: [
    (q, n, m, t) => `🏆 *@${q}* acertou em *${n}/${m}*!\n\n${t}`,
    (q, n, m, t) => `🎯 Termo resolvido por *@${q}* em *${n}/${m}*!\n\n${t}`,
    (q, n, m, t) => `🥳 Palavra descoberta! Valeu, *@${q}* (${n}/${m})!\n\n${t}`,
  ],
  termoDerrota: [
    (p, t) => `💀 Fim de jogo! A palavra era *${p}*.\n\n${t}`,
    (p, t) => `😵 Não foi dessa vez... era *${p}*.\n\n${t}`,
    (p, t) => `🫠 Quase! Mas a palavra era *${p}*.\n\n${t}`,
  ],
  batataPassa: [
    (q, a, n) => `🥔 *@${q}* passou a batata para *@${a}*! (passes: ${n}) 🔥`,
    (q, a, n) => `🔥 Tá quente! *@${q}* jogou a batata em *@${a}*! (passes: ${n})`,
    (q, a, n) => `😱 *@${a}* recebeu a batata de *@${q}*! Corre! (passes: ${n})`,
    (q, a, n) => `🏃 Passa rápido! *@${a}* está com a batata agora! (passes: ${n})`,
  ],
  batataBoom: [
    (q, n) => `💥 *BOOM!* A batata explodiu na mão de *@${q}* depois de *${n}* passes! 🥔🔥`,
    (q, n) => `🧨 Explodiu! *@${q}* ficou com a batata quente (${n} passes)!`,
    (q, n) => `☠️ *@${q}* não passou a tempo! BOOM! (${n} passes) 🥔`,
    (q, n) => `🔥 Ai, ai, ai! A batata queimou *@${q}* depois de ${n} passes!`,
  ],
  dueloTitulo: [
    () => `⚔️ *DUELO DE DADOS*`,
    () => `🎲 *NO ESTALO DOS DADOS*`,
    () => `🥊 *DUELO NA MESA*`,
    () => `🎰 *QUEM TEM MAIS SORTE?*`,
  ],
  dueloVenc: [
    q => `🏆 *@${q}* venceu!`,
    q => `👑 A sorte sorriu pra *@${q}*!`,
    q => `🎉 *@${q}* levou essa!`,
    q => `😎 Sem chance: *@${q}* ganhou!`,
  ],
};

function reply(sock, msg, jid, text, mentions) {
  return sock.sendMessage(jid, { text, ...(mentions ? { mentions } : {}) }, { quoted: msg });
}

function ativo(map, jid) {
  const g = map.get(jid);
  if (!g) return null;
  if (Date.now() > g.expira) { map.delete(jid); return null; }
  return g;
}

async function soGrupo(sock, msg, jid) {
  if (isGrupo(jid)) return true;
  await reply(sock, msg, jid, '⚠️ Este jogo só funciona em grupos.');
  return false;
}

// ═══════════════════════════════════════════════════════════════════════════════
// 🔤 FORCA  —  !forca | !letra x | !chutar palavra | !forca parar
// ═══════════════════════════════════════════════════════════════════════════════

const PALAVRAS = [
  { palavra: 'computador', categoria: 'Tecnologia', dica: 'É usado para trabalhar, estudar e jogar.' },
  { palavra: 'bicicleta', categoria: 'Transportes', dica: 'Tem duas rodas e pode ser movida com pedais.' },
  { palavra: 'helicóptero', categoria: 'Transportes', dica: 'Consegue voar e pousar sem precisar de uma pista longa.' },
  { palavra: 'paraquedas', categoria: 'Aventura', dica: 'Ajuda uma pessoa a descer em segurança do céu.' },
  { palavra: 'submarino', categoria: 'Transportes', dica: 'É um veículo que viaja debaixo da água.' },
  { palavra: 'astronauta', categoria: 'Espaço', dica: 'Viaja para fora da atmosfera terrestre.' },
  { palavra: 'dinossauro', categoria: 'Animais', dica: 'É um animal pré-histórico que já não existe.' },
  { palavra: 'borboleta', categoria: 'Animais', dica: 'É um inseto com asas coloridas.' },
  { palavra: 'tartaruga', categoria: 'Animais', dica: 'Carrega o próprio casco nas costas.' },
  { palavra: 'elefante', categoria: 'Animais', dica: 'É um mamífero enorme com tromba.' },
  { palavra: 'pinguim', categoria: 'Animais', dica: 'É uma ave que não voa e vive em regiões frias.' },
  { palavra: 'girassol', categoria: 'Natureza', dica: 'É uma flor conhecida por acompanhar a luz do sol.' },
  { palavra: 'abacaxi', categoria: 'Alimentos', dica: 'É uma fruta tropical com casca espinhosa.' },
  { palavra: 'chocolate', categoria: 'Alimentos', dica: 'É feito a partir do cacau.' },
  { palavra: 'panqueca', categoria: 'Alimentos', dica: 'É preparada em uma frigideira e pode ser doce ou salgada.' },
  { palavra: 'churrasco', categoria: 'Alimentos', dica: 'É muito comum em reuniões feitas ao redor da brasa.' },
  { palavra: 'brigadeiro', categoria: 'Alimentos', dica: 'É um doce brasileiro feito geralmente com chocolate e leite condensado.' },
  { palavra: 'sorvete', categoria: 'Alimentos', dica: 'É uma sobremesa gelada.' },
  { palavra: 'guitarra', categoria: 'Música', dica: 'É um instrumento de cordas muito usado no rock.' },
  { palavra: 'microfone', categoria: 'Música', dica: 'Capta a voz para que outras pessoas possam ouvi-la.' },
  { palavra: 'biblioteca', categoria: 'Lugares', dica: 'É um lugar onde podemos encontrar muitos livros.' },
  { palavra: 'montanha', categoria: 'Natureza', dica: 'É uma grande elevação natural do terreno.' },
  { palavra: 'vulcão', categoria: 'Natureza', dica: 'Pode expelir lava, cinzas e gases.' },
  { palavra: 'oceano', categoria: 'Natureza', dica: 'É uma enorme extensão de água salgada.' },
  { palavra: 'floresta', categoria: 'Natureza', dica: 'É uma grande área coberta por árvores e vegetação.' },
  { palavra: 'esmeralda', categoria: 'Objetos', dica: 'É uma pedra preciosa geralmente verde.' },
  { palavra: 'labirinto', categoria: 'Lugares', dica: 'Tem muitos caminhos e pode ser difícil encontrar a saída.' },
  { palavra: 'geladeira', categoria: 'Objetos', dica: 'Ajuda a conservar alimentos em baixa temperatura.' },
  { palavra: 'ventilador', categoria: 'Objetos', dica: 'Movimenta o ar para refrescar o ambiente.' },
  { palavra: 'mochila', categoria: 'Objetos', dica: 'É carregada nas costas e guarda materiais.' },
  { palavra: 'telefone', categoria: 'Tecnologia', dica: 'Permite conversar com alguém à distância.' },
  { palavra: 'foguete', categoria: 'Espaço', dica: 'É lançado para viajar além da atmosfera.' },
  { palavra: 'planeta', categoria: 'Espaço', dica: 'A Terra é um exemplo.' },
  { palavra: 'castelo', categoria: 'Lugares', dica: 'É uma construção histórica que lembra reis e rainhas.' },
  { palavra: 'carnaval', categoria: 'Cultura', dica: 'É uma festa popular com música, fantasias e desfiles.' },
  { palavra: 'futebol', categoria: 'Esportes', dica: 'É disputado por duas equipes que tentam marcar gols.' },
  { palavra: 'campeonato', categoria: 'Esportes', dica: 'É uma competição que reúne participantes em busca de um título.' },
  { palavra: 'aventura', categoria: 'Entretenimento', dica: 'É uma experiência cheia de desafios e descobertas.' },
  { palavra: 'tesouro', categoria: 'Mistérios', dica: 'Pode estar escondido e costuma ser muito valioso.' },
  { palavra: 'pirata', categoria: 'Personagens', dica: 'É associado a navios, mapas e baús.' },
  { palavra: 'dragão', categoria: 'Fantasia', dica: 'É uma criatura lendária que muitas vezes cospe fogo.' },
  { palavra: 'cachorro', categoria: 'Animais', dica: 'É conhecido como o melhor amigo do ser humano.' },
  { palavra: 'escola', categoria: 'Lugares', dica: 'É um lugar dedicado ao ensino e à aprendizagem.' },
  { palavra: 'janela', categoria: 'Objetos', dica: 'Permite a entrada de luz e ar em um cômodo.' },
  { palavra: 'música', categoria: 'Arte', dica: 'Pode combinar melodia, ritmo e harmonia.' },
  { palavra: 'trovão', categoria: 'Natureza', dica: 'É o som que acompanha uma descarga elétrica na atmosfera.' },
  { palavra: 'caminhão', categoria: 'Transportes', dica: 'É um veículo usado para transportar cargas.' },
  { palavra: "girafa", categoria: "Animais", dica: "Tem um pescoço muito comprido e se alimenta das folhas das árvores." },
  { palavra: "zebra", categoria: "Animais", dica: "É um animal africano conhecido pelas suas listras pretas e brancas." },
  { palavra: "rinoceronte", categoria: "Animais", dica: "É um grande mamífero com um ou dois chifres no focinho." },
  { palavra: "hipopótamo", categoria: "Animais", dica: "Passa grande parte do tempo na água e tem uma boca enorme." },
  { palavra: "jacaré", categoria: "Animais", dica: "É um réptil semiaquático encontrado nas Américas." },
  { palavra: "crocodilo", categoria: "Animais", dica: "É um réptil predador que costuma viver em rios e pântanos." },
  { palavra: "camaleão", categoria: "Animais", dica: "É um lagarto capaz de mudar a coloração da pele." },
  { palavra: "morcego", categoria: "Animais", dica: "É um mamífero que costuma voar e se orientar por ecolocalização." },
  { palavra: "coruja", categoria: "Animais", dica: "É uma ave de hábitos geralmente noturnos e olhos grandes." },
  { palavra: "falcão", categoria: "Animais", dica: "É uma ave de rapina conhecida pela velocidade durante o voo." },
  { palavra: "tubarão", categoria: "Vida marinha", dica: "É um peixe predador com várias fileiras de dentes." },
  { palavra: "golfinho", categoria: "Vida marinha", dica: "É um mamífero marinho conhecido pela inteligência e pelos saltos." },
  { palavra: "baleia", categoria: "Vida marinha", dica: "É um dos maiores mamíferos que vivem nos oceanos." },
  { palavra: "polvo", categoria: "Vida marinha", dica: "É um animal marinho com oito braços e grande capacidade de camuflagem." },
  { palavra: "lagosta", categoria: "Vida marinha", dica: "É um crustáceo marinho com antenas longas e pinças fortes." },
  { palavra: "camarão", categoria: "Vida marinha", dica: "É um pequeno crustáceo muito usado na culinária." },
  { palavra: "sardinha", categoria: "Vida marinha", dica: "É um peixe pequeno frequentemente encontrado em grandes cardumes." },
  { palavra: "anchova", categoria: "Vida marinha", dica: "É um peixe de sabor marcante muito utilizado em conservas." },
  { palavra: "arraia", categoria: "Vida marinha", dica: "É um peixe de corpo achatado que nada com movimentos ondulantes." },
  { palavra: "medusa", categoria: "Vida marinha", dica: "É a forma adulta de muitos animais conhecidos como águas-vivas." },
  { palavra: "cachoeira", categoria: "Natureza", dica: "É uma queda natural de água em um rio." },
  { palavra: "deserto", categoria: "Natureza", dica: "É uma região que recebe pouquíssima precipitação." },
  { palavra: "geleira", categoria: "Natureza", dica: "É uma enorme massa de gelo formada pela neve acumulada." },
  { palavra: "neblina", categoria: "Natureza", dica: "É formada por pequenas gotículas de água suspensas perto do solo." },
  { palavra: "tempestade", categoria: "Natureza", dica: "É um fenômeno atmosférico que pode trazer chuva forte e ventos." },
  { palavra: "relâmpago", categoria: "Natureza", dica: "É o clarão produzido por uma descarga elétrica na atmosfera." },
  { palavra: "arcoíris", categoria: "Natureza", dica: "É um fenômeno colorido que pode surgir após a chuva." },
  { palavra: "icebergue", categoria: "Natureza", dica: "É uma grande massa de gelo que flutua no mar." },
  { palavra: "manguezal", categoria: "Natureza", dica: "É um ecossistema costeiro de água salobra e solo lodoso." },
  { palavra: "pântano", categoria: "Natureza", dica: "É uma área alagada com vegetação adaptada ao excesso de água." },
  { palavra: "garoa", categoria: "Clima", dica: "É uma chuva muito fina, com gotas pequenas." },
  { palavra: "granizo", categoria: "Clima", dica: "É a precipitação de pedras de gelo." },
  { palavra: "geada", categoria: "Clima", dica: "É uma camada de cristais de gelo sobre superfícies frias." },
  { palavra: "estiagem", categoria: "Clima", dica: "É um período prolongado com pouca ou nenhuma chuva." },
  { palavra: "furacão", categoria: "Clima", dica: "É uma tempestade tropical muito intensa com ventos fortes." },
  { palavra: "ciclone", categoria: "Clima", dica: "É um sistema atmosférico de baixa pressão com ventos em rotação." },
  { palavra: "monção", categoria: "Clima", dica: "É um regime sazonal de ventos que influencia períodos de chuva." },
  { palavra: "brisa", categoria: "Clima", dica: "É um vento leve e geralmente agradável." },
  { palavra: "umidade", categoria: "Clima", dica: "É a quantidade de vapor de água presente no ar." },
  { palavra: "orvalho", categoria: "Clima", dica: "São pequenas gotas de água que se formam durante a noite." },
  { palavra: "lasanha", categoria: "Alimentos", dica: "É um prato de massa em camadas, assado com molho e queijo." },
  { palavra: "macarrão", categoria: "Alimentos", dica: "É uma massa muito consumida com diferentes tipos de molho." },
  { palavra: "coxinha", categoria: "Alimentos", dica: "É um salgado brasileiro geralmente recheado com frango." },
  { palavra: "empadão", categoria: "Alimentos", dica: "É uma torta salgada com massa e recheio." },
  { palavra: "tapioca", categoria: "Alimentos", dica: "É preparada com goma de mandioca hidratada." },
  { palavra: "pamonha", categoria: "Alimentos", dica: "É um alimento feito de milho ralado, comum em festas juninas." },
  { palavra: "quindim", categoria: "Alimentos", dica: "É uma sobremesa brasileira feita principalmente com gemas e coco." },
  { palavra: "pudim", categoria: "Alimentos", dica: "É uma sobremesa cremosa frequentemente servida com calda de caramelo." },
  { palavra: "melancia", categoria: "Alimentos", dica: "É uma fruta grande, de casca verde e polpa geralmente vermelha." },
  { palavra: "morango", categoria: "Alimentos", dica: "É uma fruta vermelha com pequenas sementes na parte externa." },
  { palavra: "limonada", categoria: "Bebidas", dica: "É preparada com limão, água e geralmente açúcar." },
  { palavra: "vitamina", categoria: "Bebidas", dica: "É uma bebida cremosa feita ao bater frutas com leite." },
  { palavra: "café", categoria: "Bebidas", dica: "É uma bebida preparada a partir de grãos torrados." },
  { palavra: "cappuccino", categoria: "Bebidas", dica: "É uma bebida de café com leite vaporizado e espuma." },
  { palavra: "guaraná", categoria: "Bebidas", dica: "É um refrigerante brasileiro associado a um fruto amazônico." },
  { palavra: "refrigerante", categoria: "Bebidas", dica: "É uma bebida geralmente gaseificada e adoçada." },
  { palavra: "chá", categoria: "Bebidas", dica: "É uma infusão preparada com folhas, flores ou plantas." },
  { palavra: "mate", categoria: "Bebidas", dica: "É uma bebida feita com folhas de erva-mate." },
  { palavra: "caldo", categoria: "Bebidas", dica: "É uma preparação líquida que pode ser servida quente." },
  { palavra: "espresso", categoria: "Bebidas", dica: "É um café concentrado preparado sob pressão." },
  { palavra: "teclado", categoria: "Tecnologia", dica: "É um periférico usado para digitar letras, números e comandos." },
  { palavra: "monitor", categoria: "Tecnologia", dica: "É a tela que apresenta imagens geradas pelo computador." },
  { palavra: "impressora", categoria: "Tecnologia", dica: "É um equipamento que transfere documentos digitais para o papel." },
  { palavra: "roteador", categoria: "Tecnologia", dica: "É um aparelho que distribui a conexão de rede." },
  { palavra: "processador", categoria: "Tecnologia", dica: "É o componente que executa instruções e operações do computador." },
  { palavra: "memória", categoria: "Tecnologia", dica: "É o componente ou recurso usado para armazenar dados." },
  { palavra: "bateria", categoria: "Tecnologia", dica: "É um dispositivo que armazena energia para alimentar equipamentos." },
  { palavra: "satélite", categoria: "Tecnologia", dica: "É um objeto que orbita um planeta ou outro corpo celeste." },
  { palavra: "antena", categoria: "Tecnologia", dica: "É uma estrutura usada para transmitir ou receber ondas eletromagnéticas." },
  { palavra: "aplicativo", categoria: "Tecnologia", dica: "É um programa desenvolvido para executar tarefas em dispositivos." },
  { palavra: "navegador", categoria: "Internet", dica: "É o programa usado para acessar páginas da internet." },
  { palavra: "senha", categoria: "Internet", dica: "É uma sequência secreta usada para proteger uma conta." },
  { palavra: "algoritmo", categoria: "Internet", dica: "É uma sequência organizada de instruções para resolver um problema." },
  { palavra: "servidor", categoria: "Internet", dica: "É um sistema que fornece dados ou serviços a outros computadores." },
  { palavra: "domínio", categoria: "Internet", dica: "É o nome utilizado para identificar um endereço na internet." },
  { palavra: "download", categoria: "Internet", dica: "É a transferência de um arquivo da internet para um dispositivo." },
  { palavra: "streaming", categoria: "Internet", dica: "É a transmissão de áudio ou vídeo sem baixar tudo antes." },
  { palavra: "podcast", categoria: "Internet", dica: "É um programa em áudio, geralmente dividido em episódios." },
  { palavra: "hashtag", categoria: "Internet", dica: "É uma palavra ou expressão precedida pelo símbolo de cerquilha." },
  { palavra: "interface", categoria: "Internet", dica: "É o meio pelo qual uma pessoa interage com um sistema." },
  { palavra: "arquiteto", categoria: "Profissões", dica: "É o profissional que planeja edifícios e espaços construídos." },
  { palavra: "engenheiro", categoria: "Profissões", dica: "Aplica conhecimentos técnicos para projetar e construir soluções." },
  { palavra: "dentista", categoria: "Profissões", dica: "Cuida da saúde dos dentes e da boca." },
  { palavra: "veterinário", categoria: "Profissões", dica: "É responsável pela saúde e pelo tratamento dos animais." },
  { palavra: "jornalista", categoria: "Profissões", dica: "Apura e comunica notícias e informações." },
  { palavra: "bombeiro", categoria: "Profissões", dica: "É treinado para combater incêndios e realizar resgates." },
  { palavra: "cozinheiro", categoria: "Profissões", dica: "É o profissional que prepara refeições." },
  { palavra: "padeiro", categoria: "Profissões", dica: "É o profissional que prepara pães e produtos de padaria." },
  { palavra: "bibliotecário", categoria: "Profissões", dica: "Organiza e administra acervos de bibliotecas." },
  { palavra: "médico", categoria: "Profissões", dica: "É o profissional formado para diagnosticar e tratar doenças." },
  { palavra: "carpinteiro", categoria: "Ofícios", dica: "É o profissional que trabalha principalmente com madeira." },
  { palavra: "eletricista", categoria: "Ofícios", dica: "Instala e conserta sistemas elétricos." },
  { palavra: "encanador", categoria: "Ofícios", dica: "Instala e repara tubulações de água e esgoto." },
  { palavra: "mecânico", categoria: "Ofícios", dica: "Realiza manutenção e reparos em máquinas ou veículos." },
  { palavra: "costureira", categoria: "Ofícios", dica: "Confecciona e ajusta roupas com tecidos e linhas." },
  { palavra: "pintor", categoria: "Ofícios", dica: "Aplica tinta em paredes, objetos ou telas." },
  { palavra: "agricultor", categoria: "Ofícios", dica: "Cultiva a terra e produz alimentos ou outras culturas." },
  { palavra: "pescador", categoria: "Ofícios", dica: "Captura peixes e outros animais aquáticos." },
  { palavra: "motorista", categoria: "Ofícios", dica: "Conduz veículos como atividade profissional." },
  { palavra: "fotógrafo", categoria: "Ofícios", dica: "É o profissional que registra imagens com uma câmera." },
  { palavra: "motocicleta", categoria: "Transportes", dica: "É um veículo motorizado de duas rodas." },
  { palavra: "ambulância", categoria: "Transportes", dica: "É equipada para transportar pacientes e prestar atendimento." },
  { palavra: "caminhonete", categoria: "Transportes", dica: "É um veículo com cabine e área de carga." },
  { palavra: "trator", categoria: "Transportes", dica: "É uma máquina usada para trabalhar no campo." },
  { palavra: "locomotiva", categoria: "Transportes", dica: "É o veículo ferroviário que puxa um trem." },
  { palavra: "carruagem", categoria: "Transportes", dica: "É um veículo antigo puxado por cavalos." },
  { palavra: "veleiro", categoria: "Transportes", dica: "É uma embarcação que utiliza a força do vento." },
  { palavra: "canoa", categoria: "Transportes", dica: "É uma embarcação estreita, geralmente movida por remos." },
  { palavra: "patinete", categoria: "Transportes", dica: "É um veículo pequeno com guidão e plataforma para os pés." },
  { palavra: "teleférico", categoria: "Transportes", dica: "É um transporte suspenso que se desloca por cabos." },
  { palavra: "aeroporto", categoria: "Lugares", dica: "É o local onde aviões pousam, decolam e recebem passageiros." },
  { palavra: "rodoviária", categoria: "Lugares", dica: "É o terminal de chegada e partida de ônibus de viagem." },
  { palavra: "hospital", categoria: "Lugares", dica: "É uma instituição destinada ao atendimento e tratamento de pacientes." },
  { palavra: "museu", categoria: "Lugares", dica: "Preserva e exibe objetos de valor histórico ou artístico." },
  { palavra: "teatro", categoria: "Lugares", dica: "É um espaço onde são apresentadas peças e espetáculos." },
  { palavra: "estádio", categoria: "Lugares", dica: "É uma arena destinada principalmente a competições esportivas." },
  { palavra: "prefeitura", categoria: "Lugares", dica: "É a sede da administração do governo municipal." },
  { palavra: "mercado", categoria: "Lugares", dica: "É um local onde comerciantes vendem alimentos e produtos." },
  { palavra: "farmácia", categoria: "Lugares", dica: "É o estabelecimento que comercializa medicamentos e produtos de saúde." },
  { palavra: "universidade", categoria: "Lugares", dica: "É uma instituição de ensino superior que também pode pesquisar." },
  { palavra: "península", categoria: "Geografia", dica: "É uma porção de terra quase totalmente cercada por água." },
  { palavra: "arquipélago", categoria: "Geografia", dica: "É um conjunto de ilhas próximas umas das outras." },
  { palavra: "continente", categoria: "Geografia", dica: "É uma das grandes massas de terra do planeta." },
  { palavra: "fronteira", categoria: "Geografia", dica: "É o limite que separa territórios ou países." },
  { palavra: "planície", categoria: "Geografia", dica: "É uma área de relevo geralmente plano e de baixa altitude." },
  { palavra: "planalto", categoria: "Geografia", dica: "É uma área elevada com superfícies relativamente planas." },
  { palavra: "cordilheira", categoria: "Geografia", dica: "É um conjunto extenso de montanhas ligadas entre si." },
  { palavra: "savana", categoria: "Geografia", dica: "É um ecossistema tropical com gramíneas e árvores espalhadas." },
  { palavra: "cânion", categoria: "Geografia", dica: "É um vale profundo com encostas íngremes." },
  { palavra: "delta", categoria: "Geografia", dica: "É a área sedimentar onde um rio se divide antes do mar." },
  { palavra: "metrópole", categoria: "Cidade", dica: "É uma cidade de grande influência econômica e populacional." },
  { palavra: "vilarejo", categoria: "Cidade", dica: "É uma pequena povoação, geralmente menor que uma vila." },
  { palavra: "bairro", categoria: "Cidade", dica: "É uma divisão ou região de uma cidade." },
  { palavra: "avenida", categoria: "Cidade", dica: "É uma via urbana geralmente larga e importante." },
  { palavra: "travessa", categoria: "Cidade", dica: "É uma rua curta que costuma ligar outras vias." },
  { palavra: "passarela", categoria: "Cidade", dica: "É uma estrutura elevada destinada à travessia de pedestres." },
  { palavra: "viaduto", categoria: "Cidade", dica: "Permite a passagem sobre outra via ou terreno." },
  { palavra: "túnel", categoria: "Cidade", dica: "É uma passagem construída por dentro de uma montanha ou sob o solo." },
  { palavra: "ponte", categoria: "Cidade", dica: "Permite atravessar rios, vales ou outras barreiras." },
  { palavra: "praça", categoria: "Cidade", dica: "É um espaço público aberto destinado ao convívio." },
  { palavra: "tesoura", categoria: "Objetos", dica: "É um instrumento com duas lâminas usado para cortar." },
  { palavra: "martelo", categoria: "Objetos", dica: "É uma ferramenta usada para golpear, geralmente pregos." },
  { palavra: "almofada", categoria: "Objetos", dica: "É um objeto macio usado para apoiar a cabeça." },
  { palavra: "espelho", categoria: "Objetos", dica: "É uma superfície que reflete a imagem de quem está diante dela." },
  { palavra: "escova", categoria: "Objetos", dica: "Tem cerdas e serve para limpar, pentear ou esfregar." },
  { palavra: "relógio", categoria: "Objetos", dica: "É um instrumento utilizado para medir ou indicar as horas." },
  { palavra: "carteira", categoria: "Objetos", dica: "É um objeto usado para guardar dinheiro e documentos." },
  { palavra: "caderno", categoria: "Objetos", dica: "É um conjunto de folhas encadernadas para escrever." },
  { palavra: "caneta", categoria: "Objetos", dica: "É um instrumento de escrita que utiliza tinta." },
  { palavra: "binóculo", categoria: "Objetos", dica: "É um instrumento óptico usado para observar objetos distantes." },
  { palavra: "sofá", categoria: "Casa", dica: "É um móvel estofado destinado a acomodar várias pessoas." },
  { palavra: "tapete", categoria: "Casa", dica: "É uma peça colocada sobre o chão." },
  { palavra: "cortina", categoria: "Casa", dica: "É um tecido ou painel usado para cobrir janelas." },
  { palavra: "travesseiro", categoria: "Casa", dica: "É um objeto macio usado para apoiar a cabeça ao dormir." },
  { palavra: "colchão", categoria: "Casa", dica: "É a peça acolchoada sobre a qual uma pessoa dorme." },
  { palavra: "armário", categoria: "Casa", dica: "É um móvel com portas e prateleiras para guardar objetos." },
  { palavra: "fogão", categoria: "Casa", dica: "É um eletrodoméstico usado para cozinhar alimentos." },
  { palavra: "torneira", categoria: "Casa", dica: "É o dispositivo que controla a saída de água." },
  { palavra: "luminária", categoria: "Casa", dica: "É um equipamento criado para sustentar ou direcionar luz." },
  { palavra: "abajur", categoria: "Casa", dica: "É uma luminária pequena, geralmente colocada sobre uma mesa." },
  { palavra: "camiseta", categoria: "Vestuário", dica: "É uma peça de roupa leve, geralmente com mangas curtas." },
  { palavra: "calça", categoria: "Vestuário", dica: "É uma peça de roupa que cobre as pernas separadamente." },
  { palavra: "jaqueta", categoria: "Vestuário", dica: "É uma peça de roupa usada sobre outras para proteger do frio." },
  { palavra: "casaco", categoria: "Vestuário", dica: "É uma peça de roupa usada para aquecer o corpo." },
  { palavra: "gravata", categoria: "Vestuário", dica: "É um acessório de tecido usado ao redor do pescoço." },
  { palavra: "pulseira", categoria: "Vestuário", dica: "É um acessório usado ao redor do pulso." },
  { palavra: "colar", categoria: "Vestuário", dica: "É um adorno usado ao redor do pescoço." },
  { palavra: "sandália", categoria: "Vestuário", dica: "É um calçado aberto que deixa parte dos pés à mostra." },
  { palavra: "chinelo", categoria: "Vestuário", dica: "É um calçado simples, geralmente aberto e fácil de calçar." },
  { palavra: "boné", categoria: "Vestuário", dica: "É um acessório para a cabeça com aba frontal." },
  { palavra: "basquete", categoria: "Esportes", dica: "É um esporte em que equipes tentam acertar a bola na cesta." },
  { palavra: "vôlei", categoria: "Esportes", dica: "É um esporte em que duas equipes enviam a bola por cima de uma rede." },
  { palavra: "handebol", categoria: "Esportes", dica: "É um esporte coletivo em que os jogadores usam as mãos para marcar gols." },
  { palavra: "natação", categoria: "Esportes", dica: "É a modalidade esportiva praticada por meio de deslocamento na água." },
  { palavra: "atletismo", categoria: "Esportes", dica: "Inclui modalidades como corridas, saltos e arremessos." },
  { palavra: "ciclismo", categoria: "Esportes", dica: "É a prática esportiva que utiliza bicicletas." },
  { palavra: "ginástica", categoria: "Esportes", dica: "Envolve movimentos de força, equilíbrio e flexibilidade." },
  { palavra: "esgrima", categoria: "Esportes", dica: "É um esporte de combate praticado com armas próprias." },
  { palavra: "surfe", categoria: "Esportes", dica: "É o esporte em que a pessoa desliza sobre ondas usando prancha." },
  { palavra: "judô", categoria: "Esportes", dica: "É uma arte marcial japonesa baseada em projeções e imobilizações." },
  { palavra: "xadrez", categoria: "Jogos", dica: "É um jogo de estratégia disputado em um tabuleiro de 64 casas." },
  { palavra: "dominó", categoria: "Jogos", dica: "É um jogo em que peças retangulares possuem pontos nas extremidades." },
  { palavra: "boliche", categoria: "Jogos", dica: "É um jogo em que se lança uma bola para derrubar pinos." },
  { palavra: "bilhar", categoria: "Jogos", dica: "É uma família de jogos praticados com tacos e bolas sobre uma mesa." },
  { palavra: "dama", categoria: "Jogos", dica: "É um jogo de tabuleiro em que peças se movimentam na diagonal." },
  { palavra: "sudoku", categoria: "Jogos", dica: "É um passatempo numérico que exige preencher uma grade sem repetir números." },
  { palavra: "tabuleiro", categoria: "Jogos", dica: "É a superfície dividida em casas usada em jogos de mesa." },
  { palavra: "roleta", categoria: "Jogos", dica: "É um jogo com uma roda giratória e uma pequena bola." },
  { palavra: "mahjong", categoria: "Jogos", dica: "É um jogo tradicional de origem chinesa que utiliza peças decoradas." },
  { palavra: "bingo", categoria: "Jogos", dica: "É um jogo em que participantes marcam números sorteados em cartelas." },
  { palavra: "cérebro", categoria: "Corpo humano", dica: "É o órgão que coordena pensamentos, movimentos e funções do corpo." },
  { palavra: "pulmão", categoria: "Corpo humano", dica: "É o órgão responsável pelas trocas gasosas durante a respiração." },
  { palavra: "coração", categoria: "Corpo humano", dica: "É o órgão muscular que bombeia o sangue pelo corpo." },
  { palavra: "estômago", categoria: "Corpo humano", dica: "É o órgão que participa da digestão dos alimentos." },
  { palavra: "fígado", categoria: "Corpo humano", dica: "É um órgão que processa nutrientes e filtra substâncias do sangue." },
  { palavra: "rim", categoria: "Corpo humano", dica: "É o órgão que filtra o sangue e produz a urina." },
  { palavra: "músculo", categoria: "Corpo humano", dica: "É um tecido capaz de se contrair e produzir movimento." },
  { palavra: "esqueleto", categoria: "Corpo humano", dica: "É o conjunto de ossos que sustenta e protege o corpo." },
  { palavra: "artéria", categoria: "Corpo humano", dica: "É um vaso sanguíneo que leva o sangue para fora do coração." },
  { palavra: "tendão", categoria: "Corpo humano", dica: "É uma estrutura resistente que liga músculos aos ossos." },
  { palavra: "átomo", categoria: "Ciências", dica: "É uma unidade básica da matéria formada por núcleo e elétrons." },
  { palavra: "molécula", categoria: "Ciências", dica: "É um conjunto de dois ou mais átomos ligados quimicamente." },
  { palavra: "bactéria", categoria: "Ciências", dica: "É um organismo microscópico formado por uma única célula." },
  { palavra: "vírus", categoria: "Ciências", dica: "É um agente infeccioso que precisa de células hospedeiras para se replicar." },
  { palavra: "célula", categoria: "Ciências", dica: "É a unidade estrutural e funcional básica dos seres vivos." },
  { palavra: "gravidade", categoria: "Ciências", dica: "É a interação que atrai corpos com massa uns em direção aos outros." },
  { palavra: "energia", categoria: "Ciências", dica: "É uma grandeza associada à capacidade de realizar trabalho ou transformações." },
  { palavra: "magnetismo", categoria: "Ciências", dica: "É o fenômeno físico relacionado a campos produzidos por ímãs." },
  { palavra: "química", categoria: "Ciências", dica: "É a ciência que estuda a matéria e suas transformações." },
  { palavra: "laboratório", categoria: "Ciências", dica: "É um espaço equipado para realizar experiências e análises científicas." },
  { palavra: "galáxia", categoria: "Astronomia", dica: "É um enorme conjunto de estrelas, gás, poeira e matéria escura." },
  { palavra: "nebulosa", categoria: "Astronomia", dica: "É uma nuvem de gás e poeira existente no espaço." },
  { palavra: "cometa", categoria: "Astronomia", dica: "É um corpo celeste que pode formar uma cauda ao se aproximar do Sol." },
  { palavra: "asteroide", categoria: "Astronomia", dica: "É um pequeno corpo rochoso que orbita o Sol." },
  { palavra: "meteoro", categoria: "Astronomia", dica: "É o fenômeno luminoso produzido quando um fragmento entra na atmosfera." },
  { palavra: "eclipse", categoria: "Astronomia", dica: "É o fenômeno em que um astro encobre total ou parcialmente outro." },
  { palavra: "constelação", categoria: "Astronomia", dica: "É uma região do céu associada a um padrão aparente de estrelas." },
  { palavra: "telescópio", categoria: "Astronomia", dica: "É um instrumento usado para observar objetos muito distantes." },
  { palavra: "órbita", categoria: "Astronomia", dica: "É a trajetória de um corpo ao redor de outro sob ação gravitacional." },
  { palavra: "saturno", categoria: "Astronomia", dica: "É o planeta conhecido por seu amplo sistema de anéis." },
  { palavra: "império", categoria: "História", dica: "É uma forma de organização política que reúne territórios sob um poder central." },
  { palavra: "revolução", categoria: "História", dica: "É uma transformação política ou social profunda e geralmente rápida." },
  { palavra: "monarquia", categoria: "História", dica: "É um regime em que o chefe de Estado é um monarca." },
  { palavra: "república", categoria: "História", dica: "É uma forma de governo em que o poder não é hereditário de um monarca." },
  { palavra: "democracia", categoria: "História", dica: "É um sistema político em que o poder pertence ao povo." },
  { palavra: "escravidão", categoria: "História", dica: "É um sistema que priva pessoas da liberdade e as trata como propriedade." },
  { palavra: "arqueologia", categoria: "História", dica: "É a ciência que estuda sociedades por meio de vestígios materiais." },
  { palavra: "manuscrito", categoria: "História", dica: "É um documento escrito à mão, antes ou fora dos meios impressos." },
  { palavra: "dinastia", categoria: "História", dica: "É uma sequência de governantes da mesma família." },
  { palavra: "patrimônio", categoria: "História", dica: "É o conjunto de bens e referências culturais transmitidos entre gerações." },
  { palavra: "violino", categoria: "Música", dica: "É um instrumento de cordas tocado geralmente com um arco." },
  { palavra: "piano", categoria: "Música", dica: "É um instrumento de teclas que aciona martelos sobre cordas." },
  { palavra: "flauta", categoria: "Música", dica: "É um instrumento de sopro em que o som é produzido pela passagem de ar." },
  { palavra: "trompete", categoria: "Música", dica: "É um instrumento de metal com três válvulas e som brilhante." },
  { palavra: "saxofone", categoria: "Música", dica: "É um instrumento de sopro geralmente feito de metal e tocado com palheta." },
  { palavra: "harpa", categoria: "Música", dica: "É um instrumento de cordas dedilhadas com formato triangular." },
  { palavra: "acordeão", categoria: "Música", dica: "É um instrumento que utiliza um fole e teclas ou botões." },
  { palavra: "tambor", categoria: "Música", dica: "É um instrumento de percussão que soa quando sua membrana é golpeada." },
  { palavra: "partitura", categoria: "Música", dica: "É a representação escrita de uma composição musical." },
  { palavra: "clarinete", categoria: "Música", dica: "É um instrumento de sopro de madeira tocado com palheta simples." },
  { palavra: "escultura", categoria: "Artes", dica: "É uma obra tridimensional feita por modelagem, entalhe ou montagem." },
  { palavra: "pintura", categoria: "Artes", dica: "É uma forma de arte que aplica pigmentos sobre uma superfície." },
  { palavra: "fotografia", categoria: "Artes", dica: "É a técnica de registrar imagens por meio da luz." },
  { palavra: "aquarela", categoria: "Artes", dica: "É uma técnica de pintura que utiliza pigmentos diluídos em água." },
  { palavra: "mosaico", categoria: "Artes", dica: "É uma imagem formada pela reunião de pequenas peças coloridas." },
  { palavra: "cerâmica", categoria: "Artes", dica: "É a arte de produzir objetos a partir de argila moldada e queimada." },
  { palavra: "desenho", categoria: "Artes", dica: "É uma representação visual feita com linhas e formas." },
  { palavra: "gravura", categoria: "Artes", dica: "É uma imagem produzida a partir de uma matriz de impressão." },
  { palavra: "colagem", categoria: "Artes", dica: "É uma composição artística criada pela união de diferentes materiais." },
  { palavra: "mural", categoria: "Artes", dica: "É uma pintura ou obra artística realizada diretamente em uma parede." },
  { palavra: "folclore", categoria: "Cultura", dica: "É o conjunto de tradições, crenças, festas e histórias de um povo." },
  { palavra: "lenda", categoria: "Cultura", dica: "É uma narrativa tradicional que mistura fatos e elementos fantásticos." },
  { palavra: "tradição", categoria: "Cultura", dica: "É um costume ou conhecimento transmitido entre gerações." },
  { palavra: "literatura", categoria: "Cultura", dica: "É a arte que utiliza a linguagem para criar obras escritas ou orais." },
  { palavra: "poesia", categoria: "Cultura", dica: "É uma forma de expressão artística que explora ritmo, imagens e palavras." },
  { palavra: "romance", categoria: "Cultura", dica: "É uma narrativa longa de ficção, geralmente em prosa." },
  { palavra: "festival", categoria: "Cultura", dica: "É uma celebração ou série de apresentações dedicada a um tema." },
  { palavra: "artesanato", categoria: "Cultura", dica: "É a produção manual de objetos com técnicas tradicionais ou criativas." },
  { palavra: "mitologia", categoria: "Cultura", dica: "É o conjunto de mitos e narrativas de uma cultura." },
  { palavra: "crônica", categoria: "Cultura", dica: "É um texto geralmente breve sobre fatos cotidianos." },
  { palavra: "feiticeiro", categoria: "Fantasia", dica: "É uma figura fantástica que pratica magia por meio de encantamentos." },
  { palavra: "unicórnio", categoria: "Fantasia", dica: "É uma criatura lendária parecida com um cavalo que possui um chifre." },
  { palavra: "sereia", categoria: "Fantasia", dica: "É uma criatura mitológica com parte superior humana e cauda de peixe." },
  { palavra: "centauro", categoria: "Fantasia", dica: "É um ser mitológico com tronco humano e corpo de cavalo." },
  { palavra: "vampiro", categoria: "Fantasia", dica: "É uma criatura lendária associada a beber sangue." },
  { palavra: "lobisomem", categoria: "Fantasia", dica: "É uma figura do folclore que se transforma em lobo." },
  { palavra: "elfo", categoria: "Fantasia", dica: "É um ser fantástico frequentemente retratado com poderes mágicos." },
  { palavra: "goblin", categoria: "Fantasia", dica: "É uma criatura fantástica pequena, muitas vezes travessa." },
  { palavra: "gigante", categoria: "Fantasia", dica: "É um ser imaginário de tamanho extraordinariamente grande." },
  { palavra: "fênix", categoria: "Fantasia", dica: "É uma ave lendária que renasce das próprias cinzas." },
  { palavra: "samambaia", categoria: "Plantas", dica: "É uma planta que se reproduz por esporos e não produz flores." },
  { palavra: "orquídea", categoria: "Plantas", dica: "É uma planta conhecida por suas flores variadas e ornamentais." },
  { palavra: "cacto", categoria: "Plantas", dica: "É uma planta adaptada a ambientes secos, geralmente com espinhos." },
  { palavra: "bambu", categoria: "Plantas", dica: "É uma planta de colmos resistentes da família das gramíneas." },
  { palavra: "eucalipto", categoria: "Plantas", dica: "É uma árvore conhecida pelo aroma de suas folhas." },
  { palavra: "ipê", categoria: "Plantas", dica: "É uma árvore brasileira famosa por suas flores coloridas." },
  { palavra: "baobá", categoria: "Plantas", dica: "É uma árvore africana de tronco muito volumoso." },
  { palavra: "lavanda", categoria: "Plantas", dica: "É uma planta aromática conhecida por suas flores violetas." },
  { palavra: "alecrim", categoria: "Plantas", dica: "É uma erva aromática usada na culinária e em infusões." },
  { palavra: "manjericão", categoria: "Plantas", dica: "É uma erva aromática muito usada em molhos e pratos italianos." },
  { palavra: "abelha", categoria: "Insetos", dica: "É um inseto polinizador que produz mel em algumas espécies." },
  { palavra: "formiga", categoria: "Insetos", dica: "É um inseto social que vive em colônias organizadas." },
  { palavra: "besouro", categoria: "Insetos", dica: "É um inseto que possui asas anteriores endurecidas chamadas élitros." },
  { palavra: "gafanhoto", categoria: "Insetos", dica: "É um inseto saltador que se alimenta principalmente de plantas." },
  { palavra: "libélula", categoria: "Insetos", dica: "É um inseto de voo ágil, olhos grandes e corpo alongado." },
  { palavra: "mosquito", categoria: "Insetos", dica: "É um inseto pequeno; algumas espécies podem transmitir doenças." },
  { palavra: "cupim", categoria: "Insetos", dica: "É um inseto social que se alimenta de materiais com celulose." },
  { palavra: "joaninha", categoria: "Insetos", dica: "É um pequeno besouro geralmente colorido com pintas." },
  { palavra: "grilo", categoria: "Insetos", dica: "É um inseto conhecido pelo som produzido ao atritar partes do corpo." },
  { palavra: "vespa", categoria: "Insetos", dica: "É um inseto que pode ter ferrão e construir ninhos de papel." },
  { palavra: "alegria", categoria: "Sentimentos", dica: "É uma emoção associada ao prazer e à satisfação." },
  { palavra: "tristeza", categoria: "Sentimentos", dica: "É um sentimento que pode surgir diante de perdas ou frustrações." },
  { palavra: "saudade", categoria: "Sentimentos", dica: "É o sentimento de falta de alguém ou de algo querido." },
  { palavra: "coragem", categoria: "Sentimentos", dica: "É a disposição para enfrentar situações difíceis ou perigosas." },
  { palavra: "paciência", categoria: "Sentimentos", dica: "É a capacidade de esperar ou lidar com dificuldades com tranquilidade." },
  { palavra: "ansiedade", categoria: "Sentimentos", dica: "É um estado de preocupação ou apreensão diante de situações futuras." },
  { palavra: "surpresa", categoria: "Sentimentos", dica: "É a reação provocada por algo inesperado." },
  { palavra: "esperança", categoria: "Sentimentos", dica: "É a expectativa de que algo positivo possa acontecer." },
  { palavra: "confiança", categoria: "Sentimentos", dica: "É a sensação de segurança em alguém, em algo ou em si mesmo." },
  { palavra: "curiosidade", categoria: "Sentimentos", dica: "É o desejo de conhecer, descobrir ou compreender algo." },
];
const MAX_ERROS = 6;
const forcaState = new Map();

function desenhoForca(erros = 0) {
  const partes = Math.max(0, Math.min(MAX_ERROS, Number(erros) || 0));
  const cabeca = partes >= 1;
  const tronco = partes >= 2;
  const bracoEsquerdo = partes >= 3;
  const bracoDireito = partes >= 4;
  const pernaEsquerda = partes >= 5;
  const pernaDireita = partes >= 6;

  return [
    '┌──────┐',
    '│      │',
    '│      ' + (cabeca ? '◯' : '│'),
    '│      ' + (tronco ? '│' : ''),
    '│     ' + (bracoEsquerdo ? '╱' : ' ') + (tronco ? '│' : ' ') + (bracoDireito ? '╲' : ''),
    '│     ' + (pernaEsquerda ? '╱' : ' ') + (pernaDireita ? ' ╲' : ''),
    '│',
    '└─────────',
  ].join('\n');
}

function normalizarPalavraForca(valor) {
  return String(valor || '').normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');
}

function criarEstadoForca(item) {
  return {
    palavra: item.palavra,
    palavraNormalizada: normalizarPalavraForca(item.palavra),
    categoria: item.categoria || 'Geral',
    dica: item.dica || 'Não há dica disponível.',
    dicaUsada: false,
    acertos: new Set(),
    letrasTentadas: new Set(),
    erros: [],
    chutes: [],
    expira: Date.now() + TTL_MS,
  };
}

function forcaTexto(g) {
  const fence = String.fromCharCode(96).repeat(3);
  const mascara = [...g.palavra].map(letra =>
    g.acertos.has(normalizarPalavraForca(letra)) ? letra.toLocaleUpperCase('pt-BR') : '＿'
  ).join(' ');
  const vidas = Math.max(0, MAX_ERROS - g.erros.length);
  const tentadas = [...g.letrasTentadas].map(letra => letra.toUpperCase()).join(', ') || '—';
  const chutes = g.chutes.map(palavra => palavra.toLocaleUpperCase('pt-BR')).join(', ') || '—';

  return [
    fence,
    desenhoForca(g.erros.length),
    '',
    mascara,
    fence,
    '',
    '❤️ *Chances restantes:* ' + vidas + '/' + MAX_ERROS,
    '🔤 *Letras tentadas:* ' + tentadas,
    '❌ *Palavras incorretas:* ' + chutes,
  ].join('\n');
}

function forcaAjuda(P) {
  return [
    '🎯 *COMO JOGAR — FORCA*',
    '',
    'O grupo inteiro participa para descobrir a palavra secreta.',
    '',
    '🔤 *' + P + 'letra a* — tenta uma letra',
    '🧩 *' + P + 'chutar palavra* — tenta resolver a palavra completa',
    '💡 *' + P + 'forca dica* — revela uma dica (uma vez por partida)',
    '📋 *' + P + 'forca status* — mostra o andamento',
    '🛑 *' + P + 'forca parar* — encerra a partida',
    '',
    '⚠️ O grupo começa com *' + MAX_ERROS + ' chances*. Cada letra ou palavra incorreta consome uma chance.',
    'Letras e palavras repetidas não retiram vidas. A dica pode ser revelada uma única vez por partida.',
    'A partida termina quando a palavra é descoberta ou quando as chances acabam.',
  ].join('\n');
}

function mensagemEstadoForca(
  g,
  P,
  titulo = '🎯 FORCA — PARTIDA EM ANDAMENTO',
  frase = 'A partida continua em andamento.'
) {
  return [
    '┏┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┓',
    '┋✦ ' + titulo + ' ✦',
    '┋✧ ' + frase + ' ✧',
    '┗┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┛',
    '┋',
    '┋✧ 🎯 FORCA — PARTIDA EM ANDAMENTO ✧',
    '┋• 🏷️ *Categoria:* ' + g.categoria,
    '',
    forcaTexto(g),
    '',
    '┋• 🎮 ' + P + 'letra _a_  •  ' + P + 'chutar _palavra_',
    '┋• 💡 ' + P + 'forca dica  •  📋 ' + P + 'forca status',
  ].join('\n');
}

async function handleForca(sock, msg, jid, caption, getPrefix) {
  if (!(await soGrupo(sock, msg, jid))) return;
  const P = pref(getPrefix, jid);
  const comando = argsDe(caption).toLowerCase();
  const g = ativo(forcaState, jid);

  if (comando === 'ajuda' || comando === 'help') {
    return reply(sock, msg, jid, forcaAjuda(P));
  }

  if (comando === 'parar' || comando === 'encerrar') {
    if (!g) return reply(sock, msg, jid, 'ℹ️ Não existe uma partida de forca ativa neste grupo.');
    forcaState.delete(jid);
    return reply(sock, msg, jid, [
      '🛑 *PARTIDA ENCERRADA*',
      '',
      'A palavra era *' + g.palavra.toLocaleUpperCase('pt-BR') + '*.',
      'Outra partida pode começar quando o grupo quiser.',
    ].join('\n'));
  }

  if (comando === 'dica') {
    if (!g) return reply(sock, msg, jid, 'ℹ️ Não há partida ativa. Use *' + P + 'forca* para começar.');
    if (g.dicaUsada) return reply(sock, msg, jid, '💡 A dica desta palavra já foi revelada:\n' + g.dica);
    g.dicaUsada = true;
    g.expira = Date.now() + TTL_MS;
    return reply(sock, msg, jid, '💡 *DICA REVELADA!*\n\n' + g.dica + '\n\n' + forcaTexto(g));
  }

  if (comando && comando !== 'status') {
    return reply(sock, msg, jid, forcaAjuda(P));
  }
  if (comando === 'status' && !g) {
    return reply(sock, msg, jid, 'ℹ️ Não há partida ativa. Use *' + P + 'forca* para iniciar uma.');
  }
  if (g) {
    return reply(sock, msg, jid, mensagemEstadoForca(
      g,
      P,
      comando === 'status' ? '📋 STATUS DA FORCA' : '🎯 PARTIDA JÁ ATIVA',
      comando === 'status'
        ? 'Confira o andamento da partida.'
        : 'O grupo já tem uma palavra para descobrir.'
    ));
  }

  const novo = criarEstadoForca(PALAVRAS[rand(0, PALAVRAS.length - 1)]);
  forcaState.set(jid, novo);
  return reply(sock, msg, jid, [
    '🎯 *JOGO DA FORCA*',
    '━━━━━━━━━━━━━━━━━━',
    'O grupo inteiro participa para descobrir a palavra secreta.',
    '',
    '🏷️ *Categoria:* ' + novo.categoria,
    '🔢 *Letras:* ' + [...novo.palavra].length,
    '',
    forcaTexto(novo),
    '',
    '🔤 ' + P + 'letra _a_ — tentar uma letra',
    '🧩 ' + P + 'chutar _palavra_ — tentar a palavra completa',
    '💡 ' + P + 'forca dica — pedir uma dica',
    '',
    '_Cada palpite ajuda o grupo. Boa sorte!_',
  ].join('\n'));
}

async function handleLetra(sock, msg, jid, caption, getPrefix) {
  if (!(await soGrupo(sock, msg, jid))) return;
  const P = pref(getPrefix, jid);
  const g = ativo(forcaState, jid);
  if (!g) return reply(sock, msg, jid, 'ℹ️ Não há partida ativa. Use *' + P + 'forca* para começar.');

  const l = normalizarPalavraForca(argsDe(caption));
  if (l.length !== 1) {
    return reply(sock, msg, jid, '⚠️ Envie somente uma letra. Exemplo: *' + P + 'letra a*');
  }
  if (g.letrasTentadas.has(l)) {
    return reply(sock, msg, jid, '🔁 A letra *' + l.toUpperCase() + '* já foi tentada. Nenhuma chance foi perdida.');
  }

  g.letrasTentadas.add(l);
  g.expira = Date.now() + TTL_MS;
  const quem = sender(msg);

  if (g.palavraNormalizada.includes(l)) {
    g.acertos.add(l);
    if ([...new Set(g.palavraNormalizada)].every(letra => g.acertos.has(letra))) {
      forcaState.delete(jid);
      return reply(sock, msg, jid, [
        '🏆 *PALAVRA DESCOBERTA!*',
        '',
        '🎉 *@' + num(quem) + '* encontrou *' + g.palavra.toLocaleUpperCase('pt-BR') + '*!',
        '🤝 O grupo venceu a partida em equipe!',
      ].join('\n'), [quem]);
    }
    return reply(sock, msg, jid, mensagemEstadoForca(
      g,
      P,
      '✅ LETRA ENCONTRADA',
      'Boa! A letra ' + l.toUpperCase() + ' está na palavra.'
    ));
  }

  g.erros.push('letra:' + l);
  if (g.erros.length >= MAX_ERROS) {
    forcaState.delete(jid);
    return reply(sock, msg, jid, [
      '💀 *FIM DE JOGO!*',
      '',
      forcaTexto(g),
      '',
      'A palavra era *' + g.palavra.toLocaleUpperCase('pt-BR') + '*.',
      'As seis chances foram usadas. Tentem outra vez!',
    ].join('\n'));
  }

  return reply(sock, msg, jid, mensagemEstadoForca(
    g,
    P,
    '❌ LETRA NÃO ENCONTRADA',
    'A letra ' + l.toUpperCase() + ' não aparece na palavra.'
  ));
}

async function handleChutar(sock, msg, jid, caption, getPrefix) {
  if (!(await soGrupo(sock, msg, jid))) return;
  const P = pref(getPrefix, jid);
  const g = ativo(forcaState, jid);
  if (!g) return reply(sock, msg, jid, 'ℹ️ Não há partida ativa. Use *' + P + 'forca* para começar.');

  const chuteOriginal = argsDe(caption);
  const chute = normalizarPalavraForca(chuteOriginal);
  if (!chute) {
    return reply(sock, msg, jid, '⚠️ Digite uma palavra depois do comando. Exemplo: *' + P + 'chutar abacaxi*');
  }
  if (g.chutes.includes(chute)) {
    return reply(sock, msg, jid, '🔁 Essa palavra já foi tentada. Nenhuma chance foi perdida.');
  }

  g.expira = Date.now() + TTL_MS;
  const quem = sender(msg);

  if (chute === g.palavraNormalizada) {
    forcaState.delete(jid);
    return reply(sock, msg, jid, [
      '🏆 *PALAVRA DESCOBERTA!*',
      '',
      '🎉 *@' + num(quem) + '* resolveu o desafio: *' + g.palavra.toLocaleUpperCase('pt-BR') + '*!',
      '🤝 Vitória de todo o grupo!',
    ].join('\n'), [quem]);
  }

  g.chutes.push(chute);
  g.erros.push('palavra:' + chute);
  if (g.erros.length >= MAX_ERROS) {
    forcaState.delete(jid);
    return reply(sock, msg, jid, [
      '💀 *FIM DE JOGO!*',
      '',
      forcaTexto(g),
      '',
      'A palavra era *' + g.palavra.toLocaleUpperCase('pt-BR') + '*.',
      'O grupo gastou todas as chances. Mais sorte na próxima!',
    ].join('\n'));
  }

  return reply(sock, msg, jid, mensagemEstadoForca(
    g,
    P,
    '❌ PALPITE INCORRETO',
    chuteOriginal.toLocaleUpperCase('pt-BR') + ' não é a palavra secreta.'
  ));
}

// ═══════════════════════════════════════════════════════════════════════════════
// 🔢 ADIVINHA O NÚMERO  —  !adivinha | !palpite N
// ═══════════════════════════════════════════════════════════════════════════════

const adivinhaState = new Map();
const MAX_PALPITES = 7;

async function handleAdivinha(sock, msg, jid, getPrefix) {
  if (!(await soGrupo(sock, msg, jid))) return;
  const P = pref(getPrefix, jid);

  const g = ativo(adivinhaState, jid);
  if (g) {
    return reply(sock, msg, jid,
      `🔢 Já existe um jogo! Número entre *1 e 100*.\nPalpites restantes: *${MAX_PALPITES - g.tentativas}*\n▸ ${P}palpite _(número)_`);
  }

  adivinhaState.set(jid, { alvo: rand(1, 100), tentativas: 0, expira: Date.now() + TTL_MS });
  return reply(sock, msg, jid,
    `🔢 *ADIVINHA O NÚMERO*\n\nPensei em um número de *1 a 100*.\nO grupo tem *${MAX_PALPITES} palpites*!\n\n▸ ${P}palpite _(número)_`);
}

async function handlePalpite(sock, msg, jid, caption) {
  if (!(await soGrupo(sock, msg, jid))) return;
  const g = ativo(adivinhaState, jid);
  if (!g) return reply(sock, msg, jid, '⚠️ Não há jogo em andamento. Use *adivinha* para começar.');

  const txt = argsDe(caption);
  const n = /^\d{1,3}$/.test(txt) ? parseInt(txt, 10) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > 100) return reply(sock, msg, jid, '⚠️ Mande um número de 1 a 100. Ex: *palpite 42*');

  g.tentativas++;
  g.expira = Date.now() + TTL_MS;
  const quem = sender(msg);

  if (n === g.alvo) {
    adivinhaState.delete(jid);
    return reply(sock, msg, jid, dizer(F.adivinhaAcerto, num(quem), g.alvo, g.tentativas, MAX_PALPITES), [quem]);
  }
  if (g.tentativas >= MAX_PALPITES) {
    adivinhaState.delete(jid);
    return reply(sock, msg, jid, dizer(F.adivinhaDerrota, g.alvo));
  }
  const restam = MAX_PALPITES - g.tentativas;
  return reply(sock, msg, jid, dizer(n < g.alvo ? F.adivinhaMaior : F.adivinhaMenor, n, restam));
}

// ═══════════════════════════════════════════════════════════════════════════════
// ⭕ JOGO DA VELHA  —  !velha @fulano | !velha aceitar | !jogar 1-9 | !velha parar
// ═══════════════════════════════════════════════════════════════════════════════

const velhaState = new Map();
const SIMB  = { x: '❌', o: '⭕' };
const NUMS  = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣'];
const LINHAS = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];

function tabuleiro(b) {
  const c = i => (b[i] ? SIMB[b[i]] : NUMS[i]);
  return [0, 3, 6].map(r => `${c(r)}${c(r + 1)}${c(r + 2)}`).join('\n');
}
const vencedor = b => LINHAS.some(([a, c, d]) => b[a] && b[a] === b[c] && b[a] === b[d]);

async function handleVelha(sock, msg, content, jid, caption, getPrefix) {
  if (!(await soGrupo(sock, msg, jid))) return;
  const P    = pref(getPrefix, jid);
  const quem = sender(msg);
  const arg  = argsDe(caption).toLowerCase();
  const g    = ativo(velhaState, jid);

  if (arg === 'parar') {
    if (!g) return reply(sock, msg, jid, '⚠️ Não há partida em andamento.');
    if (!(await mesmo(quem, g.x, sock, getAlternateSenderJids(msg))) && !(await mesmo(quem, g.o, sock, getAlternateSenderJids(msg)))) return reply(sock, msg, jid, '⚠️ Só os jogadores podem encerrar a partida.');
    velhaState.delete(jid);
    return reply(sock, msg, jid, '🛑 Partida encerrada.');
  }

  if (arg === 'aceitar') {
    if (!g || g.estado !== 'pendente') return reply(sock, msg, jid, '⚠️ Não há desafio pendente.');
    if (!(await mesmo(quem, g.o, sock, getAlternateSenderJids(msg)))) return reply(sock, msg, jid, '⚠️ Só o desafiado pode aceitar.');
    g.estado = 'jogando';
    g.expira = Date.now() + TTL_MS;
    return reply(sock, msg, jid,
      `⭕ *JOGO DA VELHA*\n\n${tabuleiro(g.board)}\n\n` +
      `${SIMB.x} @${num(g.x)}  vs  ${SIMB.o} @${num(g.o)}\n` +
      `Vez de @${num(g.x)} ▸ ${P}jogar _(1-9)_`, [g.x, g.o]);
  }

  if (g) return reply(sock, msg, jid, `⚠️ Já existe uma partida neste grupo. Use *${P}velha parar* para encerrar.`);

  const ctx  = content?.extendedTextMessage?.contextInfo;
  const alvo = ctx?.mentionedJid?.[0] || ctx?.participant;
  if (!alvo) return reply(sock, msg, jid, `⚠️ Use: *${P}velha @fulano* (ou responda a mensagem dele)`);
  if (await mesmo(alvo, quem, sock, [], getAlternateSenderJids(msg))) return reply(sock, msg, jid, '⚠️ Você não pode jogar contra você mesmo.');

  velhaState.set(jid, {
    estado: 'pendente', x: quem, o: alvo,
    board: Array(9).fill(null), vez: 'x', expira: Date.now() + TTL_PENDENTE_MS,
  });
  return reply(sock, msg, jid,
    `⭕ @${num(alvo)}, *@${num(quem)}* te desafiou para o jogo da velha!\n▸ ${P}velha aceitar`, [quem, alvo]);
}

async function handleJogar(sock, msg, jid, caption) {
  if (!(await soGrupo(sock, msg, jid))) return;
  const g = ativo(velhaState, jid);
  if (!g || g.estado !== 'jogando') return reply(sock, msg, jid, '⚠️ Não há partida em andamento.');

  const quem = sender(msg);
  const jogadorDaVez = g.vez === 'x' ? g.x : g.o;
  if (!(await mesmo(quem, g.x, sock, getAlternateSenderJids(msg))) && !(await mesmo(quem, g.o, sock, getAlternateSenderJids(msg)))) return reply(sock, msg, jid, '⚠️ Você não está nessa partida.');
  if (!(await mesmo(quem, jogadorDaVez, sock, getAlternateSenderJids(msg)))) return reply(sock, msg, jid, '⏳ Não é a sua vez.');

  const txtPos = argsDe(caption);
  const pos = /^\d$/.test(txtPos) ? parseInt(txtPos, 10) : NaN;
  if (!Number.isInteger(pos) || pos < 1 || pos > 9) return reply(sock, msg, jid, '⚠️ Escolha uma casa de 1 a 9. Ex: *jogar 5*');
  if (g.board[pos - 1]) return reply(sock, msg, jid, '⚠️ Essa casa já está ocupada.');

  g.board[pos - 1] = g.vez;
  g.expira = Date.now() + TTL_MS;

  if (vencedor(g.board)) {
    velhaState.delete(jid);
    return reply(sock, msg, jid, dizer(F.velhaVitoria, num(quem), tabuleiro(g.board)), [quem]);
  }
  if (g.board.every(Boolean)) {
    velhaState.delete(jid);
    return reply(sock, msg, jid, dizer(F.velhaEmpate, tabuleiro(g.board)));
  }

  g.vez = g.vez === 'x' ? 'o' : 'x';
  const prox = g.vez === 'x' ? g.x : g.o;
  return reply(sock, msg, jid, dizer(F.velhaVez, tabuleiro(g.board), num(prox), SIMB[g.vez]), [prox]);
}

// ═══════════════════════════════════════════════════════════════════════════════
// ➕ CONTAS RÁPIDAS  —  !contas | !resp N
// ═══════════════════════════════════════════════════════════════════════════════

const contasState = new Map();

function gerarConta() {
  const nivel = rand(1, 3);
  if (nivel === 1) { const a = rand(10, 99), b = rand(10, 99); return { texto: `${a} + ${b}`, resposta: a + b }; }
  if (nivel === 2) { const a = rand(2, 12),  b = rand(2, 15);  return { texto: `${a} × ${b}`, resposta: a * b }; }
  const a = rand(2, 9), b = rand(2, 9), c = rand(1, 50);
  return { texto: `${a} × ${b} + ${c}`, resposta: a * b + c };
}

async function handleContas(sock, msg, jid, getPrefix) {
  if (!(await soGrupo(sock, msg, jid))) return;
  const P = pref(getPrefix, jid);

  if (ativo(contasState, jid)) return reply(sock, msg, jid, `⚠️ Já existe uma conta valendo! Responda com ${P}resp _(número)_`);

  const estado = { ...gerarConta(), expira: Date.now() + TTL_CONTAS_MS, timer: null };
  contasState.set(jid, estado);
  estado.timer = setTimeout(async () => {
    if (contasState.get(jid) !== estado) return;
    contasState.delete(jid);
    await sock.sendMessage(jid, { text: dizer(F.contasTempo, estado.resposta) }).catch(() => {});
  }, TTL_CONTAS_MS);
  estado.timer.unref?.();

  return reply(sock, msg, jid,
    `➕ *CONTA RÁPIDA* ⏱️ 30s\n\nQuanto é *${estado.texto}* ?\n\n▸ ${P}resp _(número)_ — o primeiro a acertar ganha!`);
}

// ═══════════════════════════════════════════════════════════════════════════════
// 🧩 CHARADA  —  !charada | !resp texto
// ═══════════════════════════════════════════════════════════════════════════════

const charadaState = new Map();
const { CHARADAS_ADICIONAIS } = require('./jogosExtras.charadas');
const CHARADAS = [
  { p: 'O que é, o que é? Quanto mais se tira, maior fica.',                    r: ['buraco'] },
  { p: 'O que é, o que é? Cai em pé e corre deitada.',                           r: ['chuva'] },
  { p: 'O que é, o que é? Quanto mais seca, mais molhada fica.',                 r: ['toalha'] },
  { p: 'O que é, o que é? Tem dentes, mas não morde.',                           r: ['pente', 'alho'] },
  { p: 'O que é, o que é? Está sempre à sua frente, mas você não pode ver.',     r: ['futuro'] },
  { p: 'O que é, o que é? Quanto maior, menos se vê.',                           r: ['escuridao', 'escuro'] },
  { p: 'O que é, o que é? Tem coroa, mas não é rei; tem escamas, mas não é peixe.', r: ['abacaxi'] },
  { p: 'O que é, o que é? Desaparece quando falamos o nome dele.',               r: ['silencio'] },
  { p: 'O que é, o que é? Se quebra sem nunca ser tocado.',                      r: ['promessa'] },
  { p: 'O que é, o que é? Nasce grande e morre pequeno.',                        r: ['lapis'] },
  { p: 'O que é, o que é? Tem cabeça e tem dente, mas não é gente.',             r: ['alho'] },
  { p: 'O que é, o que é? Anda com os pés na cabeça.',                           r: ['piolho'] },
  { p: 'O que é, o que é? Anda sem ter pernas e chora sem ter olhos.',           r: ['nuvem'] },
  { p: 'O que é, o que é? Tem pescoço, mas não tem cabeça.',                     r: ['garrafa'] },
  { p: 'O que é, o que é? Sobe quando a chuva desce.',                           r: ['guardachuva', 'guarda chuva'] },
  { p: 'O que é, o que é? Quanto mais quente, mais fresco é.',                   r: ['pao'] },
  ...CHARADAS_ADICIONAIS,
];

async function handleCharada(sock, msg, jid, getPrefix) {
  if (!(await soGrupo(sock, msg, jid))) return;
  const P = pref(getPrefix, jid);

  const atual = ativo(charadaState, jid);
  if (atual) return reply(sock, msg, jid, `🧩 Já existe uma charada valendo:\n\n${atual.pergunta}\n\n▸ ${P}resp _(resposta)_`);

  const c = CHARADAS[rand(0, CHARADAS.length - 1)];
  const estado = { pergunta: c.p, respostas: c.r, expira: Date.now() + TTL_CHARADA_MS, timer: null };
  charadaState.set(jid, estado);
  estado.timer = setTimeout(async () => {
    if (charadaState.get(jid) !== estado) return;
    charadaState.delete(jid);
    await sock.sendMessage(jid, { text: dizer(F.charadaTempo, estado.respostas[0]) }).catch(() => {});
  }, TTL_CHARADA_MS);
  estado.timer.unref?.();

  return reply(sock, msg, jid, `🧩 *CHARADA* ⏱️ 60s\n\n${c.p}\n\n▸ ${P}resp _(resposta)_ — o primeiro a acertar ganha!`);
}

// resp atende contas e charada
async function handleResp(sock, msg, jid, caption) {
  if (!(await soGrupo(sock, msg, jid))) return;
  const conta   = ativo(contasState, jid);
  const charada = ativo(charadaState, jid);
  if (!conta && !charada) return reply(sock, msg, jid, '⚠️ Não há conta nem charada em andamento. Use *contas* ou *charada*.');

  const txt = argsDe(caption);
  if (!txt) return reply(sock, msg, jid, '⚠️ Mande sua resposta. Ex: *resp 42*');
  const quem = sender(msg);

  if (conta && /^-?\d+$/.test(txt) && parseInt(txt, 10) === conta.resposta) {
    encerrar(contasState, jid);
    return reply(sock, msg, jid, dizer(F.contasAcerto, num(quem), conta.texto, conta.resposta), [quem]);
  }
  if (charada && charada.respostas.includes(limparResp(txt))) {
    encerrar(charadaState, jid);
    return reply(sock, msg, jid, dizer(F.charadaAcerto, num(quem), charada.respostas[0]), [quem]);
  }
  // errou: silêncio, para não poluir o grupo
}

// ═══════════════════════════════════════════════════════════════════════════════
// 🟩 TERMO  —  !termo | !tentar palavra | !termo parar
// ═══════════════════════════════════════════════════════════════════════════════

const termoState = new Map();
const TERMO_MAX = 6;
const PALAVRAS_TERMO = [
  'livro', 'tempo', 'mundo', 'amigo', 'festa', 'praia', 'carro', 'banco', 'campo', 'dente',
  'verde', 'noite', 'terra', 'ponte', 'pedra', 'nuvem', 'sorte', 'moeda', 'sonho', 'bravo',
  'calor', 'risco', 'gente', 'carta', 'prato', 'vinho', 'samba', 'navio', 'trigo', 'jogar',
  'falar', 'andar', 'comer', 'beber', 'cinco', 'ontem', 'mesmo', 'placa', 'tinta', 'fruta',
  'folha', 'peixe', 'cobra', 'tigre', 'zebra', 'ideia', 'turma', 'grupo', 'conta', 'texto',
  'ponto', 'forte', 'longe', 'claro', 'perto',
  'areia', 'barco', 'cesta', 'disco', 'flora', 'garfo', 'homem', 'leite', 'lugar', 'manha',
  'nobre', 'oasis', 'pilha', 'queda', 'rosto', 'saude', 'tarde', 'unido', 'vento',
];

function avaliarTermo(palpite, alvo) {
  const res = Array(5).fill('⬜');
  const resto = {};
  for (let i = 0; i < 5; i++) {
    if (palpite[i] === alvo[i]) res[i] = '🟩';
    else resto[alvo[i]] = (resto[alvo[i]] || 0) + 1;
  }
  for (let i = 0; i < 5; i++) {
    if (res[i] === '🟩') continue;
    if (resto[palpite[i]] > 0) { res[i] = '🟨'; resto[palpite[i]]--; }
  }
  return res.join('');
}

function termoTexto(g) {
  const linhas = g.tentativas.map(t => `${t.res}  ${t.palavra.toUpperCase()}`);
  return `${linhas.join('\n') || '_nenhuma tentativa ainda_'}\n\nTentativas: *${g.tentativas.length}/${TERMO_MAX}*`;
}

async function handleTermo(sock, msg, jid, caption, getPrefix) {
  if (!(await soGrupo(sock, msg, jid))) return;
  const P = pref(getPrefix, jid);

  if (argsDe(caption).toLowerCase() === 'parar') {
    const g = ativo(termoState, jid);
    if (!g) return reply(sock, msg, jid, '⚠️ Não há termo em andamento.');
    termoState.delete(jid);
    return reply(sock, msg, jid, `🛑 Termo encerrado. A palavra era *${g.palavra.toUpperCase()}*.`);
  }

  const atual = ativo(termoState, jid);
  if (atual) return reply(sock, msg, jid, `🟩 *TERMO EM ANDAMENTO*\n\n${termoTexto(atual)}\n\n▸ ${P}tentar _(palavra)_`);

  termoState.set(jid, {
    palavra: PALAVRAS_TERMO[rand(0, PALAVRAS_TERMO.length - 1)],
    tentativas: [],
    expira: Date.now() + TTL_MS,
  });
  return reply(sock, msg, jid,
    `🟩 *TERMO* — descubra a palavra de *5 letras*!\n\n` +
    `🟩 letra certa no lugar\n🟨 letra existe em outro lugar\n⬜ letra não existe\n\n` +
    `O grupo tem *${TERMO_MAX} tentativas*.\n▸ ${P}tentar _(palavra)_\n▸ ${P}termo parar — encerrar`);
}

async function handleTentar(sock, msg, jid, caption) {
  if (!(await soGrupo(sock, msg, jid))) return;
  const g = ativo(termoState, jid);
  if (!g) return reply(sock, msg, jid, '⚠️ Não há termo em andamento. Use *termo* para começar.');

  const p = semAcento(argsDe(caption));
  if (!/^[a-z]{5}$/.test(p)) return reply(sock, msg, jid, '⚠️ Mande uma palavra de 5 letras. Ex: *tentar livro*');
  if (g.tentativas.some(t => t.palavra === p)) return reply(sock, msg, jid, `⚠️ *${p.toUpperCase()}* já foi tentada.`);

  g.expira = Date.now() + TTL_MS;
  g.tentativas.push({ palavra: p, res: avaliarTermo(p, g.palavra) });
  const quem = sender(msg);

  if (p === g.palavra) {
    termoState.delete(jid);
    return reply(sock, msg, jid, dizer(F.termoVitoria, num(quem), g.tentativas.length, TERMO_MAX, termoTexto(g)), [quem]);
  }
  if (g.tentativas.length >= TERMO_MAX) {
    termoState.delete(jid);
    return reply(sock, msg, jid, dizer(F.termoDerrota, g.palavra.toUpperCase(), termoTexto(g)));
  }
  return reply(sock, msg, jid, termoTexto(g));
}

// ═══════════════════════════════════════════════════════════════════════════════
// 🥔 BATATA QUENTE  —  !batata | !passar @fulano | !batata parar
// ═══════════════════════════════════════════════════════════════════════════════

const batataState = new Map();

async function handleBatata(sock, msg, jid, caption, getPrefix) {
  if (!(await soGrupo(sock, msg, jid))) return;
  const P    = pref(getPrefix, jid);
  const quem = sender(msg);
  const g    = batataState.get(jid);

  if (argsDe(caption).toLowerCase() === 'parar') {
    if (!g) return reply(sock, msg, jid, '⚠️ Não há batata em andamento.');
    if (!(await mesmo(quem, g.holder, sock, getAlternateSenderJids(msg)))) return reply(sock, msg, jid, '⚠️ Só quem está com a batata pode encerrar.');
    encerrar(batataState, jid);
    return reply(sock, msg, jid, '🛑 Batata jogada fora. Fim de jogo.');
  }

  if (g) return reply(sock, msg, jid, `🥔 A batata já está com *@${num(g.holder)}*! Use ${P}passar @fulano`, [g.holder]);

  const novo = { holder: quem, passes: 0, timer: null };
  novo.timer = setTimeout(async () => {
    if (batataState.get(jid) !== novo) return;
    batataState.delete(jid);
    await sock.sendMessage(jid, {
      text: dizer(F.batataBoom, num(novo.holder), novo.passes),
      mentions: [novo.holder],
    }).catch(() => {});
  }, rand(25, 50) * 1000);
  novo.timer.unref?.();
  batataState.set(jid, novo);

  return reply(sock, msg, jid,
    `🥔 *BATATA QUENTE!*\n\n*@${num(quem)}* está com a batata e ela vai explodir a qualquer momento!\n` +
    `▸ ${P}passar @fulano — passe para alguém (ou responda a mensagem dele)`, [quem]);
}

async function handlePassar(sock, msg, content, jid) {
  if (!(await soGrupo(sock, msg, jid))) return;
  const g = batataState.get(jid);
  if (!g) return reply(sock, msg, jid, '⚠️ Não há batata em andamento. Use *batata* para começar.');

  const quem = sender(msg);
  if (!(await mesmo(quem, g.holder, sock, getAlternateSenderJids(msg)))) return reply(sock, msg, jid, `⚠️ Você não está com a batata. Ela está com @${num(g.holder)}.`, [g.holder]);

  const ctx  = content?.extendedTextMessage?.contextInfo;
  const alvo = ctx?.mentionedJid?.[0] || ctx?.participant;
  if (!alvo) return reply(sock, msg, jid, '⚠️ Marque alguém ou responda a mensagem dele. Ex: *passar @fulano*');
  if (await mesmo(alvo, quem, sock, [], getAlternateSenderJids(msg))) return reply(sock, msg, jid, '⚠️ Você não pode passar a batata para você mesmo!');

  g.holder = alvo;
  g.passes++;
  return reply(sock, msg, jid, dizer(F.batataPassa, num(quem), num(alvo), g.passes), [quem, alvo]);
}

// ═══════════════════════════════════════════════════════════════════════════════
// 🎲 DUELO DE DADOS  —  !duelo @fulano
// ═══════════════════════════════════════════════════════════════════════════════

async function handleDuelo(sock, msg, content, jid) {
  if (!(await soGrupo(sock, msg, jid))) return;
  const quem = sender(msg);
  const ctx  = content?.extendedTextMessage?.contextInfo;
  const alvo = ctx?.mentionedJid?.[0] || ctx?.participant;

  if (!alvo) return reply(sock, msg, jid, '⚠️ Use: *duelo @fulano*');
  if (await mesmo(alvo, quem, sock, [], getAlternateSenderJids(msg))) return reply(sock, msg, jid, '⚠️ Você não pode duelar contra você mesmo.');

  let a, b;
  do { a = rand(1, 100); b = rand(1, 100); } while (a === b);
  const venc = a > b ? quem : alvo;

  return reply(sock, msg, jid,
    `${dizer(F.dueloTitulo)}\n\n🎲 @${num(quem)}: *${a}*\n🎲 @${num(alvo)}: *${b}*\n\n${dizer(F.dueloVenc, num(venc))}`, [quem, alvo]);
}

// ─── Limpeza periódica (partidas abandonadas) ─────────────────────────────────
const MAPAS_COM_TTL = [forcaState, adivinhaState, velhaState, contasState, charadaState, termoState];
setInterval(() => {
  const agora = Date.now();
  for (const mapa of MAPAS_COM_TTL) {
    for (const [jid, g] of mapa) {
      if (agora > g.expira) {
        if (g.timer) clearTimeout(g.timer);
        mapa.delete(jid);
      }
    }
  }
}, 60 * 1000).unref();

module.exports = {
  PALAVRAS,
  MAX_ERROS,
  forcaState,
  normalizarPalavraForca,
  criarEstadoForca,
  desenhoForca,
  forcaTexto,
  handleForca, handleLetra, handleChutar,
  handleAdivinha, handlePalpite,
  handleVelha, handleJogar,
  handleContas, handleResp,
  handleCharada,
  CHARADAS,
  handleTermo, handleTentar,
  handleBatata, handlePassar,
  handleDuelo,
};