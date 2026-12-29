# Lote 1 — moderação persistente

A nova seção Moderação fica no painel de grupos. Usa a autenticação normal, autorização por metadata atual e a configuração central da API. O estado de moderação está na coleção group_moderation, com documento único por grupo e revisão para controle de concorrência.

## Comportamento

- Mutes manuais usam os mesmos helpers dos comandos e da API, agora assíncronos. Motivo, autor, criação, estado e expiração ficam persistidos. O mute conserva a consequência existente de tentar remover o participante após a infração e o prazo de 20 segundos.
- Mutes temporários e bloqueios de retorno são administrados no painel. O bloqueio de retorno é explícito e continua ativo depois de uma remoção confirmada. O comando ban conserva sua semântica.
- Revogação é idempotente. Expiração é avaliada pelo relógio do servidor em cada consulta e execução, inclusive depois de reinício. Registros expirados continuam disponíveis para consulta.
- Cargos personalizados concedem apenas mute, desmute, mutados, ban, delete e filtros, dentro das operações permitidas pela política central de moderadores. A concessão e a revogação são exclusivas de administradores do grupo.
- Bloqueios de comandos usam nomes e aliases do catálogo público. Podem valer para o grupo ou um membro. Administradores mantêm acesso e comandos de recuperação e moderação são protegidos.
- Emergência é uma suspensão de comandos de membros por 1 a 1440 minutos, ativada expressamente. Aplica uma política temporária independente das configurações existentes. Expirar ou encerrar retira essa política, mantendo inclusive alterações legítimas feitas nas configurações durante a emergência.
- O histórico distingue gravações confirmadas e falhas de remoção do WhatsApp. A API sanitiza as identidades e usa referências opacas de participantes. Alvos com nomes ausentes, duplicados ou identidades ambíguas não são oferecidos no seletor. O histórico inclui alvo, autor e motivo quando disponíveis. A tela permite filtrar restrições e histórico.

## Integração e limites

O serviço tico-group-governance centraliza o estado e a validação. As operações usam controle otimista de revisão com retries limitados. Dois registros concorrentes com o mesmo PN/LID verificado convergem para uma restrição. Metadata ambígua é rejeitada. Falhas de banco propagam erro em gravações e nunca são convertidas em sucesso. A triagem usa o cache central de 2 segundos, invalidado após gravação. Antes de punir ou conceder um cargo, a leitura da restrição e a metadata são confirmadas diretamente; se indisponíveis, não há punição automática nem concessão do cargo novo. Comandos ordinários e proteções de conteúdo não são interrompidos por falha de consulta da moderação.

O modelo mantém até 2.000 restrições, 100 cargos, 200 bloqueios e os últimos 300 eventos por grupo. A API apresenta até 200 restrições e os últimos 100 eventos. O painel conserva as regras de acesso completo já aplicadas às mutações administrativas existentes. Os moderadores legados mantêm suas permissões, inclusive as de figurinhas. A verificação de cargo personalizado falha fechada e protege outros cargos de operações feitas por moderadores.

As funções resolverAlvoModeracao, checkAdminModeracao, registrarResultadoModeracao, getGroupCommandPermissionStatus e applyModerationConsequence continuam participando dos fluxos existentes. A remoção por bloqueio de retorno reutiliza a confirmação do WhatsApp. Proprietário, administradores e bot são protegidos. A navegação, sessão, notificações e Tico Inteligente são os componentes já carregados pelo painel.

## Migração e implantação

A coleção é nova e não substitui nem remove documentos de GrupoConfig, moderadores ou auditorias existentes. O documento usa o identificador de grupo como chave _id única nativa do MongoDB, além do índice por group, para garantir a concorrência desde a primeira gravação.

A versão anterior guardava mutes apenas numa Map local. Não existe fonte histórica no MongoDB para reconstruir esses mutes após perder o processo antigo. Antes de uma futura troca de processo, inventarie os mutes ativos da versão antiga para reaplicação explícita. Nenhuma conexão ou alteração em produção foi feita nesta implementação.

Nenhum comando novo foi introduzido pelo Lote 1. As configurações temporárias e os bloqueios de retorno são efetuados no painel. As alterações locais anteriores do /sa15 e da contagem central de comandos foram preservadas no catálogo.

## Validação

- npm run check e npm test no bot.
- Testes do serviço, dos handlers, do runtime, do roteador e das rotas do painel usam fixtures de persistência e respostas WhatsApp simuladas.
- Reinício é testado criando outra instância do serviço sobre o mesmo armazenamento simulado. Concorrência usa conflitos de revisão e unicidade simulados.
- npm run validate no site.
- Testes de navegador group-moderation.cjs e group-panel.cjs nas larguras de 1440, 390 e 320 px, com Chrome e Playwright.
- Integração com MongoDB real e envio ou remoção real pelo WhatsApp não foram executados.

Arquivos centrais alterados incluem handlers/grupo/helpers.js, moderacao/acesso.js, moderacao/silenciamento.js, moderacao/banimento.js, handlers/grupo/info.js, router.js, routes/api/group-panel.js, tico-group-moderators.js e tico-runtime/group-participants-events.js. Novos arquivos são models/groups/GroupModeration.js e services/tico-group-governance.js. No site, grupos.html e assets/js/pages/group-panel.js incorporam a nova seção.
