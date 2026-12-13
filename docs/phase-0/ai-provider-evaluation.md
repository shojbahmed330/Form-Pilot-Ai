# FormPilot AI — AI Provider Evaluation

**Status:** Evaluation framework; provider selection Unresolved (U-02)
**Version:** 1.0
**Last updated:** 2026-12-12
**Implementation state:** No provider integration exists. No provider is selected.

---

## 1. Purpose

Compare providers for two jobs:

1. **Document extraction:** turn Bengali/English identity and supporting documents into structured values with source references.
2. **External field mapping/drafting:** map extracted/customer data to fields that already exist on an external application site and suggest values for human review.

The comparison is a decision aid, not a benchmark. No provider has been tested on FormPilot's documents.

## 2. Hard requirements

- Server-side API only; keys never in browser code.
- Structured/JSON output with strict schema validation.
- Document/image understanding (PDF, JPEG, PNG; scanned pages).
- Bengali and English text handling.
- DPA available; no training on customer content by default.
- Retention and region controls suitable for identity documents.
- Per-request cost visibility and rate limits.
- Provider-neutral adapter so switching is possible.

## 3. Evaluation criteria and weights

| Criterion | Weight | What “good” looks like |
|---|---:|---|
| Bengali + English extraction quality | 25% | High field accuracy on synthetic ID/address/employment documents |
| Document understanding | 20% | Multi-page PDFs, scans, tables, handwriting tolerance |
| Structured output reliability | 15% | Valid JSON/schema adherence, low repair rate |
| Privacy and retention | 20% | No training, ZDR/retention controls, DPA, deletion |
| Regions and residency | 10% | Processing/storage in acceptable region; EU/UK options |
| Cost and rate limits | 5% | Predictable per-page cost; sufficient throughput |
| Reliability and operations | 5% | Uptime, status transparency, SDK support, retry behavior |

Weights are proposed and require approval.

## 4. Provider comparison (current public terms)

Ratings are **qualitative** and must be verified in a proof of concept. “Unknown” means no evidence for FormPilot's use case.

| Provider | Bengali/English extraction | Document understanding | Structured output | Privacy/retention | Regions/DPA | Cost/limits | Reliability | Verdict |
|---|---|---|---|---|---|---|---|---|
| **OpenAI API** | Unknown; strong general multilingual claims need testing | Multi-modal document inputs; test scans/tables | Strong JSON/schema tooling; verify repair rate | API data not used for training by default; abuse logs up to 30 days; Zero Data Retention/Modified Abuse Monitoring require approval | Data residency options; DPA available; verify region eligibility | Published token pricing; rate tiers | Mature; status page | **Shortlist for PoC** |
| **Anthropic API** | Unknown; test Bengali documents | Strong long-document reasoning; verify scanned PDFs | Tool/JSON output; verify strict schema | Commercial terms: no training on Customer Content; DPA incorporated; retention details in DPA | Regions/supported countries policy; DPA; verify residency | Published token pricing; rate tiers | Mature; status page | **Shortlist for PoC** |
| **Google Gemini API / Vertex AI** | Unknown; test Bengali OCR/extraction | Strong multi-modal/document capabilities; verify | Structured output supported; verify schema strictness | Paid services: no training on prompts/responses; limited-period abuse logs; DPA for paid services; data may be stored transiently in various countries | Region availability; EU/UK requires paid services for API clients; verify data residency | Competitive token pricing; quotas | Mature; status page | **Shortlist for PoC** |
| **Azure OpenAI / Foundry Models** | Same underlying models as OpenAI; test Bengali | Same model family; Azure document pipelines | Strong; verify | Prompts/completions not used to train; not available to OpenAI; abuse monitoring; modified abuse monitoring changes after Nov 2026 | Customer-specified geography; DataZone/Global deployment caveats; Microsoft DPA | Azure pricing; provisioned throughput options | Enterprise operations | **Shortlist for PoC** |
| **AWS Bedrock** | Model-dependent; test selected models | Model-dependent; test | Model-dependent | AWS states model providers have no access to prompts/completions; abuse detection; DPA | Region-specific; VPC/PrivateLink options | AWS pricing; quotas | Mature | **Conditional shortlist** |

### 4.1 Evidence notes

- **OpenAI:** API data is not used for training by default; abuse-monitoring logs are retained up to 30 days; Zero Data Retention and Modified Abuse Monitoring require approval and have endpoint limitations. Enterprise privacy page states no training by default, encryption, SOC 2. Sources: <https://platform.openai.com/docs/guides/your-data>, <https://openai.com/enterprise-privacy/> (accessed 2026-12-12).
- **Anthropic:** Commercial Terms state Anthropic may not train models on Customer Content and incorporate the DPA. Retention specifics must be confirmed in the DPA and privacy center. Sources: <https://www.anthropic.com/legal/commercial-terms>, <https://www.anthropic.com/legal/data-processing-addendum> (accessed 2026-12-12).
- **Google:** Paid Gemini API services do not use prompts/responses to improve products and process under the DPA; prompts/responses are logged for a limited period for abuse prevention and may be stored transiently in any country where Google or agents maintain facilities. EU/UK API clients must use paid services. Source: <https://ai.google.dev/gemini-api/terms> (effective 2026-03-23; accessed 2026-12-12).
- **Azure:** Prompts/completions are not available to other customers or OpenAI, not used to train foundation models, and are processed in the customer-specified geography unless Global/DataZone deployment is used. Abuse monitoring may retain data; modified abuse monitoring availability is changing for models released after 2026-11-01. Source: <https://learn.microsoft.com/en-us/azure/ai-foundry/responsible-ai/openai/data-privacy> (updated 2026-06-05; accessed 2026-12-12).
- **AWS Bedrock:** AWS states model providers do not have access to Bedrock logs or customer prompts/completions; abuse detection and region behavior must be reviewed. Sources: <https://docs.aws.amazon.com/bedrock/latest/userguide/data-protection.html>, <https://docs.aws.amazon.com/bedrock/latest/userguide/data-retention.html> (accessed 2026-12-12).

**Important:** Public terms change. Legal must verify the executed DPA, subprocessor list, retention schedule, region, and training commitments for the selected account and model.

## 5. Bengali-specific evaluation

No public benchmark substitutes for testing on FormPilot's document types. The PoC must include:

- Bengali names, addresses, dates, and transliteration variants.
- Mixed Bengali/English documents.
- Scanned/low-quality images, rotated pages, stamps, and handwriting.
- Government-style IDs, utility bills, employment letters, academic transcripts.
- Field-level precision/recall and character error rate for Bengali text.
- Hallucination rate for absent fields.
- Source-locator accuracy (page/box) for human review.

## 6. Privacy and security evaluation

For each provider, verify:

1. No training on customer content; contractual commitment, not just marketing.
2. Retention: default abuse logs, ZDR/retention controls, deletion SLA.
3. Region: storage and processing location; subprocessors.
4. DPA and SCCs/transfer mechanism.
5. Access controls, encryption, incident notification.
6. Data deletion on request and at contract termination.
7. Whether document/file APIs persist uploads and for how long.
8. Whether human review of flagged content occurs.
9. Audit logs available to FormPilot.
10. Cost controls, quotas, and abuse-rate limits.

## 7. Proposed proof of concept

**Status: Proposed; not started.**

- Use synthetic documents only; no real customer data.
- Two providers from the shortlist, same prompt/schema, same 100-document fixture set.
- Measure field accuracy, schema validity, Bengali CER, source-locator accuracy, latency, cost/page.
- Run prompt-injection tests: instructions embedded in documents, hidden text, fake system messages.
- Verify retention/region behavior in the provider console.
- Produce a decision memo with evidence; do not select on vibes or marketing.

## 8. Recommendation

**No provider selected.** The evidence is insufficient for a final choice. The shortlist for a controlled PoC is:

1. Azure OpenAI / Foundry (strong regional/enterprise controls).
2. Google Gemini/Vertex AI (competitive document handling; verify residency).
3. Anthropic (strong document reasoning; verify retention/region).
4. OpenAI direct (strong tooling; ZDR approval dependent).
5. AWS Bedrock (if AWS is the hosting baseline).

Selection must wait for the PoC, legal review, and a cost model. **U-02 remains open.**

## 9. Decision record fields

When selected, record: provider, model, region, DPA version, retention mode, subprocessors, cost cap, fallback model, evaluation results, approver, date.

## 10. No implementation claim

No SDK, API key, prompt, extraction pipeline, or benchmark exists. This document is an evaluation framework only.
