# Search Storage Policy (Brave Search API)

- **Status:** Active
- **Scope:** Any code path that calls the Brave Search API, including discovery queries and candidate URL extraction.
- **Last reviewed:** 2026-12-03
- **Owner:** Engineering
- **Source terms:** [Brave Search API Terms of Use](https://api-dashboard.search.brave.com/app/documentation/general/terms-of-service) (last updated 2026-09-01)

> This document is an internal engineering policy, not legal advice. Provisions outside the
> standard self-serve terms require written approval from Brave and legal review.

## 1. Summary of the applicable restrictions

The current Brave Search API Terms of Use restrict how Search Results may be used:

| Rule                              | Practical meaning for this project                                                                                                                              |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No storage beyond transient use   | Do not persist raw Brave responses, result titles, snippets, rankings, or result sets in PostgreSQL, Redis, logs, or analytics.                                 |
| No database of Search Results     | A time series of results, a RAG/vector index, or a growing result archive is prohibited on self-serve plans.                                                    |
| No resale or redistribution       | Do not expose raw Brave results through an API, export, or dataset.                                                                                             |
| No model training or benchmarking | Do not use Search Results to create, evaluate, train, fine-tune, or benchmark AI models.                                                                        |
| No rate-limit circumvention       | Respect documented limits; do not create additional accounts or keys to bypass them.                                                                            |
| Attribution                       | If results are displayed, show conspicuous `POWERED BY BRAVE` attribution with Brave's logo. Display attribution may also be a condition of promotional credit. |
| Deletion on termination           | Delete any stored Search Results when the agreement ends.                                                                                                       |

Brave's help center states that retaining any and all data received through the Search API is
prohibited, and that storage rights require a custom/enterprise plan. See
[Brave Search API help](https://api-dashboard.search.brave.com/documentation/resources/help-feedback).

## 2. Our compliance posture

1. **Brave calls are transient.** The Brave provider must treat responses as in-memory data used
   for a single discovery run. Nothing from the raw response is written to PostgreSQL, Redis, or
   durable logs.
2. **Raw search results are not cached.** Redis is not used to cache Brave result payloads. This
   is an explicit gate: caching raw results requires a documented compliance audit and, where
   applicable, a Brave storage agreement first.
3. **Only the minimum derived facts are retained.** The discovery pipeline may persist a lead's
   public business identity and the public URL/domain that was independently inspected. It must
   not retain Brave titles, snippets, rankings, query histories, or the result list itself.
4. **Snippets are parsed and discarded.** Snippet text is used only long enough to extract
   candidate Facebook page URLs and website domains. The snippet itself is never persisted or
   re-used for model training.
5. **No AI training.** Brave-derived text is never used to train, fine-tune, benchmark, or
   evaluate models. AI enrichment operates on business data collected from the business's own
   public pages, not on Brave result corpora.
6. **Attribution.** Brave results are used for internal lead discovery and are not rendered as a
   public search experience. If a UI or report ever displays Brave-sourced results, add
   `POWERED BY BRAVE` attribution with the logo per Brave's usage guidelines.
7. **Rate limiting and backoff.** The provider honors API rate limits with bounded retries and
   exponential backoff. Multiple accounts or keys are never used to increase throughput.

## 3. Data flow and retention

| Stage                | Data handled                                      | Allowed to persist?              | Retention                                      |
| -------------------- | ------------------------------------------------- | -------------------------------- | ---------------------------------------------- |
| Brave API response   | Raw JSON (titles, URLs, snippets, rankings)       | No                               | In-memory only for the request lifecycle       |
| Query construction   | Category, location, keywords                      | Query parameters only            | Not persisted as a result corpus               |
| Candidate extraction | Facebook page URL, website domain                 | Yes (as a lead source reference) | Life of the lead record                        |
| Page inspection      | Business data from the business's own public page | Yes                              | Per lead retention policy                      |
| Logs / metrics       | Counts, latency, error codes                      | Yes                              | No result content, snippets, or query payloads |

## 4. Required engineering controls

- Never `await prisma.*.create` / Redis `set` on a raw Brave response object.
- Never log a Brave response body, including in error paths. Log status codes and error codes
  only.
- Keep candidate extraction pure: parse URLs from snippets, return a summary, and let the caller
  inspect the target page.
- Treat query strings as operational parameters, not as a retained dataset of results.
- Add a test or review checklist item whenever a new cache is introduced around a search
  provider.

## 5. Prohibited practices

- Caching raw Brave results in Redis, PostgreSQL, files, or object storage.
- Building a historical rank tracker or a growing result database from Brave responses.
- Storing snippets or titles for later AI training, evaluation, or prompt context.
- Exposing raw Brave results to customers, partners, or third-party services.
- Circumventing rate limits, quotas, or usage limits.
- Using Brave results to build a competing search index or replace the API.

## 6. Open items

- If the product later needs durable result storage, obtain a custom Brave plan or written
  storage rights and update this document before implementing caching.
- Confirm attribution placement with product/design before any Brave-sourced result is displayed.
- Re-review this policy whenever Brave updates its terms or the discovery pipeline changes how
  search responses are handled.

## 7. References

- [Brave Search API Terms of Use](https://api-dashboard.search.brave.com/app/documentation/general/terms-of-service)
- [Brave Search API help and feedback](https://api-dashboard.search.brave.com/documentation/resources/help-feedback)
- [Brave: Zero Data Retention for enterprise customers](https://brave.com/blog/search-api-zero-data-retention/)
