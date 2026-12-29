# Tico — conquistas, títulos e temporadas (Lote 5)

## Progresso pessoal
- /diario: presença diária no fuso de Brasília, sem recompensa econômica.
- /conquistas, /titulos e /titulo: 18 conquistas cosméticas; título somente se desbloqueado, com opção de remoção.
- Dados de interação, XP, carteira/banco de grupo, pesca, quiz, missões, criaturas capturadas e relacionamentos existentes. Sem Gold legado ou recompensas duplicadas.
- DailyStreak preserva conquistas legadas; identidade PN/LID verificada, reutilizada pela agenda. Desbloqueios observados são persistidos; não se inventa data histórica.
- Perfil respeita XP desabilitado, perfil bloqueado/privado e permissões.

## Temporadas
- Administradores de grupo autorizado podem criar temporadas de 7, 14 ou 30 dias. Participação individual voluntária; saída remove a classificação.
- Pontuação independente: no máximo uma interação elegível a cada 30 minutos, até 10 pontos ao dia. Comandos, mensagens moderadas, antigas e tentativas duplicadas não pontuam.
- Ranking com membros atuais, destaques semanais e pódio cosmético após encerramento natural. Cancelamento não premia; cache e persistência limitados, sem armazenamento de conteúdo das mensagens.
- TicoSeason e TicoSeasonParticipant preservam estado; finalização idempotente pelo scheduler. Registros expiram após 90 dias.
- /temporada criar, entrar, ranking, sair, cancelar; página progresso.html e seção de temporadas no painel de grupo. APIs autenticadas, acesso e identidade centralizados.

## Validação
- Suite do bot: 3.109 testes aprovados; regressão direcionada final: 26 aprovados.
- Navegador com fixtures: desktop e mobile (1440, 390, 320 px). Nenhum saldo real alterado.
- Catálogo dinâmico: 660 nomes, 525 principais, 135 aliases, 553 ações documentadas.
- Alterações locais, sem push, deploy ou inicialização do bot.
