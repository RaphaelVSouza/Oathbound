# Arquitetura, Topologias e Workflows de Orquestração

> [!NOTE]
> Este documento integra a dimensão estrutural, matemática, declarativa e de governança originalmente distribuída entre `guia-de-arquitetura.md`, `workflow.md` e `estrategia-otimizacao.md`. Critérios detalhados de linha de base e penalidade sequencial estão em [decisao-agente-unico-vs-multiagente.md](decisao-agente-unico-vs-multiagente.md); detalhes de economia de tokens, *caching* e calibragem operacional estão em [otimizacao-contexto-custos-e-latencia.md](otimizacao-contexto-custos-e-latencia.md). As referências herdadas não foram revalidadas externamente.

---

## 1. Alinhamento Tarefa-Arquitetura e Modelagem de Escala

A variação de desempenho de um sistema agêntico não decorre da quantidade de agentes, mas do alinhamento entre a topologia de controle e a estrutura de dependências da tarefa. No estudo controlado do Google Research, DeepMind e MIT (`arXiv 2512.08296`), alterar apenas a topologia de orquestração produziu variações de **+80,8% de ganho relativo** (exploração paralela) até **-70,0% de degradação** (planejamento sequencial rígido).

```text
+80,8% |                   [Navegação / Busca de Alta Entropia]
       |                   * Ganhos substanciais por paralelismo
Desempenho
Relativo |--------- LINHA DE BASE (Agente Único Calibrado) ---------
       |
       |                   * Perda por fragmentação de tokens
-70,0% | [Planejamento Sequencial Rígido]
       +-------------------------------------------------------
                         Estrutura da Tarefa
```

- **Divergência de estado e busca paralela:** Em tarefas sequenciais com múltiplos agentes, o estudo registrou divergência de estados internos (apenas **34% de sobreposição** de visão de mundo após 10 interações) por fragmentação do orçamento de tokens. Em exploração paralela de alta entropia (navegação web dinâmica e pesquisa distribuída), sistemas multiagente registraram ganhos de **+9,2% a +80,8%**.

### Comportamento por Família de Modelos (`arXiv 2512.08296`)

| Família Avaliada | Modelos Testados no Estudo | Comportamento Sob Coordenação Multiagente |
| :--- | :--- | :--- |
| **OpenAI** | `GPT-5-nano`, `GPT-5-mini`, `GPT-5` | Ganhos consistentes em topologias centralizadas e híbridas; suporta maior intensidade de comunicação inter-agentes. |
| **Google** | `Gemini-2.0 Flash`, `Gemini-2.5 Flash`, `Gemini-2.5 Pro` | Ganho marginal com platô de eficiência sob coordenação leve; mais agentes não trazem ganho proporcional. |
| **Anthropic** | `Claude Sonnet 3.7`, `Claude Sonnet 4`, `Claude Sonnet 4.5` | Maior sensibilidade à sobrecarga de coordenação; em alta complexidade conceitual, modelo de fronteira isolado frequentemente supera arranjos multiagente. |

### Adequação Topológica

| Topologia | Mecanismo de Controle | Caso de Uso Ideal | Gargalo / Risco Principal |
| :--- | :--- | :--- | :--- |
| **Agente Único (SAS)** | Laço ReAct contínuo + *effort* calibrado | Planejamento sequencial, lógica linear, edição contextualizada de código | Limite da janela de contexto e saturação de ferramentas |
| **Grafo Determinístico** | Código explícito / máquina de estados | Pipelines de CI/CD, triagem previsível, fluxos de aprovação | Rigidez diante de ambiguidades abertas |
| **Orquestrador-Subagentes** | LLM orquestrador via ferramentas | Pesquisa paralela de alta entropia, exploração de arquivos independentes | Sobrecarga de coordenação e duplicação de prefixos |
| **Gerador-Verificador** | Separação criação vs. caixa-preta | Código crítico, entregas com critérios objetivos de validação | Verificadores superficiais ("vitória precoce") |
| **Swarm / Quadro Compartilhado** | Mensageria assíncrona / estado comum | Migração de codebase particionada, investigação com pistas cruzadas | Explosão de tokens, assincronia e conflito de escrita |
| **Barramento de Mensagens** | Eventos reativos assíncronos | Triagem de alertas e pipelines por estágios desacoplados | Complexidade de infraestrutura |

### Formulação Quantitativa de Escala (`arXiv 2512.08296`)

Para medir se um workflow realmente paraleliza operações, calcula-se o **Ganho de Paralelismo**:

$$\text{Parallelism Gain} = \frac{T_{\text{model}} + T_{\text{tool}}}{T_{\text{wall}}}$$

Onde $T_{\text{model}}$ é a latência acumulada de todas as chamadas de LLM, $T_{\text{tool}}$ é a latência acumulada das ferramentas e $T_{\text{wall}}$ é o tempo real de relógio. Valores próximos de **1** indicam execução puramente serial (pagando sobrecarga de coordenação sem ganho temporal).

O comportamento preditivo do desempenho $P$ no estudo é descrito pela equação de escala de 20 termos:

$$P = \beta_0 + \beta_1(I - \bar{I}) + \beta_2(I - \bar{I})^2 + \beta_3 \log(1 + T) + \beta_4 \log(1 + n_a) + \beta_5 \log(1 + O_{\%}) + \beta_6 c + \beta_7 R + \beta_8 E_c + \beta_9 \log(1 + A_{\text{trace}}) + \beta_{10} P_{\text{SA}} + \beta_{11}(I \times E_c) + \beta_{12}(A_{\text{trace}} \times P_{\text{SA}}) + \beta_{13}(O_{\%} \times T) + \beta_{14}(R \times n_a) + \beta_{15}(c \times I) + \beta_{16}(E_c \times T) + \beta_{17}(P_{\text{SA}} \times \log(1 + n_a)) + \beta_{18}(I \times \log(1 + T)) + \beta_{19}(A_{\text{trace}} \times T) + \varepsilon$$

Onde $I$ é o índice de inteligência do modelo, $T$ o número de ferramentas, $n_a$ a quantidade de agentes, $O_{\%}$ a sobretaxa de coordenação, $c$ a complexidade da tarefa, $R$ a capacidade de raciocínio, $E_c$ a eficiência de contexto, $A_{\text{trace}}$ a extensão do histórico de ações, $P_{\text{SA}}$ o desempenho base do agente único e $\varepsilon$ o termo residual.

---

## 2. Orquestração Programática vs. Orquestração Dirigida por LLM

### Orquestração Programática (ADK 2.0, OpenAI Agents SDK, `/run-workflow`)

O fluxo de controle (`if/else`, laços, `asyncio.gather`, validação de esquemas e tratamento de erro) é escrito em código determinístico; o LLM atua apenas nos nós cognitivos folha. Isso elimina alucinações de roteamento, loops infinitos de decisão e tokens gastos para decidir o próximo passo.

```python
# Exemplo de Orquestração Programática (padrão ADK 2.0 / Workflow em Código)
def run_deterministic_workflow(user_request: str):
    # Passo 1: Triagem via modelo leve com saída estruturada
    triage = call_llm_structured(model="flash", prompt=user_request, schema=TriageSchema)

    if triage.needs_human_approval:
        return trigger_hitl_checkpoint(triage)

    # Passo 2: Execução paralela programática em código (sem decisor LLM no roteamento)
    results = parallel_execute([
        lambda: worker_agent_a.run(triage.task_a),
        lambda: worker_agent_b.run(triage.task_b)
    ])

    # Passo 3: Verificação condicionada em código
    if any(res.status == "error" for res in results):
        return fallback_agent.run(results)

    return synthesizer_agent.run(results)
```

### Workflows Híbridos em Engenharia de Software (ADK 2.0 e Antigravity `/run-workflow`)

Combinam **nós determinísticos** (clonagem, instalação de dependências, descoberta de arquivos alterados, linters) com **nós cognitivos** (causa raiz, refatoração) em três padrões práticos:

1. **Revisão Paralela de Arquivos Alterados:** Um nó determinístico coleta os arquivos modificados na branch e dispara análises estáticas isoladas em paralelo por arquivo, consolidando um único relatório.
2. **Iteração de Teste e Correção Item a Item:** Loop controlado que roda a suíte, isola a primeira falha, delega a correção ao nó cognitivo e revalida deterministicamente antes de avançar.
3. **Edição em `git worktree` Isolados:** Múltiplos agentes atuam em cópias independentes da codebase para impedir conflitos de escrita concorrente.

### Orquestração Dirigida por LLM (Dinâmica)

O próprio modelo avalia o estado a cada turno e decide quando instanciar subagentes ou ferramentas. Deve ser reservada a cenários abertos de alta imprevisibilidade onde o grafo de execução não pode ser predefinido em código.

---

## 3. Padrões Topológicos de Produção e Decomposição

### 3.1 Orquestrador-Subagente (*Manager-Worker*)

```text
                   +-----------------------+
                   |  AGENTE ORQUESTRADOR  |
                   |  (Gerencia o plano)   |
                   +-----------+-----------+
                               |
            +------------------+------------------+
            | Instancia                           | Instancia
            v                                     v
+-----------------------+             +-----------------------+
| SUBAGENTE EFÊMERO A   |             | SUBAGENTE EFÊMERO B   |
| (Contexto Delimitado) |             | (Contexto Delimitado) |
+-----------+-----------+             +-----------+-----------+
            | Retorna resultado                   | Retorna erro estruturado
            +------------------+------------------+
                               v
                   +-----------------------+
                   | SÍNTESE & PRÓXIMO     |
                   | PASSO                 |
                   +-----------------------+
```

- **Limites e contratos de plataforma:** Detalhes sobre teto de 25 threads no Claude Managed Agents, bloqueio de `clarify`/`memory`/`send_message`/`delegate_task` no Hermes Agent, retorno JSON obrigatório de erros (`failed`, `error`, `timeout`) e briefings/schemas estão em [criacao-e-contratos-de-subagentes.md](criacao-e-contratos-de-subagentes.md).

### 3.2 Gerador-Verificador (*Review & Critique*) e Prevenção da "Vitória Precoce"

```text
+------------------+     Código Gerado     +--------------------+
|  AGENTE GERADOR  | --------------------> | AGENTE VERIFICADOR |
+------------------+                       +--------------------+
         ^                                            |
         |        Feedback de Revisão / Erros         |
         +--------------------------------------------+
                      (Se reprovado no Portão)
                                                      | (Se aprovado)
                                                      v
                                           +--------------------+
                                           | COMMIT / APROVAÇÃO |
                                           +--------------------+
```

Para evitar a **vitória precoce** (aprovação após 1–2 testes rasos ignorando regressões, quebras de tipos ou regras de negócio), o verificador atua em **caixa-preta** com ferramentas determinísticas e instruções rígidas:

- **Testes Ponta a Ponta (E2E) e de Propriedades:** Validação completa de fluxos e invariantes.
- **Testes Diferenciais:** Comparação do comportamento antes e depois da mudança para capturar regressões ocultas.
- **Laços de Caos:** Injeção controlada de falhas (rede simulada, queda de banco, *rate limits*) para provar resiliência.

```text
# Diretiva mandatória de prompt para Agente Verificador
Você DEVE executar a suíte de testes completa (ex.: pytest --verbose)
antes de avaliar o código. É estritamente proibido marcar a tarefa como PASSED
com base apenas em inspeção visual do código ou execução parcial.
Marque como PASSED somente se TODOS os testes passarem sem falhas.
```

### 3.3 Padrão Advisor e Quadros Compartilhados (*Swarms* / Times Persistentes)

- **Padrão Advisor:** Inversão onde o executor econômico conduz o loop e consulta um conselheiro de fronteira sob demanda — ver [padrao-advisor.md](padrao-advisor.md).
- **Swarms / Times Persistentes:** Diferem de subagentes efêmeros por manterem estado contínuo em múltiplos turnos, *worktrees* próprios, comunicação por quadro compartilhado com menções (`@agente_seguranca`), treinamento por **PARL** (*Parallel-Agent Reinforcement Learning*, treinando apenas o orquestrador enquanto trabalhadores ficam congelados — caso do Kimi Agent Swarm K2.5/K3 e Google `/swarm`) e métrica de **etapas críticas** (*critical steps*: tempo do orquestrador + trajetória do subagente mais lento). Comparação completa e evidências estão em [blackboard-vs-subagentes.md](blackboard-vs-subagentes.md).

### 3.4 Fronteiras de Decomposição (*Good Seams* vs. *Bad Seams*) e *Fold Subagents*

As linhas de fratura devem seguir o **isolamento de contexto** e a **independência de execução**, nunca papéis organizacionais:

```text
                   [ENTRADA DA TAREFA COMPLEXA]
                                |
                  +-------------+-------------+
                  |  Fronteira de Contexto    |
                  v                           v
      +-------------------+       +-------------------+
      | PESQUISA ISOLADA A|       | PESQUISA ISOLADA B| -> Paralelos sem
      | (Contexto Próprio)|       | (Contexto Próprio)|    dependência interna
      +---------+---------+       +---------+---------+
                |                           |
                +------------+--------------+
                             v
                   +-------------------+
                   |   SÍNTESE FINAL   | -> Resumos curtos protegem janela principal
                   +-------------------+
```

- **Boas costuras (*Good Seams*):** (1) Limites de contexto isolados (subtarefa gera centenas de linhas de logs/dados ruidosos); (2) Caminhos independentes de pesquisa paralela; (3) Verificação caixa-preta neutra.
- **Anti-padrões (*Bad Seams*):** (1) Divisão por fases sequenciais (`Planejador → Codificador → Testador → Revisor` — "telefone sem fio"); (2) Edição concorrente no mesmo arquivo/estado sem *worktree*; (3) Componentes fortemente acoplados que negociam interfaces via mensagens.

#### Refatoração *Fold Subagents* (Reincorporação ao Loop Único)

```text
ARQUITETURA FRAGMENTADA (ANTI-PADRÃO):
[Planejador] -> [Codificador] -> [Testador] -> [Revisor] (Perda de informação + alto custo)
                       |
                       v  Aplica "Fold Subagents"

ARQUITETURA REINCORPORADA (PADRÃO UNIFICADO):
+-----------------------------------------------------------------+
| AGENTE ÚNICO DE LOOP ABERTO                                     |
| - Instrução de Sistema + Habilidades (Skills / Procedimentos)   |
| - Ferramentas com Validação Estrita & Travas (Write Gates)      |
| - Gerenciamento de Estado Único no Harness                      |
+-----------------------------------------------------------------+
```

**Critério de decisão:** Incorpore de volta ao agente principal (*Fold to Main*) se houver passos sequenciais dependentes, edição no mesmo arquivo/estado ou overhead de inicialização dominante; mantenha/crie subagente apenas com fronteiras limpas de isolamento de contexto, pesquisa paralela independente ou ferramentas/políticas incompatíveis.

**Passos de simplificação:** (1) Unificar a execução em um único modelo forte; (2) Converter prompts de fases em *skills* carregadas sob demanda; (3) Mover restrições rígidas para ferramentas e *write gates* no *harness*; (4) Deixar o agente escrever e atualizar o plano no próprio contexto.

---

## 4. Configuração Declarativa de Agentes e Subagentes

Interfaces CLI e SDKs (Claude Code, Managed Agents, Kimi Code CLI, Hermes Agent) padronizam agentes customizados em Markdown com *YAML frontmatter*:

```markdown
---
name: strict-code-reviewer
description: Revisor de código estrito focado em segurança, performance e cobertura de testes. Deve ser invocado para auditar modificações antes do merge.
whenToUse: Durante a fase de validação de Pull Requests ou após a geração de código por agentes implementadores.
override: false
tools:
  - Read
  - Grep
  - Glob
  - mcp__github__*
disallowedTools:
  - Bash
---

Você é um revisor de código sênior especializado em sistemas distribuídos e segurança de software.
Sua função é analisar criticamente as alterações presentes no diff informado.

Regras de Atuação:

1. Inspecione o código lendo os arquivos alterados e identificando condições de corrida ou vazamentos de memória.
2. Relate os achados agrupados estritamente por severidade: CRÍTICO, ALTO, MÉDIO e BAIXO.
3. Se identificar falta de testes unitários para cenários de exceção, recuse a aprovação do código.
4. Inclua trechos de código sugerindo a correção exata para cada problema identificado.
```

| Campo YAML | Ocorrência | Descrição Técnica |
| :--- | :--- | :--- |
| `name` | Opcional | Identificador único em `kebab-case` (padrão: nome do arquivo sem extensão). |
| `description` | Obrigatório | Função do agente lida pelo orquestrador para decidir o despacho. |
| `whenToUse` | Opcional | Condição explícita de acionamento em pipelines de revisão/validação. |
| `override` | Opcional | Controla substituição completa vs. composição com agente base. |
| `tools` | Opcional | Lista ou string de ferramentas permitidas; aceita padrões glob (ex.: `mcp__github__*`). |
| `disallowedTools` | Opcional | Lista de ferramentas proibidas aplicada após a lista de permissão. |

### Precedência de Escopo, Interpolação e Permissões

- **Precedência de carga:**

$$\text{Explicit (--agent-file)} > \text{Project} > \text{Extra} > \text{User} > \text{Plugin} > \text{Built-in}$$

  Arquivos locais do projeto (`.kimi/agents/`, `.claude/agents/`) sobrescrevem configurações de usuário ou embutidas.
- **Interpolação no prompt:** `${var}` (variáveis de ambiente/runtime), `${base_prompt}` (encadeia sobre o prompt padrão do ambiente), `${plugin_sections}` (injeta seções de extensões ativas).
- **Cascata de permissões (`permission.rules`):**

```text
[ Regras DENY (Negação Estrita) ]  ==> Prevalecem sobre tudo
                 |
                 v
[ Regras ASK (Solicita Confirmação) ] ==> Prevalecem sobre Allow
                 |
                 v
[ Regras ALLOW (Execução Automática) ]
```

### Pools de Subagentes e Variantes de Esforço

```toml
[secondary_model]
default_model = "kimi-code/kimi-for-coding-highspeed"

[secondary_model.models]
"fast-worker" = "kimi-code/kimi-for-coding-highspeed"
"heavy-reasoner-low" = "deepseek/deepseek-r1-low"
"heavy-reasoner-high" = "deepseek/deepseek-r1-high"
```

Variantes na tabela `[models]` aplicam sobreposições em `default_effort` (`low`, `medium`, `high`, `xhigh`), permitindo selecionar modelo e profundidade computacional por subtarefa.

---

## 5. Governança em Repositório, Travas do *Harness* e Avaliação Contínua

### Modos de Execução e Portão de Conclusão Determinístico

Para estruturação do `AGENTS.md` raiz, consulte [estruturacao-agents-md.md](estruturacao-agents-md.md). Quanto às permissões de execução em código:

- **`manual`:** Aprovação humana interativa para cada ferramenta sensível.
- **`auto` (Guiado):** Automatiza leituras e verificações; exige confirmação antes de ações irreversíveis.
- **`yolo` (Autônomo):** Execução contínua sem intervenção humana, exigindo obrigatoriamente container ou sandbox isolado sem credenciais de produção.

**Portão de Conclusão Determinístico:** Nenhuma alteração é aceita por autoavaliação textual; erros retornam o *stack trace* e `stderr` para auto-correção:

```text
+--------------------+
| ALTERAÇÃO DE CÓDIGO|
+--------------------+
          |
          v
+-------------------------------------------------------------------+
| PORTÃO DE VALIDAÇÃO DETERMINÍSTICO                                |
| 1. Execução do Linter (Código de saída 0)                         |
| 2. Checagem de Tipos / Compilação (Zero Erros)                    |
| 3. Suíte de Testes Unitários e de Integração (Passagem Limpa)     |
+-------------------------------------------------------------------+
          |
     +----+----+
     |         |
 (Sucesso)  (Falha)
     |         |
     v         v
+---------+ +-------------------------------------------------------+
| APPROVE | | RETORNA ERRO AO AGENTE COM O LOG DE FALHA DO TERMINAL |
+---------+ +-------------------------------------------------------+
```

### Travas de Segurança do *Harness* (*Guardrails*)

1. **Orçamentos por Sessão:** Teto financeiro (`session_budget`, ex.: `$5.00`), limite de turnos (`max_turns`, ex.: `20`) e teto de concorrência (`max_concurrent_subagents`, ex.: `3` na OpenAI Responses API ou `25` no Claude Managed Agents).
2. **Disjuntores Assíncronos (*Tripwires* / *Reasoning Monitors*):** Validadores leves em paralelo detectam desalinhamento, *jailbreak*, risco de segurança ou repetição idêntica de ferramenta/argumentos e interrompem o loop lançando exceção no *harness*.
3. **Intervenção Humana (*Human-in-the-Loop* — HITL):** *Approval gates* pausam a execução antes de ações destrutivas ou externas (permissões de banco, e-mails, pagamentos, commits em produção).

### Avaliação Contínua (*Evals* de Três Vias e *SwarmBench LLM Judge*)

Antes de consolidar mudanças de topologia ou roteamento, rode dezenas ou centenas de tarefas reais em três configurações paralelas:

1. **Configuração A (SAS Baseline):** Agente único com *effort* calibrado.
2. **Configuração B (Advisor Strategy):** Executor econômico + conselheiro de fronteira.
3. **Configuração C (MAS Orchestration):** Orquestrador-Subagentes ou *Swarm*.

Acompanhe quatro métricas: **Taxa de Resolução Verificada (caixa-preta)**, **Custo Total por Tarefa Resolvida ($ USD)**, **Latência p50/p95** e **Taxa de Erros/Retentativas de Ferramentas**.

Para auditar especificamente a qualidade do processo do orquestrador (separada do resultado final), o **SwarmBench** usa juízes LLM em três dimensões:

```json
{
  "task_decomposition": {
    "score": 85,
    "reason": "O orquestrador dividiu a migração em subcomponentes isolados por repositório sem criar dependências circulares."
  },
  "subagent_creation_and_task_delegation": {
    "score": 90,
    "reason": "Os prompts enviados aos subagentes continham contextos delimitados, esquemas claros e critérios de encerramento objetivos."
  },
  "subagent_result_aggregation": {
    "score": 80,
    "reason": "A síntese final integrou com precisão os relatórios de erros retornados, descartando redundâncias de logs."
  },
  "overall_comment": "A orquestração demonstrou alta eficiência topológica, evitando a criação de subagentes desnecessários em etapas sequenciais."
}
```

### Roteiro Incremental de Implantação (6 Passos)

1. Estabelecer a linha de base em agente único com `AGENTS.md` enxuto ([estruturacao-agents-md.md](estruturacao-agents-md.md)).
2. Habilitar *Prompt Caching* preservando o prefixo estático.
3. Adotar divulgação progressiva (*Tool Search*, *Skills*, scripts MCP).
4. Introduzir subagentes apenas para isolamento de logs massivos ou paralelismo ortogonal.
5. Avaliar a Estratégia Advisor em gargalos de complexidade (via Teste A/B/C).
6. Fechar o ciclo com portões determinísticos e *evals* contínuas.
