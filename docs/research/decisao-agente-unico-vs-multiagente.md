# Decisão Arquitetural: Agente Único vs. Sistemas Multiagente e Penalidade Sequencial

> [!NOTE]
> Este documento consolida evidências acadêmicas e relatórios de fornecedores herdados das notas originais de pesquisa. Números e limiares aplicam-se estritamente ao escopo e às condições de contorno citadas em cada estudo; as referências herdadas não foram revalidadas externamente.

As diretrizes oficiais da Anthropic (*Building Effective Agents*, *Building Multi-Agent Systems*), da OpenAI (*A Practical Guide to Building Agents*, *Responses Multi-Agent Guide*) e do Google convergem no princípio de **Agente Único Primeiro (*Single Agent First*)**: a linha de base mais simples deve ser esgotada e medida antes de decompor o fluxo em subagentes.

Para detalhes de implementação, consulte também [criacao-e-contratos-de-subagentes.md](criacao-e-contratos-de-subagentes.md), [blackboard-vs-subagentes.md](blackboard-vs-subagentes.md), [padrao-advisor.md](padrao-advisor.md) e [otimizacao-contexto-custos-e-latencia.md](otimizacao-contexto-custos-e-latencia.md).

---

## 1. Linha de Base Obrigatória no Agente Único

Antes de introduzir múltiplos agentes, quatro otimizações no laço de agente único (SAS — *Single-Agent System*, tipicamente em ciclo ReAct) devem ser implementadas e medidas:

1. **Workflows Determinísticos em Código:** Quando a sequência de passos, regras de negócio ou roteamento forem previsíveis, use código tradicional ou grafos explícitos (ex.: *prompt chaining* e roteamento em Python/SDK) em vez de deliberação autônoma por LLM (ver [arquitetura-e-workflows-de-orquestracao.md](arquitetura-e-workflows-de-orquestracao.md)).
2. **Engenharia de Contexto e *Prompt Caching*:** Estruture prefixos estáticos (instruções de sistema e esquemas de ferramentas) para reutilização em cache. Segundo documentação da Anthropic (*Optimizing for Cost and Intelligence*), o *prompt caching* reduz custos de reenvio de contexto em **83% a 86%** (fatores de **4,8× a 7,2×**) sem perda de qualidade.
3. **Ajuste de Esforço de Raciocínio (*Thinking Levels*):** Calibre o nível de esforço (`low`, `medium`, `high`) do modelo principal antes de criar subagentes mais baratos. Em medições internas da Anthropic, ajustar o esforço de raciocínio de um modelo forte produziu o mesmo compromisso custo/acurácia que orquestrar subagentes mais fracos, sem sobrecarga multiagente.
4. **Divulgação Progressiva de Ferramentas (*Tool Search* e *Skills*):** Para evitar a sobrecarga de dezenas de ferramentas no prompt, carregue definições completas apenas sob demanda via busca de ferramentas e manuais modulares em Markdown (*skills*). Segundo relatos de engenharia da Anthropic (*When to fold subagents into your main agent loop*), essa prática reduziu em **até 85%** o consumo inicial de tokens de ferramentas (e mais de 80% do prompt de sistema no Claude Code).

---

## 2. Critérios Técnicos: Quando o Agente Único é Superior

Evidências empíricas controladas e documentações de fornecedores identificam cinco condições em que subagentes degradam a acurácia, elevam o custo e aumentam a latência.

### A. Raciocínio Sequencial Estrito e a Penalidade Sequencial (*Sequential Penalty*)

A **penalidade sequencial** ocorre quando uma arquitetura multiagente (orquestrador com subagentes, enxame ou debate entre pares) é aplicada a tarefas cujos passos possuem **dependência causal estrita e encadeamento temporal obrigatório**.

**Condições de contorno em que a penalidade se manifesta:**

1. **Dependência de Estado Transitivo ($N+1$ depende de $N$):** O resultado literal da etapa anterior altera as premissas da etapa seguinte (ex.: planejamento em múltiplos passos, resolução de dependências de pacotes, depuração de testes que falham).
2. **Decomposição Artificial de Tarefas Monolíticas:** Fatiamento de uma operação linear em papéis estanques (ex.: subagente leitor → subagente inspetor → subagente editor).
3. **Orçamento Computacional Fixo (*Token Budget*):** Com recursos totais equivalentes, o protocolo inter-agentes drena tokens que deveriam financiar o raciocínio substantivo.

**Comparação dos traços de execução:**

- **Agente Único (laço contínuo):** Turno 1 executa a ferramenta e lê a observação bruta; Turno 2 avalia o retorno literal no mesmo contexto e age; Turno 3 conclui.
- **Sistema com Subagentes (penalidade sequencial):** O orquestrador gera subtarefas; o Subagente 1 resume sua descoberta em linguagem natural (descartando detalhes técnicos); o orquestrador interpreta a síntese com compressão com perdas (*information bottleneck* / "jogo do telefone") e redige novo briefing; o Subagente 2 age sobre uma percepção defasada do ambiente e erra ou alucina.

**Evidência controlada (Benchmark acadêmico — Google Research, Google DeepMind e MIT, `arXiv 2512.08296v3`):**

*Escopo:* Avaliação padronizada de 260 configurações experimentais em 6 benchmarks agênticos com modelos OpenAI, Google e Anthropic, equalizando ferramentas, prompts e orçamento computacional.

- No benchmark de planejamento sequencial **PlanCraft** (100 tarefas de *crafting* no Minecraft com dependências estritas de inventário e receita), todas as topologias multiagente colapsaram frente ao agente único (**-39% a -70%** de degradação relativa):
  - **Agente Único (SAS):** **56,8%** de acurácia média (linha de base).
  - **MAS Híbrido:** **34,6%** (**-39,1%** relativo).
  - **MAS Descentralizado (debate/consenso):** **33,2%** (**-41,5%** relativo).
  - **MAS Centralizado (Orquestrador + Workers):** **28,2%** (**-50,3%** relativo).
  - **MAS Independente (sem coordenação central):** **17,0%** (**-70,0%** relativo).
- **Contraste de domínio:** Na tarefa financeira paralelizável **Finance Agent**, a arquitetura centralizada superou o SAS em **+80,8%**, evidenciando que a penalidade decorre da estrutura sequencial da tarefa.
- **Mecanismo formal:** O Ganho de Informação ($\Delta I$, via redução de variância posterior bayesiana) teve alta correlação com desempenho no *Finance Agent* ($r = 0,71, p < 0,001$), mas colapsou para **$r = 0,18, p = 0,22$** (estatisticamente não significativo) no *PlanCraft*. O índice de complexidade de domínio do *PlanCraft* foi $D = 0,419$, acima do limiar crítico estimado ($D \approx 0,40$) para viabilidade multiagente.

**Recomendações alinhadas de fornecedores:**

- **Anthropic (*Building Multi-Agent Systems* e *When to Fold Subagents*):** Dividir fases sequenciais do mesmo trabalho (Planejador → Implementador → Testador → Revisor) ou componentes fortemente acoplados faz os subagentes gastarem mais tokens em coordenação do que em execução. A recomendação é dobrar (*fold*) esses papéis de volta ao agente único com *skills*.
- **Anthropic (*Optimizing for Cost and Intelligence* — medição interna):** Em cadeias dependentes que cabem em uma janela de contexto, rodar o modelo único em esforço calibrado superou arranjos orquestrados em todos os casos medidos, a uma fração do custo.
- **OpenAI (*Responses Multi-Agent Guide* e *Agents API Multi-Agent Guide*):** Recomenda manter cadeias ordenadas de raciocínio, passos dependentes e tarefas pequenas no agente principal.

### B. Tarefas com Estado Compartilhado Mutável

Em edições concorrentes no mesmo arquivo, alterações na mesma tabela ou navegação em estado global mutável, subagentes em paralelo sofrem condições de corrida (*race conditions*). Em experimento da Anthropic (*Components of Agent Memory*), múltiplos agentes gravando simultaneamente na mesma tabela causaram sobrescrita destrutiva e perda de fatos (ver [blackboard-vs-subagentes.md](blackboard-vs-subagentes.md)). O agente único serializa mutações naturalmente.

### C. Teto de Capacidade (*Capability Ceiling* em ~45%)

Na regressão sobre as 260 configurações do estudo Google Research/MIT (`arXiv 2512.08296v3`, inferência robusta por conglomerados), o coeficiente $\beta = -0,236$ ($p = 0,004$) indica que, quando o desempenho base do agente único ($P_{\text{SA}}$) ultrapassa aproximadamente **45% de acurácia**, adicionar múltiplos agentes tende a gerar retornos decrescentes ou negativos.

No **SWE-bench Verified** (engenharia de software, onde o SAS alcançou **52,2%** no estudo), as variantes multiagente degradaram frente ao agente único: Centralizado (**-3,1%**), Descentralizado (**-5,4%**) e Independente (**-14,9%**).

### D. Alto Volume de Ferramentas (*Tool-Coordination Trade-off*)

O mesmo estudo (`arXiv 2512.08296v3`) reportou interação negativa entre eficiência de contexto e número de ferramentas ($\beta_{\hat{E}_c \times T} = -0,096, p = 0,002$): ambientes ricos em ferramentas (ex.: 16 ferramentas em fluxos corporativos) penalizam sistemas multiagente, enquanto o agente único preserva visibilidade unificada das chamadas e retornos.

### E. Tarefas Curtas, Delimitadas ou de Baixo Valor Agregado

Para consultas pontuais, triagens simples ou tarefas resolvidas em 1 a 5 turnos, a sobrecarga fixa de inicializar subagentes (system prompts, delegação e síntese) supera qualquer ganho potencial.

---

## 3. Comportamento das Quatro Métricas Arquiteturais

| Métrica | Agente Único (SAS) | Multiagente / Subagentes (MAS) | Escopo Técnico e Fontes |
| :--- | :--- | :--- | :--- |
| **(a) Tokens Totais** | Linha de base mínima (0% de sobrecarga) | Aumento de **+58% a +515%** (ou **3× a 10×** SAS) | Tabela 5 de `arXiv 2512.08296v3`: Independente **+58%**, Descentralizado **+263%**, Centralizado **+285%**, Híbrido **+515%**. Diretrizes da Anthropic apontam consumo típico de **3× a 10×** vs. SAS (e até **15×** vs. chat simples). |
| **(b) Contexto do Agente Principal** | Acumulativo (risco de *context rot*) | Protegido e enxuto | Subagentes consomem logs/leituras em janela efêmera e devolvem apenas a síntese. **Subagentes isolam o contexto do líder, mas inflam os tokens totais.** |
| **(c) Custo em Dólar** | Menor e previsível na maioria dos casos | Maior, salvo arbitragem comprovada | Em setups homogêneos (mesmo modelo), o custo sempre sobe. Setups heterogêneos (planejador caro + executor barato) reduzem custo apenas quando há leitura bruta massiva e o desconto tarifário supera a inflação de tokens (e podem perder acurácia em código). |
| **(d) Latência** | Mais rápida em tarefas sequenciais e curtas | Mais lenta em cadeias sequenciais (**2×–3×**); mais rápida apenas em paralelismo massivo | Em testes corporativos citados pela Anthropic (*When to Fold Subagents*), colapsar subagentes de volta ao agente principal acelerou a execução em **~2×**. Em pesquisa web paralela desacoplada, o *Kimi Swarm* relatou aceleração de **3× a 4,5×**. |

---

## 4. Síntese Comparativa de Benchmarks e Medições

| Métrica / Benchmark | Agente Único (SAS) | Multiagente / Subagentes | Fonte e Tipo de Evidência | Escopo e Limites |
| :--- | :--- | :--- | :--- | :--- |
| **Planejamento Sequencial** (*PlanCraft*) | **56,8%** de acurácia | **-39,1% a -70,0%** (Centralizado: 28,2%) | **Google Research / DeepMind / MIT** (`arXiv 2512.08296v3`) — *Benchmark acadêmico controlado* | 100 tarefas; modelos OpenAI, Google e Anthropic padronizados; demonstra a penalidade sequencial. |
| **Engenharia de Software** (*SWE-bench Verified*) | **52,2%** de resolução | Centralizado **-3,1%**; Descentralizado **-5,4%**; Independente **-14,9%** | **Google Research / DeepMind / MIT** (`arXiv 2512.08296v3`) — *Benchmark acadêmico controlado* | Com $P_{\text{SA}} > 45\%$, coordenação degradou resolução e elevou custo em tokens. |
| **Eficiência por 1.000 Tokens** | **67,7 sucessos/1k tokens** (7,2 turnos) | Centralizado **21,5** (27,7 turnos); Híbrido **13,6** (44,3 turnos) | **Google Research / DeepMind / MIT** (`arXiv 2512.08296v3`, Tabela 5) — *Benchmark acadêmico controlado* | SAS foi **3,1×** mais eficiente por token que Centralizado e **5×** mais que Híbrido. |
| **Amplificação de Erro** (*Trace Error Amplification*) | **1,0×** (linha de base) | Centralizado **4,4×**; Descentralizado **7,8×**; Independente **17,2×** | **Google Research / DeepMind / MIT** (`arXiv 2512.08296v3`) — *Benchmark acadêmico controlado* | Sem orquestrador atuando como portão de validação, erros de ferramentas propagam-se na árvore. |
| **Subagentes Haiku em Código** | Opus 5.5 solo (esforço médio) | Opus 5.5 + subagentes Haiku 5.5: **-32% custo, -4,2 p.p. acurácia** (72,1% → 67,9%) | **Anthropic** (*Optimizing for Cost and Intelligence*, Ref. 29) — *Medição interna de fornecedor* | 370 tarefas de repositório no Claude Managed Agents; reduzir esforço do Opus solo alcançaria tradeoff equivalente sem subagentes. |
| **Pesquisa Massiva** (*Internal Research Eval*) | Opus 4 solo | Opus 4 (Lead) + Sonnet 4 (Subagentes): **+90,2%** | **Anthropic** (*Multi-Agent Research System*) — *Medição interna de fornecedor* | Pesquisa *breadth-first* altamente paralelizável (diretores do S&P 500); consumiu **~15×** mais tokens que um chat. |
| **Análise de Causa Raiz** (*SwarmBench RCA*) | **Score 3,11** (equalizado por dólar) | **Score 2,00** (Agent Swarm) | **SwarmBench** (Academia Chinesa de Ciências, `arXiv 2608.30661`) — *Benchmark acadêmico independente* | Enxame dinâmico consumiu orçamento debatendo hipóteses redundantes em investigação interativa. |

---

## 5. Modos de Falha da Orquestração e Critérios de Verificação

Permanecer no agente único previne seis modos de falha documentados na orquestração multiagente:

1. **Gargalo de Informação (*The Telephone Game*):** A compressão de descobertas em resumos inter-agentes descarta detalhes críticos (caminhos relativos, flags de erro, saídas de compilador), fazendo o agente seguinte decidir às cegas.
2. **Proliferação e *Frankenprompts* (*Subagent Sprawl*):** Reflexo da Lei de Conway: múltiplos subagentes por nicho com instruções conflitantes, sem dono único do prompt nem controle estrito de ferramentas.
3. **Avaliações Excessivamente Localizadas (*Unvetted Local Evals*):** Subagentes aprovados em testes unitários isolados falham na integração ponta a ponta sob o orquestrador.
4. **Alucinação de Papel e Atribuição (*Narrative Casting*):** Ao receber histórico de outro agente como mensagens `assistant`, o subagente pode alucinar que executou ações alheias ou assumir premissas erradas sobre mutações já aplicadas.
5. **Ciclos Oscilatórios Não Convergentes:** O orquestrador alterna correções entre Subagente A e Subagente B sem visão global unificada, consumindo o orçamento de turnos sem convergir.
6. **Overhead de Latência Serial:** Em cadeias dependentes, o tempo total soma inicializações, inferências sequenciais e round-trips.

### Protocolo de Auditoria Arquitetural

- **Teste de Decomponibilidade:** Verifique se as subtarefas são estritamente concorrentes. Se a entrada de $B$ depende obrigatoriamente da saída de $A$, mantenha no agente único.
- **Métrica de Eficiência por Token ($E_c$):** Compare sucessos por 1.000 tokens contra a linha de base SAS (referência: 67,7 vs. 21,5 no estudo `arXiv 2512.08296v3`).
- **Teste A/B de Reagrupamento (*Folding Test*):** Incorpore ferramentas e instruções dos subagentes como *skills* no laço principal. Se a acurácia se mantiver ou subir e a latência cair (como nos casos relatados pela Anthropic de até 2× mais velocidade), elimine os subagentes.

---

## 6. Matriz de Decisão

| Pergunta de Diagnóstico | Decisão Recomendada | Referência Complementar |
| :--- | :--- | :--- |
| Os passos dependem diretamente da saída do passo anterior? | **Agente Único** (evita penalidade sequencial de -39% a -70% no *PlanCraft*). | — |
| A tarefa edita ou grava concorrentemente o mesmo arquivo ou recurso? | **Agente Único** (ou isolamento estrito via `git worktree` / escritor único). | [criacao-e-contratos-de-subagentes.md](criacao-e-contratos-de-subagentes.md) |
| A acurácia do agente único já supera ~45% na tarefa? | **Manter Agente Único** (saturação de capacidade observada em `arXiv 2512.08296v3`). | — |
| O agente lida com mais de 20 ferramentas? | **Primeiro *Tool Search* e *Skills* no Agente Único**; só divida se houver conflito insolúvel de políticas. | [otimizacao-contexto-custos-e-latencia.md](otimizacao-contexto-custos-e-latencia.md) |
| O executor econômico trava em decisões pontuais dentro de um fluxo sequencial? | **Avaliar Padrão Advisor** (teste A/B/C) antes de fatiar em subagentes. | [padrao-advisor.md](padrao-advisor.md) |
| Há centenas de fontes/arquivos independentes para varredura em paralelo (>1.000 tokens brutos por ramo)? | **Subagentes Especialistas (*Hub-and-Spoke*)** para isolar contexto e reduzir latência de relógio. | [criacao-e-contratos-de-subagentes.md](criacao-e-contratos-de-subagentes.md) |
| Os agentes precisam compartilhar descobertas cruzadas em tempo real sem gargalo do líder? | **Quadro Compartilhado (*Blackboard / Swarm*)** com condições duras de saída e escritores isolados. | [blackboard-vs-subagentes.md](blackboard-vs-subagentes.md) |
