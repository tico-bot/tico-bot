# Lote 8 — Ligas, temporadas e progressão social de Teralume

## Auditoria, integração e escopo
- Reutilização de TicoSeason, TicoSeasonParticipant, tico-season-service, agenda-access, resolução verificada PN/LID, formatador de cartões e tico-achievement-service.
- As temporadas comuns continuam sendo identificadas pelo escopo community e pelo activeSlot 1. Criaturas usam escopo creatures e activeSlot 2, aproveitando o índice único existente por grupo/slot. Documentos anteriores sem escopo continuam pertencendo à comunidade; não há migração de dados ou novo sistema paralelo de temporadas.
- O mesmo ciclo de criação, consentimento, limite de 500 participantes, cancelamento, opt-out, finalização, TTL de 90 dias e agendador é compartilhado. Configuração separada temporadaCriaturasAtivaId; mensagens comuns nunca pontuam uma liga de criaturas.
- Flag TICO_CREATURES_LEAGUE_ENABLED e allowlist TICO_CREATURES_LEAGUE_GROUPS, além do opt-in do grupo e botAtivo. Nenhuma flag ativada.
- Sem ranking global de criaturas neste lote: a classificação é local ao grupo e nomes são apresentados sem telefone/JID. A pessoa pode consultar conquistas próprias globais autorizadas. Não há Prata, XP ou vantagem jogável extra.

## Pontuação
A pontuação é calculada deterministicamente a partir dos documentos terminais persistidos, não depende de notificações, eventos transitórios ou outro contador. O cálculo usa o grupo, janela da temporada, adesão prévia de cada participante e identidades verificadas reunidas por metadata. Os índices por grupo/status/data permitem leitura ordenada e streaming.

- PvP: 2 pontos por vitória normal (TEAM_DEFEATED), ambos os jogadores devem ter participado voluntariamente; ao menos 2 turnos com técnica de ambos, uma vitória pontuável contra a mesma dupla por dia e até 2 vitórias pontuáveis por dia.
- PvE/COOP: 3 pontos por vitória normal contra chefão e contribuição comprovada pela submissão de técnica; uma vitória pontuável por jogador/dia.
- Expedição pessoal: 1 ponto por expedição COMPLETED, com itens e XP da criatura já confirmados; até 1 por dia.
- Limites diários em Brasília. Não pontuam comandos, mensagens, compras, doações, transferências, desistências, inatividade, empates, eventos de outro grupo, duplicações ou atividades anteriores à adesão.
- As pontuações são derivadas novamente dos IDs únicos de batalhas/expedições e das mesmas regras após reinício; sem recibos redundantes de pontuação. A finalização aguarda dois minutos para commits em trânsito e congela a classificação no documento da temporada. Reexecuções e eventos inseridos depois do fechamento não alteram esse pódio. A saída oculta a posição, mas não revoga um título legitimamente obtido.
- Divisões cosméticas provisórias: Iniciante (0), Explorador (8), Guardião (20), Mestre de Teralume (40). Os três primeiros elegíveis com pelo menos 3 dias pontuados recebem títulos centrais; primeiro colocado elegível também recebe o título de campeão. Não há distribuição de moeda.

## Comandos do WhatsApp
- /ligacriaturas [código]: visão geral da temporada, regras, divisões e histórico.
- /rankcriaturas [código]: classificação do grupo ou temporada anterior.
- /minhaliga [código]: posição, pontos, divisão e participação pessoal.
- /temporadacriaturas iniciar <7/14/30> <nome>: administração verificada.
- /temporadacriaturas entrar <código> e sair <código>: adesão/retirada.
- /temporadacriaturas cancelar <código>: administração verificada.
- /conquistascriatura: conquistas próprias; /titulocriatura <id/remover>: equipar título desbloqueado no sistema central.
- /menucriaturas liga: seção de navegação. Catálogo público do site sincronizado sem criar outra página.

## Conquistas
Sete novos reconhecimentos cosméticos: seis afinidades, evolução própria, vitória contra chefão, expedição concluída, primeira liga, pódio e campeão. O perfil e título central continuam compartilhados.
A captura original agora considera o primeiro proprietário em transferHistory, não a pessoa que comprou ou recebeu o indivíduo. A evolução registra o proprietário na transformação; evolução antiga sem ator é atribuída apenas quando não houve transferência. Nenhuma conquista compra progressão.

## Testes e limites
- Integração isolada confirmou coexistência de temporadas, adesão, escopos cruzados bloqueados, aliases, pontuação, opt-out, finalização concorrente, congelamento do pódio, títulos idempotentes e atribuição original após transferência.
- Nenhum push, deploy, reinício, habilitação de flags ou dado real alterado.
- Próximo: Lote 9 — auditoria e migração segura de Tico Pets para Tico Criaturas, com backup, dry-run e política de migração explicitamente aprovada antes de qualquer alteração real.

Resultado final: 3.194 testes do bot, 45 de integração MongoDB replica set isolado e 513 do site/API, todos aprovados. Suíte focada: 260. Catálogo sincronizado, diff verificado e instância de testes descartável encerrada/removida.
