# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/). Before 1.0.0, a minor version can contain
breaking changes.

## [Unreleased]

### Added

- **A site-wide switch over write-in auto-approval: `auto-approve-custom-entries`.** The flag
  row ships enabled, so each poll's **auto-approve write-ins** setting keeps deciding (the
  behaviour since funded write-ins shipped). Switched off, every funded custom poll option waits
  for moderator approval whatever its poll says, and a rejected write-in's money becomes credit
  for other polls; switching it back on restores each poll's own setting. The staff poll forms
  say when the switch overrides their setting, and the donor's own-option note stops promising
  an immediate live option while it is off.

### Changed

- **The Stream buttons stand out before a pick at every width.** While an Event waits for the
  Stream choice, "Stream 1"/"Stream 2" are the big buttons under "Choose a stream" on phones and
  tablets too. Below 1024px they used to stay small in the header row, where they were easy to
  miss next to the amount buttons.

## [0.33.0] — 2026-12-30

### Security

- **Logout clears everything this browser stored for you.** It now removes a stored admin or
  moderator key and the donation draft too. Staff who signed in with a key find Logout in the
  account menu at the top right, and other open staff tabs return to the login screen.

- **A sign-in link asks before it signs in.** It shows the account's email address and signs in
  after a click, so a link from someone else cannot switch the account unnoticed.

- **Sessions are separate from sign-in links.** Requesting a new link no longer signs anyone
  out, logout ends the session on the server, and an address gets at most one link a minute.
  **Everyone is signed out once by this upgrade.**

- **Changes made with the session cookie must come from the donation site.** Set `APP_BASE_URL`
  to the public address; requests from other sites, other subdomains included, get a 403.

- **The wallet page shows only its own sign-in messages.**

- **Sign-in links, pledge links and donor emails stay out of logs and traces.** The nginx
  access log no longer has query strings or referers. Without `SMTP_HOST`, production logs
  sign-in links only with `LOG_MAGIC_LINKS=true`.

- **Email needs an encrypted connection.** A mail relay on port 587 that does not offer STARTTLS
  is refused. For a local relay, set `SMTP_ALLOW_PLAINTEXT=true`.

- **The server does not start in production with the key `change-me`.** This applies to
  `ADMIN_API_KEY` and `MODERATOR_API_KEY`.

- **Unexpected errors no longer show internal details.** They go to the server log. The health
  check reports only up or down.

- **A failed logout says so.** The page used to look logged out while the session still worked.

## [0.32.1] — 2026-12-29

### Security

- **A donation no longer revives an expired or revoked sign-in link.** The donor gets a new
  link by email; a link that still works stays the same.

- **Feedback DOM snapshots open in a sandboxed frame.** They cannot run scripts, send forms or
  act as the admin page.

- **Unknown URLs share one `unmatched` label in the HTTP metrics.**

- **A pledge can carry at most 100 incentives.**

- **Moderators no longer receive the payment link of an auction offer.** The auction list and
  the offer actions leave it out for admins too.

- **`.env.example` has no default admin key.** Set `ADMIN_API_KEY` yourself; Compose does not
  start without it.

- **Sign-in with a provider needs a verified email for a direct session.** When the provider
  does not confirm the address (always for Twitch), the donor gets a sign-in link by email
  and finishes there; the wallet page says why. Twitch sign-in therefore needs SMTP.

- **A requested sign-in email has the subject "Your sign-in link".** Donation emails keep
  "Your Donation Wallet Link".

- **Production rejects Stripe webhooks it cannot verify.** Set both `STRIPE_SECRET_KEY` and
  `STRIPE_WEBHOOK_SECRET` before you deploy; without them webhooks get a 400 and payments are
  not recorded from them.

- **Pledge links are encoded before they go into an API path.**

### Changed

- **Choosing a reward or poll-option picture opens a square crop frame before it uploads
  (#615).** Staff drag the picture under the square frame, or nudge it with the arrow keys
  (Shift moves ten times as far) and zoom it in, then press "use image": the chosen square
  is cut from the source at its own resolution, capped at 800 × 800, and that is what
  uploads. Cancel leaves the picture the form already had, and Escape closes only the crop.
  A file the server would refuse — not jpeg/png/webp/gif, or over 8 MB — is refused before
  the frame appears, with the server's own message. The preview is drawn from the file
  itself, so it works under the production CSP, and the reward dialog shows the chosen
  square at 160 × 160 on phones too instead of cropping it a second time.

- **A moderator can set, replace and clear a poll option's picture, and an option is created
  with its picture already on it (#622).** The moderator polls page gets the admin page's
  option editor — choose a file, crop it, see the preview, "remove image" — and shows the
  picture beside each option in the list. The crop dialog shows the pictures already on the
  other options of that poll under its zoom slider, so the new square is judged beside them.
  Both staff pages gain an "image" button on the
  "New option…" row, so an option is created with its picture in one request instead of
  create-then-edit. The server takes `image_url` on `POST /polls/:id/options` for both roles,
  and one shared `PATCH /polls/options/:id` now serves both: an included `image_url` sets or
  clears the picture, an omitted one keeps it, and a replaced or cleared upload is deleted
  after commit. Both routes are documented in `server/openapi.yaml`. The donor's poll rows
  keep their names and bars; option pictures stay in the poll dialog.

## [0.32.0] — 2026-12-28

### Changed

- **On a phone the navbar's total row shrinks once the page is scrolled.** While the row is
  pinned at the top of the screen (the links row has scrolled off above it) the figure and
  "raised at NAME" show much smaller than at the top of the page. The row keeps its height and
  its event switch.

- **The "+$X" gain after an increase starts drawn over the total, then floats away.** It used
  to pop up from above the figure — and above the figure is off the screen when the sticky
  total row is pinned at the top of a phone screen, so the gain was never seen there.

- **The review shows a progress spinner, not the read-only review, on the way to payment.**
  "Confirm & donate" opens Stripe's payment page; until the browser is away the page shows a
  spinner, and the read-only pending review appears only when the donor comes back.

- **The review step shows only the checkout when there is nothing to review.** No picks and no
  automatic rows mean an empty incentives column, so the checkout card stands alone instead.

- **Every incentive is one closed row on the donate page; pressing it opens a dialog.** The rows
  are for scanning: a reward shows its picture and price, a poll its top options, a
  target its progress, and a picked one a gold edge and "✓ You: $10.00". Add on a
  reward puts in one, then becomes a stepper; Add on a target puts in all that is left of the
  donation for targets, or what the target still needs. The dialog (a full-screen sheet on
  phones) holds the rest — description, share link, options, questions, custom amounts and the
  donor's own poll option — with the budget left always in view. Amounts save as they are typed,
  so "Confirm this poll", "Unsaved changes" and the warning before the review are gone; an
  amount under $1.00 is an error and is not saved. Browser Back closes the dialog, and a share
  link opens the dialog of its incentive. A share link to a reward that needs an option or an
  answer asks for it there instead of adding it. This replaces the folding cards of #576 and the
  per-poll confirm of #76.

- **A closed poll row shows its three options with the most votes** beside its title: each name
  above a bar relative to the leader. The donor's picks always show in gold, with their amount, and
  count in the bars, also when they are not among the three or are their own option. Under the
  bars: how many more options there are, and "add your own" when the poll allows it.

- **Fix: the donor's own poll option can take the lead.** The other options' bars now shrink to
  match, in the row and the dialog, also when a moderator still has to approve the option.

- **Poll rows move again:** the bars slide to new votes and show the coin with the gain, and the
  options glide to their new places when the order changes.

- **The note about moderator review of an own poll option is a tooltip** beside "Your own option"
  in the poll dialog.

- **The poll dialog no longer shows "$1 = 1 vote" and "Amounts save as you type."**

- **A share icon beside the title replaces "Copy link"** in the poll, target and reward dialogs.

- **"Choose a stream" stands without the sentence under it** ("Pick a stream to see its polls,
  targets and rewards.").

- **Fix: the tooltips of the category headings are no longer cut off on phones.**

- **Progress bars have a solid outline and a line where the fill ends**, in every theme. In light
  winter, the gradient ended almost white on an almost white card; in dark winter and dark summer,
  the empty part had the colour of the card.

- **On desktop a line and more space separate the donation header from the incentives.**

- **Picks over the donation show as an error.** On the donate page the category's progress bar
  and figures turn red instead of the warn tone of #574, and the donation amount in the bottom
  bar turns red with an exclamation mark. Its tooltip says what was picked, what the donation
  is, and to raise it or remove some picks.

- **The total raised shows in the navbar of every donor page, for the right Event (#581).**
  Bold, always named with its Event and never added across Events: the Event in the donate
  URL, then the Event chosen in this tab, then the Event of a donation in progress, then the
  only active Event. With several active Events and none chosen the navbar shows the first
  two with their own totals and a "+N" menu with the rest; pressing one chooses that Event.
  Outside the donate flow the navbar switches Event — the donor is warned first when picks
  would be dropped, the amount stays, and switching is locked while a payment is pending;
  inside the flow the existing "Change event" does it. The receipt page shows its own
  donation's Event even when another Event is active or none is (public pledge reads gain
  `event_name`/`event_slug`). The donate page header no longer repeats the total; the Event
  choice cards keep theirs. The figure refreshes every 15 seconds with the count-up and
  coin, pauses while the tab is hidden and reads fresh when it returns. The `event-total`
  feature flag is gone from the API, the admin page and the database (migrations on SQLite
  and PostgreSQL; `GET /api/feature-flags` loses the key). This reverses #148's display
  decision in part and keeps its safeguards: one Event's total, always named, the same
  figure as the stream overlay (`GET /api/campaign?event=<slug>`).

- **The donate page is the D2 rebuild, opened at `/` (#576).** `/` is the donate flow itself (no
  landing page) and rewrites its URL to `/donate/<event>/<stream>` once the Event and Stream are
  known; every existing `/donate/...` link keeps working. One slim header row carries the Event,
  the Stream picker (hidden for one Stream) and the amounts (default $10). Rewards, polls and
  targets sit in three columns with sticky headings and progress bars, or in three sticky tabs
  below 1024px. An
  always-visible bottom bar shows the totals, the picks and the one main button — "Skip
  incentives" until something is picked, then "Review", and "Raise my donation to $X" over
  budget. An unused category with something to pick glows in every column heading (every
  unselected tab below 1024px), never when nothing is pickable. The review is two columns on
  desktop (incentives left; amount, donor fields and the pay button right) and one column with
  payment first below 1024px, where the pay button is fixed at the bottom; over budget the pay
  button becomes "Raise my donation to $X". Back and Forward between the
  two steps lose nothing the donor entered. With several Streams and none chosen the incentives wait
  for the pick and the main button reads "Choose a stream" and
  leads to the Stream buttons; changing Event drops the picks after
  a warning and keeps the amount; with no active Event both `/` and `/donate` show the closed
  page with the emblem and links to the wallet and help.

- **Simplified donation review and incentive copy (#575).** The review and receipt show a
  category section only when the donor picked something in it; rows lead with the total and a
  topped-up row shows a split bar of the donor's pick and the rest of the donation; the pay
  button reads "Confirm & donate"; a capped target is one line that mentions the
  remainder only when another target takes it; totals show only the rows that apply. With no
  target picked, the review names the stream's current target from the live preview (the
  pending-payment view and the receipt always use the generic line), and the receipt never says
  "live preview unavailable". The browse intros are now info tooltips beside each
  heading, and `/help` now matches ADR-0011 (full amount counts in each category, wallet credit is rare, Pool
  credit on reversals, one `mailto:` organizer link). Donor copy says "Stream", never "Channel",
  and "Pool" is gone from the donate flow and its accessible names. The hidden info
  tooltip no longer captures clicks on the controls behind it.

- **The wallet access page leads with "Email me a link" (#575).** The page now shows any error
  first, then "Enter your email and we'll send you a link that opens your wallet. No password
  needed." with the email field, then Discord sign-in when enabled, then "Have a link already?"
  with a field for the link from a donation email. Field errors stay beside their field, and
  sign-in works as before.

- **The receipt's "fulfilled" message is plain text with a check icon (#575).** It no longer sits
  in a tinted box; the other receipt states keep theirs, and every state is announced to screen
  readers.

- **The staging host runs the tracked `docker-compose.yml`.** Its compose file was a
  108-line fork of an old generation (hard-coded `:dev` pins, inline pollers network,
  `CAMPAIGN_GOAL_CENTS`, no `TRUST_PROXY`/`RATE_LIMIT_*`/OTEL). Host-specific settings now
  live in a gitignored `docker-compose.override.yml`; `docker-compose.override.example.yml`
  is a worked example of that layer (pinned consumers network with static IP + alias,
  `TRUST_PROXY`, loopback-only published port), and `docker-compose.yml` joins the staging
  ops manifest so `scripts/deploy-staging.sh` keeps it in sync.

### Added

- **Automatic poll pick, and comments keep automatic money off (#585).** Three new feature flags,
  all off: `auto-poll-pick` puts a donation's poll money on the open poll ending soonest (own
  Stream or shared) when the donor picked no poll — one ACTIVE option with the fewest votes,
  only enough to tie the leading option, fixed at pledge time, shown "(auto-assigned)" with the
  #516 ✕ and undo, and recorded as one `source = auto` vote unless the poll or option closed
  first; polls without an end time are never picked and money past the tie stays Unused pool
  money. `auto-poll-pick-with-comment` and `auto-target-pick-with-comment` let the automatic money
  of that category also run on donations with a comment (moderators cannot move it there; an admin
  reversal gives the donor Pool credit, not Unused pool money). **Live behaviour change on
  upgrade:** `auto-target-pick-with-comment` starts off, so a donation with a comment and no
  target pick no longer sends its target money to the Default target list — the money stays Unused
  pool money until a moderator assigns it (`docs/admin-event-setup.md` § Feature flags).

- **Donors can remove automatically added poll and target money at review (#516).** One ✕ per
  category (polls, targets) removes all automatic money of that category — the proportional
  top-ups on the donor's own picks, or the "(auto-assigned)" target row when no target is picked —
  and leaves exactly the typed amounts. Undo restores it, and the removal survives changing the
  amount or the picks. After ✕ only typed amounts count: money freed later (a closed pick, a
  capped target) stays Unused pool money, never moves to other picks or targets, and creates no
  Wallet credit. Moderators can still assign it, with an information-only "donor removed this"
  label on that category in the Unused pool money list. `/help` explains it; the review does not.

- **Admin tooling: export the packing list from Stripe.**
  `npm run export:warehouse --workspace server -- --from=… --to=… --out=…` writes one CSV
  row per paid pledge Checkout Session that bought something to ship: the goods (the
  zero-amount line items with `reward_id` product metadata, ADR-0015) and the shipping
  address Stripe collected, which this app never stores (ADR-0002).
  `docs/admin-packing-list.md` gives staff the Dashboard route, the export and its caveats.

- **Staging ops-file sync and drift check.** The staging host's ops files (demo reset
  chain, simulator chain, seed helper, systemd units) are copies that went stale one
  file at a time. `scripts/staging-files.sha256` is now the bill of lading for that set:
  `scripts/deploy-staging.sh` syncs it to the host as one unit (backup +
  checksum-verified replace, `--check` reports drift), `server/test/scripts/staging-manifest.test.ts`
  keeps the manifest honest in CI, and `demo-reset.service` warns in the journal before
  every reset when a host copy lags the manifest baked into the running image
  (`scripts/check-staging-drift.sh`, warn-only).

### Fixed

- **The staff target pages fit on a phone.** Edit, Reverse contributions and Delete stand under the
  target instead of running off the card, and the moderator pages' event and channel filters no
  longer cover the top bar.

- **The other staff pages fit on a phone too.** Buttons on the admin and moderator lists (Donors,
  Donations, Polls, Rewards, Events, Channels, Auctions, Milestones, Blocked words) no longer run
  off the card or the screen, and neither do long code words in Help.

- **The staff dialogs fit on a phone.** Service token scopes no longer overlap, a reward variant can
  be removed again, and the auction image, Destination secret and channel target fields stay inside
  the dialog.

- **The unselected tabs on "Donations & claims" are readable.** In light winter their text was
  almost the colour of the page.

- **The donate page matches its approved design (#576).** Rewards, polls and targets come in that
  order in the columns, tabs, bottom bar and review, under headings of just those words, and a
  new donation opens on Rewards. Until a
  Stream is chosen the amounts are dimmed and the Stream buttons stand out, in the middle of the
  page on desktop. The bottom bar keeps one height at the bottom of the window, so the amount
  never moves as incentives are added or removed. Only the main button is gold; Add and Confirm
  are outlined and Remove is purple. The schedule strip shows at `/` too.

- **Folded cards open and close from one place.** A chevron in the card's top right corner
  replaces the plus and minus and never moves, and a closed reward shows a small picture, or a
  gift icon without one. Typed target amounts and open cards survive the review and back.

- **The warehouse export lists only what must ship.** `npm run export:warehouse` now also reads
  the application database (`DATABASE_URL`) and leaves out refunded, reversed and sold-out
  rewards, refunded donations and payments kept as Wallet credit; it prints each of them with the
  reason. Won physical auctions get a row. A new `check` column marks a payment the app does not
  know. Donor text can no longer run as a spreadsheet formula, the file opens as UTF-8 in Excel,
  and only its owner can read it. A reward already marked `FULFILLED` is not
  listed again on a later export, and a payment partly refunded in the Stripe Dashboard keeps
  its row with a warning in the `check` column.

- **Staging: the consumer files match the host again.** `staging/reconcile.py` compares the AMQP
  address without its masked password, so it no longer rewrites the Destination on every run; it
  also keeps a paused NATIVE Destination and sets the overlay's fundraising source.
  `staging/compose.yml` pins the overlay image that staging runs.

- **Staging: a failed overlay restart is tried again.** `staging/reconcile.py` recorded the new
  overlay configuration before the restart, so a failed restart was never repeated. It now keeps
  the restart pending until it succeeds, and fails instead of printing `PASS` when
  `docker compose ps` fails.

- **The wallet's credit balances stay below the navbar while scrolling.** The sticky navbar (#581)
  covered the balance bar on phones and the top of the balance panel on desktop.

- **The category headings and tabs stay below the navbar while scrolling.** The navbar became
  sticky with the total raised (#581) and covered them, and on phones it cut off the top of the
  total itself. "Resume" beside the total stays on one row on phones: it shows the amount and
  leaves out the word "donation".

- **A link to a Stream opens it at once.** `/donate/<event>/<stream>` never shows the "Choose a
  stream" state on the way, and `/donate/<event>?poll=…` opens the Stream that has the poll
  instead of asking for one. A saved draft opened at `/` puts its Stream's link in the address bar.

- **Review step: one confirm button on phones, and a page heading.** "Confirm corrected review"
  showed twice below 1024px, and the review had no top-level heading for screen readers.

- **The donate flow never pays into another Event or Stream than the one on screen.** A saved
  draft from another Event asks for a Stream before the incentives, the review or payment;
  browser Back after a Stream or Event change keeps the current one; and a Stream that closes
  mid-donation is no longer selected again. The amount buttons are gone from the review, where
  they did not change the charge.

- **Donate flow fixes found in the pre-release review.** Picks and "Skip incentives" work again
  after a draft expired or was deleted with the page open; the review opens at its top; a payment
  that does not start scrolls to its message, and "Confirm corrected review" also sits in the
  phone's fixed bar; links in info tooltips can be reached with the
  mouse and keyboard; and the navbar offers "resume" only for a donation the donor worked on.

- **The review and receipt say where automatic target money really goes.** A capped target names
  only the part of the remainder other targets can take, and never counts the donor's own target.
  Whether a comment keeps the automatic target money off is decided when the pledge is created
  (`plan.comment_stops_target`), so changing `auto-target-pick-with-comment` later changes neither
  the payment nor old receipts.

- **The navbar drops "home" and reads "resume $X donation" only outside the donation flow (#576).**
  This finishes decision 16 of the D2 donate page, which shipped incomplete: the logo keeps its
  `/` link and accessible name, and `/` counts as inside the flow, so with a draft the donation
  link reads "donate" there and "resume $X donation" on pages like `/help`.

- **The staging incentive test no longer makes Kollekt log a duplicate-tag error (#533).** It
  now reads the `staging-incentive-list-demo` tag first and creates it only when it is missing
  (a create that loses the race to an overlapping run is still accepted), so the second run in a
  row adds no `PK_Tags` duplicate-key line to the Kollekt API log. Both staging tests now note
  that the overlay warning "Could not find alert and/or asset for amount of …" is expected on
  staging, where no alert sounds are set up.

- **Crew Corner import is safe to re-run and to apply against a live server.** The CLI only
  queues webhook messages and leaves delivery to the running server, so a message is no
  longer sent twice. A proposal whose type changed is reported as a SKIP instead of becoming
  a second incentive, stray spaces or repeats in option labels no longer add options on every
  run, and a taken Channel name or an incentive imported into another Event stops the run,
  dry run included, before anything is written.

- **The unused-category glow marks only a category the donor can pick from (#529).** It takes
  the theme's accent instead of the danger red, and it lights only the trough's edge over a
  faint fill — the middle stays dark, so an empty bar can never read as a full one. It pulses
  twice on its 2.4s cycle and then holds steady (static under reduced motion), and it stays
  off for an empty list, for one where everything is sold out or closed, and while the
  catalog loads. The poll's committed-picks control is now named `Reset poll: <poll title>`
  for assistive technology; its visible text is unchanged.

- **The browser Back button walks the donate steps.** Back and Forward now move between the
  amount, incentive selection and review steps instead of leaving the flow: every step change
  is a history entry stamped with its step, so Back from review returns to the incentive
  selection, and Forward returns to review (#576). Entering review with Back re-reads the
  review, so the pay button is ready as after "Review →".
- **Service tokens survive the demo reset.** `scripts/reset-demo.sh` snapshots and restores
  them with the other operator state, so a staging script or timer that holds one no longer
  gets 401 after the nightly wipe.
- **The Stream picked on bare `/donate` moves into the URL.** The address bar now pins
  `/donate/<event>/<channel>` (`replace`) as soon as a Stream is picked — or the only
  Stream of a one-Stream Event is selected — so it holds a link the donor can copy, and
  the flow no longer remounts or blanks on that URL change: an amount typed but not yet
  confirmed survives it. The share icons beside the Stream buttons are gone — the URL is
  the share link now — while the per-incentive ones stay.
- **The donate amount step waits for a Stream.** With no Stream chosen, the amount
  panel no longer shows with both actions disabled; it appears the moment a Stream
  is chosen, at once on a one-Stream Event.
- **The sticky pool bar shrinks while pinned.** Full size at its normal position, one
  row of about the Review button's height when pinned: the three pool switches keep
  their meters and Pool states, and one action stays — Review, or "Raise my
  donation" while over budget. Nothing below jumps at the shrink.
- **The over-budget state takes the warn tone.** The clashing error red becomes the
  per-theme warn tone (WCAG AA text contrast in every theme and season variant), the
  state is marked "!" so it never relies on colour alone, and the ink on the accent
  fill — the category switch and the Stream buttons — is the CTA ink: the #529
  contrast finding cannot come back (black is only 3.6:1 on the winter light accent).
- **The top bar fits a 320px viewport.** The navbar row (mark, links, donate, account)
  overflowed ~33px sideways at 320px on every page; its spacing tightens below `sm`.
- **The pinned bar's raise action keeps its object.** The compact over-budget action read
  "Raise" below `sm` — a bare verb with nothing to act on. It now wraps as "Raise my
  donation" (the amount stays in the screen-reader name and in the banner); from `sm` up
  it keeps the full "Raise my donation to $X".

## [0.31.0] — 2026-12-24

### Added

- **E2E harness and staging probes are tracked in the repo.** `tests/e2e-harness/` holds the
  sandbox Compose stack, its runner scripts and the incentive matrix, and `staging/` holds the
  staging-host deployment and probes. Both were an untracked folder beside the checkout (now
  gone), so clones, worktrees and agents could not find them. The captured callers run against
  the current target contract (`/targets`, `FundTarget`, `kind: 'TARGET'`).
  `scripts/check-e2e-callers.py` replaces the patch-based caller check, whose patch had already
  drifted from the callers it validated.

- **Feature: the webhook queue gauges carry the Destination's `payload_format`**. The five
  `dono_webhook_*` series are labelled `NATIVE` or `TILTIFY` alongside `destination_type`,
  so two Destinations on the same transport (e.g. two `RABBITMQ` ones) are tellable apart
  in the overview panels. The reference stall alert is unchanged: it joins on
  `destination_id` only.

- **Crew Corner import**: `npm run import:crew-corner --workspace server` creates
  a dono Event, its Crew Corner schedule Channel and the incentive proposals of
  a Crew Corner event (approved and shortlisted by default, `--statuses` widens
  it; goals → Targets, bid wars → Polls, naming/chain/other → Rewards).
  Imported incentives start inactive and are stamped with their Crew Corner id,
  so re-runs update only imported rows. Operating procedure:
  `.agents/skills/crew-corner-import/SKILL.md`.

- **Feature: Service tokens with permission scopes (#561, ADR-0016).** A machine consumer
  now authenticates with a named, scoped, revocable **Service token**
  (`Authorization: Bearer svc_<id>_<secret>`) instead of borrowing an operational key: each
  of the 34 **Scopes** (`admin:donations`, `moderator:polls`, `feed:read`, `metrics:read`, …)
  names one surface-resource, and a route reached under a Scope the token does not carry
  answers 403 `Scope required`. Admins mint tokens at `/admin/tokens` or
  `POST /api/admin/tokens`; the secret is disclosed once at create and once at rotate, is
  stored hashed, and a token is revoked or rotated without a redeploy. Token management
  takes no Scope, so no token can widen itself. The four env keys
  (`key_admin_`/`key_mod_`/`key_metrics_`/`key_feed_`) stay as break-glass with their class's
  full permission; `METRICS_API_KEY`/`FEED_API_KEY` no longer disable their surface while a
  live Service token carries its scope. Request logs and traces carry the token id and name
  (never the secret) and `last_used_at` is written at most once per minute. A router-stack
  test fails any gated route that declares no Scope.

- **The demo seeds a campaign-shaped sample set instead of test fixtures.** `seed-dev.sh`
  now models the real W2026 incentive sheet. Rewards are the sheet's per-unit perks — the
  $10 pets in units of a hundred, the $15 badge, the $50 Crochet Chocobo with its staff
  label — with the two Tiltify merch items kept for the shipping demo. Naming is a Poll,
  not a bought Reward: a closing base-name choice and a shared party-name choice list the
  candidate names as options, and "Name the Trainer" takes 10-character write-ins that a
  moderator approves. The other two polls are the sheet's closing language and
  character-colour choices, and the four targets are its showcase unlocks ($100–$1,000,
  named for the outcome, "If met, …"). A fifth target, "1v1 Multiplayer Match", is seeded
  disabled so the inactive state is covered: staff lists show its toggle, the donate flow
  never offers it, and the simulator's discovery skips it. Each Channel also gets a Default target list, so
  unallocated target-Pool money demonstrably auto-allocates, and the single $5,000
  milestone becomes a $5,000/$10,000/$25,000/$100,000 Event ladder. The seed shell test
  follows the new fixtures.

- **The simulator runs clean against the new sample set: open incentives only, and a
  corrected pledge review is confirmed.** `discover()` now catalogs only incentives that
  can still accept money — a sold-out reward (including exhausted variant sub-caps), a
  completed target, an ended or disabled poll is skipped — so a long-lived demo no longer
  re-picks items the server will always reject until the next reset. Refs stay numbered
  from the raw endpoint lists, so closing one item does not re-point a replayed decision
  log. The pledge path now confirms the server's corrected review once when the plan
  drifts (auto-allocation to the Channel's Default target list is not part of the pure
  shared plan) and records `plan corrected by review` on the outcome; a 409 without a
  corrected plan is still a rejection. Against the seeded demo this removes every
  rejection except the intended "insufficient balance" ones.

- **The seeded T-shirt sells in five sizes (#67).** `seed-dev.sh` gives the
  "ESA T-Shirt" a `size` option set (S, M, L, XL, 2XL), one variant line per size on
  the shared 500-unit pool, so a tester picks a size in the donate flow and the cart,
  pledge plan and staff claims lists show `ESA T-Shirt · Large`. The demo's physical
  pledge now names the Large variant — a reward with variant rows sells only those
  units — and the seed shell test seeds the same sizes.

- **Fix: the pending donation review names every Pool line instead of showing a raw
  id** (#FB-33150ba2). The read-only review of a pending pledge rendered the Rewards
  Pool row with the reward's UUID — display names lived only in the browser's local
  draft, which the immutable server plan never carried. Each planned line's display
  label (reward title with its variant options, target or option name) is now
  captured at plan time in `plan.selections[].label`, so the review shows names on any
  device; the Channel line shows the channel name too. The exact plan comparison
  ignores labels, so corrected plans still round-trip.

- **Feature: a Stripe payment names the donation it paid and the physical items it ships.**
  Every physical reward line is its own zero-amount Stripe line item
  (`Race Tee (colour=Black, size=Large)`, quantity, `metadata` `reward_id`/`variant_id`),
  and the same rows render as the shipping list under the charged line item and on the
  PaymentIntent — so a packer reads what to send from the Stripe dashboard, where the
  shipping address lives, and a Stripe-side report can join the items to that address.
  The money stays on the one "Donation to Event name" row: item prices never sum to the
  charge (Wallet funding and top-ups). Only physical rewards appear: digital rewards,
  votes, entries and targets never ship and stay on their own records, and a pledge with
  nothing to ship gets no rows and no description. The verified paid notification writes
  the recorded `donation_id` onto the PaymentIntent metadata once intake has created the
  donation (the row exists only after payment); a failed tag write is logged and never
  undoes, replays or reverses the recorded payment. The text is fitted to Stripe's
  1,000-character PaymentIntent description limit and carries no money, no comment,
  email, address or claim answer (ADR-0015).

### Fixed

- **A Service token can no longer widen itself into an admin (ADR-0016).** The donor list
  no longer returns magic tokens, `simulate-donation` omits the donor's token when a Service
  token calls it, and changing a donor's role, regenerating a donor's token or creating a
  MODERATOR/ADMIN donor is refused for every Service token. Starting or previewing a Stripe
  Payment refund on a claim now needs `admin:payment-refunds` instead of `admin:claims`.
  Request logs now carry the Service token's id and name (the field was always empty), and
  a token created at `/admin/tokens` stays valid through the end of the chosen expiry day
  instead of ending at its first minute UTC.

## [0.30.0] — 2026-12-22

- **Fix: the pre-commit hook handles staged paths that contain spaces.** lint-staged
  ran its generated command strings through a shell with the filenames joined
  unquoted, so a worktree path such as `tests review/` split into two arguments and
  prettier and eslint rejected both fragments, failing every commit made from that
  worktree. The prettier and eslint tasks now single-quote each filename, with POSIX
  escaping for embedded quotes.

- **Fix: the frontend image scans clean at HIGH/CRITICAL again.** The nginx runner
  base shipped `busybox` `1.37.0-r32`, whose `busybox`, `busybox-binsh` and
  `ssl_client` packages carry two HIGH CVEs (CVE-2026-124747, CVE-2026-38754,
  both fixed in `1.37.0-r35`); the image's CVE floor bump now installs
  `>=1.37.0-r35` of all three.

- **Feature: PATCH writes for incentives and milestones** (#549). New
  `PATCH /api/{admin|moderator}/{rewards|polls|targets|milestones}/{id}` changes only the
  fields in the body, so a `{ "is_active": … }` body toggles an incentive at its source for
  Kollekt's Activate/Deactivate control without clearing `quantity_total`/`image_url`,
  resetting poll settings or replacing variant rows — with the same side effects and
  lifecycle messages as the same change through `PUT`. Unknown fields and an empty body are
  400s, never a silent no-op. `PUT` keeps its full-desired-state semantics.

## [0.29.1] — 2026-12-22

- **Fix: the share button clears its "Copied!" reset timer on unmount** (#540). A reset
  surviving the component fired after test teardown and failed the container test run
  ("window is not defined") even with every test passing. Repeat copies now replace the
  pending reset instead of stacking another one.

- **Dependencies**: jsdom 24 → 31.3 in the client test environment, clearing the parse5
  denial-of-service advisory (CVE-2026-133245 / GHSA-wp8c-jm64-5g84) that failed the
  `trivy-fs` scan. No production dependency changes. The client tests now pin what jsdom
  31 resolves by itself (the default theme, accessible-name word separators, Blob object
  URLs and `var()` in computed styles) instead of inheriting jsdom 24's blanks.

## [0.29.0] — 2026-12-22

- **Feature: moderators can edit and deactivate milestones** (#536). The new
  `PUT /api/moderator/milestones/{id}` has the admin route's body semantics (`is_active`
  in the body, undefined fields unchanged), so Kollekt's Activate/Deactivate control can
  toggle a milestone at the source with the moderator key. Create, list and delete stay
  admin-only, and milestones of an ended Event stay read-only.

## [0.28.0] — 2026-12-21

- **Fix: release blockers from the `dev` review** (#531). A follow-up migration rewrites
  `GOAL`/`goal` in stored pledge plans and pool-credit batches, so a pledge confirmed
  before the goal → target rename and paid after it is still fulfilled. A donation
  draft saved before the rename is read as targets instead of being dropped. Moving a
  Channel that owns only milestones to another Event returns 409, not 500. Clearing an
  in-cart target amount shows the cart amount again instead of a blank field.

- **Fix: the review findings on the pool switch, the empty-pool glow and the clear
  controls** (#529). An over-budget category button keeps readable text on its accent
  fill (the danger colour stays in its bar and in the alert below it), an unselected
  pool's bar reads muted so the selected one is the accent one, nothing glows before the
  pledge plan loads, and a clear the cart refuses (pending pledge, request in flight,
  catalog refresh) now leaves the staged edits and typed amounts in place instead of
  half-clearing the card. The lists' helper text follows the ADR-0011 fallback chain and
  the `CONTEXT.md` terms (Default target list, Unused pool money, Wallet credit).

- **Feature: clear a category's draft picks in one action** (#518). Polls get a per-poll
  control beside "Confirm this poll": "Discard changes" drops staged edits back to the
  committed state, "Reset poll" also removes that poll's votes and its write-in from the
  draft cart, and when a poll has both, one click covers both. Rewards and targets get
  "Clear rewards" / "Clear targets" in their list headers — their rows keep the per-row
  Remove, this is the one-action form. Each control is disabled when there is nothing to
  clear and names its poll for assistive technology (`Reset votes in <poll title>`).
  Nothing is charged: the pledge is still a draft. The lists' helper text now says where
  cleared money goes: it stays in the poll Pool (topping up your other poll votes, never
  your targets), it goes to the Channel's default target for targets, and it stays in the
  reward Pool for rewards (not returned as wallet credit).

- **Feature: the category switch on the donation page is also its pool meter** (#517). On
  the "choose incentives" step, the Rewards / Polls / Targets buttons now carry each pool's
  `$used / $total` and its bar, so one row both switches category and reports the pools
  instead of two rows naming the same three categories. The selected category keeps the
  accent fill, all three pool states stay visible without switching, an over-budget pool
  keeps the danger colour on its own tab, and a pool with nothing allocated glows at its
  trough (a new `--glow-empty` token, so each theme colours it) so the pools the donor has
  not used are the ones that catch the eye. The control is now `aria-pressed` buttons in a
  labelled group rather than a `tablist`, because a meter nested inside a tab is
  presentational; each button's accessible name carries its pool, amount used and donation
  amount. Amounts still drop the `/ $total` to its own line below 640px (#515), and the
  label drops the word "Pool" there so it never truncates.

- **Changed: the empty-pool glow lights the trough's interior and pulses** (#517). Review
  of the change above: the glow no longer halos the bar — it comes from inside the trough
  (an inset shadow plus a faint centre wash), so an unallocated pool reads as glowing
  rather than as a filled bar. It pulses on a slow 2.4s cycle with a small opacity delta
  and stays static under `prefers-reduced-motion`, like the other gauges' animations.

- **Fix: the target amount input starts empty like the polls** (#521). On the donation
  page's Targets tab, the amount field no longer shows `5.00` before the donor types
  anything: it starts empty with a `0.00` placeholder, clearing it leaves it empty
  instead of snapping back to `5.00`, and "Add" with an empty amount stages nothing.
  An amount below the minimum shows "Target contributions start at $1.00.", the same
  inline error style as the poll rows. A target share link without `?amount=` still
  stages $5.00.

- **Fix: pool meter amounts stay inside their column on phones** (#515). Below 640px the
  sticky pool summary puts each pool's "/ $total" on its own line under the amount
  used, so large amounts (`$1000.00 / $1000.00`) no longer run into the next pool at
  320–375px. The bars still share one row; 640px and wider is unchanged.

- **Fix: the pool meters line up on narrow screens; the goal category displays as
  "Targets"** (#510). On the donation page's sticky pool summary, "Edit amount" and
  "Review →" now share the top row and the Rewards, Polls and Targets pools take equal
  thirds of their own row below. Labels, `$0.00 / $50.00` amounts and progress bars sit
  on shared rows at every width (below 640px the amounts drop to 14px so they stay on
  one line), instead of wrapping raggedly beside the buttons at ~560px. **Changed:** the
  category word is now "Targets" on every screen — it replaces "Fund goals" and "Goals"
  across the donate flow, help, wallet and receipt screens, the pool-credit screen, the
  admin and moderator screens and their server errors. The word comes from the Tiltify
  `targets` list (the wire's `target` amount field is unchanged).

- **Breaking: the goal vocabulary is renamed to target across the API and database**
  (#510). Routes: `/api/targets`, `/api/admin/targets`, `/api/moderator/targets`,
  `/api/pledge/default-target/:channelId`, `/api/lookup/target/:id`. Fields and values:
  `default_targets`, `total_targets`, `target_id`, `kind: "TARGET"`, `category: "target"`.
  Database: `FundGoal`/`ChannelDefaultGoal` become `FundTarget`/`ChannelDefaultTarget`
  and `goal_id` becomes `target_id`; the migration converts stored kind and category
  values. The `auto-goal-fallback` feature flag becomes `auto-target-fallback` (its
  toggle state is kept), so its seed variable is now `SEED_FLAG_AUTO_TARGET_FALLBACK`.
  Deprecated aliases: the old route paths, the `/goals` page and `?goal=` /
  `?tab=goals` links still work. Old field and value names have no alias — callers
  must update (see `docs/api-consumers.md`). The Tiltify-compatible wire is unchanged.

- **Review rows show the auto-topped-up total** (#507, follow-up). A selection with an auto
  top-up reads "$entered + $auto auto = $total" at review, so the donor sees what the
  selection receives. One note per Pool explains "auto" (assigned automatically from the
  unused Pool, in proportion); rows drop the "(locked)" tag and per-row note.

- **Old and new totals on staged votes and target contributions** (#507, follow-up). While the
  donor has an amount pending for a poll option or target, its total reads "$old → $new".
  The total and the bar preview count only the amount the donor entered; the auto top-up
  from the unused Pool is shown at review. In polls the new total sits in the same
  right-aligned column as the other options' totals, with tabular digits so they line up.

- **Poll bars rescale while the donor votes** (#507, follow-up). While the donor enters votes,
  every bar in the poll scales to the projected leader: a vote that overtakes the leader becomes
  the new 100% and the other options shrink to match. The staged vote's preview is drawn
  stronger, with an accent edge, and the empty trough is lightly tinted on dark grounds so it
  stays visible.

- **Poll bars fill relative to the leading option** (#507). On the donation page's polls tab,
  the leading option fills 100% and the others are proportional to it (tied leaders all fill
  100%); an all-zero poll shows empty bars. The unfilled remainder is an inset, shadowed
  trough in every theme and season. The staged-vote preview projects against the leader after
  the donor's staged votes. Goal and pool-credit bars are unchanged.

- **Fix: "Change event" shows on pinned donate URLs** (#504). With two or more active
  Events, the switch now appears on `/donate/<event>` and `/donate/<event>/<channel>` too:
  after an Event pick, a reload, a `?tab=` redirect or a shared link. Re-picking the bound
  Event from a pinned URL keeps the draft and URL unchanged.

- **Event total on the donation page, behind the `event-total` feature flag** (default off).
  While on, "Raised so far: $X" shows in large type opposite the Event name on the donation
  page (on its own right-aligned line on narrow screens), and small on each Event picker
  card: the Event's money total from `GET /api/campaign?event=<slug>`,
  refreshed every 15 seconds. An increase counts up to the new figure with a coin and "+$X"
  gain; a decrease, or prefers-reduced-motion, changes it at once. Off keeps the donor site
  free of totals, as since #148. `GET /api/feature-flags` gains the `event-total` key.

- **Larger text.** The Tailwind text sizes `xs`, `sm`, `base` and `lg` are one step larger
  (14, 16, 18 and 20px), and `.btrl-button` text is 18px instead of 16px. Spacing and layout
  widths are unchanged. On the donation amount step below 640px, the preset amount buttons
  share four equal columns and the two calls to action use 16px text, so nothing overflows or
  wraps at 375px.

- **Milestones** (#499, ADR-0014 Decision 9). A milestone is a named amount on the Money
  total of an Event or of one Channel; it is not an incentive and has no funding of its own.
  Admins create, edit, deactivate and delete them under `/admin/milestones` until the Event
  ends. New public `GET /api/milestones?event=<id>[&channel=<id>]`. **Changed:** the
  Tiltify-compatible `campaign/{id}/milestones` now serves them instead of `[]` (an Event's
  under the Event only, a Channel's under that Channel only, inactive ones `active: false`).
  No webhook message is emitted for a milestone. The dev seed's "Charity Milestone — $5,000
  Total" is now an Event milestone instead of a goal.: bump the frontend busybox CVE floor to 1.37.0-r35 (two HIGH CVEs))

- **Tiltify compatibility carries every field the bridge returns** (#493, ADR-0014).
  `campaigns/{id}`, rewards, polls, targets and both messages now have the bridge's full
  field set; fields we have no data for carry Tiltify's "none" values. **Changed:** a
  Channel's `team_id` is now `null` and its Event is in `team_campaign_id`, as on Tiltify;
  a Channel's `currency_code` is `null`; an entered amount (reward cost, goal) is
  written without trailing zeros (`"50"`, `"12.5"`); the totals message carries the whole campaign object.
  A contract test compares every route and message with recorded bridge responses.

- **Docs: Tiltify compatibility reproduces the bridge's output** (#491, ADR-0014). Real
  Tiltify lists a team incentive shared with its streams under the team and every stream, as
  we do, so the API is unchanged. The docs had named esa-layouts-v2#9 as the overlay fix, but
  it merged without it: the overlay still shows a shared poll twice and no goals
  (esa-layouts-v2#20). Kollekt fails its sync when two or more Channels list the same shared
  reward or poll (kollekt#53). ADR-0014 also makes every Tiltify-compatible route
  and message carry the bridge's full field set (esa-dono-ui#493). A contract test
  pins the shared lists. `CONTEXT.md` defines Tiltify compatibility and native.

### Upgrade notes

- **The goal → target rename lands with this release** (#510). The migrations rename
  `FundGoal`/`ChannelDefaultGoal` to `FundTarget`/`ChannelDefaultTarget` and `goal_id` to
  `target_id`, convert stored `kind`/`category` values and the `auto-goal-fallback` flag
  row (toggle state kept), and rewrite the stored JSON of a pledge confirmed before the
  deploy (`PendingPledge.confirmed_plan`) and of a pool-credit batch
  (`request_data`/`result_data`), so a pledge confirmed before the deploy and paid after
  it is still fulfilled. The container entrypoint applies them on startup; there is no
  separate backfill to run.
- **Callers must send and read the new names**: `default_targets`, `total_targets`,
  `target_id`, `kind: "TARGET"`, `category: "target"`. The old route paths keep working
  by silent rewrite, and the old field and value names have no alias.
  `docs/api-consumers.md` lists the callers to update.
- **A deployment that seeds feature flags sets `SEED_FLAG_AUTO_TARGET_FALLBACK`** (it was
  `SEED_FLAG_AUTO_GOAL_FALLBACK`); an existing flag keeps the state the migration
  carried over.

## [0.27.0] — 2026-12-13

- **OpenAPI accuracy pass**: `server/openapi.yaml` now documents the real response shapes
  and status codes (donor profile, auctions, staff donations, poll options), corrects
  claims the code does not implement (event name uniqueness, primary channel on create,
  reward/auction `type` validation, claim `quantity` coercion, the pledge 409 body), and
  records reset-on-omit PUT semantics for polls, rewards and auctions.
- **Downstream integration testing checklist**: `docs/integration-testing.md` maps every
  producer situation — donations, moderation, rewards, poll options, goal amounts,
  reversals, lifecycle and delivery semantics — to what Kollekt and esa-layouts-v2 must
  do with it, with triggers and a coverage map of the existing E2E tooling.
- **Donation feed** (`GET /api/feed/donations`, #118): a read-only catch-up surface for
  webhook consumers, on its own `FEED_API_KEY` (`key_feed_<key>`). Items are state
  statements byte-identical to the queued body, cursor-paginated on `(created_at, id)`.
- **Webhook message identity** (ADR-0013): a state statement's `id` is now the Donation's
  or incentive's own id and `created_at` its creation time, so the same state always
  produces the same body and a consumer upserts on `id`. `message_id` stays the
  occurrence id. Change notifications are unchanged.

## [0.26.0] — 2026-12-10

### Added

- **The moderator screens filter incentives per Event and Channel**: a new
  "event filter" in the staff location bar bounds every moderator list
  (rewards, goals, polls, auctions, claims, donations, unused pool money) to
  one Event, and the channel filter narrows within it to what is available on
  that Channel — its own incentives plus the Event's shared ones (ADR-0012).
  With nothing selected, incentives of a deactivated Event stay hidden until
  that Event or one of its Channels is chosen.

### Removed

- **The "back to home" and "log out" buttons are gone from the moderator and
  admin sidebars**: the donor-session logout in the navbar is unchanged.

### Fixed

- **The Stream the donor picks shows in the address bar**: choosing a Stream in
  the donation flow now replaces the donate URL with the pinned Channel form
  (`/donate/<event>/<channel-slug>`), so a refresh, a bookmark and a copied
  link carry the Channel the donor is on. A switch that waits for its
  confirmation leaves the URL on the Channel in use, and a cancelled switch
  leaves it there too. A link-driven selection keeps the URL its link pinned.
- **The donate form keeps working while the 15 s incentive refresh runs**: the
  refresh ran as a foreground operation on a timer, so every tick set the form
  busy for as long as the request took — the fields the donor was typing in were
  disabled (which blurs the focused one and drops the keystrokes that land while
  it is), and the buttons from the amount presets and "Choose incentives" to
  "Add" and "Confirm & pay" were either disabled or silently ignored a click.
  The timer's refresh is now silent: it owns no form state and holds no lock, so
  typing and clicking work throughout. A refresh the donor asked for (and the
  cross-tab one) still holds the structural lock while it runs, and a local edit
  made during any refresh drops that refresh's own result, never the donor's
  text or selections.
- **The demo reset's `feedback`-flag default and feedback-agent pin work on a
  host that cannot reach the backend (#458)**: the flag PATCH is sent from
  inside the backend now (the host cannot resolve `dono-backend` when no port
  is published, so the step only ever warned), and the agent donor is pinned
  through the in-container `preserve-demo-state.ts pin-agent-donor` CLI instead
  of a `node -e` one-liner that plain `node` cannot resolve against this repo's
  `.ts` sources.
- **Claims no longer show another Event's shared rewards under a Channel
  filter**: a claim is filtered by its reward's owner scope (Event first, then
  Channel) like every other moderator list.

## [0.25.0] — 2026-12-10

### Changed

- **A one-Stream Event has its Stream selected already**: entering the donation
  flow for an Event with a single Channel — at `/donate` or at an Event link
  like `/donate/marathon` — now selects that Stream from the start, instead of
  asking the donor to click "Stream 1" before continuing. Events with two or
  more Streams still show the choice, a draft that already names a Stream is
  left alone, and a link naming a Stream that is gone still warns and leaves
  the picker open.

### Fixed

- **The "Live / Up next" strip follows the Event the donor picked**: a donate
  link that names an Event but no Channel (`/donate/winter-2027`) showed no
  schedule whenever more than one Event was active, and a Stream picked in the
  flow never reached the strip. The strip now asks for the Channel and Event in
  context: the pinned link's Channel, else the Stream the donor picked, else the
  Event's primary Channel (its "default" Channel). An unknown or inactive Event
  still renders nothing, and a Channel that belongs to another Event is ignored
  in favour of the Event in context.

## [0.24.4] — 2026-12-09

### Changed

- **The staff screens keep the site nav bar at the top (#467)**: `/admin` and
  `/moderate` now show the same nav bar as the donation flow, so the profile
  icon carries the full account menu — theme settings, the signed-in donor,
  Wallet, Moderate, Admin and Logout (or `login` when signed out) — instead of
  the theme-only staff menu. The staff location bar keeps the page label and
  the moderator channel filter, and the sidebar footer's key `logout` is
  unchanged. The staff nav bar stays out of the browser draft (#193), so its
  donate button is the plain one — as in the donation flow itself.

### Fixed

- **The staff sidebar drops the previous item's highlight when a new screen is
  selected (#466)**: the active mark already moved with the route, but the
  interaction state outlived it — a keyboard-focused link kept its focus ring
  across route changes (a mouse click does not move focus in Safari and Firefox,
  and client-side navigation never clears it), and a tap could leave the hover
  brightening stuck on iOS. Focus that outlives its screen is now cleared in the
  sidebar (the active entry keeps it, so keyboard navigation does not lose its
  place) and the hover brightening is limited to hover-capable pointers, so the
  active gradient is the only persistent highlight.

## [0.24.3] — 2026-12-08

### Fixed

- **Form fields draw their edge again (#461)**: Preflight zeroes `border-width`
  on every element, so the field rule's `border-color` drew nothing and inputs,
  textareas and selects were invisible against the page. The rule now states
  `border-style` and `border-width`, so every field shows the theme's strong
  border in every mode and season; the link-colour focus ring is unchanged.

- **The checkout no longer claims messages are checked by the blocked-word
  filter (#460)**: the message counter under the Message field keeps its `0/500`
  count and drops the trailing notice.

- **Demo resets no longer lose feature-flag toggles, non-demo users and
  feedback (#458)**: `scripts/reset-demo.sh` snapshots the operator state to
  `DEMO_RESET_STATE_DIR` before it drops the data volume and restores it after
  the re-seed — the flag toggles (winning over the seeded defaults), the donor
  accounts no seed created (real testers and staff, with role, wallet credit
  and login token; a stale pledge hold is released back to the Wallet) and the
  feedback queue with its screenshot/DOM-snapshot files and senders remapped by
  email. Demo fixture donors are still re-created fresh and simulator donors
  are still dropped; if the snapshot cannot be taken the reset refuses to run
  rather than lose the state.

## [0.24.2] — 2026-12-08

### Fixed

- **Dependency advisories closed, and the Trivy gate scans dev dependencies too
  (#454)**: `nodemailer` 10.1.4 (three moderate addressparser advisories) and the
  dev toolchain `cross-spawn` 7.1.2, `js-yaml` 4.3.3, `vite` 7.3.8 and `ws` 8.23.1
  — the 14 advisories `npm audit` reported. `trivy-fs` now passes
  `TRIVY_INCLUDE_DEV_DEPS`, so the dev chain it used to suppress can no longer
  hide a HIGH/CRITICAL advisory from CI.

## [0.24.1] — 2026-12-07

### Fixed

- **A seasonal theme no longer flashes the default palette first (#449)**: the
  overlay the last visit applied — `data-season`, and `data-variant` for the
  colourblind palette — is recorded by `src/lib/themeBoot.ts` and replayed by
  `client/index.html` before the bundle runs, so the seasonal colours and the
  seasonal navbar mark paint on the first frame instead of being replaced once
  the `seasonal-themes` flag and the Event list arrive. The recording is keyed
  by the variant it was made for, and `ThemeContext` corrects it as soon as the
  real answer is in.

## [0.24.0] — 2026-12-07

### Added

- **`seasonal-themes` is a feature flag again — the site-wide switch for the
  seasonal look (#443)**: the flag retired with the Event theme in 0.23.0 (#402)
  is back on `/admin/feature-flags` and in the public `GET /api/feature-flags`.
  Off turns the Winter/Summer overlay off site-wide (the Event theme and the
  calendar season alike); on restores the 0.23.x behaviour. Its seeded row is
  served and listed again.

### Changed

- **The colorblind theme variant returns, sourced from the kits' `colour-blind-mode`
  palettes (#445)**: `seasonal` (default), `standard` and `colorblind` are the theme
  choice again. The variant paints each kit's colour-blind palette — Finish Green
  `#6acda4`, Error Red unchanged, and the kit's moved Gold / Royal Purple / Deep Gold /
  Deep Purple roles (CIEDE2000 ΔE ≥ 15 under protanopia, deuteranopia and tritanopia)
  — instead of the previous Okabe–Ito set.

- **Seasonal themes carry their kit's full twelve-role palette (#436)**: text, borders,
  tracks, plates, panels, wells and fields, ink labels, static reference values, warn
  and info tones, and the Deep Purple pressed state now follow each kit's roles
  (Off-white, Keyline Plum, Word Plum, Tick Cream, Neon Lavender) instead of only
  ground/accent/gradient; goal targets render as Tick Cream static values and the
  raised amount as the Gold moving value. FIXED status colours stay untouched.

- **Seasonal theme values follow their brand kits (#436)**: NightDrive's keyline is
  `#07021a`, Ski's CTA is Ski Gold `#0a6e8e`, Beach sits on its `#faf7f2` ground, and
  the light-season inks take each kit's own values (Ski `#0a6e8e`, Beach Keyline
  `#06364a`, links and moving values `#0a7593`), with each kit's button label, hover,
  edge and link colour applied from its `_Palette.json` web block.

- **Theme colours follow the ESA brand kit roles (#436)**: Gold `#fdbb1c` is the moving
  value and the one call to action (money text, CTA fill), Deep Gold `#d09846` is the
  hover and warn tone, the dark ground is the kit's web ground `#141118`, links and
  focus rings take the web tint of Royal Purple, and the primary button is a solid Gold
  CTA instead of the half gradient (which stays separators, nameplates and section
  rules; secondary buttons are Royal Purple).

## [0.23.1] — 2026-12-06

### Fixed

- **The seasonal look is the default theme choice (#402)**: a donor who never
  chose a theme variant now gets the seasonal changes (Event theme first, then
  the calendar season); the opt-outs read "standard" (Event theme, no calendar)
  and "colorblind". Explicit earlier choices keep their meaning.

- **Dead import in the Navbar**: removed the unused `emblemSrcFor` import
  (`navMarkSrcFor` is the one the navbar uses; `Home.tsx` keeps `emblemSrcFor`).

- **The staff Events form sends the Event theme (#394)**: the create/edit modal in
  the admin and moderator Events manager now offers the Event theme (none, winter,
  summer) and includes it in the create/update payload (`null` when none). The
  server has accepted and validated `theme` since 0.23.0; the UI never sent it.

- **The donate flow pins its URL after an Event pick (#399/#400)**: picking an
  Event on the entry screen — including the "Change event" switch (#403) — now
  replace-navigates to `/donate/<event-slug>`, keeping the query (tab/amount).
  A refused switch never navigates.

## [0.23.0] — 2026-12-05

### Added

- **Draft pledge carry-over when the donor switches Events (#403)**: a "Change
  event" control reopens the Event selection screen whenever 2+ Events are active.
  Picking a different Event keeps the donation amount and donor identity and
  removes the old Event's Channel and every selection (shared ones included), with
  one notice naming the old Event. A pending pledge is immutable and never
  switches.

- **Pinned donate URLs, legacy-link redirects and pinned share links (#400)**: the
  canonical donor URLs are `/donate/<event-slug>` and
  `/donate/<event-slug>/<channel-slug>`, and every share button emits them. Legacy
  links (`/donate?channel=`, `?reward=`, `?poll=`, `?goal=`, `?tab=`, and the
  `/rewards`, `/polls`, `/goals` page links) resolve to their Event and redirect
  (replace) to the pinned URL. A link whose target belongs to a non-active Event
  names that Event (via the public resolver) and offers the active one instead of
  a generic "no longer available". An event-level link shows the Stream 1 / Stream
  2 choice rather than guessing, and a pinned URL binds the flow to its Event for
  the session.

- **Donate entry binds the flow to one Event (#399)**: `/donate` opens on an Event
  selection screen (name, theme and stream count per card) when 2+ Events are active,
  enters the flow directly when exactly one is, and shows one closed state with no
  donation controls when none is. The flow stays bound to its Event for the session,
  names it in the header, lists only that Event's Channels as "Stream 1", "Stream 2",
  … and offers only that Event's incentives. Applying the theme is #402.
- **Money totals per Event and Channel on the staff dashboards (#404)**: the admin and
  moderator dashboards gain a Money by Event summary block — each Event with its name,
  lifetime money total and donation count, and each of its Channels beneath with the
  same. Inactive Events are listed too (staff history).
- **Staff money totals per Event and Channel (#397)**: `GET /api/admin/stats` and
  `GET /api/moderator/stats` gain `event_totals` — for every Event its name, slug,
  active state, lifetime money total and donation count, with the same for each of
  its Channels beneath. Money and counts cover COMPLETED + REFUNDED donations only
  (PENDING and CHARGEBACK do not count; an unassigned donation counts toward
  nothing), aggregated from the same stats snapshot with no per-Channel queries.
- **Event theme (#394)**: an Event now carries an admin-set seasonal theme — `winter`,
  `summer` or none — accepted and validated on staff create/update (`none` or null
  clears it, an unknown value is a 400) and included in staff and public Event
  responses. Applying the theme site-wide is #402.
- **Public Event resolver for stale links (#398)**: `GET /api/lookup/:kind/:id`
  resolves a reward, poll, goal, auction or channel id to its owning Event —
  `{ kind, id, event: { id, name, slug, is_active } }` — including inactive and
  ended Events; shared incentives resolve to their Event (ADR-0012). Unknown
  kinds or ids return 404. Nothing else is exposed — no donor data, no staff
  data, no amounts.

### Changed

- **The Event is named wherever money is committed or recorded (#401)**: the review
  step shows "You are donating to <Event name>" (with the Stream) directly above the
  pay button — the button keeps the amount only — the Stripe checkout line item reads
  "Donation to <Event name>", and the wallet email body names the Event.
- **Non-active Events refuse new money (#396)**: new pledges, reward claims, poll votes,
  poll custom entries, goal contributions and auction bids against a non-active (or
  ended) Event return 409. Pool-credit apply stays available on a non-active Event
  until Event end (unchanged). An unchannelled donation routes to the sole active
  Event's primary Channel only when exactly one Event is active; with 0 or 2+ active
  Events the intake returns 400 instead of recording an unassigned donation.
- **Public donate lists return only active-Event rows (#395)**: `GET /api/channels`,
  `/rewards`, `/polls`, `/goals` and `/auctions` no longer return rows of an inactive
  Event — an inactive Event loses its channels and incentives on the public catalog.
  Staff (admin/moderator) lists and the Tiltify-compatible `/tiltify` API are unchanged.
- **Seasonal themes follow the seasonal brand kits (#324)**: the Winter and Summer overlays
  now take their colours from the ESA Winter / ESA Summer brand kits in `marketing` — one
  kit theme per mode: Winter = Aurora (dark) and Ski (light), Summer = NightDrive (dark)
  and Beach (light). Each overlay uses that design's theme ground, word-sheen gradient,
  outline ink and neon-ring accent, and while a season is live the homepage emblem and the
  navbar mark swap to the same kit's — the Emblem on the homepage, the Cube in the 40 px
  navbar slot, since the kits set an 80 px minimum for the Emblem.
- **Event theme site-wide; `seasonal-themes` flag retired (#402)**: the bound Event's
  admin-set theme (`winter`/`summer`/none) now sets `data-season` site-wide and
  overrides the calendar season — with no bound Event the single active Event's
  theme applies, and none falls back to the calendar (`seasonal` variant, as
  before). `default`-variant donors now see the Event theme too; `colorblind` never
  takes a seasonal swap. The `seasonal-themes` feature flag is retired: it is no
  longer served, seeded or listed (its seeded row stays as migration history) — an
  Event without a theme is the escape hatch.
- **Moderator stats omit per-Channel totals**: `GET /api/moderator/stats`
  `event_totals` rows no longer carry `channels`; per-Channel stats stay on
  `/api/admin/stats`.

### Fixed

- **Home page emblem fills its column and follows the theme**: the emblem scales to the
  column (up to 384px instead of a fixed 192px), shows the light-background emblem in
  light mode as the navbar does (#198), and both emblem SVGs crop their empty margin so
  the mark fills its box.
- **Smoke test creates the live Event world before donating (#396)**: `scripts/smoke-test.sh`
  onboards one active Event with an active primary Channel through the admin API
  before the end-to-end donation, so the container acceptance gate exercises the
  sole-active-Event routing instead of failing the unchannelled 400.
- **Event theme docs match the variant-gated fallback (#402)**: the OpenAPI descriptions
  and the Prisma schema comment no longer claim that the calendar season applies when
  the Event theme is none — `seasonal` falls back to the calendar season, `default`
  stays base.
- **Legacy donate links pin the sole active Event (#400)**: a target-less legacy
  link (`?tab=`, or the `/rewards`, `/polls`, `/goals` page links) now redirects
  (replace) to the pinned `/donate/<event-slug>` URL when exactly one Event is
  active and the session is not bound to another Event — every legacy shape now
  reaches its pinned URL.
- **A stale session binding no longer blocks the pinned redirect (#400)**: when the
  session's remembered Event is no longer active and exactly one Event is, a
  target-less legacy link still redirects to that Event's pinned URL.
- **Ended-Event 409 coverage on every spend entry point (#396)**: server tests
  now refuse an ended Event with 409 at each entry point — reward claims, poll
  votes, poll custom entries, goal contributions and auction bids — matching the
  issue's test matrix (pledges already covered it).
- **Paid Stripe checkouts recorded when routing is ambiguous**: with zero or 2+
  active Events, a paid Stripe (or wallet) donation without a channelled pledge is
  recorded unassigned for an admin to route, instead of failing the webhook with
  400/500. Admin-recorded donations still get the 400.
- **Donate flow review fixes (#426)**: the page no longer crashes when the browser
  blocks session storage; a pinned link to an inactive Event shows the Event
  choice instead of an empty Channel list; an Event switch refused while a request
  is in flight no longer re-themes the page; switching Event keeps the donor's
  comment; the Event cards drop a `data-season` attribute that never styled them.

## [0.22.1] — 2026-12-03

### Fixed

- **Donate flow highlights the selected preset amount (#390)**: in the "How much?"
  step, the $5/$10/$25/$50 preset buttons now show which one is selected (matched by
  value, so a typed "10.00" highlights $10) and clear the highlight for custom amounts.

## [0.22.0] — 2026-12-03

### Added

- **Reward variants and quantity caps (#67)**: a reward can define option sets (size,
  color, …) whose combinations are distinct draft pledge lines — each with its own
  quantity, never merged across combinations. Staff manage option sets and per-variant
  stock sub-caps in the reward editor; the donor storefront picks a variant before
  adding it to the draft pledge, and fulfilment stamps the claimed variant on every
  claim row. Two new reward limits cap units per sellable unit: `max_per_donation`
  (per donation or claim request) and `max_per_account` (per donor, lifetime — every
  claim row counts, even reversed ones). Variant-less rewards and existing rows are
  unchanged: both limits default to uncapped and variant stock layers on the shared
  pool.

### Fixed

- **OpenAPI documents the unified spend-reversal refusals (#350)**: admin reverse-spend and
  its preview, and moderator unused-pool-money undo, now list the 409 (already reversed, claim
  not pending, chargeback, REQUESTED refund), 404 and 400 responses they return. Docs only.
- Docs point at `ProfileMenu.tsx` instead of the removed `UserMenu.tsx`.
- **Reward variants must match the reward's option sets (#67)**: when a reward has
  `option_sets`, every variant must name exactly those sets and use one of each set's
  values, or the save is rejected (400). Changing `option_sets` without resending
  variants is rejected (409) if existing rows no longer conform. A reward without
  `option_sets` is unchanged.
- **The quantity stepper counts sibling variants against shared stock (#67)**: the draft
  stepper, the Add button and the review repair now subtract the units a reward's other
  variant lines already take from the shared pool, so the draft total no longer exceeds
  stock and gets silently clipped at staging. Per-donation and per-account caps stay per
  variant.
- **A blank option-set row no longer blocks saving a reward (#67)**: the reward editor now
  drops option-set rows with no name or no values from the payload, the same rule
  "generate combinations" uses, instead of sending them for the server to reject (400).
- **Applying pool credit validates variant picks against shared stock and the per-account
  allowance (#67)**: picks of different variants of one reward are now summed against the
  reward's shared remaining stock, and each pick is checked against the donor's remaining
  per-account allowance, before any draw. An over-stock batch answers 409 "refresh and
  review" instead of a misleading 400 "Reward sold out" from mid-batch.
- **Adding the first variants to a reward can no longer strand pending pledges (#67)**: a
  reward with variant rows has no variant-less base unit, so a still-fulfillable pledge line
  holding the reward without an option was paid for and never fulfilled. Saving the first
  variants now answers 409 while such a pledge exists, and a saved draft line without an
  option for a reward that now has variants is dropped with "Choose an option".
- **Swapping reward variant labels in one save no longer fails (#67)**: updating kept
  variant rows one at a time let the first row take an `options_key` another kept row still
  held, so a swap or rotation hit the unique index and answered 500. Changed keys now move
  to temporary keys first, then to their final values; row ids and claims stay attached.
- **Reward variant removal is blocked while a pledge can still be fulfilled (#67)**:
  removing a variant only checked OPEN and PAYMENT_REVIEW pledges, so a POOLED pledge
  already EXPIRED or CANCELLED (which a late Stripe payment still fulfills) lost its
  `variant_id` to `SetNull` and the paid reward line was skipped. Removal now answers
  409 for any pledge that can still be fulfilled; deactivate the variant instead.
- **Public reward catalog ignores a stale or expired credential**: `GET /api/rewards` served
  a 401 for an unknown, rotated, revoked or expired `dono_session`/token, so the donate
  page failed to load for such donors. It now answers 200 with the catalog and no
  per-account allowances; a frozen account is still refused (403).
- **A reward with only inactive variants is not offered as a plain reward (#67)**:
  `GET /api/rewards` returned only active variant rows, so such a reward looked
  variant-less and could be added, then failed with 400 (wallet claim) or was dropped from
  the pledge (409). It now returns every variant row with `is_active`; the donor catalog
  shows the reward as unavailable and a share link to an inactive variant is refused.
- **Staff account menu no longer offers "login"**: the admin and moderator location bar
  rendered the profile menu without a donor, so a signed-in operator saw a `login` link that
  left the dashboard for `/wallet`. The menu now takes an explicit `variant`: staff surfaces
  show the theme settings only, and the site navbar always passes the donor together with a
  working logout handler.
- **Moderator banner route no longer returns donor email (#354)**: `updated_by` is now an
  opaque label (`admin`, `moderator`, or `moderator:<id prefix>`); emails stored by earlier
  versions are redacted on read.
- **Per-account reward cap enforced at staging (#67)**: a guest pledge is checked against
  the claims of the donor its email maps to (as intake resolves it), and units on that
  donor's other unfulfilled pledges now count, so a donor can no longer pay for units
  that fulfillment would skip. Reversed claims still count.

### Changed

- **Banner code has one source per shape (#358)**: the 500-character banner limit is
  shared from `@dono/shared`, the moderator preview uses the real banner's level styles,
  localStorage reads and writes go through one defensive helper, both auctions pages
  share the flag-off notice, and `GET /api/banner` uses the shared route error helpers
  (an unexpected failure now answers `Internal server error`, still a 500).
- **`CAMPAIGN_POLL_MS` is renamed to `BANNER_POLL_MS` (#355)**: the client constant
  only sets how often `BroadcastBanner` re-reads `GET /api/banner`, and "campaign" is
  not the glossary term for it. Same 15 s interval; no behaviour change.
- **One source for balance-adjustment types (#360)**: `@dono/shared` now holds the
  `BalanceAdjustment.type` values, the types the admin adjust-balance route accepts, and
  a typed `Record` from reversal status to adjustment type. No behaviour change.
- **Banner level and donation status use the shared unions** (no behavior change):
  `setBanner` takes a `BroadcastLevel`, checked at the route by the new
  `isBroadcastLevel` guard; `countsTowardTotals` drops its `DonationStatus` cast; the
  client derives its Wallet refund / Chargeback status type from `DonationStatus` (#356).
- **One intent-level donation re-publish interface (#351)**: callers now run
  `publisher.republish(ids, change)` or `publisher.republishSpend(category, rows, change)`
  instead of hand-writing the snapshot, mutate, publish bracket. `republishSpend` derives the
  donation ids from the spend rows (a claim includes its Pool-credit funding donations)
  through `spendFundingDonationIdsTx`, the one derivation. No behaviour change: identical
  messages are still suppressed and forced re-publishes stay where they were.
- **Shared domain unions and feature-flag names (#353)**: `Role`, `UnusedCategory`,
  `WebhookMessageType` (with `WEBHOOK_MESSAGE_TYPES`) and the feature-flag name catalog
  (name plus public/private) are defined once in `@dono/shared`; server and client import
  them instead of keeping copies. Internal refactor, no behaviour change.
- **Incentive routes are mounted once for admin and moderator (#349)**: the reward,
  poll, goal and auction routes that were duplicated in `admin.ts` and `moderator.ts`
  now live in `server/routes/incentiveRoutes.ts`, as Channels and Events do in
  `identityRoutes.ts`. Internal refactor; paths, status codes and response shapes
  are unchanged.
- **One row-reversal plan for spend-reversal preview and commit (#350)**: the admin
  reverse-spend preview and `reverse-spend` now share `planSpendReversalTx`, which loads the
  row, resolves its funding donations once and applies every guard, so the preview can no
  longer offer what the commit refuses. Refusals are unified (no client code depended on the
  old values; the claim tooltip in `AdminDonors` already matches):
  already-reversed claim, vote or contribution is now 409 `Claim|Vote|Contribution already
reversed` (reverse was 400 `... already reversed`, preview 409 `Already reversed`);
  a fulfilled claim is now 409 `Only pending claims can be reversed; mark fulfilled claims
pending first` (reverse was 400 `Cannot reverse fulfilled claim; mark it as PENDING first`);
  a missing row is now 404 `Claim|Vote|Contribution not found` on preview too (was `Spend
record not found`); an invalid `spend_type` on preview is now 400 `Invalid spend_type. Must
be claim, vote, or contribution` (was 404); the preview also checks the donor exists
  (404 `Donor not found`); claims in any other non-PENDING status are refused 409 on both.
- **One Incentive eligibility rule for client and server (#348)**: whether a reward, goal,
  poll, option or write-in is still fundable now lives in `@dono/shared`
  (`incentiveEligibility.ts`). The donor draft repair, pledge staging, pooled fulfilment,
  spends and the unused-pool and pool-credit checks all ask it instead of keeping their own
  copies. A poll is ended when `now >= ends_at`, everywhere; the previous copies already agreed
  on this boundary, so behaviour and error messages are unchanged.
- **Spend functions name their funding source (#352)**: `claimRewardTx`, `votePollTx`,
  `proposeCustomEntryTx` and `contributeGoalTx` take one explicit `SpendFunding` (`wallet`,
  `legacy_pledge`, the donation's own `pool`, or Pool `credit`) instead of an optional `pool`
  where "absent" meant Wallet. A Wallet spend now checks the ADR-0012 Channel scope inside the
  module, so the routes no longer call `assertWalletSpendScopeTx`. Pool mode also rejects a
  donation with a `REQUESTED` Payment refund like the other modes (defensive: no live path
  reached it). No HTTP change.

- **Simulator and dev seed cover reward variants (#67)**: the seeded platform
  simulator picks one variant per reward claim line and sends it on direct claims
  and pledge items, so runs exercise variants and hit the quantity caps naturally.
  `seed-dev.sh` creates a "Commemorative Badge" reward with three finishes (one
  with its own stock sub-cap) and both caps, plus one variant claim for the donor
  and staff claim views.

## [0.21.1] — 2026-12-01

### Fixed

- **react-router is patched to 7.18.5**: Trivy flagged `react-router` `7.18.2`
  with two HIGH CVEs — CVE-2026-139995 (unauthenticated denial of service) and
  CVE-2026-139996 (prototype pollution via vendored turbo-stream) — in the
  backend image and `package-lock.json`. The patch release `7.18.5` fixes both;
  `react-router-dom` moves to `7.18.5` with it. No code changes.

### Changed

- **One profile menu for theme settings and login (#344)**: the donor navbar and the
  staff location bar now carry a single account icon at the top right. The theme
  settings and the login entry (or the signed-in donor's Wallet / Moderate / Admin /
  Logout links) live inside it instead of sitting inline in the navbar.

## [0.21.0] — 2026-12-01

### Added

- **Theme variants: default, seasonal or colourblind (#330)**: the user-facing theme
  choice is now a single control with exactly three options, replacing the
  Winter/Summer season picker. `seasonal` keeps the calendar-driven seasonal overlay
  (still governed by the site-wide `seasonal-themes` flag), `colorblind` swaps the
  status palette onto the colourblind-safe set (vermillion danger, blue ok text,
  amber warn) in both light and dark mode, and `default` is the base theme. The
  light/dark/system mode selector is unchanged, the previous season preference is
  migrated, and a client test covers the new options.

### Fixed

- **/help no longer promises Google/Twitch wallet sign-in (#134)**: the "Wallet &
  payments" section said "You can also sign in with Google, Discord, or Twitch"
  while `/wallet` only offers Discord; the copy now names Discord only.

## [0.20.0] — 2026-12-01

### Added

- **Seasonal themes (#324)**: Winter and Summer overlays on top of the light/dark
  mode, tinting accents, gradients and backgrounds while text, borders and status
  colors keep their contrast in both modes. Visitors choose `auto` (calendar),
  `off` or a specific season in the theme controls; the per-browser preference is
  stored defensively. A new `seasonal-themes` feature flag is the site-wide switch
  (seeded disabled), and its off state outranks every visitor preference.

## [0.19.0] — 2026-12-01

### Added

- **Light and dark mode (#198)**: a `system` / `light` / `dark` selector in the donor
  navbar and the staff sidebar, persisted per browser and applied through
  `data-theme`-scoped semantic color tokens (the `system` default follows the OS
  preference). `color-scheme` follows the mode so native controls and scrollbars
  match, the navbar shows the ESA emblem designed for the active background, and
  status colors keep their contrast in both modes. A client test guards the token
  layer: new hard-coded colors outside `index.css` / `tailwind.config.ts` fail the
  suite.

- **`auto-goal-fallback` feature flag (#161)** — one global switch for the step
  past the Default goal lists. On (default): goal-Pool money continues to the
  eligible goal closest to completion, own Channel goals first, then shared
  goals. Off: that remainder stays Unused pool money for a moderator to assign
  and `dono_pool_unused_cents_by_channel{category="goal"}` counts it. Default
  goal list entries take money in both modes.

## [0.18.0] — 2026-12-01

### Added

- **Poll option images (#220)** — each poll option can carry an image
  (`PollOption.image_url`, served at `/api/uploads/<uuid>.webp` like reward
  images). Admins set, replace or remove it in the poll admin flow; replacing or
  removing deletes the previous upload. The donor-facing poll list shows the
  image beside its option; options without one render as before.

### Changed

- **Seed docs consolidated (#104)** — `docs/STAGING_SEED.md` is the single source
  for staging and demo seeding and `docs/local-development.md` § Dev Seed for
  local seeding; the two root-level seed notes (the dev-seed summary and the
  staging run instructions) are gone. The merged docs correct the seed's
  `ADMIN_API_KEY` default (`dev-admin-key`) and the banner message format (one
  raw key per line).

## [0.17.0] — 2026-12-01

### Changed

- **Feedback gating uses the shared flag middleware (#95)** — `POST /api/feedback`
  now runs `requireFeatureFlag('feedback')` (the same 404 gate as auctions)
  instead of its own inline check; still before the size gate and multer, so a
  disabled feature never buffers the upload.

- **The banner polls and can be dismissed per version (#101)** — `BroadcastBanner`
  re-reads `GET /api/banner` every `CAMPAIGN_POLL_MS` (15 s, one timer) and a
  dismiss button hides it for the current banner version only
  (`localStorage['dono_banner_dismissed']` = the dismissed `updated_at`); editing
  the banner shows it again to everyone. The dismissal is per browser, not per
  account.

- **The public banner read is `GET /api/banner` (#100)** — it returns only
  `{ id, message, level, updated_at }` (or the all-null shape when no banner
  is active); `updated_by` and `is_active` are never public. It replaces
  `GET /api/campaign/broadcast`, which is removed.

- **The banner is managed at the moderator tier with attribution (#99)** — the
  `/moderate/banner` page (set/update and clear, site-wide note, "last edited
  by" line) replaces the admin broadcast page and routes, which now 404. The
  banner records `updated_by` (the acting moderator's own email, or the
  literal `admin`/`moderator` for the key paths) — visible to operators only,
  never by the public read.

- **Staff auction pages show a hidden-from-donors notice (#96)** — while the
  `auctions` flag is off, `/admin/auctions` and `/moderate/auctions` show a
  small notice (the admin page links to the feature flags page) and keep full
  management available instead of replacing the page.

- **Disabled auctions answer 404 everywhere (#94)** — `GET /api/auctions`,
  `GET /api/auctions/{id}` and `POST /api/auctions/{id}/bid` return 404 while
  the `auctions` flag is off (previously 403), so callers cannot tell the
  feature exists; the client `/auctions` route silently redirects to `/`.
  A migration seeds the disabled `auctions` flag row so it shows up in the
  admin list on a fresh database.

- **Banner clearing is a soft clear (#98)** — clearing the broadcast banner
  (admin delete or an empty PUT message) now keeps the row inactive with its
  message, so the last message can be re-posted without re-typing, instead of
  deleting it. New `server/services/banner.ts` owns the singleton banner
  read/write/validation (used by the seed, the admin routes and the public
  campaign read).

## [0.16.0] — 2026-12-01

### Added

- **Crawler and agent files at the web root**: `robots.txt` opens the public
  pages to search engines, keeps `/admin`, `/moderate`, `/wallet`, `/pledge/`,
  `/api/` and `/traces` out of crawlers, and blocks every known AI crawler
  (training, answer-engine and agent-user agents). `llms.txt` states the rules
  for agents and lists the public pages and anonymous API endpoints. A static
  `sitemap.xml` lists the four static public pages; event and channel URLs are
  not included because they follow the live schedule.

### Changed

- **Admin feature-flag API trimmed to GET + PATCH (#97)** — the per-flag
  GET/POST/DELETE admin routes are gone (flags come from migrations) and
  `PATCH /api/admin/feature-flags/{name}` takes `{ enabled: boolean }` (400 on
  a non-boolean, 404 on an unknown name). The admin page is a list of toggles
  with read-only descriptions.

- **Feature flags load once from a fixed public shape (#93)** — the client
  fetches `GET /api/feature-flags` once at boot through `FeatureFlagsContext`;
  every flag counts as disabled while loading or after a fetch error, so a
  gated feature never flashes on. The endpoint returns only
  `{ auctions, feedback }` instead of every flag row — new flags are private
  until deliberately added there.

### Security

- **The seed's API-key banner is opt-in (#92)** — `prisma/seed.ts` writes the
  public banner with the moderator/admin keys only when `SEED_KEY_BANNER=true`
  and the seed runs outside production (the staging/demo reset scripts pass
  both); otherwise the keys are printed to the console only.

## [0.15.0] — 2026-12-01

### Added

- **SEO and share-preview meta tags** in the page head — a real document title,
  meta description, Open Graph tags and `twitter:card`, so links shared in
  Discord/Twitter/Slack render a preview card (#130).
- **Structured request logging on the backend** — every request logs method,
  URL (sensitive query values like `?token=` redacted), status code and response
  time: JSON lines in production, a concise line in development (`NODE_ENV`).
  `/api/health` is suppressed unless `REQUEST_LOG_HEALTH` is set (#3).

### Changed

- **One shared "latest donation donor name" select** (no behavior change): the
  Prisma select that picks a donor's display name from their newest donation
  lives in `server/lib/donorDisplayName.ts`; the credit sweep and the staff
  claims read use it instead of two inline copies (#107).
- **Donation status and broadcast level values have one home** (no behavior
  change): `@dono/shared` defines `DONATION_STATUSES`/`DonationStatus` and
  `BROADCAST_LEVELS`/`BroadcastLevel`, and the server routes plus the admin and
  broadcast pages import them instead of keeping local copies (#106).

### Security

- **Security response headers on the frontend** — HSTS, `X-Content-Type-Options`,
  `X-Frame-Options` (with `frame-ancestors`), `Referrer-Policy`,
  `Permissions-Policy` and a scoped `Content-Security-Policy`, applied to the
  document, hashed assets, proxied API responses and uploads (#131).

## [0.14.0] — 2026-11-27

### Changed

- **Reversal destinations have one policy** (no behavior change): the preview
  projection and the mutation of a reversed row's funding share one ADR-0011
  §5/6 computation in `reversal.ts`, a terminal status change plans once per
  transaction, and the Wallet-grant rule and the Payment-refund freeze read
  from `poolAccounting.ts` (#295).

- **Reversal workflows are thin modules around the row-return policy**
  (no behavior change): `reversal.ts` splits into `reversalPolicy.ts` (the
  ADR-0011 §5/6 destination policy and row mechanics), `spendReversal.ts`,
  `incentiveReversal.ts` and `walletAdjust.ts`; each module changes for one
  reason, and `unusedPool.ts` no longer imports the terminal-status
  workflow (#301).

- **Tiltify-compatible Event lists now contain the Event's shared incentives**, like
  Tiltify team-level incentives (ADR-0012 rollout step 3); Channel lists keep them.
  Deploy esa-layouts-v2#9 first, or overlays that read both lists show shared polls
  twice. Deploy Kollekt#44 only after this release.

## [0.13.0] — 2026-11-27

### Added

- **The aggregate donation total stays available to API consumers as
  `GET /api/campaign`** (#148 amendment): the donor site keeps no public total
  or goal — the stream overlay owns the public fundraising display — but
  external tools can still read the total. New minimal shape
  `{ "total_raised_cents": <integer cents> }`, same money-total rule as
  `GET /api/admin/stats`. Not compatible with the pre-0.10.0 response (name,
  description, `amount_raised`, `goal`); the new shape carries no goal.

- **`GET /api/campaign` can scope the total to an Event or Channel**: pass
  `?event=<event-slug>` or `?channel=<channel-slug>` (exactly one; both or a
  malformed value is a 400, unknown slugs are 404) and the same
  `{ "total_raised_cents": … }` shape
  returns that Event's or Channel's total. An Event total counts its assigned
  donations; unassigned donations count in the overall total only. Slugs
  resolve whether active or not, like `GET /api/tiltify/campaigns/{id}`.

### Changed

- **The pooled accounting rules have one home** (no behavior change):
  `poolAccounting.ts` now owns allocation liveness, the category budget and the
  REQUESTED Payment-refund freeze, and absorbs `rewardFunding.ts`. Every
  allocation query in the money modules builds its filter from it, so a rule
  change is one edit instead of eleven.

### Fixed

- **The frontend image scans clean at HIGH/CRITICAL again**: the nginx runner
  base shipped `libxml2` `2.13.9-r3`, which carries six HIGH CVEs
  (CVE-2026-86138/86139/86140/86142/86143/11979, all fixed by `2.13.9-r5`);
  the image's CVE floor bump now installs `libxml2>=2.13.9-r5`.

## [0.12.1] — 2026-11-25

### Fixed

- **Feature-flag toggles survive a database-wipe re-seed when the environment
  says so** (follow-up to the nightly staging reset): the seed installs a fresh
  flag with the `SEED_FLAG_<NAME>` initial state (e.g.
  `SEED_FLAG_DONATION_ACKNOWLEDGEMENTS=on`) instead of always disabled —
  previously every nightly reset silently turned toggled flags (and with them
  the donation acknowledgements) back off.

## [0.12.0] — 2026-11-24

### Changed

- **The strip's schedule source is Crew Corner's published schedule API** (#286):
  `GET /api/schedule` now reads
  `{SCHEDULE_SOURCE_BASE_URL}/api/v1/events/{eventSlug}/schedule?source=published&format=horaro`
  (anonymous, published-only) instead of Horaro — Horaro is Crew Corner's
  downstream mirror and is never read donor-side again. A Channel stores a
  `schedule_slug` (the Crew Corner event slug; renamed from
  `horaro_schedule_slug`) plus an optional `schedule_stream_id`; the admin
  fields are "Schedule event slug" and "Schedule stream id". The strip's output,
  cache, poll and hide rules are unchanged. Staging seeds `DEMO_SCHEDULE_SLUG`
  (and optionally `DEMO_SCHEDULE_STREAM_ID`).

## [0.11.1] — 2026-11-24

### Fixed

- **The demo seed now keeps the Channel's Horaro schedule slug** (#148 follow-up):
  `seed-dev.sh` stores `DEMO_HORARO_SLUG` on the demo Channels, so the nightly
  staging reset no longer leaves the "Live / Up next" strip unconfigured (and the
  acknowledgements hidden with it).

## [0.11.0] — 2026-11-23

### Added

- **Brief donation acknowledgements in the donor strip** (#250): after a donation
  that counts toward money totals, the "Live / Up next" strip replaces the schedule
  text in place for a few seconds — "Sam donated $25.00" (hidden or blank names read
  "Anonymous"; donor comments never show) or "N donations in the last minute" during
  a burst — then returns to the schedule. Acknowledgements cover every donation to
  the strip's Event and ride the existing `GET /api/schedule` read (now polled every
  ~15 s), gated by the new `donation-acknowledgements` feature flag, which is
  **off by default** — until an admin enables it, the strip stays schedule-only.

## [0.10.0] — 2026-11-23

### Changed

- **"Live / Up next" schedule strip replaces the public fundraising total** (#148): the
  strip above the navbar shows what is live and what is next from the Channel's Horaro
  schedule (new optional Channel field **Horaro schedule slug** in admin event setup;
  the server fetches `https://horaro.org/esa/{slug}.json` with a ~60 s cache and serves
  the computed slots at `GET /api/schedule`). The homepage hero keeps its name,
  description, logo and the "Donate now" CTA; the raised amount, progress bar and
  "% of goal" are gone. The strip renders nothing whenever the state is unclear (no
  Channel or slug, nothing scheduled, several active Events, failing schedule read).
  Donation acknowledgements in the strip are a later step (#250).

### Removed

- **The public aggregate total and goal** (#148): `GET /api/campaign` and its OpenAPI
  entry are removed (the homepage's static name/description moved into the client) and
  `CAMPAIGN_GOAL_CENTS` is retired from docker-compose, `.env.example` and the docs.
  Donation counting rules, admin accounting totals and `GET /api/campaign/broadcast`
  are unchanged.

## [0.9.0] — 2026-11-22

### Changed

- **Donor copy, label and typography pass** (#80): donor-facing copy is sentence case
  with a 14px minimum text size, and the working labels from the poll-flow and
  reward-claim tickets get their final strings ("Confirm this poll", "Unsaved changes",
  the `Unsaved poll edits` confirmation modal, "Poll votes start at $1.00.",
  "Add write-in", "Add: {title}", "Add reward", `0 / 200` answer counters with
  `(optional; 200 characters maximum)` markers). Copy-link buttons carry per-context
  tooltips and matching aria-labels. Donor copy says "wallet credit" (never "wallet
  balance") and "the link in your donation email" (never "magic link"), the Help page
  is rewritten to the amount-first flow, and the shoutout message counts as a claim
  answer for the 200-character cap (`claimAnswerError`).
- **Donor terminology: donate, Stream 1 / Stream 2** (#73): donor-facing copy says
  "donate"/"donation" (the amount field reads "Donation amount ($)") and no longer
  shows "pledge" or "contribute" — both stay internal domain words. The seeded demo
  channels rename from "Main Marathon"/"Bonus Stream" to "Stream 1"/"Stream 2" (seed,
  staging docs and test fixtures only).

## [0.8.0] — 2026-11-21

### Changed

- **Poll flow redesign** (#76): poll option amounts start empty (placeholder `0.00`,
  plain money text input without number spinners) and stage locally — typing an
  amount selects an option, clearing it stages a removal, and the per-option add
  button is gone. Each poll card has one "confirm this poll" button (working label)
  that commits adds, edits and removals together; staged edits are ephemeral, show
  an "unsaved changes" marker, and are discarded when leaving the polls tab after a
  warning at "review →". Write-in label and amount stage through the same confirm.
  Poll write-ins now default to a 40-character maximum when `max_entry_chars` is
  unset (shared `DEFAULT_MAX_ENTRY_CHARS`; the write-in form and the server both
  fall back to it, and a moderator-set value still overrides).

## [0.7.0] — 2026-11-21

### Added

- **Feature flags**: the seed installs the default flags (`feedback`, `auctions`)
  disabled, so they are visible and toggleable under `/admin/feature-flags`;
  re-seeding preserves operator toggles. Every flag's use and purpose is now
  documented in `docs/admin-event-setup.md` § Feature flags.
- **Reward claim required fields and keyword definitions** (#78): a CUSTOM reward whose
  staff set a Custom Label requires a non-blank claim answer (200-character cap, live
  counter), enforced inline in the reward modal and with a 400 at every claim entry
  point (pledge staging, direct claim, Pool-credit spend). Pool-credit reward picks
  carry the answer per claim (`CreditSelection.claim_data`). The reward card's type
  badge shows the shared digital/physical/shoutout/custom definitions with a "more in
  Help" link; the definitions live in one client constant shared with the Help page.
  The simulator sends answers for labeled CUSTOM rewards.

## [0.6.0] — 2026-11-21

### Added

- **Email/privacy disclosure in checkout** (#81): the checkout email field gets an
  InfoTip explaining how the email is used (identify the donation, take payment
  through Stripe, send the donation email with the wallet link) and stating that it
  is never used for marketing, never sold, and shared only with Stripe. "More in
  Help" links to the Help "your data (gdpr)" section, which gains the promise and
  the full send list (auction offer emails, sign-in links). The InfoTip component
  can now host a link and Help sections have anchor ids.

### Fixed

- Release tooling: `npm run release` rewrites only the workspace versions in
  `package-lock.json`, never a third-party package's own version (which
  desynced `npm ci`), and refuses a bump that would.
- Simulated donations: the admin `simulate-donation` boundary accepts
  `send_email: false` so synthetic donors (the simulator's `@demo.test`
  mailboxes) no longer trigger magic-link emails that bounce against the SMTP
  relay. The token is still returned, so simulation is unchanged; recorded real
  donations keep sending mail by default.

## [0.5.0] — 2026-11-21

### Changed

- **Goals** (#201, #252): every goal write is capped at the goal's live remaining
  target amount. The surplus follows a waterfall: the donor's other goal
  selections in proportion, the Default goal list, the primary Channel's list,
  the eligible goal closest to completion, then Unused pool money. Pool-credit
  fulfillment caps at the pick (the remainder stays credit), moderator
  assignment caps at the target (the remainder stays Unused pool money), and
  Wallet spend caps so the remainder never leaves the wallet.

### Fixed

- Release machinery: `tag-version` promotes the release images itself on main,
  resolves the release tag locally before promotion, and publishes the GitHub
  Release for the version tag (#244, #246, #248).
- Frontend image: bump the libxml2 floor to 2.13.9-r3 (CVE-2026-86144, HIGH).

## [0.4.0] — 2026-11-16

### Added

- **Feedback queue** (ported from the esa-crew-corner feedback bubble): the
  floating donor widget now captures the whole page (html2canvas-pro, with the
  scroll-pin, closed-`<details>` and unsized-SVG fixes), a DOM snapshot with the
  page's live form values, and a bounded diagnostics record (client errors and
  failed fetches; passwords, file inputs and secrets in URLs are never
  captured). Reports persist to a new `Feedback` table with their files under
  `FEEDBACK_DIR` (prod default `/data/feedback`); Discord
  (`DISCORD_FEEDBACK_WEBHOOK_URL`) and staff email (`FEEDBACK_RECIPIENTS` over
  the existing `SMTP_*` relay) are best-effort notifications after the row is
  durable. Admins get a resolver queue at `/admin/feedback` (open/answered/all
  filters, screenshot and snapshot viewers, Handle form) plus a terminal CLI
  (`npm run feedback --workspace server`) sharing the same resolve path.
  Submission stays gated on the `feedback` feature flag and its IP rate limit.
  New environment variables: `FEEDBACK_DIR`, `FEEDBACK_RECIPIENTS`,
  `INSTANCE_LABEL` (passthrough added to `docker-compose.yml`).

### Changed

- **Staff views** (#238): grouped sidebar navigation for admin and moderator
  (overview / event content / money / platform / support) with a distinct icon
  per item, an always-visible location bar (page label left, the moderator
  channel filter right), shared login card and sidebar footer, and the
  `/admin/simulate` route renamed to `/admin/add-donation` to match the nav
  label. No API changes.

### Fixed

- Feedback: never show the captured screenshot back to the sender (#233).
- Demo reset: the baseline restores the feedback agent donor and re-enables
  the feedback flag (#234, #235).
- Frontend image: bump the libxslt floor to 1.1.43-r4 so the cached apk layer
  resolves.
- Dependencies: seven dependencies bumped without code changes (#237).

## [0.3.0] — 2026-10-31

Amount-first donations with independent incentive Pools (#151, PRD-0003). The same
backend image now runs on SQLite or PostgreSQL, selected by `DATABASE_URL`.

**Not in this release:** the Kollekt integration and the overlay prompter rendering are
deferred to those repositories. Shared incentives stay visible through Channel lists, Event
incentive lists stay empty (#204), and a cold cross-Channel pooled-credit reference stays
unsupported until [Kollekt PR #44](https://github.com/esamarathon/kollekt/pull/44) lands. The
corrected 0.3.0 browser matrix has not been rerun, and this entry does not by itself
authorize deployment.

### Upgrade notes

- **Database provider selection:** `DATABASE_URL` now chooses the Prisma client and the
  migration history — an absolute `file:` URL for SQLite, `postgresql:` or `postgres:`
  for PostgreSQL. The target database has its own data: changing the URL does not copy
  data, and SQLite-to-PostgreSQL transfer is not included. PostgreSQL needs permission
  to apply DDL migrations, including trigger functions. See `docs/database.md`.
- **Breaking pledge API change:** `POST /api/pledge` requires
  `pledge_amount_cents`, a stable `draft_id`, and the reviewed `plan`. Old requests
  using `top_up_cents` are rejected. A changed plan returns 409 for confirmation;
  retries with an existing Pending pledge retain its confirmed funding.
- **Ship the complete release between Events.** Follow the write barrier, checkout
  drain, database backup, populated migrations, money checks and correction-publication
  procedure in `docs/deployment.md`. Restore the backup only when the rollback
  checkpoint proves no later writes; otherwise fix forward.
- Old OPEN pledges become EXPIRED. A late payment for an old-shape pledge records
  cash and Wallet credit without fulfilling old incentives; staff see
  `LEGACY_PAID` while the stored status remains EXPIRED.
- Historical `wallet-<uuid>` receipts are corrected to zero money. Shipping is
  extracted only from verified receipt history, outside donation totals; ambiguous
  history remains manual review. Historical refund/chargeback repairs are not automatic.
- Subscribe Stripe to checkout expiry, asynchronous payment success/failure and
  `refund.*`, in addition to completed checkout. Native `donation.updated`
  subscriptions are opt-in; existing Destinations are not changed automatically.
- Coordinate the parent test/staging callers. The
  [Kollekt PR #44](https://github.com/esamarathon/kollekt/pull/44) owner-aware lookup is
  deferred out of 0.3.0: until it lands, a cold cross-Channel credit reference stays
  unsupported, while an unchanged Kollekt keeps reading and claiming through the same
  endpoints. Ordinary Channel incentive
  lists, overlay scope, donation routing and stable IDs remain unchanged.
- **Shared incentives now belong to one Event** (ADR-0012). A migration assigns
  every reward, poll, goal and auction an Event. With two or more Events, a shared
  incentive needs allocations in exactly one of them, or the migration stops and
  changes nothing; `docs/deployment.md` § Migrations lists the query and the fix.
  Staff API creates of shared incentives need `event_id` when two or more Events
  exist. A Channel that owns incentives can no longer move to another Event.
- **Breaking direct Wallet spend API change:** `POST /api/rewards/:id/claim`,
  `/api/polls/:id/vote`, `/api/polls/:id/custom-entry` and `/api/goals/:id/contribute`
  require `channel_id`, like a pledge. Without it they return 400; an unknown or
  inactive Channel returns 404; an incentive not available on that Channel returns 400
  with no Wallet debit. Update callers, including the parent test caller patch.
  Simulator decision logs recorded before this change send no `channel_id`; regenerate them.

### Added

- PostgreSQL support alongside SQLite from one image: `DATABASE_URL` selects the client
  and the separate migration history, so moving to PostgreSQL needs no source edit or
  rebuild.
- Branded Wallet emails with the ESA emblem, a thank-you line and a plain-text fallback.
- Staff can create a Channel with a fixed `id` (a lowercase UUID). The demo seed uses this,
  so a nightly reset keeps the same Channel ids and consumers such as Kollekt do not
  collect a stale Campaign per reset.
- Amount-first donate flow with independent reward, poll and goal Pools, category
  meters, explicit overage correction and a message-only path.
- Browser-local resumable drafts, cross-tab reconciliation and one payable checkout
  per draft. Wallet funding is held until payment or confirmed non-payment.
- Proportional poll/goal auto-allocation and ordered own/shared Default goal lists.
  Unused poll/goal money remains reserved for moderator assignment.
- Per-Event/category Pool credit, with partial cross-Channel or shared-incentive
  spending. Several source donations can fund one whole nonphysical reward claim.
- Admin Payment refunds for eligible unshipped physical claims, with separate
  shipping, proportional Pool shrink and explicit failed-refund recovery.
- Moderator Unused-pool assignment/undo and explicit Event End/Undo, with derived
  credit conversion and reward-credit expiry.
- Staff donation detail, financial previews, refund worklists, pledge reconciliation,
  credit history and source-labelled allocations.
- Separate money, allocation, Wallet, Pool-credit, Unused and refund metrics/stats;
  full-state opt-in native donation updates and scoped ESA incentive lookups.
- `RATE_LIMIT_EXEMPT_IPS`: IPs or CIDRs that skip the global API limit
  (`RATE_LIMIT_API`), for kollekt and the overlay polling the backend directly on the
  private Docker network. Empty by default. See `docs/deployment.md` § Client IP and
  `TRUST_PROXY`.

### Changed

- The seeded simulator pays a pledge that needs new money through admin intake, so it
  becomes a donation with its incentive lines instead of staying open. It no longer
  attempts direct Wallet claims of physical rewards, which always fail.
- Donation money is new cash only. Shipping and incentive allocations are excluded;
  Wallet-only pledges add no money and pooled fulfillment creates no Wallet credit.
- Pooled reversals return category Pool credit or moderator Unused pool money.
  Wallet refunds use the max-rule difference rather than summed category allocations;
  donations without a pledge retain their legacy accounting.
- Claims retain confirmed prices. Payment refunds lower money and pledge amounts
  in place; totals are published whenever counted money changes, not only on status
  transitions.
- Allocation changes republish Tiltify donations under the same ID only when their
  content changes. Multi-source rewards publish one whole entitlement under a stable
  source carrier.
- Incentive titles, prices, targets, Channel IDs and stock are validated. Allocation
  history protects deletion, Channel moves and reward-type changes. Goal completion
  is derived, not manually toggled.
- The homepage fundraising summary uses larger text and wraps totals. Donation links
  say "donate" and "donate now".
- The navbar uses the dark-background ESA emblem instead of "ESA DONO", retaining
  an accessible homepage link.
- Pledge review shows availability notices only for selected poll/goal incentives
  and simplifies unused-Pool explanations.

### Fixed

- The donate review requires an email address before checkout, so a payment is not
  started without one.
- Staff donation lists load in batches below SQLite's bind-variable limit, so lists of
  a thousand donations or more no longer crash the endpoint.
- The donor Wallet hides auction sections while auctions are disabled, and the browser
  tab icon is the ESA cube instead of a missing file.
- The demo reset seeds a backend that is on several Docker networks. It used to join
  their names into one invalid network name, so the reset dropped the database and
  then failed to re-seed it.
- A shared incentive of one Event no longer appears on, or takes money from, another
  Event's Channels: pledges, fulfillment, Pool spend and credit, Unused pool targets,
  Default goals, Tiltify lists/lookups, the donate page and direct Wallet spends apply
  the Event (ADR-0012).
- Downstream consumers get an owner for shared incentives: native `incentive.*`
  messages add `event_id`, and ESA lookups return the Event as `campaign_id` instead
  of `null`.
- Confirmed anonymous display names no longer fall back to private payment-provider
  names in stored donations or outbound messages.
- Wallet refunds return credit instead of taking it away; Wallet-funded receipts no
  longer count the same money twice.
- Direct physical Wallet claims are rejected before credit, stock or claim changes.
  The demo seed uses a cash-funded pledge through simulated settled intake instead.
- Write-in moderation handles all donor/auto funding rows atomically, and paid
  fulfillment safely redistributes selections invalidated by live text policy.
- Staff immediately see definite Stripe refund rejection reasons. Moderator/shared
  responses retain the donor-email privacy boundary.
- Published OpenAPI response/schema descriptions parse correctly, distinguish
  pooled remedies from legacy Wallet credit and support nullable enum values.
  The API document version matches the server package version.
- Rejected async route and middleware handlers no longer crash the backend (#175).
  Failing requests return an error status, unexpected 500s use a generic message,
  and the server continues serving requests. Deletes with allocation history return
  409 with guidance to deactivate instead.
- Demo seeding creates or reuses the Default Event, attaches both Channels and
  activates routing before donations. Failed bootstrap requests stop the script.
- Demo reset requires an explicit admin credential and checks it before deleting
  data when a backend container already exists.
- Backend test images include curl and jq for shell-seed integration tests; these
  tools are not added to the runtime image.
- On the staff poll pages, each poll's "add option" input keeps its own text (#149).

### Security

- Patch libexpat in the frontend image to 2.10.0 (CVE-2026-113351, CVE-2026-117610,
  CVE-2026-118370).
- Require patched libexpat in the frontend image (CVE-2026-77214).
- Update proxy-addr to 2.0.8 and Sharp/native bindings to 0.35.5, including patched
  libvips dependencies.
- Patch body-parser (CVE-2026-111181), follow-redirects (CVE-2026-111755,
  CVE-2026-111756, CVE-2026-116689) and multer (CVE-2026-113872).

## [0.2.0] — 2026-09-29

Outbound webhook queue review and Tiltify compatibility (epic #112, PRD-0002). kollekt
and esa-layouts-v2 can now run on this platform instead of Tiltify and ESATiltifyBridge.

### Upgrade notes

- **Database migrations run on startup and cannot be reversed.**
  - Every id becomes a UUID.
  - Existing Channels join a new `default-event` Event and get the slug
    `channel-<old id>`.
  - Donations get their Event.
  - Back up `/data/dono.db` first (`docs/deployment.md` § Backup).
- **Set `TRUST_PROXY=2` behind an external proxy** (Caddy, a TLS terminator, a load
  balancer). With the default `1`, every visitor shares one rate-limit counter (#140).
  See `docs/deployment.md` § Client IP and `TRUST_PROXY`.
- **New env vars:**

  - `RATE_LIMIT_API` (600/min per IP, on all of `/api`);
  - `TRUST_PROXY`;
  - `SEED_RABBITMQ_*` (staging seed only).

  `RATE_LIMIT_SPEND`, `RATE_LIMIT_AUTH` and `RATE_LIMIT_METRICS` are now passed through
  in `docker-compose.yml`.

- **Moving a consumer from Tiltify:** follow `docs/outbound-events.md` § Consumer setup,
  in this order:

  1. Deploy.
  2. Point the REST URL at `<APP_BASE_URL>/api/tiltify/`.
  3. Switch RabbitMQ.

  kollekt needs esamarathon/kollekt#36 before two Channels of one Event take donations.

- **Webhook Destinations:**
  - `max_attempts` is gone. Endpoint failures retry forever, in order.
  - A Destination with a large backlog sends it all, in order, when it comes back.

### Added

- **Events** (#114, #115). An Event (a marathon) is the parent of its Channels (streams).
  - Every Event and Channel has a slug, and an Event has a primary Channel.
  - `/api/events` lists the public Events.
  - Admin and moderator Event management.
  - Donate URLs are `/donate/<event>/<channel>`.
- **Donation routing** (#115). A donation goes to:

  1. its pledge's Channel;
  2. else its Event's primary Channel;
  3. else the primary Channel of the only active Event;
  4. else it is left **unassigned**.

  An admin assigns an unassigned donation once, from the donations list.

- **Tiltify-compatible webhook messages** (#116, ADR-0009). A RabbitMQ Destination can
  use the `TILTIFY` payload format. It sends:
  - bare Tiltify donations on `<channel-slug>.donation`, with reward claims, poll votes
    and goal contributions;
  - Channel and Event totals on `<slug>.fact.updated`.
- **Hide from overlay** (#116). Moderators can take a donation off the stream overlay,
  and put it back. Native Destinations get `donation.hidden`, `donation.unhidden`, and
  `donor_name`, `donor_comment` and `event_id` on `donation.created`.
- **Tiltify-compatible REST API** at `/api/tiltify` (#117, ADR-0010). It serves
  `campaigns/{id}`, and rewards, targets, polls, milestones and matches, for kollekt and
  esa-layouts-v2.
- **Webhook queue operations** (#109, ADR-0007):
  - requeue one FAILED delivery, or all of them;
  - per-Destination metrics: queue depth, oldest pending age, failed count, last
    success and active;
  - a runbook in `docs/outbound-events.md`.
- **Per-Channel metrics** (#115):
  - `dono_*_by_channel{event,channel}`;
  - `dono_donations_unassigned`;
  - `dono_channels_active`.
- **Global per-IP API rate limit** `RATE_LIMIT_API`, and `TRUST_PROXY` (#140).
- CI:
  - CI and the security scan run on PRs into `dev`;
  - PRs into `dev` publish `:pr-<n>` images;
  - releases get immutable images (#122, #123).

### Changed

- **Webhook delivery** (#109, ADR-0007):
  - Strict first-in-first-out order per Destination, and a message is sent as soon as its
    change commits (transactional outbox).
  - Endpoint failures, including every HTTP 4xx, retry forever with backoff
    5/15/60/180 s.
  - Only a malformed message becomes `FAILED`.
  - SUCCESS rows are deleted after 2 h and FAILED rows after 24 h.
  - Each message has one `message_id`.
- **Webhook vocabulary** (#113, ADR-0006). "Event" now always means the charity event;
  webhook concepts are **message**, **Destination** and **Delivery**. The wire names
  (`X-Webhook-Event`, `event_types`, `event_type`) are unchanged.
- **Money totals** count COMPLETED and REFUNDED donations (refunds go to the donor's
  wallet). A chargeback lowers them. This applies to `/api/campaign`, admin stats,
  metrics and Tiltify totals.
- Channel management moved into shared admin and moderator Event/Channel routes.
- Documentation consistency review (#119):
  - CONTEXT.md glossary;
  - ADRs 0006–0010;
  - openapi auth schemes, with `?token=` removed from 44 operations;
  - staff help;
  - the Destinations page says "Destination" and "message types".

### Fixed

- **Security:** per-IP rate limits were shared by every visitor behind two proxies
  (#140).
- Concurrent transactions no longer deadlock on SQLite (one connection, 15 s wait).
- The staging seed no longer prints full API keys or magic links to the journal.
- A Tiltify reward claim without a custom answer sends `null`, not `"{}"`.

## [0.1.0] — 2026-09-27

First tagged release. It records the current state of `main` as a baseline. Work
continues on `dev`.

### Platform at this release

- **Donations through Stripe.** Hosted Stripe Checkout replaces Tiltify. A verified
  webhook credits the donor's wallet and fulfils the pledge. Physical rewards collect a
  shipping address on Stripe, and it is never stored here.
- **Smart donation cart.** A donor chooses rewards, poll votes and goal contributions
  before donating. Items can have a quantity. The cart has an additional-contribution
  field, a display name and a comment. The wallet balance is applied as a discount.
- **Channels.** Donations and incentives are scoped per Channel (stream), and each
  Channel has its own deep links.
- **Donor wallet.** Magic-link and OAuth (Google, Discord, Twitch) sign-in. The session
  is kept in an httpOnly cookie. The wallet shows donation history per Channel.
- **Moderation.** Roles are User, Moderator and Admin. Moderators get views of all
  donations, claims and custom poll entries, with human-readable pledge data.
- **Administration.** Admins get donor management, donation status (cleared, refunded,
  charged back), external donation entry, bulk credit sweep-out, unallocated-credit
  totals, a broadcast banner with severity levels, and feature flags.
- **Silent auctions.** Auctions use cascading Stripe Checkout settlement, gated behind a
  feature flag.
- **Outbound webhooks.** Webhooks are delivered over HTTP and RabbitMQ.
- **Operations.**
  - Prometheus `/api/metrics` and optional OpenTelemetry tracing.
  - A feedback widget that posts to Discord.
  - A seeded platform simulator, dev and staging seeds, and a nightly demo reset.
  - Multi-arch backend and frontend images on GHCR, with a Trivy gate and smoke test.

### Changes since the previous `main` snapshot (#71)

#### Added

- Broadcast banner, editable by admins, with severity levels (#61, #68).
- Feature-flag system that gates auctions (#69).
- Feedback widget: screenshot and text, sent to Discord.
- Dev seed with persistent moderator and admin accounts and a key banner.
- Admin:
  - bulk credit sweep-out (#60);
  - donation status and filter (#63);
  - "Add Donation" for donations received outside Stripe (#62);
  - aggregate unallocated credits (#59).
- Cart:
  - display name (#54);
  - item quantities (#50);
  - more prominent cart and donation amount (#51).
- Client:
  - Channel deep links (#49);
  - donation-impact overlay on poll and goal bars (#52);
  - animated global progress bar.
- Moderator: human-readable donor identity on claims (#57), and pledge data on
  donations (#58).
- Wallet shows the Channel of each donation (#53).
- Simulator v2: donor profiles, repeat donations, multi-item carts, phased traffic.

#### Fixed

- **Security:** the pledge return no longer exposes the donor magic token (#48).
- A Donation is now recorded when the wallet covers the whole pledge (#43).
- Scrolling of the admin sidebar, content and donor panes (#64); donor detail now shows
  donation history (#47).
- The donate flow refetches Channels when it opens (#46). Moderator poll actions show
  errors instead of failing silently (#45). A custom write-in that was already added can
  be edited (#44).
- The auctions nav link is hidden when the flag is off. The simulator tolerates disabled
  auctions.
- Seed and demo reset: the banner shows raw keys and login steps, and moderator and admin
  accounts are seeded again after a reset.

#### Changed

- Removed the fulfilment status toggle from the moderator claims view (#56).
- Docker images are published under `ghcr.io/esamarathon/esa-dono-ui`, with branch tags.
  CI and the security scan also run on `dev` pushes.
- Dependencies: multer, nodemailer and sharp bumped to fix HIGH Trivy CVEs.

[Unreleased]: https://github.com/esamarathon/esa-dono-ui/compare/0.4.0...HEAD
[0.4.0]: https://github.com/esamarathon/esa-dono-ui/releases/tag/0.4.0
[0.3.0]: https://github.com/esamarathon/esa-dono-ui/releases/tag/0.3.0
[0.2.0]: https://github.com/esamarathon/esa-dono-ui/releases/tag/0.2.0
[0.1.0]: https://github.com/esamarathon/esa-dono-ui/releases/tag/0.1.0
