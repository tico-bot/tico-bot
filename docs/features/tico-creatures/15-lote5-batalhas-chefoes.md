# Lote 5 — Batalhas e chefões cooperativos

## Auditoria e decisões
- Reutilização de CreatureBattle, batalhas por turno, snapshots de equipe, catálogo de técnicas, motor de afinidades, validação central de identidade, configuração do grupo, formatação de cartões e ledger de XP.
- Uma sessão ativa por participante e grupo, inclusive entre PvP, solo e dupla. Nenhum estoque, carteira ou mecanismo econômico paralelo.
- Identificadores, técnicas e atributos de combate vêm do servidor. Sem alterações ao Tico Pets legado, Prata ou XP global.

## Comandos
- /chefecriatura lista Guardião do Eco e Sentinela de Rocha.
- /chefecriatura eco (ou rocha) inicia combate solo usando a primeira criatura equipada.
- /chefecriatura eco @aliado solicita uma batalha cooperativa. O convidado deve aceitar pelo código em /aceitarbatalha; pode recusar.
- /batalha [código], /tecnica N, /guardar, /trocarcriatura N, /desistirbatalha e /historicojogos reutilizam os comandos existentes.
- Na dupla, cada participante usa sua primeira criatura equipada; apenas o dono da criatura em campo escolhe a ação, podendo trocar para o aliado. Qualquer participante pode desistir. A reserva entra automaticamente após derrota.
- Os chefões usam técnicas existentes e comportamento determinístico, com técnica especial a cada três turnos se disponível. O vigor é ajustado pela modalidade e pelo nível; parâmetros iniciais serão balanceados no piloto.

## Segurança e recuperação
- Hash de identidade canônica + ID da mensagem em recibo persistente, índice único por grupo e gravação atômica com ação/desistência. Replay após outro turno ou partida não altera o estado.
- CAS de turno, estado e prazo; recuperação de RESOLVING e de WAITING_ACTIONS já preenchida após reinício. Limite de 200 turnos, prazo de 60 segundos e inatividade existente.
- Corrigida também uma resposta concorrente da incubadora: um ovo ativo recém-criado deve retornar ACTIVE_EXISTS, não DAILY_LIMIT.
- Corrigido o caso em que uma reserva executava a técnica escolhida pela criatura derrotada. Efeitos não são adicionados a criaturas já derrotadas.
- Vitória contra NPC, com ação de técnica submetida: 15 XP da criatura participante por jogador/grupo/dia, sem Prata nem XP global. A reserva diária e o crédito usam o ledger central, recuperáveis pelo código da batalha; consulta repetida não duplica XP.
- As flags existentes de batalha e a lista de grupos continuam obrigatórias. Nenhuma partida real, ativação, push ou deploy.

## Validação
- 3.171 testes do bot (236 focados no sistema), 21 testes de integração e 513 testes do site/API, todos aprovados. Integração com MongoDB replica set local descartável, isolando dados reais, incluindo concorrência, replay entre partidas, consentimento, controle de turno e XP idempotente.
- Catálogo público do site regenerado; validações do site e da API sem alterações de interface.

Próximo: Lote 6 — economia, itens e expedições (somente após aprovação).
