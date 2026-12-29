# Tico — Minijogos e torneios (Lote 6)

## Comandos
- `/stop`: três rodadas, letras e categorias animal/fruta/objeto. Vocabulário próprio e limitado, normalização de acentos, palavras únicas valem 10 pontos e palavras repetidas 5. Respostas privadas.
- `/cacapalavras`: grade 9×9 gerada com cinco palavras; indique palavra e coordenadas inicial/final, em qualquer direção válida.
- `/sudoku`: grade 9×9 de solução única, com permutação dos dígitos; jogadas cooperativas por linha, coluna e número.
- `/historiacoletiva`: aventura original em três capítulos com três escolhas; um voto por participante, maioria e desempate explícito. Votos por comando, também no privado; não duplica o pipeline de enquetes nativas.
- `/torneio`: cinco perguntas selecionadas do banco de quiz existente; quatro alternativas criadas pelo gerador central, 10 pontos por acerto. Respostas privadas para não vazar alternativas escolhidas.

Todos usam criar, entrar <código>, iniciar <código>, responder <código> <rodada> <resposta>, avançar <código> <rodada>, sair <código>, cancelar <código> confirmar e ajuda/status.
A criação abre lobby de três minutos; começar/cancelar exige organizador ou administrador. Rodadas competitivas avançam por comando depois de todos responderem ou do prazo. Puzzles concluem quando resolvidos ou o prazo é encerrado. O limite total é de 35 minutos, sem mensagens automáticas fora da conversa. Nenhuma aposta, prêmio em Prata, XP, integração financeira ou alteração ao ranking global.

## Arquitetura
- `tico-community-games-engine.js`: regras específicas, sem dependência de socket ou banco.
- `tico-community-games.js`: ciclo único de partida e placar efêmero; uma vaga persistente por grupo, até 50 participantes, CAS por revisão, dedup por mensagem e aferição de horário/rodada.
- `CommunityGame`: documento separado do ledger econômico JogoRequest e do KV ExtraState porque as partidas exigem expiração e revisão atômica. TTL de um dia após última ação; estado recuperável após reinício, não se guarda chat bruto.
- Reutiliza identidade PN/LID verificada do Lote 5, autorização de grupo e plano da agenda, classificação/nome de exibição e formatador geral. Respostas privadas localizam partida por código e validam participação atual, plano e inscrição antes de gravar.
- Saída de membro retira pontos/participação; saída do bot elimina a partida; nenhuma mudança a salas de jogos legadas.
- Menu e catálogo central atualizados; Central de Jogos do site apresenta cinco cartões separados dos jogos web, com links filtrados à documentação. Contagem dinâmica do catálogo: 665 nomes, 530 principais, 135 aliases, 593 ações documentadas.

## Validação
MongoDB isolado, concorrência, aliases, reinício, timeouts, autorização, placar e tabuleiros; navegador a 1440/390/320px, links para catálogo e filtros web anteriores.
Não houve envio de mensagens reais, mudança de saldo, push, deploy ou inicialização do bot.
