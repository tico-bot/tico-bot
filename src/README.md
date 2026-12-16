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
