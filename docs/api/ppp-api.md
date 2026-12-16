# API PPP — backend principal do Tico Bot

**Estado:** API ativa no processo local do Tico Bot, com MongoDB e WhatsApp conectados. A publicação em produção não foi feita.

A API reutiliza o Express, o JWT, os quatro modelos MongoDB e a sessão WhatsApp já existentes. Não cria uma base paralela no site.

## Montagem e autenticação

- Router principal: \`src/routes/api.js\`.
- Prefixo: \`/api/ppp\`.
- Router PPP: \`src/routes/api.ppp.js\`.
- Todas as rotas passam pelo middleware JWT existente.
- Sessões de link do tipo \`tokenType: "profile"\` são recusadas; é necessário login completo do painel.
- O utilizador é obtido exclusivamente de \`req.user.idWhatsApp\`. O browser não escolhe o proprietário, aliases ou JID.
- O backend expande aliases PN/LID pela camada \`src/utils/identity.js\`.
- A conta é consultada e contas inexistentes ou banidas são recusadas.
- O socket Baileys é obtido do módulo \`bot.js\` já carregado, sem provocar um novo arranque do bot.

## Endpoints

| Método | Caminho | Objetivo |
|---|---|---|
| GET | \`/api/ppp\` | Bootstrap, perfis próprios visíveis, contagens e regras de segurança |
| GET | \`/api/ppp/groups\` | Grupos em que a conta autenticada ainda participa |
| GET | \`/api/ppp/profiles\` | Perfis próprios cuja participação no grupo de origem foi confirmada |
| POST | \`/api/ppp/profiles\` | Criar perfil num grupo escolhido, após confirmação de membro |
| PATCH | \`/api/ppp/profiles/:code\` | Alterar dados permitidos do próprio perfil |
| DELETE | \`/api/ppp/profiles/:code\` | Excluir perfil e os registos PPP associados |
| GET | \`/api/ppp/discovery?profileCode=...\` | Descobrir perfis elegíveis a partir de um perfil próprio |
| POST | \`/api/ppp/actions\` | Registar PEGA, PENSA ou PASSA e gerar Match recíproco |
| GET | \`/api/ppp/matches\` | Consultar Matches dos próprios perfis |
| POST | \`/api/ppp/blocks\` | Bloquear um perfil na rede |
| POST | \`/api/ppp/reports\` | Denunciar um perfil e aplicar bloqueio |
| GET | \`/api/ppp/contact/:profileCode\` | Solicitar contacto sob consentimento mútuo adulto |

## Regras aplicadas no servidor

1. Idades são autodeclaradas; a API nunca as apresenta como verificadas.
2. As faixas 13–17 e 18+ permanecem isoladas em cadastro, edição, filtros, descoberta e ações.
3. Não é permitido atravessar a barreira etária ao editar um perfil existente.
4. Orientação sexual e consentimento para partilhar contacto só são aceites em perfis 18+.
5. A descoberta confirma a presença atual do titular no grupo de origem através de \`groupMetadata\`; grupos que o bot já não consegue consultar são excluídos.
6. Preferências e bloqueios são processados no backend. Não são incluídos no cartão público.
7. Os DTOs públicos não incluem JIDs, número de telefone, aliases PN/LID, IDs de grupo, bloqueios, preferências privadas ou buffers de foto.
8. Os Matches apenas são devolvidos ao titular e o perfil parceiro tem de continuar no grupo de origem.
9. O contacto exige Match ativo, ambos os perfis 18+, consentimento dos dois e presença atual dos dois participantes nos grupos de origem. O número é resolvido apenas por PN ou mapeamento PN/LID validado.
10. As denúncias têm limite de três por 24 horas e motivo entre 8 e 300 caracteres.
11. As rotas PPP têm limite adicional de 90 pedidos por minuto.
12. Campos desconhecidos são recusados nos endpoints de escrita.

## Organização dos módulos

- \`api.ppp.js\`: router, autenticação adicional da conta e operações de perfil.
- \`api.ppp.mutations.js\`: ações, Matches, bloqueios, denúncias e consentimento de contacto.
- \`ppp-api.shared.js\`: identidade, validação, autorização por grupo e DTOs.
- \`ppp-api.discovery.js\`: descoberta, Matches e resumo.
- \`api.ppp.test.js\`: testes de segurança e regras de dados.

Os módulos novos permanecem abaixo de 400 linhas.

## Testes executados

- Testes de rota PPP: 10 aprovados.
- Testes combinados PPP (rotas, modelos, utilitários e handlers preexistentes): 58 aprovados.
- Regressão ampliada anterior (API PPP + autenticação + privacidade + suite PPP preexistente): 75 aprovados, 0 falhas.
- Após a ativação local, a suite atual da API PPP voltou a passar: 10 aprovados, 0 falhas.
- Verificação sintática com \`node --check\` nos cinco módulos PPP e no roteador principal: aprovada.
- \`npm run check\`: validou 496 arquivos (7 JSON e 478 JavaScript), sem falhas de JSON, sintaxe ou marcadores.

O processo local foi reiniciado de forma controlada, conectou ao MongoDB e ao WhatsApp e carregou o router atualizado. O smoke test HTTP confirmou: GET / retorna 200; GET /api/ppp sem JWT retorna 401 (rota ativa e protegida); e o preflight CORS do preview local retorna 204 com origem permitida. A API ainda não foi exercitada com um JWT real do navegador para criar/editar perfis ou fazer descoberta; isso deve ser a próxima verificação com a conta autenticada. Não houve implantação em produção.

## Estado operacional

- Processo local do Tico Bot em execução: comando node --max-http-header-size=65536 src/bot.js.
- MongoDB conectado e Baileys conectado; lock exclusivo do WhatsApp adquirido.
- Preview PPP disponível em http://127.0.0.1:4173/ppp.html.
- API PPP disponível em http://127.0.0.1:3000/api/ppp e protegida pelo JWT existente.
- A API de produção/Render não foi atualizada; o site em produção não deve apontar para estes endpoints até uma publicação coordenada.

Na inicialização ocorreu também uma falha não relacionada ao PPP: ReferenceError: FUSO_PET is not defined em src/handlers/diversao/pets.js (initPetScheduler). O bot e o WhatsApp conectaram mesmo assim, mas o agendador de pets pode não ter sido inicializado.


## Regra de unicidade por número

`POST /api/ppp/profiles` permite somente um perfil ativo por número de WhatsApp, mesmo que a conta participe de vários grupos. A consulta é feita no backend contra `userJid` e `identificadores` da identidade autenticada e dos aliases PN/LID resolvidos; o grupo selecionado não restringe a verificação. Um segundo cadastro retorna HTTP 409 (`PROFILE_ALREADY_EXISTS`). Para associar o número a outro grupo, é necessário excluir o perfil ativo anterior, o que também elimina ações e Matches vinculados a ele.


## Perfil universal e descoberta global

O perfil PPP pertence à identidade WhatsApp, não a um grupo. `POST /api/ppp/profiles` aceita somente `nome` e `idade`; `groupId` é rejeitado. O campo `grupoId` do modelo `PPPPerfil` permanece opcional apenas para compatibilidade com documentos antigos. Novos perfis são persistidos sem esse campo.

O servidor agrega os participantes confirmados dos grupos retornados por `groupFetchAllParticipating()` e considera elegível qualquer utilizador que ainda participe de pelo menos um grupo em que o Tico esteja presente. Não é necessário que os dois perfis pertençam ao mesmo grupo. A descoberta, ações, Matches, bloqueios, denúncias e a verificação de contacto tratam a rede como uma única área global. Novas ações/Matches/denúncias guardam `grupoId: 'rede-ppp'` como chave lógica global, sem expor esse identificador ao cliente.

Perfis legados com `grupoId` não são removidos nem alterados em massa; são tratados como universais pelas rotas. Se já existirem vários perfis ativos associados aos aliases da mesma identidade, o backend impede novos cadastros e a interface permite administrar os registros, para que duplicatas históricas possam ser removidas sem perda automática de dados.


## Campos expandidos e fotos

A criação e atualização aceitam os campos presentes em `PPPPerfil`: `bio`, `sexo`, `genero`, `generoOutro`, `preferenciaGenero`, `idadeBuscaMin`, `idadeBuscaMax`, `orientacaoSexual`, `permitirContato` e `fotoTipo`, além de nome e idade. Preferência e filtro de idade permanecem apenas no DTO do dono. Orientação sexual e consentimento de contacto são validados no servidor para maiores de 18 anos; o contacto permanece desativado por padrão. A opção de identidade `outro` exige descrição curta.

- `POST /api/ppp/profiles/:code/photo`: recebe somente `image` em Data URL base64, com entrada até 768 KB já comprimida no navegador. O servidor revalida a imagem com Sharp e grava WebP de até 360 KB (640 × 640).
- `GET /api/ppp/profiles/:code/photo`: entrega WebP com `Cache-Control: private, no-store`. Exige sessão autenticada, presença do utilizador e do titular em pelo menos um grupo da rede, e compatibilidade etária/preferências para visualização por terceiros. O dono pode consultar a própria foto.

As imagens não são publicadas em storage público nem expostas em URLs permanentes. O site envia e recebe imagens somente através das rotas autenticadas do backend principal.
