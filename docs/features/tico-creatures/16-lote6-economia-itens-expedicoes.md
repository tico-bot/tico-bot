# Lote 6 — Economia, itens e expedições pessoais

## Auditoria e arquitetura
- Carteira única: CarteiraGrupo e funções em src/utils/carteira. A loja usa resolverCarteiraCompra (aliases PN/LID verificados, leitura não destrutiva) e comprarComGold com sessão externa obrigatória e alterarGold em modo exato. Duas carteiras equivalentes existentes bloqueiam a compra; a consolidação de dados legados pertence ao Lote 9.
- O estoque é CreatureCollection.inventory, distinto do kit diário captureKit. O catálogo central em config/tico-creatures/economia.js define itens, preços internos, limites e rotas. Não há nova moeda, venda de Prata, conversão de dinheiro real, alteração de assinatura ou uso de carteira legada de Pets.
- inventario.js aplica limites e deltas atômicos; transacao.js é compartilhado entre compra, uso, captura e resgate de expedição. Mongo standalone não executa operações que exigem transação; nunca há fallback de débito/estorno em duas etapas para essas novas operações.
- Recibos permanentes CreatureEconomyReceipt, com identidade canônica/grupo/ID da mensagem, são registrados na mesma transação que o débito ou consumo; replay não é uma nova operação.

## Comandos do WhatsApp
- /lojacriatura: Esfera Íris 80, Aurora 160, Eclipse 300, Ração 60, Curativo 100 Prata por unidade. Valores provisórios internos sujeitos ao balanceamento do piloto, sem relação com preços comerciais.
- /inventariocriatura: estoque persistente por jogador/grupo, até 99 de cada item. Compra de até 10 por comando; /compraritemcriatura <item> [quantidade].
- /usaritemcriatura racao|curativo <número>: melhora alimentação ou saúde em 20 pontos adicionais através do serviço de cuidados existente. Respeita limite diário, cooldown, propriedade da criatura e não consome item se o cuidado não for aplicável.
- /sintonizar <esfera>: consome primeiro o kit de hoje; se não houver esfera gratuita, usa estoque persistente quando a economia estiver ativada. O consumo só é confirmado junto da tentativa e eventual captura.
- /expedicaocriatura rotas: Bosque de Raízes (30 min, 2 rações, 10 XP), Delta das Conchas (60 min, 2 esferas Íris, 15 XP), Grutas de Geodo (120 min, 1 Aurora, 20 XP).
- /expedicaocriatura iniciar <bosque/delta/grutas> <número>; /expedicaocriatura status; /expedicaocriatura resgatar <código>. Uma missão pessoal por usuário/grupo/dia de Brasília e uma ativa por vez; não substitui /expedicao, que cria encontro do grupo. Não há perda de criatura ou itens nem emissão de Prata.

## Persistência e integração futura
- CreatureExpedition persiste snapshot de rota, criatura, duração e recompensa, com RUNNING → XP_PENDING → COMPLETED, índices de vaga/dia e recibo de início. Item e estado XP_PENDING são confirmados juntos. O ledger recompensa XP de criatura uma única vez, inclusive após interrupção; resgatar de novo pelo mesmo código recupera XP sem replicar itens.
- O Lote 7 deverá impedir transferência de uma criatura vinculada a expedição ativa ou a recompensa pendente, treino, batalha e reserva de mercado. Não transferir a criatura sem desvincular equipe/companheiro, tutores e convites com segurança; preservar a identidade individual e seu histórico.
- O Lote 8 deverá reutilizar eventos confirmados/recibos e temporadas, sem pontuar replay, uso de Prata, simples mensagens, troca artificial ou auto-interação. Somente novos eventos autoritativos e participação opt-in.
- Rollout separado TICO_CREATURES_ECONOMY_ENABLED=true e TICO_CREATURES_ECONOMY_GROUPS=<allowlist>, mais ticoCriaturasAtivo e botAtivo existentes. O uso de item também requer progression; esfera de estoque exige exploration + economy. Não habilitado.

## Validação
- Testes unitários, integração MongoDB replica set isolado (27 casos), captura de estoque com falha de materialização, compras simultâneas, aliases ambíguos, limite de estoque, recuperação de XP e repetição dos recibos. Catálogo do site sincronizado; nenhum dado de produção alterado.
- Sem push, deploy, reinício ou ativação. A migração integral dos Pets está reservada ao Lote 9. Próximos lotes 7 (mercado e trocas) e 8 (ligas e progressão social) serão entregues ao Codex sob aprovação de Felipe.
