# Catálogo público de comandos — Lote 6

A Central de Comandos consulta `GET /api/public/commands`. É uma API de leitura
de metadados editoriais, sem autenticação, acesso a dados de clientes, socket ou
mutações. O prefixo "/" é exemplificativo: o Tico continua aceitando os prefixos
já configurados.

## Organização

- `src/config/tico-command-docs.js`: definição única das entradas públicas,
  descrições, sintaxe, exemplos, sinônimos, contexto e permissões. As variantes
  de uma mesma palavra, como `level` e `level on/off`, têm IDs distintos.
- `src/config/tico-menu-categories.js`: estrutura original de navegação do menu,
  compartilhada com a verificação do catálogo e com a URL da documentação.
- `src/services/tico-commands/public-catalog.js`: projeção da API e fonte central de contagem; utiliza
  `isFreeGroupCommandAllowed` para as etiquetas de acesso dos grupos.
- `src/routes/api.public.commands.js`: montagem pública de consulta.
- `src/scripts/export-command-catalog.cjs`: exportação determinística.

O catálogo é documental, **não é um roteador de execução**. Permissões reais são
decididas pelo código existente, no contexto da mensagem, do grupo, da
identidade, do plano e dos recursos habilitados. "Grupo gratuito" indica
liberação da política de acesso, não dispensa as permissões administrativas.
Quando há variantes ou restrições adicionais, o catálogo marca a opção
condicional e indica cuidados. O uso privado é gratuito, mas não permite
comandos exclusivamente de grupo.

Na versão inicial, 511 ações públicas documentadas em 15 áreas (634 grafias
distintas entre comandos e aliases). Não se trata de uma contagem de todas as
rotas internas, callbacks ou operações do proprietário. A curadoria não expõe
comandos de gestão financeira global, comandos de manutenção/depuração,
callbacks internos, ferramentas privadas ou de maior risco. Comandos com
parâmetros que dependem de uma conta ou grupo usam modelos a preencher, e não
dados reais. Os módulos de criaturas/pets continuam sujeitos à habilitação
existente; este lote não altera sua implementação.

## Contagem centralizada

O campo `counts` é recalculado a partir do catálogo a cada projeção.
Contém nomes principais distintos, aliases adicionais distintos, total de nomes,
ações documentadas e categorias. Variantes do mesmo nome não aumentam o total
de nomes; o prefixo e o número de execuções não interferem. O /ping utiliza
a mesma função; a API e o snapshot incluem os totais sem números fixos.

## Sincronização

A partir do Tico-Bot, no layout habitual de desenvolvimento:

```powershell
node src/scripts/export-command-catalog.cjs --write ../../Web/Tico-Bot-Site/apps/website/assets/data/command-catalog.json
node src/scripts/export-command-catalog.cjs --check ../../Web/Tico-Bot-Site/apps/website/assets/data/command-catalog.json
```

Sem argumentos, o exportador escreve o JSON no stdout. Após editar a definição
editorial, regenere o snapshot do site. Os testes confrontam entradas e aliases
com as declarações do roteador e mapas de comandos (incluindo filtros, futebol,
cobrança e comunidade). Isso verifica a ligação de nomes, mas não substitui
os testes de execução e segurança dos handlers.

A página do site pode consultar a API em tempo real e utiliza o snapshot quando a
API estiver indisponível. O snapshot é uma projeção gerada; não deve ser editado
manualmente.
