# Try-it console prior art on live-site safety

Research for esamarathon/esa-dono-ui#625. Sources were retrieved on 2026-12-28.
Each statement has a label. **Confirmed** means that a cited primary source states
it. **Inference** means that it is our reading of the evidence and that no source
states it directly. **Not verifiable** means the behaviour lives in client-side
JavaScript that a static fetch cannot read. **Not documented** means no examined
source addresses it.

## Answer

- **Confirmed:** none of the five API references runs a live request console in its
  pages today. GitHub removed its GraphQL Explorer and replaced it with copy-paste
  guidance for external client IDEs: "The GraphQL Explorer was removed from the
  documentation on November 11, 2025" [G3]. Stripe's API reference shows copyable
  code samples only; its interactivity is sample personalisation, not execution
  ("Log in to see docs with your test key and data") [ST1]. Linear outsources its
  "API reference" to Apollo Studio's schema browser [L2]. OpenAI links an "API
  playground — Try the APIs and explore the code behind each example" out of the
  reference pages [O1]. Twilio docs embed an API-explorer side panel and an
  example-response widget, but the panel's request path is not statically
  verifiable [T2]; Twilio's Console API explorer sits behind a login wall [T3].
- **Confirmed:** no examined source ever shows a real secret. Samples use masked
  placeholders: Stripe `sk_test_...` [ST1], GitHub `<YOUR-TOKEN>` and
  `Authorization: Bearer TOKEN (replace TOKEN with your GitHub personal access
token)` [G1][G3], Twilio `$TWILIO_ACCOUNT_SID` and dummy SIDs like
  `ACaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa` [T2], OpenAI environment variables and
  "Keep secret keys out of browser code, mobile apps, source control, logs, and
  customer-facing responses" [O2][O5]. OpenAI shows a service-account key's full
  value only once, at creation [O2].
- **Confirmed:** writes are fenced by separate test worlds, not by the console.
  Stripe: sandboxes and test mode, and "The Stripe Services Agreement prohibits
  testing in live mode using real payment method details" [ST2]. Twilio: test
  credentials that simulate API calls "without provisioning a number or incurring
  charges", with magic input values that force each documented error, and "you
  can't use magic input values with live credentials" [T1]. GitHub: token scopes
  plus the warning that "Continuing to make requests while you are rate limited may
  result in the banning of your integration" [G2]. When GitHub offered a live
  console against real data and could not make it safe enough, it removed it [G3].
- **Confirmed:** rate-limit budget is surfaced in response headers, not in any
  console. GitHub documents `x-ratelimit-limit`, `x-ratelimit-remaining`,
  `x-ratelimit-reset`, `x-ratelimit-used`, `x-ratelimit-resource` and `retry-after`
  [G2]. Linear documents `X-RateLimit-Requests-Remaining`, `X-RateLimit-Requests-Reset`,
  per-endpoint `X-RateLimit-Endpoint-*` headers and `X-RateLimit-Complexity-*`
  headers [L1]. OpenAI documents `x-ratelimit-remaining-requests` and friends plus
  `Retry-After` / `retry-after-ms` and `x-should-retry` [O3]. Stripe returns `429`
  with `Stripe-Rate-Limited-Reason` and does not document a remaining-budget
  header [ST3].
- **Not documented:** request-latency display and large-response truncation. No
  examined page surfaces response timing, and no examined source documents how
  long responses are truncated.

## 1. Stripe (docs.stripe.com/api)

- **Credentials before send:** the reference is copyable samples, not a runner.
  Sample keys are masked (`sk_test_...`) [ST1]. The authentication section says
  "Sandbox secret keys start with `sk_test_` and have unrestricted access to their
  sandboxes. In live mode, you configure a restricted API key (starts with
  `rk_live_`) with specific API permissions" [ST1]. Signed-in users get
  personalisation, not execution: "The Stripe API differs for every account as we
  release new versions and tailor functionality. Log in to see docs with your test
  key and data" and "To test requests using your account, replace the sample API
  key with your actual API key or Sign in" [ST1].
- **Write gating:** policy, not UI. "The Stripe Services Agreement prohibits
  testing in live mode using real payment method details. Use your test API keys
  and the card numbers below" [ST2]. Test values (card `4242 4242 4242 4242`,
  magic passcodes) and whole sandboxes stand in for live effects [ST2]. Per-endpoint
  "Test mode:" example variants exist for sandbox-only calls [ST1].
- **Rate limit and latency:** "In general, rate limits are measured in API requests
  per second, per Stripe account". Rate-limited calls "return a 429 Too Many
  Requests HTTP status code, and include a `Stripe-Rate-Limited-Reason` header that
  explains why the request was rate-limited" (values `global-rate`, `endpoint-rate`,
  ...) [ST3]. No remaining-budget header, no latency display.

## 2. Twilio (twilio.com/docs, Twilio Console)

- **Credentials before send:** code samples use `$TWILIO_ACCOUNT_SID` and dummy
  values (`ACaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`, `+15558675310`) and carry a
  comment "Find your Account SID and Auth Token at twilio.com/console" [T2]. The
  Console itself is gated: its pages serve "Twilio Console is designed for
  javascript enabled browsers... Log in" to anonymous visitors [T3].
- **Interactive examples:** each operation has a language-tabbed sample ("Node.js
  Python C# Java Go PHP Ruby twilio-cli curl") with "Report code block / Copy code
  block", and a canned "Response" panel ("Note about this response / Copy
  response") showing one line-numbered example payload with pagination fields [T2].
  The docs page also ships an API-explorer side panel: CSS hooks
  `body:has([data-api-explorer-open="true"])` push the page 418px and
  `data-hide-with-api-explorer="true"` hides the in-page nav and topbar actions
  while it is open [T2]. **Not verifiable:** how that panel supplies credentials,
  confirms writes, or renders errors and latency.
- **Write gating:** test credentials. "You can test the phone numbers API without
  provisioning a number or incurring charges by using your test credentials"
  against the standard endpoints; "To find your test credentials, go to Admin >
  Account management and access the API keys & tokens page" [T1]. Error paths are
  simulated with magic input values ("+15005550001 Phone number is invalid. 21212",
  ...) and "you can't use magic input values with live credentials. Only test
  credentials work with magic input values" [T1].

## 3. GitHub (docs.github.com REST and GraphQL)

- **Credentials before send:** REST pages show "Request example" with language tabs
  ("cURL JavaScript GitHub CLI"), a "Copy to clipboard curl request example"
  button, and a masked header `Authorization: Bearer <YOUR-TOKEN>` [G1]. The
  GraphQL page instructs: "Add an Authorization header: `Authorization: Bearer
TOKEN` (replace TOKEN with your GitHub personal access token)" [G3]. Nothing is
  typed or stored in the page.
- **Writes and the live console:** the one-time live console is gone. "The GraphQL
  Explorer was removed from the documentation on November 11, 2025. See our
  changelog announcement" [G3]. Its replacement is external tooling: "There are
  many open-source GraphQL client IDEs you can use... Common options include
  GraphiQL, Insomnia, and Altair", where "This should return the login associated
  with the GitHub personal access token you authenticated with. Use the client UI
  to explore docs, run queries, and save requests as needed" [G3]. The docs'
  console-shaped affordances today are copy buttons and per-status "Response
  Example ... Status: 200 / 201" fixtures [G1].
- **Rate limit and latency:** "Use the `x-ratelimit-*` response headers to pace and
  back off your requests, but avoid logic that depends on an exact remaining
  count. Ensure your integration handles 403 and 429 responses" [G2]. Secondary
  limits: "you will receive a 403 or 429 response and an error message that
  indicates that you exceeded a secondary rate limit", "If the `retry-after`
  response header is present, you should not retry your request until after that
  many seconds has elapsed", and "There is not a way to check the status of your
  secondary rate limit" [G2]. Personal budget: 5,000 requests per hour [G2]. No
  latency display.

## 4. Linear (linear.app/developers)

- **Credentials before send:** "Use OAuth 2.0 or personal API keys to authenticate
  your requests to the Linear API" [L2]. No try-it console exists on the docs; the
  nav entry "GraphQL Schema" links out to
  `https://studio.apollographql.com/public/Linear-API/schema/reference?variant=current`
  [L2]. **Inference:** requests from that Apollo Studio surface run with headers
  the visitor pastes themselves; the linked page is a schema reference. **Not
  verified:** Apollo Studio's query UI, examined only through Linear's link.
- **Rate limit:** the most explicit budget-surfacing of the five. "Calls to our
  GraphQL API are rate limited to provide equitable access to the API for everyone
  and to prevent abuse", on a "leaky bucket algorithm... your tokens are refilled
  with a constant rate of LIMIT_AMOUNT / LIMIT_PERIOD" [L1]. Headers:
  `X-RateLimit-Requests-Remaining` ("The number of API requests remaining in the
  current rate limit window") and `X-RateLimit-Requests-Reset` ("The time at which
  the current rate limit window resets in UTC epoch milliseconds"); "When
  authenticated using an API key you can make up to 2,500 requests per hour" [L1].
  Per-endpoint budgets add `X-RateLimit-Endpoint-Requests-Limit / -Remaining /
-Reset` and `X-RateLimit-Endpoint-Name` ("The name of the endpoint that was rate
  limited"); query complexity adds `X-RateLimit-Complexity-Remaining / -Reset`
  (3,000,000 points per hour) [L1].
- **Errors:** "GraphQL requests that exceed a rate limit return HTTP status code 429. You can catch these by inspecting the errors field in the response body"
  [L1].

## 5. OpenAI (platform.openai.com/docs, now developers.openai.com)

- **Credentials before send:** samples never carry a key; the docs route keys
  through the environment ("You should expose your keys to your application using
  environment variables or secret management service, so that you don't need to
  hard-code them in your codebase" [O5]) and show service-account keys exactly
  once: "You can see the full value of a service-account key only when you create
  the key. Store it in your secret manager... Keep secret keys out of browser
  code, mobile apps, source control, logs, and customer-facing responses" [O2].
  The docs nav offers "API playground — Try the APIs and explore the code behind
  each example" [O1].
- **Writes:** **Not verifiable** statically (the playground and the API reference
  pages are client-rendered shells). **Inference:** the playground executes real
  requests against the signed-in developer organization, so writes are real and
  billable; billing errors are a documented response class ("The API returned HTTP
  429 for throttling, billing, or quota", `credit_balance_exhausted` [O4]). No
  test-mode or sandbox credential class is documented in the examined guides.
- **Rate limit and latency:** "In addition to seeing your rate limit on your
  account page... you can also view important information about your rate limits
  such as the remaining requests, tokens, and other metadata in the headers of the
  HTTP response" — `x-ratelimit-limit-requests`, `x-ratelimit-remaining-requests`,
  `x-ratelimit-reset-requests`, the `-tokens` and `-project-tokens` variants, plus
  `x-should-retry` [O3]. "Retry-After may be present on 429 responses caused by a
  temporary rate limit and 503 responses caused by temporary model overload"; the
  guidance is "a valid `retry-after-ms` in milliseconds, then `Retry-After` in
  seconds or as an HTTP date" and otherwise "bounded exponential backoff with
  jitter" [O3]. Latency is not surfaced in the examined pages.
- **Errors:** a documented error object (`message`, `type`, `param`, `code`) with
  typed SDK exceptions per status, e.g. `RateLimitError` for 429 [O3][O4].

## What fits a live charity donation API

Our constraints: same-origin requests only with an httpOnly `dono_session` cookie
riding along; one shared per-IP bucket (600/min) surfaced as
`X-RateLimit-Remaining`; staff keys in localStorage sent as
`Authorization: Bearer key_admin_<key>` / `Bearer key_mod_<key>` /
`Bearer key_feed_<key>`; writes mutate live donation data; a confirm gate
(acknowledge + type `SEND`) is already decided.

- **Key display — copy the masked-placeholder and show-once patterns.** Every
  vendor prints a placeholder (`sk_test_...`, `<YOUR-TOKEN>`, `$TWILIO_ACCOUNT_SID`)
  and never the secret [ST1][G1][G2][T2]; OpenAI additionally shows a key's value
  once and never again [O2]. For the console: examples show
  `Authorization: Bearer key_admin_<key>` as literal placeholder text; the request
  builder reads the real key from localStorage and displays only its provenance
  ("admin key ••••1234, from localStorage") and the identity actually used after
  send. A "reveal" toggle has no precedent in any of the five. **Inference:**
  skip it.
- **Write gate — keep `SEND`; it is stronger than most prior art.** Vendors fence
  writes with test worlds (Stripe sandboxes [ST2], Twilio test credentials [T1])
  and shrink live consoles (GitHub's removal [G3]); none documents a typed-word
  confirm in a live console. Since a sandbox is not available for live donation
  data, the acknowledge-plus-`SEND` gate is the local substitute for a sandbox.
  **Inference:** also default examples to GETs and mark mutating methods (POST /
  PATCH / DELETE) visibly, matching how vendors segregate "Test mode:" examples
  [ST1].
- **Error display — status line, full body, copy button.** Precedent is per-status
  labelled response fixtures (GitHub "Status: 200 / 201" [G1]), a copyable response
  panel (Twilio "Note about this response / Copy response" [T2]), and a structured
  error object surfaced in-band (Linear `errors` field [L1], OpenAI error object
  [O4]). For 429/403 add GitHub's rule as helper text: respect `retry-after` before
  retrying [G2].
- **Latency display — no precedent found; treat it as our own addition.** Show a
  client-measured duration next to the status badge, labelled as measured in the
  browser. **Not documented** in any examined source, so do not describe it as
  copied.
- **Rate-limit feedback — copy Linear's explicit budget surfacing.** Linear is the
  model: it documents exactly what each budget header means and names the limited
  endpoint in-band [L1]. For the console: show `X-RateLimit-Remaining` of the
  shared 600/min per-IP bucket before and after each call (headers, since it is
  one shared bucket — GitHub's "avoid logic that depends on an exact remaining
  count" [G2] argues for displaying the number as advisory, not as a countdown
  promise), warn below a threshold, and on 429 show the reset hint like
  `Retry-After` handling [O3].
- **Large responses — nothing to copy.** Canned samples with a copy button [T2][G1]
  are the only observed pattern and truncation is **Not documented** everywhere.
  A first version can show pretty-printed JSON with a copy button and a size
  label; any truncation policy is ours to invent and must say so in the UI.

## Sources

- [ST1] https://docs.stripe.com/api — API reference (authentication section, code
  samples, sign-in banner), retrieved 2026-12-28.
- [ST2] https://docs.stripe.com/testing — "Testing interactively", test values,
  sandboxes, go-live key swap, retrieved 2026-12-28.
- [ST3] https://docs.stripe.com/rate-limits — rate-limited responses and
  `Stripe-Rate-Limited-Reason`, retrieved 2026-12-28.
- [T1] https://www.twilio.com/docs/iam/test-credentials — test credentials, magic
  input values, retrieved 2026-12-28.
- [T2] https://www.twilio.com/docs/sms/api/message-resource — interactive example
  widget, response panel, API-explorer layout hooks, retrieved 2026-12-28.
- [T3] https://web.archive.org/web/2023id_/https://www.twilio.com/console/api-explorer
  — Wayback snapshot (2023) of the Console login wall, retrieved 2026-12-28.
- [G1] https://docs.github.com/en/rest/issues/issues — request and per-status
  response examples, retrieved 2026-12-28.
- [G2] https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api
  — `x-ratelimit-*`, `retry-after`, secondary rate limits, retrieved 2026-12-28.
- [G3] https://docs.github.com/en/graphql/overview/explorer — Explorer removal
  notice (2025-11-11) and client-IDE guidance, retrieved 2026-12-28.
- [L1] https://linear.app/developers/rate-limiting — rate-limit algorithm, headers,
  429 behaviour, retrieved 2026-12-28.
- [L2] https://developers.linear.app/docs (same content as https://linear.app/developers)
  — navigation, auth summary, "GraphQL Schema" link to
  https://studio.apollographql.com/public/Linear-API/schema/reference?variant=current,
  retrieved 2026-12-28.
- [O1] https://platform.openai.com/docs — navigation ("API playground"), retrieved
  2026-12-28.
- [O2] https://developers.openai.com/api/docs/guides/api-keys.md — key lifecycle
  and storage, retrieved 2026-12-28.
- [O3] https://developers.openai.com/api/docs/guides/rate-limits.md — rate-limit
  headers, `Retry-After` / `retry-after-ms` / `x-should-retry`, retrieved 2026-12-28.
- [O4] https://developers.openai.com/api/docs/guides/error-codes.md — 429 causes
  and `credit_balance_exhausted`, retrieved 2026-12-28.
- [O5] https://developers.openai.com/api/docs/guides/production-best-practices.md —
  environment-variable key handling, retrieved 2026-12-28.

Limits of this research: the Twilio docs API-explorer panel, the OpenAI API
playground and the OpenAI API reference pages are client-rendered JavaScript and
could not be inspected beyond their served markup and stylesheets; their
credential prompts, confirm gates and truncation behaviour are therefore **Not
verifiable** here. The GitHub changelog announcement linked from [G3] is not
reproduced on the fetched changelog pages, so only the removal notice itself is
cited. Apollo Studio's query UI was not inspected beyond Linear's link to it.
