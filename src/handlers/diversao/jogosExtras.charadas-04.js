'use strict';

const CHARADAS_ADICIONAIS = [
  [
    "Tenho várias cores e apareço quando a luz encontra gotas de água.",
    "arco iris"
  ],
  [
    "Sou uma descarga elétrica que corta o céu durante a tempestade.",
    "raio"
  ],
  [
    "Sou um estrondo que chega depois de uma luz no céu.",
    "trovao"
  ],
  [
    "Escondo paisagens com uma nuvem baixa que reduz a visão.",
    "neblina"
  ],
  [
    "Sou uma camada de gelo que se forma sobre superfícies muito frias.",
    "geada"
  ],
  [
    "Caio em pedras de gelo durante algumas tempestades.",
    "granizo"
  ],
  [
    "Sou formado por gotinhas que aparecem sobre plantas nas primeiras horas do dia.",
    "orvalho"
  ],
  [
    "Subo e desço na praia conforme a atração da Lua e do Sol.",
    "mare"
  ],
  [
    "Sou água do mar que avança e recua junto à praia.",
    "onda"
  ],
  [
    "Sou uma onda gigantesca que pode atravessar o oceano após um terremoto.",
    "tsunami"
  ],
  [
    "Corro com força em um rio e posso arrastar o que encontro.",
    "correnteza"
  ],
  [
    "Caio de grande altura sobre pedras e continuo sendo água.",
    "cachoeira"
  ],
  [
    "Sou o começo de um rio, onde a água brota do solo.",
    "nascente"
  ],
  [
    "Sou água cercada por terra e geralmente menor que um mar.",
    "lago"
  ],
  [
    "Ocupo grande parte do planeta e tenho água salgada.",
    "oceano"
  ],
  [
    "Sou terra cercada de água por todos os lados.",
    "ilha"
  ],
  [
    "Sou uma parede natural de pedra que termina em grande altura.",
    "penhasco"
  ],
  [
    "Sou um buraco natural na rocha onde a escuridão costuma morar.",
    "caverna"
  ],
  [
    "Sou uma região seca onde a água é rara e a areia pode dominar.",
    "deserto"
  ],
  [
    "Sou um lugar com água e vegetação no meio de terras secas.",
    "oasis"
  ],
  [
    "Tenho muitas árvores próximas e abrigo diferentes animais.",
    "floresta"
  ],
  [
    "Seguro a planta no solo e procuro água debaixo da terra.",
    "raiz"
  ],
  [
    "Sustento galhos e folhas, mas fico no meio da árvore.",
    "tronco"
  ],
  [
    "Nasço do tronco e sustento folhas, flores ou frutos.",
    "galho"
  ],
  [
    "Protejo o lado de fora de algumas árvores e posso ser áspera.",
    "casca"
  ],
  [
    "Sou pequena e posso virar uma nova planta quando encontro terra.",
    "semente"
  ],
  [
    "Tenho pétalas e posso produzir frutos depois da polinização.",
    "flor"
  ],
  [
    "Acompanho o Sol e viro minha cabeça dourada em direção à luz.",
    "girassol"
  ],
  [
    "Tenho espinhos no caule e pétalas famosas pelo perfume.",
    "rosa"
  ],
  [
    "Guardo água no corpo e sobrevivo com pouca chuva.",
    "cacto"
  ],
  [
    "Nasço em lugares úmidos e não sou planta nem animal.",
    "cogumelo"
  ],
  [
    "Cresço como um tapete verde sobre pedras úmidas.",
    "musgo"
  ],
  [
    "Tenho folhas delicadas e me reproduzo por esporos.",
    "samambaia"
  ],
  [
    "Sou uma árvore que mantém folhas em forma de agulha durante o inverno.",
    "pinheiro"
  ],
  [
    "Cresço rápido, tenho caule oco e posso servir de alimento ao panda.",
    "bambu"
  ],
  [
    "Cubro o chão com fios verdes e preciso de chuva para crescer.",
    "grama"
  ],
  [
    "Sou uma parte achatada da planta e capto luz para ela.",
    "folha"
  ],
  [
    "Sou pontudo e posso proteger o caule de uma planta.",
    "espinho"
  ],
  [
    "Nasço da flor e posso carregar sementes dentro de mim.",
    "fruto"
  ],
  [
    "Sou uma estrutura lenhosa que aparece em algumas árvores e contém sementes.",
    "pinha"
  ],
  [
    "Sou uma parte colorida da flor que pode atrair polinizadores.",
    "petala"
  ],
  [
    "Sou um pó fino produzido pelas flores para a reprodução.",
    "polen"
  ],
  [
    "Sou uma armadilha feita por aranha usando fios muito finos.",
    "teia"
  ],
  [
    "Sou a casa de muitas abelhas e posso guardar mel.",
    "colmeia"
  ],
  [
    "Sou uma cidade subterrânea construída por formigas.",
    "formigueiro"
  ],
  [
    "Protejo uma lagarta enquanto ela muda e se transforma.",
    "casulo"
  ],
  [
    "Sou construído por aves para abrigar ovos e filhotes.",
    "ninho"
  ],
  [
    "Posso chocar e depois revelar um filhote.",
    "ovo"
  ],
  [
    "Sou uma estrutura dura do mar construída por pequenos animais marinhos.",
    "coral"
  ],
  [
    "Tenho cinco braços e vivo no fundo do mar.",
    "estrela do mar"
  ],
  [
    "Tenho oito braços e posso soltar tinta para escapar.",
    "polvo"
  ],
  [
    "Pareço uma cabeça com tentáculos e posso nadar soltando jatos.",
    "lula"
  ],
  [
    "Ando de lado e tenho pinças.",
    "caranguejo"
  ],
  [
    "Tenho antenas longas, cauda enrolada e moro no mar.",
    "lagosta"
  ],
  [
    "Nado em pé e o macho carrega os filhotes numa bolsa.",
    "cavalo marinho"
  ],
  [
    "Sou um mamífero marinho e pareço sorrir enquanto nado.",
    "golfinho"
  ],
  [
    "Sou o maior animal que já viveu no planeta e respiro ar.",
    "baleia"
  ],
  [
    "Tenho várias fileiras de dentes e sou temido no oceano.",
    "tubarao"
  ],
  [
    "Carrego meu abrigo nas costas e caminho devagar.",
    "tartaruga"
  ],
  [
    "Mudo de cor para me camuflar e tenho olhos que podem se mover em direções diferentes.",
    "camaleao"
  ],
  [
    "Subo paredes com pequenos dedos aderentes e pareço um lagarto.",
    "lagartixa"
  ],
  [
    "Não tenho patas e me desloco rastejando.",
    "cobra"
  ],
  [
    "Sou uma fase juvenil que come folhas antes de virar borboleta.",
    "lagarta"
  ],
  [
    "Tenho asas coloridas e começo minha vida rastejando sobre folhas.",
    "borboleta"
  ],
  [
    "Voo à noite e costumo ser atraída pela luz.",
    "mariposa"
  ],
  [
    "Sou pequena, vermelha e tenho pintas pretas nas asas.",
    "joaninha"
  ],
  [
    "Brilho no escuro com a ponta do meu abdômen.",
    "vaga lume"
  ],
  [
    "Visito flores e produzo mel depois de recolher néctar.",
    "abelha"
  ],
  [
    "Pareço uma abelha, mas posso defender meu ninho com uma ferroada.",
    "vespa"
  ],
  [
    "Sou pequena, vivo em colônias e carrego migalhas maiores que eu.",
    "formiga"
  ],
  [
    "Faço teias e tenho oito patas.",
    "aranha"
  ],
  [
    "Carrego uma concha espiral e deixo um rastro brilhante no chão.",
    "caracol"
  ],
  [
    "Pareço um caracol, mas não carrego uma concha sobre as costas.",
    "lesma"
  ],
  [
    "Durmo de cabeça para baixo e uso sons para encontrar meu caminho.",
    "morcego"
  ],
  [
    "Viro a cabeça para olhar ao redor e costumo caçar durante a noite.",
    "coruja"
  ]
].map(([p, resposta]) => ({ p, r: [resposta] }));

module.exports = { CHARADAS_ADICIONAIS };
