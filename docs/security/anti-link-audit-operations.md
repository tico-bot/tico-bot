# Auditoria Anti-Link — consulta e operação

**Registo:** 26 de dezembro de 2026

**Âmbito:** backend Tico Bot e aba Auditoria Anti-Link do Painel Admin.
**Estado:** consulta administrativa implementada localmente; modo de auditoria permanece desligado por padrão.

## 1. Objetivo e responsabilidades

A auditoria permite reconstruir o percurso operacional de uma mensagem recebida pelos sockets do Tico e da Sentinela, desde a recepção até à decisão e às consequências.

- **Sentinela:** sessão observadora. Regista o que recebeu e encaminha eventos relevantes; não aplica filtros, não decide e não executa moderação.
- **Tico principal:** executa o Anti-Link e os restantes filtros de segurança, valida identidades e é responsável pelas consequências.
- **Painel Admin:** consulta os registos. A aba é somente de leitura e não envia comandos de moderação.

A correlação permite comparar as observações das duas sessões sem confundir a origem original da mensagem com o socket que executou a consequência.

## 2. Endpoints administrativos

Todos os endpoints exigem a sessão JWT administrativa já utilizada pelo Painel Admin. As respostas usam **Cache-Control: no-store, private**.

| Método e rota | Finalidade |
|---|---|
| GET /api/admin/anti-link-audit/incidentes | Lista incidentes agrupados, com filtros e paginação. |
| GET /api/admin/anti-link-audit/incidentes/:incidenteId | Consulta a linha temporal de um incidente. |
| GET /api/admin/anti-link-audit/correlacao/:correlacaoId | Consulta eventos ligados pela correlação partilhada dos sockets. |

### Filtros da lista

A lista aceita **pagina**, **limite**, **inicio**, **fim**, **etapa**, **resultado**, **origemSocket**, **modo**, **incidenteId**, **correlacaoId**, **grupo** e **consequencia**. Valores são validados no servidor; o cliente não fornece expressões regulares MongoDB.

A página da lista usa 25 incidentes por defeito e aceita no máximo 100. As datas são enviadas em ISO 8601.

### Linha temporal e cursor

Cada consulta da linha temporal aceita **limite** (predefinição 250, máximo 500) e um **cursor** opcional.

A resposta contém:

- **eventos:** a página actual em ordem cronológica;
- **total:** total de eventos do incidente/correlação, sem restringir ao cursor;
- **limite:** tamanho solicitado da página;
- **temMaisAntigos:** indica se há uma página anterior;
- **proximoCursor:** cursor a enviar na consulta seguinte, ou **null** quando não existem mais eventos;
- **ordem:** **cronologica**.

O cursor é gerado pelo servidor a partir do timestamp e do identificador MongoDB do evento mais antigo da página devolvida. A ordenação usa **timestamp** e **_id**, ambos descendentes na consulta. Assim, eventos com o mesmo timestamp continuam a ter uma fronteira determinística.

O consumidor deve tratar **proximoCursor** como opaco: copiar o valor recebido sem o editar, gerar ou reutilizar noutra linha temporal. Para percorrer todo o histórico:

1. Consultar a primeira página sem cursor.
2. Acrescentar a página devolvida antes dos eventos já apresentados, mantendo a cronologia.
3. Enquanto **temMaisAntigos** for **true**, repetir a mesma rota e o mesmo **limite**, enviando o **proximoCursor** recebido.
4. Parar quando **proximoCursor** for **null** ou **temMaisAntigos** for **false**.

A consulta usa paginação por cursor (*keyset pagination*), não skip/offset. O cursor é validado antes da consulta e fica sempre associado ao filtro do incidente ou da correlação solicitado.

## 3. Segurança e privacidade

Os serializers usam uma lista explícita de campos operacionais. Não devolvem conteúdo bruto da mensagem, texto integral, valores de URLs, JIDs dos participantes, identificadores PN/LID dos remetentes ou chaves desconhecidas.

Os diagnósticos apresentam nomes de campos, contagens, sinais, tipos e estados. A confirmação de uma consequência de moderação é apresentada separadamente da tentativa ou da resposta recebida; uma resposta incompatível não é tratada como confirmação do WhatsApp.

O cursor não concede acesso por si só. Cada pedido continua sujeito à autenticação administrativa e ao filtro de incidente/correlação validado pela API.

## 4. Estados e respostas HTTP

| Estado | Significado |
|---|---|
| 200 | Consulta concluída. |
| 400 | Filtro, limite, identificador ou cursor inválido. |
| 401 / 403 | Sessão ausente, expirada ou sem autorização. |
| 404 | Incidente ou correlação sem eventos. |
| 503 | MongoDB indisponível; a rota não consulta a colecção. |
| 500 | Erro interno, com resposta sanitizada. |

A interface apresenta estados de carregamento, erro e ausência de resultados. Na linha temporal, o botão **Carregar eventos anteriores** só aparece quando a API devolve um cursor válido.

## 5. Ativação e operação

O modo de auditoria permanece desligado por padrão. A presença dos endpoints e do painel não significa que os eventos estejam a ser gravados.

A configuração de ativação é controlada pelo ambiente do backend através de **TICO_ANTILINK_AUDIT_MODE**. Qualquer ativação em ambiente real requer autorização explícita e deve seguir o processo normal de alteração de configuração e reinício controlado. Esta implementação não alterou .env, não activou o modo, não iniciou sessões WhatsApp e não executou operações sobre MongoDB real.

## 6. Validação local

A validação automatizada cobre:

- validação de cursores malformados antes da consulta;
- ordenação cronológica e limite máximo por página;
- continuidade entre páginas sem duplicação ou lacunas;
- desempate de eventos com timestamps iguais por identificador MongoDB;
- consulta por incidente e por correlação;
- autenticação, respostas HTTP e sanitização;
- carregamento sequencial no painel, junção das páginas e ocultação do botão ao chegar ao início.

Os testes usam fixtures e MongoDB simulado. Não constituem um teste de produção com dados reais nem confirmam que a auditoria esteja activada.
