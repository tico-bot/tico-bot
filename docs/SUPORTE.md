# Central de suporte e feedback

## Componentes

- O roteador encaminha comandos privados com os prefixos configurados para `handlers/financeiro/cobranca/comandos.js`. A lista fica em `config.js`. O handler `tico-vip.js` mantém `handlePrivateSupport`, `makeTicketId`, os cartões de mensagem e a consulta a assinaturas, grupos incluídos e comunidades.
- `src/services/tico-support.js` concentra abertura, titularidade, leitura, fila VIP, respostas e transições. Reutiliza a identidade central com vínculos confirmados por metadados de grupo. O titular canônico vem da sessão ou do remetente. A consulta exige que o proprietário do documento pertença ao conjunto verificado. A busca do proprietário global reutiliza `tico-admin-user-directory.js`.
- `src/routes/api/suporte.js` registra as rotas em `src/routes/api.js`. A página `suporte.html` usa o guard de autenticação, a configuração central da API e `TicoMemberApi`. A aba `admin.html#suporte` usa a sessão do painel. Ambas compartilham `assets/js/suporte.js` e `assets/css/pages/suporte.css`.
- O cliente aponta para a API principal do bot. As APIs do site e de mídia não oferecem operações de suporte. A ponte HMAC permanece disponível para as funções internas existentes. Denúncias de membros continuam no fluxo de moderação do grupo.

## Operações

| Método e rota sob /api | Operação |
|---|---|
| GET /support/groups | Grupos ativos do titular, incluindo os benefícios VIP |
| GET /support | Protocolos da conta |
| POST /support | Abertura com category, subject, message, relatedGroup e rating conforme o tipo |
| GET /support/:id | Histórico próprio |
| POST /support/:id | Complemento com action igual a reply e message |
| GET /admin/support | Fila, contagens filtradas e paginação |
| GET /admin/support/:id | Registro com solicitante e autores |
| POST /admin/support/:id | reply, review, waiting, resolved ou closed |

Rotas de cliente exigem autenticação de conta comum. Rotas administrativas exigem adminAuth e correspondência verificada com ADMIN_JID. A lista aceita page a partir de 1, q, status, category, priority, days (7, 30 ou 90) e order (priority, recent ou oldest). Cada página contém até 12 itens. A busca por nome consulta o nome salvo e a primeira página de até 50 resultados do diretório.

## Fluxo e compatibilidade

Use /suporte, /bug ou /sugerir com 10 a 2000 caracteres. Use /avaliar com uma nota inteira de 1 a 5 e comentário opcional. /meuschamados aceita página. /chamado recebe o protocolo e /responderchamado recebe protocolo e mensagem. /suportevip preserva o atendimento prioritário para titulares elegíveis. Os comandos privados administrativos antigos continuam disponíveis ao responsável.

O modelo em `src/models/billing/TicoVip.js` preserva a coleção ticoviptickets, o formato VIP-XXXXXXXX, os titulares e os estados antigos. O prefixo identifica o protocolo. A prioridade vem dos benefícios verificados no servidor. Registros anteriores sem categoria ou prioridade aparecem como suporte VIP. A mensagem inicial e a data de criação iniciam a linha do tempo. Alterações posteriores são anexadas atomicamente ao histórico com autor, data e estado.

Abertura gera open. Resposta administrativa ou pedido de informação gera waiting. Complemento do titular ou início da análise gera review. resolved bloqueia novas respostas e permite encerramento. closed é terminal. Notificações usam o modelo Notification e são tentadas após a gravação. Falhas de entrega não revertem o registro. O WhatsApp resume as quatro últimas entradas. O histórico completo fica no site.

## Limites e testes

Há verificação de cinco aberturas e dez complementos por minuto por titular e limite HTTP de 90 requisições por minuto por identidade. Reenvios idênticos são verificados por 60 segundos. O índice único esparso de requestKey protege aberturas simultâneas no mesmo intervalo de minuto. Os limites por contagem podem admitir operações simultâneas na borda da janela. Garantir a criação dos índices do modelo no ambiente de execução.

O teste `node --test --test-force-exit tests/routes/api.support.test.js` abre um processo MongoDB temporário em loopback, com diretório próprio e dados fictícios. Usa TICO_TEST_MONGOD ou o caminho local do MongoDB 9 para Windows. Sem executável, o teste é ignorado. O catálogo público é gerado por `src/scripts/export-command-catalog.cjs` a partir de `src/config/tico-command-docs.js`.
