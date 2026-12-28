# Presentation prior art for the guide and the reference

Research for esamarathon/esa-dono-ui#624. Sources were retrieved on 2026-12-28. Each
statement has a label. **Confirmed** means that a cited primary source states or shows it.
**Inference** means that it is our reading of the evidence, including every "would fit /
would not fit" judgement against our design system.

Component names (`Section`, `Callout`, `Stepper`, `CodeBlock`, `GuideTabs`,
`EndpointCard`, `SchemaTable`, `TryItConsole`) are the primitives named in #623/#624.
They were not present in any git ref at research time, so props are not quoted; the
design-system facts below come from `client/src/index.css` and
`client/src/components/Card.tsx` in this repo.

## Answer

- **Confirmed:** All six named patterns exist in the prior art: stage labels beside code,
  step-through walkthroughs, live widgets with sliders and local state, comparison
  strips, hero demos, and code samples with copy. The OpenAI post carries the first five
  itself [O1]; the API references carry code samples with copy everywhere [A1][S2][T2][G1].
- **Inference (strong):** All six fit `btrl-panel` panels and theme tokens and map onto
  the planned primitives. The mapping table in §1 is the steal list.
- **Inference (strong):** What does not fit is the machinery behind the OpenAI post
  (model-authored UI, server-side compiler, sandboxed runtime, streaming partial
  answers) and vendor-locked affordances ("Ask about this section", "Ask Copilot",
  Apollo Studio as the only schema browser). §3 lists each with its reason.
- **Inference (strong):** The one real design-system risk is colour semantics. With
  seasonal (`data-season`) and colorblind (`data-variant`) theme variants, nothing may
  carry meaning through hue alone. Every prior-art pattern that uses colour (the post's
  diff strip and rating matrix) also ships a text label ("Removed"/"Added",
  "Limited/Partial/Strong"); copy that pairing.

## 1. The six named patterns

| Pattern                                   | Where seen (source)                                                                                                                                                                                                                                                                                                                                                                    | Maps to                                                              | Fit (Inference)                                                                                                                                                                                                             |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stage labels beside code                  | OpenAI post hero: tabs `Markdown` / `JavaScript` / `JSX`, each a labelled snippet beside its rendered result; the rendered side carries stage labels like `section.hero h1 · streamed text stack · gap 24` [O1]. The API references do the same with request/response stages: "Request example" vs "Response: Example response / Response schema" [G1], "Schema / Example" toggle [T2] | `CodeBlock` + a label chip; `GuideTabs` to switch stage              | Fits. For `/reference`: label the three panes "request", "response", "schema"                                                                                                                                               |
| Step-through walkthroughs                 | "Teach me to clap three against two": `Step 1 of 6`, numbered jumps `1 2 3 4 5 6`, `Next pulse` [O1]                                                                                                                                                                                                                                                                                   | `Stepper` (numbered jumps already in its brief)                      | Fits verbatim                                                                                                                                                                                                               |
| Live widgets with sliders and local state | Sunset simulator: `Simulated date June 21`, `Sunset bearing 300°`, "Move the slider to see how the sunset shifts along the horizon" [O1]; recipe scaler (`7` bagels, live quantities) [O1]; `Bake sale` counter (`$20 raised` / `Sell a cookie`) shown with its `useState` source [O1]                                                                                                 | Guide demo widgets (local state only) and `TryItConsole` presets     | Fits with one rule: local state only, no network. The post also shows state must survive re-render ("the slider stays where our user left it") [O1]; for us that means a theme or season switch must not reset widget state |
| Comparison strips                         | "Before · Prebuilt answer cards" vs "After · Intelligent UI" side by side on the same question [O1]; the format matrix (Markdown / Prebuilt card / HTML-JS / Intelligent UI) with a `Limited / Partial / Strong` legend [O1]; the draft diff with `Diff / Original / Revised` toggle and `Removed` / `Added` labels [O1]                                                               | Two `.btrl-panel` columns in a `Section`; `GuideTabs` for the toggle | Fits. Good `/guide` use: "Tiltify message vs our message", "old donate flow vs amount-first"                                                                                                                                |
| Hero demos                                | The article hero is a replayable build demo: `Show structure`, `Replay build`, `Model output stage`, `Response source · 3 blocks`, `Compile`; figures are captioned `Made with ChatGPT` [O1]                                                                                                                                                                                           | A hero `Section` demo at the top of `/guide`, with a caption line    | Fits in reduced form. A replay animation is optional; the labelled static version already reads                                                                                                                             |
| Code samples with copy                    | `Copy for LLM` / `View as Markdown` on every Stripe section and sample [S1][S2]; `Copy code block`, `Copy response`, `Report code block` [T2]; `Copy to clipboard` and `Copy markdown` / `Use with any LLM` [G1][G2]; `Copy Markdown` on OpenAI reference pages [A1]                                                                                                                   | `CodeBlock` (copy button in the brief)                               | Fits verbatim                                                                                                                                                                                                               |

## 2. Secondary patterns worth stealing

All rows are **Confirmed** as observed, **Inference** as fit.

| Pattern (source)                                                                                                                                                                                                                                                                                                                                                                                                                               | Maps to                                                    | Note                                                                                          |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Method + path badge beside the operation title: `POST /v1/payment_intents` [S2], `POST /responses` [A1], GitHub operation headings [G1]                                                                                                                                                                                                                                                                                                        | `EndpointCard` header                                      | Use `.btrl-button-ghost`-style chip, `--data` font; method colour via tokens                  |
| Per-operation parameter tables: Name / Type / Description with inline `Example: bug,ui,@high` [G1]; `Property name / Type / Required / PII / Description / Child properties` [T2]; Stripe attribute rows with badges `Expandable`, `nullable`, `retrievable with publishable key`, `Connect only` [S2]                                                                                                                                         | `SchemaTable` with badge chips                             | Keep the badge mechanics ("moderator only", "Tiltify-compatible"), drop vendor badges (§3)    |
| Collapsible attribute rows plus `Expand all` [S2]                                                                                                                                                                                                                                                                                                                                                                                              | `SchemaTable`                                              | Deep response objects need collapse or the page drowns                                        |
| Example pairing: `Response example` beside the request [A1], `Example response` / `Response schema` tabs [G1], `Copy response` + `Note about this response` [T2]                                                                                                                                                                                                                                                                               | `EndpointCard` / `TryItConsole` output pane                | The "note about this response" is a `Callout`                                                 |
| Scenario switcher above the sample: OpenAI use-case chips (`File input`, `File search`, `Functions`, `Image input`, `Reasoning`, `Streaming`, `Text input`, `Web search`) swap the request body [A1]; Twilio `Select from available examples` (`create`, `createWithMessagingService`, `createScheduledMessageSms`, …) [T2]                                                                                                                    | `GuideTabs` chips over `CodeBlock`; `TryItConsole` presets | Best idea in the set for us: presets like "anonymous donor", "with incentive", "with webhook" |
| Language tabs on samples: `Node.js Python C# Java Go PHP Ruby twilio-cli curl` [T1]; `curl / GitHub CLI / JavaScript` tool tabs [G2]; `SDK language / HTTP` [A1]; Stripe: curl by default, "Select one of our official client libraries to see examples in code" [S1]                                                                                                                                                                          | `GuideTabs` over `CodeBlock` (2-3 tabs)                    | Reduce to `curl` + `fetch` + one SDK; nine tabs is over-scope for one API (§3)                |
| Live try: OpenAI "API playground — Try the APIs and explore the code behind each example" [A3]; Stripe "A sample test API key is included in all the examples here, so you can test any example right away" [S1]; GitHub GraphQL Explorer, sign-in, runs queries against the live schema [G4]; Linear: "explorable and queryable via Apollo Studio… Click the Schema tab to browse the schema, and click the Explorer tab to run queries" [L1] | `TryItConsole`                                             | Fits against the seeded simulator only (repo invariant: no real money paths from docs)        |
| Per-section feedback: `Was this section helpful? Yes/No` [S2]; `Was this Doc helpful? Yes/No` + `Make a contribution` [G3]                                                                                                                                                                                                                                                                                                                     | `.btrl-button-ghost` pair in a `Callout`                   | Cheap, theme-neutral, low priority                                                            |
| Numbered multi-part overview: `About the GraphQL API, 1 of 5` … `Changelog, 4 of 5` [G3]                                                                                                                                                                                                                                                                                                                                                       | `Stepper` or guide TOC                                     | Fits `/guide` chapter structure                                                               |
| In-page outline with per-example anchors: `Send an SMS message` → `Link to code sample: Send an SMS message` [T2]                                                                                                                                                                                                                                                                                                                              | `Section` anchors on `/guide` and `/reference`             | Also what the post's `Show structure` toggle exposes [O1]                                     |
| Whole-page LLM export: `Copy for LLM` / `View as Markdown` [S1][S2][T2][G2]                                                                                                                                                                                                                                                                                                                                                                    | one `.btrl-button-ghost` on `Section`                      | Optional; cheap to add later                                                                  |

## 3. Patterns that do not fit

All **Confirmed** as observed; "does not fit" is **Inference**.

- **Model-authored UI, server-side compiler, sandboxed client runtime, platform-native
  renderers** [O1]. The core of Intelligent UI. We hand-author React components; there is
  no model output to compile. One lasting lesson to adopt instead: "Every component had
  to look good with no properties set" [O1] — a good acceptance rule for the guide and
  reference primitives.
- **Streaming while incomplete** (auto-closed JSX, "Content appears / Control usable"
  timeline) [O1]. Our pages are static routes, not streamed answers.
- **HTML escape hatch** for answers beyond the component set [O1]. We author JSX
  directly; nothing to steal.
- **`Ask about this section`** [S2] and **`Ask Copilot`** ("Use with any LLM" aside) [G2].
  Vendor-locked assistant entry points; we have no in-app assistant.
- **Apollo Studio as the schema browser** [L1]. Fine as a link-out beside an in-app
  `SchemaTable`, not as the reference itself; it puts our reference in a third-party
  chrome.
- **Twilio's nine-language sample matrix and its `PII` column** [T2]. Compliance- and
  SDK-scope specific; we serve one API and a `PII` column would conflict with our own
  donor-privacy vocabulary.
- **Stripe `v1` version badges and `Connect only` badges** [S2]. We have one API version
  and no Connect equivalent; keep the badge _mechanic_ (§2), not these badges.
- **Colour-only diff and rating semantics** (red/green `Removed`/`Added`, dot ratings)
  [O1]. Fits only with theme tokens plus text labels, because of the seasonal and
  colorblind variants; hue-only diffs fail both.
- **Linear's command-menu `Copy model UUID`** [L1]. Product feature, not a docs pattern.

## 4. Design-system fit notes

- **Panels:** every pattern above sits in `.btrl-panel` / `.btrl-panel-dark`
  (`client/src/index.css` § components; `Card.tsx` wraps `.btrl-panel`). Code blocks need
  nothing new: `pre` already gets `border: 1px solid var(--border)`.
- **Buttons:** `.btrl-button` is documented as "the one call to action: solid Gold"
  (`client/src/index.css`). Copy buttons, toggles and tab chips must use
  `.btrl-button-outline`, `.btrl-button-ghost`, `.btrl-button-light` or `.btrl-button-accent`
  instead, or the CTA rule breaks.
- **Text:** prose in `--body` (Cabin BTRL), controls and data in `--data` (Barlow Condensed
  BTRL), matching existing `font-body` / `font-data` usage.
- **Themes:** every new widget must hold up across the full matrix in `client/src/index.css`:
  `data-theme` dark (default) and light × `data-season` none/winter/summer ×
  `data-variant` colorblind. Use semantic tokens (`var(--panel)`, `var(--border)`, …),
  never literal hex, and pair every colour with a text label (§ Answer, last bullet).
- **Sliders:** no range-input styling exists in `client/src/index.css` today (the
  "default range washes out" comment is about a pulse animation's opacity range, not
  inputs). Slider widgets for `TryItConsole` and guide demos are new territory and need
  theme-aware track and thumb tokens checked across the matrix above. (Inference.)

## Sources

- [O1] OpenAI, "How we built Intelligent UI in ChatGPT", `https://openai.com/index/how-we-built-intelligent-ui/`. Patterns quoted: hero (`Show structure`, `Replay build`, `Model output stage`, `Response source · 3 blocks`, `Compile`, stage labels `section.hero h1 · streamed text stack · gap 24`), the `Markdown / JavaScript / JSX` snippets beside the rendered `Bake sale`, `Step 1 of 6`, the sunset slider, the `Diff / Original / Revised` diff with `Removed` / `Added`, the `Before · Prebuilt answer cards` / `After · Intelligent UI` strip, the format matrix with `Limited / Partial / Strong`, the streaming timeline with `Content appears` / `Control usable`, `Made with ChatGPT` captions, "Every component had to look good with no properties set", "the slider stays where our user left it".
- [A1] OpenAI, API reference, "Create a model response" (`POST /responses`), `https://developers.openai.com/api/reference/resources/responses/methods/create`. Patterns: breadcrumb + `Copy Markdown`, `POST` badge and path, use-case chips over the sample, `SDK language / HTTP` toggle, `Response example`.
- [A2] OpenAI, API docs overview, `https://developers.openai.com/api/docs` (the `platform.openai.com/docs` SPA resolves to this docs property).
- [A3] OpenAI, API playground (navigation entry on [A1][A2]), `https://developers.openai.com/resources/playground` — "Try the APIs and explore the code behind each example".
- [S1] Stripe, API documentation index (authentication and making requests), `https://docs.stripe.com/api`. Patterns: `Copy for LLM` / `View as Markdown`, curl default with "Select one of our official client libraries to see examples in code", "A sample test API key is included in all the examples here, so you can test any example right away".
- [S2] Stripe, API — Payment Intents, `https://docs.stripe.com/api/payment_intents`. Patterns: `v1` badge, `Ask about this section`, `Copy for LLM`, `Was this section helpful? Yes/No`, endpoint index with `POST /v1/payment_intents` method+path rows, `Attributes` as collapsible rows with `Expandable` / `nullable` / `retrievable with publishable key` / `Connect only` badges, `Expand all`.
- [T1] Twilio, Usage — REST API overview, `https://www.twilio.com/docs/usage/api`. Pattern: `Copy as markdown` / `View as markdown`.
- [T2] Twilio, Messaging — Message resource, `https://www.twilio.com/docs/messaging/api/message-resource`. Patterns: in-page outline with `Link to code sample`, `Schema / Example` toggle, `Select from available examples`, nine language tabs (`Node.js Python C# Java Go PHP Ruby twilio-cli curl`), `Copy code block` / `Copy response` / `Report code block`, `Note about this response`, `PII` column.
- [L1] Linear, "GraphQL API — Getting started", `https://linear.app/developers/graphql` (hub: `https://linear.app/developers`). Patterns: `Copy page`, "Our GraphQL API is explorable and queryable via Apollo Studio, no download or log in required. Click the Schema tab to browse the schema, and click the Explorer tab to run queries.", command-menu `Copy model UUID`.
- [G1] GitHub, REST API reference — "Issues", `https://docs.github.com/en/rest/issues/issues`. Patterns: per-operation `Parameters for …` (Path / Query tables, `Example: bug,ui,@high`), `HTTP response status codes for …`, `Request example` with `cURL` tab and `Copy to clipboard`, `Response` with `Example response` / `Response schema` tabs.
- [G2] GitHub, "Getting started with the REST API", `https://docs.github.com/en/rest/using-the-rest-api/getting-started-with-the-rest-api`. Patterns: `curl / GitHub CLI / JavaScript` tool tabs, embedded GitHub CLI host picker, `Copy markdown` / `Use with any LLM` / `View as Markdown` / `Ask Copilot`.
- [G3] GitHub, GraphQL — Overview and reference index, `https://docs.github.com/en/graphql/overview` and `https://docs.github.com/en/graphql/reference`. Patterns: numbered overview parts (`About the GraphQL API, 1 of 5`), domain-grouped type catalog (`Reference documentation for GraphQL schema types in the … category`), `Was this Doc helpful? Yes/No`, `Make a contribution`.
- [G4] GitHub, GraphQL Explorer, `https://github.com/graphql/explorer` (requires GitHub sign-in; runs queries against the live schema).
