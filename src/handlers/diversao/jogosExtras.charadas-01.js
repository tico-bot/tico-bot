'use strict';

const CHARADAS_ADICIONAIS = [
  [
    "Tenho capa e páginas; posso abrir mundos sem ter portas.",
    "livro"
  ],
  [
    "Tenho teclas e espaço, mas não abro fechaduras; meus dedos fazem letras aparecer.",
    "teclado"
  ],
  [
    "Tenho ponteiros e números, mas não costuro nem aponto caminhos; acompanho os minutos.",
    "relogio"
  ],
  [
    "Tenho países desenhados na minha superfície redonda e mostro o planeta inteiro em miniatura.",
    "globo"
  ],
  [
    "Tenho centímetros marcados e ajudo a traçar linhas retas.",
    "regua"
  ],
  [
    "Apago o que foi escrito sem arrancar a folha.",
    "borracha"
  ],
  [
    "Duas lâminas se encontram quando aperto minhas alças e corto papel ou tecido.",
    "tesoura"
  ],
  [
    "Sou pequeno e metálico; junto folhas de papel sem cola.",
    "grampo"
  ],
  [
    "Viajo fechado, levando palavras que não consigo ler.",
    "envelope"
  ],
  [
    "Recebo tinta e devolvo letras impressas em folhas.",
    "impressora"
  ],
  [
    "Tenho uma lente e guardo imagens de instantes que já passaram.",
    "camera"
  ],
  [
    "Faço contas com números e mostro o resultado em um visor.",
    "calculadora"
  ],
  [
    "Aponto direções sem sair do lugar e ajudo a encontrar o norte.",
    "bussola"
  ],
  [
    "Carrego livros e cadernos nas costas de quem vai estudar.",
    "mochila"
  ],
  [
    "Viajo cheia de roupas e, em alguns modelos, deslizo sobre rodinhas.",
    "mala"
  ],
  [
    "Tenho dentes que se encaixam e fecho uma abertura em roupas.",
    "ziper"
  ],
  [
    "Sou pequeno e redondo; seguro duas partes de uma roupa.",
    "botao"
  ],
  [
    "Sou fina e pontuda; atravesso o tecido para ajudar a costurar.",
    "agulha"
  ],
  [
    "Tenho duas rodas e avanço quando alguém gira meus pedais.",
    "bicicleta"
  ],
  [
    "Tenho muitos vagões e caminho sobre trilhos.",
    "trem"
  ],
  [
    "Faço paradas em pontos e levo passageiros pelas ruas da cidade.",
    "onibus"
  ],
  [
    "Corro debaixo da cidade e levo passageiros entre estações subterrâneas.",
    "metro"
  ],
  [
    "Flutuo sobre a água e posso navegar com motor ou com vento.",
    "barco"
  ],
  [
    "Viajo debaixo d’água sem molhar quem está dentro de mim.",
    "submarino"
  ],
  [
    "Voo com hélices que giram sobre minha cabeça.",
    "helicoptero"
  ],
  [
    "Sou lançado ao céu para viajar além da atmosfera terrestre.",
    "foguete"
  ],
  [
    "Subo e desço pessoas entre andares sem ter pernas.",
    "elevador"
  ],
  [
    "Tenho degraus que se movem sozinhos e transporto pessoas entre pisos.",
    "escada rolante"
  ],
  [
    "Tenho três cores e organizo o trânsito sem dizer uma palavra.",
    "semaforo"
  ],
  [
    "Sou pintada no asfalto e mostro onde as pessoas devem atravessar.",
    "faixa de pedestres"
  ],
  [
    "Fico de pé na rua e sustento fios bem acima das casas.",
    "poste"
  ],
  [
    "Mostro regras, avisos e direções usando símbolos à beira da estrada.",
    "placa de transito"
  ],
  [
    "Fico junto ao mar e envio sinais luminosos para orientar embarcações.",
    "farol"
  ],
  [
    "Uno duas margens e permito atravessar um rio sem entrar na água.",
    "ponte"
  ],
  [
    "Sou uma passagem escura por dentro de uma montanha; veículos atravessam meu interior.",
    "tunel"
  ],
  [
    "Sou um caminho comprido por onde carros e outros veículos viajam.",
    "estrada"
  ],
  [
    "Sustento as rodas dos trens e sigo em linhas paralelas pelo chão.",
    "trilho"
  ],
  [
    "Fico nas mãos do motorista e viro o veículo para a esquerda ou para a direita.",
    "volante"
  ],
  [
    "Mostro o que está atrás do veículo sem que o motorista precise virar o corpo.",
    "retrovisor"
  ],
  [
    "Sou redondo, feito de borracha e rolo junto com o veículo.",
    "pneu"
  ],
  [
    "Trabalho escondido e transformo energia em movimento para o veículo.",
    "motor"
  ],
  [
    "Quando sou pressionado, ajudo o veículo a diminuir a velocidade.",
    "freio"
  ],
  [
    "Faço um som forte para avisar que um veículo está chegando.",
    "buzina"
  ],
  [
    "Protejo a cabeça de quem pedala ou pilota.",
    "capacete"
  ],
  [
    "Abro um tecido enorme no céu e ajudo alguém a descer devagar.",
    "paraquedas"
  ],
  [
    "Fico presa ao fundo do mar para impedir que um barco se afaste.",
    "ancora"
  ],
  [
    "Entro na água de um lado e empurro a embarcação pelo outro.",
    "remo"
  ],
  [
    "Sou um pano preso ao barco que captura o vento e ajuda a navegar.",
    "vela"
  ],
  [
    "Fico na parte de trás do barco e ajudo a escolher a direção.",
    "leme"
  ],
  [
    "Tenho uma lâmpada dentro de mim e ilumino quando recebo energia.",
    "lampada"
  ],
  [
    "Fico na parede e, quando alguém me aperta, acendo ou apago algo.",
    "interruptor"
  ],
  [
    "Tenho furos na parede e recebo plugues para levar energia aos aparelhos.",
    "tomada"
  ],
  [
    "Guardo energia para aparelhos e posso ser recarregada.",
    "bateria"
  ],
  [
    "Devolvo energia ao celular quando sou ligado à tomada.",
    "carregador"
  ],
  [
    "Sou pequena e guardo energia para controles, brinquedos e outros aparelhos.",
    "pilha"
  ],
  [
    "Levo luz na mão para mostrar o caminho em lugares escuros.",
    "lanterna"
  ],
  [
    "Faço vento sem sair do lugar, usando pás que giram.",
    "ventilador"
  ],
  [
    "Deixo o ar de um cômodo mais frio quando o calor aperta.",
    "ar condicionado"
  ],
  [
    "Aqueço um ambiente sem precisar acender uma fogueira.",
    "aquecedor"
  ],
  [
    "Controlo a temperatura de um ambiente e aciono o sistema quando necessário.",
    "termostato"
  ],
  [
    "Guardo alimentos em uma temperatura baixa e tenho uma porta que abre muitas vezes ao dia.",
    "geladeira"
  ],
  [
    "Sou um compartimento muito frio onde os alimentos ficam congelados.",
    "congelador"
  ],
  [
    "Giro um prato e aqueço comida rapidamente usando ondas invisíveis.",
    "microondas"
  ],
  [
    "Aqueço alimentos com resistência ou chama e tenho uma porta.",
    "forno"
  ],
  [
    "Tenho bocas que acendem e ajudam a preparar refeições.",
    "fogao"
  ],
  [
    "Misturo frutas e outros ingredientes com lâminas no fundo de um recipiente.",
    "liquidificador"
  ],
  [
    "Bato massas com peças que giram em alta velocidade.",
    "batedeira"
  ],
  [
    "Dou crocância ao pão usando calor por alguns minutos.",
    "torradeira"
  ],
  [
    "Transformo água e pó ou grãos em uma bebida muito apreciada pela manhã.",
    "cafeteira"
  ],
  [
    "Esquento água até ferver e alguns modelos apitam quando termino.",
    "chaleira"
  ],
  [
    "Tenho fundo fundo e alças; preparo alimentos sobre o fogão.",
    "panela"
  ],
  [
    "Tenho fundo raso e cabo comprido; sou muito usada para fritar.",
    "frigideira"
  ],
  [
    "Recebo a comida na mesa, mas nunca provo nada.",
    "prato"
  ],
  [
    "Tenho uma asa e costumo receber bebidas quentes.",
    "xicara"
  ],
  [
    "Sou transparente em muitos modelos e seguro água, suco ou outra bebida.",
    "copo"
  ]
].map(([p, resposta]) => ({ p, r: [resposta] }));

module.exports = { CHARADAS_ADICIONAIS };
