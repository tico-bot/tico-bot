# Estrutura de src/

Este diretório contém o processo principal do Tico Bot. Os pontos de entrada e as fronteiras entre domínios ficam explícitos; as implementações são agrupadas por responsabilidade.

## Pontos de entrada e compatibilidade

- `bot.js`: ponto de composição e arranque do processo WhatsApp.
- `router.js`: entrada pública do encaminhamento de mensagens.
- `mongoAuthState.js`: adaptador do estado de autenticação do WhatsApp.
- `fetchurl.js`: fachada de compatibilidade para o cliente HTTP central.
- `sticker.js`: entrada de compatibilidade do fluxo de figurinhas.

Estes caminhos permanecem na raiz porque são referenciados por scripts, integrações ou consumidores existentes.

## Organização por domínio

| Diretório | Conteúdo |
|---|---|
| `config/` | Configurações de sistemas e funcionalidades. |
| `handlers/autenticacao/` | Fluxos de códigos, OTP e autenticação. |
| `handlers/administracao/` | Painéis e operações administrativas. |
| `handlers/diversao/` | Jogos, quizzes, pets e entretenimento. |
| `handlers/financeiro/` | Cobrança, subscrições e Tico VIP. |
| `handlers/futebol/` | Consultas e comandos de futebol. |
| `handlers/grupo/` | Administração, segurança e eventos de grupos. |
| `handlers/midia/` | Figurinhas, GIFs, imagens e áudio. |
| `handlers/relacionamento/` | Relacionamentos, aniversários e interações sociais. |
| `handlers/texto/` | Transformações e comandos de texto. |
| `handlers/menus/` | Menus e apresentação das funcionalidades. |
| `handlers/medieval/` e `handlers/republica/` | Sistemas especializados. |
| `handlers/utilidade/` | Downloads, perfil, consultas e utilidades. |
| `models/accounts/` | Contas, identidade e autenticação persistida. |
| `models/groups/` | Configuração, atividade, carteira e moderação de grupos. |
| `models/relationships/` | Relacionamentos e família virtual. |
| `models/games/` e `models/social/` | Jogos, notas e recursos sociais. |
| `models/ppp/`, `models/republica/`, `models/medieval/` | Modelos dos respectivos domínios. |
| `models/billing/`, `models/economy/`, `models/media/`, `models/system/` | Cobrança, economia, mídia e observabilidade. |
| `routes/ppp/` | Rotas e auxiliares da API PPP. |
| `routes/` | Rotas HTTP principais e serviços internos. |
| `scripts/legacy/` | Scripts históricos; não fazem parte do arranque normal. |
| `scripts/` | Instalação, patches, manutenção e validação. |
| `utils/config/`, `utils/formatting/` | Tempo, prefixos, formatação e apresentação. |
| `utils/economy/`, `utils/games/`, `utils/medieval/` | Políticas e utilitários dos domínios. |
| `utils/groups/`, `utils/identity/`, `utils/messaging/` | Identidade, grupos e processamento de mensagens. |
| `utils/public/`, `utils/runtime/` | Integrações públicas e ciclo de vida. |
| `utils/carteira/` | Fachada e operações especializadas da carteira. |
| `services/` | Serviços centrais transversais; a estrutura e os contratos desta pasta são mantidos separadamente. |

## Fachadas de compatibilidade

Os arquivos que permanecem diretamente em `handlers/`, `models/`, `routes/` e `utils/` podem ser fachadas de um módulo organizado nas subpastas. Elas mantêm os caminhos antigos válidos para o código, testes e integrações existentes.

Novos consumidores podem importar diretamente a implementação por domínio. Não duplicar lógica entre fachada e implementação: a fachada deve apenas encaminhar o módulo.

## Regras de manutenção

1. Colocar novas implementações no domínio correspondente, em vez de aumentar os diretórios-raiz.
2. Manter fachadas enquanto houver consumidores dos caminhos antigos.
3. Não alterar contratos públicos, nomes de comandos ou persistência ao organizar arquivos.
4. Não misturar os serviços centrais com handlers ou utilitários de domínio.
5. Preservar os caminhos fixos de arranque, autenticação, estado persistido e recursos do processo.

## Onde fazer cada alteração

| Responsabilidade | Entrada mantida | Implementação |
|---|---|---|
| Servidor HTTP | `bot.js` | `routes/app.js` cria a aplicação sem abrir portas. O processo decide quando escutar. |
| API | `routes/api.js` | `routes/api/` registra as rotas de cada domínio no mesmo roteador Express. |
| Comandos | `router.js` | `services/tico-router/dispatch/` separa os comandos por assunto. |
| Moderação | `handlers/grupo/moderacao.js` | `handlers/grupo/moderacao/` concentra acesso, resultados, cargos, banimento, silenciamento, reportes e limpeza. |
| Mídia | `handlers/utilidade/downloads.js` | `handlers/utilidade/downloads/` contém validação de destino, binários, cookies, legendas, plataformas e entregas. |
| Cobrança | `handlers/financeiro/cobranca.js` | `handlers/financeiro/cobranca/` separa planos, convites, pagamentos, renovação, assinaturas, administração e manutenção. |
| Pets | `handlers/diversao/pets.js` | `handlers/diversao/pets/` separa persistência, coleção, captura, cuidados, competição, abrigo e agenda. |
| Brincadeiras | `handlers/diversao/brincadeiras.js` | `handlers/diversao/brincadeiras/` reúne ações, afinidades, medidores, desafios, futebol e minijogos. |

### Ao adicionar um comando

1. Implemente a ação no domínio correspondente e mantenha a exportação pública.
2. Registre o nome e os aliases no módulo de despacho. Retorne `true` ao consumir a mensagem e `false` para o próximo módulo.
3. Preserve a ordem em `commandDispatchers`. Um comando específico pode compartilhar o início do nome com outro. Mantenha as verificações de permissão e plano antes da ação.
4. Teste o efeito no socket simulado, a menção, as negativas e a ausência de duplicação. Ao verificar conteúdo, use `normalizarTextoFormatado` somente nas asserções que independem da quebra de linha. Para testar o layout, compare o texto bruto.

### Ao alterar uma rota

Use o módulo em `routes/api/` e receba explicitamente as dependências necessárias. A ordem dos registros em `routes/api.js` determina a precedência e os middlewares aplicados. Em testes de HTTP, injete modelos simulados e use uma porta local temporária. Evite importar `bot.js` nos testes.

### Validação local

- `npm run check` verifica sintaxe, JSON e marcadores indevidos sem iniciar os serviços. Dados locais do bot e cookies ficam fora da varredura de código.
- `npm run test:core` exercita moderação, rotas, cache, ciclo de vida, perfil e persistência de jogos com dependências simuladas.
- `npm test` executa a suíte geral. Use um ambiente isolado, sem credenciais de produção. Os testes de integração precisam dos ambientes de teste apropriados.

O processo do Node Test Runner usa dados em memória no módulo `utils/persistence.js`. Essa proteção se limita ao histórico local desse módulo. Outros serviços têm armazenamento próprio.
