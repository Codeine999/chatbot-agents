# Routing, retrieval-confidence gating and answer/clarify/handoff decisions in RAG support chatbots, focused on context-less follow-up messages

Research date: 2026-12-22. Older material is labelled with its date. Vendor numbers are vendor-reported and use each vendor's own definition of "resolution".

**Scope.** The case studied: turn 1 names a topic (e.g. a destination), turn 2 is only "price?". The raw follow-up is embedded and retrieves the wrong documents, sometimes above the similarity threshold. The grounded answer model then falls back.

For each design the notes ask two questions: does the gate or grader **see chat history**, and does it run **before retrieval**? Rerankers are out of scope.

## Q1. What do CRAG, Self-RAG, Adaptive-RAG and "retrieval evaluator" designs do, what does the evaluator see, and what do they report?

### Takeaway
All three academic designs were built and measured on **single-turn, self-contained** questions. None of their evaluators or classifiers sees chat history.
- **CRAG** grades (question, document) pairs after retrieval.
- **Adaptive-RAG** classifies the query alone before retrieval.
- **Self-RAG** trains the generator to decide when to retrieve.

On a bare "price?" none of them can recover the missing subject. They need a rewrite/condense step in front of them.

### Cited Findings
**CRAG, Corrective RAG (arXiv 2401.15884, Jan 2024)**
- The retrieval evaluator is a fine-tuned **T5-large (~0.77B)**, much smaller than the generator. Positives are PopQA gold passages; negatives are retrieved passages that look similar to the query but are irrelevant. Scores run from −1 to 1. — [CRAG paper](https://arxiv.org/html/2401.15884)
- **Evaluator input:** one (question, document) pair at a time, about 10 documents per question. The paper does not mention chat history. — [CRAG paper](https://arxiv.org/html/2401.15884)
- **Three actions:** **Correct** if at least one doc scores above the upper threshold; **Incorrect** if all docs score below the lower threshold, which discards them and triggers web search; **Ambiguous** otherwise, which uses both. — [CRAG paper](https://arxiv.org/html/2401.15884)
- **The thresholds are set empirically per dataset and vary widely:** PopQA (0.59, −0.99); PubHealth and Arc-Challenge (0.5, −0.91); Biography (0.95, −0.91). — [CRAG paper](https://arxiv.org/html/2401.15884)
- **The correction step is a query rewrite, done only after retrieval fails.** GPT-3.5-Turbo with few-shot examples rewrites the question into at most 3 keywords for Google Search (top 5 results, Wikipedia preferred). The rewrite sees only the question, not a conversation. — [CRAG paper](https://arxiv.org/html/2401.15884)
- **Decompose-then-recompose:** docs are split into strips; the top 5 strips scoring above −0.5 are kept. — [CRAG paper](https://arxiv.org/html/2401.15884)
- **Results:**
  - LLaMA2-7b: RAG → CRAG went 50.5 → 54.9 on PopQA, 48.9 → 59.5 on PubHealth and 43.4 → 53.7 on Arc-Challenge.
  - SelfRAG-LLaMA2-7b: Self-RAG → Self-CRAG went 54.9 → 61.8 on PopQA and 81.2 → 86.2 on Biography (FactScore); Arc-Challenge was flat (67.3 → 67.2).
  — [CRAG paper](https://arxiv.org/html/2401.15884)
- **The small trained evaluator beat a prompted LLM grader** on retrieval assessment (PopQA):
  - T5 evaluator: **84.3**
  - ChatGPT: **58.0**
  - ChatGPT with chain-of-thought: **62.4**
  - ChatGPT few-shot: **64.7**
  — [CRAG paper](https://arxiv.org/html/2401.15884)
- **Stated limitation:** "fine-tuning an external retrieval evaluator is inevitable". — [CRAG paper](https://arxiv.org/html/2401.15884)

**Adaptive-RAG (arXiv 2403.14403, NAACL 2024)**
- A **T5-Large (770M)** classifier sits **before retrieval** and labels each query:
  - **A** = no retrieval
  - **B** = single-step retrieval
  - **C** = multi-step retrieval
  — [Adaptive-RAG paper](https://arxiv.org/html/2403.14403)
- **The classifier input is the query q only.** Conversation history is not mentioned. — [Adaptive-RAG paper](https://arxiv.org/html/2403.14403)
- **Labels are generated automatically** from which strategy answered correctly, with ties going to the simpler one. Training used 400 queries × 6 datasets. — [Adaptive-RAG paper](https://arxiv.org/html/2403.14403)
- **Classifier accuracy is low:** 54.52% overall; class A 30.52%, B 66.28%, C 65.45%. It often confuses C with B and A with B. — [Adaptive-RAG paper](https://arxiv.org/html/2403.14403)
- **Even a weak pre-retrieval router saves compute.** With GPT-3.5:

  | Method | Accuracy | Time vs single-step |
  |---|---|---|
  | Single-step | 45.27 | 1.00× |
  | Multi-step | 49.70 | 3.33× |
  | Adaptive-RAG | 48.97 | **1.46×** |

  — [Adaptive-RAG paper](https://arxiv.org/html/2403.14403)

**Self-RAG (arXiv 2310.11511, Oct 2023)**
- A single LM (7B/13B) is trained to "adaptively retrieve passages on-demand" and to critique both the retrieved passages and its own output with "reflection tokens". The abstract gives no numbers. — [Self-RAG abstract](https://arxiv.org/abs/2310.11511)
- **Self-RAG as a baseline in CRAG:** on LLaMA2-hf-7b it scored 29.0 on PopQA vs 49.0 for Self-CRAG. — [CRAG paper](https://arxiv.org/html/2401.15884)

### Inferences
- **For a follow-up like "price?", a CRAG-style evaluator scores (\"price?\", doc) pairs.** Every price document is "relevant to price?", so the evaluator would likely say **Correct** for the wrong destination's price. The grader cannot detect the error because it never sees turn 1.
- **The same blindness applies to Adaptive-RAG's query-only classifier.** Retrieve-then-grade (ordering b) does not fix context-less follow-ups unless the question is first made standalone.
- CRAG's own correction is also a rewrite, but it is done **after** failing, on the question alone. Its per-dataset thresholds (upper 0.5–0.95) show that even a trained relevance score needs thresholds tuned per corpus.

### Gaps
- I did not verify the names and semantics of the Self-RAG reflection tokens from a fetched source.
- I found no 2025–2026 follow-up to CRAG or Adaptive-RAG evaluated on multi-turn customer-support data.

## Q2. How does gating on retrieval confidence (cosine thresholds or LLM relevance grading) behave on context-less follow-ups, and what do practitioners recommend instead?

### Takeaway
A cosine score measures how similar the **text of the query** is to a chunk. It does not measure whether the chunk answers the **conversation's** question.

For an underspecified follow-up ("price?", "what are its features?") the raw embedding matches generic chunks of that type, sometimes strongly. Practitioners and forum answers converge on the same fix: **rewrite the follow-up into a standalone question using chat history before embedding**. Cosine is then kept as a noise floor, not as the switch that decides whether context resolution is needed.

### Cited Findings
- **Raw follow-ups can't be embedded correctly.** A LlamaIndex community user asking "what are its features?" found that embedding the raw follow-up doesn't retrieve the right chunks because the subject is in an earlier turn. A reply says that without an LLM rephrasing the question it is "nearly impossible". — [LlamaIndex community thread](https://community.llamaindex.ai/hi-guys-rrxWHb5xVD2w)
- **Rewriting is the usual fix.** An OpenAI developer-forum thread reports that a standalone rewrite of the question from the chat history "works really well". The same thread warns that constantly pulling in past turns can hurt when the user changes topic. — [OpenAI community: strategies for long RAG conversations](https://community.openai.com/t/strategies-for-long-rag-conversations/730833); [OpenAI community: GPT forgets previous messages after RAG](https://community.openai.com/t/gpt-forgets-previous-messages-after-knowledge-retrieval-rag/665776)
- **Rewriting has its own failure mode.** Rewriting every message can garble short inputs like "hi" or "ok", and deciding which turns are follow-ups is hard. Some commenters suggest letting an agent decide when to call the retriever. — [LlamaIndex community thread](https://community.llamaindex.ai/hi-guys-rrxWHb5xVD2w)
- **"The meaning lives in the conversation history, and the history never reaches the index."** Failure patterns listed:
  - unresolved references
  - dropped constraints (e.g. a budget stated two turns earlier)
  - stale context carried into a new topic

  The vendor claims over 60% of follow-ups in production shopping chats contain a pronoun, implied subject or constraint (no methodology given; vendor blog dated Apr 2026, updated Oct/Nov 2026). — [Alhena AI: Query rewriting before retrieval](https://alhena.ai/blog/query-rewriting-before-retrieval-multi-turn-rag/)
- **Raw cosine floors are model-specific and need calibration** on your own negative queries. Some embedding models crowd vectors into a shared direction (anisotropy), so unrelated texts score high; one post reports an unrelated pair at 0.718. These are practitioner posts, not benchmarks. — [DEV: "Cosine similarity lies… embeddings all cluster at 0.85"](https://dev.to/gabrielanhaia/cosine-similarity-lies-heres-what-to-use-when-your-embeddings-all-cluster-at-085-3dfe); [DEV: Why cosine similarity fails in RAG](https://dev.to/mossforge/why-cosine-similarity-fails-in-rag-and-what-to-use-instead-pb5)
- **Suggested calibration:** build a noise floor from random chunk pairs in your own corpus, then set the real threshold with labelled relevant/irrelevant queries. — [DEV: cosine cluster at 0.85](https://dev.to/gabrielanhaia/cosine-similarity-lies-heres-what-to-use-when-your-embeddings-all-cluster-at-085-3dfe)
- **LangGraph's LLM relevance grader sees only `messages[0]` and the retrieved context.** That is the first question and the tool output, not the latest turn with history. A "no" grade triggers `rewrite_question`, which also reads `messages[0]`. — [LangGraph agentic RAG tutorial](https://docs.langchain.com/oss/python/langgraph/agentic-rag)
- **Retrieval-side causes from the literature:**
  - "Seven Failure Points" (2024) lists "missed top-ranked documents" (the answer exists but doesn't rank high enough).
  - Splitting a subject and its facts across chunks also loses the subject.
  — [Seven Failure Points of RAG (arXiv 2401.05856)](https://arxiv.org/pdf/2401.05856)
- **RL-optimized domain chatbots paper (2024):** if the relevant context was fetched for the previous query, it is already in the LLM's context, so re-retrieval on the follow-up may be unnecessary. — [RL for optimizing RAG for domain chatbots (arXiv 2401.06800)](https://arxiv.org/pdf/2401.06800)
- **Production systems put the answerability gate after generation, and the gate sees history:**
  - DoorDash's layer-2 LLM evaluator sees the response, KB articles **and conversation history**. — [ZenML summary of DoorDash blog](https://www.zenml.io/llmops-database/rag-based-dasher-support-automation-with-llm-guardrails-and-quality-monitoring.md)
  - Intercom Fin validates the answer against the original query and approved sources. — [Intercom: The Fin AI Engine](https://www.intercom.com/help/en/articles/9929230-the-fin-ai-engine)

### Inferences
**The exact failure chain for the scoped case:**
1. Turn 2 "price?" is embedded raw.
2. The nearest chunks are generic price or fare rows for any topic.
3. One of them can clear a fixed gate (e.g. 0.75) because "price" dominates the short query.
4. The gate declares the turn "confident", so any downstream classifier or rewriter that runs only on low-confidence turns is **skipped**.
5. The grounded answer model sees the conversation and/or a question that doesn't match the evidence (wrong destination). It correctly refuses ("not directly answered"), and the turn falls back.

The high score is caused by the underspecification, so raising or lowering the threshold does not fix it:
- raising it sends more turns to the low-confidence path
- lowering it lets more wrong documents through

**What the sources support:** make the query standalone **before** embedding, and let a step that sees history make the final answer / clarify / handoff decision.

A related low-cost option: when the previous turn already retrieved the destination's documents, carry them forward. This is per the RL-chatbot paper's observation, but I found no production write-up of it.

### Gaps
- I found no study that quantifies how often context-less follow-ups clear a fixed cosine threshold on the wrong document. The evidence is forum reports, vendor claims and the mechanism.
- I found no Reddit threads; searches returned blogs and forums. Forum evidence here is from the LlamaIndex and OpenAI community sites.

## Q3. Where do intent classifiers, semantic routers and query rewriters usually sit (before or after retrieval), and do they see chat history?

### Takeaway
In conversational RAG the canonical first step is **"contextualize the question with chat history, then retrieve"**. This is LangChain's `create_history_aware_retriever`, DoorDash's "condense the conversation" and Intercom's "refine".

Intent routers (semantic-router, Adaptive-RAG, Azure AI Search routing) also sit **before retrieval**. Quality graders sit **after**. A classifier that runs only after retrieval looks weak is not the order used in any reference design found.

### Cited Findings
- **LangChain `create_history_aware_retriever`:**
  - With chat history, an LLM plus prompt generates a search query from the history and the latest input, and **that** query is passed to the retriever.
  - With no history, the input goes straight to the retriever.
  - The standard tutorial prompt asks the model to reformulate the follow-up as a standalone question "without answering it", using a `MessagesPlaceholder("chat_history")` slot.
  - Its output then feeds `create_retrieval_chain`.
  — [LangChain API reference: create_history_aware_retriever](https://python.langchain.com/v0.2/api_reference/langchain/chains/langchain.chains.history_aware_retriever.create_history_aware_retriever.html); [LangChain tutorial: Add chat history](https://python.langchain.com/docs/use_cases/question_answering/chat_history); [LangChain classic reference](https://reference.langchain.com/python/langchain-classic/chains/history_aware_retriever/create_history_aware_retriever)
- **A community check:** run the chain without updating `chat_history` and the follow-up answer "becomes generic or fails". — [DEV: How a history-aware retriever works](https://dev.to/guilhermecxe/how-a-history-aware-retriever-works-5e07)
- **LangGraph agentic RAG (current docs):**
  1. `generate_query_or_respond` sees the full message list and either answers directly or emits a retriever tool call. The tool-call query is written by the LLM with history in view.
  2. `retrieve`
  3. `grade_documents` (binary yes/no; sees `messages[0]` + context only)
  4. "no" → `rewrite_question` → loop. No loop cap is shown.
  — [LangGraph agentic RAG tutorial](https://docs.langchain.com/oss/python/langgraph/agentic-rag)
- **Semantic router:** embeds the query and compares it to example utterances per route; described as intent classification before retrieval. Threshold choice and no-match handling are open challenges. — [Medium: Mastering RAG chatbots, semantic router](https://medium.com/@talon8080/mastering-rag-chabots-semantic-router-user-intents-ef3dea01afbc); [Medium: Adding semantic routing for intent handling](https://medium.com/@shriyansnaik/enhancing-your-rag-pipeline-adding-semantic-routing-for-intent-handling-d95272123460)
- **Semantic Router in support bots:** used to classify chat queries in customer support; suits a fixed set of known intents. — [GitHub gist](https://gist.github.com/mkbctrl/a35764e99fe0c8e8c00b2358f55cd7fa)
- **Microsoft ISE (Aug 2024)** built a banking-chatbot router on Azure AI Search. They argue LLM-based routing gets less accurate and more costly as the number of routes grows. — [Microsoft ISE: Semantic routing using Azure AI Search](https://devblogs.microsoft.com/ise/semantic-routing-using-azure-ai-search/)
- **Embedding-based routing can't guarantee correct routes;** query variations are hard to predict. — [Towards Data Science: Routing in RAG-driven applications](https://towardsdatascience.com/routing-in-rag-driven-applications-a685460a7220)
- **Intercom Fin "Refine query"** runs before retrieval. It screens the message (confidential, irrelevant, malicious, data-harvesting, Custom Answer needed) and rewrites it for search. — [Intercom: The Fin AI Engine](https://www.intercom.com/help/en/articles/9929230-the-fin-ai-engine); [fin.ai AI engine](https://www.fin.ai/ai-engine)
- **Alhena (vendor, 2026)** puts rewriting before retrieval using the **last 6 turns**, and keeps the raw message as a fallback retrieval branch. — [Alhena AI blog](https://alhena.ai/blog/query-rewriting-before-retrieval-multi-turn-rag/)

### Inferences
**Three orderings compared on the scoped case:**
- **(a) Rewrite/condense with history before retrieval.** The only ordering in which the "price?" turn is embedded as "price of destination X". It is the default in LangChain's conversational RAG, DoorDash and Intercom.
- **(b) Retrieve, then grade.** Graders in CRAG and the LangGraph tutorial do not see the current turn's history, so they cannot tell "price of X" from "price of Y".
- **(c) The model decides** (LangGraph tool call). It works for follow-ups because the LLM writes the search query with history in view. In effect it is (a) merged into the answer model's first call.

**A hybrid where the classifier/rewriter runs only when retrieval confidence is low inherits the weakness of (b).** Context resolution is skipped exactly when the wrong document scores high.

### Gaps
- I did not fetch LlamaIndex `RouterQueryEngine` or `CondenseQuestionChatEngine` docs. LlamaIndex's condense-question chat engine is the analogous pattern but is unverified here.
- I found no NVIDIA, AWS or Google customer-service reference architecture with explicit stage order (NVIDIA ChatQA, arXiv 2401.10225, appeared in search but was not read).

## Q4. How do production support bots structure decision steps, handoff and clarifying questions? Published architectures and numbers?

### Takeaway
The published production pipelines share one shape:
1. **condense/rewrite the conversation into a self-contained issue**
2. → retrieve
3. → generate
4. → **validate the answer** (seeing the query, evidence and, at DoorDash, history)
5. → on failure, **retry, ask the customer to clarify, or hand off**

Handoff is triggered by post-generation checks, not by a pre-retrieval similarity threshold. All numbers are vendor- or company-reported.

### Cited Findings
**Intercom Fin**
- Phases:
  - **Refine** (screen + rewrite).
  - **Generate** (retrieval with the proprietary `fin-cx-retrieval` model + relevance scoring, then the generator).
  - **Validate** (compare the answer to the original query; check grounding in approved sources).
  — [Intercom: The Fin AI Engine](https://www.intercom.com/help/en/articles/9929230-the-fin-ai-engine); [fin.ai AI engine](https://www.fin.ai/ai-engine)
- **Two low-confidence outcomes:**
  - Validation fails → Fin says it cannot answer and **escalates** to a human.
  - Output below "certainty thresholds" → Fin **asks the customer to clarify**.
  — [Intercom: The Fin AI Engine](https://www.intercom.com/help/en/articles/9929230-the-fin-ai-engine)
- **OpenAI's customer story** describes six stages (vector search, custom chunking, custom re-rankers, refine, generate, validate), each powered by specialised LLMs; the architecture is on its third major iteration. — [OpenAI: Intercom](https://openai.com/index/intercom)
- **Handoff:** the human gets the conversation, customer details and a summary of what Fin tried. — [Intercom Fin](https://intercom.com/fin)
- **Resolution rates (vendor):**

  | Figure | Source |
  |---|---|
  | 51% average at the Fin 2 launch | [Intercom: Meet Fin 2 keynote](https://www.intercom.com/blog/videos/meet-fin-2-ai-agent-keynote/) |
  | 67% average in a later post | [Intercom blog](https://www.intercom.com/blog/wp-json/wp/v2/posts/31871) |
  | 76% across conversations Fin is involved in | [Intercom enterprise](https://www.intercom.com/enterprise?lang=ar) |
  | up to 86% (best case) | [Claude case study: Intercom](https://claude.com/customers/intercom) |
  | 50–70% common in typical deployments | [WorkOS interview](https://workos.com/blog/intercom-skeptics-to-believers-ai) |

**DoorDash Dasher support (company blog, ~Sept 2024; primary page returned 403, details from the ZenML summary)**
- Pipeline order:
  1. **"Condensing the entire conversation to identify the core problem through summarization"**.
  2. Retrieve similar resolved cases and KB articles.
  3. Generate with articles + conversation + summary.
  4. **Guardrail layer 1:** sliding-window similarity between the response and article segments.
  5. **Guardrail layer 2:** if flagged, an LLM evaluator checks grounding using the response, KB articles and **conversation history**.
  6. On failure: "retry generation or default to human agent support".
  — [ZenML summary of DoorDash](https://www.zenml.io/llmops-database/rag-based-dasher-support-automation-with-llm-guardrails-and-quality-monitoring.md)
- **Reported impact:** hallucinations down 90%, severe compliance issues down 99% (no baselines). Latency from sub-second to tens of seconds. — [ZenML summary](https://www.zenml.io/llmops-database/rag-based-dasher-support-automation-with-llm-guardrails-and-quality-monitoring.md); [DoorDash careers blog](https://careersatdoordash.com/?p=12568)
- **LLM Judge dimensions** include "coherence to context" and "relevance to the Dasher's request". — [ZenML summary](https://www.zenml.io/llmops-database/rag-based-dasher-support-automation-with-llm-guardrails-and-quality-monitoring.md)
- **2026:** an LLM-based multi-turn conversation simulator plus an evaluation flywheel. — [InfoQ, Mar 2026](https://infoq.com/news/2026/03/doordash-llm-chatbot-simulator/)

**LinkedIn customer-service RAG (arXiv 2404.17723, SIGIR 2024)**
- About 6 months in production; median per-issue resolution time **−28.6%**. — [LinkedIn paper](https://arxiv.org/html/2404.17723v1)
- **Secondary summaries add:** median 7h → 5h, mean 40h → 15h, P90 87h → 47h, MRR +77.6%. — [ZenML summary](https://www.zenml.io/llmops-database/knowledge-graph-enhanced-rag-for-customer-service-question-answering); [alphaxiv overview](https://alphaxiv.org/overview/2404.17723v2)

**Klarna (OpenAI-powered assistant, Feb 2024)**
- 2.3M conversations, two-thirds of chats, the work of 700 FTE agents, CSAT "on par" with humans. — [Entrepreneur](https://www.entrepreneur.com/business-news/klarna-says-its-ai-assistant-does-the-work-of-700-people/470405)
- **2025:** the CEO reversed the hiring freeze to add human staff, with reports citing a decline in service quality. Klarna says the AI is "scaling up". — [Entrepreneur](https://www.entrepreneur.com/business-news/klarna-ceo-reverses-course-by-hiring-more-humans-not-ai/); [tech.co](https://tech.co/news/klarna-reverses-ai-overhaul)

### Inferences
- Both production pipelines with a published stage order resolve conversation context **first**. Both put the "can we answer?" decision **after generation**, in a step that sees the answer and evidence (and, at DoorDash, history).
- Intercom's split (low certainty → clarify; failed validation → escalate) is a ready-made policy for the answer / clarify / handoff choice.
- **A "clarify" option is a safety net, not a substitute for rewriting.** For "price?" after a destination was named, the destination is already in the history. Asking "which destination?" would be a failure of context resolution, not a legitimate clarification.

### Gaps
- I found no published architecture details for Zendesk AI agents, Salesforce Agentforce, Shopify or Ada.
- I found no published handoff rate for any vendor.
- The DoorDash primary page could not be fetched (403).
- LinkedIn's query-side parsing steps were not verified from the full text.

## Q5. Is combining query rewrite and classification in one LLM call a known pattern? Pros and cons?

### Takeaway
Standalone-question rewriting from history is a well-established pre-retrieval pattern (LangChain, DoorDash, Intercom, SemEval-2026 multi-turn RAG systems). Putting routing flags into the **same** structured output exists in vendor practice. I found **no published evaluation** of combined vs separate calls.

### Cited Findings
- **Rewriting measurably helps multi-turn retrieval.** These numbers are cited by a vendor blog; the original papers were not read:
  - ConvGQR (2023): QReCC MRR 10.2 → 42.0, above human rewrites at 38.4.
  - Ma et al. (2023): AmbigNQ hit rate 76.4% → 82.2%.
  - Azure AI Search: about +4 NDCG@3 (vendor).
  - **Kotte (2026):** prompt-only rewriting +5.1% nDCG@10 on TREC-COVID but **−9.0% on FiQA**.
  — [Alhena AI blog](https://alhena.ai/blog/query-rewriting-before-retrieval-multi-turn-rag/)
- **Alhena's production template (vendor, 2026):**
  - Last 6 turns, small model, temperature 0, JSON output, 0.3 s timeout.
  - GPT-4.1-nano under 100 ms p95; total rewrite overhead about 100–300 ms.
  - **The same JSON outputs `topic_changed` and `needs_retrieval` flags alongside the rewritten queries.**
  - The raw message is kept as a fallback branch.
  — [Alhena AI blog](https://alhena.ai/blog/query-rewriting-before-retrieval-multi-turn-rag/)
- **SemEval-2026 Task 8 (multi-turn RAG):** one system's rewrite prompt says to use earlier turns ONLY to resolve references, ellipsis and ambiguity, and to output exactly one query. Another asks to preserve the original intent and interrogative form. It was not established which of the two papers each prompt comes from. — [uva-irlab-conv, SemEval-2026](https://arxiv.org/pdf/2606.11945); [Sifei, SemEval-2026](https://arxiv.org/pdf/2606.28352)
- **IBM's LLM Intrinsics:** a LoRA query-rewrite adapter that "decontextualizes" the last user utterance into a standalone equivalent for RAG. — [IBM LLM Intrinsics (arXiv 2504.11704)](https://arxiv.org/pdf/2504.11704)
- **Rewriting adds an LLM call per request.** One LangGraph tutorial keeps both a rewritten query and an intent field in state. — [DEV: Query rewriting, better retrieval or more LLM calls?](https://dev.to/rimsha_kanwal/day-3890-query-rewriting-in-rag-better-retrieval-or-just-more-llm-calls-12a6); [DEV: conversational RAG with LangGraph](https://dev.to/jayakrishna_chadalawada/building-a-conversational-rag-document-assistant-with-langchain-langgraph-gemini-and-chromadb--25mm)
- **Intercom's "refine" phase both screens or classifies and rewrites,** as one conceptual phase before retrieval; whether it is one call is not stated. — [Intercom: The Fin AI Engine](https://www.intercom.com/help/en/articles/9929230-the-fin-ai-engine)
- **A patent describes separate components:** query classification and query rewriting, each receiving the query. — [USPTO 12632446](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/12632446)
- **Skipping the rewrite on trivial turns:** forum users report that rewriting "hi"/"ok" garbles them and that detecting follow-ups is hard. — [LlamaIndex community thread](https://community.llamaindex.ai/hi-guys-rrxWHb5xVD2w)
- **LangChain's history-aware retriever skips the LLM when there is no chat history.** — [LangChain API reference](https://python.langchain.com/v0.2/api_reference/langchain/chains/langchain.chains.history_aware_retriever.create_history_aware_retriever.html)

### Inferences
- **Pros of one combined pre-retrieval call** returning `{standalone_query, flags}`:
  - one round-trip instead of two
  - routing is decided on the disambiguated query
  - history is sent once
- **Cons:**
  - rewrite and classify errors are coupled
  - prompt rules can bleed together
  - "is this answerable from our KB?" cannot be decided before retrieval, so that part belongs after retrieval or generation
- **Lean pattern consistent with the sources:**
  1. No history, or a trivial/phatic message → skip the rewrite (0 LLM).
  2. Otherwise one small call rewrites with the last few turns. Optional flags: topic_changed, needs_retrieval.
  3. Retrieve on the standalone query, keeping the raw query as a fallback branch to limit rewrite drift (the Kotte −9% result).
  4. The answer step (or a validator) decides answer / clarify / handoff.
- **Cost:** about one extra small LLM call on follow-up turns only. In a design that already spends a classifier call plus a re-search on low-confidence turns, moving the rewrite before retrieval can be roughly cost-neutral. This is my synthesis, not a measured result.

### Gaps
- I found no A/B or offline evaluation of combined rewrite+classify vs separate calls.
- I found no published heuristic for detecting "this message needs rewriting" beyond "chat history exists" (LangChain) and an LLM flag (Alhena).

## Q6 (objective). Comparing the three orderings on context-less follow-ups: (a) rewrite/route before retrieval, (b) retrieve, grade, then correct, (c) no classifier, the answer model decides

### Takeaway
For follow-ups the deciding property is whether **the step that writes the search query sees chat history**.
- **(a)** does by construction.
- **(c)** does when the answer model writes the tool query with the conversation in view.
- **(b)** does not in any reference design found: CRAG and the LangGraph grader see only (question, document).

Production support bots use (a) plus a post-generation validator.

### Cited Findings

| Ordering | Representative sources | Does the query-writer / gate see history? | Runs before retrieval? | Reported results / costs |
|---|---|---|---|---|
| **(a) Rewrite/condense first** | LangChain `create_history_aware_retriever`; DoorDash "condense the entire conversation"; Intercom "refine"; Alhena (last 6 turns) | Yes | Yes | DoorDash −90% hallucinations (with guardrails); Alhena +100–300 ms; ConvGQR QReCC MRR 10.2 → 42.0 |
| **(a′) Intent router only** | Adaptive-RAG; semantic-router | No (query only) | Yes | Adaptive-RAG classifier 54.5% accurate, still 1.46× vs 3.33× time |
| **(b) Retrieve, grade, correct** | CRAG; LangGraph `grade_documents` → `rewrite_question` | No (CRAG: question+doc; LangGraph: `messages[0]` + context) | No (after) | CRAG +4.4 to +10.6 points with LLaMA2-7b; evaluator 84.3 vs ChatGPT 58–64.7 |
| **(c) Model decides** | LangGraph `generate_query_or_respond`; Self-RAG | Yes (full message list) in LangGraph | The LLM call precedes retrieval | No numbers fetched |
| **Post-generation validation** (paired with (a)) | Intercom "validate"; DoorDash two-tier guardrail | DoorDash: yes; Intercom: original query + sources | After generation | Intercom: fail → escalate, low certainty → clarify; DoorDash: fail → retry or human |

Row sources:
- (a): [LangChain](https://python.langchain.com/v0.2/api_reference/langchain/chains/langchain.chains.history_aware_retriever.create_history_aware_retriever.html); [DoorDash via ZenML](https://www.zenml.io/llmops-database/rag-based-dasher-support-automation-with-llm-guardrails-and-quality-monitoring.md); [Intercom](https://www.intercom.com/help/en/articles/9929230-the-fin-ai-engine); [Alhena](https://alhena.ai/blog/query-rewriting-before-retrieval-multi-turn-rag/)
- (a′): [Adaptive-RAG](https://arxiv.org/html/2403.14403); [semantic router](https://medium.com/@talon8080/mastering-rag-chabots-semantic-router-user-intents-ef3dea01afbc)
- (b): [CRAG](https://arxiv.org/html/2401.15884); [LangGraph](https://docs.langchain.com/oss/python/langgraph/agentic-rag)
- (c): [LangGraph](https://docs.langchain.com/oss/python/langgraph/agentic-rag); [Self-RAG](https://arxiv.org/abs/2310.11511)
- Post-generation validation: [Intercom](https://www.intercom.com/help/en/articles/9929230-the-fin-ai-engine); [DoorDash via ZenML](https://www.zenml.io/llmops-database/rag-based-dasher-support-automation-with-llm-guardrails-and-quality-monitoring.md)

### Inferences
**"Embed the raw message → cosine gate → rewrite/classify only when the gate fails" is a variant of (b) with a history-blind gate.**
- On "price?" after a destination, a wrong-destination price row can clear the gate.
- The history-aware rewriter is then skipped.
- The grounded answer model, which does see the conversation, rejects the mismatched evidence and falls back.

The evidence points to moving the history-aware rewrite **before** the first embedding, at least for turns that have history and are not phatic. After that:
- cosine stays a candidate noise floor
- the answer model's "directly answered + valid evidence" check (or a light validator) makes the answer / clarify / handoff decision

### Gaps
- I found no head-to-head study of these orderings on multi-turn customer-support data that reports fallback or handoff rates.
- I found no published per-turn LLM call counts or latency budgets from Intercom, Zendesk, Salesforce or Ada.
