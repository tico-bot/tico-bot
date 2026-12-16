# Investigação: spam com convites de grupo em mensagens especiais do WhatsApp

**Registo:** 14 de dezembro de 2026

**Projeto:** Tico Bot / Anti-link

**Estado:** proteções locais implementadas e testadas para conteúdo de pagamento e envelopes de mensagens associadas. A cobertura do caso que não é entregue à sessão administradora continua condicionada à disponibilidade de uma conta observadora não administradora.

## 1. Comportamento observado

A captura fornecida mostra uma publicação em um grupo cujo rodapé informa **“Somente admins podem enviar mensagens”**. A mensagem contém frases, links `chat.whatsapp.com` para outros grupos e propaganda de um bot. O cabeçalho da bolha indica **“Mensagem de pagamento · Valor indisponível”**.

O relato do usuário é que participantes comuns conseguem visualizar a publicação, enquanto administradores não a veem normalmente. Relatos públicos independentes descrevem mensagens semelhantes que aparecem para uma conta comum e não para a conta administradora. Isso ainda não equivale a uma captura forense do evento original.

## 2. Duas estruturas plausíveis — sem confundir hipótese com causa confirmada

### 2.1 Resposta/filha associada a um anúncio de Comunidade

A documentação oficial do WhatsApp explica que membros podem responder a anúncios no grupo de avisos de uma Comunidade. Administradores recebem notificações e podem apagar ou denunciar respostas; a documentação informa que não é possível desativar as respostas.

Em 30 de outubro de 2026, a Spartto publicou um relato de incidente em uma Comunidade de supermercado: uma resposta de participante a um anúncio teria aparecido como uma mensagem normal no feed de avisos, apesar da configuração de somente administradores. O artigo relata que a Meta não havia confirmado publicamente a causa técnica.

O protocolo usado pelo Baileys possui envelopes como `associatedChildMessage`, além de `groupStatusMessage` e `groupStatusMessageV2`. O próprio Baileys instalado no Tico (versão 7.2.0) inclui esses envelopes na sua função `normalizeMessageContent`. Antes desta alteração, o desembrulhador local do Tico não incluía todos eles. Portanto, uma mensagem filha/associada poderia chegar encapsulada e não ser analisada pelo Anti-link antigo.

Isso é uma hipótese de compatibilidade plausível para mensagens associadas a anúncios, mas não prova que a mensagem da captura utilizou exatamente `associatedChildMessage`.

### 2.2 Mensagem nativa de pagamento com nota textual

A legenda da captura também é compatível com uma mensagem especial de pagamento. No protocolo instalado no Tico, `Message` declara `requestPaymentMessage` e `sendPaymentMessage`; `RequestPaymentMessage` possui `noteMessage`, que é uma mensagem completa e pode incluir texto e links.

Antes da alteração, o Tico reconhecia o envelope de pagamento, mas não percorria de forma segura a nota interna para encontrar URLs. Isso permitia que o marcador externo fosse reconhecido sem que os links do corpo aninhado fossem submetidos à política do Anti-link.

Sem o evento original de `messages.upsert`, não é possível determinar se o caso da captura é um pagamento com nota, uma resposta associada a anúncio ou uma combinação de estruturas.

## 3. Lacunas identificadas no Tico

- A lista local de envelopes não acompanhava a lista usada pelo Baileys 7.2.0; faltavam principalmente `associatedChildMessage`, `pollCreationOptionImageMessage`, `groupStatusMessage` e `groupStatusMessageV2`.
- O extrator de texto não analisava a mensagem de nota aninhada em `requestPaymentMessage` / `sendPaymentMessage`.
- A regra comum de links apagava links bloqueados, mas convites para outros grupos precisavam de uma ação específica contra o autor para impedir reincidência.
- Uma sessão administradora não consegue analisar um evento que o próprio WhatsApp não lhe entregou.

## 4. Proteções implementadas localmente

1. **Normalização compatível com Baileys:** o Tico agora desembrulha os envelopes de conteúdo listados pelo Baileys, incluindo mensagens associadas/filhas e envelopes de status de grupo.
2. **Inspeção de notas de pagamento:** o Anti-link extrai campos textuais exibíveis em `requestPaymentMessage.noteMessage` e `sendPaymentMessage.noteMessage`, incluindo texto estendido e envelopes temporários.
3. **Links com caracteres invisíveis:** caracteres Unicode de formatação invisível são removidos apenas da cópia usada para análise; a mensagem original não é modificada.
4. **Prevenção de falsos positivos:** mensagens citadas são ignoradas, URLs de mídia/CDN não são tratadas como convites, e referências `@all` ou menções a pessoas não são consideradas links de grupo.
5. **Política preservada:** os links extraídos passam pelas regras e exceções atuais do Anti-link. Mensagens de pagamento sem links não geram punição apenas por serem pagamentos; administradores e links permitidos continuam respeitados.
6. **Convites para outros grupos:** um link não autorizado `chat.whatsapp.com` (ou anúncio detectado como migração de grupo) provoca tentativa de remoção do autor e de apagamento da mensagem original. Links externos não relacionados a convites continuam sujeitos à regra comum de remoção da mensagem.
7. **Resultado transparente:** as mensagens de moderação diferenciam remoção confirmada, falha ao remover o autor e falha ao apagar a publicação. O Tico não declara que expulsou alguém sem confirmação do WhatsApp.

As proteções aplicam-se quando o conteúdo é efetivamente entregue ao socket do Tico e chega ao roteador.

## 5. Limite de cobertura: eventos ocultos para a sessão administradora

Se o WhatsApp não entregar a publicação à sessão do Tico conectada como administradora, o processo não recebe um `messages.upsert` com a chave, o autor e o conteúdo. Nesse cenário, nenhuma regra local do Anti-link consegue inspecionar nem apagar a publicação que não recebeu.

Para cobrir também esse cenário, seria necessária uma **segunda sessão WhatsApp observadora, participante comum e autorizada pelo proprietário do grupo**. Ela receberia as mensagens visíveis aos membros comuns, analisaria convites e enviaria uma ocorrência validada à sessão administradora do Tico, que tentaria apagar a publicação e aplicar a moderação. Essa arquitetura exige pareamento de outra conta, autenticação entre as sessões, proteção contra eventos forjados, reconciliação de JIDs e testes reais.

Nenhuma segunda conta foi fornecida, pareada ou ativada nesta alteração. Portanto, não se afirma que todo bypass de visibilidade para administradores esteja eliminado. A correção atual fecha lacunas de parsing e de moderação dos eventos que o Tico recebe.

## 6. Testes locais

Os testes cobrem:
- links em `requestPaymentMessage.noteMessage` e `sendPaymentMessage.noteMessage`;
- envelopes temporários e mensagens associadas/filhas;
- links com caracteres invisíveis no endereço;
- exclusão de URLs de mídia e links encontrados apenas em mensagens citadas;
- convites de grupo estruturados e URLs `chat.whatsapp.com`;
- tentativa de remover o autor e apagar a mensagem de convite;
- pagamentos sem links, links autorizados e isenção de administradores;
- preservação das exceções existentes do TikTok, Instagram e NGL.

A validação foi feita com fixtures simuladas. Ainda é necessário capturar um evento real do caso da captura para confirmar qual envelope o WhatsApp entrega ao Baileys.

## 7. Pesquisa complementar: relatos de mensagens invisíveis para administradores

**Consulta complementar:** 14 de dezembro de 2026.

A afirmação de que uma conta comum conseguiu ver mensagens que a conta administradora não recebia normalmente tem suporte em mais de um relato. As fontes não têm todas o mesmo peso: há um teste comparativo relatado pelo próprio administrador no Reddit, uma reportagem local que entrevistou a responsável por uma campanha atacada e um relato de incidente acompanhado por uma empresa que administrava comunidades. Nenhuma dessas fontes, isoladamente, identifica o mecanismo interno do WhatsApp.

### 7.1 Reddit: teste com uma segunda conta comum

No tópico publicado em **14 de abril de 2026**, em r/whatsapp, o autor relata ataques em vários grupos configurados para permitir mensagens somente a administradores. Ele afirma que os golpistas conseguiam publicar links e que as mensagens não apareciam na conta administradora, embora fossem visíveis aos membros comuns.

O detalhe mais importante está na resposta do próprio autor: depois de lhe perguntarem se tinha uma captura de tela, ele explicou que entrou nos grupos com **um segundo número sem privilégios administrativos** e viu o ocorrido diretamente. Para conseguir apagar o link, teve de promover temporariamente esse segundo número a administrador, porque a conta que já era administradora não conseguia visualizar a publicação. Esse é o relato que dá suporte específico à afirmação sobre a comparação entre duas contas.

Outros participantes do mesmo tópico relataram experiências semelhantes:
- Um membro disse ter visto um link suspeito publicado por uma pessoa que havia entrado no grupo naquele dia, apesar da restrição a administradores.
- O autor disse que, em um dos períodos, mais de 30 contas suspeitas entraram em seus grupos ao longo do dia e publicaram links. Segundo ele, alguns perfis copiavam nome e foto de administradores, mas usavam outro número de telefone.
- Um participante brasileiro relatou que passou pelo mesmo problema em duas ocasiões.
- O autor disse ter comunicado o caso ao suporte do WhatsApp, mas recebeu apenas uma resposta automática.

O tópico recebeu novos comentários em **11 de novembro de 2026**: um usuário mencionou um golpe semelhante em um grupo oficial da G4 Educação; outro descreveu três ataques consecutivos em uma Comunidade, com mensagens que os administradores não conseguiam ver. Em comentários posteriores, participantes discutiram o uso do SendFlow. Essa associação não está comprovada: há participantes que suspeitam da coincidência, outros dizem ter ouvido casos com ferramentas diferentes, e um usuário afirmou que sofreu o problema sem usar SendFlow. Em um comentário marcado como aproximadamente dez dias antes da consulta de 14 de dezembro, outro participante também disse que o caso ocorreu em sua Comunidade embora não utilizasse nenhuma dessas ferramentas.

**Leitura da fonte:** o depoimento do autor é um teste comparativo em primeira mão com duas contas, mas continua sendo um relato comunitário. O tópico não inclui pacote de diagnóstico, captura de tráfego, registro bruto do WhatsApp ou confirmação da Meta. As referências a perfis copiados, múltiplos números e ferramentas de gestão descrevem o contexto relatado, não provam como a falha foi explorada.

### 7.2 Campo Grande News: dois incidentes em grupos de uma campanha

Em **24 de julho de 2026**, o Campo Grande News publicou a reportagem *Golpistas usam links falsos para simular pré-venda de aplicativo gastronômico*. O caso envolveu a campanha CG em Dobro, que usava grupos e Comunidades do WhatsApp para comunicar informações sobre o lançamento.

A reportagem entrevistou Bruna Vitória Borges Gasparini, uma das responsáveis pelo projeto. Ela disse que criminosos enviavam mensagens que pareciam ter sido publicadas por administradores, com links falsos de pagamento, e que algumas dessas mensagens ficavam ocultas para os próprios responsáveis pelos grupos. A fala publicada é explícita: **“São mensagens que nós não conseguimos visualizar e que contêm links de pagamento.”**

A matéria informa que foram identificadas **duas mensagens fraudulentas em grupos diferentes e em períodos distintos**, aproximadamente uma semana entre a primeira e a segunda tentativa. A responsável disse que pelo menos três pessoas relataram pagamentos de valores próximos de R$ 90 e R$ 97. O caso foi encaminhado à Meta; a equipe apagou as publicações quando tomou conhecimento e removeu os responsáveis.

**Leitura da fonte:** é uma reportagem jornalística com entrevista identificada e descrição de incidentes concretos. A afirmação sobre visibilidade vem da responsável pelo projeto, não de uma análise técnica independente do protocolo. A matéria diz que os criminosos usavam uma plataforma capaz de publicar nos grupos/comunidades sem autorização administrativa, mas não identifica nem comprova qual plataforma ou vulnerabilidade foi utilizada.

### 7.3 Spartto: resposta a anúncio aparecendo como publicação normal

Em **29 de outubro de 2026**, uma rede de supermercados acompanhada pela Spartto identificou uma oferta falsa nos avisos de várias Comunidades. O artigo foi publicado em **30 de outubro de 2026**. A publicação prometia R$ 1.000 em compras por R$ 197 e apareceu apesar de os avisos estarem configurados para publicação exclusiva de administradores.

Segundo a análise relatada pela Spartto, o autor era um membro comum que respondeu a um anúncio. Respostas a anúncios são uma função legítima das Comunidades, mas, em uma das comunidades afetadas, a resposta não ficou visualmente dentro do anúncio: apareceu para os participantes como se fosse uma publicação normal no feed de avisos. O artigo ressalta que mensagens podem aparecer de forma diferente para o administrador e para o cliente, e orienta pedir capturas de tela aos membros quando houver suspeita.

A equipe apagou as mensagens, removeu os números e reportou o caso à Meta pelo programa de recompensa por falhas em **30 de outubro de 2026**, anexando capturas e horários. Depois, ativou uma proteção que apaga automaticamente mensagens nos avisos enviadas por não administradores e gera alertas para a equipe. A própria Spartto esclarece que a Meta não havia reconhecido publicamente o problema e que o mecanismo exato permanecia sem confirmação.

**Leitura da fonte:** é um relato operacional de um fornecedor que acompanhou um incidente real e diz ter preservado capturas e horários. Ele reforça a hipótese de respostas a anúncios apresentadas incorretamente, mas não demonstra que todos os casos relatados no Reddit ou no Campo Grande News tenham a mesma origem.

### 7.4 O que a documentação oficial permite distinguir

A documentação oficial do WhatsApp confirma que, em grupos de avisos de Comunidades, **somente administradores podem enviar anúncios, mas os membros podem responder e reagir a eles**. O administrador recebe uma notificação quando um membro responde e pode apagar ou denunciar a resposta. O WhatsApp também informa que não é possível desativar as respostas.

Isso é importante porque nem toda atividade de um membro em um grupo de avisos é, por si só, uma violação: uma resposta legítima a um anúncio é permitida. O comportamento relatado nas fontes é diferente e anormal: uma resposta teria aparecido como se fosse uma publicação independente, ou uma publicação/link teria ficado visível para membros comuns mas não para a conta administradora.

### 7.5 Avaliação da evidência

- **Bem sustentado como fenômeno relatado:** existem relatos de mais de uma data e contexto, em países e comunidades diferentes, descrevendo membros não administradores publicando links em espaços restritos e administradores sem conseguir ver as mesmas mensagens.
- **Evidência direta mais relevante:** no Reddit, o administrador relata ter comparado uma conta administradora com uma segunda conta comum, ter visto a mensagem pela segunda e ter precisado promover essa conta para apagá-la.
- **Corroboração jornalística:** o Campo Grande News entrevistou uma responsável que relatou mensagens ocultas para os administradores em dois incidentes; a Spartto descreveu uma resposta de membro que apareceu como publicação normal e diferenças entre o que administradores e clientes viam.
- **Mecanismo ainda não confirmado:** nenhuma das fontes publicou uma captura de protocolo, evento bruto de `messages.upsert`, sequência reproduzível ou análise técnica que prove se a causa é uma resposta associada a anúncio, uma mensagem de pagamento, uma integração de terceiros ou outra falha.
- **SendFlow não é causa comprovada:** a discussão no Reddit registra coincidências e suspeitas, mas também relatos de casos sem SendFlow ou com outras ferramentas. O documento não atribui a vulnerabilidade a esse serviço.
- **Posição oficial:** nesta pesquisa não localizei um comunicado ou aviso de segurança público da Meta que reconheça especificamente esse comportamento. A Spartto diz ter reportado o caso pelo programa de recompensa por falhas; os participantes do Reddit relatam contatos com o suporte, mas não publicam uma confirmação técnica da empresa.

A evidência, portanto, sustenta a existência de **incidentes reportados de mensagens que membros comuns veem e administradores não veem**, inclusive um teste comparativo descrito em primeira mão. Ela não permite afirmar que todos os incidentes compartilham uma única vulnerabilidade nem identificar com certeza o envelope protobuf responsável.

### 7.6 Consequência para a arquitetura do Tico

A conclusão prática permanece: uma única sessão conectada como administrador não oferece observabilidade completa se o WhatsApp apresenta ou entrega conteúdo de forma diferente para outras contas.

Uma sessão observadora não administradora é uma proposta de cobertura, não uma correção já ativada. Para validar a hipótese no Tico, a próxima captura deve registrar, com dados pessoais e links sensíveis redigidos:
- a chave da mensagem e o JID do grupo;
- o identificador do participante, preservando PN/LID de forma consistente;
- os campos superiores de `message` e os envelopes aninhados;
- `contextInfo`, a referência ao anúncio/pai e o tipo de associação, quando existirem;
- o horário e o resultado visto pela conta observadora e pela sessão administradora.

A comparação desses eventos poderá determinar se o caso concreto chega como `associatedChildMessage`, resposta associada a anúncio, `requestPaymentMessage` ou outra estrutura. Até obter esse registro, a correção atual deve ser entendida como cobertura dos formatos já identificados, e não como prova de que o bypass completo foi eliminado.

## 8. Referências

- Reddit, r/whatsapp — [Users bypassing the “Only Admins can send messages” in groups. Also hiding messages from administrators](https://www.reddit.com/r/whatsapp/comments/1skvo44/users_bypassing_the_only_admins_can_send_messages/), tópico iniciado em 14 de abril de 2026; comentários de abril, novembro e dezembro de 2026. Relato comunitário; o teste com segunda conta é declarado pelo autor.
- Campo Grande News — [Golpistas usam links falsos para simular pré-venda de aplicativo gastronômico](https://www.campograndenews.com.br/cidades/capital/golpistas-usam-links-falsos-para-simular-pre-venda-de-aplicativo-gastronomico), 24 de julho de 2026.
- Spartto — [Golpe na comunidade do WhatsApp: mensagem sem ser admin nos avisos](https://spartto.com.br/blog/golpe-avisos-comunidade-whatsapp-supermercado), incidente de 29 de outubro e artigo de 30 de outubro de 2026. Relato de fornecedor que acompanhou o caso; não é confirmação oficial da Meta.
- WhatsApp Help Center — [About community announcements](https://faq.whatsapp.com/582420703681043).
- WhatsApp Help Center — [About community announcements for admins](https://faq.whatsapp.com/742237357891080).
- Baileys — [normalizeMessageContent](https://github.com/WhiskeySockets/Baileys/blob/master/src/Utils/messages.ts).
- Baileys — [Issue sobre associatedChildMessage](https://github.com/WhiskeySockets/Baileys/issues/1872).
- WAProto — [Esquema de mensagens](https://github.com/FinzzCloud/Baileys/blob/main/WAProto/WAProto.proto).

**Conclusão:** a afirmação sobre uma segunda conta comum ver mensagens que a conta administradora não via está documentada no relato em primeira mão do Reddit. O Campo Grande News e a Spartto fornecem corroboração independente de incidentes semelhantes em comunidades brasileiras, incluindo diferenças de visibilidade e respostas a anúncios que apareceram como publicações normais. O fenômeno merece ser tratado como real para fins defensivos, mas sua causa técnica única continua sem comprovação pública. O Tico já inspeciona formatos de pagamento e de mensagens associadas quando os recebe; cobrir eventos não entregues à sessão administradora ainda depende de uma sessão observadora e de uma captura comparativa real.

## 9. Investigação aprofundada: mecanismos internos, falhas conhecidas e hipóteses técnicas

**Consulta:** 14 de dezembro de 2026.

**Escopo:** documentação pública do WhatsApp/Meta, avisos de segurança, pesquisa acadêmica, issues do Baileys e leitura estática do código atual do Tico. Não foram enviados stanzas, mensagens manipuladas ou chamadas de exploração a contas reais.

### 9.1 Como funcionam as respostas nos grupos de avisos

É essencial distinguir **publicar um anúncio novo** de **responder a um anúncio existente**. O WhatsApp documenta que somente administradores podem publicar anúncios no grupo de avisos de uma Comunidade, mas membros comuns podem responder e reagir. A Meta descreveu as respostas como agrupadas e minimizadas junto do anúncio original para reduzir a desorganização do feed.

Isso oferece uma explicação legítima para parte das diferenças visuais: uma resposta pode estar recolhida ou visualmente associada ao anúncio pai, em vez de aparecer como uma publicação convencional. Um participante que não expanda as respostas pode concluir que não existe mensagem; outro cliente ou versão do aplicativo pode apresentar a resposta de modo diferente.

Essa explicação, porém, não basta para explicar uma resposta que apareça como publicação independente no feed de avisos, nem um caso em que uma conta comum receba conteúdo e a conta administradora não receba o mesmo evento. Esses sintomas exigem comparação entre as contas e confirmação do comportamento do servidor.

### 9.2 Respostas e mensagens filhas usam estruturas especiais

Há indícios técnicos de que respostas a anúncios e interações relacionadas não são simples mensagens de texto:

- Na issue #857 do Baileys, aberta em 10 de junho de 2024, um desenvolvedor relatou que respostas e reações a mensagens de anúncios funcionavam quando enviadas pelo cliente oficial, mas não pelo método normal de envio do Baileys. A discussão inclui uma captura com metadados de contexto e segredo da mensagem, e comentários sobre o uso de extensões criptográficas de mensagem.
- Na issue #1872, aberta em 6 de outubro de 2025, foi relatado que conteúdo de mídia dentro de associatedChildMessage não era alcançado pela normalização comum. Foi necessário desembrulhar o envelope de mensagem filha para alcançar o conteúdo interno.

Essas issues não provam uma falha de autorização no WhatsApp. Elas mostram que respostas associadas a anúncios podem usar metadados e envelopes que um consumidor superficial não identifica.

**Situação no Tico:** o arquivo src/utils/message-content.js já desembrulha associatedChildMessage e outros envelopes conhecidos. Isso fecha uma lacuna importante de parsing, mas não garante que todo formato futuro seja reconhecido. A lista de envelopes e o protobuf precisam continuar a ser comparados com versões recentes do Baileys.

### 9.3 Vulnerabilidade crítica atual no Baileys: envenenamento de identidade LID → PN

Em **14 de dezembro de 2026**, foi publicado o aviso **GHSA-gr39-hf76-ppfv**, classificado como **Crítico**, com pontuação CVSS 9,3. O intervalo afetado é Baileys **a partir da versão 7.1.1 e anterior à 7.2.2**. A versão corrigida indicada pelos mantenedores é **7.2.2**.

A versão efetivamente instalada no Tico foi consultada no próprio projeto com npm ls: **@whiskeysockets/baileys 7.2.0**. Portanto, a instalação está dentro do intervalo vulnerável.

Em termos gerais, o aviso descreve uma falha no processamento de uma sinalização de chamada recebida: o cliente podia aceitar uma associação entre um identificador LID e um identificador de telefone PN sem validar adequadamente a origem da sinalização e a relação entre as identidades. Isso pode envenenar a resolução LID/PN no cliente e levar à atribuição incorreta de autoria ou a personificação de mensagens.

**Atenção à distinção:** essa é uma vulnerabilidade da biblioteca cliente Baileys usada pelo Tico, não um CVE do aplicativo oficial do WhatsApp. Ela não prova que o WhatsApp permita a um membro comum publicar um anúncio novo em um grupo restrito, nem explica automaticamente por que uma mensagem seria visível apenas para membros. Contudo, é diretamente relevante para a confiança do Tico na identidade de quem enviou cada mensagem.

### 9.4 Relação concreta com o código do Tico

A leitura estática do código encontrou este caminho de identidade:

1. **src/utils/identity.js — getSenderJid():** em grupos, usa msg.key.participant como remetente principal.
2. **src/utils/identity.js — getAlternateSenderJids():** recolhe campos como participantPn, senderPn, senderLid e participantLid, normaliza os identificadores e descarta algumas situações ambíguas.
3. **src/utils/identity.js — registrarLidEMapping():** quando encontra um LID e um PN únicos no objeto da mensagem, tenta persistir esse par no MongoDB.
4. **src/models/LidMapping.js:** a coleção mantém o campo LID com índice único. A rotina de gravação atual tenta inserir o par observado; se já existir um LID associado a outro PN, o índice pode rejeitar a nova gravação, e a exceção é ignorada pela rotina.
5. **src/handlers/grupo/helpers.js — isAdmin():** verifica o remetente e seus aliases contra os participantes da metadata do grupo. Se não encontra uma correspondência direta, expande os aliases através da camada central de identidade e volta a comparar.
6. **src/router.js:** o Anti-link usa o resultado de isAdmin() para decidir se o remetente é administrador e, portanto, se fica isento de determinadas regras.

**Risco plausível, ainda não reproduzido:** se a identidade entregue pelo Baileys estiver adulterada, o Tico pode atribuir a mensagem à pessoa errada. Dependendo da combinação de campos PN/LID e da metadata recebida, isso pode gerar uma falsa isenção administrativa ou uma punição incorreta de alguém legítimo. O aviso do Baileys confirma a possibilidade de envenenamento de identidade no cliente; a leitura do código mostra que o Tico consome essa identidade em decisões de moderação. Não foi demonstrado que a cadeia completa já tenha ocorrido no Tico.

A coleção LidMapping do Tico e o armazenamento interno de identidade do Baileys são componentes diferentes. A análise não afirma que o sinal de chamada descrito no aviso altere diretamente a coleção Mongo. O risco local identificado é que pares PN/LID recebidos no objeto de mensagem podem ser persistidos e depois usados para resolução de identidade. Se um vínculo incorreto for o primeiro a ser persistido, o índice único pode impedir um vínculo concorrente diferente até que haja correção controlada.

### 9.5 Outros avisos do Baileys: contexto, não causa demonstrada

O aviso **GHSA-qvv5-jq5g-4cgg / CVE-2026-48063**, publicado em 20 de maio de 2026, descreveu falsificação de eventos messages.upsert e corrupção de estado por mensagens de protocolo especialmente construídas. O intervalo vulnerável era anterior à correção 7.0.0-rc12 (ou à correção correspondente da linha 6.x). O Tico está na versão 7.2.0, portanto fora do intervalo afetado descrito nesse aviso.

Outros avisos publicados em dezembro de 2026 descrevem problemas em versões até 7.0.1, corrigidos em 7.0.2, incluindo validação do handshake Noise, reenvio de mensagens recebidas através de retry receipts, falhas de processo causadas por entradas malformadas e problemas de validação de mídia. Esses avisos não devem ser confundidos com a falha LID/PN que afeta a linha 7.2.x até 7.2.1.

Esses problemas reforçam que o cliente não deve confiar cegamente em eventos recebidos, mas não explicam diretamente a discrepância de visibilidade relatada.

### 9.6 Avisos oficiais de segurança do WhatsApp/Meta

Foram consultadas as páginas públicas de avisos de segurança do WhatsApp para 2025 e 2026. Entre os problemas listados em 2026 estão falhas de validação de mensagens de detalhes de pedidos no Android, respostas de anúncios Click to WhatsApp com validação incompleta de URL externa, respostas relacionadas a Instagram Reels e validação de anexos no Windows.

Os avisos de 2025 também incluem problemas de validação de respostas ricas, sincronização de dispositivos vinculados e falsificação de anexos.

Essas vulnerabilidades são relevantes para a segurança geral do ecossistema, mas as descrições públicas consultadas não as relacionam a um membro comum conseguir publicar um anúncio independente em um grupo somente para administradores, nem ao administrador deixar de receber a mesma mensagem que outros membros recebem.

**Resultado da pesquisa pública:** até 14 de dezembro de 2026, não foi localizado um CVE ou comunicado oficial da Meta que reconheça especificamente o comportamento descrito neste documento. A ausência de um aviso público não prova que não exista uma falha; significa apenas que não há confirmação pública específica identificada nesta pesquisa.

### 9.7 Limitação de segurança na gestão de membros: pesquisa acadêmica

O artigo *Formal Analysis of Multi-Device Group Messaging in WhatsApp*, de Martin Albrecht, Benjamin Dowling e Daniel Jones, apresentado no EUROCRYPT 2025, analisa formalmente parte do protocolo de grupos e dispositivos vinculados. O trabalho discute limitações nas garantias de consistência e integridade da composição de grupos, que depende da infraestrutura do servidor.

O cenário de risco estudado envolve um servidor comprometido ou malicioso, capaz de interferir na composição do grupo e introduzir participantes que poderiam receber mensagens. Isso é uma questão de confiança na infraestrutura e de segurança do protocolo de associação a grupos. Não demonstra que um membro comum, sem controle do servidor, consiga publicar mensagens como administrador.

A resposta pública do WhatsApp citada pela reportagem do King's College London destaca notificações de entrada de novos participantes e a possibilidade de ativar notificações de mudanças de código de segurança. Essas medidas podem ajudar a perceber alterações na composição do grupo, mas não provam nem corrigem o comportamento específico investigado aqui.

### 9.8 Matriz de hipóteses após a investigação

| Hipótese | Compatibilidade com os relatos | Evidência que falta |
|---|---|---|
| Resposta legítima a anúncio apresentada de forma recolhida ou fora do agrupamento | Alta para Comunidades; respostas são oficiais e a Spartto relatou uma resposta apresentada como publicação normal | Captura simultânea da interface, com a resposta expandida, e do evento recebido em ambas as contas |
| Mensagem filha/associada cujo conteúdo não é lido por parsers superficiais | Alta para explicar falhas de bots que não desembrulham envelopes | Identificar o envelope real no evento original; o Tico já cobre os envelopes conhecidos |
| Mensagem nativa de pagamento com nota contendo links | Compatível com a captura inicial e com o esquema protobuf | Obter o objeto messages.upsert original e confirmar os campos de pagamento |
| Identidade PN/LID adulterada na biblioteca Baileys | Alta relevância para atribuição do autor e isenção administrativa do Tico; vulnerabilidade crítica confirmada na versão 7.2.0 | Atualizar para versão corrigida, auditar vínculos e validar a resolução sem exploração ativa |
| Falha no servidor WhatsApp que distribui ou apresenta conteúdo diferentemente por conta | Compatível com relatos de visibilidade, mas sem mecanismo público confirmado | Comparação de IDs, horários e eventos nas duas contas, além de resposta da Meta |
| Integração externa, dispositivo vinculado ou conta comprometida | Possível em incidentes isolados, mas não comprovado como causa comum | Identificar a origem real da publicação e verificar dispositivos e serviços autorizados |

### 9.9 Plano de validação defensiva em ambiente controlado

A próxima etapa deve ser uma comparação controlada, sem experimentar payloads de exploração em grupos reais:

1. Criar uma Comunidade/grupo de teste com autorização dos participantes, usando uma conta administradora, uma conta comum observadora e o Tico.
2. Confirmar os cargos e a configuração do grupo. Publicar um anúncio inofensivo e responder a ele com texto normal.
3. Verificar em ambos os clientes se a resposta aparece agrupada/minimizada ou como publicação independente. Expandir manualmente o conjunto de respostas antes de concluir que a mensagem está ausente.
4. Repetir com conteúdo sintético e inofensivo que reproduza apenas a estrutura de uma mensagem especial, sem links maliciosos ou solicitação de dinheiro.
5. Registrar para cada conta o ID da mensagem, JID do grupo, tipo de messages.upsert, participante, campos PN/LID disponíveis, envelopes de message, referência ao anúncio pai e horário.
6. Comparar se a conta administradora e a observadora receberam o mesmo ID e conteúdo. Se o evento não chegar a uma sessão, guardar também a captura da interface e o horário exato.
7. Redigir telefones, JIDs completos, messageSecret, chaves Signal, mediaKey, credenciais e conteúdo privado. Esses dados não devem ser guardados em logs gerais nem publicados.
8. Repetir a comparação com Baileys atualizado e, quando possível, com clientes oficiais recentes. Não usar a sessão de produção para testar stanzas manipuladas.

**Critério de interpretação:**
- Se as duas contas recebem o mesmo ID, mas a interface apresenta a resposta de maneira diferente, a investigação deve concentrar-se no agrupamento e na apresentação da resposta.
- Se somente a conta comum recebe um ID que não aparece na sessão administradora, há uma diferença efetiva de distribuição/sincronização a documentar e reportar à Meta.
- Se o Tico recebe a mensagem, mas resolve o autor de maneira diferente da metadata atual do grupo, o foco passa para a identidade LID/PN e para a decisão do Anti-link.

### 9.10 Prioridade e conclusão desta etapa

A versão instalada do Baileys no Tico, 7.2.0, está dentro do intervalo da vulnerabilidade crítica GHSA-gr39-hf76-ppfv. A ação recomendada é atualizar para **7.2.2 ou versão posterior que mantenha essa correção**, validar compatibilidade e os testes de identidade/Anti-link e só depois reiniciar o bot em uma janela controlada. Esta investigação **não alterou dependências, package.json, package-lock.json, sessão WhatsApp nem processo do Tico**.

A correção da dependência é necessária independentemente da origem dos relatos. Para o fenómeno de membros verem mensagens que administradores não veem, a pesquisa aponta para três áreas a investigar em conjunto: respostas a anúncios e a forma como são apresentadas; envelopes de mensagens filhas/pagamento; e integridade da identidade PN/LID na biblioteca cliente. Ainda não existe evidência pública que prove uma única causa técnica comum.

## 10. Referências complementares da investigação técnica

- WhatsApp Help Center — [About community announcements](https://faq.whatsapp.com/582420703681043): permissões e respostas dos membros.
- WhatsApp Help Center — [About community announcements for admins](https://faq.whatsapp.com/742237357891080): notificações, remoção e denúncia de respostas.
- Meta Newsroom — [New Ways to Organize Events in WhatsApp Communities](https://about.fb.com/news/2024/05/events-in-whatsapp-communities/), 1 de maio de 2024: respostas agrupadas e minimizadas.
- Baileys Security Advisory — [GHSA-gr39-hf76-ppfv: Unauthenticated LID-to-PN mapping poisoning via crafted call offer stanza](https://github.com/WhiskeySockets/Baileys/security/advisories/GHSA-gr39-hf76-ppfv), publicado em 14 de dezembro de 2026; crítico, corrigido em 7.2.2.
- Baileys — [Release notes v7.2.2](https://baileys.wiki/release-notes/v7-2-2), 14 de dezembro de 2026: correção de segurança e mudanças da versão.
- Baileys GitHub — [Issue #857: respostas e reações em grupos de anúncios](https://github.com/WhiskeySockets/Baileys/issues/857), aberta em 10 de junho de 2024; discussão sobre metadados de contexto e segredos de mensagem.
- Baileys GitHub — [Issue #1872: mídia dentro de associatedChildMessage](https://github.com/WhiskeySockets/Baileys/issues/1872), aberta em 6 de outubro de 2025; lacuna de normalização de mensagens filhas.
- Baileys Security Advisory — [GHSA-qvv5-jq5g-4cgg / CVE-2026-48063](https://github.com/WhiskeySockets/Baileys/security/advisories/GHSA-qvv5-jq5g-4cgg): falsificação de eventos e sincronização em versões antigas, não afetadas na versão 7.2.0.
- WhatsApp — [Security Advisories 2026](https://www.whatsapp.com/security/advisories/2026?lang=en_US): avisos oficiais de 2026.
- WhatsApp — [Security Advisories 2025](https://www.whatsapp.com/security/advisories/2025?lang=en_US): avisos oficiais de 2025.
- King's College London — [WhatsApp still vulnerable to security flaws discovered almost a decade ago](https://www.kcl.ac.uk/news/whatsapp-still-vulnerable-to-security-flaws-discovered-almost-a-decade-ago), 7 de julho de 2025.
- Albrecht, Dowling e Jones — [Formal Analysis of Multi-Device Group Messaging in WhatsApp](https://eprint.iacr.org/2025/794), EUROCRYPT 2025.

## 11. Correções aplicadas ao Tico após a investigação

**Implementação local:** 14 de dezembro de 2026.

**Estado:** alterações no código e nas dependências aplicadas; testes direcionados aprovados; reinício do processo de produção ainda pendente.

### 11.1 Dependências corrigidas

- **Baileys:** fixado exatamente em **7.2.2**, substituindo 7.2.0. A versão 7.2.2 é a versão corrigida do aviso GHSA-gr39-hf76-ppfv. O release informa que corrige uma falha de segurança e que não removeu nem alterou a API pública.
- **Mongoose:** atualizado para **9.13.5**, com o driver MongoDB 7.9.x compatível, para eliminar os avisos críticos remanescentes no driver da linha 6.x.
- **Dependências transitivas:** o comando de correção compatível atualizou pacotes como `ws` e componentes AWS/XML. A auditoria final do npm terminou com **zero vulnerabilidades conhecidas**.
- **Compatibilidade Mongoose 9:** o único middleware `pre('save')` do projeto foi convertido de callback `next()` para middleware síncrono, preservando o cálculo do nível a partir de XP.

Os scripts específicos de patch do Baileys foram reaplicados após a atualização:
- patch de envio de stickers sonoros: aplicado na versão 7;
- patch de buffer offline: não necessário, porque a linha 7 já contém a proteção equivalente;
- patch de retry/rejeição: não necessário, porque a linha 7 já contém o fluxo protegido.

### 11.2 Autorização administrativa endurecida

O método `isAdmin()` em `src/handlers/grupo/helpers.js` não usa mais os aliases PN/LID que chegam apenas no objeto da mensagem como prova de cargo.

- O identificador principal do remetente precisa corresponder a exatamente um participante retornado pela metadata do grupo.
- A metadata é consultada novamente uma vez quando o cache não encontra o identificador principal, para reduzir falsos negativos causados por cache antigo.
- Se não houver correspondência ou houver ambiguidade, a autorização do grupo falha de forma segura.
- O cargo de administrador é lido do registro confirmado na metadata.
- O ADM Supremo global continua funcional: o PN principal autorizado é aceite diretamente; quando a sessão apresenta um LID, a permissão global exige um vínculo PN/LID persistido com origem `group_metadata`. Um `senderPn` ou `participantPn` isolado nunca concede essa permissão.

### 11.3 Persistência PN/LID endurecida

A função `registrarLidEMapping()` em `src/utils/identity.js` passou a receber o registro de participante validado pela metadata do grupo.

- Um par PN/LID só é gravado se o JID principal da mensagem estiver presente no registro de metadata e esse mesmo registro contiver exatamente um LID e um PN.
- Os campos PN/LID que aparecem apenas no payload da mensagem não criam nem substituem um vínculo.
- Os novos registros guardam `source: 'group_metadata'` e `verifiedAt`.
- Quando a metadata confirma um PN diferente para o mesmo LID, o vínculo antigo pode ser corrigido pelo registro validado.
- A consulta de vínculos usada especificamente para autorizar o ADM Supremo por LID filtra e valida a origem `group_metadata`.

**Dados existentes:** não foi feita limpeza nem migração destrutiva da coleção `LidMapping`. Registros antigos sem `source: 'group_metadata'` continuam armazenados e podem continuar a servir às rotinas não administrativas já existentes, mas não são aceites pela nova verificação de privilégio global por LID. Um vínculo válido será renovado quando o Tico receber uma mensagem cujo participante possa ser confirmado pela metadata do grupo.

### 11.4 Arquivos alterados nesta etapa

- `package.json` e `package-lock.json`: versões corrigidas e lockfile actualizado.
- `src/handlers/grupo/helpers.js`: validação de administrador e privilégio global.
- `src/utils/identity.js`: gravação controlada e consulta de vínculos verificados.
- `src/models/LidMapping.js`: origem e data de verificação do vínculo.
- `src/router.js`: consulta do participante na metadata antes de persistir LID/PN.
- `src/models/CarteiraGrupo.js`: middleware compatível com Mongoose 9.
- `src/utils/identity.alternates.test.js`, `src/handlers/grupo/helpers.identity.test.js` e `src/handlers/grupo/info.idgrupo.test.js`: testes de aliases falsificados, vínculo legado não verificado e preservação do ADM Supremo global.

As alterações anteriores do Anti-link e os seus testes continuam presentes.

### 11.5 Validação executada

- `npm ls @whiskeysockets/baileys mongoose --depth=0`: Baileys 7.2.2 e Mongoose 9.13.5 instalados.
- `npm audit`: **found 0 vulnerabilities**.
- `npm run check`: 534 arquivos verificados, sem falhas de JSON, sintaxe ou marcadores.
- Testes do modelo CarteiraGrupo/XP: **12 aprovados**.
- Bateria focada de identidade, ADM Supremo, comandos administrativos, Anti-link e parsing de mensagens: **113 aprovados, 0 falhas**.
- `git diff --check`: sem erros de whitespace; Git apenas reporta avisos normais de conversão LF/CRLF no Windows.

Mongoose 9 emite avisos de depreciação em alguns pontos antigos do projeto, nomeadamente `validateSync()` e a opção `new` em operações `findOneAndUpdate`. Eles não bloquearam os testes executados e não são vulnerabilidades abertas; ficam registados como manutenção futura para evitar remoções em uma versão principal posterior.

### 11.6 O que ainda não foi feito

O processo WhatsApp que já estava ativo não foi reiniciado. Por isso, embora as versões e os arquivos no disco já estejam corrigidos, o processo em memória continuará a usar as bibliotecas carregadas antes da atualização até um reinício controlado. Nenhuma sessão WhatsApp foi apagada, nenhuma coleção Mongo foi limpa, e não houve commit, push ou deploy.

A correção no cliente Baileys reduz o risco do envenenamento LID/PN; a validação administrativa no Tico acrescenta uma segunda barreira. Isso não comprova, por si só, a causa do bypass de visibilidade do WhatsApp. A comparação entre uma sessão administradora e uma sessão observadora continua necessária para identificar se a mensagem é entregue de forma diferente ou apresentada de forma diferente.

### 11.7 Conferência com o parser de metadata do Baileys 7.2.2

Após a atualização, foi lida a implementação instalada em `node_modules/@whiskeysockets/baileys/lib/Socket/groups.js`, na função `extractGroupMetadata()`. O parser constrói os participantes com:
- `id`: identificador principal do participante;
- `phoneNumber`: telefone PN quando `id` é LID e o servidor fornece `phone_number` válido;
- `lid`: identificador LID quando `id` é PN e o servidor fornece `lid` válido;
- `admin`: cargo extraído do atributo de tipo do participante.

A função local `getParticipantJids()` já reconhece exatamente `id`, `phoneNumber` e `lid`. Assim, a nova validação compara o identificador principal da mensagem com os pares PN/LID da metadata devolvida pelo servidor e exige um único registro correspondente. Isso confirma a compatibilidade estrutural do endurecimento com Baileys 7.2.2.

O parser contém um comentário TODO sobre armazenar os mapeamentos LID. O Tico mantém a sua própria persistência, mas só grava os pares recebidos dentro do registro de metadata validado. A origem `group_metadata` é uma marca da aplicação para distinguir esses vínculos observados em metadata dos registros legados não verificados; não é um campo de segurança fornecido ou assinado pelo WhatsApp.
