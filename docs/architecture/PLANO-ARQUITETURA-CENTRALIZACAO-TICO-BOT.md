# Diagnóstico e plano de arquitetura — Tico Bot

**Data do levantamento:** 15 de dezembro de 2026

**Estado:** execução incremental; seis etapas de centralização implementadas e validadas parcialmente por baterias direcionadas. O bot não foi reiniciado.

## 1. Escopo e limites

Este documento trata exclusivamente da arquitetura interna do **Tico Bot**, sobretudo do processo WhatsApp em `src/`.

- O site do Tico está fora do escopo.
- Não será criado, alterado ou refeito qualquer sistema chamado Tico Inteligente.
- A pasta `functions/` contém um serviço Node.js auxiliar, com servidor, dependências e testes próprios. É parte do repositório, mas tem ciclo de execução separado do processo WhatsApp. Deve permanecer uma fronteira explícita; não se deve misturar os seus módulos com `src/` sem necessidade técnica demonstrada.
- O levantamento é uma análise arquitetural inicial baseada na árvore do projeto, documentação e leitura de módulos representativos. Não é uma auditoria linha a linha de todos os ficheiros.

## 2. Fotografia atual do repositório

### Estrutura principal observada

| Caminho | Papel atual |
|---|---|
| `src/bot.js` | Ponto de composição e arranque: MongoDB, socket Baileys, registo de eventos, agendadores e servidor HTTP. Os guards do processo e o encerramento fatal são delegados ao Tico Runtime. |
| `src/router.js` | Entrada pública compatível do encaminhamento; mantém o fluxo de domínio e consome o Tico Router para estado, parsing e cache de configuração. |
| `src/handlers/` | Fluxos e funcionalidades do WhatsApp, agrupados por domínio. |
| `src/models/` | Modelos Mongoose e persistência MongoDB. |
| `src/routes/` | Endpoints HTTP do processo principal e integração interna com o bot. |
| `src/services/` | Serviços transversais e de domínio organizados por sistema, incluindo Tico Runtime e Tico Router. |
| `src/utils/` | Funções partilhadas, políticas, identidade, persistência local, cache e adaptadores. |
| `src/config/` | Configurações específicas de sistemas. |
| `src/scripts/` | Instalação, manutenção e validação do repositório. |
| `tests/` | Suite do bot principal, separada do código de produção e organizada por domínio; mantém a hierarquia de `src/`. |
| `functions/` | Serviço auxiliar independente, com `package.json`, servidor e lógica próprios. |
| `docs/` | Documentação técnica e operacional. |

### Dimensão aproximada

Na consulta ao Git foram encontrados **513 ficheiros JavaScript acompanhados em `src/` e `functions/`**, incluindo **221 ficheiros de teste**. **61 ficheiros JavaScript ultrapassam 400 linhas**. Entre os módulos extensos observados estão:

- `src/routes/api.js` — cerca de 3.900 linhas.
- `src/handlers/diversao/brincadeiras.js` — cerca de 3.300 linhas.
- `src/handlers/utilidade/downloads.js` — cerca de 3.000 linhas.
- `src/handlers/diversao/pets.js` — cerca de 2.400 linhas.
- `src/router.js` — mais de 2.000 linhas.
- `src/handlers/diversao/marketplace.js` — cerca de 1.800 linhas.
- `src/handlers/figurinha.js` e outros handlers também concentram múltiplas responsabilidades.

Os números são uma fotografia do estado acompanhado pelo Git no momento do levantamento. Não representam uma meta para reduzir tudo de uma só vez.

## 3. Sistemas centralizados que já existem

A reorganização deve reaproveitar estes módulos e evitar duplicá-los.

| Sistema existente | Localização representativa | Observação arquitetural |
|---|---|---|
| Identidade WhatsApp | `src/utils/identity.js`, `src/utils/jid.js` | Já centraliza normalização PN/LID, resolução de remetente e identidade canónica. É uma base importante; não criar outro resolvedor paralelo. |
| Mensagens e apresentação | `src/services/tico-messages/`, com fachadas em `src/utils/mensagens.js`, `src/handlers/diversao/tico-ui.js` e `src/handlers/utilidade/play-interactive.js` | Centralizado por responsabilidade: formatação, decoração do socket, interpretação de respostas, política de upserts e Native Flow. Os caminhos antigos continuam como fachadas de compatibilidade. |
| Persistência local | `src/utils/persistence.js` | Gere contadores, recibos/deduplicação, avisos, configurações e estado local em `data.json`, com recuperação por backup. |
| Persistência MongoDB | `src/models/` e serviços que os utilizam | Os modelos representam dados persistentes da aplicação. MongoDB e `data.json` têm papéis diferentes e não devem ser tratados como uma única fonte indistinta. |
| HTTP e downloads | `src/services/tico-connect.js`, com fachada em `src/fetchurl.js` | Cliente HTTP comum para buffers e JSON, com timeouts e tratamento de redirecionamentos. Os conectores específicos continuam a pertencer aos seus domínios. |
| Cache de grupos | `src/services/tico-cache.js`, `src/services/tico-router/group-config-cache.js`, `src/utils/group-query-cache.js`, `src/handlers/grupo/helpers.js` | Tico Cache centraliza TTL, deduplicação de consultas e invalidação segura; o Tico Router possui o adaptador de cache de configuração do grupo. O backoff de rate limit e o cache persistente de mídia continuam especializados. |
| Mídia | `src/services/tico-media/` (conversão, políticas de vídeo, remoção de fundo, metadados, cache local e biblioteca), com fachadas nos caminhos antigos | Tico Media organiza pipelines e adaptadores por responsabilidade; cache e biblioteca permanecem especializados. |
| Carteira e economia | `src/utils/carteira/`, `src/models/CarteiraGrupo.js` | Já existe uma fachada que expõe operações de carteira e delega para módulos menores. É um bom exemplo de compatibilidade durante uma migração. |
| Segurança e políticas | `src/services/tico-security/` e `src/utils/group-rate-limits.js` | Tico Security centraliza políticas de acesso, anti-flood, anti-link, autenticação, CORS e OTP; identidade e limites de grupo continuam especializados e independentes. |
| Logs | `src/services/tico-logger.js`, `src/utils/logging.js` e `BotLog` | Tico Logger centraliza filtragem, classificação, redacção e persistência; `src/bot.js` instala o serviço durante o arranque. |
| Filas e agendamento | `src/services/tico-queue/`, `src/services/tico-scheduler/` e agendadores especializados nos domínios | Tico Queue mantém a fila específica do YouTube; Tico Scheduler gere os intervalos globais do processo e cancela-os na desconexão. Os ciclos internos dos domínios continuam especializados. |
| Runtime e Router | `src/services/tico-runtime/`, `src/services/tico-router/` | Tico Runtime centraliza guards, encerramento fatal e grupos de eventos do socket; Tico Router centraliza estado, matching, cache e dispatch separado de Futebol e Quiz, preservando as políticas e os demais fluxos em `src/router.js`. |

## 4. Diagnóstico arquitetural

### Pontos fortes

- O projeto já separa router, handlers, modelos, routes, utils e serviços.
- A documentação existente descreve convenções de desenvolvimento, validação, segurança e testes.
- Existem muitos testes com o runner nativo `node:test`.
- Algumas áreas já seguem uma fachada com módulos internos menores, como carteira.
- A identidade WhatsApp, a apresentação de mensagens e vários mecanismos de proteção já têm pontos de centralização.

### O que precisa de atenção

1. **Handlers extensos:** vários ficheiros acumulam parsing, regras de negócio, acesso a dados, chamadas externas e apresentação. Isso torna mudanças pequenas mais arriscadas.
2. **Router demasiado amplo:** deve encaminhar e aplicar políticas transversais, mas não deve absorver regras de negócio de cada funcionalidade.
3. **Arranque com muitas responsabilidades:** `src/bot.js` cria o socket, instala interceptadores, liga eventos, inicia schedulers, liga o MongoDB e monta o Express. Deve continuar a ser o ponto de composição, mas pode delegar essas tarefas a módulos próprios.
4. **Caches independentes:** há cache de metadata, cache de configuração, cache de consultas de grupos e cache local de mídia. Não são necessariamente duplicações; faltam convenções comuns de TTL, invalidação, concorrência e observabilidade.
5. **Logs divididos:** o helper de erro não representa sozinho todo o sistema de logs; parte da política está no processo de arranque.
6. **Serviços pouco concentrados:** há serviços específicos em `src/services/`, enquanto outras regras reutilizáveis ainda vivem em handlers e utils.
7. **Dependências cruzadas:** alguns módulos partilhados importam handlers ou modelos diretamente. Isso pode criar acoplamento e ciclos; cada extração deve mapear os importadores antes de mudar interfaces.
8. **Estado local em recuperação:** durante a execução de testes do handler de figurinhas, a persistência informou que `data.json` estava inválido ou incompleto e carregou a cópia mais completa de `data.json.bak`. Também existem cópias de recuperação não acompanhadas pelo Git. Isto não foi corrigido neste levantamento; qualquer trabalho futuro em persistência deve preservar esses dados e tratar a recuperação como uma tarefa própria.

## 5. Nomenclatura proposta para as ferramentas internas

Os nomes abaixo são **propostas de domínio**, não a decisão de criar imediatamente um ficheiro ou uma pasta para cada item.

| Nome proposto | Responsabilidade | Situação |
|---|---|---|
| **Tico Runtime** | Ciclo de vida do processo, guards de falhas, encerramento fatal e protecção do lock. | Primeira camada implementada em `src/services/tico-runtime/`; `src/bot.js` consome o serviço. A composição do socket e a montagem HTTP permanecem no ponto de entrada. |
| **Tico Router** | Estado transitório do encaminhamento, normalização/matching de comandos e cache de configuração dos grupos. | Primeira camada implementada em `src/services/tico-router/`; `src/router.js` mantém a interface pública e o fluxo de dispatch dos handlers para uma decomposição gradual posterior. |
| **Tico Identity** | Normalização e resolução de identidades WhatsApp, PN/LID e nomes. | Já existe em `src/utils/identity.js`. |
| **Tico Messages** | Envio padronizado, formatação, cartões e fluxos interativos. | Implementado em `src/services/tico-messages/`, com módulos especializados e fachadas de compatibilidade. |
| **Tico Media** | Pipelines de imagem, vídeo, áudio, figurinhas, metadados, cache e biblioteca. | Implementado em `src/services/tico-media/`, com fachadas de compatibilidade nos caminhos anteriores. |
| **Tico Connect** | Clientes e adaptadores para APIs/serviços externos, com timeouts, validação de destino e erros uniformes. | Primeira camada implementada em `src/services/tico-connect.js`; `src/fetchurl.js` é fachada de compatibilidade. Tráfego específico de domínio ainda usa adaptadores próprios. |
| **Tico Storage** | Contratos de acesso aos dados, separando MongoDB, modelos e estado local. | Já existe, mas está distribuído. |
| **Tico Cache** | Convenções e ferramentas para TTL, deduplicação de pedidos, concorrência e invalidação. | Implementado em `src/services/tico-cache.js`; aplicado à metadata dos grupos e à configuração do grupo. |
| **Tico Security** | Políticas de acesso, permissões, anti-flood, anti-link, validação de autenticação, CORS e OTP. | Implementado em `src/services/tico-security/`; limites de grupo e identidade permanecem especializados. |
| **Tico Logger** | Logs estruturados, erros, contexto, redacção de dados sensíveis e persistência operacional. | Primeira camada implementada em `src/services/tico-logger.js`; o Runtime instala o logger e `src/utils/logging.js` mantém a fachada de compatibilidade. |
| **Tico Queue** | Filas de tarefas concorrentes ou limitadas, sobretudo para serviços externos. | Implementado em `src/services/tico-queue/`; a fila do YouTube preserva prioridade VIP, fairness, intervalo mínimo e cooldown 429. O caminho antigo é uma fachada. |
| **Tico Scheduler** | Ciclos e tarefas temporizadas, com arranque, paragem e prevenção de duplicação. | Implementado em `src/services/tico-scheduler/`; gere intervalos globais de manutenção, limpeza e sincronização, com paragem na desconexão. Agendadores específicos dos domínios mantêm as suas regras e APIs. |

**Decisão de desenho recomendada:** não criar um “Tico Core” que importe tudo e se transforme num módulo gigante. O Runtime deve compor os serviços; os serviços devem depender de contratos pequenos e explícitos. Funções puras e pequenas continuam em utils. Regras de negócio próprias continuam nos serviços/handlers do respetivo domínio.

## 6. Direção de arquitetura desejada

Fluxo de alto nível:

```text
WhatsApp / Baileys
        |
   Tico Runtime
        |
    Tico Router
        |
 Handlers por domínio
        |
 Serviços de domínio
        |
 Ferramentas partilhadas
 ├── Tico Identity
 ├── Tico Messages
 ├── Tico Media
 ├── Tico Connect
 ├── Tico Storage
 ├── Tico Cache
 ├── Tico Security
 ├── Tico Logger
 ├── Tico Queue
 └── Tico Scheduler
        |
 MongoDB / APIs / sistema de ficheiros
```

A direção das dependências deve ser previsível:

- Handlers chamam serviços e utilitários; não importam internals de outros handlers.
- Serviços não importam handlers para reutilizar funções.
- Models não dependem de handlers ou do router.
- Runtime instancia e liga os componentes, sem conter regras de cada domínio.
- Utils puros não conhecem o socket, o router nem o ciclo de vida do bot.
- Integrações externas ficam atrás de adaptadores próprios, para que os handlers não precisem conhecer detalhes de cada API.

## 7. Plano de execução proposto

### Etapa 0 — Preservar o estado atual

- Guardar a fotografia do Git e identificar alterações locais existentes.
- Não descartar, reverter ou formatar em massa alterações já presentes.
- Definir uma baseline de validação compatível com o estado atual do projeto.
- Não tocar em `.env`, sessão do WhatsApp, cookies, bases de dados ou backups operacionais.

### Etapa 1 — Inventário de funções e dependências

- Fazer catálogo de funções exportadas e locais por módulo.
- Identificar funções com nomes/implementações semelhantes e confirmar se têm a mesma semântica.
- Mapear quem importa cada função central.
- Identificar dependências circulares, estado global e efeitos colaterais.
- Classificar cada função como: pura, acesso a dados, integração externa, estado/cache, política ou apresentação.

**Resultado:** mapa de funções duplicadas e reutilizáveis, com origem, consumidores, risco e destino proposto.

### Etapa 2 — Contratos e convenções

- Aprovar os nomes finais das ferramentas.
- Definir entradas, saídas, erros e dependências permitidas.
- Definir padrão para logs, cache, clientes externos, validação e testes.
- Distinguir serviço de domínio, ferramenta transversal e utilitário puro.
- Documentar compatibilidade e estratégia de migração.

**Resultado:** arquitetura acordada antes de mover código.

### Etapa 3 — Consolidação incremental

Ordem inicial sugerida, sujeita ao inventário:

1. **Tico Logger — primeira camada concluída.** O Runtime delega filtragem de ruído, persistência e redacção a um módulo próprio.
2. **Tico Connect — primeira camada concluída.** O cliente HTTP genérico foi movido para um serviço e o caminho antigo ficou preservado como fachada.
3. **Tico Cache — segunda camada concluída.** TTL, deduplicação de consultas e invalidação segura foram centralizados; políticas de rate limit e cache persistente mantêm os seus módulos especializados.
4. **Tico Messages — segunda camada concluída.** Formatação, socket, comandos interactivos, política de upserts e Native Flow foram organizados sob `src/services/tico-messages/`.
5. **Tico Security + Tico Media — terceiro lote concluído.** Políticas e pipelines foram organizados sob `src/services/`, mantendo fachadas e testes de compatibilidade. O Tico Queue permanece fora deste lote.
6. **Tico Queue + Tico Scheduler — quarto lote concluído.** Fila do YouTube movida para serviço próprio; intervalos globais passaram a ter registo e paragem central. Agendadores de domínio continuam especializados.
7. **Tico Runtime + Tico Router — quinto lote concluído.** Guards do processo e encerramento fatal foram extraídos; estado partilhado, parsing de comandos e cache de configuração passaram para o Tico Router. `src/router.js` preserva a API pública e o dispatch actual.

A ordem final deve ser confirmada depois do mapa de dependências. Não é uma ordem de alterações já autorizadas.

### Etapa 4 — Dividir módulos extensos por domínio

- Começar pelos ficheiros com mais responsabilidades e maior frequência de alteração.
- Extrair funções coesas para serviços/handlers menores.
- Manter fachadas e reexports de compatibilidade enquanto houver importadores antigos.
- Não mudar nomes de comandos, aliases, permissões ou respostas como efeito colateral.
- Preferir módulos pequenos; usar cerca de 400 linhas como referência de organização quando fizer sentido, não como regra que provoque divisões artificiais.

### Etapa 5 — Validar e documentar

Para cada lote:
- Testes unitários e de integração relacionados.
- `npm run check`.
- Testes de regressão do router e dos comandos afetados.
- Validação dos contratos entre handlers, serviços e models.
- Revisão de `git diff --check`.
- Atualização da documentação técnica e do mapa de dependências.

A suíte completa deve ser executada em pontos de integração, não apenas no fim de toda a reorganização.

## 8. Registo do primeiro lote — Tico Logger + Tico Connect

**Estado:** concluído e validado localmente. O bot não foi reiniciado.

### Tico Logger

- Implementação central: `src/services/tico-logger.js`.
- O arranque em `src/bot.js` cria e instala o logger, mantendo referências aos métodos originais para diagnóstico interno do Baileys.
- `src/utils/logging.js` continua como fachada para preservar os imports existentes de `formatErrorDetails` e `logError`.
- Mantidos: filtragem de ruído Signal/Baileys, preservação de logs com escopo operacional, classificação cmd/info/warn/erro, persistência em `BotLog` e redacção de credenciais, emails e telefones.
- Testes novos: `src/services/tico-logger.test.js`.

### Tico Connect

- Implementação central: `src/services/tico-connect.js`.
- `src/fetchurl.js` agora encaminha para o serviço, preservando os imports antigos e a API `fetchBuffer` / `fetchJson`.
- As integrações que dependem do cliente antigo passam automaticamente pela implementação central.
- Axios e Fetch usados diretamente em integrações especializadas não foram substituídos neste lote. Esses fluxos podem exigir DNS pinning, bloqueio de redes privadas, streaming, autenticação ou regras específicas de cada provedor.
- O teste `src/fetchurl.test.js` confirma a identidade das funções da fachada com o Tico Connect e continua a cobrir limites de tamanho, hosts permitidos e redireccionamentos.

### Validação deste lote

- `node --check` em `src/services/tico-connect.js`, `src/services/tico-logger.js`, `src/utils/logging.js` e `src/bot.js`: aprovado.
- Testes direcionados: **13/13 aprovados** (`tico-logger`, `utils/logging`, `fetchurl` e `bot.startup`).
- `git diff --check`: aprovado; Git emitiu apenas avisos de conversão LF/CRLF já esperados no ambiente Windows.
- `npm run check`: aprovado — 538 ficheiros verificados, incluindo 517 ficheiros JavaScript e 7 JSON; nenhuma falha de sintaxe, JSON ou marcador proibido.

## 9. Registo do segundo lote — Tico Cache + Tico Messages

**Estado:** concluído e validado localmente. O bot não foi reiniciado.

### Tico Cache

- Implementação central: `src/services/tico-cache.js` (`createAsyncTtlCache`).
- Reúne TTL, deduplicação de consultas concorrentes, actualização forçada, invalidação por chave, limpeza e protecção contra respostas antigas que terminem depois de uma invalidação.
- Permite adaptar o formato dos registos e o armazenamento, mantendo os contratos dos caches consumidores.
- `src/handlers/grupo/helpers.js` utiliza o serviço para metadata de grupos, preservando `global._groupMetadataCache` e o formato `{ meta, fetchedAt }` por compatibilidade. Resultados vazios não são armazenados, tal como no comportamento anterior.
- `src/router.js` utiliza o mesmo serviço para a configuração de grupos e mantém a API `getCachedGrupoConfig` / `invalidateGrupoConfigCache`.
- O backoff e o cooldown de rate limit de `src/utils/group-query-cache.js` continuam especializados. O cache persistente de mídia também não foi misturado ao TTL em memória.

### Tico Messages

- Implementação central em `src/services/tico-messages/`, organizada por responsabilidade:
  - `formatting.js`: formatação pura, cartões e feedback;
  - `socket.js`: decoração do socket, preservação de símbolos/metadados e envio sem cartão;
  - `interactive-commands.js`: interpretação segura de IDs e respostas interativas;
  - `upsert-policy.js`: política de eventos notify/append/replace e limite de idade;
  - `native-flow.js`: construção e envio de menus/listas Native Flow;
  - `index.js`: API pública do serviço.
- Os caminhos antigos em `src/utils/mensagens.js`, `src/handlers/diversao/tico-ui.js` e `src/handlers/utilidade/play-interactive.js` foram mantidos como fachadas de compatibilidade.
- `src/bot.js` e `src/router.js` passaram a importar directamente os módulos centrais relevantes.
- A ordem de instalação do metadata de figurinhas antes da decoração do socket foi preservada. Os envios sem cartão também continuam a utilizar o socket original.

### Validação deste lote

- Testes direccionados: **76/76 aprovados** — Tico Cache, Tico Messages, formatação, decoração do socket, Native Flow, política de upserts e cache de metadata de grupos.
- `node --check` nos serviços e ficheiros de integração alterados: aprovado.
- `npm run check`: aprovado — **547 ficheiros** verificados, incluindo 526 ficheiros JavaScript e 7 JSON; sem falhas de sintaxe, JSON ou marcadores proibidos.
- `git diff --check`: aprovado.
- Testes de integração adicionais que inicializam o router foram executados, mas a instância local do MongoDB não respondeu a algumas consultas e emitiu avisos de buffering timeout. Esses testes não são tratados como prova de integração com uma base de dados disponível.
- Nenhum ficheiro de sessão, `data.json` ou backup de recuperação foi alterado por este lote.

## 10. Registo do terceiro lote — Tico Security + Tico Media

**Estado:** concluído e validado localmente. O bot não foi reiniciado.

### Tico Security

- Implementação em `src/services/tico-security/`, organizada em `anti-flood-policy.js`, `anti-link-message.js`, `bot-access-policy.js`, `auth-input.js`, `cors.js` e `otp.js`, com API agrupada em `index.js`.
- `src/router.js` passou a consumir directamente as políticas de Anti-Link, Anti-Flood, acesso do bot e hash OTP.
- `src/bot.js` consome directamente a configuração de CORS; `src/routes/api.js` usa a validação central de autenticação; o handler de código de senha usa o módulo OTP central.
- Os caminhos antigos em `src/utils/` continuam como fachadas de compatibilidade, preservando as exportações e o estado partilhado do cache de acesso.
- O analisador de links, incluindo as regras para mensagens de pagamento, convites nativos, mensagens citadas e caracteres invisíveis, foi movido sem alterar a sua lógica.
- `group-rate-limits.js` e a identidade PN/LID permanecem módulos próprios. A protecção SSRF e os validadores de provedores de downloads também permanecem junto do fluxo especializado de download.

### Tico Media

- Implementação em `src/services/tico-media/`: `stickers.js`, `video-policy.js`, `background-removal.js`, `audio-metadata.js`, `sticker-metadata.js`, `library.js` e `local-cache.js`, com API agrupada em `index.js`.
- Handlers de figurinha, áudio, imagem e downloads passaram a importar os módulos centrais directamente.
- Os caminhos antigos em `src/sticker.js`, `src/utils/` e `src/handlers/utilidade/` continuam como fachadas de compatibilidade.
- O cache persistente, a biblioteca musical, os metadados e as políticas de duração continuam especializados; não foram misturados com o Tico Cache em memória nem com a fila de YouTube.
- O Tico Queue não foi alterado neste lote.

### Validação deste lote

- Primeira bateria direccionada: **79/79 testes aprovados**, cobrindo as políticas, autenticação, CORS, OTP, metadados, conversão e cache/biblioteca.
- Segunda bateria de regressão: **175/175 testes aprovados**, cobrindo Anti-Link e mensagens de pagamento, Anti-Flood no router, permissões administrativas, áudio, figurinhas e segurança de downloads externos.
- Os testes geraram mensagens de recuperação de `data.json` a partir do backup já existente; nenhum ficheiro de dados, backup ou sessão foi alterado intencionalmente.
- A execução não reiniciou o bot e não efectuou commit, push ou deploy.
## 11. Regras que não devem ser quebradas

- Não fazer uma reescrita total do bot.
- Não juntar a API auxiliar `functions/` ao processo WhatsApp.
- Não introduzir uma camada genérica que esconda o fluxo real ou crie dependências circulares.
- Não duplicar identidade, formatação, clientes HTTP ou acesso a dados já centralizados.
- Não confundir MongoDB com o estado local em `data.json`.
- Não alterar persistência, sessão ou arquivos de recuperação como parte de uma simples reorganização.
- Não fazer mudanças de comportamento sem testes direcionados e regressão.
- Não iniciar, reiniciar, publicar ou encerrar o bot durante a reorganização sem autorização explícita.

## 12. Estado do Git no momento do levantamento

Antes da criação deste documento, `git status --porcelain` apresentava **81 entradas**: **77 alterações em ficheiros acompanhados** e **4 ficheiros não acompanhados**. Essas alterações já existiam durante o levantamento e não foram limpas nem revertidas.

Este dado é importante: antes de qualquer refatoração, cada diferença existente deve ser preservada e tratada como parte do estado de trabalho. Não se deve assumir que essas alterações podem ser descartadas.

## 13. Próxima etapa

A decomposição começou no sexto lote: os eventos de contactos e de participantes foram transferidos do ponto de composição para o Tico Runtime; os domínios de Futebol e Quiz foram isolados no Tico Router. Permanecem em `src/bot.js` os eventos `creds.update`, `connection.update` e o registo de votos de enquete. Permanecem em `src/router.js` as políticas transversais e os restantes domínios de comandos. A continuação deve mapear e extrair esses grupos individualmente, mantendo ordem, permissões, respostas e efeitos colaterais; não se deve tentar mover o `handleMessage` inteiro de uma vez.

## 14. Registo do quarto lote — Tico Queue + Tico Scheduler

**Estado:** implementado e validado localmente. O bot não foi reiniciado.

### Tico Queue

- Implementação movida para `src/services/tico-queue/youtube.js`, com API pública em `src/services/tico-queue/index.js`.
- `src/handlers/utilidade/downloads.js` importa agora o serviço central directamente.
- `src/handlers/utilidade/youtube-request-queue.js` permanece como fachada para compatibilidade com consumidores antigos.
- A lógica da fila foi preservada: execução serial, intervalo mínimo, cooldown após HTTP 429, prioridade VIP, prevenção de starvation e não interrupção da tarefa em andamento.
- Os testes foram reorganizados em `tests/services/tico-queue/youtube.test.js`; o script `test:ytdlp` foi actualizado e foi criado `test:queue`.

### Tico Scheduler

- Implementação em `src/services/tico-scheduler/index.js`.
- Gere intervalos com nomes estáveis, atraso inicial configurável, prevenção de registos duplicados, prevenção de sobreposição por padrão, tratamento de erros e encerramento individual ou global.
- `src/bot.js` utiliza o Scheduler para:
  - `billing-maintenance`: manutenção periódica de cobranças e backups VIP;
  - `download-temp-cleanup`: limpeza periódica de ficheiros temporários;
  - `group-sync`: sincronização periódica de grupos, mantendo a primeira execução após 10 segundos.
- A chamada `stopAll()` é executada quando a ligação do WhatsApp fecha. Na reconexão, os ciclos são registados novamente com o socket actual.
- Os agendadores internos de funcionalidades — como atividade semanal, pets, empregos e República — continuam nos seus domínios. Não foram convertidos indiscriminadamente num timer global.
- Foi acrescentado um teste de regressão em `tests/bot.startup.test.js` para impedir o regresso de intervalos sem gestão directa no arranque.

### Validação deste lote

- Tico Scheduler: **7/7 testes aprovados**, incluindo o cancelamento antes da execução inicial e a preservação da cadência recorrente.
- Tico Queue: **7/7 testes aprovados**.
- Regressão de downloads + Queue: **46/46 testes aprovados** na bateria `test:ytdlp`.
- Arranque: **2/2 testes aprovados**, incluindo a regra de que os intervalos globais passam pelo Scheduler.
- `node --check` nos módulos centrais e integrações alteradas: aprovado.
- `npm run check`: **569 ficheiros**, 547 JavaScript e 7 JSON; sem falhas de sintaxe, JSON ou marcadores proibidos.
- `git diff --check`: aprovado; apenas avisos normais de conversão LF/CRLF no Windows.
- Não houve reinício, commit, push ou deploy.

---

**Nota de execução:** este documento regista o diagnóstico, as decisões e os lotes implementados; o bot não foi reiniciado.


## 15. Registo do quinto lote — Tico Runtime + Tico Router

**Estado:** primeira camada implementada e validada localmente. O bot não foi reiniciado.

### Tico Runtime

- Implementação em `src/services/tico-runtime/`, exposta por `index.js`, com `process-lifecycle.js` e `socket-events.js`.
- `registerProcessGuards()` centraliza os listeners de `unhandledRejection`, `uncaughtException`, `SIGINT` e `SIGTERM`, com possibilidade de remover os listeners em testes.
- `createFatalShutdown()` centraliza a protecção contra encerramentos fatais repetidos: marca o processo como em encerramento, limpa a referência do socket, fecha o socket, aguarda 300 ms, liberta o lock e termina com código 1.
- `src/bot.js` passou a consumir estas funções; o comportamento de gravação de dados e libertação do lock nos sinais foi mantido.
- `registerMessageUpsertEvent()` centraliza o listener `messages.upsert`, mantendo o filtro individual por mensagem, deduplicação, tratamento de erros e continuidade do lote mesmo quando um handler falha.
- A composição do socket Baileys, os eventos de domínio (contactos, participantes e conexão) e a montagem do Express continuam em `src/bot.js`. Não foi feita uma extracção indiscriminada dos callbacks de eventos.

### Tico Router

- Implementação em `src/services/tico-router/`:
  - `state.js`: estado transitório partilhado (`contactNames`, mapas de pedidos/música, grupos activos e JID do bot); não cria persistência própria.
  - `command-text.js`: prefixos válidos, detecção, normalização do token do comando e matching exacto/inicial. Os argumentos mantêm a capitalização original.
  - `group-config-cache.js`: adaptador de cache TTL de 60 segundos para configuração dos grupos, usando o Tico Cache.
  - `index.js`: API pública do serviço.
- `src/router.js` importa agora estes módulos, mas mantém os mesmos exports públicos: `handleMessage`, `setBotJid`, `getBotJid`, `contactNames`, `invalidateGrupoConfigCache` e `normalizeCommandCaption`.
- A ordem de avaliação e o dispatch dos comandos/handlers ficaram no ficheiro de entrada nesta primeira camada. A sua divisão por domínios será uma etapa posterior, guiada pelo mapa de dependências e pelos testes de regressão.

### Validação deste lote

- Tico Runtime: **4/4 testes de serviço aprovados**, incluindo guards, encerramento fatal, filtro/deduplicação de mensagens e continuidade após erro.
- Arranque: **3/3 testes aprovados**, cobrindo protecção da activação persistida, gestão dos intervalos e delegação de `messages.upsert` ao Runtime.
- Tico Router: **8/8 testes aprovados**, cobrindo parsing, preservação dos argumentos, estado partilhado e cache/invalidação.
- Regressões de compatibilidade: **2/2 testes aprovados** para a normalização dos comandos em `src/router.js`.
- Anti-Link, quiz e aliases: **37/37 testes aprovados** na bateria direccionada.
- A bateria mais ampla que incluía outros fluxos do Router não foi concluída porque algumas verificações de bloqueio global tentaram consultar o MongoDB local e sofreram timeouts de buffering. Não é considerada uma aprovação integral da suite de integração.
- `node --check` nos módulos e ficheiros de integração alterados: aprovado.
- `npm run check`: **580 ficheiros**, 558 JavaScript e 7 JSON; sem falhas de sintaxe, JSON ou marcadores proibidos.
- `git diff --check`: aprovado; apenas avisos normais de conversão LF/CRLF no Windows.
- A pasta `tests/` contém agora **222 ficheiros de teste** do bot principal.
- Não houve reinício, commit, push ou deploy.

---

**Nota de execução:** o quinto lote extraiu as primeiras fronteiras do Runtime e do Router sem reescrever o ciclo de socket nem a ordem dos comandos. O sexto lote dá continuidade a essa separação, movendo os eventos de contactos/participantes e os dispatchers de Futebol/Quiz para módulos próprios.


## 16. Registo do sexto lote — eventos do Runtime + dispatch de Futebol/Quiz

**Estado:** extrações implementadas; baterias unitárias direcionadas aprovadas. A regressão de integração do Router depende da disponibilidade do MongoDB local. O bot não foi reiniciado.

### Tico Runtime — eventos de domínio do socket

- `contact-events.js` centraliza `contacts.upsert` e `contacts.update`, actualizando o mesmo objecto `contactNames` partilhado pelo Router. A resolução dos JIDs é injectada pelo ponto de composição.
- `group-participants-events.js` centraliza `group-participants.update` e mantém os mesmos caminhos de negócio:
  - entrada: registo de actividade semanal e boas-vindas, de forma sequencial por participante;
  - saída de membro: encerramento de relacionamentos, persistência do estado, registo de saída, resolução de aliases PN/LID e remoção do ranking;
  - saída do próprio bot: limpeza da actividade, carteira do grupo e configuração.
- Os handlers, modelos, funções de identidade e persistência são dependências explícitas. O serviço não cria novas ligações ao MongoDB nem uma camada paralela de persistência.
- `bot.js` continua responsável por montar o socket e registar os eventos, preservando a sequência existente. `creds.update`, `connection.update` e o handler de votos de enquete ainda permanecem no ponto de composição.

### Tico Router — dispatch separado por domínio

- `dispatch/football.js` contém o menu de Futebol, aliases de ligas e comandos de tabelas, jogos, clubes, artilheiros e rodada.
- `dispatch/quiz.js` contém ajuda, quizzes por categoria, aviso para comandos de quiz desconhecidos e os comandos `pontos` / `rankjogos`.
- Ambos expõem factories que recebem `matchCmd` e os handlers por injecção, sem importar o ponto de entrada nem criar dependências circulares.
- `src/router.js` chama primeiro Futebol e depois Quiz, na mesma posição relativa que os blocos originais. Um dispatcher só devolve `true` quando consome o comando; caso contrário, o fluxo continua.
- As políticas transversais, os restantes domínios e a API pública de `router.js` permanecem inalterados nesta etapa.

### Validação deste lote

- Tico Runtime: **10/10 testes aprovados**, incluindo a bateria anterior de guards/`messages.upsert`, os novos eventos de contactos/participantes e os testes de arranque.
- Tico Router: **15/15 testes aprovados**, incluindo parsing, estado, cache e dispatches de Futebol/Quiz.
- `node --check` nos onze módulos, ficheiros de integração e testes alterados: aprovado.
- Os testes antigos de integração do Router executaram, mas algumas chamadas `usuarios.findOne()` / `findOneAndUpdate()` sofreram buffering timeout porque o MongoDB local não respondeu. Esta bateria não é contabilizada como integralmente aprovada.
- `npm run check`: **587 ficheiros**, incluindo 565 JavaScript e 7 JSON; sem falhas de sintaxe, JSON ou marcadores proibidos.
- `git diff --check`: aprovado; apenas avisos normais de conversão LF/CRLF no Windows.
- A árvore `tests/` passou a conter **225 ficheiros de teste**; três novos ficheiros foram acrescentados nesta etapa.
- Não houve reinício, commit, push ou deploy.

---

**Próxima etapa:** mapear o bloco de `connection.update` e separar os próximos grupos de comandos do Router — preferencialmente grupos com limites claros e cobertura existente — sem deslocar os filtros transversais nem o fluxo central de processamento de mensagens.
