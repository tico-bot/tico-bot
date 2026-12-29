# Tico Criaturas 2.0 — Lote 3: Exploração, captura e incubação

## Exploração e captura no WhatsApp
- !regioescriatura lista seis regiões regulares e Ruínas do Eco. !expedicao [região] exige administrador; sem argumento conserva a rotação. O evento das Ruínas só pode ser criado explicitamente, no máximo uma vez por sete dias por grupo. Umbravox não entra no spawn normal.
- !expedicao auto on/off/status configura encontros automáticos, desligados por padrão, usando a política de rollout/opt-in já existente, scheduler central, plano, metadata do grupo e estado do socket. Pausa das 22h às 09h de Brasília, intervalo mínimo de 30 minutos e máximo de um encontro ativo por grupo.
- Encontro persistido antes de anúncio ilustrado, no máximo um anúncio por criação; consulta !encontro permanece disponível se a entrega falhar. Ação de sintonia livre, máximo três tentativas por encontro e uma por proprietário, mantida.
- !kitcriatura resgata kit gratuito diário (2 Íris, 1 Aurora, 1 Eclipse; não acumula). !kitcriatura status consulta. !sintonizar [iris/aurora/eclipse] consome uma esfera daquele kit, inclusive na tentativa válida falha, e acrescenta 10/20/35 pontos percentuais, limitados à chance 95%. Nenhum item de Pets ou Prata usado.
- Reserva, consumo de esfera, tentativa e materialização usam o motor de encontro existente dentro de uma transação MongoDB quando há esfera. Em banco sem suporte transacional, esferas não são debitadas e a sintonia livre continua funcionando. Índice de recibo por grupo evita reusar mensagem em encontro diferente.

## Incubação
- !incubarcriatura inicia um ovo gratuito por dia, máximo um ativo por jogador/grupo. !incubadoracriatura mostra progresso por tempo; !chocarcriatura após seis horas. Nenhum progresso por volume de mensagens.
- Ovo tem espécie regular e ID da criatura persistidos desde a criação. Modelo CreatureEgg com índices de unicidade; estado HATCHING recuperável e materializador central compartilhado com captura. Espécie Singular não sai de ovos.
- Fuso de calendário deriva de tempo.js, identidade dos serviços anteriores, formatação e artes compartilhadas. Novos comandos no menu e catálogo públicos centralizados.
- Não houve conexão de produção, ativação, push/deploy ou alteração de moeda. Economia e loja permanente ficam no Lote 6.

## Testes
Integração replica set local descartável verificou concorrência do kit, transação de captura, replay entre encontros, abortar operação sem consumo, eventos, incubação e recuperação após falha. Testes de scheduler confirmam pausa, opt-in, plano e ausência de anúncio duplicado.
