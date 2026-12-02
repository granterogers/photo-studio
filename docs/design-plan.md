# Photo Studio — design plan

Photo Studio is a light table for one person's own face. Every decision below serves one job:
judging skin, hair and beard detail against real photographs, calmly and precisely. The references
are colour-critical tools (Lightroom's Library, Capture One's viewer, a print studio's D50 booth),
not SaaS dashboards or AI-art sites.

## 1. Tokens (final)

All neutrals have equal R, G and B so the interface never tints skin. Values are CSS custom
properties on `:root` (dark, default) and `[data-theme="light"]`.

### Dark (default)

| Token | Value | Use |
|---|---|---|
| `--surround` | `#262626` | Page background, the "booth" around images |
| `--deep` | `#1F1F1F` | Loupe surround (one step darker, still neutral) |
| `--panel` | `#303030` | Rail, editor panel, cards' label area |
| `--raised` | `#3A3A3A` | Inputs, hovered rows, selected segment |
| `--hairline` | `#474747` | 1 px dividers, input borders |
| `--text` | `#EDEDED` | Primary text (13.3:1 on surround) |
| `--text-2` | `#A3A3A3` | Secondary text (6.0:1 on surround, 4.6:1 on raised) |
| `--accent` | `#7A9CC6` | Primary action fill, active selection, focus ring (5.2:1 on surround) |
| `--accent-hover` | `#8DACD2` | Primary hover |
| `--on-accent` | `#111111` | Text on accent fill (7.1:1) |
| `--approved` | `#8DB596` | Status dot + label |
| `--pending` | `#C9B37E` | Status dot + label |
| `--rejected` | `#C48B8B` | Status dot + label; destructive text |
| `--overlay` | `rgba(16,16,16,.78)` | Behind dialogs (neutral) |

### Light (optional)

`--surround #E8E8E8`, `--deep #DCDCDC`, `--panel #F4F4F4`, `--raised #FFFFFF`, `--hairline #CFCFCF`,
`--text #1C1C1C`, `--text-2 #555555` (6.4:1), `--accent #3D5F8A` (5.5:1 on surround, white text 6.6:1),
status colours darkened to `#3F7A4C`, `#8A6D1F`, `#9A4545` so labels pass AA.

### Type

One humanist sans: **Hanken Grotesk** (self-hosted via `@fontsource/hanken-grotesk`, weights 400/500/600).
Modular scale, ratio 1.2, base 14 px:

| Step | Size / line | Use |
|---|---|---|
| `--t-xs` | 12 / 16 | Metadata, counts in chips |
| `--t-sm` | 13 / 18 | Secondary labels |
| `--t-md` | 14 / 20 | Body, controls (base) |
| `--t-lg` | 17 / 24 | Panel titles, dialog titles |
| `--t-xl` | 20 / 26 | Section titles in Settings |
| `--t-2xl` | 29 / 34 | Gallery name (the only large type) |

Numbers that change or line up (counts, versions, costs, "5/16") use `font-variant-numeric: tabular-nums`.
Sentence case everywhere; no all-caps, no letter-spaced eyebrows, no monospace decoration.

### Shape, depth, motion

- Radius follows hierarchy: **photographs 0**, inputs/buttons 6, panels and sheets 10, dialogs 12.
- Depth is tonal (surround → panel → raised). Only floating overlays (dialogs, menus, toasts) get a shadow:
  `0 12px 32px rgba(0,0,0,.45)`.
- Motion only in response to an action: 160 ms `cubic-bezier(.2,.7,.2,1)` for panels/dialogs, 120 ms for
  state changes. `prefers-reduced-motion: reduce` sets every duration to 0. No page-load entrances, no
  hover lift on cards.
- Focus: 2 px `--accent` outline with 2 px offset on every interactive element (`:focus-visible`).
- Images reserve their box with `aspect-ratio` from stored dimensions, so nothing shifts while loading.

### Iconography

A 20 px, 1.5 px-stroke line set drawn for this app (upload, folder, camera, gear, download, link,
chevrons, plus, check, cross, undo, zoom, flip, compare, trash, globe). Icons always sit beside a text
label except in the header's settings button and the loupe's zoom controls, which have `aria-label`s.

## 2. Layout

```
┌──────────────────────────────────────────────────────────────────────────────────────────┐
│ Photo Studio  v1.0.0        Finished 23 · Download all      This month $4.20       ⚙    │ 48
├────────────────┬─────────────────────────────────────────────────────────────────────────┤
│ Core photos  ▾ │                                                                         │
│ 12 approved    │                        main view (library / gallery / finished /        │
│ 5/16 active    │                        settings) — content left-aligned, max 1680 px    │
│ ▪▪▪▪▪          │                        for text columns; image grids use full width     │
│ Review photos  │                                                                         │
│ Galleries    ▾ │                                                                         │
│ · Website — Sp │                                                                         │
│ + New gallery  │                                                                         │
│ Finished     ▸ │                                                                         │
│ 23 approved    │                                                                         │
└────────────────┴─────────────────────────────────────────────────────────────────────────┘
  rail 264 px (collapses to a drawer under 1024 px; state persists server-side)
```

- ≥ 1280 px: rail + main + optional right panel (editor/preview, 420–520 px, grows to 640 px at 2560 px).
- 1024–1279 px: rail + main; right panel overlays the grid as a sheet.
- < 1024 px (tablet/phone): rail becomes a left drawer opened from a header button; panels become
  full-screen sheets; the header collapses to app name, finished count and a menu.
- 4K (2560 px+): grid columns grow (minmax 260 px), type stays the same size; nothing stretches.

## 3. Screens (ASCII wireframes)

### 3.1 Core photos (library)

```
Core photos                                           [Upload photos ▾]  (files · folder · camera roll)
12 approved · 5/16 active · 3 awaiting review
[All 20] [Awaiting review 3] [Approved 12] [Active 5]          ← segmented control

┌ What makes a good reference ───────────────────────────────── Hide ┐   (shown on first use)
│ 10–20 photos from the last 12 months · front, three-quarter, profile ·      │
│ neutral and smiling · indoor and outdoor light · no filters, sunglasses…   │
└────────────────────────────────────────────────────────────────────┘
┌ drop zone (dashed hairline, only visible while dragging or when empty) ┐

┌────────┐┌────────┐┌────────┐┌────────┐┌────────┐┌────────┐       ┌ Preview ──────────────┐
│ photo  ││ photo  ││ photo  ││ photo  ││ photo  ││ photo  │       │ [large image, zoom]    │
│ (0 rad)││        ││        ││        ││        ││        │       │ IMG_0214.HEIC          │
└────────┘└────────┘└────────┘└────────┘└────────┘└────────┘       │ 3024×4032 · 4.1 MB     │
 ● Approved  Active   ● Awaiting review   ● Approved                │ ● Approved   [Active ◉]│
                                                                    │ Tags: Front Neutral …  │
 uploading: thumbnail placeholder with a 2 px progress line         │ [Approve] [Not a ref]  │
 + "Retry" text button on failure                                   │ Download original · Delete │
                                                                    └────────────────────────┘
17th activation → inline message under the toggle:
"16 of 16 photos are active. Deactivate one to make room."
```

### 3.2 Gallery

```
Website — Spring                                               (29 px, the only large type)
8 shots · 3 approved · 2 pending                 [Generate all missing  ≈ $1.40] [⋯ Remove gallery]
Gallery prompt  ▸ "Realistic documentary photographs…"  Edit

┌──────────┐┌──────────┐┌──────────┐┌──────────┐
│ latest   ││ latest   ││  empty   ││  failed  │       ← image area keeps the shot's aspect ratio
│ image    ││ image    ││ (plate)  ││          │
├──────────┤├──────────┤├──────────┤├──────────┤
│Homepage  ││Online co.││Movement  ││Breathwork│
│● Approved││● Pending ││○ Missing ││● Failed  │
│v3 · OpenAI││v1 · 2 eng││          ││Retry     │
└──────────┘└──────────┘└──────────┘└──────────┘
[+ Add shot]
```
Generating state: the plate shows "Generating · OpenAI · 0:42" with a slim indeterminate line; per-engine
rows when a comparison runs ("Queued", "Sending", "Generating", "Done", "Failed").

### 3.3 Shot editor (right panel; full-screen sheet on phones)

```
┌ Shot ─────────────────────────────────────────── ✕ ┐
│ Name  [Online coaching                        ]     │
│ Type  (● Portrait of me) (○ No person)              │
│ Mode  (● New scene) (○ Edit a real photo)           │
│ Prompt                                               │
│ [ textarea …                                    ]   │
│ Engine [OpenAI GPT Image 2.6 ▾]  Quality [high ▾]   │
│ Aspect [Portrait][Landscape][Square]                │
│                                                     │
│ Primary photo                     Suggested · Change│
│ ┌────┐ IMG_0214 · front, neutral                    │
│ └────┘                                              │
│ Supporting photos (2 of up to 15)          Choose   │
│ ┌──┐┌──┐ +                                          │
│                                                     │
│ Will be sent to OpenAI GPT Image 2.6 · ≈ $0.21      │
│ ┌──┐┌──┐┌──┐                                        │
│ Image 1 — primary · Image 2 — supporting · …        │
│ ⚠ Nano Banana Pro accepts up to 5 photos…  (inline) │
│                                                     │
│ [Generate  ≈ $0.21]  [Compare engines]  ⋯           │
│                                                     │
│ Versions                                            │
│ v3 OpenAI ● Pending  · v2 Seedream ● Rejected (hair)│
└─────────────────────────────────────────────────────┘
```

### 3.4 Likeness Loupe (signature screen, full screen)

```
┌──────────────────────────────────────────────────────────────────────────────────────────┐
│ ← Website — Spring / Online coaching · v3              2 of 5 pending   ‹ ›    Details ▸  │
├──────────────────────────────────────────────┬───────────────────────────────────────────┤
│                                              │                                           │
│             CANDIDATE                        │              REFERENCE (image 1)          │
│        (deep neutral surround,               │        same zoom + pan, matched height     │
│         0-radius, as large as fits)          │                                           │
│                                              │                                           │
│ Candidate · OpenAI                           │ Reference · IMG_0214                      │
├──────────────────────────────────────────────┴───────────────────────────────────────────┤
│ Sent: [▪][▪][▪]    − 100% + · 1:1 · Fit · Hold Space to flip                              │
│ Reject reasons: (Face shape)(Hairline)(Beard)(Age)(Expression)(Skin)(Overall likeness)    │
│                 [Reject  R]        [Try again  T]        [Approve likeness  A]            │
└──────────────────────────────────────────────────────────────────────────────────────────┘
Details panel (slides over the right image): engine, model, quality, size, references sent, prompts
(gallery, shot, final), likeness instruction version, cost, date, request hash.
```
This is where the boldness goes: the deepest surround in the app, the largest images, a hairline split
with matched labels set in the same small type, a single accent-filled "Approve likeness" button, and a
precise instrument feel (zoom readout in tabular numerals). Nothing else in the app uses full-bleed.

Phone (390 px): one image fills the screen; press and hold to see the reference in the same frame;
swipe right approves, swipe left opens reject reasons; an "Undo" toast stays for 6 s.

### 3.5 Engine comparison

```
┌ Online coaching · compare 3 engines ──────────────────────────────────────────── ✕ ┐
│ ┌───────────┐ ┌───────────┐ ┌───────────┐ ┌───────────┐                             │
│ │ Reference │ │ OpenAI    │ │ Nano Ban. │ │ Seedream  │                             │
│ │ image 1   │ │           │ │ Pro       │ │ 5 Pro     │                             │
│ └───────────┘ └───────────┘ └───────────┘ └───────────┘                             │
│  IMG_0214     gpt-image-2.6  gemini-3-pro  seedream v5                              │
│               $0.21          $0.14         $0.14                                    │
│               [Approve][Reject]  [Approve][Reject]  …     [Reject the rest]         │
└──────────────────────────────────────────────────────────────────────────────────────┘
```
Clicking a tile opens it in the loupe against the reference.

### 3.6 Finished library

```
Finished                                         [Download all (ZIP) · 23 images]
[Gallery ▾] [Shot ▾] [Engine ▾] [From — To]
Website — Spring   (gallery heading, 20 px)                       Download gallery (ZIP)
┌───────┐┌───────┐┌───────┐
│ image ││ image ││ image │     Preview panel: large image, filename, dimensions, engine,
└───────┘└───────┘└───────┘     [Download] [Copy link · 7 days] [Publish for website…] [Delete]
 Homepage v3 · OpenAI           Published → "Public · anyone with the link" + URL + Unpublish
```

### 3.7 Settings

```
Settings
[Engines] [API keys] [Likeness] [Spending] [Security] [Storage & backup] [Trash]   ← left list on desktop

Engines:  table-like rows per engine: On/off · label · model ID [input] · drafts model · default
          quality · default aspect · concurrency · prompt adapter (expand) · "Key: Configured"
          Default engine: [OpenAI ▾]   Scorecard: approval rate, top reject reasons (info only)
API keys: per provider: Configured ••••1234 / Not set · [masked input] [Upload key file] [Load]
          [Save] · Test key (free) · Remove
Likeness: editor (textarea) · Save new version · Version history list · Restore default
Spending: Today / This month / In progress · per engine table · Monthly cap [$ ] Save
Security (removed later, with sign-in): Allowed email (from environment) · MFA: Authenticator app ● On · Active sessions list ·
          [Sign out everywhere]
Storage:  per-bucket bar (originals, working, candidates, finished, public-website) vs plan limit ·
          [Export workspace] · Restore instructions link
Trash:    items with "Deleted 3 days ago · removed in 27 days" · Restore · Delete now · Delete rejected
```

### 3.8 New gallery dialog

```
┌ New gallery ─────────────────────────────────────────────── ✕ ┐
│ Name [Website — Spring                               ]          │
│ Start from (● Website shot list · 8 shots) (○ Empty) (○ Copy… ▾)│
│ Gallery prompt                         Reload template prompt   │
│ [ textarea, full prompt, editable                          ]    │
│ Style suggestions                                               │
│ (Warm natural daylight) (Mediterranean olive and stone) …        │
│   adds: "Warm natural daylight: warm neutrals, gentle shadows…"  │
│ Draft saved                               [Cancel] [Create gallery]│
└─────────────────────────────────────────────────────────────────┘
Switching template after editing → inline confirm: "Replace your edited prompt with the template?
[Keep my edits] [Replace]".
```

### 3.9 Sign in (removed in a later version: Photo Studio now has no sign-in and only answers on the PC it runs on)

```
            Photo Studio
            Sign in with your email. We'll send a link.
            [you@…                ]  [Send link]
            → "Check your email" → (first time) Set up your authenticator app: QR + code field
            → (later) Enter the 6-digit code from your authenticator app
```

## 4. States designed for every screen

Empty (invites the next step: "Add your first real photos" with the three upload sources), loading
(skeleton plates at the final aspect ratio, no spinners on grids), uploading (per-file progress line +
retry), generating (elapsed time, per-engine status), error (beside the control: what happened + fix),
offline (header banner "You're offline. Changes will be sent when you reconnect." and paid buttons
disabled), limit reached (active 16/16 inline message; spend cap banner in header with link to Settings).

## 5. Self-check against the brief (and what I changed)

| Brief rule | Check | Change made |
|---|---|---|
| Neutral surround, honest colour | All greys equal-RGB; loupe uses `--deep #1F1F1F` | First draft had a blue-tinted `#232629` loupe surround → replaced with neutral `#1F1F1F`. |
| Photos are the colour | UI monochrome + one accent; status colours only as small dots with labels | Removed a planned accent-tinted selected row; selection is now a 2 px accent outline only on the photo itself. |
| One memorable moment | Loupe is the only full-bleed, deepest-surround, largest-image screen | Dropped a "hero" header on the gallery page that competed with it. |
| Avoid identical rounded cards with grey shadows | Photo tiles are 0-radius images with text below on the surround, no card box, no shadow | Draft used panel-coloured cards with 10 px radius → removed the card container entirely. |
| No ALL-CAPS eyebrows / mono labels / `→` on buttons | Section labels sentence case at `--t-sm` `--text-2` | Rail headings were planned uppercase → changed to sentence case medium weight. |
| No gradients / warm cream / neon | None used | — |
| Large images, few words | Grid minimum tile 220 px (260 at 4K), loupe fills viewport | Raised tile min from 180 px. |
| Sentence case, plain verbs, same action names | "Approve likeness" → toast "Likeness approved"; "Try again"; "Reject" | Renamed "Accept" to "Approve likeness" everywhere. |
| Every state designed | §4 | Added offline and spend-cap states that the first draft lacked. |
| Motion only on action, reduced motion | 120–200 ms, no load animations | — |
| Focus, AA, keyboard review path | Focus ring token, contrast table above, loupe shortcuts A/T/R/←/→/Space/+/−/0/1 | `--text-2` lightened from `#9A9A9A` to `#A3A3A3` to clear 4.5:1 on `--raised`. |
| No layout shift | Every image box sized by `aspect-ratio` before load | — |

## 6. Screenshot review log

See `docs/screenshots/` and the review notes in `docs/screenshot-review.md` (each pass lists what was
found and fixed).
