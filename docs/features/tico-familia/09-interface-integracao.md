# Tico Família — Fase 9: interface e integração

**Estado:** cutover aplicado e validado na Fase 10.
**Princípio:** um único handler activo por comando, um scheduler activo para o ciclo familiar e um único listener de eventos de participantes.

## 1. Fachada de handlers

O novo módulo src/handlers/familia/index.js compõe os serviços de domínio e expõe os sete comandos públicos já usados pelo Router:

| Comando | Handler |
|---|---|
| !tentarfilho | handleTentarFilho |
| !adotarfilho | handleAdotarFilho |
| !filho | handleVerFilho |
| !familia | handleFamilia |
| !cuidarfilho | handleCuidarFilho |
| !remediofil | handleRemedioFilho |
| !renomearfilho | handleRenomearFilho |

A fachada constrói os repositórios e serviços uma única vez, injecta identidade PN/LID e o Map central de relacionamentos e partilha os serviços de capacidade e ciclo de vida. Os handlers de mensagens não reimplementam regras de negócio: validam entrada, chamam o service e formatam a resposta.

Os módulos internos estão separados por responsabilidade:
- contexto.js: leitura de texto, prefixo e menções;
- grupo.js: confirmação de participantes na metadata actual;
- nascimento.js: resposta do nascimento;
- adocao.js: criação, aprovação, consentimento e cancelamento;
- consultas.js: perfil, família e renomeação;
- cuidados.js: cuidado e compra do remédio;
- mensagens/filho.js: apresentação de atributos e idade.

## 2. Router e compatibilidade pública

O Router não precisou de novos ramos nem de alteração das assinaturas. src/handlers/diversao/index.js passou a obter os sete handlers da fachada ../familia, mantendo os nomes que o Router já invoca. Assim, não há uma segunda rota a responder aos mesmos comandos.

O módulo antigo src/handlers/diversao/filhos.js foi removido após a auditoria de importações e a migração dos testes de helpers privados para os módulos novos. Os modelos, colecções e documentos partilhados foram preservados.

## 3. Ciclo de vida e scheduler

O Runtime chama iniciarAgendador() quando a conexão fica pronta, dentro da guarda schedulersIniciados que já evita duplicação em reconexões.

O novo serviço usa o Tico Scheduler central:
- job estável familia-life-cycle-attributes;
- intervalo de trinta minutos;
- passagem inicial imediata para inicializar documentos antigos sem marcador;
- preventOverlap e unref;
- sem setInterval próprio.

A passagem inicial não penaliza atributos de documentos anteriores: apenas grava ultimaAtualizacaoAtributos quando o campo está ausente. Filhos que já têm marcador recebem o catch-up correspondente ao tempo efectivamente decorrido.

O Runtime usa iniciarAgendador como API única do scheduler familiar; o alias antigo foi removido.

## 4. Listener único de participantes

O listener central group-participants.update não foi duplicado. O bot.js injeta tratarSaidaPessoaAdotada, que encaminha a saída para o CicloVidaService. O serviço remove apenas vínculos adoptivos da pessoa no grupo de origem, usando aliases PN/LID já resolvidos e escopo de grupo. O listener mantém o aviso ao grupo e o tratamento de entrada/saída dos outros subsistemas.

O caminho antigo de remoção directa permanece apenas como fallback de compatibilidade para chamadas do Runtime sem a nova dependência. A inicialização real do bot fornece o serviço Tico Família e, por isso, segue o caminho centralizado.

## 5. Segurança de menções

O handler de adoção só aceita pessoa marcada depois de resolver a menção contra a metadata actual do grupo. O nome público é obtido dessa mesma metadata. Perfis e família apenas mencionam pessoa adoptada quando ela continua presente na lista actual de participantes; aliases ambíguos ou fora do grupo não criam menções.

## 6. Composição de dependências

A composição reutiliza:
- Tico Identity para aliases PN/LID e identidade canónica;
- findRelByJid e o Map de relacionamentos existentes;
- Tico Messages para envio e citações;
- carteira central para saldo e cobrança;
- scheduler central para jobs;
- Modo República para licenças parentais;
- metadata de grupo já centralizada.

Não foram criadas novas colecções, mapas de relacionamento, listeners, sockets ou módulos de carteira.

## 7. Testes de integração

- tests/handlers/familia/handler.test.js: exportação, encaminhamento e mensagens dos sete comandos, consentimento de adoção, renomeação e saldo insuficiente.
- tests/services/tico-runtime-events.test.js: a saída de pessoa adoptada é delegada ao Tico Família quando injectado e mantém o aviso ao grupo.
- tests/handlers/diversao/familia.test.js e adocao.test.js: regressões do Router e dos fluxos públicos.
- suites de serviços e repositórios: concorrência, PN/LID, cooldown, capacidade, transação e catch-up.

Após o ajuste do ciclo de atributos, a regressão direccionada passou **185/185 testes**. A integração MongoDB passou **5/5 em standalone** e **5/5 em replica set**.

## 8. Estado operacional

- Router: ramos e assinaturas mantidos; origem dos handlers trocada no aggregate.
- Runtime: scheduler e listener único injectados.
- Handler antigo: removido depois da validação; sem import ou alias legado activo.
- Dados reais: nenhuma migração ou escrita executada nesta implementação.
- Processo em execução: não foi reiniciado.
- Git: sem commit ou push.
