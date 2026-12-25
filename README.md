# Dellivery NDR Rescue

Multilingual AI-powered Non-Delivery Report (NDR) recovery and TMS automation platform connecting directly to the Dellivery TMS sandbox (`https://d2fx6o52qv8n2b.cloudfront.net`).

## Key Features
- **Operations Dashboard**: Executive KPIs, NDR volume trends, failure reasons, brand & language breakdowns, resolution time distribution, TMS write-back status, and unit cost economics (₹150–₹200 estimated RTO avoided range).
- **NDR Shipment Management**: Paginated, filterable table sourced live from TMS with masked customer contact details, complete timeline, and sandbox NDR generator.
- **Multilingual AI Customer Rescue Chat**: WhatsApp-style responsive customer interface (`/chat/:id`) and 3-column operations inbox supporting English, Hinglish, Hindi, and Tamil via Gemini (`gemini-helium`).
- **Controlled Automation & Safety**: Pre-LLM STOP/opt-out handling, abuse de-escalation, IST date validation (today to +3 days, Sunday blocked), live TMS pincode serviceability checks, explicit customer confirmation before every write, and read-back verification.
- **Hardened TMS Client**: Per-key rate limiting (≤ 28 req/min buffer under 30/min limit), exponential backoff + jitter for 5xx errors, `Retry-After` handling on 429, stable `Idempotency-Key` reuse, and persistent polling checkpoints.
- **Mandatory Evaluation Endpoints**:
  - `POST /api/eval/conversations` `{ "awb", "tms_api_key" }` → `{ "conversation_id", "messages": [{ "text" }] }`
  - `POST /api/eval/conversations/:id/messages` `{ "text" }` → `{ "messages": [{ "text" }] }`

## Environment Variables
See `.env.example`:
- `GEMINI_API_KEY` — Gemini API key (server-side only)
- `TMS_BASE_URL` — `https://d2fx6o52qv8n2b.cloudfront.net`
- `TMS_API_KEY` — Optional pre-configured sandbox key
- `ENABLE_EVAL_ENDPOINTS` — Set `true` to enable `/api/eval/*`
- `ADMIN_PASSCODE` — Optional passcode override for `admin@dellivery.ops` (otherwise inline first-run setup is shown)

## Running Tests
```bash
npx --yes tsx --test server/agentRules.test.ts
```

## Build & Run
```bash
npm run build
npm run dev
```
