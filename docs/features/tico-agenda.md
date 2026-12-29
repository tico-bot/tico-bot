# Tico — Agenda, lembretes, eventos e enquetes (Lote 4)

## Auditoria

O modelo legado `Lembrete` já persistia texto, autor e conversa, mas a listagem e o cancelamento buscavam somente o autor, permitindo cruzamento de escopos. O worker marcava como enviado antes do envio e voltava a tentar após qualquer falha, sem distinguir aceitação incerta. O handler não estava conectado ao roteador atual. As enquetes nativas mantinham `activePolls` em memória por 24 horas e substituíam a contagem com cada lote de atualizações; não havia callback `getMessage` persistente para recuperar o segredo nativo.

O agendador geral `tico-scheduler/index.js`, o fuso de Brasília em `utils/config/tempo.js`, identificadores, cartão oficial e autorização do painel de grupos foram reutilizados. Mensagens programadas comerciais continuam no gestor específico do VIP Comunidade (mesmos benefícios e condições); não foi ativado o módulo legado de aniversários/ranking. O sorteio imediato permanece imediato, sem persistir listas de participantes desnecessariamente.

## Lembretes

- Página autenticada `agenda.html`, acessível pelo perfil e navegação, para criar, consultar, remarcar e cancelar lembretes pessoais, inclusive diários/semanais com quantidade explícita. O formulário exige autorização de envio ao próprio privado. Horários de Brasília.
- Comandos /lembrete 30m texto, /lembrete em AAAA-MM-DD HH:mm | texto, /lembretes e /lembrete cancelar código. No grupo, agendamento de mensagem exige administrador autorizado e acesso completo; listagem e cancelamento respeitam autor e conversa.
- `Lembrete` continua na coleção original, com status, locks, tentativas, idempotência e slots. Limite de dez lembretes ativos por identidade verificada, incluindo documentos legados. Dados antigos enviados não são reenfileirados.
- Worker usa claim atômico recuperável antes de iniciar a operação. Falhas transitórias anteriores ao envio são reagendadas com backoff (até cinco tentativas). Uma tentativa de envio iniciada e não confirmada fica incerta, nunca é repetida automaticamente. Reinício retoma claims vencidos e lembretes pendentes; ocorrências antigas acima de 24 horas são puladas/expiradas. Ciclos são ancorados no calendário local. Estado terminal tem retenção de 30 dias.
- Checagem atual de grupo, administrador, plano, bot ativo, identidade e bloqueio antes de entregar. O socket atualizado é usado pelo scheduler central a cada conexão. Não há chamada a contatos reais nos testes.

## Eventos

A nova seção Agenda em `grupos.html` usa as permissões existentes do painel, sem criar acesso ao Admin global ou duplicar backend. Eventos têm nome, descrição, data, capacidade até 100, repetição diária/semanal até oito ocorrências e código. Até dez eventos ativos por grupo. Criação e edição somente por administrador com acesso completo; cancelamento pode ser efetuado pelo administrador mesmo após mudança do plano.

Confirmação de presença por /evento confirmar código [lembrete], /evento nao código, /evento sair código ou pela área de grupo. Lista de espera em ordem da resposta, promovida ao abrir vaga. Alteração de ocorrência redefine respostas com confirmação; a recorrência não reaproveita consentimento das presenças anteriores. O evento que passa sem bot disponível não provoca aviso obsoleto. IDs PN/LID confirmados são reaproveitados, saída de membro retira sua resposta e promove fila. A saída do bot cancela os eventos ativos daquele grupo. Leitura web mostra totais e a própria resposta, não os JIDs dos participantes.

Aviso no grupo é opt-in de administrador (15, 30 ou 60 min antes). A pessoa que confirma presença pode optar por lembrete no próprio privado, 30 minutos antes da ocorrência. O mesmo modelo Lembrete funciona como fila de entrega, com chave idempotente de evento + ocorrência + destino; a ocorrência, presença, autorização e consentimento são revalidados. Cancelamentos e remarcações invalidam avisos da versão anterior.

## Enquetes

A mesma entrada /enquete e o mesmo evento Baileys `messages.update` agora usam `agenda-polls.js`. Enquetes continuam nativas, limitadas a 12 opções, escolha única/múltipla e padrões Sim/Não/Talvez. O painel cria publicação nativa apenas com consentimento explícito e autorização atual. O código permite /enquete lista, /enquete resultado código e /enquete fechar código.

Antes de publicar, é reservado um ID de mensagem Baileys e persistida a mensagem nativa com seu segredo. `getMessage` consulta somente a enquete própria daquele chat e ID até seu encerramento. Votos são validados pelos hashes nativos das opções, acumulados por identidade verificada com chaves pseudonimizadas por enquete; substituição/retração e eventos antigos ou duplicados não inflam a contagem. O limite é 20 enquetes simultâneas por conversa e 1.200 votantes por enquete. O acompanhamento encerra em 24 horas ou manualmente, apaga segredo e votos individuais e mantém apenas totais por sete dias adicionais. O WhatsApp não oferece neste fluxo um fechamento nativo confiável: a contagem do Tico encerra, mas o aplicativo pode aceitar novos votos. Somente votos efetivamente recebidos e processados pelo Tico são computados; não se promete reconstrução de votos que não chegaram durante uma indisponibilidade.

## API e testes

- `/api/agenda/reminders`: GET, POST, PATCH e DELETE com sessão de conta e escopo próprio.
- `/api/group-panel/groups/:jid/agenda`: consulta, criação, edição, cancelamento, RSVP e enquetes, reaproveitando a autorização, o plano e a auditoria administrativa existentes.
- Modelos novos AgendaEvento e AgendaPoll guardam apenas dados necessários à funcionalidade. `Lembrete` foi evoluído sem apagar a coleção existente. Índices únicos protegem cotas/solicitações e TTL elimina registros expirados.
- Testes em MongoDB isolado: cota concorrente, isolamento de grupo/privado, PN/LID, restart, envio incerto, tentativas, alteração de horário, recorrência, presença, fila de espera, retirada de membro, segredo nativo e contagem acumulada de votos, autorização e consentimento. Testes de navegador Chrome em 1440, 390 e 320 px (site e painel de grupos).
- A validação não conecta o WhatsApp real e não inicia o bot de produção. Nenhuma alteração a planos, preços, Pix manual ou IA. Nenhum push/deploy.
