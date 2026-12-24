# Cost and latency of handling follow-up questions in multi-turn RAG: lean approaches

Research date: 2026-12-22. Older sources are labeled with their dates. Prices come from the official pricing pages as fetched on 2026-12-22 unless noted otherwise.

Coverage note: Reddit was **not reachable**. The search tool returned "domains not accessible to our user agent: reddit.com", so no Reddit opinions appear below. Hacker News comments were read through the HN Algolia API instead.

---

## Q1. How much latency does a query-rewrite step add (ms), and with which model sizes?

### Takeaway
On a hosted small model with no reasoning, one rewrite call usually costs **about 250–450 ms**. Self-hosted 4B-class models raced in parallel can bring the median for the whole retrieval stage, rewrite included, down to **about 155 ms**. The worst cases come from slow or reasoning-mode models, where the rewrite took **12.8 s of a 19.9 s request**. The rewrite step is often the single largest part of RAG latency before answer generation.

### Cited Findings
- **ElevenLabs (published 2025-09-12, updated 2026-12-01):** before the change, rewriting on one externally hosted LLM was **more than 80% of RAG latency**. They switched to racing several models, including self-hosted **Qwen3-4B** and **Qwen3-30B-A3B**, where "the first valid response wins". If nothing answers within **1 s**, they fall back to the raw user message. RAG latency changed as follows: **median 326 → 155 ms, p75 436 → 250 ms, p95 629 → 426 ms**. They report no accuracy metrics for the racing setup. External models slow down at peak hours, while self-hosted ones stay consistent. — [ElevenLabs: How we engineered RAG to be 50% faster](https://elevenlabs.io/blog/engineering-rag)
- **Alhena (published 2026-04-21, modified 2026-11-05):** the chat-history (coreference) rewrite layer uses **GPT-4.1-nano** and runs **under 100 ms at p95**. The full pre-retrieval stage, with 4 layers in parallel, takes **about 100–300 ms**. The catalog-aware layer uses **Gemini 2.5 Flash**. — [Alhena: RAG Query Rewriting, 4 layers](https://alhena.ai/blog/query-rewriting-before-retrieval-multi-turn-rag/)
- **DEV post by Gabriel Anhaia (dated "Jun 13", year not shown):** one rewrite round trip is **about 250–350 ms on gpt-4o-mini**. Multi-query adds about **300 ms at p50** (1 LLM call plus 5 parallel searches) and step-back about **280 ms**. "Rewriting is a narrow task," so a small model is usually enough. — [Query Rewriting Before Retrieval: The Cheap Recall Win Most Skip](https://dev.to/gabrielanhaia/query-rewriting-before-retrieval-the-cheap-recall-win-most-skip-11g1)
- **Worst case, from Sentry traces (DEV, "Dec 21", most likely 2026):** in a small enterprise KB RAG (FastAPI, pgvector, Redis semantic cache, GLM-5.3-Flash chat model), a cache-miss request took **19.91 s**, and **12.78 s of that was query rewrite**. Answer generation took 4.54 s, hybrid search 508 ms and rerank 673 ms. Cache hits answered in **476–584 ms**. The author had filed the rewrite under "small preprocessing step". No fix had been measured yet. — [I thought retrieval was slow. Sentry traces showed the bottleneck was query rewrite](https://dev.to/noa_al/i-thought-retrieval-was-slow-sentry-traces-showed-the-bottleneck-was-query-rewrite-20kk)
- **Reasoning mode dominates short calls:** on Artificial Analysis, Gemini 2.5 Flash-Lite shows **TTFT 0.32 s in non-reasoning mode against 10.01 s to the first answer token in reasoning mode**. Output speed is 281–350 tok/s. The page marks the model as deprecated. — [Artificial Analysis: Gemini 2.5 Flash-Lite](https://artificialanalysis.ai/models/gemini-2-5-flash-lite)
- **Azure AI Search generative query rewriting (2024-11-19):** a fine-tuned SLM with **more than 1 B parameters** produces **10 rewrites** in **95 ms (4-token query) to 167 ms (48-token query)**. This is query expansion inside the search service, not conversational coreference. — [Microsoft Tech Community: generative query rewriting + new semantic ranker](https://techcommunity.microsoft.com/blog/azure-ai-foundry-blog/raising-the-bar-for-rag-excellence-query-rewriting-and-new-semantic-ranker/4302729)
- **Distilled T5 rewriter (arXiv 2310.09716, 2023):** a T5 student trained on LLM rewrites (T5QR) runs **about 6× faster** than its few-shot LLM teacher. Rewrites produced this way can beat human rewrites for retrieval, especially with sparse retrievers. English QReCC only. — [Enhancing Conversational Search: LLM-Aided Informative Query Rewriting](https://arxiv.org/html/2310.09716v2)
- Some blog estimates put a rewrite at "tens of milliseconds" or **40–90 ms** for a single fast call. These are estimates, not measurements. — search results for [llms.blog query transformation](https://www.llms.blog/posts/query-transformation-in-production-rag-architecture-latency-economics-and-retrieval-trade-offs-for-hyde-multi-query-expansion-and-step-back-prompting) and [joinloop](https://joinloop.co.in/blog/rag-query-transformation-rewriting-multi-query-hyde). They conflict with the measured hosted-API numbers above (250–350 ms on gpt-4o-mini, and a 326 ms median for the whole stage at ElevenLabs before optimization).
- A sequential rewrite step adds a failure point before retrieval and hurts **p95/p99 more than the mean**. — DEV post, via search summary: [Day 38/90: Query Rewriting in RAG: Better Retrieval or Just More LLM Calls?](https://dev.to/rimsha_kanwal/day-3890-query-rewriting-in-rag-better-retrieval-or-just-more-llm-calls-12a6)

### Inferences
- With hosted APIs, the realistic budget for a non-reasoning small-model rewrite is about **0.3–0.5 s**: TTFT of about 0.32 s plus 20–40 output tokens at about 280 tok/s, plus network time. That is a back-of-envelope figure from the Artificial Analysis numbers, not a measurement. Sub-100 ms is only plausible with very small hosted models such as nano-class at p95 (per Alhena), or with self-hosted 1–4 B models.
- The Sentry case and the Artificial Analysis reasoning numbers together suggest the most common cause of a multi-second rewrite: **a reasoning/"thinking" model, or one with thinking left on**. A rewrite call should run with thinking disabled or at minimum budget, with a hard timeout and a fallback to the raw query.
- In a support chat that streams an answer over several seconds, about 300 ms of rewrite is a small share. In a non-streaming channel where the user waits for the whole reply (LINE-style push/reply), the rewrite adds directly to total wait time, but it is still small next to generation.

### Gaps
- I found no independent benchmark of rewrite latency across current small models (Flash-Lite 3.x, Haiku 5.5, GPT nano/luna-class). Artificial Analysis showed TTFT only for the deprecated Gemini 2.5 Flash-Lite page I fetched.
- No source reported the rewrite latency for Thai or other non-Latin inputs specifically.

---

## Q2. Which small or cheap models are used for rewriting and classification, and what quality is lost, especially outside English?

### Takeaway
In production write-ups, practitioners use nano or Flash-Lite class hosted models (GPT-4.1-nano, gpt-4o-mini, Gemini Flash/Flash-Lite) or self-hosted Qwen3 4B–30B-A3B, and academic work uses distilled T5. Current official prices for a Haiku or Flash-Lite class call are about $0.10 per million input tokens, so a rewrite costs a small fraction of a cent. On quality, the evidence suggests small models are adequate for English coreference rewriting. For lower-resource languages, gains from rewriting are smaller and the backbone's language skill is the limit. I found no Thai-specific evidence.

### Cited Findings
**Models seen in practice**
- GPT-4.1-nano is the default for the chat-history rewrite layer, and Gemini 2.5 Flash handles catalog-aware rewriting. — [Alhena](https://alhena.ai/blog/query-rewriting-before-retrieval-multi-turn-rag/)
- Self-hosted Qwen3-4B and Qwen3-30B-A3B are raced against an external LLM. — [ElevenLabs](https://elevenlabs.io/blog/engineering-rag)
- gpt-4o-mini appears in rewrite code samples. — [Gabriel Anhaia, DEV](https://dev.to/gabrielanhaia/query-rewriting-before-retrieval-the-cheap-recall-win-most-skip-11g1). An HN commenter (2026-08-26) notes "using GPT-4o-mini for query rewriting" dates an article to 2024, when framework docs recommended it. — [HN comment by cpdomina](https://news.ycombinator.com/item?id=49449141)
- LangChain's legacy `ConversationalRetrievalChain` takes a separate `condense_question_llm`, so the condense step can use a smaller and cooler model (temperature 0.1 in one tutorial) than the answer model. — search summary of tutorials, e.g. [Medium: RAG chatbot powered by LangChain…](https://medium.com/thedeephub/rag-chatbot-powered-by-langchain-openai-google-generative-ai-and-hugging-face-apis-6a9b9d7d59db)
- Azure uses a fine-tuned SLM (more than 1 B parameters) trained for over 50 languages and benchmarked on 19. The published per-language gains (English +23.8, Japanese +19.9, Simplified Chinese +18.0 NDCG) are for rewriting and semantic ranking **combined** compared with hybrid search, so the rewriter's own share is not isolated. — [Microsoft Tech Community (2024-11)](https://techcommunity.microsoft.com/blog/azure-ai-foundry-blog/raising-the-bar-for-rag-excellence-query-rewriting-and-new-semantic-ranker/4302729)

**Official prices, fetched 2026-12-22 (USD per 1M tokens, input / output)**
- Gemini API paid tier, standard: **2.5 Flash-Lite $0.10 / $0.40**, **3.1 Flash-Lite $0.25 / $1.50**, **3.5 Flash-Lite $0.30 / $2.50**, 3 Flash Preview $0.50 / $3.00, 3.6 and 3.8 Flash $0.75 / $3.75 **through 2026-12-31, rising to $1.50 / $7.50 on 2027-01-01**. Batch is about 50% off. Implicit context caching reads cost about 10% of input (for example $0.01 for 2.5 Flash-Lite and $0.025 for 3.1 Flash-Lite). — [Google AI Studio pricing](https://aistudio.google.com/docs/pricing)
- Conflict: a third-party page says Gemini 2.5 Flash-Lite is "being phased out / retiring 16 Oct 2026". The official pricing page still lists it, and Artificial Analysis marks it "deprecated". — [search summary of pricing aggregators, e.g. curlscape](https://curlscape.com/blog/google-gemini-api-pricing-guide-2026) and [Artificial Analysis](https://artificialanalysis.ai/models/gemini-2-5-flash-lite)
- Anthropic: **Claude Haiku 5.5 is $0.10 / $0.50** for prompts up to 100k tokens, with cache hits at $0.01 and batch at $0.05 / $0.25. Haiku 4.5 is $1 / $5. Claude 4.7 and later models use a tokenizer that produces about 30% more tokens for the same text. — [Anthropic pricing docs](https://platform.claude.com/docs/en/about-claude/pricing)
- OpenAI nano/mini prices: only third-party sources were found, and they **conflict**. One says gpt-5-nano is $0.05 / $0.40 with shutdown on 2026-12-11. Others list "gpt-5.6-luna $0.20 / $1.20" or "GPT-6 Luna $0.10 / $0.50". — search summary of [intuitionlabs](https://intuitionlabs.ai/articles/llm-api-pricing-comparison-2025) and [logeshwaran.org (Oct 2026)](https://www.logeshwaran.org/2026/10/ai-api-pricing-comparison.html). Not verified against OpenAI's own page.

**Quality with smaller models and non-English languages**
- mRewriter-R1 (arXiv 2610.04899, agentic RL for multilingual query rewriting): gains are smaller on low-resource languages. "Query rewriting can better expose and organize the information already captured by the backbone model" but cannot make up for weak multilingual skill. Translation helps some low-resource queries but hurts others that only need the wording rewritten. The method substantially helps **3 B** models. — [arXiv 2610.04899](https://arxiv.org/pdf/2610.04899)
- CHIQ (EMNLP 2024): enhancing the conversation history with open-source LLMs before rewriting can beat fine-tuning a small rewriter such as T5. English benchmarks. — [CHIQ, ACL Anthology](https://aclanthology.org/2024.emnlp-main.135.pdf) (search-summary level)
- SELF-multi-RAG (EMNLP Findings 2024): the LLM learns *when* to retrieve and *what* to rewrite, giving about **13% better responses by human annotation** across 3 conversational QA datasets. — [arXiv 2409.15515](https://arxiv.org/abs/2409.15515)
- Thai: existing Thai LLM benchmarks (Thai-H6, ThaiCLI; COLING 2025) cover general and cultural capability, **not rewriting or coreference**. — [ACL Anthology 2025.coling-main.278](https://aclanthology.org/2025.coling-main.278/)

### Inferences
- Cost per rewrite at official prices, assuming about 600 input tokens (instructions plus 3–6 short turns) and about 40 output tokens:
  - Gemini 2.5 Flash-Lite: about **$0.000076**, or about $0.08 per 1,000 turns.
  - Gemini 3.1 Flash-Lite: about **$0.00021**, or about $0.21 per 1,000 turns.
  - Claude Haiku 5.5: about **$0.00008**.
  At these sizes, **money is not the deciding cost; latency, failure modes and per-call rate or budget caps are**. This is arithmetic from the cited prices; the token counts are assumptions.
- Thai is written without spaces, and Thai text often uses more tokens per character than English. Thai also drops subjects and objects ("ราคาเท่าไหร่" with no noun), so the rewrite model must handle it well. I found no source quantifying Thai rewrite quality by model size. A small labeled Thai follow-up set of about 100–200 real turns is the only reliable way to choose between Flash-Lite and Flash or Haiku. This is an inference: Thai pro-drop and tokenization are general background, not taken from a fetched source.

### Gaps
- No benchmark of small hosted models (nano, Flash-Lite, Haiku class) on **non-English conversational query rewriting**, and none at all for Thai.
- A search summary claimed that "fine-tuned models, including the smallest with 780M params, beat gpt-3.5-turbo at retrieval" for conversational query rewriting (QReCC), attributed to a study titled "ChatGPT Versus Modest Large Language Models". The PDF returned 403, so the claim is **unverified**.

---

## Q3. Heuristics for skipping the rewrite: how reliable are they, and is "always rewrite when history exists" simpler or better?

### Takeaway
The most common rule in frameworks is **"no history, no rewrite; history, always rewrite"** (LangChain's `create_history_aware_retriever`). Production teams add cheap pass-through rules (the message already names the entity, there is no retrieval need, the message is long and specific), and they always keep the raw query as a fallback branch. I found **no quantitative data on how reliable pronoun or length or similarity heuristics are**. Practitioners warn that wrongly skipping a truly dependent follow-up retrieves the wrong document entirely.

### Cited Findings
- LangChain `create_history_aware_retriever`: "If there is no `chat_history`, then the `input` is just passed directly to the retriever. If there is `chat_history`, then the prompt and LLM will be used to generate a search query." The branch is `lambda x: not x.get("chat_history", False)`. — [LangChain source (langchain_classic)](https://raw.githubusercontent.com/langchain-ai/langchain/master/libs/langchain/langchain_classic/chains/history_aware_retriever.py)
- Alhena's skip and guard rules:
  - The message already stands alone, or names the product: pass it through.
  - No retrieval is needed ("thanks!"): `needs_retrieval=false`.
  - No chat history: the history layer does not run.
  - "Clean, specific queries can get worse after rewriting."
  - Reject rewrites that are empty, **longer than 30 words**, or echo the instructions, and fall back to the raw message.
  - A topic change resets old constraints.

  — [Alhena](https://alhena.ai/blog/query-rewriting-before-retrieval-multi-turn-rag/)
- Skip for queries that are already long, specific and lexically close to the documents, and for high-QPS paths where about 300 ms is too costly. Gate on query length. — [Gabriel Anhaia, DEV](https://dev.to/gabrielanhaia/query-rewriting-before-retrieval-the-cheap-recall-win-most-skip-11g1)
- Skip the rewrite for "keyword-shaped" questions (a planned fix, not measured). — [noa_al, DEV](https://dev.to/noa_al/i-thought-retrieval-was-slow-sentry-traces-showed-the-bottleneck-was-query-rewrite-20kk)
- Confidence-gated rewriting: the R2Adapter preprint runs the rewriter only when routing confidence is below a threshold. — [arXiv 2609.02894](https://arxiv.org/pdf/2609.02894) (search-summary level)
- Learned gating: SELF-multi-RAG trains the model to decide whether retrieval and rewriting are needed. — [arXiv 2409.15515](https://arxiv.org/abs/2409.15515)
- On the risk of skipping, a commenter on a DEV post notes that rewriting every follow-up adds latency and a chance to invent a constraint, while **skipping the rewrite on a genuinely dependent question retrieves the wrong policy entirely**. They ask whether to use a fixed rule, a classifier threshold, or "rewrite everything and measure cost". Known failure modes are query drift (adding unrequested constraints) and a pronoun bound to the wrong earlier entity. — [Day 43/90: Resolving Conversational Follow-Up Questions in RAG Systems](https://dev.to/rimsha_kanwal/day-4390-resolving-conversational-follow-up-questions-in-rag-systems-1ik3) (search-summary level)
- Older (2019–2023) conversational search research: all reformulation methods beat the raw query on TREC CAsT, and concatenating the full history is a strong but "long and noisy" baseline. — [Vakulenko et al. 2021, comparison of question rewriting methods](https://irlab.science.uva.nl/wp-content/papercite-data/pdf/vakulenko-2021-comparison.pdf); [arXiv 2407.20189](https://arxiv.org/html/2407.20189v1) (search-summary level)

### Inferences
- "Always rewrite when history exists, with thinking off, a strict timeout and a raw-query fallback branch" is the simplest **correct-by-default** policy, and it is the framework default. A heuristic skip saves one call on some turns, but it fails silently on exactly the dependent follow-ups that rewriting exists to fix. For a lean bot the safer cut is a **deterministic pre-filter for no-retrieval turns** (greetings, thanks, stickers, menu taps) plus "no history means no rewrite". Do not try to detect whether a question depends on earlier turns.
- Pronoun-presence heuristics probably transfer poorly to languages with frequent zero anaphora such as Thai or Japanese, where the follow-up often has no pronoun at all. This is unsourced reasoning; no measurement was found.
- An embedding-similarity gate (comparing the current message with the previous turn) had **no source** behind it in this research; treat it as untested.

### Gaps
- No precision or recall numbers for skip heuristics based on pronouns, length or embedding similarity.
- No production A/B test comparing "always rewrite when history exists" with heuristic gating.

---

## Q4. Patterns that cut calls: one merged structured call, rewrite in parallel with raw retrieval, caching, conversation state instead of an LLM

### Takeaway
The leanest well-supported setup is **one small-model structured call** that returns `{needs_retrieval, standalone_query, intent/route}`. It runs before retrieval, with a hard timeout and a fallback to the raw message. **The raw query is also kept as a retrieval branch**, which costs one extra embedding and no LLM call. Rewrite outputs are cached for repeated questions. Racing several models, and separate layers for expansion or HyDE, are optional extras for teams with strict latency targets or catalog search.

### Cited Findings
- **Merged call:** an industrial preprint places the router label inside one schema-constrained output together with rewriting and other decisions, so "routing does not require a separate intent-classification stage". Unclear queries go to a conservative keyword-only path. — [arXiv 2605.27441: A Unified Structured Query Understanding Framework](https://arxiv.org/pdf/2605.27441) (search-summary level)
- A walkthrough defines one Pydantic schema with intent, complexity, a retrieval flag, sources and sub-queries, enforced through `response_format`. — [sotaaz: Why Agentic RAG? Query Routing and Adaptive Retrieval](https://sotaaz.com/post/agentic-rag-part1-en) (search-summary level)
- Contrast: Databricks' RAG cookbook describes a **multi-call** setup (intent, then entity extraction, then rewrite). — [Databricks: Improve RAG chain quality](https://docs.databricks.com/aws/en/generative-ai/tutorials/ai-cookbook/quality-rag-chain) (search-summary level)
- **Raw query as a parallel branch:** "Always keep the raw query as a retrieval branch." It costs one extra embedding. If a layer errors or times out, that branch falls back to the original message. Layers run in parallel, so added latency equals the slowest layer, not the sum. — [Alhena](https://alhena.ai/blog/query-rewriting-before-retrieval-multi-turn-rag/)
- Include the original query in the search set and fuse with **RRF (k=60)**, not a plain union, because the LLM can drift from the user's intent. — [Gabriel Anhaia, DEV](https://dev.to/gabrielanhaia/query-rewriting-before-retrieval-the-cheap-recall-win-most-skip-11g1)
- **Race plus timeout:** send to several models, take the first valid answer, and fall back to the raw message after 1 s. Median RAG latency fell 52%. — [ElevenLabs](https://elevenlabs.io/blog/engineering-rag)
- **Caching:** cache the rewrite output keyed by query, so popular repeated queries skip the LLM call. — [Gabriel Anhaia, DEV](https://dev.to/gabrielanhaia/query-rewriting-before-retrieval-the-cheap-recall-win-most-skip-11g1). In the Sentry case, semantic-cache hits answered in **476–584 ms against about 20 s** on a miss. — [noa_al, DEV](https://dev.to/noa_al/i-thought-retrieval-was-slow-sentry-traces-showed-the-bottleneck-was-query-rewrite-20kk)
- **Provider prompt caching** lowers the price of the repeated instruction prefix of a rewrite prompt:
  - Gemini implicit cache reads cost about 10% of input. — [Google pricing](https://aistudio.google.com/docs/pricing)
  - Claude cache hits cost 0.1× input on Haiku, and the 5-minute cache pays for itself after one read. — [Anthropic pricing](https://platform.claude.com/docs/en/about-claude/pricing)
- **Distillation instead of an LLM at inference:** T5QR is about 6× faster than its LLM teacher. — [arXiv 2310.09716](https://arxiv.org/html/2310.09716v2). DiSCo distills the rewriting ability into a sparse retriever, so no LLM call is needed at query time. — [arXiv 2410.14609](https://arxiv.org/html/2410.14609)
- **Structured conversation state as input:** Alhena's catalog layer gets "learned preferences, category tree, products already seen" as structured inputs. Hard constraints (price, size, stock) become filters, not query text. — [Alhena](https://alhena.ai/blog/query-rewriting-before-retrieval-multi-turn-rag/)
- **Managed option:** Azure includes generative query rewriting at no extra cost with semantic ranker queries. With hybrid first-stage retrieval, the average gain from rewriting is only **+0.5 to +0.9 NDCG@3** (0.0 on one dataset). With text-only retrieval it is **+3.5 to +4.0**. — [Microsoft Tech Community (2024-11)](https://techcommunity.microsoft.com/blog/azure-ai-foundry-blog/raising-the-bar-for-rag-excellence-query-rewriting-and-new-semantic-ranker/4302729)

### Inferences
- When a pipeline already runs an LLM classifier that outputs a `standaloneQuery`, the lean move is to **move that one call before retrieval** and use its output for the first search. Calling it only after a low-confidence search wastes the first search on an unresolved follow-up. The net change in LLM calls is about zero on turns that would have hit the classifier anyway. It adds one call on turns that history-free retrieval would have answered confidently, so those turns are where gating ("no history, no call") and pre-filters matter.
- The Azure numbers suggest that **when hybrid (BM25 plus vector) retrieval with fusion already exists, the marginal recall gain from paraphrase-style rewriting is small**. The value of a conversational rewrite then comes mostly from **resolving references across turns**, which hybrid search cannot do, rather than from vocabulary expansion. A lean design therefore does coreference/standalone rewriting only and skips multi-query and HyDE.
- Running the raw-query search **in parallel with** the rewrite call hides the rewrite latency on turns where the raw query is enough. The cost is one extra embedding per turn, plus fusion or a selection rule (for example, keep whichever result set has stronger evidence).

### Gaps
- No published production A/B test of a merged call (rewrite, classify and route) against separate calls on accuracy.
- No numbers on cache hit rates for rewrite caches in customer-support chat. Follow-ups depend on history, so exact-match caching probably hits less often there than for first-turn FAQ queries (inference).

---

## Q5. Practitioner opinions (Reddit, Hacker News, blogs): is the rewrite step worth its cost, and what would they do for a lean production support bot?

### Takeaway
The practitioners found here broadly treat conversational rewriting as **standard and worth it when history exists**. Their advice is to make it cheap: small model, temperature 0, no reasoning, timeout, raw-query fallback. They also say to **measure** it on a small labeled set rather than assume a gain. Some HN voices are moving toward agentic retrieval, where the model issues its own searches, but that adds LLM calls rather than removing them.

### Cited Findings
- HN, kgeist (2025-11-03): adding "a proper reranker and query rewriting (3 additional phrases to search for)" raised average retrieval from about **65% to over 80%**. The gain is for both changes together. — [HN item 45804215](https://news.ycombinator.com/item?id=45804215)
- HN, kgeist (2025-11-23): lists query rewriting as one pipeline piece and parallelizes the search pipeline to cut wait time. — [HN item 46025285](https://news.ycombinator.com/item?id=46025285)
- HN, isoprophlex (2024-09-20): query rewriting is "pretty standard when doing RAG". — [HN item 41603679](https://news.ycombinator.com/item?id=41603679)
- HN, joefourier (2026-03-27): moved from "a separate query rewriting call" to letting the LLM issue its own searches over several rounds (agentic RAG). — [HN item 47546079](https://news.ycombinator.com/item?id=47546079)
- HN, pamelafox (2025-10-20): points to Azure AI Search's agentic retrieval, which bundles rewriting and parallel search. — [HN item 45648705](https://news.ycombinator.com/item?id=45648705)
- HN, soco (2026-05-13): has not tried rewriting and expects only a small gain over plain vector search for their case. — [HN item 48120167](https://news.ycombinator.com/item?id=48120167)
- Blog advice to measure first: label gold documents for about **200 real queries** and compare recall@10 with and without the rewrite. Shipping an unmeasured rewriter "may add latency with no recall gain." — [Gabriel Anhaia, DEV](https://dev.to/gabrielanhaia/query-rewriting-before-retrieval-the-cheap-recall-win-most-skip-11g1)
- Blog advice on operations: small model, temperature 0, parallel execution where possible, timeouts with fallback to the raw query, and p95 latency tracked per rewriter. — search summary of [Alhena](https://alhena.ai/blog/query-rewriting-before-retrieval-multi-turn-rag/) and [llms.blog](https://www.llms.blog/posts/query-transformation-in-production-rag-architecture-latency-economics-and-retrieval-trade-offs-for-hyde-multi-query-expansion-and-step-back-prompting)
- Anecdote: a LangChain chatbot took 8–12 s per reply, blamed mostly on framework overhead, and was rewritten with raw API calls. This does not isolate the condense step. — [Stackademic: LangChain Made Our AI App Slow](https://blog.stackademic.com/langchain-made-our-ai-app-slow-we-rewrote-without-it-6386b78880d3?gi=645541f1f6f2) (search-summary level)

### Inferences
- The lean production setup most consistent with these sources for a support bot:
  1. Deterministic pre-filters for no-retrieval turns (greetings, thanks, menus, stickers) and exact FAQ hits, with 0 LLM calls.
  2. When history exists, **one** small-model, non-reasoning, structured call that returns `{needs_retrieval, standalone_query, route}`, with temperature 0, a timeout of about 1 s, and a guard on output length.
  3. Retrieve with the standalone query **and** the raw query (an extra embedding only), fused or best-of.
  4. One answer call.

  That is **2 LLM calls on follow-up turns with history and 1 on first turns**. Extra graders, multi-query and HyDE are added only if a measured eval shows a gap.
- Agentic retrieval, where the model searches in a loop, is the opposite of lean. HN interest in it reflects a quality push, not cost-cutting.

### Gaps
- **No Reddit material** (r/RAG, r/LangChain, r/LocalLLaMA, r/MachineLearning) could be fetched, because reddit.com is blocked for this tool's user agent. The coordinator may want to collect these by hand.
- No HN thread specific to *conversational follow-up* rewriting cost was found. The HN comments above are about query rewriting in general.
