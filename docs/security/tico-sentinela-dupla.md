# Tico Sentinela — duas sessões observadoras

## Estado

Preparação local. A segunda sessão está desligada; nenhum número novo foi conectado, nenhuma sessão foi apagada, nenhum código foi solicitado e o Render não foi modificado.

## Arquitetura

- Principal: único socket administrativo; executa comandos, filtros e consequências.
- Sentinela 1: configuração, namespace e sessão antigos preservados (`tico-sentinela:`).
- Sentinela 2: slot fixo `sentinela-2`, namespace distinto `tico-sentinela-2:`, lifecycle e reconexão independentes.
- Ambas são iniciadas exclusivamente no processo principal, sob seu lock existente. Não são instâncias do VIP Comunidade e não usam o banco secundário.
- O gerenciador compartilha os serviços existentes de identidade, filtros, Anti-Delete, Anti-Edit e Status de grupo. As duas observadoras compartilham a função de memorização de mensagens; o roteador principal conserva a deduplicação das consequências. Os IDs são correlacionados por grupo e mensagem, independentemente da representação PN/LID.
- Eventos de recepção incluem o identificador não sensível `sentinela-1` ou `sentinela-2` na auditoria (origem genérica `sentinela` continua compatível). O número de telefone não é armazenado nesse identificador nem nos logs de auditoria.
- Cada socket tem namespace e estado de autenticação separados. Nenhum logout ou falha limpa automaticamente credenciais. A parada aguarda as gravações pendentes das sessões.
- A Sentinela 2 exige número internacional válido, diferente do Principal e do primeiro número, e verifica as identidades confirmadas pelo socket. Números duplicados, sessão de outro telefone ou identidade não confirmada bloqueiam o encaminhamento. O Principal e a primeira Sentinela continuam rodando.

## Configuração

As variáveis existentes `TICO_SENTINELA_ENABLED` e `TICO_SENTINELA_PHONE_NUMBER` continuam controlando a primeira observadora. Não trocar seu telefone nem seu namespace.

```dotenv
TICO_SENTINELA_2_ENABLED=false
TICO_SENTINELA_2_PHONE_NUMBER=
TICO_SENTINELA_2_PAIRING_ALLOWED=false
```

O número informado pelo responsável fica exclusivamente em ambiente privado (.env ignorado pelo Git ou configuração protegida do Render quando autorizado). O exemplo permanece vazio.

A segunda sessão exige a flag ENABLED com valor exato `true`. Se ainda não estiver registrada, exige também `TICO_SENTINELA_2_PAIRING_ALLOWED=true` antes de criar o socket e solicitar o pareamento. Com a flag de pareamento desligada a sessão registrada pode reconectar, mas uma sessão nova não gera código.

## Ativação futura — somente mediante autorização

1. Confirmar o número e se os grupos em que ele participará são administrados pelo responsável; nunca instalar observadoras em grupos sem autorização.
2. Publicar o código testado caso ainda esteja local. Garantir que apenas o serviço pretendido do Tico Principal execute as sessões.
3. Preservar todas as variáveis da primeira Sentinela. No Render, configurar o novo telefone e os dois flags da segunda sessão somente após a autorização.
4. Acompanhar o log identificado **TICO SENTINELA 2 — PAREAMENTO WHATSAPP**. O responsável digita o código no aplicativo do próprio número. O código não deve ser registrado em arquivos ou repassado a terceiros.
5. Confirmar que Principal, Sentinela 1 e Sentinela 2 estão conectados e que a segunda permanece observadora, sem executar comandos. Desligar a permissão de pareamento após registrar a sessão.
6. Se precisar pausar só a segunda, configurar ENABLED=false. Não apagar o namespace da primeira; preservar credenciais para reconexão posterior.

## Validação

Testes com sockets fictícios cobrem opt-in desligado, namespace e limpeza isolados, duplicidade de telefones e identidades, pareamento autorizado separadamente, deduplicação por grupo/ID, falhas de uma sessão sem afetar a outra e encerramento. Não são testes com números reais, nem demonstram que a segunda conta está conectada.
