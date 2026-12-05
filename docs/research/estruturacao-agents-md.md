# Estruturação e Governança de `AGENTS.md`

> [!NOTE]
> Os números, limites de plataforma e estudos de caso abaixo provêm das publicações e medições herdadas das notas originais (`docs/researches/como-criar-um-agents-md.md`), sem revalidação externa. Para técnicas gerais de otimização de *prompt caching* e carregamento diferido no runtime, consulte [otimizacao-contexto-custos-e-latencia.md](otimizacao-contexto-custos-e-latencia.md).

## 1. Correção de Premissa e Linha de Base Determinística

Acumular regras, convenções de estilo, esquemas completos e diagramas dentro de um único `AGENTS.md` (ou `CLAUDE.md`) produz o **"Frankenprompt"**: um arquivo monolítico com instruções conflitantes, diluição da atenção (*context rot*) e custo fixo alto em cada turno.

Antes de escrever qualquer instrução no `AGENTS.md`, a arquitetura do repositório deve aplicar três princípios:

1. **Fiscalização por Linters e Compiladores (não por prompts):** Regras mecânicas de formatação, ordenação de imports ou tipagem devem ser aplicadas por ferramentas determinísticas (`eslint`, `prettier`, `ruff`, `tsc`) a custo zero de tokens. O `AGENTS.md` deve informar apenas o comando de verificação.
2. **Divulgação Progressiva (*Progressive Disclosure*):** O arquivo raiz atua como **índice e mapa de ponteiros**; documentação detalhada reside sob `docs/` ou em *skills* modulares lidas sob demanda.
3. **Preservação Rígida de *Prompt Caching*:** O `AGENTS.md` compõe o prefixo estático enviado à API. Incluir dados dinâmicos (timestamps, hash de commit, branch atual) invalida o cache de prefixo em cada requisição.

---

## 2. Dimensionamento e Limites Documentados por Provedor

As diretrizes de engenharia de fornecedores convergem para arquivos raiz curtos e modulares:

- **OpenAI (*Harness Engineering*, Ryan Lopopolo, 11/02/2026 — relato de caso operacional):** Ao desenvolver um produto com ~1 milhão de linhas de código e ~1.500 PRs via agentes Codex, um `AGENTS.md` monolítico falhou por saturação de contexto, dificuldade de auditoria e *documentation drift*. A solução foi reduzi-lo a um **índice de cerca de 100 linhas** apontando para documentos estruturados no repositório.
- **Anthropic (*Costs Docs*, 2026 — diretriz oficial):** Recomenda manter o `CLAUDE.md` idealmente **abaixo de 200 linhas**.
- **Anthropic (*When to fold subagents into your main agent loop*, Diane Sarkis, out/2026 — relato/medição interna):** Reduziu o prompt de sistema do Claude Code em **mais de 80%** ao substituir blocos monolíticos por divulgação progressiva (*Tool Search* e *Skills*). Em comparação corporativa relatada no mesmo artigo, a execução no laço enxuto foi **~2× mais rápida**. Em medições de triagem com Sonnet 5, expor catálogos inflados de ferramentas elevou o custo de **US$ 0,55 para US$ 1,02** por execução, enquanto o carregamento sob demanda manteve o custo em **US$ 0,55–0,56** sem perda de acurácia.
- **Google Antigravity (limite de plataforma):** Orçamento compartilhado de **20.000 tokens** para regras sempre ativas (*always-active rules*); arquivos maiores são rebaixados a referências sob demanda.
- **Hermes Agent (Nous Research — limite de plataforma):** Ordem de precedência `.hermes.md` > `AGENTS.md` > `CLAUDE.md`, com corte automático padrão em **20.000 caracteres** por arquivo.
- **Google ADK 2.0 / Antigravity (*Context as a Compiled View*):** Segregação entre armazenamento durável (*Sessions / Artifacts* endereçáveis por URI) e projeção mínima compilada (*Working Context*) para evitar *lost-in-the-middle*.

---

## 3. Anatomia Técnica de um `AGENTS.md` Otimizado

Um `AGENTS.md` de alta relação sinal/ruído organiza-se em quatro blocos objetivos e estáticos:

```markdown
# Diretrizes do Projeto (AGENTS.md)

## 1. Comandos Essenciais de Verificação

- Instalar dependências: `pnpm install --frozen-lockfile`
- Executar suíte de testes unitários: `pnpm test:unit`
- Executar teste de integração específico: `pnpm test:integration -- tests/api/user.test.ts`
- Lint e verificação de tipos: `pnpm lint && pnpm typecheck`
- Compilação: `pnpm build`

## 2. Mapa do Repositório (Progressive Disclosure)

Consulte os documentos abaixo sob demanda quando a tarefa tocar nos módulos correspondentes:

- Arquitetura geral e fluxo de dados: `docs/architecture.md`
- Esquema de banco de dados e migrações: `docs/database.md`
- Contratos de API e autenticação: `docs/api-contracts.md`
- Procedimento para filas assíncronas: `docs/workers.md`

## 3. Restrições Operacionais Rígidas

- Arquivos gerados: NUNCA edite manualmente `src/generated/*` nem lockfiles (`pnpm-lock.yaml`).
- Commits: Padrão Conventional Commits (`feat:`, `fix:`, `refactor:`).
- Dependências: Proibido adicionar pacotes externos sem aprovação explícita.

## 4. Portão de Conclusão Obrigatório

Nenhuma tarefa é concluída antes da aprovação dos testes determinísticos.
Antes de relatar conclusão, execute `pnpm lint && pnpm test:unit` e informe o resultado observado.
```

### O Que Não Incluir no `AGENTS.md`

1. **Trechos extensos de código e mocks:** Consomem milhares de tokens e induzem imitação rígida; o agente deve ler os testes reais existentes no repositório.
2. **Esquemas completos de banco ou API:** Devem ficar em `docs/` ou nos arquivos de esquema (ex.: `schema.prisma`) para leitura sob demanda.
3. **Instruções cognitivas genéricas:** Frases como *"pense passo a passo"*, *"seja um engenheiro sênior"* ou *"verifique duas vezes"* são redundantes em modelos de raciocínio atuais. Em testes de auditoria da Anthropic (*Prompt Audit*, 2026), remover essas instruções legadas reduziu custos e melhorou a acurácia.

---

## 4. Impacto nas Quatro Métricas Arquiteturais

Comparação entre um `AGENTS.md` monolítico (~15.000–20.000 tokens) e um índice modular (~800 tokens):

| Métrica | Comportamento com `AGENTS.md` Enxuto | Fundamentação e Fontes |
| :--- | :--- | :--- |
| **(a) Tokens Totais** | Redução substancial em tarefas simples; neutro em tarefas amplas | Em tarefas pontuais, evita reenviar ~15.000 tokens a cada turno. Em tarefas extensas, os docs relevantes são lidos pontualmente sob demanda. |
| **(b) Contexto do Agente Principal** | Redução drástica da janela inicial (~800 vs. 15.000–20.000 tokens) | Previne diluição da atenção (*context rot*, Anthropic *Effective Context Engineering*, 2025), mantendo foco nos arquivos em edição. |
| **(c) Custo em Dólar** | Redução expressiva por tarefa | Soma menor volume base com estabilidade de cache: *prompt caching* reduz custos de entrada em **83%–86%** e um prefixo estático sustenta taxas de leitura em cache de **89%–93%** (*Optimizing for Cost and Intelligence*, Ref. 16/24 nas notas originais). |
| **(d) Latência (TTFT)** | Queda no Tempo até o Primeiro Token | Prefixos menores reduzem o custo de *prefill* no início da sessão e após chamadas de ferramentas. |

### Medição Interna de Quebra de Cache (Anthropic, out/2026, Ref. 18)

Em avaliação interna da Anthropic (*Optimizing for Cost and Intelligence*) com uma conversa de **~100.000 tokens** nos modelos Claude Opus 5.5, Sonnet 5.5 e Fable 5.1, inserir uma única linha dinâmica de status de **25 tokens no início do prompt do sistema** invalidou todo o cache da sessão, forçando reescrita de ~101.000 tokens por requisição e elevando o custo de **US$ 0,59 para US$ 4,24 (>7× mais caro)** sem ganho de qualidade. Por isso, o `AGENTS.md` deve permanecer **100% estático**.

---

## 5. Modos de Falha e Critérios de Verificação Contínua

1. **Frankenprompt Organizacional:** Múltiplos engenheiros acumulam exceções locais até o arquivo passar de 500 linhas.
   - *Critério de verificação:* Manter um único responsável (*owner*) ou equipe mantenedora aprovando alterações no `AGENTS.md` raiz; mover regras locais de módulos para `README.md` ou `docs/` do subdiretório.
2. **Obsolescência de Documentação (*Documentation Drift*):** Comandos ou caminhos citados no `AGENTS.md` ficam desatualizados e levam agentes a falhas repetidas no terminal.
   - *Critério de verificação (Agente Jardineiro / CI):* Conforme padrão relatado pela OpenAI em *Harness Engineering*, manter job em CI que valida se caminhos referenciados existem e se os comandos listados executam com código de saída zero.
3. **Violação de Cache por Edições Frequentes:** Alterações diárias no `AGENTS.md` invalidam o cache compartilhado da equipe.
   - *Critério de verificação:* Monitorar `cache_read_input_tokens` vs. `cache_creation_input_tokens` na telemetria; repositórios estáveis mantêm taxa de leitura em cache entre **84% e 94%**.
