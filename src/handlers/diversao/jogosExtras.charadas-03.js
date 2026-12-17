'use strict';

const CHARADAS_ADICIONAIS = [
  [
    "Tenho lâminas fortes e corto galhos de plantas.",
    "tesoura de poda"
  ],
  [
    "Tenho dentes de metal e junto folhas secas no jardim.",
    "ancinho"
  ],
  [
    "Entro na terra para cavar e mover areia ou pedras.",
    "pa"
  ],
  [
    "Bato em objetos para fixá-los ou ajustar peças.",
    "martelo"
  ],
  [
    "Sou pequeno e pontudo; entro na madeira quando sou golpeado.",
    "prego"
  ],
  [
    "Tenho rosca e prendo duas peças quando sou girado.",
    "parafuso"
  ],
  [
    "Tenho ponta reta ou cruzada e giro para apertar parafusos.",
    "chave de fenda"
  ],
  [
    "Aperto, seguro ou corto objetos com duas alças articuladas.",
    "alicate"
  ],
  [
    "Tenho dentes grandes e corto madeira com movimentos de ida e volta.",
    "serrote"
  ],
  [
    "Giro uma broca para abrir furos em madeira ou parede.",
    "furadeira"
  ],
  [
    "Tenho uma fita que se estica e marca centímetros.",
    "trena"
  ],
  [
    "Mostro se uma superfície está reta na horizontal.",
    "nivel"
  ],
  [
    "Subo pessoas e objetos até lugares altos usando degraus fixos.",
    "escada"
  ],
  [
    "Tenho pelos na ponta e espalho tinta sobre superfícies.",
    "pincel"
  ],
  [
    "Giro com um cabo e espalho tinta nas paredes.",
    "rolo de pintura"
  ],
  [
    "Dou cor a paredes, telas e objetos quando sou aplicada.",
    "tinta"
  ],
  [
    "Esfrego superfícies para deixá-las lisas.",
    "lixa"
  ],
  [
    "Sou uma tira que cola papéis ou embalagens.",
    "fita adesiva"
  ],
  [
    "Uno objetos quando fico entre eles e seco.",
    "cola"
  ],
  [
    "Pressiono um gatilho e prendo folhas com pequenos grampos.",
    "grampeador"
  ],
  [
    "Sou pequeno e de metal; seguro papéis sem perfurá-los.",
    "clipe"
  ],
  [
    "Destaco palavras importantes usando cores fortes.",
    "marcador"
  ],
  [
    "Tenho tinta e uma ponta; escrevo sem precisar de grafite.",
    "caneta"
  ],
  [
    "Tenho grafite fino que avança quando alguém aperta minha ponta.",
    "lapiseira"
  ],
  [
    "Aponto lápis e recolho a madeira que sai dele.",
    "apontador"
  ],
  [
    "Escrevo no quadro e posso ser apagado com um pano.",
    "giz"
  ],
  [
    "Recebo anotações e posso ser apagado a seco.",
    "quadro branco"
  ],
  [
    "Explico significados de palavras geralmente em ordem alfabética.",
    "dicionario"
  ],
  [
    "Trago notícias impressas e costumo ser lido pela manhã.",
    "jornal"
  ],
  [
    "Tenho páginas coloridas e matérias sobre muitos assuntos.",
    "revista"
  ],
  [
    "Mostro dias, meses e anos organizados em quadrinhos.",
    "calendario"
  ],
  [
    "Organizo compromissos e lembretes em páginas datadas.",
    "agenda"
  ],
  [
    "Mostro lugares e caminhos usando desenhos, linhas e nomes.",
    "mapa"
  ],
  [
    "Congelo um momento em imagem sem precisar desenhá-lo.",
    "fotografia"
  ],
  [
    "Guardo várias fotos em páginas que podem ser folheadas.",
    "album"
  ],
  [
    "Viajo colado em um canto de carta e ajudo a pagar o envio.",
    "selo"
  ],
  [
    "Marco documentos com uma imagem ou texto pressionado na tinta.",
    "carimbo"
  ],
  [
    "Levo palavras de uma pessoa para outra e posso chegar pelo correio.",
    "carta"
  ],
  [
    "Sou formado por listras que leitores de caixa conseguem reconhecer.",
    "codigo de barras"
  ],
  [
    "Sou uma sequência secreta que confirma a identidade de alguém.",
    "senha"
  ],
  [
    "Toco de longe e levo a voz por fios ou ondas.",
    "telefone"
  ],
  [
    "Caibo no bolso, tiro fotos, envio mensagens e acesso à internet.",
    "celular"
  ],
  [
    "Tenho dois pequenos alto-falantes que ficam perto dos ouvidos.",
    "fone de ouvido"
  ],
  [
    "Recebo a voz e a transformo em sinal para ser transmitido.",
    "microfone"
  ],
  [
    "Transformo sinais elétricos em som que todos podem escutar.",
    "alto falante"
  ],
  [
    "Trago vozes e músicas pelo ar, mesmo sem mostrar imagens.",
    "radio"
  ],
  [
    "Mostro imagens em movimento e sons dentro de uma tela.",
    "televisao"
  ],
  [
    "Mudo canais e volume sem que alguém precise levantar do sofá.",
    "controle remoto"
  ],
  [
    "Capto sinais que chegam pelo ar e os envio ao aparelho.",
    "antena"
  ],
  [
    "Viajo muito acima da Terra e ajudo na comunicação e localização.",
    "satelite"
  ],
  [
    "Distribuo internet sem fio dentro de uma casa ou escritório.",
    "roteador"
  ],
  [
    "Conecto uma rede à internet e ajuda a levar dados até sua casa.",
    "modem"
  ],
  [
    "Sou pequeno, guardo arquivos e entro em uma porta USB.",
    "pendrive"
  ],
  [
    "Guardo muitos arquivos fora do computador e caibo na mão.",
    "hd externo"
  ],
  [
    "Guardei arquivos em um quadrado fino muito usado em computadores antigos.",
    "disquete"
  ],
  [
    "Sou um disco que guarda músicas ou arquivos lidos por laser.",
    "cd"
  ],
  [
    "Pareço um CD, mas posso guardar filmes e mais dados.",
    "dvd"
  ],
  [
    "Tenho controles e jogos; faço personagens se moverem na tela.",
    "videogame"
  ],
  [
    "Tenho botões e direcionais que controlam personagens nos jogos.",
    "joystick"
  ],
  [
    "Aponto e clico sobre a tela usando uma mão.",
    "mouse"
  ],
  [
    "Exibo o que o computador está fazendo em uma superfície luminosa.",
    "monitor"
  ],
  [
    "Construo objetos camada por camada usando filamento ou resina.",
    "impressora 3d"
  ],
  [
    "Projeto imagens grandes em uma parede ou tela.",
    "projetor"
  ],
  [
    "Transformo páginas de papel em arquivos que podem ser vistos no computador.",
    "scanner"
  ],
  [
    "Voo sem piloto a bordo e posso ser controlado à distância.",
    "drone"
  ],
  [
    "Acordo você com um som na hora programada.",
    "despertador"
  ],
  [
    "Marco quanto tempo passou desde que alguém apertou meu botão.",
    "cronometro"
  ],
  [
    "Tenho areia que cai de um lado para o outro e meço um intervalo.",
    "ampulheta"
  ],
  [
    "Apareço no céu de dia e forneço luz e calor ao planeta.",
    "sol"
  ],
  [
    "Ilumino a noite e mudo de aparência ao longo do mês.",
    "lua"
  ],
  [
    "Brilho no céu noturno, mas pareço pequeno porque estou muito longe.",
    "estrela"
  ],
  [
    "Giro ao redor de uma estrela e não produzo luz própria.",
    "planeta"
  ],
  [
    "Sou um viajante gelado que pode ganhar uma cauda quando me aproximo do Sol.",
    "cometa"
  ],
  [
    "Entro na atmosfera e posso deixar um risco luminoso no céu.",
    "meteoro"
  ],
  [
    "Faço o céu escurecer quando um astro cobre outro.",
    "eclipse"
  ]
].map(([p, resposta]) => ({ p, r: [resposta] }));

module.exports = { CHARADAS_ADICIONAIS };
