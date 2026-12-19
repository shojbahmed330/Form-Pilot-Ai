# Azure Free Plan & Region Assessment (Bangladesh Latency)

**Status:** Read-only assessment completed 2026-12-20. **No Azure resources were created, upgraded, or purchased.** This is an engineering/cost-risk assessment, not a Microsoft contract or billing guarantee.

## 1. Owner constraints confirmed

- Existing **Azure Free** subscription only; no upgrade to Pay-as-you-go and no paid resources/subscriptions.
- Region candidates: **Southeast Asia (Singapore)** primary; **Central India (Pune)** and **South India (Chennai)** alternatives.
- Do not assume free credits cover all services; if a required service cannot run within the free allowance, use a local-development alternative or report the limitation.

## 2. Critical Free-plan limitation

Microsoft's official Azure free account documentation (`https://azure.microsoft.com/en-us/pricing/purchase-options/azure-account` and `https://azure.microsoft.com/en-us/pricing/offers/ms-azr-0017g`, viewed 2026-12-20) states:

- An Azure free account includes a $200 credit for the first 30 days and 12-month free monthly amounts for eligible new customers.
- **Within 30 days of signup, or when the credit is exhausted, the account must upgrade to Pay-as-you-go pricing to continue receiving free services; otherwise the account and services are disabled.**
- Usage beyond monthly free grants is billed at Pay-as-you-go rates after upgrade.

**Conclusion:** the full hybrid production stack cannot run indefinitely on the Free plan alone without an upgrade/payment decision. Therefore **no production deployment should be attempted under the current Free-plan-only constraint**. Use the local development stack for now.

## 3. Free allowances vs. required services (official sources, viewed 2026-12-20)

| Service | Free allowance found | Risk / limitation |
|---|---|---|
| Azure Container Apps (Consumption) | Always-free monthly grant: 180,000 vCPU-seconds, 360,000 GiB-seconds, 2M requests per subscription (`azure.microsoft.com/pricing/details/container-apps`, Microsoft Learn billing doc). | Overage is billable; Log Analytics ingestion, VNet/private endpoints, and other dependencies may add charges. Browser/ClamAV workers consume vCPU/GiB allowance. |
| Azure Blob Storage | 5 GB LRS hot block + 20,000 reads + 10,000 writes/month for **12 months** (new customers). | Not permanently free; storage/operations beyond free amount or after 12 months are billable. |
| Azure Container Registry | 1 Standard registry + 100 GB + 10 webhooks for **12 months**. | Basic/Standard registry is otherwise billed daily (public price snapshots ~$5/mo Basic, ~$20/mo Standard); not permanently free. |
| Azure Service Bus | **12 months** free Standard base unit: 750 hours + 13M operations. | Not permanently free; after 12 months Standard base charge applies; Basic tier operations are paid (~$0.05/million). |
| Azure Key Vault | 10,000 transactions/month for **12 months** (RSA 2048 secrets/keys). | Not permanently free after 12 months; overages billable. |
| ClamAV | No managed free ClamAV service identified. | Must run as a container consuming Container Apps compute or self-hosted VM/container; no free guarantee. |
| Azure Monitor / Log Analytics | Not confirmed as permanently free for this workload. | Ingestion/retention can be billable; must be budgeted/limited before deployment. |

**Engineering decision:** keep local development as the free alternative:
- Local Node API + local worker processes/containers,
- Local Supabase PostgreSQL/Auth/Storage (`supabase start`),
- Local ClamAV binary/container,
- Local durable Postgres job state (`automation_jobs` RPCs),
- Local Playwright browser worker with synthetic sites,
- Document storage provider defaults to `supabase`/local storage; Azure Blob adapter can be exercised with mocked/local test endpoints.

Do not provision paid resources or upgrade the subscription without explicit owner approval.

## 4. Region availability check

Public availability evidence (no authenticated Azure subscription access used):
- Microsoft Azure product-availability documents list **Azure Container Apps, Container Registry, Service Bus, Key Vault and Blob Storage** in **Southeast Asia** and **India** regions (`Products available by region` documents, Microsoft; Azure Container Apps community/ARM-derived region tracker, refreshed 2026-04-17, lists Southeast Asia, Central India and South India as available for Container Apps managed environments and Consumption workload profiles).
- Azure status page currently shows Good status for Container Apps/Service Bus/Key Vault across Southeast Asia, Central India and South India.
- Before any future provisioning, run the authoritative CLI check from an authenticated session: `az provider show --namespace Microsoft.App --query "resourceTypes[?resourceType=='managedEnvironments'].locations"` and verify each service/sku in the target region in the Azure portal, including free-offer eligibility.

## 5. Latency from Bangladesh

Measured 2026-12-20 from the workspace machine (Windows timezone `Bangladesh Standard Time`) using HTTPS requests to Azure regional Blob service endpoints (TLS/HTTP response; warm requests after initial DNS/TLS). Three samples in milliseconds; lower is better. These are indicative network measurements, not an Azure SLA or full application benchmark.

| Region | Endpoint tested | Samples (ms) | Warm estimate |
|---|---|---|---|
| Southeast Asia (Singapore) | `https://southeastasia.blob.core.windows.net/` | 633 (cold), 316, 76 | **~76 ms** |
| South India (Chennai) | `https://southindia.blob.core.windows.net/` | 487 (cold), 326, 86 | **~86 ms** |
| Central India (Pune) | `https://centralindia.blob.core.windows.net/` | 495 (cold), 438, 105 | **~105 ms** |

Note: `*.servicebus.windows.net` is namespace-specific; region-prefixed Service Bus hostnames do not resolve and are not valid latency targets. All three regions are in South/Southeast Asia with similar latency from Bangladesh; Southeast Asia showed the lowest warm sample and is the **recommended primary region candidate** if/when an approved paid plan or verified free allowance allows provisioning. South India is the closest alternative (~10 ms slower in this sample); Central India was ~29 ms slower warm.

## 6. Recommendation and next approval needed

1. **Do not deploy Azure resources now** under Free-plan-only constraints; use the local stack for development and synthetic tests.
2. If later the owner explicitly approves upgrading/accepting billed usage (or confirms a billing cap/allowance that covers the workload), provision **Southeast Asia** first, with scale-to-zero/minimum replicas carefully bounded and budget alerts configured.
3. Re-check exact service/SKU availability and free-offer eligibility in the authenticated Azure portal/CLI before creating any resource; no resource creation is approved by this assessment.
