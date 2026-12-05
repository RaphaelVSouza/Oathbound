# Arquitetura de Agentes: Quadro Compartilhado (*Blackboard*) vs. Subagentes

> [!NOTE]
> As referências abaixo e os números apresentados são herdados da nota original `docs/researches/blackboard-vs-subagents.md` (não revalidados externamente). Para critérios prévios de permanecer no agente único e detalhamento da penalidade sequencial, consulte [decisao-agente-unico-vs-multiagente.md](decisao-agente-unico-vs-multiagente.md).

## Referências Herdadas

- **Google Cloud / Antigravity:**
  - `https://medium.com/@google-cloud/building-better-llm-agents-with-google-antigravity-75b88b504732`
  - `https://medium.com/@google-cloud/balancing-speed-and-intelligence-in-agentic-ai-f7492cf0ebf0`
- **Anthropic:**
  - `https://engineering.anthropic.com/2026/11/18/components-of-agent-memory/`
- **Acadêmicos:**
  - `https://arxiv.org/abs/2512.08296` (Google Research / DeepMind / MIT)
  - `https://arxiv.org/abs/2608.30661` (SwarmBench, Academia Chinesa de Ciências)

---

## 1. Linha de Base Obrigatória Antes de Escolher Topologia Multiagente

Antes de optar entre subagentes hierárquicos ou quadro compartilhado (*blackboard / shared state*), a arquitetura deve esgotar o agente único otimizado ([decisao-agente-unico-vs-multiagente.md](decisao-agente-unico-vs-multiagente.md)):

1. **Agente único com *Prompt Caching*:** Prefixos estáticos cacheados reduzem custos de reenvio em **83% a 86%** (medição da Anthropic).
2. **Workflows determinísticos em código:** Quando a sequência e as regras de transição são previsíveis, código/grafos superam orquestração por LLM. No estudo de caso interno do **ADK 2.0** (Google Developers, modelo Gemini 3.5 Flash), o roteamento determinístico em código reduziu o consumo de **5.152 para 2.265 tokens (~50%)** e a latência de **7,2 s para 5,7 s (~20%)**.
3. **Divulgação progressiva (*Tool Search* e *Skills*):** Reduz em mais de **80%** o prompt inicial do sistema sem exigir múltiplos agentes (relato Anthropic sobre Claude Code).

Múltiplos agentes só se justificam diante de saturação física de contexto (*context rot*), conflito insolúvel de políticas ou paralelismo massivo em domínios ortogonais.

---

## 2. Distinção Topológica: Subagentes (*Hub-and-Spoke*) vs. Quadro Compartilhado (*Blackboard*)

```text
Padrão Subagentes (Hierárquico / Hub-and-Spoke):
        [Orquestrador Central]
         ▲ │              ▲ │
 Relatório │ Subtarefa    │ │ Subtarefa
 condensado│ privada      │ │ privada
         │ ▼              │ ▼
    [Subagente 1]    [Subagente 2] (Contextos isolados, sem comunicação lateral)

Padrão Quadro Compartilhado (Blackboard / Shared State / Swarm):
    [Agente A] ──(Lê / Escreve)──┐
                                 ▼
                     [ QUADRO COMPARTILHADO ]
                     (Estado, Diffs, Descobertas)
                                 ▲
    [Agente B] ──(Lê / Escreve)──┘
    (Comunicação via menções @nome; descobertas são públicas e imediatas)
```

- **Subagentes Especialistas (*Orchestrator-Subagent / Hub-and-Spoke*):** Topologia estritamente hierárquica. O orquestrador decompõe, despacha instâncias efêmeras em janelas limpas e recebe apenas resumos condensados. Os subagentes não se comunicam lateralmente; o orquestrador concentra síntese e fluxo de controle (ver [criacao-e-contratos-de-subagentes.md](criacao-e-contratos-de-subagentes.md)).
- **Quadro Compartilhado (*Shared State / Blackboard / Swarm*):** Topologia descentralizada ou colaborativa entre pares. Remove o orquestrador como intermediário obrigatório de dados: agentes leem e escrevem em um repositório comum persistente (documento, tabela, *worktree* Git ou mural de mensagens com menções `@nome`), expondo descobertas imediatamente a todos os pares.

---

## 3. Quando Adotar o Quadro Compartilhado em Vez de Subagentes

1. **Descobertas Cruzadas em Tempo Real (*Cross-Pollination*):** Em investigações multidisciplinares ou análise de causa raiz, uma pista descoberta por um especialista (ex.: ligação societária descoberta por especialista de patentes) fica imediatamente visível no mural para o agente seguinte (ex.: mercado financeiro) sem esperar o ciclo de síntese do orquestrador.
2. **Eliminação do Gargalo de Informação do Líder (*Lead Bottleneck*):** Evita o "jogo do telefone" quando há grande volume de evidências intermediárias brutas que vários especialistas precisam inspecionar diretamente.
3. **Equipes de Implementação com Verificação Contínua (*Swarm* com Verificadores):** Em refatorações amplas sobre múltiplos pacotes independentes. No **Google Antigravity** (`/swarm`), a recomendação é associar **1 verificador adversarial para cada 2 a 4 trabalhadores**: o trabalhador posta o *diff* no mural e o verificador roda a suíte de integração respondendo direto no tópico, sem consumir turnos do orquestrador.
4. **Resiliência a Ponto Único de Falha (SPOF):** Em sessões longas de pesquisa colaborativa, a falha ou loop de um agente individual no quadro compartilhado não interrompe necessariamente os demais leitores/escritores (ao contrário da queda do orquestrador central).

---

## 4. Comparação Direta nas Quatro Métricas Arquiteturais

| Métrica | Subagentes Hierárquicos (*Centralized*) | Quadro Compartilhado (*Decentralized / Swarm*) | Fundamentação Técnica e Fontes |
| :--- | :--- | :--- | :--- |
| **(a) Tokens Totais** | Aumento substancial (**+285%** vs. SAS) | Explosão de consumo (**+263% a +515%** vs. SAS) | Cada postagem no mural é lida por múltiplos participantes. No estudo `arXiv 2512.08296v3` (Tabela 5), o acréscimo frente ao SAS foi **+263%** (descentralizado) e **+515%** (híbrido). **O quadro compartilhado nunca economiza tokens totais.** |
| **(b) Contexto do Agente Principal** | Protegido e enxuto (recebe resumos curtos) | Descentralizado ou inexistente | Sem um líder filtrando mensagens, os próprios agentes precisam filtrar o mural; anexar o quadro inteiro ao prompt provoca *context stuffing*. |
| **(c) Custo em Dólar** | Controlável via arbitragem de modelos | Elevado e volátil (em geral maior que o hierárquico) | Rebaixar a capacidade dos pares degrada o consenso no debate. No relato operacional do **Google Antigravity** (construção de um SO com agentes em equipe), foram consumidos **>2,6 bilhões de tokens totais** (~**US$ 917** em API). |
| **(d) Latência** | Ditada pelo trabalhador mais lento (*critical path*) em paralelo | Gargalo no tempo de convergência e rodadas de debate | Depende de quantas rodadas os agentes levam para parar de refinar e atingir critério de encerramento. |

---

## 5. Evidências Empíricas por Tipo de Estudo

### A. Estudo Controlado Google Research / DeepMind / MIT (`arXiv 2512.08296v3`)

*Tipo:* Benchmark acadêmico padronizado (260 configurações; OpenAI, Google, Anthropic).

1. **Tarefas paralelizáveis (*Finance Agent*):** Centralizado superou SAS em **+80,8%** (0,740 vs. 0,280 no Gemini); Descentralizado (quadro/debate) superou SAS em **+75,0%**.
2. **Tarefas sequenciais (*PlanCraft*):** Centralizado caiu **-50,3%** e Descentralizado caiu **-41,5%** (33,2% vs. 56,8% SAS). Ambos sofreram a penalidade sequencial, com ganho de informação não significativo ($r = 0,18, p = 0,22$).
3. **Taxa de Amplificação de Erro (*Error Amplification*):**
   - **SAS (Agente Único):** 1,0× (linha de base)
   - **Centralizado (com orquestrador):** **4,4×**
   - **Descentralizado (quadro sem líder):** **7,8×**
   - **Independente (sem comunicação):** **17,2×**
   - *Diagnóstico:* O orquestrador central funciona como portão de validação; sem ele, erros postados no quadro contaminam pares com quase o dobro da taxa (7,8× vs. 4,4×).

### B. SwarmBench (`arXiv 2608.30661` — Academia Chinesa de Ciências)

*Tipo:* Benchmark acadêmico independente para enxames e quadros dinâmicos.

- Em análise de causa raiz (*Root Cause Analysis* / RCA) equalizada por custo em dólar, o enxame em quadro dinâmico marcou **2,00** contra **3,11** do agente único (agentes consumiram orçamento debatendo hipóteses redundantes).

### C. Experimentos de Memória Compartilhada (Anthropic Engineering, *Components of Agent Memory*, nov/2026)

*Tipo:* Experimento interno de fornecedor (Lance Martin).

- Múltiplos agentes gravando simultaneamente em uma tabela comum causaram sobrescrita destrutiva e perda de fatos. A consistência só foi atingida impondo **um único escritor por página/arquivo** (retenção subiu de **41/57 para 57/57 fatos**) e consolidando de forma assíncrona.

---

## 6. Modos de Falha do Quadro Compartilhado e Mitigações no *Harness*

1. **Loops Reativos Não Convergentes (*Chatter Cascades*):** Agentes A, B e C criticam e revisam respostas mutuamente sem encerrar.
   - *Verificação:* Condições duras de saída no *harness* (teto de 2 a 3 rodadas de comentários no mural, orçamento financeiro máximo por sessão e agente juiz de término dedicado).
2. **Sobrescrita Destrutiva e Condições de Corrida (*Race Conditions*):** Dois agentes editam o mesmo arquivo ou registro simultaneamente.
   - *Verificação:* Isolamento estrito de escrita via `git worktree` temporário por trabalhador (padrão no Google Antigravity `/swarm` e Kimi Code), integrando à branch principal apenas após validação.
3. **Saturação de Contexto por Notificação (*Context Bloat*):** Injetar todo o mural no prompt de todos os agentes a cada turno explode a janela rapidamente.
   - *Verificação:* Despertar seletivo por menções (`@nome` ou `@grupo`). No `/swarm` do Antigravity, membros ociosos ficam em estado `waiting` a custo zero até serem mencionados.

---

## 7. Matriz de Decisão

| Cenário | Arquitetura Recomendada |
| :--- | :--- |
| Etapas com dependência sequencial estrita | **Agente Único** ([decisao-agente-unico-vs-multiagente.md](decisao-agente-unico-vs-multiagente.md)). |
| Subtarefas independentes com consolidação final simples | **Subagentes Especialistas (*Hub-and-Spoke*)** (contém amplificação de erro em 4,4× vs. 7,8× e protege contexto do líder). |
| Investigação aberta com pistas cruzadas em tempo real entre pares | **Quadro Compartilhado (*Blackboard / Swarm*)** com teto de rodadas e despertar seletivo. |
| Edição paralela de código em grande escala | **Quadro Compartilhado com Verificadores Adversariais** (1 verificador : 2–4 executores) e `git worktree` isolados. |
