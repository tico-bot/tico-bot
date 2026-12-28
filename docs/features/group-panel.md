# Painel de grupos do Tico

## Escopo

A página `grupos.html` utiliza a sessão de conta normal, nunca o token de administrador global. O painel global permanece em `admin.html`. O frontend estático usa a origem existente da API do bot; não cria outro serviço, não importa o socket e não envia comandos simulados pelo WhatsApp.

## Autorização

- A API autentica a conta, verifica o estado da conta e rejeita sessões de perfil/link mágico.
- A disponibilidade do grupo é descoberta pelas listas do socket, mas cada autorização consulta metadados atuais diretamente, sem permitir fallback em cache antigo.
- A identidade precisa corresponder a um único participante na metadata (PN/LID). Histórico de carteira, IDs informados pelo cliente e privilégios globais não concedem acesso por grupo.
- Proprietários e administradores podem configurar; moderadores do Tico têm leitura nesta primeira versão.
- O acesso completo do plano é exigido para alterações de moderação e configurações pagas; o prefixo segue disponível no modo limitado. Não altera planos.
- Operações de remoção exigem o Tico como administrador, alvo único, referência HMAC de participante e resposta de sucesso do WhatsApp. Administradores, proprietário, moderadores, próprio usuário e Tico são protegidos.
- Toda resposta tem `Cache-Control: private, no-store`. Não devolve números, mensagens brutas ou dados administrativos globais.

## Contrato HTTP

Base: `/api/group-panel`. Todas as rotas exigem a sessão normal e cada rota de grupo revalida autorização.

| Método | Caminho | Descrição |
| --- | --- | --- |
| GET | /groups | Grupos cuja permissão foi confirmada |
| GET | /groups/:jid/overview | Visão geral e plano |
| GET/PATCH | /groups/:jid/config | Configuração autorizada |
| GET | /groups/:jid/members | Participantes atuais, paginação e busca |
| POST | /groups/:jid/members/:ref/remove | Remoção individual confirmada |
| GET | /groups/:jid/activity | Ciclo semanal e indicadores |
| GET | /groups/:jid/audit | Incidentes Anti-Link paginados por grupo |
| GET | /groups/:jid/audit/:incident | Linha temporal, filtrada pelo grupo na consulta e na contagem |

## Organização

- `tico-group-panel-access.js`: autenticação contextual, identidade e autorização.
- `tico-group-panel-config.js`: lista de campos permitidos, validação, persistência e invalidação dos caches.
- `tico-group-welcome-config.js`: estados e mutações compartilhados pelos comandos WhatsApp e painel.
- `routes/api/group-panel.js`: composição HTTP, projeção de dados, respostas e auditoria.
- `GrupoConfig`: fonte oficial. O setter central do prefixo também é usado pela rota administrativa global.
- `anti-link-audit-query.js`: consulta existente estendida para escopo obrigatório no painel.
- `configuracao.js`: reutiliza estado de boas-vindas e expõe os resets de Anti-Flood/Slow Mode.

## Validação e implantação

Rodar `npm run check`, a suíte do bot e os testes direcionados de painel, autorização, moderação, boas-vindas e auditoria. No site, rodar `npm run validate`. Implantar primeiro o backend e depois o site, após validação com grupo piloto autorizado. Não verificar remoções com membros reais sem autorização explícita.

Ainda não inclui gestão web de advertências ou silenciamento, decisão de pendências semanais e o acesso de escrita dos moderadores. Esses itens devem reutilizar as políticas existentes e passar por testes de autorização próprios. Não há ativação automática da produção.
