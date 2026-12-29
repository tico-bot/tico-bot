# Tico Criaturas 2.0 — Lote 2: Catálogo e experiência inicial

- 12 artes originais vetoriais (PNG 512 × 512, seis afinidades). Fonte reproduzível: src/scripts/generate-creature-art.cjs. Sem recursos externos e sem IA em runtime.
- Catálogo visual 1.0, IDs, raridades, orçamento de atributos e habitats preservados. Chaves de arte validadas.
- !menucriaturas: lista nativa de coleção, exploração, treinamento e combate; comandos do catálogo central, retorno e fallback textual. Pets permanecem até o Lote 9.
- !dex [número/nome]: ficha ilustrada; !dex [afinidade/raridade/habitat]: filtro; !dex minhas/faltam: espécies na coleção atual, restritas ao grupo.
- !criaturas [página] ou !criaturas buscar <termo> | <página>: pesquisa de apelidos, espécies, raridades, afinidades e habitats; mantém posições originais. Trocas/libertação futuras exigirão revisão da referência numérica.
- !criatura <número>: ficha ilustrada com progressão e atributos do serviço central. !companheiro: consulta a criatura principal pelo serviço de equipe; seleção por número preservada.
- Pesquisa literal e sem acentos extraída da central de usuários; IDs do menu derivados da estrutura central. Snapshot do site sincronizado.
- Nenhuma mudança de probabilidades, economia, evolução real, ativação, migração, sessão, push ou deploy.
