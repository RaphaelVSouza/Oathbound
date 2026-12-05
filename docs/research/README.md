# Pesquisas de Arquitetura e Otimização Agêntica

Consolidação editorial das notas técnicas e compilações de pesquisa sobre arquitetura de agentes, subagentes, padrão Advisor, quadros compartilhados, governança de repositório (`AGENTS.md`) e otimização de contexto, custos e latência.

> [!NOTE]
> **Natureza das Fontes e Escopo de Validação:**
> - Todo o material desta pasta consolida as notas originais originalmente mantidas em `docs/researches/`.
> - **Referências herdadas não revalidadas:** URLs externas, identificadores `arXiv`, títulos de publicações e numerações internas de referência (`Ref. N`) foram preservados das notas originais **sem nova pesquisa e sem revalidação externa**.
> - **Separação epistêmica:** Os textos diferenciam explicitamente **benchmarks controlados/acadêmicos** (ex.: `arXiv 2512.08296v3`, `DeepSWE arXiv 2607.07946`, `SwarmBench arXiv 2608.30661`), **medições internas de fornecedores** (ex.: Anthropic, Google Developers/Antigravity), **relatos operacionais/casos de uso** (ex.: OpenAI *Harness Engineering*, construção de SO no Antigravity) e **recomendações arquiteturais**. Números e limiares aplicam-se ao escopo específico descrito em cada seção.

---

## Índice de Documentos

| Documento | Descrição |
| :--- | :--- |
| [decisao-agente-unico-vs-multiagente.md](decisao-agente-unico-vs-multiagente.md) | Referência unificada de decisão: otimizações obrigatórias no agente único (*Single Agent First*), análise técnica e empírica da penalidade sequencial, comportamento das 4 métricas, síntese comparativa de benchmarks e matriz de decisão. |
| [padrao-advisor.md](padrao-advisor.md) | Referência consolidada do Padrão Advisor (*Advisor Strategy*): topologia invertida, superfícies de API, vantagens estruturais, divergência empírica entre gerações de modelos (abril vs. novembro de 2026), modos de falha e protocolo A/B/C de adoção. |
| [blackboard-vs-subagentes.md](blackboard-vs-subagentes.md) | Comparação topológica entre subagentes hierárquicos (*Hub-and-Spoke*) e quadro compartilhado (*Blackboard / Swarm*), gatilhos de escolha, amplificação de erros, condições de corrida e mitigações no *harness*. |
| [estruturacao-agents-md.md](estruturacao-agents-md.md) | Engenharia de `AGENTS.md` / `CLAUDE.md`: eliminação de *Frankenprompts*, índice modular (~100–200 linhas), divulgação progressiva, impacto no *prompt caching* e verificação contínua em CI. |
| [criacao-e-contratos-de-subagentes.md](criacao-e-contratos-de-subagentes.md) | Criação e operação de subagentes: justificativas computacionais, anatomia declarativa, briefings completos, contratos `output_schema`, isolamento via `git worktree`, verificadores adversariais, travas de profundidade/concorrência e checklist de produção. |
| [arquitetura-e-workflows-de-orquestracao.md](arquitetura-e-workflows-de-orquestracao.md) | Arquitetura e workflows em produção: comportamento por família de modelos, *Parallelism Gain* e equação de escala de 20 termos, orquestração programática vs. LLM, decomposição e *Fold Subagents*, configuração declarativa (YAML/TOML), governança, guardrails e avaliação (*Evals* / *SwarmBench*). |
| [otimizacao-contexto-custos-e-latencia.md](otimizacao-contexto-custos-e-latencia.md) | Otimização operacional: diagnóstico de inflação computacional e patologias PARL, arbitragem Planejador-Executador, regras de custo do Advisor, arquitetura de contexto em camadas, *Prompt Caching*, *Tool Slimming*, calibragem de loop (`effort`, `off_effort`, concisão), fluxos assíncronos/batch e roteiro em 4 etapas. |

---

## Mapa de Proveniência dos 11 Originais (`docs/researches/`)

| Arquivo Original (`docs/researches/`) | Destino em `docs/research/` | Tratamento Editorial |
| :--- | :--- | :--- |
| `agente-unico.md` | [decisao-agente-unico-vs-multiagente.md](decisao-agente-unico-vs-multiagente.md) | Mesclado com `arquitetura-multiagente.md` e `penalidade-sequencial.md`; removidos o chamado conversacional final e a afirmação genérica não lastreada ("92%"). |
| `arquitetura-multiagente.md` | [decisao-agente-unico-vs-multiagente.md](decisao-agente-unico-vs-multiagente.md) | Mesclado integralmente eliminando a duplicação quase literal com `agente-unico.md`. |
| `penalidade-sequencial.md` | [decisao-agente-unico-vs-multiagente.md](decisao-agente-unico-vs-multiagente.md) | Mesclado preservando condições de contorno, traços de execução, métricas $\Delta I$ / índice $D$, diretrizes Anthropic/OpenAI e testes de verificação. |
| `padrao-advisor.md` | [padrao-advisor.md](padrao-advisor.md) | Mesclado com `vantagens-padrao-advisor.md`, preservando superfícies de API, medições favoráveis/desfavoráveis, modos de falha e teste A/B/C. |
| `vantagens-padrao-advisor.md` | [padrao-advisor.md](padrao-advisor.md) | Mesclado com `padrao-advisor.md`, incorporando as 4 vantagens estruturais sem duplicar as tabelas e benchmarks idênticos. |
| `blackboard-vs-subagents.md` | [blackboard-vs-subagentes.md](blackboard-vs-subagentes.md) | Preservado como tema distinto com normalização de links cruzados e remoção de duplicação de linha de base. |
| `como-criar-um-agents-md.md` | [estruturacao-agents-md.md](estruturacao-agents-md.md) | Preservado como tema distinto com formatação Markdown corrigida e links cruzados para otimização de cache. |
| `criando-subagentes.md` | [criacao-e-contratos-de-subagentes.md](criacao-e-contratos-de-subagentes.md) | Preservado como tema distinto com formatação restaurada (títulos, listas, YAML/blocos de código, checklist) e desduplicação da escada de simplicidade via links. |
| `guia-de-arquitetura.md` | [arquitetura-e-workflows-de-orquestracao.md](arquitetura-e-workflows-de-orquestracao.md) e [otimizacao-contexto-custos-e-latencia.md](otimizacao-contexto-custos-e-latencia.md) | Integrado por tema (topologias, decomposição, *Fold Subagents*, guardrails e *evals* no guia de arquitetura/workflows; inflação de tokens, arbitragem, camadas e caching no guia de otimização). |
| `workflow.md` | [arquitetura-e-workflows-de-orquestracao.md](arquitetura-e-workflows-de-orquestracao.md) e [otimizacao-contexto-custos-e-latencia.md](otimizacao-contexto-custos-e-latencia.md) | Integrado por tema (equação de 20 termos, *Parallelism Gain*, YAML/TOML declarativo, precedência/permissões, workflows híbridos e portões determinísticos no guia de arquitetura/workflows; contexto compilado e caching no guia de otimização). |
| `estrategia-otimizacao.md` | [otimizacao-contexto-custos-e-latencia.md](otimizacao-contexto-custos-e-latencia.md) e [arquitetura-e-workflows-de-orquestracao.md](arquitetura-e-workflows-de-orquestracao.md) | Integrado por tema (patologias PARL, Planejador-Executador, regras operacionais do Advisor, *Tool Slimming*, `off_effort`, fluxo assíncrono/batch e roteiro em 4 etapas no guia de otimização; critérios de dobramento no guia de arquitetura/workflows). |
