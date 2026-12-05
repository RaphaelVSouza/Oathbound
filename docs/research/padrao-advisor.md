# Padrão Advisor (Conselheiro): Arquitetura, Evidências e Limites

> [!NOTE]
> Este documento consolida duas notas sobre o Padrão Advisor herdadas de `docs/researches/`. Todos os números provêm de publicações técnicas, medições internas de fornecedores e benchmarks citados nas notas originais; as fontes não foram revalidadas externamente.

O **Padrão Advisor** (*Advisor Strategy*) é uma inversão topológica do modelo clássico *Orchestrator-Workers*: um modelo econômico conduz o laço operacional contínuo e consulta sob demanda um modelo de fronteira apenas para orientação estratégica pontual.

Para a decisão prévia de permanecer no agente único ou adotar subagentes, consulte [decisao-agente-unico-vs-multiagente.md](decisao-agente-unico-vs-multiagente.md). Para regras operacionais de `max_tokens` e ponto de equilíbrio em cache, veja também [otimizacao-contexto-custos-e-latencia.md](otimizacao-contexto-custos-e-latencia.md).

---

## 1. Linha de Base Prévia Obrigatória

Antes de acoplar um modelo Advisor, a linha de base de **agente único** deve ser otimizada e medida:

1. **Engenharia de Contexto e *Prompt Caching*:** Prefixos estáticos (instruções e esquemas de ferramentas) cacheados reduzem custos de re-leitura em **80% a 90%** (ou **83% a 86%**, com fatores de **4,8× a 7,2×**, segundo medições da Anthropic na Claude API).
2. **Varredura de Esforço de Raciocínio (*Thinking Levels*):** Avalie o modelo executor em `low`, `medium` e `high`. A documentação técnica da Anthropic (*Optimizing for Cost and Intelligence*) relata que, em muitos cenários de código, ajustar o esforço interno do próprio modelo produz compromisso custo/acurácia equivalente ou superior ao acoplamento de um Advisor, sem adicionar dependência multi-modelo.
3. **Auditoria de Prompts e *Skills*:** Remova instruções cognitivas legadas redundantes (ex.: "verifique duas vezes", *scratchpads* manuais que conflitam com o raciocínio nativo) e carregue ferramentas sob demanda via *Tool Search* ou *Skills* (redução de até 85% na sobrecarga de esquemas).

---

## 2. Topologia Invertida, Mecânica e Superfícies de API

- **Topologia Tradicional (*Orchestrator-Workers*):** Um modelo de fronteira caro planeja, decompõe tarefas e despacha trabalhadores econômicos em janelas isoladas.
- **Estratégia Advisor (Topologia Invertida):** Um modelo mais leve e econômico (**Executor**, ex.: Claude Sonnet ou Haiku) conduz a sessão de ponta a ponta — interage com o usuário, mantém o laço ReAct, executa ferramentas (`bash`, leitura/edição, busca) e inspeciona resultados. Ao enfrentar uma bifurcação complexa, impasse lógico ou decisão arquitetural crítica, ele consulta sob demanda um modelo de fronteira (**Advisor**, ex.: Claude Opus ou Claude Fable).

```text
Topologia Tradicional (Orchestrator-Workers):
[Modelo de Fronteira / Caro] (Planeja, Decompõe, Sintetiza)
       │          │          │
       ▼          ▼          ▼
   [Worker 1] [Worker 2] [Worker 3] (Modelos Rápidos / Baratos)

Estratégia Advisor (Topologia Invertida):
[Usuário / Tarefa] ──> [Modelo Executor / Econômico] (Laço ReAct, Ferramentas, Arquivos)
                              │  ▲
              Consulta plano  │  │  Retorna orientação concisa (400-700 tokens)
              quando bloqueado▼  │
                     [Modelo Advisor / Fronteira] (Sem ferramentas, sem contato com o usuário)
```

### Regras de Execução e Superfícies Documentadas

- **Sem decomposição explícita:** Não há particionamento em subtarefas paralelas, *pools* de trabalhadores nem grafos de orquestração.
- **Isolamento funcional estrito:** O Advisor **nunca executa ferramentas** e **nunca responde diretamente ao usuário**; atua exclusivamente como oráculo de planejamento.
- **Saída compacta:** O Advisor emite planos curtos de **400 a 700 tokens** de texto (ou **1.400 a 1.800 tokens** quando inclui raciocínio expandido/*thinking*, conforme registrado nos guias de arquitetura), contendo correções, próximos passos ou um sinal de parada (*stop signal*).
- **Superfícies da plataforma Anthropic (herdadas das notas):**
  - *Claude Messages API:* Ferramenta nativa de servidor `type: "advisor_20260301"` (cabeçalho beta `anthropic-beta: advisor-tool-2026-03-01`), executada dentro do mesmo ciclo HTTP sem gestão manual de contexto pelo cliente.
  - *Claude Managed Agents:* Bloco `advisor: {"type": "enabled", "model": "..."}` rodando em thread gerenciada (`anthropic.advisor`), que não consome o limite padrão de 25 threads filhas de subagentes e não aparece nas listagens comuns.

---

## 3. Vantagens Estruturais Documentadas

Quando aplicável, o padrão oferece quatro vantagens em relação à delegação clássica para subagentes:

1. **Zero sobrecarga de coordenação e roteamento:** Elimina grafos de orquestração, gestão de concorrência e inicialização de *pools* de trabalhadores.
2. **Preservação da integridade do contexto operacional:** Ao contrário de subagentes descartáveis que perdem detalhes sutis na síntese ("jogo do telefone"), o executor retém o histórico contínuo da sessão e os efeitos colaterais das ferramentas.
3. **Tarifação de fronteira confinada a saídas compactas:** A exploração verbosa e as chamadas de ferramentas rodam nas tarifas do executor; o modelo premium cobra apenas o plano conciso devolvido como retorno de ferramenta.
4. **Proteção contra a penalidade sequencial:** Em tarefas com dependência causal rígida ($N+1$ depende de $N$), em que subagentes degradaram entre -39% e -70% no *PlanCraft* (`arXiv 2512.08296v3`), o padrão Advisor preserva a execução sequencial unificada no executor.

---

## 4. Comportamento das Quatro Métricas Arquiteturais

| Métrica | Comportamento no Padrão Advisor | Fundamentação Técnica |
| :--- | :--- | :--- |
| **(a) Tokens Totais** | **Aumentam moderadamente** (não reduz tokens agregados) | O esquema da ferramenta Advisor adiciona cerca de **1.000 tokens de prompt por requisição** (amortizados via *prompt caching* nos turnos seguintes). Cada consulta reenvia o histórico acumulado ao Advisor e soma 400–700 tokens de saída ao contexto. |
| **(b) Contexto do Agente Principal** | **Preserva o histórico linear** | Não encolhe o contexto, mas preserva a coerência causal: o conselho entra como retorno estruturado de ferramenta no próprio histórico do executor. |
| **(c) Custo em Dólar** | **Altamente sensível à frequência de consulta e ao hiato tarifário** | Fica próximo ao custo do executor enquanto trabalhar sozinho; porém, se houver muitas consultas ou ganho marginal baixo, a tarifa premium do Advisor encarece a sessão além do modelo único. |
| **(d) Latência** | **Aumenta nos pontos de consulta (caminho crítico)** | As consultas ocorrem de forma síncrona e bloqueante (*in-turn*): o executor pausa até concluir a inferência do modelo de fronteira. |

---

## 5. Evidências Empíricas e Divergência Entre Gerações (2026)

As medições reportadas pela Anthropic e benchmarks relacionados mostram **divergência direta de eficácia** entre os testes iniciais de lançamento (abril–julho de 2026) e avaliações posteriores em modelos mais capazes (novembro de 2026). Os dados abaixo não devem ser generalizados fora dos modelos e tarefas testados.

### A. Resultados Favoráveis (Abril a Julho de 2026)

- **SWE-bench Multilingual (Anthropic, *"The Advisor Strategy"*, 09/04/2026 — medição interna do fornecedor):**
  - *Escopo:* Média em 5 tentativas de 300 problemas de código em 9 idiomas; Claude Sonnet 4.6 (executor, esforço alto, bash/edição, sem *thinking* adaptativo) + Claude Opus 4.6 (advisor).
  - *Resultado:* **+2,7 pontos percentuais** de acurácia e **-11,9% no custo em dólar por tarefa concluída** vs. Sonnet 4.6 solo.
- **BrowseComp (Anthropic, *"The Advisor Strategy"*, 09/04/2026 — medição interna do fornecedor):**
  - *Escopo:* 1.266 problemas de navegação web; Claude Haiku (executor) + Claude Opus 4.6 (advisor).
  - *Resultado:* Acurácia saltou de **19,7%** (Haiku solo) para **41,2%** (Haiku + Advisor Opus), custando **85% menos por tarefa** que o Sonnet solo (embora **29% abaixo** do score absoluto do Sonnet solo).
- **DeepSWE (Datacurve, `arXiv 2607.07946` — benchmark independente com verificadores programáticos):**
  - *Escopo:* 113 tarefas de engenharia de software de longo horizonte; Claude Sonnet 5 em esforço baixo + Advisor.
  - *Resultado:* **+23 pontos percentuais** de resolução sobre o Sonnet 5 solo em esforço baixo.

### B. Retornos Decrescentes e Resultados Desfavoráveis (Novembro de 2026)

*Fonte: Documentação técnica da Anthropic (*"Optimizing for Cost and Intelligence"*, medições internas consolidadas até 09/11/2026) e Cookbook oficial.*

- **Benchmark Interno de Repositório (370 problemas complexos de código):**
  - *Configuração:* Claude Opus 5.5 em esforço alto (executor) + Claude Fable 5.1 (advisor).
  - *Resultado:* Acurácia passou de **88,4% para 90,1% (+1,7 p.p.)**, classificado pela Anthropic na **margem do ruído estatístico** (*edge of run-to-run noise*).
  - *Impacto econômico:* O custo por tentativa saltou de **US$ 1,38 para US$ 2,92 (~2,1× mais caro)**.
  - *Diagnóstico da Anthropic:* O par caiu exatamente sobre a curva natural de esforço do próprio Opus 5.5 — elevar o esforço interno do Opus 5.5 teria entregue resultado equivalente sem o Advisor.
- **Benchmark Chartography (100 tarefas de interpretação de gráficos):**
  - *Configuração:* Claude Opus 5.5 em esforço baixo + Claude Fable 5.1 (advisor).
  - *Resultado:* Queda de **7 pontos percentuais** (61,7 vs. 68,7 solo).
  - *Causa:* O executor consultou o Advisor em apenas **1 de 300 tarefas** avaliadas; o esquema da ferramenta apenas inflou o prompt inicial sem agregar valor cognitivo.
- **Relato de Impacto no Cookbook (*Consult an Advisor*, Managed Agents):**
  - Em uma sessão de teste de **US$ 0,21** (15.553 tokens de entrada / 8.491 de saída), uma única consulta ao Advisor (603 entrada / 2.468 saída) custou **US$ 0,07 (um terço do gasto total da sessão)**.

---

## 6. Modos de Falha e Protocolo de Adoção

### Quatro Modos de Falha Documentados

1. **Subconsulta (*Under-Consultation*):** Modelos mais capazes superestimam a própria confiança e ignoram o conselheiro. No *SWE-bench Pro* (20 problemas, Claude Sonnet 5.5 em esforço alto), o executor **não consultou o Advisor Opus 5.5 em nenhuma das 20 tarefas**, mesmo com recomendações no prompt. *Mitigação:* Definir gatilhos explícitos no prompt (ex.: consultar antes de alterações estruturais ou após duas falhas seguidas de teste).
2. **Superconsulta (*Over-Consultation*):** Instruir consultas frequentes (ex.: a cada arquivo lido) faz o custo superar a execução integral no modelo de fronteira. *Mitigação:* Travar `max_uses` (ex.: `2` ou `3`) na API e impor teto financeiro por sessão.
3. **Miopia de Faturamento na API:** Na Messages API da Anthropic, o bloco superior de `usage` contabiliza apenas os tokens do executor; os tokens do Advisor vêm separados por iteração. *Verificação:* Somar obrigatoriamente as iterações filhas nos painéis de custo.
4. **Respostas Redigidas (*Encrypted / Redacted Advice*):** Modelos Advisor mais recentes podem retornar conselhos cifrados como blocos `[{"type": "redacted"}]` para o cliente — o modelo executor lê o conselho no servidor, mas a observabilidade externa perde visibilidade do plano gerado.

### Protocolo Mandatório de Adoção (Teste A/B/C)

Antes de adotar o padrão em produção, avalie uma amostra de **20 a 50 tarefas reais** em três braços:

1. **Braço A:** Modelo Executor sozinho (varrendo esforço `low`, `medium` e `high`).
2. **Braço B:** Modelo Executor pareado com o Advisor (`max_uses` travado).
3. **Braço C:** Modelo do Advisor rodando sozinho de ponta a ponta.

**Critério de aprovação:** O Braço B só se justifica se superar a **curva completa de esforço do Braço A** e entregar **custo por tarefa concluída menor que o Braço C**.
