# Contratação online

A área comercial apresenta preços pelo catálogo canônico. A contratação cria pedidos na mesma coleção de pagamentos usada pelo WhatsApp. Não existe gateway, confirmação automática, venda de moedas ou cobrança em nome de outro usuário.

## Rotas da API do bot

Sessão de conta comum obrigatória. Tokens mágicos de perfil e tokens administrativos não dão acesso a esta área. Contas banidas ou sessões revogadas são recusadas. As respostas usam cache privado e não incluem informações internas do usuário, aliases, links de convite, segredos administrativos ou identificadores de instância.

- GET /api/checkout/context — grupos elegíveis onde o cliente é administrador, quando o bot está conectado, e seus pedidos ainda não concluídos.
- POST /api/checkout/orders — cria um pedido. Campos: plan (basic, support ou community), months (1, 2, 3, 6 ou 12), requestKey (identificador único gerado pelo navegador), groupId ou inviteLink opcionais. Se ambos forem informados, precisam corresponder ao mesmo grupo.
- GET /api/checkout/orders/:requestId — consulta do titular.
- POST /api/checkout/orders/:requestId/report-paid — encaminha para conferência manual, sem confirmação ou ativação.
- POST /api/checkout/orders/:requestId/cancel — cancelamento enquanto o pagamento ainda não foi informado.

A resposta de criação contém o pedido e retorna HTTP 201; repetições com a mesma chave e os mesmos dados retornam HTTP 200 sem nova cobrança. O valor é calculado pelo bot, jamais aceito do navegador. A chave Pix oficial é retornada somente ao titular de um pedido que aguarda pagamento.

O modelo utiliza índices únicos para a chave de idempotência e o escopo de contratação pendente (incluindo pagamento aprovado aguardando vínculo/provisionamento). O processo principal serializa criações simultâneas de um mesmo titular, inclusive pelos comandos do bot. Os índices exigem MongoDB 6+; a criação via API aguarda a inicialização do modelo. Antes de publicar, valide a criação dos índices no ambiente de implantação. Não foi executada migração, cobrança ou alteração de dados em produção neste lote.

## Vínculo e conferência

Para um grupo já administrado pelo Tico, a escolha exige confirmação atual de administrador do WhatsApp. O bot somente consulta o convite existente (não revoga nem recria links). Para grupos externos, um link válido comprova que o usuário possui o convite, mas não comprova o papel de administrador. A aprovação permanece manual. Nenhum grupo é ingressado ao criar um pedido ou informar o pagamento.

Também é possível contratar sem informar o grupo. Uma vez aprovado, o pedido mantém a situação de aguardando convite: o titular envia o link pelo WhatsApp, sem pagar novamente, segundo o fluxo existente. Para vincular um convite ao pedido ainda não aprovado basta usar o WhatsApp; um pedido web vinculado a um grupo não pode ser redirecionado para outro grupo.

O plano VIP Comunidade segue as rotinas existentes de criação de uma instância dedicada: a assinatura e o número dedicado são tratados somente depois da aprovação, e os grupos são vinculados posteriormente.

A notificação administrativa é tentativa adicional. Se o socket estiver indisponível, o pedido permanece na fila do painel administrativo; o cliente pode consultá-lo e não deve repetir o Pix. A conferência e aprovação reais continuam exclusivamente com o responsável do Tico. O cancelamento pelo cliente não desfaz uma transferência bancária.

## Central de assinaturas e histórico (Lote 5)

A central usa a mesma sessão autenticada e a identidade PN/LID verificada. GET /api/checkout/subscriptions lista as assinaturas de grupos ativos/vencidos, comunidades e acessos VIP permanentes do titular; \`communityAvailable\` informa se o banco comunitário foi consultado. Se a consulta falhar, a lista de grupos permanece acessível, sem inventar registros. Acessos permanentes não geram cobrança.

GET /api/checkout/history aceita page, limit (máximo 50) e status. Lista exclusivamente os pedidos do titular, incluindo pedidos antigos pelo WhatsApp, renovações, transferências e benefícios gratuitos. O detalhe e as ações existentes de informar pagamento e cancelar antes da conferência continuam nas rotas /orders/:requestId. Após informar pagamento, não se pode cancelar. A chave Pix só aparece em pedido próprio, pago em dinheiro real e ainda aguardando pagamento.

POST /api/checkout/renewals recebe subscriptionId, months, requestKey e, quando necessário, inviteLink. O preço e os descontos vêm exclusivamente da tabela do bot. Renovação ativa não precisa de convite. A reativação de grupo vencido exige convite válido para o grupo original. As renovações comunitárias preservam a instância e o identificador existente. Pedidos antigos de comunidade e reativação podem não ter a informação de tipo semântico adicional; os novos registram purpose=renewal sem mudar o fluxo interno de aprovação.

POST /api/checkout/transfers recebe subscriptionId, inviteLink, requestKey e opcionalmente sourceGroupId. A transferência paga comum custa o valor atual da transferência canônica, preserva o vencimento e só é executada depois da confirmação real do Pix. O destino válido não pode ser o mesmo grupo, ter assinatura existente, ser VIP permanente ou estar reservado por outro pedido pendente. Os índices Lote 4 reservam escopos de origem e destino (multikey, compatíveis com registros antigos escalares), e o mesmo bloqueio financeiro é compartilhado com o WhatsApp.

A transferência gratuita semanal do VIP Comunidade só pode ser iniciada no número dedicado. O Tico verifica o titular, a identidade da instância, o convite e a Comunidade de destino antes de reservar o benefício. Se a informação da Comunidade for insuficiente, não há pedido, reserva ou Pix. Depois da reserva, o pedido de valor zero é processado automaticamente: não requer conferência bancária nem comando administrativo artificial. A execução usa a mesma rotina de ativação e verifica novamente o vínculo do destino. Se houver falha antes da alteração, libera a reserva; se houver resultado parcial incerto, preserva a reserva para reconciliação, sem repetir mudanças. O painel do cliente oferece instrução para usar o número dedicado e não tenta transferir a partir da instância principal.

### Confirmação bancária e ativação

A aprovação humana verifica exclusivamente recebimento do Pix. No momento da confirmação, registra-se reviewedAt/reviewedBy uma única vez; vinculação, renovação, transferência e provisionamento seguem automaticamente no fluxo existente. Se o convite da primeira ativação precisar ser atualizado, o pedido continua aprovado aguardando o novo link. Se outra etapa operacional falhar, o pedido continua com pagamento confirmado e fulfillmentStatus=processing, fulfillmentBlocked=true, sem voltar à fila de confirmação de Pix. O cliente não deve pagar novamente.

Renovações comuns confirmadas e bloqueadas podem ser retomadas automaticamente pela manutenção após cinco minutos, até três tentativas; o identificador do último pedido evita extensão duplicada. Outras ativações bloqueadas que possam ser retomadas com segurança têm a ação administrativa "Retomar ativação" (resume ou /retomarativacao TK-XXXXXXXX), sem nova conferência bancária. Uma transferência com mutação parcial incerta não é repetida automaticamente nem oferece retomada cega: exige reconciliação operacional. Nenhuma ação de pagamento/ativação real foi executada durante os testes.
