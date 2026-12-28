<p align="center">
  <img src="Tico.png" alt="Mascote do Tico Bot" width="180" />
</p>

<h1 align="center">Tico Bot</h1>

<p align="center">
  Bot de WhatsApp para comunidades, com administração de grupos, mídia,
  jogos, economia virtual, sistemas sociais e recursos interativos.
</p>

<p align="center">
  <strong>Node.js 22+</strong> · <strong>Baileys</strong> · <strong>MongoDB</strong> · <strong>Express</strong>
</p>

---

## Índice

- [1. Sobre o projeto](#1-sobre-o-projeto)
- [2. Funcionalidades](#2-funcionalidades)
- [3. arquitetura](#3-arquitetura)
- [4. Requisitos](#4-requisitos)
- [5. Instalação local](#5-instalação-local)
- [6. Utilização e prefixos](#6-utilização-e-prefixos)
- [7. Configuração do ambiente](#7-configuração-do-ambiente)
- [8. API auxiliar](#8-api-auxiliar)
- [9. Testes e validação](#9-testes-e-validação)
- [10. Implantação no Render](#10-implantação-no-render)
- [11. Padrões de desenvolvimento](#11-padrões-de-desenvolvimento)
- [12. Segurança e operação](#12-segurança-e-operação)
- [13. Documentação complementar](#13-documentação-complementar)
- [14. Licença](#14-licença)

## 1. Sobre o projeto

O **Tico Bot** é uma aplicação para WhatsApp construída em Node.js. O projeto reúne funcionalidades de gestão de grupos, ferramentas de mídia, jogos, progressão, economia virtual e interações sociais.

O código é organizado por responsabilidades: o processo principal estabelece a ligação com o WhatsApp, o router identifica os comandos, os handlers executam as funcionalidades, os modelos representam os dados persistidos e as rotas HTTP disponibilizam integrações auxiliares.

O repositório também contém um serviço complementar em **functions/**, utilizado por funcionalidades de conta, perfil, jogos e integrações da aplicação.

> Este README descreve a estrutura e os comandos existentes no repositório. A disponibilidade de cada recurso depende da configuração do ambiente, das permissões concedidas ao bot e dos serviços externos utilizados.

## 2. Funcionalidades

As funcionalidades estão distribuídas pelas seguintes áreas:

| Área | Recursos |
|---|---|
| **Grupos e administração** | Gestão de participantes, cargos, pedidos de entrada, advertências, moderação e configurações do grupo. |
| **Proteção** | Anti-link, lista de permissões, anti-flood, slow mode e controles de mensagens. |
| **Boas-vindas** | Mensagens de entrada, personalização de texto, legendas e fundos. |
| **Figurinhas e mídia** | Criação e conversão de figurinhas, efeitos de imagem, áudio e vídeo. |
| **Downloads** | Fluxos de download de mídia e processamento de arquivos, sujeitos às limitações das plataformas de origem. |
| **Jogos e diversão** | Quizzes, brincadeiras, desafios, jogos individuais e atividades em grupo. |
| **Economia virtual** | Carteiras por grupo, saldos, transações, missões, loja, inventário e marketplace. |
| **Progressão** | Experiência, níveis, rankings e atividades com recompensas. |
| **Pets e relacionamentos** | coleções, treino, desafios, casais, aniversários e família virtual. |
| **Modos e sistemas especiais** | Modo medieval, República, empregos e outros módulos de comunidade. |
| **Tico VIP** | Assinaturas, recursos exclusivos, backups de configurações e suporte prioritário. |
| **Integrações** | API HTTP, painel, autenticação, consultas externas e recursos auxiliares. |

A relação completa de comandos deve ser consultada nos menus enviados pelo próprio bot. O README não substitui os menus, pois aliases, permissões e opções podem evoluir entre versões.

## 3. arquitetura

O Tico é composto por dois serviços Node.js independentes, que podem compartilhar a configuração MongoDB:

1. **Bot principal (src/)** — conecta-se ao WhatsApp, processa mensagens e disponibiliza a API HTTP principal.
2. **API auxiliar (functions/)** — disponibiliza operações complementares por HTTP, com autenticação e persistência próprias.

### Fluxo do bot principal

**WhatsApp → Baileys → Router → Handlers → Modelos/Serviços → MongoDB**

### Componentes principais

| Caminho | Responsabilidade |
|---|---|
| **src/README.md** | Mapa da estrutura interna de `src/`, organização por domínio e regras para fachadas de compatibilidade. |
| **src/bot.js** | Ponto de composição: ligação ao MongoDB, configuração do socket, servidor HTTP e arranque dos domínios. Os guards, o encerramento fatal, os eventos de contactos e os efeitos de entrada/saída de participantes são delegados ao Tico Runtime. |
| **src/router.js** | Entrada compatível do encaminhamento de mensagens e comandos. Mantém as políticas transversais e os domínios ainda não extraídos; Futebol e Quiz já são despachados por módulos próprios do Tico Router. |
| **src/mongoAuthState.js** | Persistência do estado de autenticação do WhatsApp no MongoDB. |
| **src/handlers/** | Implementação das funcionalidades e regras de negócio. |
| **src/handlers/grupo/** | Administração, moderação, boas-vindas e configurações de grupos. |
| **src/handlers/diversao/** | Jogos, economia, pets e outros sistemas de entretenimento. |
| **src/handlers/menus/** | Conteúdo e organização dos menus. |
| **src/handlers/utilidade/** | Utilidades, downloads, perfil e fluxos interativos. |
| **src/services/** | Serviços transversais organizados por domínio, incluindo Tico Cache, Tico Connect, Tico Logger, Tico Messages, Tico Queue, Tico Router, Tico Runtime, Tico Scheduler, Tico Security e Tico Media. |
| **src/services/tico-messages/** | Formatação, decoração do socket, interpretação de respostas, política de upserts e construção/envio Native Flow, separados por responsabilidade. |
| **src/services/tico-security/** | Políticas de anti-flood, anti-link, acesso do bot, validação de autenticação, CORS e OTP. |
| **src/services/tico-media/** | Conversão de figurinhas, políticas de duração de vídeo, remoção de fundo, metadados de áudio/figurinhas, cache local e biblioteca de mídia. |
| **src/services/tico-queue/** | Filas de tarefas externas; neste momento, fila serializada do YouTube com prioridade VIP, intervalo mínimo e cooldown por rate limit. |
| **src/services/tico-scheduler/** | Registo e ciclo de vida dos intervalos globais do processo, com prevenção de duplicação, controlo de sobreposição e paragem na desconexão. |
| **src/services/tico-runtime/** | Guards do processo, encerramento fatal e registo dos eventos `messages.upsert`, contactos e participantes de grupos, com efeitos externos injectados pelo ponto de composição. |
| **src/services/tico-router/** | Estado transitório, matching de comandos, cache TTL de grupos e dispatch de domínios de Futebol e Quiz em módulos independentes. |
| **src/handlers/utilidade/play-interactive.js** | Fachada de compatibilidade para os consumidores existentes de Native Flow. |
| **src/models/** | Modelos e estruturas persistidas com Mongoose. |
| **src/routes/** | Endpoints HTTP e comunicação interna com o processo do bot. |
| **src/config/** | Configurações específicas dos módulos. |
| **src/utils/** | Utilitários partilhados e fachadas de compatibilidade para serviços centralizados. |
| **src/scripts/** | Instalação, preparação, validação e manutenção do ambiente. |
| **tests/** | Suite do bot principal, organizada por handlers, modelos, rotas, serviços e utilitários. A estrutura espelha os domínios de `src/`. |
| **functions/server.js** | Servidor HTTP independente da API auxiliar. |
| **functions/index.js** | Operações de conta, perfil, jogos, economia e funcionalidades relacionadas. |
| **functions/mongo-store.js** | Adaptador de persistência MongoDB da API auxiliar, incluindo operações transacionais. |
| **docs/** | Documentação técnica e operacional complementar. |
| **Tico.png** | Imagem principal do mascote do projeto. |
| **Audio-Image/** e **image/** | Recursos de imagem, áudio e mídia utilizados pelos módulos. |

### Estrutura resumida

~~~text
Tico-Bot/
├── Tico.png
├── Audio-Image/
├── image/
├── docs/
├── functions/
│   ├── index.js
│   ├── server.js
│   ├── mongo-store.js
│   ├── callable.js
│   └── *-logic.js
├── src/
│   ├── bot.js
│   ├── router.js
│   ├── mongoAuthState.js
│   ├── config/
│   ├── handlers/
│   │   ├── diversao/
│   │   ├── extras/
│   │   ├── grupo/
│   │   ├── medieval/
│   │   ├── menus/
│   │   ├── relacionamento/
│   │   ├── republica/
│   │   └── utilidade/
│   ├── models/
│   ├── routes/
│   ├── scripts/
│   ├── services/
│   │   ├── tico-cache.js
│   │   ├── tico-connect.js
│   │   ├── tico-logger.js
│   │   ├── tico-queue/
│   │   │   ├── index.js
│   │   │   └── youtube.js
│   │   ├── tico-scheduler/
│   │   │   └── index.js
│   │   ├── tico-runtime/
│   │   │   ├── index.js
│   │   │   ├── process-lifecycle.js
│   │   │   ├── socket-events.js
│   │   │   ├── contact-events.js
│   │   │   └── group-participants-events.js
│   │   ├── tico-router/
│   │   │   ├── index.js
│   │   │   ├── command-text.js
│   │   │   ├── group-config-cache.js
│   │   │   ├── state.js
│   │   │   └── dispatch/
│   │   │       ├── football.js
│   │   │       └── quiz.js
│   │   ├── tico-messages/
│   │   │   ├── formatting.js
│   │   │   ├── socket.js
│   │   │   ├── interactive-commands.js
│   │   │   ├── upsert-policy.js
│   │   │   ├── native-flow.js
│   │   │   └── index.js
│   │   ├── tico-security/
│   │   │   ├── index.js
│   │   │   ├── anti-flood-policy.js
│   │   │   ├── anti-link-message.js
│   │   │   ├── bot-access-policy.js
│   │   │   ├── auth-input.js
│   │   │   ├── cors.js
│   │   │   └── otp.js
│   │   └── tico-media/
│   │       ├── index.js
│   │       ├── stickers.js
│   │       ├── video-policy.js
│   │       ├── background-removal.js
│   │       ├── audio-metadata.js
│   │       ├── sticker-metadata.js
│   │       ├── library.js
│   │       └── local-cache.js
│   └── utils/
├── tests/
│   ├── handlers/
│   ├── models/
│   ├── routes/
│   ├── services/
│   │   ├── tico-queue/
│   │   └── tico-router/
│   ├── utils/
│   └── README.md
├── package.json
├── package-lock.json
├── render.yaml
└── README.md
~~~

A estrutura acima é uma visão de navegação, não uma listagem exaustiva de todos os arquivos.

## 4. Requisitos

Para executar o bot principal:

- **Node.js 22 ou superior**.
- npm compatível com a versão instalada do Node.js.
- MongoDB acessível pelo processo do bot.
- Ligação à internet para o WhatsApp e para as integrações utilizadas.
- Permissões adequadas no grupo para as operações administrativas.
- Ferramentas e runtimes de mídia necessários aos recursos ativados.

A versão mínima de Node.js é definida em **package.json** e **functions/package.json**.

**Requisito adicional da API auxiliar:** o adaptador MongoDB de **functions/** verifica se a instância utiliza um replica set ou um cluster sharded, porque as operações desse serviço dependem de transações. Uma instância MongoDB standalone não satisfaz esse requisito.

## 5. Instalação local

### 5.1. Obter o código

~~~bash
git clone https://github.com/tico-bot/tico-bot.git
cd tico-bot
~~~

### 5.2. Instalar as dependências

~~~bash
npm install
~~~

O projeto possui scripts de preparação executados durante a instalação. O comando **npm run build** também executa **npm install** e prepara os runtimes de download utilizados no processo de build.

### 5.3. Configurar o MongoDB

Crie um arquivo **.env** na raiz do projeto e configure, no mínimo, a ligação ao banco:

~~~dotenv
MONGO_URI=mongodb://127.0.0.1:27017/tico_bot
~~~

**MONGO_URI** é a variável preferencial. O código também reconhece **MONGODB_URI** como alternativa.

Utilize uma URI própria para o ambiente local ou de produção. Não coloque credenciais reais nos exemplos, no README ou no controle de versão.

### 5.4. Iniciar o bot

~~~bash
npm start
~~~

Para desenvolvimento com reinício automático:

~~~bash
npm run dev
~~~

Na primeira ligação, acompanhe o terminal e conclua a autenticação do WhatsApp quando o processo solicitar. O QR Code e o estado de sessão são credenciais privadas: não os compartilhe nem os publique.

### 5.5. Preparação de build

~~~bash
npm run build
~~~

Este script instala as dependências e executa os instaladores de suporte a downloads utilizados pelo build. Em ambientes de hospedagem, utilize o comando de build definido no arquivo **render.yaml**.

## 6. Utilização e prefixos

Os comandos são enviados pelo WhatsApp, numa conversa privada com o bot ou num grupo onde ele esteja presente.

O prefixo é resolvido por grupo e pode ser configurado. O menu enviado pelo Tico deve ser utilizado como referência para saber qual prefixo está ativo naquele grupo. Quando não existe um prefixo válido, o helper dos menus utiliza **!** como fallback.

### Menus de entrada

| Comando | Conteúdo |
|---|---|
| **menu** | Menu principal. |
| **menuadm** | Administração e moderação. |
| **menujogos** | Jogos e diversão. |
| **menuutil** | Utilidades. |
| **menubaixar** | Downloads e mídia. |
| **menufig** | Figurinhas. |
| **menupet** | Sistema de pets. |
| **menucasal** | Relacionamentos. |
| **menumediev** | Modo medieval. |
| **menuprata** | Economia em Prata. |
| **menuvip** | Recursos do Tico VIP. |
| **menumarket** | Marketplace. |
| **menuwork** | Empregos. |
| **menufutebol** | Recursos de futebol. |

Escreva o comando com o prefixo ativo no grupo. Por exemplo, se o prefixo for **!**, envie **!menu**. Se estiver configurado como **/**, envie **/menu**.

Comandos administrativos podem exigir que o remetente seja administrador do grupo e que o próprio Tico tenha as permissões necessárias.

### Menus interativos

O projeto possui suporte a mensagens **Native Flow** do WhatsApp, incluindo botões de resposta rápida e listas de seleção.

Ao desenvolver uma nova opção interativa:

1. Defina um identificador exclusivo e pertencente ao namespace do Tico.
2. Registe a interpretação desse identificador em **src/handlers/utilidade/play-interactive.js**.
3. Encaminhe a acção para o comando ou handler correspondente.
4. Valide permissões e argumentos no fluxo de destino.
5. Adicione testes para o envio e para a interpretação da resposta.

Um botão não deve executar uma acção apenas pelo texto visível. A validação deve utilizar o identificador esperado pelo sistema.

## 7. Configuração do ambiente

As variáveis são definidas no arquivo **.env** local ou no painel de variáveis da plataforma de hospedagem. Configure apenas as integrações que pretende utilizar.

### Banco de dados e servidor

| Variável | Finalidade |
|---|---|
| **MONGO_URI** | URI principal de ligação ao MongoDB. |
| **MONGODB_URI** | Alias alternativo para a URI do MongoDB. |
| **MONGO_DB_NAME** | Nome opcional da base utilizada pelo adaptador da API auxiliar. |
| **MONGO_MAX_POOL_SIZE** | Limite configurável do pool de ligações da API auxiliar. |
| **PORT** | Porta HTTP do processo correspondente. |
| **PUBLIC_API_URL** | URL pública da API utilizada por integrações do painel. |
| **CORS_ORIGINS** | Origens autorizadas pela configuração CORS. |

### Segurança e autenticação

O código reconhece variáveis como:

- **BOT_OWNERS**
- **BOT_BRIDGE_SECRET**
- **WHATSAPP_LINK_SECRET**
- **ADMIN_KEY**
- **JWT_SECRET**
- **OTP_SECRET**
- **REPUBLICA_VOTO_SECRET**
- **CONTAS_KEY**

Estas variáveis protegem recursos administrativos, comunicação entre serviços, autenticação, tokens ou operações específicas. Configure segredos fortes e independentes, de acordo com o módulo que os utiliza.

### Integrações externas

Consoante os recursos ativados, podem ser necessárias credenciais como:

- **FIREBASE_SERVICE_ACCOUNT** e **FIREBASE_PROJECT_ID**
- **CLOUDINARY_API_KEY** e **CLOUDINARY_API_SECRET**
- **GIPHY_KEY**
- **REMOVEBG_KEY**
- **SERPAPI_KEY**
- **FOOTBALL_API_KEY**, **FOOTBALL_DATA_API_KEY** ou **FOOTBALL_DATA_TOKEN**
- **BRASILEIRAO_API_KEY** e **FUTEBOL_API_KEY**

Os provedores e as variáveis específicas podem diferir entre módulos. Consulte o handler ou serviço correspondente antes de configurar uma integração.

### Remoção de fundo

O comando `/sfundo` tenta remover o fundo primeiro com o modelo local instalado pelo postinstall. Se o recurso local falhar e `REMOVEBG_KEY` estiver configurada, utiliza o provedor externo de remoção de fundo. Nesse caso, a imagem é enviada ao provedor. O último recurso é o processamento local por cor uniforme, com limite de 8 megapixels e uma remoção por vez. O comando aceita imagens de até 20 MB. Nenhuma imagem original é reenviada como se fosse um resultado editado.

### Cookies de plataformas de mídia

Os fluxos compatíveis podem reconhecer:

- **YOUTUBE_COOKIES**
- **YOUTUBE_USER_AGENT**
- **TIKTOK_COOKIES**
- **INSTAGRAM_COOKIES**
- **TWITTER_COOKIES**
- **X_COOKIES**

Cookies são credenciais de sessão. Utilize apenas sessões próprias e autorizadas, proteja os arquivos exportados e nunca os envie para o Git, issues ou mensagens públicas. Alguns fluxos esperam o formato Netscape; confirme o formato exigido pelo módulo.

### Regras para configuração

- Não publique o arquivo **.env**.
- Não insira valores reais de segredos em documentação.
- Não reutilize chaves de desenvolvimento em produção.
- Não presuma que uma variável opcional ativa automaticamente o serviço externo.
- Ao adicionar uma variável nova, documente a finalidade, o formato, o módulo que a consome e se é obrigatória ou opcional.

## 8. API auxiliar

A pasta **functions/** contém um serviço independente. Não é necessário iniciá-lo para executar apenas o processo principal do WhatsApp; ele deve ser iniciado quando os recursos que dependem dessa API forem utilizados.

### Instalação e execução

A partir da raiz do repositório:

~~~bash
cd functions
npm install
npm start
~~~

O serviço lê a configuração MongoDB do **.env** localizado na raiz do projeto. Configure também as credenciais do Firebase Admin exigidas pelo ambiente. **FIREBASE_SERVICE_ACCOUNT**, quando utilizada, deve conter a credencial JSON no formato esperado pelo SDK; na ausência dessa variável, o Firebase Admin utiliza as credenciais padrão disponíveis no ambiente.

A base MongoDB utilizada por este serviço deve suportar transações, através de replica set ou cluster sharded.

### Endpoints principais

| Método | Endpoint | Finalidade |
|---|---|---|
| **GET** | **/** | Verificação básica de disponibilidade do serviço. |
| **POST** | **/call/:name** | Encaminhamento de operações auxiliares. |
| **POST** | **/whatsapp/link/complete** | Conclusão autenticada de um vínculo de WhatsApp. |

O endpoint de operações utiliza validação de identidade quando a função exige autenticação. O endpoint de vínculo do WhatsApp valida assinatura HMAC e validade temporal da solicitação. Não exponha estes endpoints sem as respectivas configurações de segurança.

### Verificações da API auxiliar

~~~bash
npm run lint
npm test
~~~

Execute estes comandos dentro da pasta **functions/**.

## 9. Testes e validação

Os testes utilizam o test runner nativo do Node.js. Os **222 ficheiros de teste do bot principal** ficam em `tests/`, separados do código de produção e organizados numa árvore que espelha os domínios de `src/`. Os testes da API auxiliar continuam em `functions/`, junto do seu pacote independente.

### Processo principal

A partir da raiz:

~~~bash
npm run check
npm test
~~~

- **npm run check** valida arquivos de código e configurações abrangidos pelo verificador do repositório.
- **npm test** executa a validação e a suíte de testes configurada no **package.json**.

### Testes direccionados

O **package.json** também disponibiliza scripts específicos, por exemplo:

~~~bash
npm run test:security
npm run test:ytdlp
npm run test:queue
npm run test:scheduler
npm run test:runtime
npm run test:router
npm run test:cloud-downloads
npm run test:menus
npm run test:auth-security
npm run test:boasvindas
npm run test:ranking
npm run test:games-api
~~~

Consulte a secção **scripts** do **package.json** para obter a relação atualizada.

### Antes de integrar uma alteração

1. Execute os testes relacionados com os arquivos modificados.
2. Execute **npm run check**.
3. Verifique o comportamento no ambiente apropriado.
4. Confirme que a alteração não introduziu regressões noutros comandos ou menus.
5. Registe no commit o objetivo da mudança.

Um teste aprovado não garante, por si só, a disponibilidade de serviços externos, a autenticação do WhatsApp ou o funcionamento de integrações de terceiros.

## 10. Implantação no Render

O arquivo **render.yaml** define o serviço web do bot principal.

A configuração atual utiliza:

- **Build:** **npm run build**
- **Start:** **node --max-http-header-size=65536 src/bot.js**
- **Deploy automático:** desativado (**autoDeployTrigger: off**).

As variáveis de ambiente e os segredos devem ser configurados no painel do Render. O arquivo **render.yaml** inclui referências a **MONGO_URI**, **PUBLIC_API_URL**, **CORS_ORIGINS**, **BOT_BRIDGE_SECRET** e **WHATSAPP_LINK_SECRET**.

Não adicione credenciais directamente ao YAML. Os campos de segredo devem continuar a ser configurados de forma privada na plataforma.

Depois de publicar uma alteração, verifique:

- Resultado do build.
- Inicialização do processo.
- Ligação ao MongoDB.
- Estado da conexão WhatsApp.
- Disponibilidade dos endpoints HTTP.
- Logs de erros e tarefas agendadas.

Como o deploy automático está desativado, a publicação de um commit não deve ser confundida com uma implantação concluída.

## 11. Padrões de desenvolvimento

Toda nova alteração deve seguir uma estrutura previsível. O objetivo é manter o Tico fácil de compreender, testar, corrigir e expandir.

### Organização do código

- **Router:** reconhece o comando e encaminha a execução. Evite colocar regras de negócio extensas no router.
- **Handlers:** implementam o comportamento específico de cada funcionalidade.
- **Utils e serviços:** concentram operações reutilizáveis, sem duplicar lógica entre comandos.
- **Models:** representam os dados persistidos e as regras associadas aos documentos.
- **Routes:** tratam a camada HTTP, validação de entrada e resposta da API.
- **Menus:** apresentam comandos e opções sem substituir as validações existentes nos handlers.

### Padrões de comandos e mensagens

- Respeite o prefixo configurado para cada grupo.
- Preserve aliases existentes, salvo quando houver uma decisão explícita de os remover.
- Mantenha nomes, parâmetros e respostas consistentes entre comandos da mesma categoria.
- Utilize mensagens claras e tratamento de erro previsível.
- Não inclua explicações redundantes em menus que foram concebidos como índices de comandos.
- Não remova funcionalidades apenas para simplificar a apresentação.

### Identidade visual oficial dos menus

Todos os menus textuais do Tico devem seguir um único padrão visual. Utilize a moldura ornamental abaixo, sem substituí-la por caixas genéricas ou divisores improvisados.

#### 1. Cabeçalho principal do menu

O primeiro bloco identifica o menu ou a área principal. Deve utilizar a moldura oficial, com o marcador ┋✦ e o título entre ﹝ ﹞.

~~~text
╭────── ⋆｡°✧°｡⋆ ──────╮
┋✦﹝🌺 MENU PRINCIPAL﹞
╰────── ⋆｡°✧°｡⋆ ──────╯
~~~

Não repita o nome do Tico em um cabeçalho separado, nem acrescente cabeçalhos ou rodapés de marca fora dessa estrutura.

#### 2. Cabeçalho de cada categoria

Cada categoria interna utiliza a mesma moldura e o título entre dois marcadores ✦.

~~~text
╭────── ⋆｡°✧°｡⋆ ──────╮
┋✦ 🎨 FIGURINHAS & EFEITOS ✦
╰────── ⋆｡°✧°｡⋆ ──────╯
~~~

Todas as categorias de um mesmo menu devem repetir exactamente o mesmo desenho, alinhamento e sequência de caracteres. Altere apenas o título e o ícone quando fizer sentido. Entre secções, utilize uma linha contendo apenas ┋ para manter a lateral contínua.

#### 3. Linhas de comandos

Os comandos são apresentados exclusivamente com o marcador ┋⟡. A linha deve conter o prefixo dinâmico do grupo e o comando, sem explicações individuais.

~~~text
┋⟡ P antilink
┋⟡ P antilinkgp
┋⟡ P antilinkhard
┋⟡ P antilinkeasy
~~~

P é apenas um marcador ilustrativo: na implementação, utilize o prefixo obtido pela configuração do grupo. Nunca fixe /, ! ou qualquer outro prefixo no texto gerado quando o menu deve respeitar a configuração individual.

Aliases comprovadamente equivalentes podem ficar na mesma linha, mantendo o padrão de separação utilizado pelo projeto. Não invente aliases nem agrupe comandos que tenham comportamentos diferentes.

#### 4. Ordem e conteúdo

- Organize os comandos em categorias por finalidade, seguindo uma ordem fácil de consultar.
- Coloque cada comando na categoria mais adequada e evite repetições desnecessárias.
- Preserve comandos, aliases, parâmetros e permissões já existentes. Uma reformulação visual não autoriza remover funcionalidades.
- Não acrescente descrições como “listar participantes”, “abrir configurações” ou frases equivalentes ao lado de cada comando. Instruções indispensáveis devem ficar em uma seção de ajuda separada, e não misturadas ao índice.
- Use títulos curtos, claros e consistentes. Emojis devem identificar o título da área, não substituir os marcadores estruturais.
- Evite cabeçalhos repetidos, rodapés de marca, divisores externos e ornamentos diferentes entre categorias.
- Mantenha espaçamento uniforme entre o cabeçalho principal, as categorias e as respectivas listas.

#### 5. Onde aplicar

Este padrão é obrigatório para menus textuais do Tico, incluindo /menu, /menuadm e os demais menus de categoria. Ao criar ou reformular um menu, use a mesma estrutura sem precisar introduzir uma identidade visual nova.

O padrão não deve ser forçado em mensagens simples, alertas operacionais, resultados de comandos ou cartões Native Flow. No modo interativo, mantenha a apresentação nativa de botões e listas do WhatsApp; a consistência deve vir da nomenclatura, dos títulos e da organização da navegação.

### interatividade

- Centralize a construção e interpretação de Native Flow no módulo apropriado.
- Utilize identificadores exclusivos, estáveis e validados.
- Trate respostas inválidas, expiradas ou desconhecidas.
- Garanta que cada botão execute apenas a operação a que está associado.
- Mantenha uma alternativa de texto quando o fluxo interativo não puder ser enviado.

### Qualidade e manutenção

- Evite duplicação de lógica.
- Mantenha cada módulo responsável por uma área clara.
- Valide entradas externas e dados recebidos do WhatsApp.
- Verifique permissões no backend, não apenas na apresentação do menu.
- Não esconda falhas silenciosamente.
- Adicione ou atualize testes quando o comportamento mudar.
- atualize este README quando a arquitetura, os scripts ou os requisitos forem alterados.

## 12. Segurança e operação

O repositório e o ambiente de execução podem conter dados sensíveis. Trate-os como parte da superfície de segurança do sistema.

- Mantenha **.env**, sessões, cookies, QR Codes, backups e dados privados fora do Git.
- Restrinja o acesso às credenciais MongoDB e aos serviços externos.
- Utilize chaves fortes e diferentes por ambiente.
- Valide permissões administrativas no servidor antes de executar ações.
- Aplique limites de utilização nos endpoints e comandos expostos.
- Não registe tokens, cookies, códigos de autenticação ou dados pessoais desnecessários.
- Faça backups controlados e proteja os respectivos arquivos.
- Não execute scripts administrativos ou de concessão de privilégios sem confirmar o alvo e o efeito.
- Respeite as regras do WhatsApp e os termos das plataformas de origem dos conteúdos.

Se uma credencial for publicada acidentalmente, considere-a comprometida e proceda à sua rotação. Apagar o valor de um arquivo não invalida uma chave que já tenha sido exposta.

## 13. Documentação complementar

A pasta **docs/** está organizada por área. O [índice da documentação](docs/README.md) reúne os documentos e explica a finalidade de cada categoria.

- **docs/architecture/** — desenho do sistema, fronteiras e histórico das etapas de centralização.
- **docs/security/** — investigações técnicas e políticas de segurança.
- **docs/features/** — especificações e comportamento das funcionalidades.
- **docs/billing/** — planos, cobrança e Tico VIP.
- **docs/media/** — cache e fluxos de mídia.
- **docs/api/** — contratos e documentação das APIs.
- **docs/archive/** — notas históricas preservadas, sem carácter de especificação vigente.

A documentação específica deve acompanhar o código. Quando uma implementação mudar, atualize o documento correspondente na mesma alteração.

## 14. Licença

O **package.json** declara a licença **MIT**. O repositório não contém atualmente um arquivo **LICENSE** na raiz; adicione o texto oficial da licença para que a distribuição e os termos de utilização fiquem documentados de forma completa.

---

<p align="center">
  <strong>Tico Bot</strong><br />
  Engenharia, comunidade e interação no WhatsApp.
</p>
