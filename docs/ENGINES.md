# Image engines

Reference for the image engines Photo Studio can use: which models, how many of your photos each accepts,
what each costs, how to update a retired model ID and how to add a new engine. For choosing an engine in
the app, see the [README](../README.md#image-engines).

Every engine is one adapter implementing `ImageEngine` (`server/engines/types.ts`) plus one line in
`server/engines/registry.ts`. Model IDs, defaults, concurrency, pricing and prompt adapters live in
**Settings → Engines**, not in code.

| Engine | Provider | Default model | Photos of a person |
| --- | --- | --- | --- |
| OpenAI GPT Image 2.6 (default) | OpenAI | `gpt-image-2.6-sunburst` (draft: `gpt-image-2.6-flare`) | 16 |
| Nano Banana Pro | Google Gemini API | `gemini-3-pro-image` | 5 |
| Nano Banana 2.1 | Google Gemini API | `gemini-nano-banana-2.1` | 4 |
| FLUX 3 Image | Black Forest Labs | `flux-3-image` (FLUX.2 [max]: `flux-2-max`) | 10 (FLUX.2: 8) |
| Seedream 5 Pro | fal.ai | `bytedance/seedream/v5/pro/edit` (draft: `bytedance/seedream/v5.5/edit`) | 10 |
| Personal model (LoRA) | fal.ai | `fal-ai/flux-2/lora` (off; hooks only) | — |

If a shot has more photos than an engine accepts, the app **blocks** the request and says how many to
remove. It never trims your selection.

## Updating a retired model ID

Settings → Engines → the engine → **Model ID** → Save. Existing candidates
keep the model they were made with. If the new model has different limits, update `capabilities()` in the
adapter.

## Adding an engine

1. Create `server/engines/<name>.ts` exporting an `ImageEngine`: `capabilities()` (reference limits,
   sizes, qualities), `validate()`, `estimateCost()`, `generate()` (send the exact bytes, return the exact
   output bytes plus usage and cost) and optionally a free `testKey()`.
2. Add it to `REAL_ENGINES` in `server/engines/registry.ts` and, if it needs a new key, a provider in
   `PROVIDERS` (`shared/constants.ts`).
3. Add a request-shape test in `tests/engines.test.ts` with a mocked `fetch`.

Paid requests are never retried automatically. Timeouts and dropped connections become **Status unknown**
with an explicit **Send again (may be charged twice)**.

## Differences from the brief, found in the providers' live docs (December 2026)

Full notes with sources: [docs/engine-research.md](docs/engine-research.md).

- **OpenAI**: confirmed IDs, 16 images, image 1 / mask behaviour, `usage` billing; don't send
  `input_fidelity`. The mask must be a PNG under 4 MB. Docs disagree on `xhigh`/`max` quality for 2.6;
  they're offered and a live call will confirm. Flare costs the same per token as sunburst (it's faster,
  not cheaper).
- **Gemini**: IDs have no `-preview` suffix. Nano Banana 2.1 is `gemini-nano-banana-2.1`. Pro takes up to
  5 people (14 images total), 2.1 up to 4. The 20 MB limit covers the whole request; larger requests use the
  Files API. Google now leads with the Interactions API and labels `generateContent` "legacy" but supported;
  the adapter uses `generateContent` (see [Decisions](DECISIONS.md)).
- **BFL**: FLUX 3 takes one `images` array (up to 10), not `input_image_N`; those fields are FLUX.2, which
  caps at 8 and bills references ($0.03/MP). FLUX 3 doesn't bill references.
- **fal / Seedream**: IDs have no `fal-ai/` prefix; latest Pro is v5 Pro, 5.5 is the newest non-Pro.
  Data URIs for `image_urls` are unconfirmed, so reference photos are uploaded to fal's own storage
  first (the same two-step upload fal's official client uses), which also means Photo Studio needs no
  public address.
- **LoRA**: the FLUX.2 equivalents are `fal-ai/flux-2-trainer-v2` (training) and `fal-ai/flux-2/lora`
  (inference). Hooks are in place; training is phase 10, only when you ask.

## Cost per engine

Every paid button shows an estimate first; totals in **Settings → Spending** come from what each provider
reports (estimates are marked when a provider doesn't report cost). An optional monthly cap is enforced on
the server.

| Engine | How it's billed | Rough per image |
| --- | --- | --- |
| OpenAI GPT Image 2.6 | Tokens: text in $5/M, image in $8/M, image out $30/M (same for sunburst and flare) | ~$0.05–0.25, rising with size, quality and number of reference photos |
| Nano Banana Pro | Tokens: input $2/M (≈$0.0011 per reference), image out $120/M | **$0.134** at 1K/2K, $0.24 at 4K |
| Nano Banana 2.1 | Tokens: input $1.50/M, image out $30/M | $0.034 (1K), $0.050 (2K), $0.113 (4K) |
| FLUX 3 Image | Per image by resolution; references free; exact cost returned per request | $0.048 (1K), $0.07 (1.5K), $0.10 (2K) |
| FLUX.2 [max] | $0.07 first MP + $0.03 per extra MP; references $0.03/MP | ~$0.10–0.25 |
| Seedream 5 Pro | Per image; first reference free, $0.0045 per extra | $0.0675 (≤1536²), $0.135 (≤2048²) |
| LoRA (later) | Training $6.40 per 1000 steps once; inference $0.021/MP | ~$0.02–0.05 |


