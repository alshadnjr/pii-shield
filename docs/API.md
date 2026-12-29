# API reference

[Back to the README](../README.md)

## `GET /health`

Health endpoint returning `200 OK`:

```json
{
  "status": "ok",
  "service": "pii-shield"
}
```

## `POST /api/preview`

Offline inspection endpoint for the playground. Makes zero upstream calls, requires no API key, sets no CORS headers, and logs nothing.

**Request:**

```json
{
  "prompt": "Contact alice.fake@example.com about PAN ABCDE1234F."
}
```

An optional `disabledTypes` list, such as `["PHONE"]`, switches types off for this preview. `GET /api/settings` returns the known types and the server's current settings.

**Response (`200 OK`):**

```json
{
  "original": "Contact alice.fake@example.com about PAN ABCDE1234F.",
  "maskedPrompt": "Contact [EMAIL_1] about PAN [PAN_1].",
  "upstreamPayload": {
    "model": "gpt-4o-mini",
    "messages": [
      {
        "role": "system",
        "content": "Private values in this conversation were replaced by placeholders such as [EMAIL_1], [PAN_1]. ..."
      },
      {
        "role": "user",
        "content": "Contact [EMAIL_1] about PAN [PAN_1]."
      }
    ]
  },
  "simulatedReply": {
    "masked": "Thank you. I noted these details: [EMAIL_1], [PAN_1].",
    "restored": "Thank you. I noted these details: alice.fake@example.com, ABCDE1234F."
  },
  "countsByType": {
    "EMAIL": 1,
    "PHONE": 0,
    "AADHAAR": 0,
    "PAN": 1,
    "CREDIT_CARD": 0
  },
  "totalMasked": 2,
  "placeholders": ["[EMAIL_1]", "[PAN_1]"]
}
```

## `POST /v1/chat/completions`

Forwards allowlisted OpenAI Chat Completions requests to `UPSTREAM_URL` with masked identifiers, then filters and restores the response. With `"stream": true` the reply is an event stream; text that may be the start of a placeholder waits for the next chunk, and a stream that breaks ends with an `error` event instead of `[DONE]`.

**Request:**

```json
{
  "model": "gpt-4o-mini",
  "messages": [
    {
      "role": "user",
      "content": "Contact alice.fake@example.com about PAN ABCDE1234F."
    }
  ]
}
```

**Response (`200 OK`):**

```json
{
  "id": "chatcmpl-demo",
  "object": "chat.completion",
  "created": 1734360000,
  "model": "gpt-4o-mini",
  "choices": [
    {
      "index": 0,
      "message": {
        "role": "assistant",
        "content": "Confirmed for alice.fake@example.com regarding PAN ABCDE1234F."
      },
      "finish_reason": "stop"
    }
  ],
  "usage": {
    "prompt_tokens": 18,
    "completion_tokens": 12,
    "total_tokens": 30
  }
}
```

<details>
<summary>Allowlisted request/response fields and JSON error format</summary>

- **Allowed request fields (`src/mask.js`):** `model` (non-empty string), `messages` (`system`, `developer`, `user`, `assistant`; optional string `name`; string or `{ type: "text", text }` parts; `null` for `assistant`), optional `stop` (string or `string[]`), `temperature` (`0..2`), `top_p` (`0..1`), `n` (`>= 1` integer), `max_tokens` (`>= 1` integer), `max_completion_tokens` (`>= 1` integer), `presence_penalty` (`-2..2`), `frequency_penalty` (`-2..2`), `seed` (integer), `reasoning_effort`, `response_format` (`text`, `json_object`, or `json_schema` with its text masked), `stream`, and `stream_options.include_usage`. Other fields (`user`, `metadata`, `logprobs`, etc.) are dropped and named in the `X-PII-Shield-Dropped-Fields` response header.
- **Allowed response fields (`src/server.js`):** `id`, `object`, `created`, `model`, `choices` (`index`, `message.role`, restored `message.content`, restored `message.refusal` if present, `finish_reason`), and numeric `usage` counters.
- **Error envelope:** `{"error":{"message":"...","type":"invalid_request_error"|"proxy_error","code":"..."}}` (`code` only for a known upstream code such as `model_not_found`) without echoing input text, stack traces, or upstream error bodies.

</details>

**Evidence headers:** the optional request header `X-PII-Shield-Desk` (1 to 32 characters of `[a-z0-9-]`) names the desk in the evidence log and is never sent on; any other value is dropped. A reply carries `X-PII-Shield-Evidence: failed` when the log is on but its line could not be written. For a stream this is checked before the first byte.

## Evidence endpoints

They answer `404` unless `EVIDENCE_LOG=on`. `month` is `YYYY-MM` in UTC; without it you get the current month, and any other form gets `400`.

| Endpoint | Returns |
| --- | --- |
| `GET /api/evidence?month=2026-12` | JSON: `requests`, `valuesHidden`, `outcomes`, `byType`, `byDesk`, `byDay`, `months` available, `retentionDays`, and `failures` since the last start |
| `GET /api/evidence/report.csv?month=2026-12` | One row per request, with one column per data type |
| `GET /evidence/report?month=2026-12` | Printable HTML page without scripts |

`outcome` is `sent` (checked and forwarded; status `499` means the caller left early), `refused` (nothing was sent on), or `upstream_error` (sent on, but the model server failed). `/api/preview` and `/health` are not logged.

## Implemented HTTP Status Codes

| Status | Meaning |
| --- | --- |
| `200` | Succeeded (`/health`, `/api/preview`, `/v1/chat/completions`, static/SPA GET) |
| `400` | Wrong `Content-Type`, bad JSON, validation error, tools, non-text part, null byte (`%00`), malformed URI encoding |
| `403` | Static path traversal (`..`, `%2e`, `%252e%252e`), dotfiles/dot-directories (`/.env`, `/.git/config`), escaping symlink, a foreign `Host` or `Origin`, or upstream `403` |
| `401` / `422` / `429` | Upstream status relayed with our own text, never the raw upstream body (`429` keeps `Retry-After`). Upstream `400`, `403`, `404`, and `413` are relayed the same way |
| `404` | Unknown API or non-GET static route, or a model the upstream does not have |
| `413` | Request body exceeds `MAX_BODY_SIZE` (aborted incrementally while streaming) |
| `414` | Request URI exceeds `2048` characters |
| `500` | Unexpected internal proxy error |
| `502` | Upstream `3xx` redirect, network failure, invalid upstream JSON, invalid response shape, or other non-OK upstream status |
| `503` | The local name model failed, so nothing was sent |
| `504` | Upstream request exceeded `UPSTREAM_TIMEOUT_MS` |
