# Ausência temporária no WhatsApp

No menu de utilidades, use o prefixo configurado no grupo.

- `/afk` ativa a ausência por até 24 horas.
- `/afk estudando` inclui um motivo visível no grupo. O limite é de 120 caracteres. Evite dados pessoais.
- `/afk voltar` encerra o estado. Conversar normalmente também encerra a ausência, sem mensagem adicional. Outros comandos preservam o estado.

O roteador mantém suas regras de acesso e moderação. A funcionalidade recebe apenas eventos ao vivo do tipo `notify` com ID, horário recente e participante do grupo. O histórico sincronizado não ativa nem encerra a ausência. A identificação usa vínculos PN/LID verificados e ignora aliases sem confirmação.

Uma resposta direta ou menção gera um aviso com tempo decorrido e motivo opcional. Há um intervalo de dois minutos por pessoa ausente em cada grupo, inclusive entre remetentes diferentes. Para limitar mensagens em massa, o serviço examina até 20 alvos e reúne até cinco ausentes por aviso.

## Dados e expiração

A coleção `group_afk` possui índice único por grupo e titular e índice TTL em `expires`. A leitura desconsidera ausências vencidas antes mesmo da remoção física pelo MongoDB. No retorno, o motivo e os dados de aviso são removidos imediatamente. O registro de deduplicação guarda no máximo 16 IDs de alterações e expira após 11 minutos. Nenhum texto de conversa é salvo pelo AFK. O cache de 30 segundos guarda somente a existência de ausências por grupo e é invalidado nas alterações locais.

## Verificação local

No diretório do bot, execute `node --test tests/services/tico-afk.test.js`. A integração cria uma instância temporária em uma porta local livre. Em instalações diferentes do MongoDB 9.0 para Windows, indique o caminho do executável em `TICO_TEST_MONGOD`. Sem o executável, o teste de integração é pulado. O socket é simulado.

Para verificar o catálogo, execute `npm run preview` no site e procure por `afk` em `comandos.html`. O catálogo estático é gerado por `src/scripts/export-command-catalog.cjs`.
