# Tico — Minijogos e torneios (Lote 6)

## Comandos
- `/stop`: três rodadas, letras e categorias animal/fruta/objeto. Vocabulário próprio e limitado, normalização de acentos, palavras únicas valem 10 pontos e palavras repetidas 5. Respostas privadas.
- `/cacapalavras`: grade 9×9 gerada com cinco palavras; indique palavra e coordenadas inicial/final, em qualquer direção válida.
- `/sudoku`: grade 9×9 de solução única, com permutação dos dígitos; jogadas cooperativas por linha, coluna e número.
- `/historiacoletiva`: aventura original em três capítulos com três escolhas; um voto por participante, maioria e desempate explícito. Votos por comando, também no privado; não duplica o pipeline de enquetes nativas.
- `/torneio`: cinco perguntas selecionadas do banco de quiz existente; quatro alternativas criadas pelo gerador central, 10 pontos por acerto. Respostas privadas para não vazar alternativas escolhidas.

Abertura ou consulta: /stop, /caca, /sudoku, /historia, /tq. Os nomes antigos continuam como aliases. /jogo mostra a partida atual; /jogo entrar, iniciar, placar, avançar, sair e cancelar controlam o grupo sem código. Cancelamento exige confirmação vinculada ao código exibido. Jogadas: /stop animal | fruta | objeto (privado), /caca RIO A1 A3, /sudoku B3 4, /historia 2, /tq B (privado). O código e a rodada continuam aceitos no formato anterior; se houver partidas privadas ambíguas, o Tico pede seleção explícita. /jogo status mostra o código. Mensagens atrasadas não podem mudar uma rodada mais recente. No modo interativo, cartões Native Flow reaproveitam a camada de mensagens do Tico. Os botões carregam código e, para respostas e avanço, número da rodada; as permissões são novamente verificadas no serviço. /stop e /tq no privado abrem a rodada inscrita, com alternativas privadas no quiz. /historia permite votar por opção no grupo ou privado; o modo texto permanece disponível. Sudoku com blocos 3×3 e caça-palavras com coordenadas A–I. Nenhuma resposta ou mensagem privada é encaminhada automaticamente ao grupo.
A criação abre lobby de três minutos; começar/cancelar exige organizador ou administrador. Rodadas competitivas avançam automaticamente quando todos responderem ou o prazo terminar; puzzles concluem ao serem resolvidos ou ao vencer o prazo. O comando /jogo avançar permanece como alternativa. O Tico consulta partidas em ciclos de cinco segundos pelo agendador central. Uma transição e seu aviso no grupo são gravados na mesma revisão CAS; o aviso passa por nova verificação de grupo, plano, participação e conexão, e é reservado antes do envio. Em caso de ACK incerto ou interrupção após a reserva, não repete mensagens. Avisos vencidos ou de partidas substituídas são descartados. Sem mensagens automáticas privadas. O limite total permanece 35 minutos. Nenhuma aposta, prêmio em Prata, XP, integração financeira ou alteração ao ranking global.

## Arquitetura
- `tico-community-games-engine.js`: regras específicas, sem dependência de socket ou banco.
- `tico-community-games.js`: ciclo único de partida e placar efêmero; uma vaga persistente por grupo, até 50 participantes, CAS por revisão, dedup por mensagem e aferição de horário/rodada.
- `CommunityGame`: documento separado do ledger econômico JogoRequest e do KV ExtraState porque as partidas exigem expiração e revisão atômica. TTL de um dia após última ação; estado recuperável após reinício, não se guarda chat bruto.
- Reutiliza identidade PN/LID verificada do Lote 5, autorização de grupo e plano da agenda, classificação/nome de exibição e formatador geral. Respostas privadas localizam partida única por aliases verificados ou código explícito e validam participação atual, plano e inscrição antes de gravar. O contexto de código/rodada é fixado durante a tentativa CAS.
- Saída de membro retira pontos/participação; saída do bot elimina a partida; nenhuma mudança a salas de jogos legadas.
- Menu e catálogo central atualizados; Central de Jogos do site apresenta cinco cartões separados dos jogos web, com links filtrados à documentação. Contagem dinâmica obtida do catálogo central.

## Validação
MongoDB isolado, concorrência, aliases, reinício, timeouts, autorização, placar e tabuleiros; navegador a 1440/390/320px, links para catálogo e filtros web anteriores.
Não houve envio de mensagens reais, mudança de saldo, push, deploy ou inicialização do bot.
