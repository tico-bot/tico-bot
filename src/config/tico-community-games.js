'use strict';
// Original bounded vocabulary; accent-insensitive, exact dictionary validation.
// Stop is a curated challenge, not a judge of arbitrary Portuguese vocabulary.
const STOP_WORDS = Object.freeze({
 A: [['abelha','anta','arara','avestruz'],['abacate','abacaxi','ameixa','acerola'],['agulha','anel','armario','agenda']],
 B: [['baleia','bode','burro','bisonte'],['banana','bergamota','bacuri','butia'],['bola','banco','bolsa','balde']],
 C: [['cachorro','cavalo','coelho','cabra'],['caju','coco','caqui','cereja'],['caderno','cadeira','caneca','chave']],
 M: [['macaco','morcego','mariposa','mula'],['manga','maca','melancia','mamao'],['mesa','mochila','martelo','mala']],
 P: [['pato','papagaio','pinguim','porco'],['pera','pessego','pitanga','pinha'],['panela','pente','piano','prato']],
 T: [['tigre','tatu','tartaruga','tucano'],['tangerina','tamarindo','toranja','tucuma'],['tesoura','tapete','talher','toalha']],
});
const WORD_SETS = [
 ['FLORESTA','RIO','TRILHA','PEDRA','NUVEM'],
 ['PLANETA','ESTRELA','LUA','COMETA','ORBITA'],
 ['LIVRO','LAPIS','PAPEL','ESCOLA','CADERNO'],
 ['CORAL','BALEIA','PRAIA','ONDA','AREIA'],
];
const STORY = [
 {scene:'Uma biblioteca antiga guarda um mapa misterioso. Por onde começar?',options:['Examinar o mapa','Conversar com a bibliotecária','Procurar pistas nas estantes'],outcomes:['O mapa aponta para uma passagem secreta.','A bibliotecária revela uma antiga lenda.','As estantes revelam uma chave dourada.']},
 {scene:'Uma porta se abre para um jardim escondido. O grupo encontra três caminhos.',options:['Seguir a trilha de pedras','Atravessar a ponte','Observar o jardim'],outcomes:['A trilha leva a uma fonte luminosa.','A ponte revela uma inscrição antiga.','Um pássaro deixa cair um bilhete.']},
 {scene:'Chegou a hora de decidir o destino da descoberta.',options:['Criar um museu comunitário','Replantar o jardim','Escrever um livro sobre a aventura'],outcomes:['A comunidade inaugura um museu e compartilha a descoberta.','O jardim renasce e vira um lugar de encontro.','O livro preserva a história para as próximas gerações.']},
];
const GAMES = Object.freeze({
 stop:{title:'Stop',rounds:3,seconds:90},
 cacapalavras:{title:'Caça-palavras',rounds:1,seconds:600},
 sudoku:{title:'Sudoku',rounds:1,seconds:900},
 historia:{title:'História coletiva',rounds:3,seconds:60},
 torneio:{title:'Torneio de quiz',rounds:5,seconds:60},
});
const PRIMARY_COMMANDS=Object.freeze({stop:'stop',cacapalavras:'caca',sudoku:'sudoku',historia:'historia',torneio:'tq'});
const COMMAND_GAMES=Object.freeze({stop:'stop',caca:'cacapalavras',cacapalavras:'cacapalavras',sudoku:'sudoku',historia:'historia',historiacoletiva:'historia',tq:'torneio',torneio:'torneio',jogo:'hub'});
module.exports={STOP_WORDS,WORD_SETS,STORY,GAMES,COMMAND_GAMES,PRIMARY_COMMANDS};
