# Cobrança para adicionar o Tico a grupos

## Valores

- Plano básico: R$ 4,99 por mês.
- Plano com suporte: R$ 6,99 por mês.
- Transferência da assinatura para outro grupo: R$ 1,99 por transferência.

As mensalidades renovam por mês-calendário. A transferência mantém o plano e o vencimento atual; o valor de R$ 1,99 é cobrado uma única vez.

## Chave Pix

Todas as cobranças utilizam a mesma chave Pix do tipo telefone: **+55 65 99335-4137**.

O Tico informa o valor exato da solicitação, mostra a chave na mensagem principal e também a envia isoladamente para facilitar a cópia. No aplicativo do banco, escolha pagamento por chave Pix, selecione o tipo **Telefone**, cole `+5565993354137`, informe o valor indicado e confira os dados do destinatário antes de confirmar.

As antigas variáveis `TICO_PIX_BASIC`, `TICO_PIX_SUPPORT` e `TICO_PIX_TRANSFER` deixaram de ser utilizadas.

## Fluxo de contratação

1. A pessoa pode enviar primeiro o link `https://chat.whatsapp.com/...` no privado ou iniciar pelo comando `/pagamento basico` ou `/pagamento suporte` sem enviar o convite.
2. O Tico cria um código de solicitação e envia o PIX correspondente.
3. Depois de transferir, a pessoa envia `/paguei CODIGO`.
4. O Tico marca a solicitação como aguardando conferência e avisa o responsável.
5. O responsável confere o recebimento e aprova com `/confirmarpagamento CODIGO` ou recusa com `/recusarpagamento CODIGO`.
6. Se a solicitação já contiver o convite, o Tico aceita o link após a aprovação e registra a assinatura.
7. Se a pessoa ainda não tiver enviado o convite, o Tico confirma o pagamento no privado e pede que ela envie o link. Ao receber o convite, o Tico entra automaticamente no grupo e registra a assinatura.

## Comandos dos usuários

- `/planos`: mostra valores e condições.
- `/pagamento`: mostra as opções; com `basico` ou `suporte`, gera uma solicitação.
- `/paguei CODIGO`: informa que o PIX foi enviado.
- `/statuspagamento [CODIGO]`: consulta pagamentos registrados.
- `/minhamensalidade`: mostra grupos vinculados, plano e vencimento.
- `/transferirgrupo LINK_DO_NOVO_GRUPO`: solicita a transferência da assinatura. Se houver mais de um grupo ativo, informe primeiro o JID do grupo de origem.

Os comandos de pagamento e as informações de PIX são tratados em conversa privada.

## Comandos administrativos

Os comandos abaixo só podem ser executados no privado pelo número autorizado +55 65 99335-4137:

- `/pagamentos`: lista pagamentos aguardando conferência.
- `/confirmarpagamento CODIGO`: confirma após a conferência manual.
- `/recusarpagamento CODIGO`: recusa e avisa o solicitante.
- `/mensalidades`: lista assinaturas e vencimentos.
- `/consultarpagamento CODIGO`: exibe os detalhes da solicitação.

A validação usa o JID de telefone confirmado e também aceita o alias telefônico PN fornecido pelo WhatsApp quando a mensagem chegar identificada por LID. Nunca autoriza comandos administrativos em grupos.

## Renovação e vencimento

O bot avisa no grupo e ao responsável quando faltarem até três dias para o vencimento. Ao vencer, marca a assinatura como expirada, avisa e sai do grupo. Para renovar uma assinatura já expirada, o responsável deve enviar novamente o convite no privado e solicitar o plano desejado.

## Persistência

Solicitações, convites pendentes e assinaturas são salvos no MongoDB nas coleções `ticobillingpayments`, `ticoinviteintents` e `ticosubscriptions`. O estado não depende da memória do processo.
