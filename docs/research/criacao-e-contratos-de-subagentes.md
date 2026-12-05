# Criação, Contratos e Isolamento de Subagentes

> [!NOTE]
> Este documento consolida `docs/researches/criando-subagentes.md`, removendo por links a duplicação com os critérios de agente único ([decisao-agente-unico-vs-multiagente.md](decisao-agente-unico-vs-multiagente.md)). As citações a artigos, benchmarks e plataformas são herdadas das notas originais sem revalidação externa.

## 1. Pré-Requisito: A Escada de Simplicidade Arquitetural

Antes de criar um subagente, esgote as quatro etapas no agente único detalhadas em [decisao-agente-unico-vs-multiagente.md](decisao-agente-unico-vs-multiagente.md) e [otimizacao-contexto-custos-e-latencia.md](otimizacao-contexto-custos-e-latencia.md): workflows determinísticos em código, *prompt caching*, ajuste de *thinking levels* e divulgação progressiva (*Tool Search* / *Skills* / execução em sandbox via MCP).

Em particular, scripts locais via **MCP** para filtrar logs e payloads massivos antes de retornar ao contexto reduzem o tráfego de **~150.000 para ~2.000 tokens** sem precisar instanciar subagentes (ver também externalização de artefatos em [otimizacao-contexto-custos-e-latencia.md](otimizacao-contexto-custos-e-latencia.md)).

---

## 2. Três Critérios Computacionais Que Justificam Subagentes

Um subagente nunca deve espelhar cargos humanos (armadilha da Lei de Conway). Sua criação é defensável apenas por três fatores computacionais:

1. **Proteção contra Saturação e Degradação de Contexto (*Context Rot*):** Conforme documentado pela Anthropic (*Effective Context Engineering for AI Agents*), logs longos, buscas amplas de arquivos e HTML bruto diluem a atenção no meio da janela (*lost in the middle*). O subagente isola esse ruído em janela efêmera e devolve uma síntese de **50 a 200 tokens** (ou **1.000 a 2.000 tokens** em pesquisas complexas). As fontes convergem em exigir que a subtarefa gere **mais de 1.000 tokens de dados brutos descartáveis** para compensar a sobrecarga.
2. **Paralelização de Vertentes Ortogonais:** Quando subproblemas são totalmente independentes entre si (ex.: inspecionar 10 fontes distintas ou rodar verificações em módulos desacoplados), a execução paralela reduz a latência percebida. O relatório técnico do **Kimi K2.5** (`arXiv 2602.02276`) e a documentação do **Kimi Agent Swarm** exemplificam o fatiamento de buscas web amplas em dezenas/centenas de subagentes paralelos.
3. **Especialização de Ferramentas e Isolamento de Políticas Conflitantes:** Quando ferramentas possuem esquemas sobrepostos, níveis de autorização incompatíveis (leitura irrestrita vs. escrita destrutiva) ou personas antagônicas (ex.: auditoria estrita vs. atendimento empático), separar papéis evita oscilação comportamental e chamadas indevidas (OpenAI, *Orchestration and Handoffs*).

---

## 3. Anatomia Declarativa de um Subagente Especialista

O padrão adotado em harnesses como Claude Code, Google Antigravity e Kimi Code CLI usa arquivos Markdown com metadados YAML (*frontmatter*) e instruções de sistema no corpo (ver regras completas de precedência e escopo em [arquitetura-e-workflows-de-orquestracao.md](arquitetura-e-workflows-de-orquestracao.md)):

```markdown
---
name: security-auditor
description: Subagente especialista em análise estática de segurança e detecção de vulnerabilidades. Invoque apenas para inspecionar código alterado em busca de injeções, vazamento de credenciais e falhas de autorização.
tools:
  - read_file
  - run_command
disallowedTools:
  - write_file
  - edit_file
model: fast-tier
max_iterations: 15
---

# Instruções de Sistema (System Prompt)

Você é um auditor de segurança de código focado exclusivamente em análise estática.

## Diretrizes de Operação

1. Examine os arquivos indicados pelo orquestrador estritamente em modo de leitura.
2. Identifique vulnerabilidades OWASP Top 10, sanitização ausente de inputs e dados sensíveis codificados diretamente.
3. Não proponha refatorações estéticas ou de estilo de código.
4. Seu relatório final deve ser estritamente técnico, listando: arquivo, linha, gravidade (Baixa, Média, Alta, Crítica) e evidência concreta.
```

### Regras Críticas de Configuração

- **Descrição com Gatilho de Despacho (`description`):** O orquestrador decide invocar ou ignorar o subagente com base na descrição (OpenAI Agents SDK e guia de subagentes do Claude Code). Descrições genéricas causam omissão ou despacho aleatório.
- **Menor Privilégio (*Least Privilege*):** Subagentes de auditoria ou exploração não devem receber ferramentas de escrita ou commit (`write_file`, `edit_file`, `git commit`).
- **Bloqueio de Ferramentas de Orquestração em Nós Folha:** Em harnesses como Hermes Agent (Nous Research), Claude Code e Kimi Code, ferramentas como `delegate_task`, `invoke_subagent`, `clarify`, `memory` e `send_message` são bloqueadas para subagentes folha, impedindo recursão infinita e mantendo controle de estado e comunicação com o usuário centralizados no líder.

---

## 4. Contrato de Delegação: Briefings e Saídas Estruturadas

Como subagentes iniciam em janelas limpas, briefings vagos (ex.: *"explore o repo e ache o erro"*) causam buscas duplicadas e desperdício de tokens (Anthropic, *How We Built Our Multi-Agent Research System*).

### A. Cinco Campos Obrigatórios do Briefing de Delegação

1. **Objetivo Central Único:** O que deve ser apurado ou resolvido.
2. **Contexto e Insumos Específicos:** Caminhos exatos de arquivos, logs/erros completos de terminal e premissas já validadas.
3. **Fronteiras de Exclusão (O que NÃO fazer):** Arquivos intocáveis, diretórios proibidos e limite de profundidade.
4. **Critérios de Parada e Validação:** Comando de teste exato ou condição objetiva de término.
5. **Formato Exato da Mensagem Final:** Estrutura esperada para a síntese.

### B. Contratos de Saída Estruturados (`output_schema`)

- **Hermes Agent (Nous Research):** O parâmetro `output_schema` em `delegate_task` injeta o JSON Schema no prompt inicial e valida a saída antes do retorno. Em caso de erro estrutural, o *harness* dispara uma rodada automática de correção informando o erro exato; o validador tolera cercas de código em torno do JSON e, se ainda falhar após a correção, preserva o texto bruto com `schema_valid: false` para não descartar trabalho dispendioso.
- **OpenAI Agents SDK:** O padrão `Agent.as_tool()` aceita extratores de saída (*output extractors*), injetando apenas o objeto Pydantic validado no histórico do agente gerenciador.

---

## 5. Isolamento de Contexto vs. Estado Compartilhado do Ambiente

Nos ambientes modernos (Claude Managed Agents, OpenAI Agents API, Hermes Agent), subagentes têm **isolamento conversacional** (histórico próprio), mas compartilham **sistema de arquivos, variáveis de ambiente e credenciais**. Isso cria dois riscos:

1. **Condições de Corrida em Escritas Concorrentes:** Múltiplos subagentes editando o mesmo repositório ou estrutura sobrescrevem trabalho alheio (no estudo *Components of Agent Memory* da Anthropic, a retenção caiu para 41/57 até ser imposta a regra de escritor único, chegando a 57/57).
2. **Poluição Cruzada de Dependências:** Instalações de pacotes ou migrações paralelas no mesmo runtime quebram o ambiente.

### Mitigações Arquiteturais

- **Isolamento via `git worktree`:** No Google Antigravity (`workspace: branch` no `/swarm`) e no Hermes Agent (`worktree_isolation: true`), cada subagente escreve e testa em um diretório e branch isolados (`subagent-<id>`), retornando apenas *commit* e *diff* para revisão/merge.
- **Passagem por Referência (*Pass-by-Reference*):** Subagentes gravam payloads extensos em disco ou armazenamento de artefatos (`ArtifactService` no Google ADK 2.0) e devolvem somente ponteiro leve (URI, hash e resumo de uma linha).

---

## 6. Comportamento nas Quatro Métricas e Arbitragem de Modelos

Para a tabela completa de métricas SAS vs. MAS e estudos de referência (`arXiv 2512.08296v3`), consulte [decisao-agente-unico-vs-multiagente.md](decisao-agente-unico-vs-multiagente.md). Em síntese: subagentes **isolam o contexto do líder**, mas **inflam tokens totais (+58% a +515%)** e só reduzem custo ou latência sob arbitragem heterogênea comprovada ou paralelismo real.

### Limites Empíricos da Arbitragem de Modelos

- **Penalidade da Heterogeneidade Fraca (`arXiv 2512.08296v3`, estudo controlado):** Em topologias centralizadas, subagentes com capacidade analítica inferior à do orquestrador ficaram em média **12,6 pontos percentuais atrás** de configurações homogêneas fortes, pois dados ruins da base contaminam a síntese do líder.
- **Subagentes Haiku 5.5 em Código (Anthropic, *Optimizing for Cost and Intelligence*, Ref. 29 — medição interna):** Em 370 tarefas de repositório, Opus 5.5 + Haiku 5.5 caiu **32% em custo**, mas perdeu **~4,2 p.p. de resolução** (72,1% → 67,9%); ajustar o esforço do Opus solo entregaria o mesmo tradeoff.
- **Barreira Tarifária de 100k no Claude Haiku 5.5 (Anthropic — medição interna em 79 tarefas corporativas):** Apenas **5%** das chamadas passaram de 100.000 tokens de prompt, mas como isso dispara cobrança de contexto longo (**5×** sobre todos os tokens da chamada), esses 5% responderam por **73% do custo total** da bateria. *Recomendação:* travar compactação/corte do subagente Haiku em **90.000 tokens**.
- **Onde a Arbitragem Funcionou (Anthropic, Ref. 8 e 35 — medição interna):** Em busca massiva de defeitos (**22 milhões de tokens** em 201 partes), Opus 5.5 + Sonnet 5.5 igualou a acurácia do Opus solo com **30% a 33% menos custo** (embora Claude Fable 5.2 solo tenha atingido a maior acurácia absoluta).
- **Restrições por Plataforma:**
  - *OpenAI Responses API (Multi-Agent Beta):* Todos os subagentes da árvore hospedada herdam o mesmo modelo e ferramentas do agente raiz (sem arbitragem financeira entre modelos; uso restrito a foco e paralelismo).
  - *Moonshot Kimi Code CLI:* Suporta tabela `[secondary_model]` em `config.toml` (ex.: `kimi-for-coding-highspeed`), porém a versão 2.3.2 tornou a delegação estritamente *opt-in* para contenção de cota.

---

## 7. O Padrão Verificador Adversarial

Para combater o problema da **"vitória precoce"** (*early victory* — quando executores escrevem mocks estáticos *hardcoded* ou verificadores aprovam após 1 ou 2 testes rasos, documentado pela Anthropic em *Building Multi-Agent Systems* e nos experimentos do Google Antigravity):

1. **Contexto Limpo (*Black-Box*):** O verificador não recebe o histórico de tentativas frustradas do executor.
2. **Proporção de Equipe:** No Google Antigravity (`/swarm`), a proporção recomendada é **1 verificador dedicado para cada 2 a 4 trabalhadores executores**.
3. **Ferramental Determinístico:** Compiladores estritos, linters, verificadores formais (como Lean 4 no Google Research), detectores de *race condition* e suítes completas (ex.: *SWE-bench Verified*).
4. **Prompt Adversarial Explícito:**

```text
Você é um verificador adversarial. Sua função não é validar que o código funciona, mas tentar ativamente quebrá-lo.
- Execute a suíte de testes completa; NUNCA aprove com base em execuções parciais.
- Escreva testes com entradas limítrofes (edge cases), valores nulos e cargas concorrentes.
- Inspecione se os testes foram mockados de forma estática; reprove retornos fixos que burlem asserções.
```

No estudo `arXiv 2512.08296v3`, manter um orquestrador como portão de validação reduziu a amplificação de erros de **17,2×** (independente) para **4,4×** (centralizado).

---

## 8. Controles Operacionais Obrigatórios no *Harness*

1. **Profundidade de Aninhamento e Concorrência:**
   - Profundidade máxima: Claude Managed Agents **1** (Claude Code suporta **3**), Hermes Agent **1**, Google Antigravity **10**.
   - Concorrência máxima: OpenAI Responses API **3**, OpenAI Agents API **6**, Hermes Agent **10**, Claude Managed Agents **25** threads filhas (Advisor não consome esse teto).
   - Sempre impor teto financeiro irreversível por sessão (`session_spend_budget`).
2. **Visibilidade de Falhas Assíncronas (*Silent Timeouts*):** Falhas 4xx/5xx, estouro de turnos ou timeouts nunca podem morrer em silêncio. Conforme padrão do Hermes Agent, o *harness* deve interceptar a falha e retornar registro estruturado (`status: failed, reason: timeout`) com a última linha útil de erro; em *zero-call timeout* (travamento antes da primeira chamada à API por schema ou auth inválido), gravar *dump* diagnóstico local das threads.
3. **Contenção de *Chatter Cascades*:** Em revisões iterativas ou murais, limitar a **2–3 ciclos de refinamento**, incluir saída antecipada sem novas evidências e designar um terminador unilateral.

---

## 9. Checklist de Engenharia para Produção

### Fase 1 — Auditoria de Linha de Base

- [ ] O agente único foi avaliado em 20 a 50 tarefas reais representativas?
- [ ] O *prompt caching* está ativo com taxa de leitura (*cache hit*) estável entre 84% e 94%?
- [ ] O catálogo de ferramentas foi reduzido via divulgação progressiva (*Tool Search* ou *Skills*)?

### Fase 2 — Definição e Escopo do Subagente

- [ ] A subtarefa gera comprovadamente mais de 1.000 tokens de dados brutos descartáveis?
- [ ] A divisão foi traçada por fronteira de contexto e independência, e não por fases sequenciais do mesmo problema?
- [ ] O subagente segue o princípio do menor privilégio (sem escrita/commit em papéis de leitura/auditoria)?

### Fase 3 — Contratos e Segurança do *Harness*

- [ ] O briefing contém objetivo único, caminhos exatos, exclusões e critérios claros de parada?
- [ ] O retorno exige contrato estruturado (`output_schema` / Pydantic) e passagem por referência para artefatos pesados?
- [ ] Há limites rígidos de profundidade, concorrência paralela e orçamento em dólar por sessão?
- [ ] Edições paralelas em código usam `git worktree` dedicados?

### Fase 4 — Teste de Reagrupamento (*Folding Test*)

- [ ] Periodicamente, dobre os subagentes de volta ao laço principal como *skills*; se a acurácia se mantiver e a latência cair, remova os subagentes.
