# Admin guide: pack and ship the physical rewards

Use this guide after a pledge that includes a physical reward: find the items the donor
bought and the address to send them to.

Stripe holds the address. The application never stores it
([ADR-0002](adr/0002-migrate-payments-tiltify-to-stripe.md)), so a packer reads the
Stripe payment. The application remains the record of what was claimed and whether it
was fulfilled.

| Fact                                                 | Where it lives                                 |
| ---------------------------------------------------- | ---------------------------------------------- |
| Amount paid, and the items bought                    | The Stripe payment                             |
| Name, phone and address typed in Checkout            | The Stripe payment                             |
| The claim row and its status (`PENDING`/`FULFILLED`) | `/admin/donations` in this app                 |
| The internal ids that join the two                   | Stripe metadata: `pledge_token`, `donation_id` |

## What a pledge looks like in Stripe

One pledge is one Checkout Session and one payment. Read it as follows
([ADR-0015](adr/0015-stripe-payment-identification-and-shipping-list.md)):

- One charged row, `Donation to <Event name>`, holds the whole amount.
- One zero-amount row per physical reward line, for example
  `Race Tee (colour=Black, size=Large)`, with the quantity on that row. Each such row
  carries `reward_id` and `variant_id` in its product metadata.
- Digital, shoutout and custom rewards, poll votes, own entries and targets never ship
  and never appear as rows. A pledge with nothing to ship has no rows at all.

## Option 1: export every parcel for a date range (recommended)

The script writes one CSV row per parcel: a paid pledge with a physical reward, or a won
auction for a physical item. Stripe supplies the goods and the address. The application
database says what is still owed, so these payments are left out:

- a reward already marked `FULFILLED` (§3), so a later export of the same dates does not
  list it again;
- a reward that was refunded, reversed, or is being refunded;
- a donation marked refunded or charged back, and a payment fully refunded in Stripe;
- a pledge whose goods sold out before the payment arrived: the donor has Wallet credit.

A won auction has no claim to mark, so it appears on every export that covers its payment
date: tick those parcels off yourself.

The run lists each payment it leaves out under `held back` with the reason. A pledge with
some items left to pack keeps its row, with only those items. The script reads the
application database and never writes to it.

From the repository root:

```bash
mkdir -p -m 700 "$HOME/packing"
STRIPE_SECRET_KEY=rk_live_… DATABASE_URL=… npm run export:warehouse --workspace server -- \
  --from=2026-12-01 --to=2026-12-24 --out="$HOME/packing/warehouse.csv"
```

| Option              | Meaning                                                       |
| ------------------- | ------------------------------------------------------------- |
| `--from=YYYY-MM-DD` | First day to include, inclusive (UTC day). Required.          |
| `--to=YYYY-MM-DD`   | Last day to include, inclusive (UTC day). Required.           |
| `--out=PATH`        | CSV file to write. Required. The parent directory must exist. |

Prerequisites:

- Node.js 22+ and `npm install` done in the repository.
- `DATABASE_URL` set to the database of the application that took the payments, after
  `npm run db:generate --workspace server`. With the wrong database every row is marked
  `Not recorded in the app` in the `check` column.
- `STRIPE_SECRET_KEY` set in the environment. A **restricted** key (`rk_live_…`) is
  enough: it needs read access to Checkout Sessions, Checkout line items, Products
  (the product is expanded from each line item), PaymentIntents and Charges.
- A test-mode key (`sk_test_…`, `rk_test_…`) exports test payments. The run prints
  `mode: LIVE` or `mode: test` before it starts.

What the run reports:

```
mode: LIVE
orders: 214 → /home/packer/packing/warehouse.csv
check: 1 order(s) partly refunded in Stripe — ask before packing
held back: 3 paid session(s) with goods that must not ship
  cs_live_a1…: donation is REFUNDED
  cs_live_b2…: no live claim (refunded, reversed or sold out)
  cs_live_c3…: already marked fulfilled
skipped: 37 paid session(s) with nothing to ship
```

### Columns

| Column                                                                      | Meaning                                                                      |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `checkout_created_at`                                                       | When the donor started paying (ISO 8601, UTC). Sorts the parcels.            |
| `checkout_session_id`                                                       | The Checkout Session id, also the donation's `external_id` in this app.      |
| `donation_id`                                                               | The Donation id staff see at `/admin/donations/<id>`. Empty if unknown (§4). |
| `pledge_token`                                                              | The token issued with the pledge; joins to the pledge if the id is missing.  |
| `items`                                                                     | The goods, `2× Race Tee (colour=Black, size=Large)` joined with `; `.        |
| `ship_to_name`                                                              | Name for the parcel. Falls back to the payment's customer name.              |
| `phone`                                                                     | Phone from Checkout, when the donor gave one.                                |
| `address_line1`, `address_line2`, `city`, `postal_code`, `state`, `country` | Shipping address from Checkout.                                              |
| `check`                                                                     | Empty for a normal parcel. Any text means: ask before you pack.              |

The file is UTF-8 with a byte order mark, cells are RFC 4180 quoted and rows end with CRLF,
so Excel and LibreOffice show names such as `Åsa` correctly. Everything after the header is
one parcel. A cell that starts with `=`, `+`, `-` or `@` gets an apostrophe in front (a phone
number reads `'+46…`), so a spreadsheet never runs donor text as a formula. Excel also drops
the leading zero of a postal code when it opens the file directly: use **Data → From
Text/CSV** and set `postal_code` to **Text**.

## Option 2: read one payment in the Stripe Dashboard

Use the dashboard for a single parcel, a question about one payment, or a payment made
before the zero-amount rows existed (§4).

1. Open the Stripe Dashboard and go to **Payments**.
2. Filter to the Event's dates. If you have an internal id, filter on metadata instead:
   `pledge_token` is written when the Session is created, `donation_id` once the paid
   notification is recorded.
3. Open the payment. Read the amount, the zero-amount item rows, and — on the same
   payment — the shipping details: name, phone and address.
4. To come the other way, open the donation at `/admin/donations/<id>`. Its
   `external_id` is the Checkout Session id; search Stripe for that id.

The dashboard shows one payment at a time and its labels move between versions. The
fields to rely on are the item rows, the shipping details, and the metadata above. For a
whole Event, use the export script.

## 3. While packing

1. Work down the CSV, one row per parcel, and tick each line in `items` against the box.
2. Mark the claim `FULFILLED` in the app: `/admin/donations` lists the claims
   (`PATCH /api/admin/claims/<id>` from the API). The claim row is what staff read later
   when a donor asks where their reward is, and what keeps the parcel off the next export.
3. Do not pack a row with text in the `check` column until someone has looked into it (§4).

## 4. When a row looks wrong

| Symptom                                         | Likely cause                                                                                                         | What to do                                                                                  |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| No row for a donor who expected a parcel        | The payment was recorded before the zero-amount rows existed, or the pledge was Wallet-only and never reached Stripe | Read the payment in the Dashboard (**Option 2**), and the claims at `/admin/donations/<id>` |
| The payment is under `held back`                | The reward was refunded or reversed, it sold out and the donor has Wallet credit, or it is already marked fulfilled  | Nothing to pack; read the claims at `/admin/donations/<id>` if the donor asks               |
| `check` says `Partly refunded in Stripe`        | Someone refunded part of the payment in the Stripe Dashboard, so the app does not know what it was for               | Ask whoever made the refund which items still ship                                          |
| `check` says `Not recorded in the app`          | The paid notification never reached the app, or `DATABASE_URL` is another database                                   | Check the webhook deliveries and the database before packing                                |
| Address columns are empty                       | Checkout collected no shipping details for that payment                                                              | Open the payment in Stripe; contact the donor for an address                                |
| `donation_id` is empty                          | The paid notification never reached the app, or the metadata write failed                                            | Match the parcel by `pledge_token`; check the webhook deliveries                            |
| The run prints `mode: test` and exports nothing | Wrong key in `STRIPE_SECRET_KEY`                                                                                     | Use the live key for real payments                                                          |
| `--from/--to must be ISO dates`                 | A date in a local format                                                                                             | Use `YYYY-MM-DD`                                                                            |

Payments are never backfilled with rows, so a historical Event keeps its single
`Donation to <Event name>` row. Its items are in the claim records and its address is on
the payment.

## 5. The CSV is personal data

The file holds names, phone numbers and postal addresses.

- The script makes the file readable by your user only. Write it to a private folder, not
  `/tmp`.
- Keep it off the repository, off shared drives with wider access than the packing team,
  and out of chat. Delete it when the parcels are gone.
- Do not upload it to a third-party service to render labels unless that is the agreed
  fulfillment route.
- The application cannot regenerate the addresses. Re-running the export is how you get
  the list back, so finish packing before you delete it.
