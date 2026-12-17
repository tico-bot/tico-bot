'use strict';

const CHARADAS_ADICIONAIS = [
  [
    "Tenho dentes de metal e ajudo a levar comida até a boca.",
    "garfo"
  ],
  [
    "Tenho uma pequena concha e levo sopa ou sobremesa até a boca.",
    "colher"
  ],
  [
    "Tenho fio cortante e separo alimentos em pedaços.",
    "faca"
  ],
  [
    "Retiro sopa de uma panela sem precisar inclinar o recipiente.",
    "concha"
  ],
  [
    "Deixo a água escorrer enquanto seguro macarrão ou legumes.",
    "escorredor"
  ],
  [
    "Tenho furos e reduzo alimentos a pedaços menores quando passam por mim.",
    "ralador"
  ],
  [
    "Abro tampas metálicas sem que ninguém precise usar os dentes.",
    "abridor"
  ],
  [
    "Giro em torno da rolha para retirá-la de uma garrafa.",
    "sacarolhas"
  ],
  [
    "Separo líquidos de pedaços usando uma rede fina.",
    "peneira"
  ],
  [
    "Dou formato a bolos e outras receitas antes de irem ao forno.",
    "forma"
  ],
  [
    "Protejo a mesa enquanto legumes e outros alimentos são cortados sobre mim.",
    "tabua de corte"
  ],
  [
    "Espalho pequenos cristais de sal sobre a comida quando sou virado.",
    "saleiro"
  ],
  [
    "Guardo um pó picante que costuma fazer algumas pessoas espirrarem.",
    "pimenteiro"
  ],
  [
    "Limpo a boca durante a refeição e absorvo pequenas gotas.",
    "guardanapo"
  ],
  [
    "Tenho textura porosa e ajudo a lavar pratos junto com detergente.",
    "esponja"
  ],
  [
    "Faço espuma e limpo a pele quando encontro água.",
    "sabonete"
  ],
  [
    "Limpo os fios de cabelo durante o banho.",
    "shampoo"
  ],
  [
    "Sou pastosa e ajudo a deixar os dentes limpos quando usada com a escova.",
    "pasta de dente"
  ],
  [
    "Tenho cerdas pequenas e cuido da limpeza dos dentes.",
    "escova de dentes"
  ],
  [
    "Passo entre os dentes onde a escova nem sempre consegue chegar.",
    "fio dental"
  ],
  [
    "Sopros quentes saem de mim e ajudam a secar o cabelo.",
    "secador"
  ],
  [
    "Esquento duas placas para deixar os cabelos mais lisos.",
    "chapinha"
  ],
  [
    "Corto pelos rente à pele usando lâminas.",
    "barbeador"
  ],
  [
    "Você sobe na minha plataforma para descobrir seu peso.",
    "balanca"
  ],
  [
    "Mostro a temperatura do corpo ou do ambiente.",
    "termometro"
  ],
  [
    "Ouço batimentos e outros sons do corpo usando uma peça circular.",
    "estetoscopio"
  ],
  [
    "Tenho duas lentes e ajudo os olhos a enxergar melhor.",
    "oculos"
  ],
  [
    "Sou uma película pequena que fica diretamente sobre o olho.",
    "lente de contato"
  ],
  [
    "Amplifico sons para quem tem dificuldade de ouvi-los.",
    "aparelho auditivo"
  ],
  [
    "Cubro nariz e boca para ajudar a filtrar o ar respirado.",
    "mascara"
  ],
  [
    "Cubro um pequeno ferimento para protegê-lo.",
    "curativo"
  ],
  [
    "Envolvo uma parte do corpo para ajudar a sustentar ou proteger.",
    "bandagem"
  ],
  [
    "Ajudo alguém a andar quando uma perna precisa descansar do chão.",
    "muleta"
  ],
  [
    "Tenho rodas e assento; ajudo quem não consegue caminhar.",
    "cadeira de rodas"
  ],
  [
    "Apoio os passos de quem precisa de mais equilíbrio ao andar.",
    "bengala"
  ],
  [
    "Cubro uma janela e posso ser aberta para deixar a luz entrar.",
    "cortina"
  ],
  [
    "Tenho lâminas horizontais que controlam a entrada de luz pela janela.",
    "persiana"
  ],
  [
    "Fico no chão e deixo os pés mais confortáveis.",
    "tapete"
  ],
  [
    "Tenho braços largos e espaço para várias pessoas se sentarem.",
    "sofa"
  ],
  [
    "Sou uma cadeira acolchoada com braços e geralmente recebo uma pessoa por vez.",
    "poltrona"
  ],
  [
    "Sou macio e fico sobre a estrutura da cama para receber quem vai dormir.",
    "colchao"
  ],
  [
    "Recebo a cabeça durante o sono e costumo ficar sobre a cama.",
    "travesseiro"
  ],
  [
    "Cubro o corpo para aquecer durante a noite.",
    "cobertor"
  ],
  [
    "Fico esticado sobre o colchão e recebo quem vai dormir.",
    "lencol"
  ],
  [
    "Penduro roupas pelos ombros para que não fiquem amassadas.",
    "cabide"
  ],
  [
    "Guardo roupas atrás de portas e gavetas.",
    "guarda roupa"
  ],
  [
    "Abro e fecho dentro de um móvel para guardar objetos pequenos.",
    "gaveta"
  ],
  [
    "Tenho portas e prateleiras; guardo louças, mantimentos ou objetos.",
    "armario"
  ],
  [
    "Seguro livros e objetos em níveis horizontais presos à parede.",
    "prateleira"
  ],
  [
    "Tenho várias divisões e guardo livros em pé.",
    "estante"
  ],
  [
    "Apoio refeições, estudos e objetos sobre uma superfície com pernas.",
    "mesa"
  ],
  [
    "Tenho encosto e pernas; sirvo para uma pessoa se sentar.",
    "cadeira"
  ],
  [
    "Sou um assento comprido, muitas vezes sem encosto, comum em praças.",
    "banco"
  ],
  [
    "Tenho uma superfície para escrever e gavetas para guardar materiais.",
    "escrivaninha"
  ],
  [
    "Mostro uma imagem ou pintura pendurada na parede.",
    "quadro"
  ],
  [
    "Contorno uma foto ou pintura para que ela possa ser exibida.",
    "moldura"
  ],
  [
    "Devolvo sua imagem sem guardar uma fotografia.",
    "espelho"
  ],
  [
    "Seguro a porta fechada até que uma chave consiga me abrir.",
    "fechadura"
  ],
  [
    "Entro na fechadura e ajudo a abrir uma porta.",
    "chave"
  ],
  [
    "Fecho uma corrente ou portão usando segredo ou chave.",
    "cadeado"
  ],
  [
    "Uno a porta ao batente e permito que ela gire.",
    "dobradica"
  ],
  [
    "Toco quando alguém aperta meu botão perto da entrada.",
    "campainha"
  ],
  [
    "Permito conversar com quem está do outro lado do portão sem sair de casa.",
    "interfone"
  ],
  [
    "Limpo o chão com cerdas compridas e movimentos de vai e vem.",
    "vassoura"
  ],
  [
    "Tenho uma borracha na ponta e empurro água pelo chão.",
    "rodo"
  ],
  [
    "Recebo água e produtos de limpeza; geralmente tenho uma alça.",
    "balde"
  ],
  [
    "Recolho poeira e sujeira do chão antes de jogá-las fora.",
    "pa de lixo"
  ],
  [
    "Aspiro poeira para dentro de um compartimento.",
    "aspirador"
  ],
  [
    "Tiro o pó dos móveis usando penas ou fibras macias.",
    "espanador"
  ],
  [
    "Tenho cerdas e esfrego superfícies para remover sujeira.",
    "escova"
  ],
  [
    "Sou um pó usado junto à água para lavar roupas.",
    "sabao em po"
  ],
  [
    "Faço espuma e ajudo a retirar gordura de pratos e panelas.",
    "detergente"
  ],
  [
    "Desço em canos para ajudar a liberar um entupimento.",
    "desentupidor"
  ],
  [
    "Levo água por um tubo flexível até plantas e quintais.",
    "mangueira"
  ],
  [
    "Espalho água em forma de chuva sobre as plantas.",
    "regador"
  ]
].map(([p, resposta]) => ({ p, r: [resposta] }));

module.exports = { CHARADAS_ADICIONAIS };
