# Comparison with other PII masking tools

[Back to the README](../README.md)

*Last checked: 2026-12-16 against official repositories and vendor documentation. Claims not directly confirmed from primary sources in that review remain marked `unverified` (see [`REPORT.md`](../REPORT.md)).*

| Tool | Runtime & License | Detection Method | Names & Addresses | Reversible Restoration | Built-in OpenAI `/v1/chat/completions` Proxy | Hosting / Cost |
| --- | --- | --- | --- | --- | --- | --- |
| **[Microsoft Presidio](https://github.com/microsoft/presidio)** | Python, MIT | Hybrid NER (`spaCy` / transformers), regex, checksums, context words | Names via `PERSON` NER; built-in street address coverage `unverified` | Yes (`presidio-anonymizer` decrypt / deanonymize operators) | No (provides Python SDK & separate analyzer/anonymizer REST apps) | Self-hosted, free |
| **[Protect AI LLM Guard](https://github.com/protectai/llm-guard)** | Python, MIT | NER (`Presidio` / `spaCy` / transformers) + regex (`Anonymize`) | Detects person names; street address support `unverified` | Yes (`Anonymize` + `Vault` + `Deanonymize` output scanner) | Exposes `/analyze/*` & `/scan/*` API via [`llm_guard_api`](https://github.com/protectai/llm-guard/tree/main/llm_guard_api); drop-in OpenAI proxy `unverified` | Self-hosted, free |
| **[Google Cloud Sensitive Data Protection](https://cloud.google.com/sensitive-data-protection)** | Managed cloud API (proprietary) | Cloud DLP `infoTypes` (200+ ML/regex/checksum detectors) | Yes (`PERSON_NAME`, `STREET_ADDRESS`) | Yes (cryptographic tokenization & FPE via Cloud KMS) | No (content & storage de-identification API) | Managed GCP, pay-as-you-go (inspect & transform billing per GB/tier; see [official pricing](https://cloud.google.com/sensitive-data-protection/pricing), exact tier schedule `unverified`) |
| **[scrubadub](https://github.com/LeapBeyond/scrubadub)** | Python, Apache-2.0 | Modular detectors (regex, `python-phonenumbers`, optional NER) | Yes (`Names` via optional NLP plugins; `Addresses`/postal codes US, GB, CA) | No built-in restore (`scrubadub.clean` is one-way) | No (Python library only) | Self-hosted, free |
| **PII Shield** (`alshadnjr/pii-shield`) | Node.js `>=20.19` (`20.19+`, `22.13+`, `24+`; `web/` in React+Vite), MIT | Deterministic regex + checksums (Verhoeff, Luhn) and name rules, 19 entity types, plus an optional local model | Common Indian names and names after a cue by rules; more names, and addresses, with an optional local Ollama model | Yes (single-pass per-request in-memory `Map`) | Yes (`POST /v1/chat/completions` + offline `/api/preview`) | Self-hosted localhost (`127.0.0.1`), free (learning prototype, unaudited) |

<details>
<summary>Verified official comparison sources (2026-12-16)</summary>

- **Microsoft Presidio:** [GitHub repository](https://github.com/microsoft/presidio) · [Official documentation](https://microsoft.github.io/presidio/)
- **Protect AI LLM Guard:** [GitHub repository](https://github.com/protectai/llm-guard) · [`llm_guard_api`](https://github.com/protectai/llm-guard/tree/main/llm_guard_api)
- **Google Cloud Sensitive Data Protection:** [Product overview](https://cloud.google.com/sensitive-data-protection) · [Official pricing](https://cloud.google.com/sensitive-data-protection/pricing)
- **scrubadub:** [GitHub repository](https://github.com/LeapBeyond/scrubadub) · [Read the Docs](https://scrubadub.readthedocs.io/)

</details>
