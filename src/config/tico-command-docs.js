'use strict';

// Metadados editoriais do catálogo público. Não são usados para executar comandos.
// Colunas: nome[,aliases] ~ argumentos ~ descrição ~ exemplo ~ permissão ~ contexto ~ nota.
// Contexto/permissão da seção são o padrão; cada linha pode especificar uma exceção.
const CATEGORIES = Object.freeze([
  {
    "id": "menus",
    "label": "Menus e navegação",
    "description": "Encontre as áreas do Tico e acesse o painel."
  },
  {
    "id": "tools",
    "label": "Utilidades e perfil",
    "description": "Consultas, texto, perfil e progresso."
  },
  {
    "id": "stickers",
    "label": "Figurinhas",
    "description": "Criação, edição e busca de figurinhas."
  },
  {
    "id": "media",
    "label": "Mídia e efeitos",
    "description": "Efeitos visuais e sonoros, conversão e mídia autorizada."
  },
  {
    "id": "football",
    "label": "Futebol",
    "description": "Competições, classificações e jogos."
  },
  {
    "id": "economy",
    "label": "Economia em Prata",
    "description": "Economia fictícia, fazenda, garimpo e pesca."
  },
  {
    "id": "market",
    "label": "Marketplace",
    "description": "Ofertas e itens exclusivamente virtuais."
  },
  {
    "id": "work",
    "label": "Trabalho fictício",
    "description": "Vagas, empresas, contratos e atividades do jogo."
  },
  {
    "id": "games",
    "label": "Jogos e desafios",
    "description": "Quiz, jogos de palavras e outras brincadeiras."
  },
  {
    "id": "pets",
    "label": "Pets (sistema legado)",
    "description": "Coleção e cuidados dos personagens existentes."
  },
  {
    "id": "creatures",
    "label": "Tico Criaturas",
    "description": "Consultas e ações do sistema de criaturas, conforme habilitação."
  },
  {
    "id": "relationships",
    "label": "Relacionamentos e família",
    "description": "Recursos recreativos e funções de aniversário."
  },
  {
    "id": "medieval",
    "label": "Modo medieval",
    "description": "Aventuras fictícias e inventário do modo de jogo."
  },
  {
    "id": "group",
    "label": "Administração de grupo",
    "description": "Ferramentas do grupo, com permissões verificadas."
  },
  {
    "id": "billing",
    "label": "Planos e assinaturas",
    "description": "Pedidos, renovação, Pix manual e benefícios disponíveis."
  }
]);

const SECTIONS = Object.freeze([
  { category: "menus", context: "both", permission: "everyone", rows: `
menu~~Abre o menu principal do Tico.
menuutil~~Abre o menu de utilidades e perfil.
menufig~~Abre o menu de figurinhas.
menuefeitos~~Abre a lista de efeitos de imagem.
alteradores~~Abre o catálogo de efeitos de áudio e vídeo.
menujogos,brincadeiras~~Abre o menu de atividades e brincadeiras.
menubaixar~~Abre o menu de mídia.
menuadm~~Consulta o menu de administração de grupos.~~~both~O menu não concede permissão para executar ações administrativas.
menuprata,menugold~~Consulta os comandos da economia virtual.
sistemaprata,sistemprata,sistemgold~~Consulta como funciona a economia virtual.
menumarket,menumercado~~Abre o menu do mercado virtual.
menuwork,menuemprego,clt~~Abre a central de empregos fictícios.
menupet~~Abre o menu de pets já existente.
sistempet~~Consulta o funcionamento do sistema de pets.
menumediev,sistemmedieval,comomediev~~Consulta os comandos do modo medieval.
menucasal,menurelacionamento,menurelacionamentos~~Abre o menu de relacionamentos.
menufilho~~Abre o menu de família fictícia.
menuaniversario~~Abre o menu de aniversários.
menuppp~~Consulta as opções do sistema PPP; uso conforme cadastro e regras aplicáveis.~~~conditional
menuvip~~Consulta benefícios e comandos VIP.
meupainel,painel,site,link~~Acessa as orientações do painel do Tico.~~~conditional
menuroubar~~Consulta regras do modo de recursos virtuais do jogo.
menusec~~Consulta o menu de proteção dos recursos virtuais do jogo.
` },
  { category: "tools", context: "both", permission: "everyone", rows: `
ping~~Consulta indicadores de resposta e funcionamento do bot.
cep~<CEP>~Consulta endereço pelo CEP.~01001000
clima~<cidade>~Consulta as condições do tempo.~Cuiabá
calcular~<expressão>~Resolve uma expressão matemática.~25*4
moedas~~Consulta cotações de moedas.
moeda~<valor> <origem> <destino>~Conversão de moedas; sem efetuar transações.~100 USD BRL
tts~<texto>~Gera áudio de voz a partir do texto informado.~Bom dia!
traduzir~<idioma> <texto>~Traduz texto pelo serviço de tradução integrado.~en Good morning
inverter~<texto>~Inverte a ordem dos caracteres.~Tico
gerarnome~~Gera um nickname.
morse,codigomorse~<texto>~Converte texto para código Morse.~SOS
demorse,decodificarmorse~<código>~Decodifica código Morse.~... --- ...
qrcode~<texto ou link>~Gera um QR Code para o conteúdo informado.~Olá, Tico
encurtar~<link>~Encurta um endereço web.~https://example.com
piada~~Exibe uma piada.
fato~~Exibe uma curiosidade.
gimage~<termo>~Pesquisa imagens por termo.~girassol
pinterest~<termo ou link>~Pesquisa imagens ou consulta mídia de um Pin público.~paisagens naturais
pinterest2~<link>~Atalho para consultar mídia de um Pin público.
perfil~~Consulta seu perfil.
bio~[texto]~Consulta ou define a biografia do perfil.~Gosto de aprender.
recuperar,recuperarsenha~~Solicita o código de recuperação da conta.~~~private~Nunca compartilhe o código de recuperação.
resetsenha~~Orienta sobre redefinição de senha.
level,nivel,mylevel,meunivel~~Consulta nível e experiência.~~~group
ranklevel,ranknivel,rankxp,toplevel,topnivel~~Consulta o ranking de níveis.~~~group
atividade,actividade~~Consulta sua atividade pessoal no grupo.~~~group
` },
  { category: "stickers", context: "both", permission: "everyone", rows: `
s,f~~Transforma uma imagem ou vídeo em figurinha.~~~both~Envie a mídia com o comando ou responda à mídia.
roubarfig~~Altera metadados da figurinha respondida.~~~both~Responda a uma figurinha cuja edição seja autorizada.
rename~<texto>~Personaliza o texto nos metadados da figurinha respondida.~Meu pacote
attp~<texto>~Cria uma figurinha de texto animado.~Bom dia!
attp2~<texto>~Cria uma variante de figurinha de texto animado.~Olá
attp3~<texto>~Cria uma figurinha de texto animado colorido.~Tudo bem?
brat~<texto>~Cria uma figurinha de texto no estilo brat.~Olá
figtexto~<texto>~Cria uma figurinha a partir de texto.~Bom dia!
qc~<texto>~Cria uma figurinha de citação.~Que dia lindo!
qc2~<texto>~Cria uma variante de figurinha de citação.~Olá!
emojimix~<emoji+emoji>~Combina dois emojis em uma figurinha.~😀+😎
emoji~<emoji>~Cria uma figurinha de emoji.~😀
figlista~[termo]~Busca figurinhas salvas por nome ou categoria no grupo.~reacao~everyone~group
figenviar~<nome>~Envia uma figurinha do pacote do grupo.~sorriso~everyone~group
figsalvar~<nome> [categoria]~Salva uma figurinha citada no pacote do grupo.~sorriso reacao~group-admin~group
figremover~<nome>~Remove uma figurinha do pacote do grupo.~sorriso~group-admin~group
gif~~Converte um vídeo em GIF.~~~both~Envie ou responda ao vídeo.
desfig,toimg~~Converte figurinha em imagem ou vídeo.
togif~~Transforma figurinha animada em vídeo em loop.
sa~~Cria figurinha sonora.
sa20~~Cria figurinha sonora com opção de duração de 20 segundos.
sa25~~Cria figurinha sonora com opção de duração de 25 segundos.
sahd~~Cria figurinha sonora em alta qualidade.
saudio~~Cria figurinha com áudio conforme o fluxo do comando.
splay~<som>~Pesquisa som para uma figurinha sonora.~~~both~Use mídia cuja utilização seja autorizada.
estourar~~Amplifica o áudio de uma mídia.
fig~<tema>~Busca figurinhas por categoria.~animais
figemoji~~Busca figurinhas de emojis.
figroblox~~Busca figurinhas de Roblox.
figmeme~~Busca figurinhas de memes.
figcoreana~~Busca figurinhas da categoria coreana.
figraiva~~Busca figurinhas da categoria raiva.
figengracada~~Busca figurinhas engraçadas.
figdesenho~~Busca figurinhas de desenho.
pesquisafig~<tema> [quantidade]~Pesquisa e envia figurinhas do tema solicitado.~cachorros 3
` },
  { category: "media", context: "both", permission: "everyone", rows: `
sfundo~~Remove o fundo da imagem.~~~both~Envie ou responda à imagem.
blur~~Aplica desfoque suave.
desfazer~~Aplica desfoque intenso.
nitido~~Aumenta a nitidez da imagem.
pb~~Aplica efeito preto e branco.
pbiphone~~Aplica efeito preto e branco estilo iPhone.
negativo~~Inverte as cores.
sepia~~Aplica tonalidade sépia.
vintage~~Aplica efeito fotográfico antigo.
saturar~~Aumenta a saturação.
brilho~~Aumenta o brilho.
contraste~~Aumenta o contraste.
espelhar,espelho~~Espelha a imagem horizontalmente.
flipv~~Vira a imagem verticalmente.
girar~~Gira a imagem 90 graus.
girar180~~Gira a imagem 180 graus.
girar270~~Gira a imagem 270 graus.
pixelar~~Aplica efeito pixelado.
pixel~~Aplica estética pixel art.
posterizar~~Reduz as cores em blocos.
solarizar~~Aplica efeito de solarização.
cartoon~~Aplica filtro de contornos.
sketch~~Aplica efeito de desenho a lápis.
calor~~Aplica tons quentes.
gelo~~Aplica tons frios.
dourado~~Aplica filtro dourado.
halloween~~Aplica efeito temático de Halloween.
matrix~~Aplica tonalidade verde.
neon~~Aplica efeito de cores neon.
aquarela~~Aplica filtro aquarela.
cinemaimg~~Aplica enquadramento cinemático.
old~~Aplica efeito de foto antiga.
polaroid~~Cria efeito de borda Polaroid.
corecore~~Aplica estética lo-fi.
glitch~~Aplica efeito glitch.
vinheta~~Escurece as bordas da imagem.
radiancia~~Aplica efeito de iluminação suave.
videolento~~Reduz a velocidade do vídeo.
videorapido~~Aumenta a velocidade do vídeo.
videocontrario,reversevideo~~Inverte a reprodução do vídeo.
videosemaudio~~Remove o som de um vídeo.
audiolento~~Reduz a velocidade do áudio.
audiorapido~~Aumenta a velocidade do áudio.
audioreverse~~Inverte o áudio.
grave~~Aplica efeito de voz grave.
graveprofundo~~Aplica efeito grave intenso.
esquilo~~Aplica efeito de voz aguda.
bass~~Aplica efeito de graves no áudio.
normalizaraudio~~Normaliza o volume do áudio.
limparaudio~~Aplica limpeza no áudio.
audiovolume~~Aplica alteração de volume.
reverb~~Aplica reverberação.
vozmenino~~Aplica efeito de voz menino.
vozgrossa~~Aplica efeito de voz grossa.
vozmulher~~Aplica efeito de voz mulher.
vozrobo~~Aplica efeito robótico.
vozalien~~Aplica efeito alienígena.
vozvelho~~Aplica efeito de voz envelhecida.
vozcrianca~~Aplica efeito de voz infantil.
vozdemonio~~Aplica efeito de voz grave temática.
nightcore~~Aplica efeito nightcore.
eco~~Aplica efeito de eco.
caverna~~Aplica efeito sonoro de caverna.
telefone~~Aplica efeito de telefone.
radio~~Aplica efeito de rádio.
megafone~~Aplica efeito de megafone.
underwater~~Aplica efeito de som subaquático.
cortaraudio~<segundos>~Mantém os primeiros segundos do áudio respondido.~30
audio~[link]~Extrai áudio de uma mídia compatível.~~~both~Use somente conteúdo próprio ou autorizado.
tiktok~<link>~Consulta mídia acessível em publicação do TikTok.~~~both~Use somente conteúdo próprio ou autorizado.
save~<link>~Consulta mídia de plataformas compatíveis.~~~both~Use somente conteúdo próprio ou autorizado.
saverec~<link>~Recorta trecho de um vídeo para figurinha.~~~both~Use somente conteúdo próprio ou autorizado.
play,som~<nome>~Pesquisa uma mídia compatível e disponibiliza as opções.~~~both~Use somente conteúdo próprio ou autorizado.
playmp4~~Consulta o vídeo da última pesquisa disponível.
playdoc~~Consulta o áudio da última pesquisa como documento.
letramúsica,letramusica,letramsc~<música/artista>~Consulta informações e prévia de letra quando disponível.~~~both~Use o recurso para conteúdo cujo acesso seja autorizado.
playlist~~Consulta a playlist pessoal do Comunidade quando habilitada.~~conditional~conditional~Disponibilidade condicionada à instância e ao benefício.
` },
  { category: "football", context: "both", permission: "everyone", rows: `
futebol,menufutebol~~Abre o menu de futebol.
brasileirao,brasileirão~[A/B/C/D]~Consulta a classificação do Campeonato Brasileiro.~A
rodada,rodadaatual~[série] [grupo]~Consulta jogos da rodada do Brasileirão.~A
brasileiraojg~~Atalho para jogos do Brasileirão.
campeonato,competicoes,competições~[código]~Consulta campeonatos disponíveis e detalhes.
classificacao,classificação,tabela~<código>~Consulta a classificação da competição.~PL
jogos,partidas~[código] [datas]~Consulta partidas de futebol.
clubes,times~<código>~Consulta os clubes da competição.~PL
artilheiros,goleadores~<código> [n]~Consulta artilheiros da competição.~PL 5
champions,ucl~~Consulta a classificação da Champions League.
championsjg,ucljg~~Consulta jogos da Champions League.
premier,premierleague~~Consulta a classificação da Premier League.
premierjg,premierleaguejg~~Consulta jogos da Premier League.
laliga,espanhola~~Consulta a classificação da La Liga.
laligajg,espanholajg~~Consulta jogos da La Liga.
bundesliga,alema~~Consulta a classificação da Bundesliga.
bundesligajg,alemajg~~Consulta jogos da Bundesliga.
seriea,italiana~~Consulta a classificação da Série A italiana.
serieajg,italianajg~~Consulta jogos da Série A italiana.
ligue1,francesa~~Consulta a classificação da Ligue 1.
ligue1jg,francesajg~~Consulta jogos da Ligue 1.
portuguesa,ligaportuguesa~~Consulta a classificação da liga portuguesa.
portuguesajg,ligaportuguesajg~~Consulta jogos da liga portuguesa.
eredivisie~~Consulta a classificação da Eredivisie.
eredivisiejg~~Consulta jogos da Eredivisie.
mundial,copadomundo~~Consulta a classificação do Mundial.
mundialjg,copadomundojg~~Consulta jogos do Mundial.
` },
  { category: "economy", context: "conditional", permission: "everyone", rows: `
prata,reais,real,gold~~Consulta seu saldo de moeda virtual Prata.
loja~~Consulta as categorias da loja virtual.
lojafood~~Consulta a loja virtual de alimentos.
lojapet~~Consulta a loja virtual de pets.
lojafamilia~~Consulta a loja virtual de família.
lojatec~~Consulta a loja virtual de tecnologia.
lojacasal~~Consulta os itens virtuais para casais.
buy~<item>~Compra um item da loja utilizando Prata.
give~~Consulta a transferência de itens da economia virtual.~~~conditional~Confira o destinatário e a sintaxe oferecida pelo bot.
vender~<item>~Vende um item aceito pela loja virtual.
inventario,inv~~Consulta seu inventário.
pix,transferir~@membro <valor>~Transfere Prata virtual a outro participante.~~~group~Não envolve Pix bancário nem dinheiro real.
extrato~~Consulta o histórico da carteira virtual.
rankprata,rankgold~~Consulta o ranking de Prata.
garimpar,minerar,explorar,pesquisar~~Participa do garimpo virtual.
minerios,minérios,catalogominerios~~Consulta o catálogo de minérios.
emprestimo~<valor>~Consulta opções de crédito exclusivamente no jogo.~1000
divida~~Consulta obrigações da economia virtual.
banco~[valor]~Consulta ou deposita saldo no banco virtual.
historicobanco~~Consulta o histórico do banco virtual.
resgatar~~Retira saldo do banco virtual.
missao,missoes~[id]~Consulta tarefas diárias e resgata recompensas.
fazenda~~Consulta os canteiros da fazenda virtual.
invfazenda~~Consulta as culturas dos canteiros.
lojasementes~~Consulta sementes e tempos de cultivo.
plantar~<cultura> [quantidade]~Planta uma cultura na fazenda virtual.~milho 2
colher~~Recolhe culturas prontas.
pescar,pesca~~Participa do sistema virtual de pesca.
varas,lojavara,varapesca~~Consulta varas de pesca.
iscas,lojaisca,isca~~Consulta iscas.
buypesca~<item>~Compra um item virtual de pesca.
inventariopesca,invpesca,minhapesca~~Consulta o inventário de pesca.
sellpesca~<item>~Vende peixes e achados aceitos pelo jogo.
givepesca~~Consulta a transferência de itens de pesca.
rankingpesca~~Consulta o ranking de pesca.
statspesca~~Consulta estatísticas da pesca.
` },
  { category: "market", context: "conditional", permission: "everyone", rows: `
avenda~[página]~Navega pelas ofertas do marketplace virtual.~1
buscaroferta,buscaoferta~<item>~Procura um item anunciado.~madeira
ofertar~<item> <preço> <quantidade>~Anuncia um item virtual para venda.
minhasofertas,mesofertas~~Consulta seus anúncios.
cancelaroferta,canceloferta~<item>~Cancela um anúncio seu.
buyoferta~<vendedor> <item> <quantidade>~Compra uma oferta virtual.
historicomarket,mercadohistorico~~Consulta o histórico de transações do marketplace.
` },
  { category: "work", context: "conditional", permission: "conditional", rows: `
empresa~[ação]~Consulta ou administra empresas fictícias do jogo.
empregos~~Consulta vagas de emprego fictícias.
procuraremprego,buscaemprego~~Procura vagas fictícias.
candidatar~<código da vaga>~Envia candidatura para uma vaga do jogo.
vaga~[ação]~Consulta ou administra uma vaga fictícia.
proporvaga~~Propõe uma vaga fictícia conforme permissões.
vagas~~Consulta vagas do jogo.
cargos~~Consulta cargos disponíveis.
propostas~~Consulta propostas de trabalho virtuais.
aceitarproposta~~Aceita uma proposta fictícia recebida.
recusarproposta~~Recusa uma proposta fictícia recebida.
demitirfuncionario~@membro~Encerra vínculo fictício de empregado autorizado.
ferias~[ação]~Consulta ou solicita férias do personagem.~pedir 2
ben,beneficios~~Consulta benefícios do emprego virtual.
folha,holerite~~Consulta a folha do emprego virtual.
work,trabalhar~~Realiza atividade de trabalho no jogo.
contrato,emprego,meuemprego~~Consulta o vínculo de emprego fictício.
demissao,demitir,pedirdemissao~~Consulta ou solicita desligamento do emprego virtual.
bolsa~[solicitar/status]~Consulta ou solicita benefício virtual.~status
` },
  { category: "games", context: "conditional", permission: "everyone", rows: `
quiz~~Inicia uma pergunta de tema aleatório.
quizhelp~~Consulta as regras do quiz.
quizfut,quizfutebol~~Inicia quiz de futebol.
quizgeo~~Inicia quiz de geografia.
quizhis~~Inicia quiz de história.
quizmat~~Inicia quiz de matemática.
quizctec~~Inicia quiz de ciências e tecnologia.
quizbsq~~Inicia quiz de basquete.
quizanime~~Inicia quiz de anime.
quiztiktok~~Inicia quiz de tendências e memes.
quizmoda~~Inicia quiz de moda.
pontos~~Consulta seus pontos de jogos.
rankjogos~~Consulta os dez primeiros do ciclo diário de quiz do grupo.~~~group
anagrama~~Inicia jogo de anagramas.
ppt~~Inicia pedra, papel e tesoura.
forca~[ajuda/dica/status/parar]~Inicia ou consulta o jogo da forca.~ajuda
letra~<letra>~Envia uma letra na partida da forca.~a
chutar~<palavra>~Tenta resolver a palavra da forca.~abacaxi
adivinha~~Inicia um desafio de adivinhação.
palpite~<número>~Envia palpite em uma partida ativa.~42
contas~~Inicia desafio de cálculo.
resp~<resposta>~Responde a um desafio em andamento.
charada,charadas~~Inicia desafio de charadas.
termo~~Inicia o jogo de palavras Termo.
tentar~<palavra>~Envia tentativa de palavra.~terra
velha~~Inicia jogo da velha.
jogar~<1-9>~Escolhe posição em partida de jogo da velha.~5
batata~~Inicia a brincadeira da batata quente.
passar~@membro~Passa a batata quente na partida.
duelo~~Inicia uma brincadeira de desafio.
dado~[lados]~Sorteia o resultado de um dado.~6
rolar~<mínimo> <máximo>~Sorteia um número dentro de um intervalo.~1 20
sorte~~Exibe uma previsão de sorte.
animal~~Sorteia um animal da brincadeira.
memoria~~Inicia desafio de memória.
superpoder~~Sorteia um superpoder fictício.
vilao~~Sorteia personagem vilão fictício.
heroi~~Sorteia personagem herói fictício.
previsao~~Exibe previsão recreativa.
detetive~~Inicia brincadeira de detetive.
dilema~~Exibe um dilema recreativo.
palavra~~Exibe uma palavra da brincadeira.
numero~[facil/normal/dificil ou palpite]~Inicia desafio de número ou envia um palpite.~facil
mimica~~Inicia brincadeira de mímica.
baterfalta,falta~~Participa de uma brincadeira de cobrança de falta.
moeda~~Sorteia cara ou coroa na brincadeira.
` },
  { category: "pets", context: "conditional", permission: "conditional", rows: `
capturapet,capturar~[esfera]~Tenta capturar um personagem do sistema legado de pets.
colecaopet,pets~~Consulta sua coleção de pets.
catalogopet,personagens~~Consulta o catálogo de personagens.
verpet~<número>~Abre a ficha de um personagem.~1
buscarpet~<nome>~Pesquisa um personagem na coleção.
ativarpet,petselecionar~<número>~Escolhe seu personagem ativo.~1
renomearpet,nomearpet~<nome>~Altera o nome do personagem.~Sol
enviartreino~<número>~Inicia treinamento de personagem.~1
treinoativo~~Consulta o treinamento ativo.
resgatartreino~~Recolhe a experiência do treinamento pronto.
treinar~~Realiza um treino rápido do pet.
passear~~Passeia com o personagem.
desafiapet,duelopet~~Desafia outro personagem.
corridapet~~Participa de uma corrida de personagens.
rankpet,petrank~~Consulta o ranking de pets no grupo.
statuspet~~Consulta os atributos do personagem ativo.
equiparpet~<item>~Equipa um acessório no pet.
desequiparpet~<item>~Retira um acessório do pet.
abrigo,shelter~[ação]~Consulta ou usa o abrigo temporário do personagem.
alimentar,alimentarpet~~Alimenta o personagem.
brincar~~Brinca com o personagem.
curar,curarpet~~Cuida da saúde do personagem.
banhar~~Dá banho no personagem.
vacinar~~Cuida da vacinação do personagem.
pet~status~Consulta a configuração do sistema de pets no grupo.~status~conditional~group
pet~<on/off/spawn>~Administra a ativação ou o aparecimento de pets no grupo.~on~group-admin~group~O sistema pode estar desativado.
` },
  { category: "creatures", context: "conditional", permission: "conditional", rows: `
bestiario,dex~~Consulta o bestiário do universo Tico Criaturas.
criaturas~~Consulta sua coleção de criaturas.
criatura,ver~<identificador>~Consulta detalhes de uma criatura.
terralume,encontro~~Consulta informações sobre um encontro.
sintonizar~~Interage com um encontro do sistema de criaturas.
expedicao~~Cria expedição quando o grupo e a permissão permitem.~~group-admin~group
treinocriatura~~Consulta ou inicia treinamento de criatura.
resgatartreinocriatura~~Resgata treinamento de criatura concluído.
distribuirpontoscriatura,atributos~~Consulta ou distribui atributos da criatura.
progressocriatura,progresso~~Consulta a progressão da criatura.
treino~~Consulta o treino do sistema de criaturas.
equipe~~Consulta ou configura a equipe de criaturas.
companheiro~~Consulta ou seleciona companheiro.
tecnicas~~Consulta técnicas do sistema de criaturas.
desafiocriatura~~Inicia desafio de criatura quando habilitado.
aceitarbatalha~~Aceita batalha de criatura pendente.
recusarbatalha~~Recusa batalha de criatura pendente.
batalha~~Consulta batalha de criatura.
tecnica~~Seleciona técnica em batalha quando disponível.
guardar~~Consulta ação de guardar criatura.
trocarcriatura~~Consulta troca de criatura em batalha.
desistirbatalha~~Encerra participação em batalha.
historicojogos~~Consulta histórico de jogos de criaturas.
` },
  { category: "relationships", context: "conditional", permission: "conditional", rows: `
namorar~@membro~Inicia um pedido de namoro no sistema fictício.
casar~@membro~Inicia um pedido de casamento no sistema fictício.
euaceito~~Aceita um pedido de relacionamento recebido.
eurecuso~~Recusa um pedido de relacionamento recebido.
cancelarpedido~~Cancela seu pedido pendente.
terminar~~Encerra relacionamento fictício.
flores~~Oferece flores no sistema de casal.
doces~~Oferece doces virtuais.
carta~~Oferece carta no sistema de casal.
mimo~~Oferece mimo virtual.
beijo~~Interação recreativa do sistema de casal.
anel~~Oferece anel virtual.
abraco,abraço~~Interação recreativa de abraço.
presente~~Envia um presente virtual ou consulta evento disponível.
jantar~~Realiza atividade de jantar fictício.
cinema,cinematel~~Realiza atividade de cinema fictício.
viajar~~Realiza viagem fictícia do casal.
serenata~~Interação recreativa de serenata.
declarar~~Interação recreativa de declaração.
surpresa~~Consulta interação surpresa do casal.
status~~Consulta o estado do relacionamento fictício.
meupar~~Consulta a pessoa vinculada no relacionamento fictício.
aniversariocasal,aniversario_casal~~Consulta aniversário do casal.
rankcasais~~Consulta ranking de casais.
duelodecasais~~Participa de um duelo recreativo entre casais.
adotarfilho~[nome]~Administra adoção de criança fictícia no jogo.
familia,família~~Consulta responsáveis e filhos fictícios.
filho~~Consulta detalhes de filhos fictícios.
alimentarfilho~~Cuida da alimentação virtual do filho.
dormirfilho~~Cuida do descanso virtual do filho.
carinhofilho~~Interage com o personagem fictício.
brincarfilho~~Brinca com o personagem fictício.
remediofil~<nome>~Cuida do filho fictício doente.
renomearfilho~~Renomeia personagem fictício.
reganiversario~<DD/MM/AAAA>~Registra seu aniversário.~01/01/2000
excluiraniversario~~Exclui o registro de seu aniversário.
meuaniversario~~Consulta o próprio aniversário registrado.
listaniversarios~~Consulta aniversários disponíveis no grupo.
sistemaniversario~~Consulta ou administra o sistema de aniversários.
` },
  { category: "medieval", context: "conditional", permission: "conditional", rows: `
ficha~~Consulta ou cria ficha medieval do jogo.
missaomed~~Realiza missão medieval fictícia.
recargamana~~Recupera HP e mana.
rankmedieval~~Consulta ranking de guerreiros.
historico~~Consulta últimas batalhas fictícias.
atacar~~Realiza ação de combate fictício.
magia~~Usa uma magia fictícia.
saquear~~Realiza ação de saque fictícia.
lojamedieval,lojamed~~Consulta loja medieval virtual.
comprar~<item>~Compra item virtual do modo medieval.
equipar~<item>~Equipa item virtual do modo medieval.
desequipar~<item>~Retira item virtual do modo medieval.
usarpocao~<nome>~Usa poção virtual.
invmed~~Consulta o inventário medieval.
sellmed~<item>~Vende item virtual medieval.
givemed~~Consulta transferência de itens medievais.
medieval~<on/off>~Configura o modo medieval no grupo.~on~group-admin~group
republica~<on/off>~Configura o modo República no grupo.~on~group-admin~group
` },
  { category: "group", context: "group", permission: "conditional", rows: `
listamembros~~Consulta os membros do grupo.
listaadm~~Consulta administradores do grupo.
tempo~[membro]~Consulta informações de atividade ou permanência conforme o grupo.
promover~@membro~Promove participante a administrador do WhatsApp.~~group-admin
rebaixar~@membro~Remove o cargo de administrador do WhatsApp.~~group-admin
ban~@membro~Remove um participante conforme as permissões do grupo.~~group-moderator
mute~@membro~Silencia um participante conforme as permissões.~~group-moderator
desmute~@membro~Retira o silenciamento de participante.~~group-moderator
mutados~~Consulta participantes silenciados.~~group-moderator
promovermoderador~@membro~Concede o cargo de moderador do Tico.~~group-admin
rebaixarmoderador~@membro~Retira o cargo de moderador do Tico.~~group-admin
moderadores~~Consulta os moderadores do Tico.
aceitar~[quantidade]~Administra pedidos de entrada no grupo.~1~group-admin
recusar~[quantidade]~Recusa pedidos de entrada no grupo.~1~group-admin
reportar~@membro~Registra advertência de moderação.~~group-moderator
adv,advertencia~~Consulta advertências.
rmreporte~@membro~Retira advertência conforme permissões.~~group-moderator
limparwarns,clearwarns~[membro]~Limpa advertências conforme as permissões.~~group-admin
delete,d~~Apaga a mensagem respondida se autorizado.~~group-moderator
rmfig~~Bloqueia figurinha respondida.~~group-moderator
permfig~[código]~Desbloqueia figurinha por resposta ou código.~~group-moderator
figbanidas~~Consulta bloqueios de figurinhas.~~group-moderator
fig~<on/off>~Ativa ou desativa fiscalização de figurinhas.~on~group-moderator
figadv~~Configura advertências por figurinha bloqueada.~~group-moderator
figban~~Configura banimento por figurinha bloqueada.~~group-moderator
grupoinfo,grupinfo~~Consulta informações do grupo.
idgrupo~~Consulta o identificador do grupo.
regras,regrasgrupo~~Consulta regras do grupo.
setregras~<texto>~Define regras do grupo.~Respeite os participantes.~group-admin
linkgrupo,linkgp~~Consulta o link do grupo conforme permissões.
fotogp,setfotogp~~Consulta ou configura a foto do grupo.~~conditional
filtros~~Consulta filtros disponíveis.~~group-moderator
bot~<on/off>~Ativa ou desativa o bot no grupo.~on~group-admin
prefixo~[novo prefixo]~Consulta ou configura o prefixo do grupo.~~conditional
fechar~[HH:MM]~Fecha o grupo ou programa o fechamento.~22:00~group-admin
abrir~[HH:MM]~Abre o grupo ou programa a abertura.~08:00~group-admin
horarios~~Consulta horários programados.
limparhorarios~~Remove os horários programados.~~group-admin
autofechar~<on/off>~Configura abertura e fechamento programados.~on~group-admin
antilink~[on/off]~Consulta ou configura proteção contra links.~on~conditional
antilinkgp~[on/off]~Consulta ou configura proteção contra links de grupos.~on~conditional
antidelete~[on/off]~Consulta ou configura detecção de mensagens apagadas.~on~conditional
antiedit~[on/off]~Consulta ou configura detecção de alterações de mensagens.~on~conditional
gatilho~<ação>~Consulta ou administra respostas configuradas.~lista~conditional
antipalavra~[ação]~Consulta ou configura filtro de palavras.~lista~conditional
antivideo~[on/off]~Consulta ou configura filtro de vídeos.~~conditional
antiimg~[on/off]~Consulta ou configura filtro de imagens.~~conditional
antiaudio~[on/off]~Consulta ou configura filtro de áudios.~~conditional
antidoc~[on/off]~Consulta ou configura filtro de documentos.~~conditional
anticontato~[on/off]~Consulta ou configura filtro de contatos.~~conditional
antisticker~[on/off]~Consulta ou configura filtro de figurinhas.~~conditional
antiloc~[on/off]~Consulta ou configura filtro de localização.~~conditional
anticatalogo~[on/off]~Consulta ou configura filtro de catálogos.~~conditional
antistatus~[on/off]~Consulta ou configura filtro de status.~~conditional
permlink~<domínio>~Autoriza um domínio no filtro de links.~example.com~group-admin
rmpermlink~<domínio>~Remove um domínio autorizado.~example.com~group-admin
listlinkbranco~~Consulta domínios autorizados.
autosticker~<on/off>~Configura criação automática de figurinhas.~on~group-admin
slowmode~<segundos>~Configura intervalo entre mensagens.~10~group-admin
antiflood~<quantidade>/<segundos>~Configura proteção contra mensagens repetidas.~5/10~group-admin
atividade~<semanal/on/off>~Consulta ou administra a atividade semanal do grupo.~semanal~conditional
rankativo~~Consulta ranking de atividade.
atvverificar,atverificar~~Verifica atividade semanal conforme permissões.~~group-admin
atvmeta~<quantidade>~Configura a meta semanal.~100~group-admin
atvpendente~~Consulta decisões pendentes de atividade.~~group-admin
remover~<número>~Decide remover um membro em análise de atividade.~~group-admin
manter~<número>~Decide manter um membro em análise de atividade.~~group-admin
bv,boasvindas~[on/off/status]~Consulta ou configura boas-vindas com foto.~status~conditional
bvtexto,boasvindastexto~[on/off/status]~Consulta ou configura boas-vindas em texto.~status~conditional
legendabv,legendaboasvindas~<texto>~Define legenda da mensagem de boas-vindas.~Seja bem-vindo!~group-admin
legendabvtexto~<texto>~Configura o texto de boas-vindas.~Seja bem-vindo!~group-admin
fundobv,fundoboasvindas~~Configura o fundo das boas-vindas.~~group-admin
bvpadrao~~Restaura as boas-vindas padrão.~~group-admin
fixargrupo~[ver]~Consulta ou administra mensagens fixadas do grupo.~ver~conditional
fixarinfo,ajudafixar~~Consulta ajuda de fixação de mensagens.
fixar~~Fixa mensagem segundo as permissões do grupo.~~conditional
desfixar~~Desfixa mensagem segundo as permissões do grupo.~~conditional
pinned,mensagemfixada~~Consulta mensagens fixadas.
todos~<mensagem>~Envia uma mensagem de comunicação coletiva no grupo.~~conditional
adms,marcaradms,chamaradms~[motivo]~Chama administradores do grupo.
avisar~<texto>~Envia aviso ao grupo.~~group-admin
enquete~<pergunta|opção1|opção2>~Cria enquete no grupo.~Qual cor? | Azul | Verde~conditional
sorteio~[nome]~Realiza sorteio entre participantes.~~conditional
level~<on/off>~Ativa ou desativa o sistema de XP e níveis do grupo.~on~group-admin
` },
  { category: "billing", context: "private", permission: "conditional", rows: `
planos~~Consulta planos e preços atuais do Tico.~~everyone~both
pagamento~<basico/vip/comunidade> [período]~Gera pedido de contratação conforme as regras do plano.~basico 3m~~private~Não confirma nem efetua Pix automaticamente.
paguei~<código do pedido>~Informa que o Pix foi realizado, para conferência manual.~~~private~Use apenas após fazer o pagamento correspondente. Não envie códigos de recuperação.
renovar~[duração] [ID da assinatura]~Solicita renovação de assinatura vinculada ao titular.~2m~~~Se houver várias assinaturas, informe também o ID da assinatura desejada.
statuspagamento~[código]~Consulta a situação dos seus pedidos.
minhamensalidade~~Consulta suas assinaturas.
cancelarpagamento~<código do pedido>~Cancela pedido que ainda aguarda pagamento.
transferirgrupo~<link do novo grupo>~Solicita transferência de assinatura conforme as condições.~~~private~O benefício semanal Comunidade segue as regras da instância dedicada.
suporte~<descrição>~Abre um chamado gratuito no privado.~Preciso de ajuda com meu perfil.~everyone
bug~<descrição>~Relata um erro do site ou bot.~O menu não abre.~everyone
sugerir,sugestao~<descrição>~Envia uma sugestão de melhoria.~Adicionar busca por data.~everyone
avaliar,avaliacao~<1–5> [comentário]~Avalia o serviço do Tico.~5 Gostei do atendimento.~everyone
meuschamados~[página]~Lista seus protocolos.~1~everyone
chamado,protocolo~<protocolo>~Consulta o histórico de um chamado próprio.~VIP-1A2B3C4D~everyone
responderchamado~<protocolo> <mensagem>~Complementa um chamado próprio em andamento.~VIP-1A2B3C4D O erro continua.~everyone
privacidade~<direito> [descrição]~Registra uma solicitação de privacidade gratuitamente no privado.~acesso~everyone~private~Nunca envie senhas ou documentos; exclusão é solicitada, não executada automaticamente.
suportevip~<mensagem>~Abre chamado prioritário para o titular VIP elegível.~Preciso de ajuda para configurar.
backupvip~~Cria cópia das configurações do grupo VIP elegível.~~group-admin~group~Requer benefício VIP e permissão.
restaurarvip~~Restaura configuração salva no grupo VIP elegível.~~group-admin~group~Requer benefício VIP e permissão.
comunidade~~Consulta seu plano VIP Comunidade.
comgrupos~[ID]~Consulta os grupos vinculados à sua comunidade.
comadd~<ID>~Solicita adicionar grupo à comunidade conforme as condições.~~conditional~group
comrem~<ID> <grupo>~Solicita retirar grupo vinculado à comunidade.
comlimites~~Consulta limites do plano Comunidade.
compainel~~Consulta informações da central Comunidade.
comstatus~~Consulta situação da comunidade.
comsuporte~~Consulta orientações de suporte Comunidade.
botconfig~~Consulta configuração da instância dedicada.
botnome~<nome>~Configura o nome da instância dedicada.
botfoto~~Configura a foto da instância dedicada; envie ou responda a uma imagem.
msgadd~<horário> <mensagem>~Programa mensagens quando o benefício Comunidade estiver disponível.~08:00 Bom dia!
msglista~~Consulta mensagens programadas.
msgver~<ID da mensagem>~Consulta mensagem programada.
msgedit~<ID> <horário> <mensagem>~Edita uma mensagem programada.
msgpausa~<ID>~Pausa uma mensagem programada.
msgretoma~<ID>~Retoma uma mensagem programada.
msgcancel~<ID>~Cancela uma mensagem programada.
` },
]);

module.exports = { CATEGORIES, SECTIONS };
