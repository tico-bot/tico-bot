# Diretório administrativo de usuários

A aba Usuários do painel global utiliza a sessão administrativa existente. A busca incremental não usa a rota de detalhe a cada tecla e não amplia as permissões da área Contas.

## Contrato

- `GET /api/admin/usuarios/busca?q=65&page=1&limit=20`: pesquisa literal por nome (incluindo acentos), nome de usuário, telefone parcial, JID, UID e vínculos PN/LID verificados. Inclui registros que possuem apenas carteira de grupo. Mínimo de dois caracteres úteis; resultados limitados, com página, total e `hasMore`.
- `GET /api/admin/usuario/:idWhatsApp`: consulta detalhes por identidade selecionada. Preserva o contrato anterior e inclui aliases, cadastro, status, cargo, advertências e investimento bancário total/por grupo.
- `GET /api/admin/usuarios`: mantém o uso preexistente da listagem de advertências e banimentos.

O diretório usa os resolvedores de identidade, projeções de nome/telefone e regras de leitura de carteira já centralizados. Não infere telefone a partir de um LID, não mescla documentos nem soma espelhos duplicados. Consultas parciais não executam mutações; as ações econômicas e de moderação mantêm os endpoints existentes e verificam o alvo exato.

A busca possui limite próprio por IP e sessão administrativa, sem alterar os limites de login. As respostas não contêm e-mail, senha, hash, sessão ou credenciais. O banimento não pode atingir o próprio administrador nem uma conta administrativa.

## Validação

Testes de contrato e autorização em `tests/routes/api.admin-user-directory.test.js`; cobertura de ações administrativas nas suítes existentes. A interface e a pesquisa usam dados simulados nos testes para evitar operações em contas reais.
