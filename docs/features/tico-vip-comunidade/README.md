# Tico VIP Comunidade

## Objetivo

Criar um terceiro plano, recomendado, acima do Plano Básico e do Tico VIP tradicional. A assinatura comunitária reúne os benefícios atuais do Tico VIP e acrescenta uma instância dedicada do WhatsApp, identidade personalizada, mensagens programadas e cobertura de até dois grupos.

## Condições comerciais aprovadas

| Item | Definição |
|---|---|
| Nome | Tico VIP Comunidade |
| Preço original | R$ 19,90 |
| Preço promocional | R$ 11,90 |
| Desconto aproximado | 40% |
| Duração | 1 mês |
| Campanha | Promoção especial de Natal |
| Encerramento da promoção | Ainda não definido |
| Cobertura | Até 2 grupos da mesma comunidade |
| Destaque comercial | Plano recomendado |

O preço de R$ 11,90 cobre um mês e mantém a promoção de aproximadamente 40% sobre R$ 19,90. Para contratações e renovações antecipadas de dois meses ou mais, aplica-se também o desconto progressivo por duração:

| Duração | Desconto adicional |
|---|---:|
| 1 mês | 0% |
| 2 meses | 10% |
| 3 meses | 15% |
| 4 meses | 20% |
| 5 meses | 25% |
| 6 meses ou mais | 30% |

O desconto por duração incide sobre a mensalidade promocional de R$ 11,90. O preço de um mês permanece exatamente R$ 11,90, sem arredondamento adicional. Em pacotes de 2 meses ou mais, somente o total final é arredondado para o múltiplo de R$ 0,10 mais próximo; a economia registrada corresponde à diferença real entre o subtotal e o total cobrado. A mensalidade unitária da assinatura permanece R$ 11,90.

## Benefícios

### Herdados do Tico VIP

- Receber novidades e atualizações primeiro.
- Suporte prioritário e configuração assistida.
- Prioridade na fila de downloads do YouTube.
- Backup automático diário, com até cinco cópias recentes.
- Backup manual e restauração com cópia de segurança prévia.
- Atendimento prioritário pelo sistema de chamados VIP.

### Exclusivos da Comunidade

- Bot personalizado com nome e foto.
- Número de WhatsApp próprio e dedicado à comunidade.
- Mensagens automatizadas programadas.
- Uma assinatura para até dois grupos da mesma comunidade.
- Uma transferência/substituição de grupo gratuita a cada 7 dias, mantendo os dois grupos dentro da mesma Comunidade do WhatsApp. A origem é substituída pelo destino, sem aumentar a quantidade de grupos.
- **Tico Playlist:** playlist pessoal de até 20 músicas por usuário, com salvamento pelo botão do `/play`. Disponível apenas na execução local do Tico, nos grupos vinculados à assinatura; indisponível no Render e no número principal. A documentação técnica está em [tico-playlist.md](./tico-playlist.md).

O número dedicado é uma conta/instância WhatsApp separada. Ele não deve alterar o perfil do número principal.

## Comandos implementados e planejados

Os comandos de comunidade e personalização abaixo já estão ligados ao roteador e cobertos por testes locais. Os comandos de mensagens programadas continuam planejados para o Lote 6.

### Comunidade

- `!comunidade`
- `!comgrupos`
- `!comadd`
- `!comrem`
- `!comlimites`
- `!compainel`
- `!comstatus`
- `!comsuporte`
- `!comnumero COM-XXXXXXXX +55DDDNÚMERO` — cadastro administrativo, apenas no privado, após a aquisição da linha.

### Personalização

- `!botconfig` — consulta a identidade configurada.
- `!botnome <nome>` — altera o nome do perfil.
- `!botfoto` — define a foto a partir de uma imagem enviada com a legenda ou respondida com o comando.

Os três comandos são privados e devem ser enviados ao próprio número dedicado da assinatura. Cada número executa uma instância independente, e o processo identifica automaticamente a assinatura pelo seu `instanceId`; a identidade do remetente ainda é validada contra o titular cadastrado. Não existe listagem nem seleção entre assinaturas de clientes diferentes, e nenhum código `COM-XXXXXXXX` é necessário para personalizar o perfil. A foto é convertida para JPEG e armazenada no banco secundário, limitada a 1 MB. O nome é limitado a 25 caracteres. O comando `!botreset` permanece fora do roteador até que a restauração do perfil padrão seja implementada de ponta a ponta.

### Mensagens programadas

- `!msgadd`
- `!msglista`
- `!msgver`
- `!msgedit`
- `!msgcancel`
- `!msgpausa`
- `!msgretoma`

## Arquitetura de dados e execução

- O cluster Atlas será `cluster0.bv3ycgm.mongodb.net`, utilizando o banco separado `tico_vip_comunidade` (não `tico_discord`).
- A URI é configurada em `TICO_SECONDARY_MONGO_URI`; a senha real não deve ser gravada no código, nesta documentação ou em arquivos versionados.
- O usuário MongoDB precisa ter permissão `readWrite` para o banco `tico_vip_comunidade` no Atlas. A permissão atual em `tico_discord` não garante acesso ao novo banco.
- O número principal permanece na conexão e no banco MongoDB atuais.
- Todos os números secundários compartilham o mesmo banco secundário `tico_vip_comunidade`; não será criado um banco por número.
- Cada assinatura comunitária corresponde a um único número dedicado e a uma única instância, com processo, sessão de autenticação, identidade WhatsApp e dados operacionais próprios.
- **Execução local (implementada):** o processo principal supervisiona cada número dedicado como processo independente no mesmo servidor, com sessão e caminhos de persistência isolados por `instanceId`.
- **Render (topologia definida, integração pendente):** cada assinatura deverá ter seu próprio serviço/servidor Render, configurado com o `instanceId` da assinatura e acesso ao banco secundário compartilhado. O provisionamento, a atualização e o encerramento automáticos desses serviços via API do Render ainda precisam ser implementados; o gerenciador atual usa processos filhos locais.
- Os arquivos locais de sessão, QR Code e persistência ficam sob `Tico-Bot/tico-vip-comunidade/instances/<instanceId>/`, totalmente separados da pasta `Tico-Discord`.
- As coleções operacionais de cada número secundário recebem prefixo do `instanceId`, mantendo os dados separados dentro do mesmo banco. O `groupId` continua identificando cada grupo dentro da instância.
- O cadastro central das assinaturas comunitárias fica numa coleção compartilhada própria, para que o gerenciador reconheça as comunidades independentemente do processo WhatsApp.
- Cada assinatura comunitária terá até dois grupos vinculados, vencimento compartilhado e configurações/backup independentes por grupo.
- A cobrança continuará sendo tratada pelo fluxo financeiro principal; os dados operacionais da instância comunitária serão persistidos no segundo banco.
- A sessão/autenticação WhatsApp será armazenada separadamente por instância, nunca dentro do documento da assinatura.

## Reutilização de componentes existentes

- `src/handlers/financeiro/cobranca.js`: criação de pedidos PIX, conferência manual, estado dos pagamentos, formato de mensagens e cálculo do vencimento mensal.
- `src/handlers/financeiro/tico-vip.js`: verificação de benefícios VIP, invalidação de cache, criação/listagem/limpeza de backups e chamados prioritários.
- `src/services/tico-group-access-policy.js`: política central de acesso dos grupos.
- `src/services/tico-scheduler/`: infraestrutura de agendamento já existente, a avaliar antes de criar um agendador novo.
- `src/utils/identity/identity.js`: normalização de JID e aliases de identidade.
- `src/handlers/financeiro/painel-admin.js`: métricas e listagens financeiras.

## Organização por lotes

### Lote 1 — Fundação (concluído)

- Catálogo central do Tico VIP Comunidade, condições comerciais e comandos.
- Política pura para validar os vínculos de até dois grupos.
- Modelo comunitário criado exclusivamente por uma conexão MongoDB secundária explícita.
- Testes de configuração, política e isolamento do modelo.
- Nenhuma conexão, banco, sessão ou processo em execução é alterado neste lote.

### Lote 2 — Banco secundário e execução multi-instância (concluído)

**Implementado:**
- `src/services/tico-vip-comunidade/conexao-secundaria.js`: gerenciador de uma conexão ao banco secundário compartilhado. A URI precisa indicar um banco diferente do banco principal.
- `src/config/tico-runtime-instance.js`: resolve modo principal/secundário, valida IDs e define caminhos exclusivos em `tico-vip-comunidade/instances/<instanceId>/`.
- `src/services/tico-vip-comunidade/configuracao-processo.js`: prepara cada processo filho com a mesma URI secundária, um `instanceId` próprio e canal IPC.
- `src/services/tico-vip-comunidade/gerenciador-instancias.js`: inicia, lista, monitora, encerra e reinicia processos. Recebe heartbeats, detecta falta de resposta, aplica reinício exponencial (com limite de tentativas) e não reinicia encerramentos intencionais.
- `src/services/tico-vip-comunidade/encerrar-instancias.js`: coordena o desligamento dos processos, cancela reinícios pendentes, aguarda a saída graciosa e usa SIGKILL como último recurso.
- `src/services/tico-vip-comunidade/runtime.js`: consulta o registro central de assinaturas no banco secundário, provisiona somente assinaturas ativas e vigentes que já tenham um número dedicado válido, interrompe instâncias sem elegibilidade e reconcilia a lista de processos. Assinaturas aprovadas sem número permanecem aguardando e não iniciam subprocessos.
- `src/bot.js` e `src/services/tico-runtime/process-lifecycle.js`: o processo principal sincroniza as assinaturas comunitárias ao iniciar. Cada secundário envia heartbeat com o estado de conexão do WhatsApp. No encerramento normal ou fatal do principal, os secundários recebem SIGTERM, têm tempo para desligar e são forçados a encerrar se não responderem; a conexão compartilhada é fechada antes da liberação final do lock.
- `src/services/tico-vip-comunidade/isolamento-colecoes.js`: prefixa as coleções Mongoose operacionais do secundário pelo `instanceId`, antes do carregamento dos modelos. O registro central de assinaturas permanece numa coleção compartilhada, sem prefixo. O processo principal mantém os nomes legados.
- `src/mongoAuthState.js` e `src/utils/runtime/instanceLock.js`: namespaces independentes para autenticação e locks; o principal mantém os identificadores legados.
- `src/utils/persistence.js`: arquivos locais e backups secundários em `tico-vip-comunidade/instances/<instanceId>/`; o principal permanece em `data.json`.
- O `.env` local volta a iniciar como `primary`; o ID secundário é atribuído pelo gerenciador a cada processo filho. A URI do segundo banco permanece configurada apenas para o gerenciador.

**Limite entre os lotes:** o Lote 2 entregou o supervisor de processos e o provisionador a partir de registros comunitários, sem criar cobranças. A criação do pedido, a aprovação manual, a renovação e a manutenção financeira foram integradas no Lote 3. O gerenciamento dos grupos foi concluído no Lote 4; QR Code, autenticação e identidade personalizada permanecem no Lote 5.

A auditoria estática encontrou apenas um acesso nativo direto ao MongoDB no script legado `src/scripts/legacy/listarBancos.js`, usado para consultar metadados administrativos. As consultas e gravações dos modelos da aplicação passam pelo Mongoose.

Os testes simulam conexões, heartbeats e processos filhos. Nenhum processo WhatsApp ou banco real foi iniciado nesta implementação.

### Lote 3 — Cobrança e ciclo de assinatura (concluído)

**Implementado:**

- `src/handlers/financeiro/cobranca.js`: adiciona o Tico VIP Comunidade ao catálogo de planos e ao fluxo PIX já utilizado pelo Básico e pelo Tico VIP. `!pagamento basico`, `!pagamento vip` e `!pagamento comunidade` servem apenas para novas contratações. A renovação de todos os planos é centralizada em `!renovar`.
- `!renovar` aceita `30d` (padrão), `60d`/`2m`, `90d`/`3m`, `5m` e `1a`. Dias precisam ser múltiplos de 30; valores como `36d` são recusados. Se houver várias assinaturas, o titular informa o ID do grupo ou da comunidade. O comando seleciona o plano pelo registo da assinatura e aplica a mesma tabela de descontos progressivos usada nas novas contratações. `!pagamento basico 2m`, `!pagamento vip 3m` e `!pagamento comunidade 6m` também aceitam duração. Um mês não recebe desconto por antecipação; em pacotes, somente o total é arredondado para R$ 0,10 mais próximo. O pedido registra subtotal, percentual, economia efetiva, duração e total congelado, sem recalcular durante a aprovação.
- Assinaturas de grupo ainda vigentes são estendidas a partir do vencimento atual. Para reativar um grupo vencido, exige-se convite atualizado. Comunidades mantêm o mesmo `communityId` e `instanceId`; a mensalidade guardada continua sendo o valor unitário, enquanto o pedido registra o total pago e os meses adquiridos.
- O pedido é gravado na coleção de pagamentos do banco principal, preservando a separação definida na arquitetura. Registra a mensalidade promocional de 1190 centavos, o valor de referência de 1990 centavos por mês, a duração, o subtotal, o desconto adicional por antecipação, a economia efetiva, o total cobrado, campanha `christmas`, `communityId` e `instanceId`. A aprovação aplica à assinatura apenas a mensalidade unitária vigente e estende o vencimento pelos meses comprados.
- O cartão de contratação apresenta o plano recomendado, a promoção especial de Natal, o desconto aproximado de 40%, o valor e a chave Pix atual. A chave Pix é enviada também em mensagem separada para cópia.
- A criação de uma cobrança não exige convite de grupo. O identificador comunitário é gerado antes do pagamento e aparece no pedido.
- A fila de conferência manual, `!paguei`, `!statuspagamento`, `!cancelarpagamento`, `!pagamentos` e `!consultarpagamento` continuam no fluxo existente. O plano comunitário aparece com os seus próprios metadados, sem tratar a comunidade como um único grupo tradicional.
- `!confirmarpagamento` cria ou renova o registo no segundo banco partilhado. A instância só é iniciada se um número dedicado válido já estiver cadastrado. Sem número, a assinatura e os grupos podem ser geridos, mas o provisionamento fica aguardando a aquisição; nenhum subprocesso WhatsApp é iniciado. O pagamento continua aprovado e `fulfillmentStatus` permanece `processing` até a entrega da instância.
- A renovação preserva o mesmo `communityId` e `instanceId`. Se a assinatura ainda estiver vigente, acrescenta ao vencimento atual a quantidade de meses paga; se já venceu, começa o novo período a partir da aprovação.
- A aprovação é idempotente por `requestId`: repetir uma tentativa do mesmo pagamento não estende a assinatura novamente.
- `!minhamensalidade` lista as assinaturas comunitárias do próprio responsável, os grupos vinculados (limite 2), o vencimento e o comando de renovação. `!mensalidades` também inclui as comunidades para o responsável administrativo.
- `src/services/tico-vip-comunidade/runtime.js`: calcula o vencimento mensal, provisiona após aprovação, envia lembrete nos três dias anteriores ao vencimento e encerra a instância quando a assinatura expira.
- Se uma renovação já foi informada e aguarda conferência manual, a manutenção preserva temporariamente o acesso e não encerra a instância antes da decisão.
- `src/handlers/financeiro/painel-admin.js`: DTOs e filtros reconhecem o plano comunitário; as funções de resumo e listagem aceitam uma fonte comunitária injetada, sem abrir conexão secundária implicitamente.

**Limites deste lote:**

- O PIX continua sendo conferido manualmente pelo responsável. Não há integração com um provedor de pagamentos nem confirmação bancária automática.
- O vínculo e a remoção de grupos não fazem parte do fluxo financeiro do Lote 3; foram implementados no Lote 4, com validação da mesma Comunidade do WhatsApp e limite de dois grupos.
- A compra do número dedicado fica para quando houver receita disponível. Até o registo de um número válido, a sincronização não cria processo secundário e os grupos não recebem os benefícios operacionais da instância. QR Code, autenticação, nome e foto personalizados continuam no Lote 5.
- Nenhum banco real, processo WhatsApp ou sessão foi iniciado durante os testes. A permissão `readWrite` do utilizador Atlas para `tico_vip_comunidade` e a primeira conexão real continuam por validar na etapa operacional.

**Validação local:** testes de modelos, cobrança, runtime, painel, rotas, política, conexão secundária e gerenciador foram executados sequencialmente, com 118 testes aprovados. Os testes do runtime usam modelos, conexões e gerenciadores simulados; não fazem pagamentos nem provisionam números reais.

### Lote 4 — Gestão da comunidade (concluído)

**Comandos disponíveis:**

- `!comunidade`, `!compainel` e `!comstatus`: consulta as assinaturas do responsável, vencimento, grupos e situação do número dedicado.
- `!comgrupos [COM-XXXXXXXX]`: lista os grupos vinculados a uma ou mais assinaturas do próprio responsável.
- `!comadd [COM-XXXXXXXX]`: executado dentro do grupo; exige que o remetente seja administrador do grupo e titular da assinatura. O Tico verifica metadata atual do grupo e o campo `linkedParent`, confirma a Comunidade do WhatsApp e só então grava o vínculo.
- `!comrem COM-XXXXXXXX`: remove o grupo atual quando usado dentro dele. No privado, use `!comrem COM-XXXXXXXX ID_DO_GRUPO`.
- `!comlimites`: explica as regras e os limites do plano.
- `!comsuporte`: direciona o cliente ao suporte prioritário herdado do Tico VIP.
- `!transferirgrupo ID_DO_GRUPO_ATUAL LINK_DO_NOVO_GRUPO`: solicita a transferência gratuita semanal de um grupo comunitário. O destino precisa pertencer à mesma Comunidade do WhatsApp (`linkedParent` validado), e o comando deve ser enviado ao número dedicado correto. A solicitação passa pela conferência administrativa; não gera PIX.

**Regras aplicadas:**

- Uma assinatura aceita no máximo dois grupos e ambos precisam pertencer à mesma Comunidade do WhatsApp (`linkedParent` confirmado pela metadata do WhatsApp).
- Só o titular da assinatura pode alterar os vínculos. Para adicionar pelo grupo, o titular também precisa ser administrador daquele grupo.
- Um grupo não pode pertencer a duas assinaturas comunitárias. O modelo tem índice único sobre `groups.groupId`, além da verificação na aplicação.
- As gravações usam compare-and-swap por `__v` e validação Mongoose para impedir atualizações concorrentes que ultrapassem o limite.
- Ao remover o último grupo, o vínculo com a Comunidade do WhatsApp é limpo, permitindo que uma nova comunidade seja escolhida depois.
- Os comandos comunitários foram incluídos na lista restrita de comandos permitidos em grupos gratuitos; a liberação não remove a validação de titularidade nem a verificação de administrador.
- A gestão de vínculos pode ser feita antes da compra do número. Isso não libera os recursos VIP no número principal.
- A transferência gratuita substitui o grupo de origem pelo destino na mesma posição, preservando o limite de até dois grupos e o vencimento da assinatura. O registo do uso semanal é gravado atomicamente com a troca; uma nova transferência gratuita só fica disponível sete dias após a conclusão. Uma solicitação pendente reserva o benefício; a recusa administrativa libera a reserva sem consumir os sete dias. A transferência tradicional de outras assinaturas permanece sujeita à cobrança avulsa de R$ 1,99.
- O acesso VIP dos grupos comunitários, backups automáticos, restauração e prioridade de downloads do YouTube são reconhecidos no processo secundário, com consulta à assinatura central, ao número dedicado válido e à correspondência exata da `instanceId`. Os backups carregam apenas os grupos da própria instância. Os grupos VIP permanentes do número principal não são herdados pelas instâncias secundárias, e uma instância nunca recebe os grupos de outra.
- O suporte prioritário pode ser solicitado pelo número principal enquanto o número dedicado aguarda compra; os chamados continuam no fluxo de tickets VIP.

**Arquivos principais:** `src/services/tico-vip-comunidade/gestao-grupos.js`, `src/services/tico-vip-comunidade/beneficios-vip.js`, `src/handlers/tico-vip-comunidade/`, `src/services/tico-group-access-policy.js`, `src/handlers/financeiro/tico-vip.js` e `src/router.js`.

**Limite deste lote:** não foi comprado nem cadastrado um número. Nenhuma instância comunitária é iniciada até que o número dedicado seja cadastrado. A configuração do QR Code, da sessão e da identidade personalizada continua no Lote 5.

### Lote 5 — Número e identidade personalizados (em andamento)

**Implementado e validado em testes locais:**

- `!comnumero COM-XXXXXXXX +55DDDNÚMERO`: cadastro administrativo somente no privado, normalização do número, bloqueio de troca silenciosa e prevenção de reutilização entre assinaturas.
- Índice único parcial no banco secundário para impedir que o mesmo número seja cadastrado em duas assinaturas.
- `!botconfig`, `!botnome` e `!botfoto`: consulta e personalização privadas, limitadas à assinatura associada ao `instanceId` do número que recebeu o comando; validação de titularidade, assinatura ativa e número dedicado cadastrado. Nunca consultam ou apresentam as assinaturas de outros clientes.
- Foto convertida para JPEG, limitada a 1 MB e persistida no banco secundário. Nome limitado a 25 caracteres.
- Depois de salvar uma alteração, a própria instância que recebeu o comando aplica o novo perfil diretamente ao seu socket WhatsApp. A sessão do número principal e as instâncias dos outros clientes não são tocadas.
- Quando a instância secundária autentica, compara o número do JID do WhatsApp com `dedicatedNumber`, vincula o JID canônico à assinatura e aplica nome/foto. Uma divergência bloqueia a instância e impede reinício automático.
- A falha de atualização de nome/foto na API do WhatsApp é reportada como aviso, sem ser confundida com divergência de número nem derrubar uma autenticação válida.

**Pendente por depender da compra e da operação real:**

- Aguardar disponibilidade financeira e adquirir a linha dedicada. Nenhum número foi comprado nem cadastrado durante esta implementação.
- Executar `!comnumero` após a compra e permitir que a sincronização crie o processo secundário.
- Escanear o QR Code com a linha adquirida e validar a autenticação e a conexão real.
- Adicionar o número dedicado aos grupos já vinculados (com inclusão pelo administrador quando o WhatsApp exigir) e validar a presença nos grupos.
- Confirmar em operação que cada instância recebe apenas os grupos da sua própria `instanceId`.
- Atualizar a cobrança para `fulfillmentStatus: completed` somente após autenticação e conexão reais confirmadas.

Nenhum processo WhatsApp secundário, QR Code, conexão Atlas ou sessão real foi iniciado nesta etapa.

### Lote 6 — Mensagens programadas (implementação local concluída)

**Comandos disponíveis — sempre dentro do grupo que receberá a mensagem:**

- `!msgadd 08:00 Bom dia, pessoal!`: cria uma mensagem diária. O texto pode ter até 1000 caracteres.
- `!msgadd seg,qua,sex 19:30 Lembrete importante`: cria recorrência nos dias escolhidos. Também é possível informar apenas um dia, como `!msgadd sexta 10:00 Aviso`.
- `!msglista`: lista somente os agendamentos do grupo atual.
- `!msgver MSG-XXXXXXXX`: consulta um agendamento pelo identificador curto.
- `!msgedit MSG-XXXXXXXX 08:30 Novo texto`: edita horário e texto; a forma semanal também é aceita.
- `!msgpausa MSG-XXXXXXXX` e `!msgretoma MSG-XXXXXXXX`: pausam e retomam um agendamento.
- `!msgcancel MSG-XXXXXXXX`: cancela sem apagar o histórico.

**Regras e execução:**

- Os comandos funcionam apenas no número dedicado da assinatura, dentro de um grupo vinculado. O remetente precisa ser simultaneamente titular da assinatura e administrador do grupo.
- Cada consulta e alteração é filtrada pelo `instanceId` do próprio processo e pelo JID do grupo atual. Não há listagem global de assinaturas, agendamentos de outros clientes ou conteúdo de outros grupos.
- O modelo `src/models/billing/TicoCommunityScheduledMessage.js` grava na coleção `<instanceId>__ticocommunityscheduledmessages`, no banco secundário compartilhado. A coleção operacional é exclusiva de cada número.
- O recurso reutiliza os módulos centralizados `utils/identity.js`, `utils/identity/jid.js`, `utils/identity/message.js`, `utils/messaging/message-content.js`, `utils/config/tempo.js` e o serviço `services/tico-messages`; não duplica resolução de PN/LID, normalização de JID, leitura do conteúdo nem formatação/envio.
- O horário segue o fuso central do Tico, `America/Sao_Paulo`. Dias aceitos: dom, seg, ter, qua, qui, sex e sab. Sem dia indicado, a mensagem é diária.
- Cada grupo pode ter até 10 agendamentos ativos. O MongoDB reserva cada vaga com índice único, evitando ultrapassar o limite em criações concorrentes. Pausar libera a vaga; retomar precisa reservá-la novamente.
- O executor usa o serviço já existente `src/services/tico-scheduler/`, com varredura a cada 15 segundos e execução somente no processo secundário. A conexão do WhatsApp inicia o ciclo e o encerramento da conexão cancela o agendador.
- Uma chave de ocorrência é reivindicada atomicamente antes do envio, impedindo que reinicializações ou processos concorrentes enviem novamente a mesma ocorrência. Isso oferece comportamento *at-most-once* por horário: se o processo cair depois da reivindicação e antes de enviar, se o envio falhar ou se a instância ficar offline durante o minuto, a ocorrência pode ser perdida e não recebe repetição automática. Não há garantia matemática de entrega exatamente uma vez pela API do WhatsApp.
- O executor consulta apenas a assinatura ativa da própria instância e os grupos que continuam vinculados a ela. Assinatura expirada, número não cadastrado ou grupo desvinculado impedem o envio.

**Validação local:** modelo, autorização, comandos, recorrência, concorrência, pausa/retomada, isolamento e deduplicação foram cobertos por testes automatizados. Nenhum banco real, socket WhatsApp, QR Code ou instância de cliente foi iniciado. A operação real continua dependendo da compra e autenticação dos números dedicados, já pendentes do Lote 5.

### Lote 7 — Integração, documentação e lançamento (integração local concluída)

**Benefícios integrados e regras de elegibilidade:**

- **Suporte prioritário:** `!comsuporte` direciona para `!suportevip <mensagem>`. O fluxo de chamados já aceita as comunidades do responsável pelo número principal, mesmo antes da aquisição do número dedicado. Os grupos comunitários entram no chamado por identidade do titular; o chamado continua privado.
- **Backups:** no processo secundário, os backups automáticos diários agregam somente grupos da assinatura comunitária correspondente ao `instanceId`, com número dedicado válido. Mantêm até 5 cópias por grupo. `!backupvip` e `!restaurarvip` continuam disponíveis a administradores de grupos elegíveis; a restauração cria um backup de segurança antes de aplicar a cópia.
- **Prioridade de downloads:** a fila central do YouTube consulta a elegibilidade VIP. O Tico VIP Comunidade só recebe prioridade na instância secundária correspondente, com número dedicado válido. A tarefa em execução não é interrompida, a fila mantém limite de rajada VIP para evitar starvation do Básico, e os limites/cooldowns do YouTube continuam iguais.
- **Acesso antecipado:** o novo comando administrativo privado `!vipnovidade <mensagem>` envia a novidade por mensagem privada aos titulares com Tico VIP tradicional ou Tico VIP Comunidade ativos. A seleção usa identidade central e deduplica titulares com várias assinaturas. Esta vantagem não exige a compra do número comunitário. O comando informa elegíveis, entregas aceites pelo socket e falhas; falha de uma fonte de assinaturas é sinalizada no resultado.
- **Painel financeiro:** a API autenticada `/api/admin/billing/overview` e `/subscriptions` agora recebe a fonte do banco comunitário compartilhado. O DTO da comunidade indica se o número está configurado, se a identidade da linha já foi autenticada/vinculada e se nome/foto personalizados existem. O resumo separa assinaturas à espera da aquisição do número e à espera da autenticação.
- **Planos e menus:** `!planos` e `!menuvip` descrevem os benefícios comunitários, a transferência semanal gratuita e os descontos de 10% a 30% por contratação antecipada. A seção Tico VIP Comunidade do `/planos` não exibe a linha fixa `DURAÇÃO: 1 mês`. O menu administrativo inclui `!vipnovidade`. O passo de contratação esclarece que aprovar o PIX não inicia um processo antes de o número adquirido ser cadastrado.

**Operação do acesso antecipado:**

1. O responsável do Tico envia em privado `!vipnovidade texto da novidade`.
2. O Tico consulta assinaturas tradicionais e comunitárias ativas e vigentes, normaliza os JIDs pela camada central e envia uma única cópia por titular.
3. O comando retorna um identificador do comunicado, total de destinatários elegíveis, envios aceites pelo socket e falhas.
4. A publicação geral continua sendo decisão manual; o comando não agenda nem publica automaticamente em canais/grupos públicos.

**Validação local:**

- Cobertura automatizada para elegibilidade, deduplicação, expiração, múltiplas assinaturas, falha parcial de consulta, autorização administrativa, entrega do comunicado, integração da API do painel e apresentação dos menus.
- Foram preservadas as integrações anteriores de backup e fila prioritária, com testes de que uma comunidade não ganha prioridade no número principal nem antes do cadastro do número dedicado.
- Nenhum banco real, socket WhatsApp, QR Code, número dedicado ou serviço do Render foi iniciado nesta etapa.

**Limite de lançamento:** a integração de código do Lote 7 está concluída localmente, mas o produto não está pronto para liberação operacional enquanto o Lote 5 continuar pendente. Depois da compra da linha, ainda será necessário cadastrá-la com `!comnumero`, autenticar por QR Code, confirmar o JID autenticado, permitir a entrada do número nos grupos vinculados e validar backups, downloads e mensagens programadas em funcionamento real. Não marcar `fulfillmentStatus: completed` antes dessa verificação.



## Regras de segurança e compatibilidade

- Não alterar nem migrar os dados do banco principal.
- Não compartilhar sessão/autenticação entre números.
- Nunca misturar grupos de comunidades diferentes.
- Exigir verificação central da assinatura e da autorização do administrador.
- Não iniciar subprocesso WhatsApp nem liberar benefícios operacionais do plano comunitário enquanto `dedicatedNumber` estiver vazio ou inválido.
- Preservar integralmente os planos Básico e Tico VIP atuais.
- Não armazenar credenciais ou arquivos de autenticação WhatsApp nos documentos de assinatura.
- Não iniciar novos números nem modificar bancos reais durante testes locais.
