# Tico — planejamento da próxima evolução funcional

Status: Lotes 1 a 4 concluídos localmente. Lote 4: 3100 testes da suíte do bot aprovados, 25 testes de API direcionados (inclui teste adicional de autorização), 513 testes do site/API, quatro casos/suítes de navegador (1440, 390 e 320 px). Catálogo central com 654 nomes e 543 ações documentadas. Veja moderacao-persistente.md, tico-studio.md, tico-sticker-gallery.md e tico-agenda.md. Próximo: Lote 5, somente após autorização expressa de Felipe. Não publicar, reiniciar ou implantar sem autorização. Preços, Pix manual, acesso privado gratuito, política de Prata e IA essencial permanecem.

## Diagnóstico inicial — 28/12/2026

- Catálogo central: 524 ações públicas documentadas em 15 categorias; 519 nomes principais distintos e 131 aliases adicionais, totalizando 650 grafias públicas. A contagem já inclui o /sa15 local. /ping antes apresentava 634 fixos.
- A contagem de nomes agora deriva de `src/services/tico-commands/public-catalog.js`: `countPublicCommands`, `getPublicCommandCounts` e `getTotalCommands`. A API, o exportador, o /ping e a página de comandos usam a mesma fonte. Variantes de um mesmo nome não aumentam o total; nomes privados, callbacks e ações não documentadas não são incluídos automaticamente. Não é um contador de uso.
- Contagem de uso já existe em `src/utils/persistence.js` (`contarCmd`, `contarMensagem`, `registrarAtividadeGrupo`, `registrarEventoMensagemUnico`). Há chamadas em diferentes pontos do roteador; ainda não há garantia de que cada chamada represente uma execução bem-sucedida nem um agregado por nome. Não duplicar a contagem de interações.
- Mute manual usa `mutedUsers` em memória no helper do grupo. A persistência e expiração precisam ser previstas antes de mudar o comportamento ou acrescentar ações temporárias.
- Enquetes usam `activePolls` em memória por 24h; votos via `registerPollVoteHandler`. Sorteio atual é imediato. Não criar um segundo mecanismo de voto.
- `handlers/extras/lembretes.js`, `agendadores.js`, `diario.js` e seus modelos existem, mas não foram encontrados conectados à entrada atual. O módulo diário usa referências antigas (gold/pets); reutilização exige alinhar carteira, identidade, missão e Criaturas, não religar cegamente.
- Pacotes de figurinhas já existem por grupo em `StickerPack` e `figpack.js`; o modelo armazena WebP, não uma galeria pública ou áudio persistido. Estúdio precisa usar o motor já existente, sem processamento duplicado no Vercel.

## Fundamentos transversais (reutilizar em todos os lotes)

| Responsabilidade | Fonte existente |
| --- | --- |
| Identidade PN/LID e nome | `src/utils/identity.js` e `src/utils/identity/identity.js`: `resolveCanonicalUserId`, `resolveIdentityMappings`, `resolveIdentityAliases`, `normalizarJidUsuario`, `getParticipantJids`, `resolveDisplayName`; verificação de participante em `handlers/grupo/helpers.js` |
| Roteamento, prefixo e ajuda | `src/services/tico-router/command-text.js`, despachantes de domínio, `utils/formatting/tico-help.js`, `config/tico-menu-categories.js`, `config/tico-command-docs.js`, exportador de catálogo |
| Cartões e interações | `src/services/tico-messages/formatting.js`, `interactive-commands.js`, `native-flow.js`, `handlers/diversao/tico-ui.js` |
| Cache e concorrência | `src/services/tico-cache.js`, `tico-router/group-config-cache.js`, `utils/runtime/acquireLockWithRetry.js`, `utils/runtime/instanceLock.js` |
| Agendamento | `src/services/tico-scheduler/index.js` (scheduleInterval, stop, getStatus), `utils/config/tempo.js`, mecanismos persistidos e isolamento das instâncias em tico-vip-comunidade |
| Acesso | `tico-group-access-policy.js`, `tico-group-moderators.js`, `tico-group-panel-access.js`, autenticação existente da API; autoridade sempre no servidor |
| Front-end | `assets/js/core/api-config.js`, auth-guard, session-cache, auth-preloader, tico-inteligente, floating-nav, notifications, `assets/css/shared/design-system.css`; não criar navegações e sessões paralelas |
| Estatísticas | CarteiraGrupo.mensagens para grupo, ranking-service para global; `utils/groups/group-activity.js`, `tico-group-activity-ranking.js`, atividade semanal |
| Economia | `src/utils/carteira/` (wallet, prata, transferencias), missões e registro idempotente; moedas virtuais não comercializadas |

## Lote 1 — Moderação persistente e permissões granulares
Impacto: alto; complexidade: alta. Pré-requisito para eventos, destaques e gestão posterior.

- Auditar a política atual de mute e ban. Persistir restrições por grupo/identidade com data de expiração opcional, estado e autor, preservando a semântica dos comandos existentes. Bloqueio de retorno explícito e revogável (não tornar todo ban permanente automaticamente); proteção do dono/admin/bot e verificação de identidade em entrada.
- Cargos personalizados com permissões estritamente allowlist, sem conceder poderes do WhatsApp; manter moderadores atuais e migrar de forma compatível. Bloqueios por comando/grupo/membro; modo emergência opt-in temporário, com prévia e restauração do estado anterior.
- Reutilizar `handlers/grupo/moderacao/{acesso,banimento,silenciamento,resultados}.js` (resolverAlvoModeracao, checkAdminModeracao, registrarResultadoModeracao), `tico-group-moderators.js` (getGroupCommandPermissionStatus, isModeratorCommandAllowed), `tico-group-moderator-audit.js`, `tico-security/moderation-consequence.js` (applyModerationConsequence, responseConfirmsRemoval), `group-message-moderation.js`, `group-participants-events.js`, `GrupoConfig`, `group-panel.js` e serviço de configuração do painel.
- Entrega: permissões por grupo, migração não destrutiva, persistência, histórico sanitizado, expiração e ações confirmadas. Testar reinício, PN/LID ambíguos, comandos protegidos, revogação de cargo, falta de permissão do bot e falha do WhatsApp.

## Lote 2 — Tico Studio e edição de figurinhas

Status: concluído localmente; catálogo atualizado para 529 ações públicas e 650 nomes, sem duplicar comandos.
Impacto: muito alto; complexidade: alta.

- Estúdio responsivo com entrada de mídia autorizada, seleção de trecho, proporção, borda, fundo, texto e prévia; modos sonoros de 10/15/20/25s respeitando políticas existentes; acrescentar intervalos aos comandos sem quebrar a sintaxe anterior.
- Reutilizar `tico-media/stickers.js` (convertImageToSticker, convertVideoToSticker), `handlers/midia/figurinha.js` (videoToStickerBuffer), `audio-sticker.js` (handleVideoSoundSticker, getDuration e conversão de áudio), `tico-media/video-policy.js`, `whatsapp-media.js` (withVideoConversion, limites), `sticker-metadata.js` (createTicoStickerMessage, addTicoStickerMetadata), `sound-sticker.js` (sendStickerWithSound), `sound-sticker-cache.js`, `background-removal.js`. Separar motor de processamento do handler/sessão sem duplicar FFmpeg. Web usa o mesmo serviço em host apropriado ao processamento (Render); Vercel continua front-end estático.
- Reutilizar image-cropper, design system e API central; criar apenas interfaces faltantes, proteger autenticação e escopo da entrega WhatsApp, limitar tamanho, duração, concorrência, tempo e retenção dos uploads. Sem captura de mídia de visualização única ou busca de conteúdo protegido; apenas mídia própria/autorizada.
- Entrega: interface de prévia/edição e entrega explícita ao usuário/grupo autorizado. Testar duração e sincronização, WebP <= 1 MB, rejeição, isolamento por usuário, limpeza de temporários, retorno de erro e formatos compatíveis.

## Lote 3 — Galeria de figurinhas e pacotes

Status: concluído localmente; acervo e áudio persistentes, favoritos por referência, compartilhamento voluntário com revisão administrativa e compatibilidade com pacotes legados. Veja tico-sticker-gallery.md.
Impacto: alto; complexidade: média/alta. Depende do Lote 2.

- Evoluir pacote de grupo e acervo pessoal, categorias, favoritos, busca, contador de uso e códigos; galeria pública apenas por publicação voluntária, direitos de uso e moderação. Separar privado/grupo/público; remoção e denúncia. Nada de publicar automaticamente figurinhas do chat.
- Reutilizar `models/media/StickerPack.js`, `handlers/extras/figpack.js` (handleFigSalvar/Enviar/Lista/Remover), metadata e conversor do Lote 2; revisar limite atual de 30 itens por grupo, hash, autoria, deduplicação, áudio persistido e armazenamento escalável; evitar duplicar blobs e banco paralelo. Reutilizar componentes de pesquisa e moderação do site; rever política jurídica caso haja armazenagem/publicação nova.
- Entrega: criar, pesquisar, favoritar, selecionar e retirar; testes de acesso, uso autorizado, remoção, mídia privada, WebP/som, cota e conteúdo impróprio.

## Lote 4 — Lembretes, agenda, eventos e enquetes persistentes

Status: concluído localmente; retomada segura, agenda pessoal, eventos de grupo, confirmação de presença, fila de espera, recorrência, notificações consentidas e enquetes nativas acompanhadas por 24h. Veja tico-agenda.md.
Impacto: alto; complexidade: alta.

- Auditar `handlers/extras/lembretes.js` (handleLembrete, entregarLembretesVencidos), `models/notifications/Lembrete.js`, `utils/tempo.js` (parseDuracao e formato), `agendadores.js` e scheduler central. Corrigir escopo de listagem/cancelamento: lembrete pessoal jamais aparecer em outro grupo. Identidade canônica, limites, dedup de entrega, retries e retomada segura após reinício.
- Evoluir `handlers/grupo/comunicacao.js` (handleEnquete, registerPollVoteHandler, handleSorteio), `bot.js` registro de votos; persistir o estado necessário, não conteúdo/cadastro irrestrito; usar `tico-vip-comunidade/mensagens-programadas{,-runtime,-utils}.js`, modelo TicoCommunityScheduledMessage, sem alterar benefícios dos planos. Integrar eventos, data/fuso, confirmação de presença, cancelamento, lembrete, fila de espera e recorrência.
- Entrega: agenda integrada à página grupos e opção pessoal no perfil, notificação apenas consentida. Testar mudança de horário, duplicidade, identidade, expiração, restart, remoção de membro e cancelamento. Verificar compatibilidade com enquetes nativas antes de prometer ações que o protocolo não permite.

## Lote 5 — Conquistas, títulos e temporadas

Status: concluído localmente; 18 conquistas cosméticas, títulos, diário sem prêmio econômico e temporadas opt-in com pontuação limitada. Veja tico-conquistas-temporadas.md.
Impacto: alto; complexidade: média/alta.

- Revisar `handlers/extras/diario.js` (avaliarConquistas, CONQUISTAS, handleDiario, handleConquistas), `models/games/DailyStreak.js`, `handlers/extras/_shared.js` (getUserId, requestIdDe, creditarGold), carteira e missões. Migrar critérios legados de Gold/pets para campos verificados de Prata e Tico Criaturas; não reintroduzir recompensas removidas sem aprovação. Medir progresso de forma não inflacionária e sem dupla premiação.
- Reutilizar `CarteiraGrupo` e `Usuario`, `tico-group-activity-ranking.js`, `ranking-service.js`, `atividade-semanal.*`, `utils/groups/group-activity.js`, perfil e ranking web, quiz e pesca. Agregados periódicos com datas e início conhecido; não inventar históricos nem resetar pontuação global; /rankativo continua por grupo, site global mantém total.
- Entrega: conquistas dinâmicas, títulos cosméticos, temporadas opt-in, destaques periódicos. Testar PN/LID, XP desligado, anti-flood, campanhas concorrentes, idempotência e dados legados.

## Lote 6 — Minijogos e torneios

Status: concluído localmente; Stop, caça-palavras, Sudoku, história coletiva e torneio de quiz com partidas persistentes e placar recreativo, sem alteração da economia. Veja tico-minijogos-torneios.md.
Impacto: alto; complexidade: média/alta. Depende de votos persistentes e temporadas para integração completa.

- Priorizar Stop, caça-palavras, Sudoku, história coletiva por votação e torneios de quiz; usar catálogo próprio de palavras/perguntas, sem IA. Entrada, rodada, tempo, abandono e recuperação de partidas; feedback compacto e máximo de partidas por grupo.
- Reutilizar `handlers/diversao/jogosExtras.js`, `brincadeiras/minijogos.js`, `quiz.js`, `quiz-ranking.js`, `quiz.options.js`, `quiz-commands.js`, `models/games/JogoRequest.js`, `ExtraState.js`, jogos web e `tico-ui.js`. Reutilizar pontuação e carteira central; torneios sem aposta real, sem venda de moeda.
- Entrega: jogos sem duplicar runtime e placar; testes de concorrência, isolamento, respostas inválidas, reset de rodada, abuso e reconhecimento de JID.

## Lote 7 — Destaques e sugestões da comunidade

Status: concluído localmente; mural de mensagens com reações e consentimento verificável, sugestões voluntárias, votação, decisões e fila de revisão do grupo. Veja tico-mural-comunidade.md.
Impacto: médio/alto; complexidade: média/alta.

- Mural de mensagens indicadas por reações distintas, configuração de limiar, consentimento do autor antes de publicar conteúdo; apenas membros autorizados do grupo, sem conteúdo privado/transitório, sem autopromoção por voto próprio; exclusão se autor retirar autorização. Preferir agregados a armazenar conteúdo de chats.
- Votação de sugestões com estado e decisão, aproveitando suporte `tico-support.js` e categoria de sugestões, sem misturar chamado privado com feed público. Reutilizar `utils/message-content.js` (isReactionMessageContent), regras de upsert, dedup de eventos, modelos de notificações e recursos sociais (Note/NoteLike/SocialReport) somente quando o escopo coincidir.
- Entrega: mural no painel de grupo e sugestões voluntárias, moderação/denúncia; testes de votos retirados, duplicados, mensagens removidas, autor não autorizador, isolamento entre grupos e autorização da interface.

## Lote 8 — Estatísticas, relatórios e integração final

Status: concluído localmente; contagem canônica de uso de comandos, agregados persistentes por período, relatório web, CSV sanitizado e modelos confirmados de configuração. Veja tico-estatisticas-relatorios.md.
Impacto: alto; complexidade: alta. Depende dos eventos e permissões anteriores.

- Unificar estatísticas a partir da fonte canônica existente. `contarCmd` hoje mede volume, não nomes ou sucesso. Auditar as chamadas e definir a semântica antes de introduzir contagem por comando canônico (via catálogo/roteador, sem dados brutos dos argumentos). Uma contribuição por evento, deduplicada inclusive em interações e reconexão; separar tentativas de comandos realmente despachados, erros e bloqueios.
- Reutilizar `utils/persistence.js`, `utils/groups/group-activity.js`, `tico-group-activity-ranking.js`, `ranking-service.js`, `CarteiraGrupo`, `AtividadeSemanal`, `api/group-panel.js`, `group-panel-api.js`, `group-panel.js`, ranking web, auditoria já existente e Tico Inteligente. Agregados diários/horários com janela/retenção explícita, dados só da data de implantação quando indisponíveis anteriormente; nada de contar o mesmo evento duas vezes.
- Entregar filtro de período, categorias, top comandos, atividade dos membros, tendências, resumo exportável sanitizado e modelos de configuração com confirmação. Não expor dados globalmente nem confundir contagem de nomes públicos com uso do grupo. Atualizar documentação, testes, acessibilidade e integração com main apenas mediante autorização.

## Critérios gerais de encerramento de cada lote

1. Conferir git e dependências com o lote anterior; preservar alterações de Felipe.
2. Identificar antes de criar, e evoluir a fonte central; migrações reversíveis e sem manipular dados reais de teste.
3. Testes de unidade e integração do bot, API e site, inclusive a entrada que o usuário utiliza, sessão/autorização, casos negativos, PN/LID, concorrência e recuperação.
4. Validar interfaces em desktop e mobile (1440/390/320 px), teclado, movimento reduzido, estados de erro e ausência de rolagem horizontal.
5. Atualizar catálogo via exportador e documentação, executar git diff --check, npm run check/test pertinentes e npm run validate do site. Relatar testes não realizados e riscos.
6. Parar ao final do lote e aguardar aprovação explícita para o próximo. Nunca fazer push, deploy, reset de sessão ou religar bot nesta etapa sem pedido específico.

## Etapa futura separada — Sentinela

Felipe pretende adicionar um segundo número à Sentinela. Planejar isolamento de sessões, identidade, locks e deduplicação de eventos antes de implementar. Não alterar configuração ou iniciar sessões nesta etapa.

## Encerramento da evolução

Os oito lotes foram implementados localmente, com documentação e validação do bot/site. Publicação no GitHub e implantação dependem de autorização específica; não há alteração de serviços em produção.
