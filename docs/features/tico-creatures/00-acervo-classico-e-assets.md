# Tico Creatures — Inventário do Acervo Clássico

**Documento:** 00 — Acervo Clássico e assets de personagens  
**Verificação:** 16/12/2026  
**Estado:** inventário técnico; candidatos ainda não registados  
**Objetivo:** separar personagens legados, imagens disponíveis e espécies originais do novo RPG.

---

## 1. Resultado da verificação

A consulta do código e da pasta de imagens encontrou:

| Elemento | Quantidade |
|---|---:|
| Definições ativas em PERSONAGENS, em pets.js | 11 |
| Arquivos em image/Pet | 17 |
| Imagens já referenciadas pelo catálogo ativo | 11 |
| Imagens presentes, mas sem definição ativa | 6 |
| Referências do catálogo ativo sem arquivo correspondente | 0 |

A contagem foi conferida lendo o array PERSONAGENS e comparando os nomes dos arquivos referenciados com os arquivos existentes na pasta. Os seis arquivos abaixo estão presentes, mas não são referenciados por nenhuma das 11 definições ativas.

## 2. Novos assets sem registo de personagem

| Arquivo | Situação |
|---|---|
| Capitão-Judeu.jpg | Imagem disponível; falta definição no catálogo |
| Femboy-Gato.jpg | Imagem disponível; falta definição no catálogo |
| Femboy.jpg | Imagem disponível; falta definição no catálogo |
| Mbappechina.jpg | Imagem disponível; falta definição no catálogo |
| Pegue-o-gato.jpg | Imagem disponível; falta definição no catálogo |
| Vinicias-Juniar.jpg | Imagem disponível; falta definição no catálogo |

Esta lista regista os nomes dos arquivos, não confirma a interpretação visual, a identidade, a descrição ou os atributos dos personagens. Esses dados deverão ser conferidos antes do cadastro.

## 3. O que significa "imagem disponível"

Uma imagem numa pasta não se torna automaticamente um personagem capturável.

O sistema legado escolhe os personagens a partir do array PERSONAGENS em pets.js. Esse array também associa cada entrada a um type, nome, arquivo, atributos, habilidade e passiva.

Portanto, os seis assets novos ainda não participam automaticamente de:

- sorteios de spawn;
- captura;
- catálogo apresentado pelos comandos antigos;
- resolução de imagem de um personagem por type;
- atributos e habilidades do personagem.

Para registá-los no sistema antigo seria necessário definir explicitamente os seus metadados e atualizar testes e referências. Isso não faz parte deste inventário nem da Etapa 5.

## 4. Separação entre legado e Tico Creatures

O Acervo Clássico reúne as definições antigas e os assets de personagens associados a essa experiência. Não é o mesmo que o novo catálogo de espécies.

| Acervo | Conteúdo |
|---|---|
| Tico Pets / Acervo Clássico | 11 definições ativas atuais e 6 imagens ainda sem definição |
| Tico Creatures | 12 espécies originais propostas no catálogo da Etapa 2 |

Os seis arquivos não serão convertidos automaticamente em espécies, afinidades ou formas evolutivas. Também não serão eliminados nem renomeados.

## 5. Procedimento recomendado para cadastro futuro

Antes de ativar um novo personagem legado:

1. conferir visualmente o arquivo e o nome apresentado;
2. confirmar o nome público que deve aparecer no jogo;
3. escolher um type técnico estável e sem colisão;
4. definir descrição, raridade e atributos com valores aprovados;
5. definir habilidade e passiva, caso aplicável;
6. ligar o type ao arquivo exato;
7. atualizar testes de catálogo, spawn, captura e apresentação;
8. validar o fallback de getPersonagem para que um type desconhecido nunca seja confundido silenciosamente com outro personagem;
9. verificar a compatibilidade com inventários e personagens já guardados nas carteiras.

Não inventar nomes, atributos ou habilidades apenas a partir do nome de um arquivo. Se o conteúdo visual for ambíguo, pedir validação antes de o publicar.

## 6. Regra de preservação

Os assets já existentes deverão permanecer disponíveis. Nenhuma imagem ou definição antiga será substituída por uma espécie nova.

O Acervo Clássico poderá continuar a receber personagens enquanto o catálogo Tico Creatures se desenvolve. A existência de um novo personagem legado não exige mudar a matriz de afinidades, os atributos-base ou o cânone das espécies originais.

---

## 7. Resumo

Na verificação de 16 de dezembro de 2026, foram encontradas 11 definições ativas e 17 imagens, das quais seis ainda não estão ligadas ao catálogo de personagens. Os seis arquivos foram documentados como candidatos pendentes. A distinção entre esses assets, as definições antigas e as 12 espécies originais de Tico Creatures fica agora explícita.
