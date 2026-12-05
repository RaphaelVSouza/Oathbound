# Otimização de Contexto, Custos e Latência em Produção

> [!NOTE]
> Este documento integra o diagnóstico de inflação computacional, roteamento heterogêneo, engenharia de contexto em camadas, *caching*, calibragem de loop e desacoplamento assíncrono originalmente distribuídos em `estrategia-otimizacao.md`, `guia-de-arquitetura.md` e `workflow.md`. Para topologias, modelagem matemática e configuração declarativa, consulte [arquitetura-e-workflows-de-orquestracao.md](arquitetura-e-workflows-de-orquestracao.md). As citações herdadas não foram revalidadas externamente.

---

## 1. Diagnóstico da Inflação Computacional e Patologias de Orquestração

A premissa de que dividir uma tarefa entre múltiplos agentes economiza tokens é refutada por dados de produção e benchmarks.

### Multiplicadores de Consumo e Volume por Complexidade

- **Chat → Agente Único → Multiagente:** Segundo publicações de engenharia da Anthropic e OpenAI, adicionar ferramentas em agente único eleva o consumo em **~4×** frente a um chat puro; migrar de agente único para multiagente multiplica os tokens totais por **3× a 10×** (chegando a **~15×** em relação a um chat direto em pesquisa profunda).
- **Mapeamento de chamadas por profundidade (Anthropic):**
  - *Fatos simples:* 1 agente executando **3 a 10** chamadas de ferramentas.
  - *Comparações intermediárias:* 2 a 4 subagentes executando **10 a 15** chamadas de ferramentas.
  - *Pesquisas complexas:* 10+ subagentes em paralelo com dezenas de ferramentas.
- **Variância explicada por tokens (BrowseComp):** Segundo medições relatadas para o benchmark *BrowseComp*, o volume absoluto de tokens explicou **80%** da variância de desempenho — chegando a **95%** quando combinado à classe do modelo e ao volume de chamadas de ferramentas.
- **Relatos de escala extrema:**
  - Buscas paralelas em *Swarm*: **27 milhões de tokens** vs. **6,5 milhões** com agentes independentes para a mesma cobertura.
  - Construção autônoma de um sistema operacional no **Google Antigravity** (relato operacional): **93 subagentes**, **15.314 chamadas**, **>339 milhões de tokens de entrada brutos** e **>2,6 bilhões de tokens totais** (incluindo cache reads, saídas e pensamento), ao custo medido de **~US$ 917**.

A inflação decorre de três fatores estruturais: duplicação de *system prompts*, duplicação de esquemas JSON/YAML de ferramentas e turnos adicionais de delegação, status e síntese.

### Patologias de Orquestração em Treinamento PARL (*Kimi K2.5*)

Estudos sobre *Parallel-Agent Reinforcement Learning* (PARL — onde apenas o orquestrador é treinado com recompensa em estágios combinando resultado, bônus de instanciação e taxa de conclusão dos subagentes, enquanto os pesos auxiliares decaem para zero e subagentes permanecem congelados) identificaram duas falhas estruturais:

1. **Colapso Serial:** O orquestrador deixa de decompor oportunidades paralelas e executa tudo em série no próprio contexto, acumulando histórico desnecessário.
2. **Paralelismo Espúrio:** O orquestrador instancia dezenas de subagentes para subtarefas triviais ou fortemente dependentes, fazendo o overhead de inicialização e mensagens superar o trabalho útil.

---

## 2. Roteamento Dinâmico de Modelos e Arbitragem de Custos

Quando múltiplos agentes são inevitáveis, a viabilidade financeira depende de **arbitragem heterogênea**: converter a massa de tokens de entrada para tarifas reduzidas sem degradar decisões críticas.

### 2.1 Padrão Planejador-Executador

```text
       +--------------------------------------------------+
       |  Modelo Planejador / Orquestrador (Topo de Linha)|
       |  (Ex: Gemini Carbon/Neon, Claude Opus, Astra)    |
       +------------------------+-------------------------+
                                |
                     Gera plano / Re-planeja
                                |
                                v
       +--------------------------------------------------+
       |    Loop de Execução Repetitiva (Modelo Leve)     |
       |  (Ex: Gemini Hydrogen, Claude Sonnet/Haiku, Terra)|
       +------------------------+-------------------------+
                                |
                     Falha de verificação
                                |
                                v
                   [ Retorna ao Planejador ]
```

O planejador de fronteira define o plano com gatilhos de replanejamento e é **impedido de ler payloads brutos** (logs extensos, HTML, arquivos longos); o executador econômico conduz ferramentas e leituras pesadas.

**Evidências e limites medidos:**

- **Terminal-Bench 4.1 (Google Antigravity — medição interna):** Emparelhar `Gemini 4 Carbon` (planejamento) com `Gemini 4 Hydrogen` (execução) reduziu o consumo de cota em **24%** e o tempo de execução em **19%** frente ao Carbon solo. O `Hydrogen` isolado atingiu **57%** de sucesso (vs. **18,2%** do `3.8 Flash`).
- **Gemini 4 Neon:** Índice de Inteligência de **61 pontos** com custo por tarefa **32% menor** que o `Carbon` no perfil padrão, atuando como planejador intermediário eficiente.
- **Distribuição tarifária (Anthropic Managed Agents — medição interna):** Entre **84% e 98%** de todos os tokens de entrada foram faturados na tarifa reduzida do executador, reduzindo o custo total por tarefa em **30% a 33%** em buscas e leituras massivas de documentos (`Opus 5.5 + Sonnet 5.5`).
- **Advertência em programação pura:** Conforme detalhado em [decisao-agente-unico-vs-multiagente.md](decisao-agente-unico-vs-multiagente.md) e [criacao-e-contratos-de-subagentes.md](criacao-e-contratos-de-subagentes.md), usar subagentes `Haiku 5.5` sob `Opus 5.5` em 370 tarefas de código reduziu o custo em 32%, mas derrubou a resolução de **72,1% para 67,9% (-4,2 p.p.)**, e chamadas acima de 100k no Haiku ativam cobrança 5×.

### 2.2 Regras Operacionais de Custo na Estratégia Advisor

Além da arquitetura descrita em [padrao-advisor.md](padrao-advisor.md), a documentação operacional registra duas travas críticas de custo e qualidade:

1. **Limite mínimo de `max_tokens` no Advisor:** Exige mínimo estrito de **1.024 tokens** (saídas típicas de **400–700 tokens** de texto, ou **1.400–1.800** com *thinking* ativo). Configurar limite rígido intermediário como **2.048 tokens** pode truncar o raciocínio e reduzir a saída útil em cerca de **7×**.
2. **Ponto de equilíbrio do *Prompt Caching*:** Como cada chamada ao Advisor reenvia o histórico acumulado pelo executor, o *break-even* financeiro do cache de prefixo ocorre por volta da **terceira consulta na mesma sessão**.

### 2.3 Roteamento Programático vs. Baseado em LLM

Sempre que transições forem determinísticas, substitua decisões do LLM por código (ADK 2.0 Workflows / OpenAI Agents SDK — ver exemplo e números do caso ADK 2.0 em [arquitetura-e-workflows-de-orquestracao.md](arquitetura-e-workflows-de-orquestracao.md) e [blackboard-vs-subagentes.md](blackboard-vs-subagentes.md)).

---

## 3. Arquitetura de Contexto em Camadas e Otimização de Payload

### 3.1 Contexto como Visão Compilada (*Tiered Context Architecture*, Google ADK)

Em vez de tratar prompts como strings monolíticas, o contexto enviado em cada chamada à API é uma **visão compilada** extraída de fontes duráveis:

```text
+-------------------------------------------------------------------+
| FONTES DE ESTADO DURÁVEL                                          |
| (Sessões de Usuário | Memória Persistente | Arquivos/Artefatos)   |
+---------------------------------+---------------------------------+
                                  |
                                  v
+-------------------------------------------------------------------+
| PIPELINE DE COMPILAÇÃO                                            |
| (Processadores Nomeados -> Regras de Compactação -> Filtros)      |
+---------------------------------+---------------------------------+
                                  |
                                  v
+-------------------------------------------------------------------+
| VISÃO DE TRABALHO COMPILADA (Working Context)                     |
| - Diretrizes de sistema e identidade                              |
| - Histórico enxuto e filtrado                                     |
| - Ferramentas selecionadas + URIs/IDs de Artefatos                |
+-------------------------------------------------------------------+
```

Quatro camadas distintas sustentam esse modelo:

1. **Working Context:** Payload exato da chamada atual (instruções estáticas, histórico filtrado, ferramentas ativas e ponteiros para artefatos).
2. **Session Log:** Registro durável e imutável de todos os eventos (`Event objects`: mensagens, ferramentas, sinais de controle e exceções).
3. **Memory:** Base pesquisável de longa duração entre sessões (preferências, fatos aprendidos via busca vetorial/semântica).
4. **Artifacts:** Armazenamento externo para payloads volumosos ou binários (CSVs de 5 MB, PDFs, imagens, logs de compilação, transcrições de 50k tokens). O agente referencia por ID (`artifact_id: "analytics_q3_v1"`) e manipula via código, **proibindo o *context dumping***. Em integrações corporativas citadas nos guias, passar referências em vez de payloads brutos reduziu turnos típicos de **150.000 para <2.000 tokens (-98,7%)**.

### 3.2 Mecanismos Dinâmicos de Otimização de Tokens

- **Carregamento Diferido (*Tool Search* / `default_deferred: true`):** Em ambientes com dezenas/centenas de ferramentas (ex.: servidores MCP), envia apenas nome e resumo; o esquema JSON completo entra sob demanda quando o agente busca e seleciona a ferramenta.
- ***Tool Slimming* e Restrição por Turno:** Enxugamento de descrições e parâmetros opcionais nos esquemas JSON, combinado ao bloqueio explícito por turno (`tool_choice.allowed_tools`) para reduzir a superfície de busca do modelo.
- **Edição e Compactação de Contexto (*Context Editing & Compaction*):** Expurgo automático de resultados obsoletos de ferramentas já consumidos e sumarização automática ao cruzar um `compaction threshold` (ex.: trava de 90.000 tokens antes da faixa tarifária de 100k).
- **Execução Programática de Ferramentas (*Programmatic Tool Calling* / MCP Sandbox):** O modelo escreve scripts Python em sandbox para consultar APIs/MCPs, filtrar e agregar localmente, devolvendo apenas o resultado final ao contexto. Em benchmarks de busca agêntica citados pela Anthropic (*Code execution with MCP*), reduziu os tokens de entrada em **até 24%** elevando a taxa de sucesso.

### 3.3 Maximização de *Prompt Caching*

O *prompt caching* opera por **correspondência exata em bytes (*byte-exact prefix match*)** a partir do início da requisição. Em sessões bem estruturadas, produz redução de **83% a 86%** nos custos de entrada e taxas de leitura em cache de **89% a 93%** (com janelas de retenção típicas de **5 minutos** ou **1 hora**).

**Ordenação obrigatória do payload:**

```text
[ INÍCIO DA REQUISIÇÃO: PREFIXO ESTÁVEL E CACHEÁVEL ]
1. Esquemas Fixos de Ferramentas (JSON Schemas)
2. Instruções de Sistema Duráveis (System Prompt / AGENTS.md estático)
3. Diretrizes de Políticas e Regras Negociais
   [ PONTO DE BREAKPOINT DE CACHE ]
4. Histórico de Mensagens Acumulado em Ordem
5. Dados Dinâmicos da Tarefa Atual (Status, timestamps apenas no fim)
[ FIM DA REQUISIÇÃO ]
```

**Três causas de quebra acidental de cache:**

1. Injetar timestamps, status ou variáveis dinâmicas no topo ou meio do *system prompt* (para impacto medido de US$ 0,59 → US$ 4,24, ver [estruturacao-agents-md.md](estruturacao-agents-md.md)).
2. Alterar parâmetros de requisição no meio da sessão (`thinking effort` ou temperatura).
3. Adicionar, remover ou reordenar definições de ferramentas durante a sessão (atualizações devem ir como mensagens dinâmicas no fim da pilha).

---

## 4. Calibragem do Loop Agêntico e Desacoplamento Assíncrono

### 4.1 Parâmetros de Geração e Contratos de Resposta Concisa

- **Calibragem de `reasoning_effort`:** Usar esforço baixo para triagem, roteamento e tarefas estruturadas simples; reservar médio/alto para decisões arquiteturais, refatorações complexas e checagens de segurança.
- **Desativação explícita (`off_effort = "none"`):** Em modelos com pensamento ativo por padrão (ex.: xAI Grok ou perfis do Kimi Code CLI), explicitar `off_effort = "none"` em etapas repetitivas ou determinísticas evita gasto involuntário de tokens de raciocínio.
- **Contratos de concisão:** Configurar `text.verbosity = "low"`, tetos explícitos em `max_tokens` e instruções proibindo vazamento de rascunhos internos, logs brutos ou textos integrais de políticas na resposta ao usuário.

### 4.2 Separação de Fluxos Síncronos e Assíncronos

Rotinas que não impactam a resposta imediata ao usuário devem sair do caminho crítico síncrono para tarefas em segundo plano ou **Batch / Flex APIs** (tarifação reduzida):

```text
                       [ Requisição do Usuário ]
                                  |
                                  v
               +------------------------------------+
               |  Fluxo Síncrono (Caminho Crítico)  |
               |  - Triagem                         |
               |  - Execução de Ferramenta Direta   |
               |  - Resposta Concisa                |
               +------------------+-----------------+
                                  |
                                  v
                        [ Resposta ao Cliente ]
                                  |
              +-------------------+-------------------+
              | (Desacoplamento Assíncrono / Background)
              v                                       v
+---------------------------+           +---------------------------+
| Tarefas em Segundo Plano  |           | Processamento em Lote     |
| - Auditoria de Conformidade|          | (Batch / API Flex)        |
| - Validação de Qualidade  |           | - Geração de Métricas     |
| - Classificação/Tags      |           | - Atualização de Memória  |
+---------------------------+           +---------------------------+
```

---

## 5. Observabilidade e Roteiro Prático de Otimização (4 Etapas)

### Cinco Indicadores Primários de Produção

1. **Custo por Resolução Verificada ($ USD):** Soma total de entrada, saída, raciocínio, cache e subagentes dividida **apenas** pelas tarefas aprovadas por critérios determinísticos.
2. **Latência p50 / p95 do Turno (TTFT e tempo total):** Dados da plataforma *Anthropic Managed Agents* registraram redução de TTFT (*Time to First Token*) de **até 60% no percentil p50** e **mais de 90% no p95** após otimizações de infraestrutura e contexto.
3. **Taxa de Chamadas Extras de Ferramentas:** Média de invocações redundantes antes da resolução (mede prolixidade de prompt/esquemas).
4. **Acurácia de Conformidade com Políticas:** Percentual aprovado por verificadores determinísticos e juízes com esquema estrito.
5. **Taxa de Leitura de Cache:** Razão `cache_read_input_tokens` sobre o total de entrada (meta operacional de **84% a 94%** conforme [estruturacao-agents-md.md](estruturacao-agents-md.md)).

### Roteiro de Otimização em 4 Etapas

```text
+-----------------------------------------------------------------------------------+
| ETAPA 1: Linha de Base e Limpeza de Prompts                                       |
| - Implementar suíte de avaliações determinísticas (Evals).                        |
| - Aplicar contratos de resposta concisa (text.verbosity="low", caps de tokens).   |
| - Reordenar payloads (esquemas -> sistema -> histórico -> dinâmico) p/ Cache.     |
+-----------------------------------------+-----------------------------------------+
                                          |
                                          v
+-----------------------------------------------------------------------------------+
| ETAPA 2: Controle e Redução de Payload                                            |
| - Simplificar esquemas (Tool Slimming) e aplicar tool_choice.allowed_tools.       |
| - Externalizar artefatos grandes (proibir context dumping).                       |
| - Habilitar carregamento diferido (Tool Search / default_deferred) e MCP sandbox. |
+-----------------------------------------+-----------------------------------------+
                                          |
                                          v
+-----------------------------------------------------------------------------------+
| ETAPA 3: Calibragem de Roteamento e Esforço                                       |
| - Avaliar Planejador-Executador ou Advisor (Teste A/B/C) apenas onde comprovado.  |
| - Calibrar reasoning_effort e off_effort="none" por etapa.                        |
| - Substituir handoffs dinâmicos previsíveis por código (ADK / Agents SDK).        |
+-----------------------------------------+-----------------------------------------+
                                          |
                                          v
+-----------------------------------------------------------------------------------+
| ETAPA 4: Desacoplamento Assíncrono e Disjuntores                                  |
| - Mover QA, auditoria, tags e memória para Background / Batch APIs.               |
| - Configurar disjuntores (session_budget, max_turns, tripwires).                  |
| - Monitorar Custo por Resolução Verificada e taxa de cache em painel único.       |
+-----------------------------------------------------------------------------------+
```
