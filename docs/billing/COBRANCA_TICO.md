# Planos, cobrança e Tico VIP

## Valores

- Plano Básico: R$ 4,99 por mês.
- Tico VIP: R$ 6,99 por mês.
- Tico VIP Comunidade: R$ 11,90 por mês promocional (preço original de R$ 19,90), para até dois grupos da mesma Comunidade do WhatsApp.
- Transferência de uma assinatura mensal para outro grupo: R$ 1,99 por transferência, cobrada uma única vez.

As mensalidades renovam por mês-calendário. A transferência mantém o plano e o vencimento atual; o valor de R$ 1,99 não é uma nova mensalidade.

O catálogo comercial compartilhado está em `src/config/tico-billing-plans.js`; a tabela de descontos por período está em `src/services/tico-billing/renovacao.js`. O acesso no privado é gratuito e não existe plano pago para o privado. As cobranças destinam-se exclusivamente a assinaturas de grupos, Comunidade e transferências autorizadas, nunca à venda de Prata ou outras moedas e vantagens virtuais.

## Chave Pix

Todas as cobranças usam a chave Pix aleatória vigente do módulo de cobrança (`src/handlers/financeiro/cobranca/config.js`). A chave não é o telefone administrativo; não copie chaves de documentação antiga.

O Tico informa o valor exato da solicitação, mostra a chave na mensagem principal e também a envia isoladamente para facilitar a cópia. No banco, selecione o Pix por chave **Aleatória**, cole a chave enviada no pedido e confira o valor e destinatário antes de confirmar.

As antigas variáveis `TICO_PIX_BASIC`, `TICO_PIX_SUPPORT` e `TICO_PIX_TRANSFER` deixaram de ser utilizadas.

## Fluxo de contratação

1. A pessoa pode enviar primeiro o link `https://chat.whatsapp.com/...` no privado ou iniciar com `/pagamento basico` ou `/pagamento vip`.
2. O Tico cria um código de solicitação e envia o PIX correspondente.
3. Depois de transferir, a pessoa envia `/paguei CODIGO`.
4. O Tico marca a solicitação como aguardando conferência e avisa o responsável.
5. O responsável confere o recebimento e aprova com `/confirmarpagamento CODIGO` ou recusa com `/recusarpagamento CODIGO`.
6. Se a solicitação já contiver o convite, o Tico aceita o link após a aprovação e registra a assinatura.
7. Se a pessoa ainda não tiver enviado o convite, o Tico confirma o pagamento no privado e pede que ela envie o link. Ao receber o convite, o Tico entra automaticamente no grupo e registra a assinatura.

A ativação de uma contratação depende da confirmação manual do pagamento. O convite pode ser enviado antes ou depois do pagamento, desde que o pedido ainda possa ser associado àquele grupo. O comando `/paguei` não confirma o recebimento e não ativa o acesso. A confirmação ocorre exclusivamente pela ação manual do responsável autorizado no bot ou no Painel Admin.

## Benefícios reais do Tico VIP

### Fila prioritária do YouTube

- A prioridade é aplicada às tarefas de download e extração do YouTube solicitadas dentro do grupo VIP.
- Pedidos VIP podem ultrapassar pedidos Básicos que ainda estão aguardando.
- Uma tarefa que já começou nunca é interrompida.
- Quando há pedidos Básicos esperando, até três tarefas VIP podem avançar seguidamente; depois, uma tarefa Básica recebe a vez.
- A fila organiza a ordem de execução do Tico; não aumenta a velocidade da conexão com o YouTube.

A prioridade é específica do YouTube. Ela não altera a fila de outros provedores de download.

### Backup e restauração

- O Tico cria backups automáticos a cada 24 horas para os grupos VIP.
- Cada grupo conserva até cinco cópias recentes.
- `/backupvip` cria uma cópia manual imediatamente.
- `/restaurarvip` restaura a cópia mais recente. Antes disso, o estado atual também é salvo para permitir recuperação.
- Os backups guardam configurações do Tico para o grupo, como prefixo, moderação, regras, boas-vindas e opções de módulos.
- Não são backups de conversas, mensagens, lista de participantes, contas ou carteiras dos usuários.
- Os dois comandos são usados dentro do grupo e exigem que o remetente seja administrador e que o grupo tenha Tico VIP ativo.

### Suporte prioritário

- O responsável pelo grupo VIP abre um chamado pelo privado com `/suportevip DESCREVA O PEDIDO`.
- O chamado é salvo no MongoDB e encaminhado ao responsável do Tico.
- Cada responsável pode manter um chamado aberto por vez. Ele deve aguardar a resolução antes de abrir outro.

## Menu e comandos dos usuários

- `/menuvip`: explica benefícios, limitações, requisitos e todos os comandos do Tico VIP. Está disponível no menu principal e no `/menuadm`.
- `/planos`: mostra valores, condições e instruções de contratação.
- `/pagamento vip`: solicita o Tico VIP no privado.
- `/suportevip MENSAGEM`: abre um chamado prioritário no privado.
- `/backupvip`: cria backup manual no grupo; somente administradores.
- `/restaurarvip`: restaura o backup mais recente no grupo; somente administradores.
- `/paguei CODIGO`: informa que o PIX foi enviado.
- `/statuspagamento [CODIGO]`: consulta pagamentos registrados.
- `/minhamensalidade`: mostra grupos vinculados, plano e vencimento.
- `/transferirgrupo LINK_DO_NOVO_GRUPO`: solicita a transferência de uma assinatura mensal paga. Se houver mais de um grupo ativo, informe também o JID do grupo de origem.

Os comandos de pagamento, mensalidade e suporte são tratados em conversa privada. Os comandos de backup são tratados no grupo.

## Comandos internos do responsável pelo Tico

Só funcionam no privado do número autorizado **+55 65 99335-4137**:

- `/pagamentos`: lista pagamentos aguardando conferência.
- `/confirmarpagamento CODIGO`: confirma um pagamento após a verificação.
- `/recusarpagamento CODIGO`: recusa e avisa o solicitante.
- `/mensalidades`: lista assinaturas e vencimentos.
- `/consultarpagamento CODIGO`: exibe os detalhes de uma solicitação.
- `/vipchamados`: lista chamados VIP em aberto.
- `/vipresolver CODIGO`: conclui um chamado e avisa o cliente.

A autorização usa o JID telefônico confirmado e também aceita o alias PN fornecido pelo WhatsApp quando a mensagem chega identificada por LID. Os comandos administrativos nunca são autorizados em grupos.

## Painel administrativo do Site

A área **Cobrança** do Painel Admin centraliza a gestão do mesmo sistema de assinaturas utilizado pelo bot:

- Indicadores de pagamentos aguardando conferência, assinaturas activas, grupos VIP, vencimentos próximos e recebimentos aprovados no mês.
- Pesquisa, filtros e paginação de pagamentos por estado e tipo (nova contratação, renovação ou transferência).
- Consulta de mensalidades activas/vencidas, plano, responsável, grupo e vencimento.
- Identificação separada dos grupos com Tico VIP permanente, sem mensalidade.
- Aprovação ou recusa de pedidos que estejam em conferência manual.

A aprovação pelo painel reutiliza o fluxo administrativo de cobrança do Tico, incluindo confirmação do PIX, aceitação do convite quando disponível e registo da assinatura. Quando ainda falta um convite válido, o pedido mantém o estado de pagamento aprovado e aguarda o novo link. A recusa também utiliza o fluxo existente e notifica o cliente.

O Painel Admin não confirma PIX automaticamente nem cria uma segunda base de assinaturas. A consulta e as acções passam pela ponte interna HMAC entre a API do Site e o processo do bot. A conferência do recebimento continua manual.

## Grupos com VIP incluído permanentemente

Os grupos cadastrados na configuração de inclusão recebem acesso VIP permanente sem mensalidade. Eles não geram cobrança, não têm vencimento, não são removidos pelo processo de expiração de mensalidades e aparecem como acesso permanente em `/minhamensalidade`.

No momento, a inclusão permanente está configurada para:

- Resenha Obscura — `120363409568918044@g.us`.
- Resenha Obscura 2 — `120363431760137347@g.us`.
- Eitcha — `120363431499204883@g.us`.

Essa inclusão é definida por identificador de grupo numa configuração central; não depende do nome exibido no WhatsApp.

## Renovação e vencimento

O bot avisa no grupo e ao responsável quando faltarem até três dias para o vencimento. Ao vencer, marca a assinatura como expirada, avisa e sai do grupo. Para renovar uma assinatura paga já expirada, o responsável deve enviar novamente o convite no privado e solicitar o plano desejado.

Grupos com VIP incluído permanentemente são excluídos de lembretes, cobranças e rotinas de vencimento.

## Persistência

Solicitações, convites pendentes e assinaturas são salvos no MongoDB nas coleções `ticobillingpayments`, `ticoinviteintents` e `ticosubscriptions`. Backups e chamados VIP são persistidos em `ticovipbackups` e `ticoviptickets`. O estado não depende da memória do processo.
