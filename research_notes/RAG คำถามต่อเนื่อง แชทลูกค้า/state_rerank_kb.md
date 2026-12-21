# Making retrieval work for follow-up messages: conversation state, history-aware embedding, KB-side fixes (rerankers de-scoped)

Problem in scope: turn 1 = "Phuket", turn 2 = "price?". If only the raw turn-2 text is embedded/BM25-searched, the query carries no entity, matches arbitrary price rows (or nothing above threshold), and the grounded answer model then falls back.

Researched 2026-12-22. Older material is labelled with its date. Search queries used only generic technical terms. Per a scope change from the user, rerankers were dropped; only a short note on them remains (Q5).

---

## Q1. How much does "embed only the last turn" actually hurt, and what does query rewriting recover? (baseline evidence for the problem)

### Takeaway
On IBM's human-built multi-turn RAG benchmark (MTRAG, TACL 2025):
- Retrieval with only the last turn is clearly worse than with a rewritten standalone query, for every retriever tested.
- Even with rewriting, later turns retrieve far worse than first turns: R@5 is 0.89 on turn 1 vs 0.47 on later turns.

The follow-up problem is real, well measured, and only partly solved by rewriting.

### Cited Findings
- **MTRAG benchmark** (IBM, arXiv Jan 2025; TACL 2025): 110 conversations, avg 7.7 turns, four domains, 842 tasks. Retrievers were tested in "Last Turn" vs "Query Rewrite" settings — [arXiv 2501.03468](https://arxiv.org/html/2501.03468v1); [ACL Anthology TACL 2025](https://aclanthology.org/2025.tacl-1.36)
- **MTRAG Table 3 (Recall@5 / Recall@10), last turn → rewrite** — [arXiv 2501.03468](https://arxiv.org/html/2501.03468v1)

  | Retriever | R@5 last turn | R@5 rewrite | R@10 last turn | R@10 rewrite |
  |---|---|---|---|---|
  | BM25 | 0.20 | 0.25 | 0.27 | 0.33 |
  | BGE-base 1.5 (dense) | 0.30 | 0.37 | 0.38 | 0.47 |
  | Elser (learned sparse) | 0.49 | 0.52 | 0.58 | 0.64 |

  The paper says rewriting "consistently outperforms using only the last turn" across all metrics and models.
- **MTRAG Table 4 (Elser + rewrite, R@5) by turn and question type** — [arXiv 2501.03468](https://arxiv.org/html/2501.03468v1)

  | Turn / question type | R@5 |
  |---|---|
  | Turn 1 | 0.89 |
  | Later turns | 0.47 |
  | Standalone | 0.48 |
  | Non-standalone | 0.42 |

  The paper's words: "Retrieval performance is significantly lower for later turns than for the first turn", and non-standalone questions "continue to pose a challenge (though query rewriting helps)".
- **The rewrite model was Mixtral 8x7B Instruct**, called "only a reference implementation". The authors say larger models, few-shot prompts or fine-tuning could do better — [arXiv 2501.03468](https://arxiv.org/html/2501.03468v1)
- **MTRAG-UN** (2026, companion benchmark): targets UNanswerable, UNderspecified and NONstandalone questions. Its retrieval table again shows rewrite > last turn; for BM25, R@5 is 0.29 (last turn) vs 0.36 (rewrite), and R@10 is 0.38 vs 0.47 — [arXiv 2602.23184](https://arxiv.org/html/2602.23184v1)
- **Rewriting is the long-standing strong baseline (TREC CAsT, 2019–2021).** HQE (query-history expansion) was the top automatic system at TREC CAsT 2019. Its neural successor NTR improves on it by 18% NDCG@3. Vakulenko et al. re-evaluated rewriting methods under one shared pipeline on CAsT 2019/2020 — [arXiv 2101.07382](https://arxiv.org/abs/2101.07382)

### Inferences
- "price?" after "Phuket" is the textbook non-standalone later-turn case, the hardest bucket in MTRAG.
- Any fix that runs only after retrieval cannot recover rows that retrieval never surfaced. This covers the grounded answer prompt, the classifier, and any fallback text. The fix has to change **what is searched**: the query, the filter, or the indexed rows.
- Rewriting with even a mid-size open model helps but does not close the gap (later-turn R@5 stays far below turn 1). Combining rewriting with state/filters (Q2) and self-contained rows (Q4) is the realistic target.

### Gaps
- No MTRAG-style numbers for **Thai** or for short customer-service FAQ/schedule KBs.
- MTRAG's generation table could not be cleanly mapped to its retrieval settings in the fetched text, so it is not quoted.

---

## Q2. Conversation state / active-entity tracking: fill or filter the query with the current entity

### Takeaway
Keeping an explicit "active entity" (current route, destination, product) in session state is the dialogue-state-tracking (DST) approach. The entity can then be:
- injected into the search text,
- used as a metadata pre-filter, or
- used as a soft boost.

LLM-era DST research shows slot extraction is accurate and cheap. Metadata-filter research shows sizeable retrieval gains when the filter is right. The main risks are stale slots after a topic switch and over-strict filters that return nothing. I found no public evaluation of this pattern on customer-support follow-ups.

### Cited Findings
- **DST = slot filling over history.** A zero-shot slot-filling paper for industry conversational assistants frames DST as estimating the user's evolving goal, i.e. extracting slot-value pairs from the conversation history. It fine-tunes an LLM and reports **6.9% relative F1 over the best baseline with 57% lower latency** (2024) — [arXiv 2406.08848](https://arxiv.org/abs/2406.08848)
- **Free-text dialogue-state summaries** written by an LLM, instead of fixed slots, **significantly outperform traditional slot-filling DST models** on MultiWOZ (2025) — [arXiv 2503.08857](https://arxiv.org/html/2503.08857v1)
- **Validated state updates.** ReacTOD (2026) passes every state update through a symbolic validator that checks schema conformance and coreference consistency. This is the closest research analogue to a constrained "current entity" slot — [arXiv 2605.19077](https://arxiv.org/html/2605.19077v1)
- **Retrieval-guided slot extraction.** GEM (2026) uses retrieved examples to guide slot-value extraction and lists RAG among approaches to structured DST — [arXiv 2605.04449](https://arxiv.org/pdf/2605.04449)
- **LLM-extracted metadata as a pre-retrieval filter (Multi-Meta-RAG, 2024).**
  - A helper LLM extracts filter fields (source, date) from the query and applies them as a **database filter before vector search**. The system then retrieves 20 chunks and reranks them.
  - Extraction takes about **0.7 s per query**.
  - An alphaXiv summary reports gains of **up to 29.36%** on MultiHop-RAG. The same figure is given for retrieval and generation, so it needs checking against the paper.
  - The authors say the filters are specific to questions of a particular domain and format.
  - [arXiv 2406.13213](https://arxiv.org/abs/2406.13213); [alphaXiv overview](https://www.alphaxiv.org/overview/2406.13213)
- **Filter extraction without an LLM call.** "Probe, Don't Prompt" (2026) replaces the GPT-3.5 filter extractor with a hidden-state probe that needs no API call, is deterministic, and uses a fixed vocabulary — [arXiv 2607.03929](https://arxiv.org/pdf/2607.03929)
- **Practitioner guidance (secondary).**
  - Extracting entities from the query and filtering on chunk metadata is a standard routing step. Span NER such as GLiNER is a non-LLM option.
  - Failure modes:
    - **Post-filtering** drops results after ranking.
    - **Overly strict filters** leave zero candidates. Pre-filter instead, and log how many chunks survive the filter.
  - Trusted fields come from the server-side session, not the prompt.
  - [ai-tldr: Metadata filtering in RAG](https://ai-tldr.dev/learn/rag/retrieval-and-reranking/metadata-filtering-in-rag/)
- **Common open-source implementation pattern.**
  - Condense the follow-up into a standalone question before retrieval.
  - Fall back to the raw question on error.
  - Store "the query actually used for retrieval" in metadata so failures can be debugged.
  - [GitHub PR "Use session history in RAG queries"](https://github.com/Otmanesabiri/RAG-Automation-Agent/pull/37)
- **Cheap follow-up detection** (blog, ~2024). A turn is flagged as a follow-up if embedding similarity to the previous turn is > 0.25 or a rule-based detector fires — [Medium RAG series part 3](https://medium.com/@swetha.voora01/retrieval-augmented-generation-rag-series-part3-344d89cb7b8e)
- **Research direction (2026).** "Parametric Session States" compiles session history into a reusable state that reconstructs "what to search for" without replaying history tokens — [arXiv 2610.33047](https://arxiv.org/pdf/2610.33047)

### Inferences
- **What state solves:** "price?", "what time?", "return trip?" right after an entity was named.
  - If the entity is captured once (from the turn that named it, or from the entity key of the row that answered it), every later attribute-only turn can be searched as "entity + attribute". There is no LLM call per turn.
  - An LLM rewrite pays one generation call on every ambiguous turn.
- **What state does NOT solve:**
  1. Topic switches. A stale slot then filters out the right rows, so the slot needs replacement/expiry rules: a newly named entity always wins, and the slot expires after N turns or on a long gap.
  2. Follow-ups whose missing piece is not an entity, e.g. comparisons ("cheaper than the other one?").
  3. Missing or contradictory KB rows. A filter only narrows the candidates.
- **Prefer a soft boost (or "filter, then fall back to unfiltered if zero hits") over a hard filter** when the slot was inferred rather than stated in this turn.
- **Costs:**
  - A filterable entity/topic field on every KB row.
  - A per-conversation session store.
  - Slot update rules.
  - Logging of the effective query/filter.
  - If the extraction uses an LLM, about one extra call per turn (~0.7 s in Multi-Meta-RAG).

### Gaps
- No Reddit/HN threads surfaced in the searches, so practitioner-forum consensus on "entity memory vs rewriting" is not cited.
- No head-to-head study of slot-based filtering vs LLM rewriting on customer-support follow-ups. No Thai DST evaluation was found.

---

## Q3. History-aware embedding: embed the current message together with recent user turns (no LLM rewrite)

### Takeaway
Concatenating recent turns with the current message before retrieval is an old, simple baseline (ORConvQA, 2020). Practitioners use it as a no-LLM alternative to rewriting. Its known weakness is **topic drift**: the concatenated vector gets pulled toward the old topic when the user switches. Evidence from TREC CAsT suggests concatenated history worked better with **sparse/BM25** than with dense retrieval in at least one system. Learned conversational encoders (ConvDR-style, RCEM) close the gap but need training.

### Cited Findings
- **ORConvQA (2020)** models history by **concatenating the last *w* history turns** with the current question for the retriever. A bounded window worked better than using all turns — [arXiv 2005.11364](https://arxiv.org/pdf/2005.11364)
- **A TREC CAsT 2022 run** found its **best system used the concatenated contextual history as queries for BM25**, i.e. concatenation worked well with sparse rather than dense retrieval in that system — [TREC 2022 HEATWAVE notebook](https://trec.nist.gov/pubs/trec31/papers/HEATWAVE.C.pdf)
- **Contextualized query embeddings** (Lin et al., 2021) fold conversation history directly into the dense query representation. This comes from a search summary only; the paper itself was not located or fetched.
- **Few-shot conversational dense retrieval** (ConvDR, 2021): a learned conversational query encoder for dense retrieval. The fetched search result gave only the title. My understanding that it trains a history-conditioned query embedding to imitate the rewritten query's embedding is not verified from the paper — [arXiv 2105.04166](https://arxiv.org/pdf/2105.04166)
- **RCEM** (2026 preprint) distills LLM rewriting into the embedding space, so a conversational embedding matches the rewritten standalone query without generating text. It searches an existing index without rebuilding it and reports **up to 20% improvement under distribution shift** on TREC CAsT. Treat these as preprint numbers — [arXiv 2606.01697](https://arxiv.org/pdf/2606.01697)
- **Dense retrievers prefer natural-language queries.** A multi-query rewriting paper notes that dense retrieval works better with natural-language queries, which argues against raw concatenated fragments for dense search (2024) — [arXiv 2406.18960](https://arxiv.org/html/2406.18960v1)
- **Practitioner patterns (OpenAI community forum, 2023).**
  - "Rolling context": embed the **last ~3 user questions** together. If the user stays on one topic, retrieval returns roughly the same context — [OpenAI forum: context-aware follow-up](https://community.openai.com/t/context-aware-context-for-follow-up-question/280666)
  - Others embed the whole recent Q/A sequence — [OpenAI forum: QnA from multiple replies](https://community.openai.com/t/vector-database-qna-answering-based-on-info-from-multiple-replies/379068.md)
  - A reported failure: a long conversation on one topic, then a question on a different topic, and the concatenated embedding stays pulled toward the old topic — [OpenAI forum: follow-ups with retrieval](https://community.openai.com/t/asking-follow-up-questions-with-retrieval/322397); [OpenAI forum: "how much does the second option cost"](https://community.openai.com/t/maintain-context-in-case-of-rag-semantic-search-when-user-query-referes-back-to-the-previous-conversation-for-example-how-much-does-the-second-option-cost/922313)
- **Error accumulation (2026).** A multi-turn RAG paper reports that small retrieval errors accumulate across turns and degrade grounding over a conversation — [arXiv 2603.10524](https://arxiv.org/pdf/2603.10524)

### Inferences
- **For "Phuket" → "price?", concatenation of user turns only works well.** "Phuket price" carries both the entity and the attribute, with no LLM call. This is the cheapest fix after deterministic slot carry-over.
  - Cost: one embedding per turn (the same count as now), only with a longer input.
  - Include **user turns only** (not assistant prose) and only the last 1–2. Shorter windows limit drift. Assistant text would add many off-target tokens.
- **Prefer "current + previous user turn" for BM25 and the dense query together**, or run two searches (raw and concatenated) and fuse them with RRF.
  - Fusion keeps the raw query's precision when the user changed topic, and adds the history query's recall when they did not.
  - It costs one more embedding per follow-up turn.
- **Guard against drift.** Only concatenate when the current turn looks like a follow-up: short, no entity of its own, an attribute-only word ("price", "time", "how many hours"), or a pronoun/ellipsis.
  - If the current turn names its own entity, search it raw.
  - This mirrors the slot-override rule in Q2.
- **Thresholds need re-measuring for longer inputs.** A cosine threshold calibrated on single short questions (e.g. a "confident" gate) is not automatically valid for concatenated queries, because the similarity distribution shifts with query length and content.
- **What it does NOT solve:**
  - Entity references that lie further back than the window.
  - Topic switches that the follow-up detector misses.
  - KB rows that are not self-contained (Q4).

### Gaps
- No direct published head-to-head of "concatenate last user turn + dense embedding" vs "LLM rewrite" on the same dense model was found. The CAsT evidence is per-system, and the best direct comparison candidates (arXiv 2101.07382, 2606.01697) were not fetched in full.
- No evidence was found on how multilingual embedding models (incl. Thai) behave with concatenated short turns.
- The Towards Data Science article "From amnesia to awareness: giving retrieval-only chatbots memory" looked directly relevant but returned HTTP 403 — [link](https://towardsdatascience.com/from-amnesia-to-awareness-giving-retrieval-only-chatbots-memory/)

---

## Q4. KB-side fixes: self-contained rows, contextual retrieval, and avoiding duplicate/conflicting rows

### Takeaway
KB fixes make the **row** match better once the query names the entity. They do **not** add the missing entity to a bare "price?" query.
- Anthropic's Contextual Retrieval (prepending document context to each chunk) cut top-20 retrieval failures by 35–67%. For hand-written FAQ/schedule rows, the same effect comes free by writing each row self-contained, with the entity and attribute in the text and in a metadata field.
- Conflicting or near-duplicate rows cause either wrong answers (models adopt wrong context in more than 60% of ClashEval cases) or, in guarded pipelines, refusals. So **deduplicating and scoping rows by entity** directly reduces fallbacks.

### Cited Findings
- **Contextual Retrieval** (Anthropic, 19 Sept 2024). Metric: top-20 retrieval failure rate (1 − recall@20) — [Anthropic, Contextual Retrieval](https://www.anthropic.com/news/contextual-retrieval)

  | Setup | Failure rate | Reduction |
  |---|---|---|
  | Baseline | 5.7% | — |
  | Contextual embeddings | 3.7% | 35% |
  | + Contextual BM25 | 2.9% | 49% |
  | + Reranking (top-150 → top-20) | 1.9% | 67% |

  - Context of **50–100 tokens** per chunk, generated by Claude 3 Haiku.
  - One-time cost of **$1.02 per million document tokens**, with prompt caching (latency more than 2× lower, cost up to 90% lower).
  - Top-K 20 was best among 5/10/20.
  - Domains: code, fiction, ArXiv and science papers.
  - Contextualization improved every embedding model tested.
  - Generic summaries, HyDE and summary indexing gave little gain.
  - For KBs under ~200k tokens, Anthropic suggests putting the whole KB in the prompt instead of using RAG.
- **Independent replication** (datapizza, blog). Contextual retrieval beat the baseline in almost every scenario, but **Recall@5 gains were modest: about +2.8 points (dense) and +2.2 points (hybrid)** — via [AI Engineer Insights write-up](https://aiengineerinsights.com/blog/contextual-retrieval-rag/) (secondary)
- **Critique.** The headline figures are averages across domains, gains are smaller at top-5/top-10, and they measure retrieval rather than end-to-end answers — [Almond AI / Medium](https://medium.com/almond-ai/responding-to-anthropics-contextual-retrieval-for-rag-apps-why-context-is-not-all-you-need-af503985aa55)
- **Contextual retrieval vs late chunking** (2025). Contextual retrieval preserves coherence better but costs more compute — [arXiv 2504.19754](https://arxiv.org/pdf/2504.19754v1.pdf)
- **Chunking reproduction** (2026). The best chunking is task-dependent; simple structure-based chunking wins for in-corpus retrieval — [arXiv 2602.16974](https://arxiv.org/pdf/2602.16974)
- **Self-contained rows for tables/FAQs (practitioner sources).**
  - Each row becomes its own chunk, serialized with its column headers (key-value) so it reads alone.
  - Lookups go to row-level chunks. When many rows of a table match (e.g. ~0.6 of the table), the question is treated as table-level synthesis.
  - [Towards Data Science: row-level chunks](https://towardsdatascience.com/retrieve-one-row-from-a-table-not-the-whole-table-row-level-chunks-for-rag); [HackerNoon: chunking structured data](https://hackernoon.com/chunking-strategies-for-structured-data-in-rag-systems)
- **Large tables:** add parent summary chunks that point to child rows — [Towards AI](https://pub.towardsai.net/chunking-tabular-data-rag-and-search-systems-655ab0d6def0)
- **Q&A tables:** naive text chunking can separate a question from its answer and cause retrieval mismatches. Keep each Q&A row as one chunk (abstract-level evidence) — [JETC paper](https://jetc.sdu.edu.kz/index.php/jetc/article/download/115/99/660)
- **ClashEval** (NeurIPS 2024 D&B). On 1,200+ questions in six domains, six top models including GPT-4o **adopted incorrect retrieved content over their own correct prior in over 60% of cases**. Adoption is lower when the error is blatant and higher when the model's prior confidence is low — [arXiv 2404.10198](https://www.arxiv.org/abs/2404.10198)
- **Sufficient Context** (Joren et al., Google; arXiv Nov 2024, v3 Apr 2025).
  - Large models answer well with sufficient context but **often answer wrongly instead of abstaining** when context is insufficient.
  - Small models hallucinate or abstain even when context is sufficient.
  - Guided abstention improves the fraction of correct answers among responses by **2–10%**.
  - The arXiv page lists no venue; a search summary said ICLR 2025, which I did not verify.
  - [arXiv 2411.06037](https://arxiv.org/abs/2411.06037)
- **"Distracted" vs "unanswerable" states.** Retrieved sets that mix relevant and conflicting evidence form a distinct failure state ("distracted") from missing evidence; the paper screens for it before generation (Findings EMNLP 2026) — [ACL Anthology](https://aclanthology.org/2026.findings-emnlp.2356.pdf)

### Inferences
- **For schedule/route KBs, write one row per (entity, direction/variant), and state the entity in the row text.** For example "Bangkok → Phuket, fare …, departs …", not "fare …" under a heading.
  - Store the entity in a metadata field too. One field then serves three fixes: slot filtering (Q2), conflict scoping (only rows with the same entity can "conflict"), and "contextual retrieval for free".
- **Near-duplicate rows with legitimately different numbers** (outbound vs return, adult vs child) look like contradictions to a numeric/polarity conflict check. They then end in a handoff. Give each its own entity/variant key, or merge them into one row that lists both values.
- **Why the KB fix alone does not cover the problem query:**
  - Self-contained rows make "Phuket price" hit exactly.
  - "price?" alone still matches every price row about equally, so the query needs Q2/Q3.
  - In that case the retrieved set is many same-attribute rows for different entities, which is precisely the "distracted"/conflicting set that leads to refusal or a wrong pick.
- **Costs:**
  - Contextual retrieval: an LLM call per chunk at index time (about $1/M tokens with caching), plus re-contextualizing on every edit.
  - Self-contained authoring: editorial work only, with zero runtime cost.

### Gaps
- No study quantifying how often duplicate FAQ rows cause refusals in production support bots.
- No contextual-retrieval evaluation on customer-support FAQ or Thai corpora.
- The original datapizza replication post was not fetched (secondary figures only).

---

## Q5. (De-scoped) Rerankers: brief note only

### Takeaway
A reranker re-scores candidates for the query it receives. A bare "price?" gives it no entity to prefer, so rerankers do not fix context-free follow-ups. They also cannot recover rows that never entered the candidate pool. Per the user's scope change, no further reranker research was done.

### Cited Findings
- An off-the-shelf cross-encoder (ms-marco-MiniLM-L-6-v2) **lowered Hit@1 from 0.701 to 0.633** on conversational queries (LoCoMo). The authors call conversational queries out-of-distribution for web-trained rerankers. The setting is memory retrieval, not KB retrieval (2026) — [arXiv 2606.04194](https://arxiv.org/pdf/2606.04194)
- A SemEval-2026 conversational-RAG system put a **query rewriter before** hybrid retrieval and a bge-reranker-v2-m3 reranker. Fine-tuning the reranker gave only marginal gains, and larger rerank pools hurt — [arXiv 2605.12028](https://arxiv.org/pdf/2605.12028)

### Inferences
- If a reranker is ever added, it should score the **rewritten or slot-filled query**, not the raw follow-up.

### Gaps
- Latency, cost and Thai support of rerankers were not pursued further (de-scoped).

---

## Q6. Should the grounded answer model be allowed to answer from previous assistant turns?

### Takeaway
Hallucination-snowballing research shows LLMs over-commit to their own earlier outputs and favour consistency over factuality. Treating previous assistant text as evidence therefore lets a single error spread. The safer pattern:
- use history to **decide what the question is about** (Q2/Q3);
- **re-fetch the source rows** behind the previous answer (e.g. by stored evidence IDs) instead of citing earlier assistant prose.

No authoritative practitioner guidance either way was found for customer-support RAG.

### Cited Findings
- **Hallucination snowballing** (Zhang et al., arXiv May 2023; ICML 2024). An LM "over-commits to early mistakes, leading to more mistakes that it otherwise would not make".
  - GPT-3.5/GPT-4 commit to Yes/No in the first token **over 95% of the time**, then stay consistent with it.
  - The models often recognise the wrong claim when shown it alone, so the authors conclude they **prioritise consistency over factuality**.
  - Backtracking is rare.
  - [arXiv 2305.13534](https://arxiv.org/abs/2305.13534v1); [ICML 2024 slides](https://icml.cc/media/icml-2024/Slides/34536.pdf)
- **Vision-language models (2024)** show the same snowballing: performance drops significantly when the context contains a relevant hallucination — [arXiv 2407.00569](https://web3.arxiv.org/pdf/2407.00569)
- **Wrong in-context content is adopted over correct prior knowledge in more than 60% of cases** (ClashEval) — [arXiv 2404.10198](https://www.arxiv.org/abs/2404.10198)

### Inferences
- **What answering from history fixes:** "repeat that?" or "how much was it again?" when the previous reply was grounded. It costs nothing at retrieval time.
- **The risk:** a partial, outdated or hallucinated earlier reply becomes "evidence", and the model tends to stay consistent with it. Prices are the worst case.
- **Bounded alternative:** store the evidence IDs of each grounded reply. On a detected follow-up whose entity is unchanged, add those rows to the candidate set, or answer from them. This needs no embedding and no LLM call, and the answer is still grounded in KB rows rather than in assistant prose.

### Gaps
- No practitioner or vendor source was found that directly discusses or measures letting the generator cite prior assistant turns as evidence.
- No data on what share of customer follow-ups are answerable from the previous reply alone.
