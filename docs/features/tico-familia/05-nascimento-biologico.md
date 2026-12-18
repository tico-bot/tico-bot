# Tico Família — Fase 5: nascimento biológico

**Estado:** serviço de domínio implementado e coberto por testes; integração do comando público permanece para a Fase 9.
**Implementação:** `src/services/familia/nascimento.service.js`.
**Compatibilidade:** regras de negócio actuais preservadas; `!tentarfilho` antigo continua activo.

## 1. Contrato do serviço

`NascimentoService.tentarNascimento({ idGrupo, msg, relacionamentos })` não envia mensagens nem interpreta prefixos. Devolve um resultado de domínio, que o handler novo converterá em resposta WhatsApp.

Estados esperados:
- `relacionamento_necessario`
- `participante_nao_autorizado`
- `cooldown` com tempo restante
- `limite_atingido` com contagem e máximo
- `reserva_indisponivel`
- `tentativa_sem_sucesso` com variação de mensagem
- `nascido` com documento Filho e resultado do efeito de licença parental

Erros inesperados de persistência ou de infraestrutura são propagados ao handler para tratamento central de logs e mensagens.

## 2. Regras legadas preservadas

| Regra | Valor |
|---|---:|
| Probabilidade de nascimento | 40% |
| Máximo de filhos por casal e grupo | 3 |
| Cooldown por responsável | 20 minutos |
| Felicidade inicial | 100 |
| Fome inicial | 100 |
| Sono inicial | 100 |
| Alegria inicial | 100 |

- Exige relacionamento actual reconhecido no grupo.
- Os dois responsáveis são identificados através do `FamiliaService.resolverCasalAtual`, que usa o lookup central de relacionamentos e aliases PN/LID.
- O participante que executa a tentativa consome o seu próprio campo persistido `Usuario.ultimaTentativaFilho`.
- A tentativa sem sucesso também consome o cooldown, como no sistema antigo.
- O limite de três filhos é contado para o mesmo par, independentemente da ordem de `jidA` e `jidB`.
- A criação mantém sexo, nomes e personalidades existentes em `config.js`.
- O filho nasce saudável, com guarda livre, timestamps actuais e os quatro atributos a 100.

## 3. Reserva de cooldown

O repositório `src/repositories/familia/usuario.repository.js` centraliza:
- consulta do último timestamp;
- reserva atómica através de `Usuario.findOneAndUpdate`;
- filtro com `ultimaTentativaFilho: null` ou timestamp anterior ao limite;
- leitura do timestamp actual quando uma reserva concorrente não consegue actualizar.

A reserva utiliza o campo já existente em `Usuario`. Não foi alterado o schema nem criado campo paralelo.

## 4. Capacidade máxima e concorrência

O serviço `src/services/familia/capacidade.service.js` serializa operações por núcleo:
- a chave inclui o JID do grupo e os dois conjuntos de identidades já expandidos pelo Tico Identity;
- PN e LID equivalentes produzem a mesma chave, desde que o chamador forneça o conjunto de aliases resolvido;
- chamadas simultâneas para o mesmo núcleo entram numa fila;
- núcleos diferentes continuam a executar em paralelo;
- o mesmo mecanismo deverá ser usado na confirmação da adoção, na Fase 6, para que nascimento e adoção respeitem o mesmo limite.

### Limite operacional da trava

A fila é em memória e vale para o processo Node actual. O Tico Runtime já protege a posse do socket WhatsApp com um lock exclusivo entre instâncias, pelo que o caminho dos comandos do bot tem um único processo activo. Esta implementação não é uma reserva distribuída do MongoDB: se outro serviço, API ou processo independente passar a criar filhos/adopções, ele terá de usar uma reserva persistente comum antes de ser considerado escritor autorizado do domínio.

Os testes provam concorrência entre operações deste processo; não provam exclusão global contra escritores externos. Também verificam que uma licença parental demorada ocorre fora da trava e não bloqueia o outro responsável.

## 5. Ordem da operação

1. Validar grupo e relacionamento actual.
2. Confirmar que o remetente corresponde exactamente a um dos responsáveis.
3. Adquirir a trava do núcleo.
4. Ler o relógio **depois** da aquisição da trava.
5. Consultar cooldown do responsável.
6. Contar filhos do casal dentro do grupo.
7. Se o máximo foi atingido, sair sem consumir cooldown.
8. Reservar o cooldown atomicamente no documento Usuario.
9. Sortear o resultado, preservando a probabilidade e a ordem de sorteios legadas.
10. Se houver nascimento, criar o documento Filho com os atributos iniciais actuais.
11. Só depois da persistência do filho e da libertação da trava, executar a integração de licença parental do Modo República.

A leitura de `now` após a aquisição da fila evita que uma operação que aguardou na fila use o horário antigo da chegada da mensagem.

## 6. Licença parental como efeito posterior

O serviço aceita as funções de integração do Modo República por injeção. A licença só é tentada depois de `Filho.create` ter confirmado o nascimento.

Se a licença falhar:
- o nascimento continua a retornar `status: nascido`;
- o documento Filho permanece confirmado;
- o erro é devolvido em `erroEfeitoSecundario`;
- o handler futuro deverá registar/relatar o erro sem afirmar que o nascimento falhou.

O service não envia avisos privados nem mensagens no grupo; essa apresentação fica para a Fase 9.

## 7. Testes

A bateria cobre:
- ausência de relacionamento e participante que não pertence ao casal;
- cooldown activo, reserva concorrente e falha de reserva;
- limite de três filhos sem consumir cooldown;
- tentativa sem sucesso e cooldown consumido;
- nascimento com campos, identidade e timestamps legados;
- licença parental depois da criação e falha secundária sem rollback;
- duas chamadas simultâneas feitas pelos dois responsáveis, com dois filhos existentes: apenas uma cria o terceiro, a outra encontra o limite;
- leitura do relógio depois da aquisição da trava;
- validação de grupo, data e gerador aleatório.

Última bateria direccionada de serviços, repositórios, handlers auxiliares e regressões antigas: **74/74 aprovados**.

## 8. O que falta para concluir a Fase 5

- Ligar o novo comando/handler de `!tentarfilho` na Fase 9, preservando prefixos, formato de mensagens, menções e respostas de licença parental.
- Fazer teste de integração com MongoDB controlado para verificar a reserva de cooldown e a contagem real.
- Confirmar que os efeitos do Modo República continuam compatíveis quando chamados a partir do novo handler.
- Na Fase 6, aplicar a mesma trava ao caminho que confirma a adoção.

O Router e o handler antigo permanecem intactos. Nenhuma escrita em MongoDB real foi efectuada por esta etapa.
