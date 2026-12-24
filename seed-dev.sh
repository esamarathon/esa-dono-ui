#!/usr/bin/env bash
# Seed a running esa-dono-ui backend with demo data: an Event, Channels, rewards,
# auctions, polls, targets, milestones, donations, claims, votes, and contributions.
#
# The sampled content follows the real W2026 incentive sheet and the Tiltify
# storefront, not test fixtures: its per-unit Reward rows, its Poll shapes
# (language, colour, a name choice, a moderated naming bid) and its Target
# shapes (showcase unlocks named for the outcome). Naming a character is a Poll
# option here, not a bought Reward. Each item is the shape staff really create,
# so the demo shows what donors will meet live.
#
# Every incentive type (rewards, auctions, polls, targets) is seeded with at
# least one SHARED item (channel_id null, visible from any channel's donate
# flow) and one STREAM item (scoped to a specific channel), so the demo
# exercises both halves of the shared/channel-scoped split throughout.
# Rewards and auctions also get a small test image (uploaded via the
# moderator image-upload endpoint), so the reward/auction cards render with
# real images rather than placeholders.
#
# Auth (ADR 0004): admin routes require `Authorization: Bearer key_admin_<key>`;
# donor spend routes require `Authorization: Bearer <magic-token>`. The legacy
# `X-Admin-Key` header and `?token=` query param are no longer accepted.
#
# Usage:
#   ./seed-dev.sh [BASE] [CLIENT] [ADMIN_KEY]
#     BASE       backend base URL (default http://localhost:3001)
#     CLIENT     frontend base URL for magic links (default http://localhost:5173)
#     ADMIN_KEY  admin API key (default $ADMIN_API_KEY or "change-me")
#
# Optional: a RabbitMQ Destination, so the demo also publishes webhook messages
# (staging points it at its RabbitMQ container). Created only when set:
#   SEED_RABBITMQ_URL          amqp://user:pass@host:5672 (never printed)
#   SEED_RABBITMQ_EXCHANGE     default "tiltify"
#   SEED_RABBITMQ_ROUTING_KEY  default "dono-platform.donation"
#   SEED_RABBITMQ_DESCRIPTION  default "MQ Server"
#
# Secrets are not printed: output often lands in logs (the nightly reset runs
# under systemd, so it goes to the journal). The admin key is masked, and the
# demo wallet magic links are shown only on an interactive terminal.
#
# The API-key banner is NOT seeded here: server/prisma/seed.ts writes it, and
# only behind the SEED_KEY_BANNER=true opt-in outside production (#92) — see
# scripts/reset-demo.sh step 4b.
set -eo pipefail

BASE=${1:-http://localhost:3001}
CLIENT=${2:-http://localhost:5173}
KEY=${3:-${ADMIN_API_KEY:-change-me}}

AUTH="Authorization: Bearer key_admin_$KEY"

# Never print a secret: show only enough to tell keys apart.
mask() { printf '%s…' "${1:0:4}"; }
echo "==> Seeding $BASE (admin key: $(mask "$KEY"))"

# Wait for server to be ready
echo -n "Waiting for server..."
for i in $(seq 1 30); do
  curl -sf "$BASE/api/health" > /dev/null 2>&1 && break
  echo -n "."
  sleep 1
done
echo " ready."

# --- Test images ---
# Small (~200-260 byte) solid-color webp images, embedded as base64 so seeding
# stays dependency-free (no network fetch, no image-generation toolchain) yet
# every reward/auction gets a real uploaded image, not a placeholder URL.
# Uploaded via the moderator image-upload endpoint (admin key satisfies
# moderatorAuth too), which resizes/re-encodes and returns the served URL.
echo "==> Uploading test images..."
IMG_DIR=$(mktemp -d)
trap 'rm -rf "$IMG_DIR"' EXIT

upload_image() {
  local name=$1 b64=$2
  local path="$IMG_DIR/$name.webp"
  printf '%s' "$b64" | base64 -d > "$path"
  curl -sf -X POST "$BASE/api/moderator/uploads" -H "$AUTH" -F "file=@$path;type=image/webp" | jq -r .url
}

IMG_REWARD_THANKS=$(upload_image "reward-thanks" "UklGRtIAAABXRUJQVlA4IMYAAACQEwCdASpAAfAAPp1OpE4lpCOiICgAsBOJaW7hd2Ee3AAAFZu14uTkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk4UAA/v9hw/+Cepco///PTP62/j/xzfdaGMCAAAAAAAAAAAA=")
IMG_REWARD_DISCORD=$(upload_image "reward-discord" "UklGRtoAAABXRUJQVlA4IM4AAACQEwCdASpAAfAAPp1OpE4lpCOiICgAsBOJaW7hd2EaHAAAE9gHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZMQAA/v9hw/9ahdt5H/xC72MxwcGy8aYKsvTz3wIeG+BAAAAAAAAAAAAAAA==")
IMG_REWARD_SHIRT=$(upload_image "reward-shirt" "UklGRs4AAABXRUJQVlA4IMIAAABQEwCdASpAAfAAPp1OpE4lpCOiICgAsBOJaW7hd2EbQAtLZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfWAAP7+xF/Ox78H//+LQ/t5/wa2tqBsoEAAAAAAAAAAAA==")
IMG_REWARD_GAME=$(upload_image "reward-game" "UklGRs4AAABXRUJQVlA4IMIAAACQEwCdASpAAfAAPp1OpE4lpCOiICgAsBOJaW7hd2Ee3AAAFZu14uTkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk4UAA/v+z1n//7FnLYGar/9RrY1SAAAAAAAAAAAAAAA==")
IMG_AUCTION_SHARED=$(upload_image "auction-shared" "UklGRsoAAABXRUJQVlA4IL4AAABQEwCdASpAAfAAPp1OpE4lpCOiICgAsBOJaW7hd2EbQAtLZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfWAAP7/mRv/9St+uikZ+YVSq9AAAAAAAAAAAAAA")
IMG_AUCTION_STREAM=$(upload_image "auction-stream" "UklGRvwAAABXRUJQVlA4IPAAAADwEwCdASpAAfAAPp1OpE4lpCOiICgAsBOJaW7hd2EQnAAAFpiwgu0qBZLteLzL9PbJyHvtk5xEXJyHvtk5D6F9LteLk5D325l+ntk5D32yc4iLk5D32ych9C+l2vFych77cy/T2ych77ZOcRFych77ZOQ+hfS7Xi5OQ99uZfp7ZOQ99snOIi5OQ99snIfQvpdrxcnIe+3Mv09snIe+2TnERcnIe+2ThQAA/v+m9///gN18W0y//hyp9O24wQ2Sy3gRC+waf/0MLijDC4owwuKMMLijDC4owwuKMMLijDC4owwuKMMLijDC4owwuKMIAAA=")
# The hoodie and the challenge reward need their own colour so the reward grid
# does not show the same swatch twice.
IMG_REWARD_HOODIE=$(upload_image "reward-hoodie" "UklGRtIAAABXRUJQVlA4IMYAAACQEwCdASpAAfAAPm02mUmkIyKhICgAgA2JaW7hd2Ee3AAAE9gHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZMQAA/v/NMP/9REQUksP/w2qsmviLTgm24EAAAAAAAAAAAAA=")
IMG_REWARD_CHALLENGE=$(upload_image "reward-challenge" "UklGRs4AAABXRUJQVlA4IMIAAABQEwCdASpAAfAAPm02mUmkIyKhICgAgA2JaW7hd2EbQA+xC7SoFku14uTkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbHAAP7/vKP/q0mkXn//+CC/iC/iCfYAAAAAAAAAAAAAAA==")
echo "   8 test images uploaded."

# --- Channels ---
# Reuse the migration's Default Event, or create it on a schema-only database.
# Name the parent explicitly: channel creation cannot infer it with 0 or 2+ Events.
echo "==> Preparing Event and Channels..."
EVENT=$(curl -sf "$BASE/api/admin/events" -H "$AUTH" \
  | jq -r '.[] | select(.slug == "default-event") | .id')
if [ -z "$EVENT" ]; then
  EVENT=$(curl -sf -X POST "$BASE/api/admin/events" \
    -H "Content-Type: application/json" -H "$AUTH" \
    -d '{"name":"Default Event","slug":"default-event"}' | jq -er .id)
fi

# Fixed ids: consumers key their state by Channel id (Kollekt keeps one
# Campaign per id), so a nightly reset must not mint new ones.
# Optional Crew Corner schedule (#286): DEMO_SCHEDULE_SLUG names the event at
# {SCHEDULE_SOURCE_BASE_URL}/api/v1/events/<slug>/schedule (published source),
# and DEMO_SCHEDULE_STREAM_ID optionally pins one stream's board. Unset keeps
# the fields null, so the strip hides; a schedule without current or future
# rows hides too (D6/D8).
DEMO_SCHEDULE_JSON=null
if [ -n "${DEMO_SCHEDULE_SLUG:-}" ]; then
  DEMO_SCHEDULE_JSON="\"$DEMO_SCHEDULE_SLUG\""
fi
DEMO_SCHEDULE_STREAM_JSON=null
if [ -n "${DEMO_SCHEDULE_STREAM_ID:-}" ]; then
  DEMO_SCHEDULE_STREAM_JSON="\"$DEMO_SCHEDULE_STREAM_ID\""
fi

C_MAIN=$(curl -sf -X POST "$BASE/api/admin/channels" \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"id\":\"00000000-0000-4000-8000-000000000101\",\"name\":\"Stream 1\",\"slug\":\"main-marathon\",\"event_id\":\"$EVENT\",\"is_active\":true,\"schedule_slug\":$DEMO_SCHEDULE_JSON,\"schedule_stream_id\":$DEMO_SCHEDULE_STREAM_JSON}" | jq -er .id)

C_BONUS=$(curl -sf -X POST "$BASE/api/admin/channels" \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"id\":\"00000000-0000-4000-8000-000000000102\",\"name\":\"Stream 2\",\"slug\":\"bonus-stream\",\"event_id\":\"$EVENT\",\"is_active\":true,\"schedule_slug\":$DEMO_SCHEDULE_JSON,\"schedule_stream_id\":$DEMO_SCHEDULE_STREAM_JSON}" | jq -er .id)

# Activate before incentives/donations, not in the later accounts/banner seed.
curl -sf -X PUT "$BASE/api/admin/events/$EVENT" \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"primary_channel_id\":\"$C_MAIN\",\"is_active\":true}" \
  | jq -e --arg primary "$C_MAIN" '.is_active == true and .primary_channel_id == $primary' >/dev/null

echo "   Event: $EVENT (Default Event; active)"
echo "   Channels: $C_MAIN (Stream 1) $C_BONUS (Stream 2)"

# --- Blocked words ---
# Harmless sample entries for the global custom-entry filter (comments and
# poll write-ins), so a demo can show an entry being rejected. Skip-if-exists
# on re-seed: a duplicate word would 409 and abort the script (set -e).
echo "==> Seeding sample blocked words..."
EXISTING_BLOCKED=$(curl -sf "$BASE/api/admin/blocked-words" -H "$AUTH" | jq -r '.[].word')
for word in spoiler spam backseat scam; do
  if echo "$EXISTING_BLOCKED" | grep -qx "$word"; then
    echo "   $word (already blocked, skipped)"
  else
    curl -sf -X POST "$BASE/api/admin/blocked-words" \
      -H "Content-Type: application/json" -H "$AUTH" \
      -d "{\"word\":\"$word\"}" | jq -r '"   \(.word) (added)"'
  fi
done

# --- Rewards ---
# Shaped after the W2026 incentive sheet, whose Reward rows are name and
# choice perks at a per-unit price, with the character limit in the title or
# the label: "name of the base (up to 14 characters)" $50, "Link's Name, 6
# Character limit", "Trainer and Pokemon Names (12 characters)" $50 x 6,
# "Pet the Frog $10x100". The two Tiltify merch items stay because the sheet
# does not cover the storefront, and the shipping demo needs a physical reward.
# The pets, the badge, the base name and the party name are shared (no
# channel_id), so either channel's donate flow offers them; the t-shirt and the
# rival name are scoped to Stream 1.
#
# NOTE: a SHOUTOUT-type reward ('Shoutout on Stream') used to live here, but
# it collects its own 'Shoutout Message' claim_data field (see FIELDS in
# client/src/components/incentives/RewardList.tsx) that donors confused with
# the donation cart's own comment field — two similar-looking free-text
# message boxes in the same checkout flow. Replaced with a plain DIGITAL
# reward (no claim_data fields at all) to remove that ambiguity.
#
# Quantities are deliberately generous (not just enough for a manual demo
# walkthrough): the seeded/scheduled platform simulator (server/scripts/
# simulate.ts) claims rewards repeatedly across many runs against this same
# data, and a reward that sells out stays permanently unclaimable (and
# permanently rejected, cluttering sim output) until the next full demo
# reset. Low test-only quantities (e.g. 1, 20, 50) were exhausted within a
# day of scheduled runs in practice. Only the non-physical rewards need that
# headroom: the simulator never claims a PHYSICAL reward, so the merch below
# carries realistic stock and a one-per-donor cap.
echo "==> Creating rewards..."
# "Pet the Frog - Reward for X times? $10x100" and "Pet the Dog $10 x 100":
# the cheap repeatable perk a real sheet carries in units of a hundred.
R_FROG=$(curl -sf -X POST $BASE/api/admin/rewards \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"title\":\"Pet the Frog\",\"description\":\"Once per unit: the runner pets the frog, and the couch counts along\",\"type\":\"DIGITAL\",\"cost_cents\":1000,\"quantity_total\":1000,\"is_active\":true,\"image_url\":\"$IMG_REWARD_DISCORD\"}" | jq -r .id)

R_DOG=$(curl -sf -X POST $BASE/api/admin/rewards \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"title\":\"Pet the Dog\",\"description\":\"Once per unit: the runner pets the dog on the couch\",\"type\":\"DIGITAL\",\"cost_cents\":1000,\"quantity_total\":1000,\"is_active\":true,\"image_url\":\"$IMG_REWARD_THANKS\"}" | jq -r .id)

# The #67 variant demo: three finishes as distinct cart lines (each its own
# claim line and quantity), Gold with its own stock sub-cap on top of the
# shared pool, plus both quantity caps. DIGITAL, so the simulator's
# CLAIM_REWARD/PLEDGE_CHECKOUT pool claims it and exercises the caps.
BADGE=$(curl -sf -X POST $BASE/api/admin/rewards \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"title\":\"Commemorative Badge\",\"description\":\"A digital collector badge in three finishes\",\"type\":\"DIGITAL\",\"cost_cents\":1500,\"quantity_total\":5000,\"max_per_donation\":2,\"max_per_account\":10,\"is_active\":true,\"image_url\":\"$IMG_AUCTION_SHARED\",\"option_sets\":[{\"name\":\"finish\",\"values\":[\"Gold\",\"Silver\",\"Bronze\"]}],\"variants\":[{\"options\":{\"finish\":\"Gold\"},\"quantity_total\":1000},{\"options\":{\"finish\":\"Silver\"}},{\"options\":{\"finish\":\"Bronze\"}}]}")
R_BADGE=$(jq -r .id <<< "$BADGE")
V_BADGE_GOLD=$(jq -r '.variants[] | select(.options_key == "finish=Gold") | .id' <<< "$BADGE")

# The t-shirt sells in the usual sizes, one variant line each (#67): testers
# pick a size in the donate flow, and the pledge plan, the cart and the staff
# claims lists show "ESA T-Shirt · Large" instead of an option-less reward.
# The shared pool stays on the reward, so all sizes draw on the same 500 units.
SHIRT=$(curl -sf -X POST $BASE/api/admin/rewards \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"title\":\"ESA T-Shirt\",\"description\":\"Official ESA charity event t-shirt, shipped to you\",\"type\":\"PHYSICAL\",\"cost_cents\":2500,\"quantity_total\":500,\"max_per_account\":1,\"is_active\":true,\"channel_id\":\"$C_MAIN\",\"image_url\":\"$IMG_REWARD_SHIRT\",\"option_sets\":[{\"name\":\"size\",\"values\":[\"S\",\"M\",\"L\",\"XL\",\"2XL\"]}],\"variants\":[{\"options\":{\"size\":\"S\"}},{\"options\":{\"size\":\"M\"}},{\"options\":{\"size\":\"L\"}},{\"options\":{\"size\":\"XL\"}},{\"options\":{\"size\":\"2XL\"}}]}")
R_SHIRT=$(jq -r .id <<< "$SHIRT")
V_SHIRT_L=$(jq -r '.variants[] | select(.options_key == "size=L") | .id' <<< "$SHIRT")

# Two option sets on one reward is the ordinary real merch shape (size and
# colour), and it exercises the canonical options_key across sets: every
# variant is its own cart line, claim line and shipping-list entry, e.g.
# "ESA Hoodie (colour=Black, size=Large)". Shared, so either stream sells it.
HOODIE_BODY=$(jq -n --arg image "$IMG_REWARD_HOODIE" '{
  title: "ESA Hoodie",
  description: "Heavyweight hoodie with the event mark, shipped to you",
  type: "PHYSICAL",
  cost_cents: 4000,
  quantity_total: 150,
  max_per_account: 1,
  is_active: true,
  image_url: $image,
  option_sets: [
    { name: "size", values: ["S", "M", "L", "XL"] },
    { name: "colour", values: ["Black", "Navy"] }
  ],
  variants: [
    ["S", "M", "L", "XL"][] as $size |
    ["Black", "Navy"][] as $colour |
    { options: { size: $size, colour: $colour } }
  ]
}')
R_HOODIE=$(curl -sf -X POST $BASE/api/admin/rewards \
  -H "Content-Type: application/json" -H "$AUTH" -d "$HOODIE_BODY" | jq -r .id)

# A made-to-order prize, not a name reward: naming a character is a Poll option
# here (see the polls below). Kept as the one CUSTOM reward, so the required
# answer path stays covered — its label is the answer field the donor fills in.
R_COSTUME=$(curl -sf -X POST $BASE/api/admin/rewards \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"title\":\"Crochet Chocobo\",\"description\":\"A hand-made crocheted chocobo, in the colour you pick\",\"type\":\"CUSTOM\",\"cost_cents\":5000,\"quantity_total\":50,\"is_active\":true,\"custom_type_label\":\"Chocobo colour\",\"image_url\":\"$IMG_AUCTION_STREAM\"}" | jq -r .id)

echo "   Rewards: $R_FROG $R_DOG $R_BADGE $R_SHIRT $R_HOODIE $R_COSTUME"
echo "   T-shirt sizes: S M L XL 2XL (Large variant: $V_SHIRT_L)"

# --- Auctions ---
# A1 (signed memorabilia) is left shared — biddable from either channel's
# donate flow. A2 (dev commentary session) is scoped to Stream 2, to
# demonstrate a channel-specific auction alongside the shared one. Bidding
# requires a verified-email donor with a prior donation (see docs/adr), which
# simulate-donation-created donors don't have, so no bids are placed here —
# these are listings for the admin/auction UI and donate-flow to render.
echo "==> Creating auctions..."
ENDS_AT=$(date -u -d '+3 days' '+%Y-%m-%dT%H:%M:%SZ' 2>/dev/null || date -u -v+3d '+%Y-%m-%dT%H:%M:%SZ')

A_SHARED=$(curl -sf -X POST $BASE/api/admin/auctions \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"title\":\"Signed Event Poster\",\"description\":\"Poster signed by the whole runner lineup\",\"type\":\"PHYSICAL\",\"starting_price_cents\":1000,\"min_increment_cents\":500,\"ends_at\":\"$ENDS_AT\",\"is_active\":true,\"image_url\":\"$IMG_AUCTION_SHARED\"}" | jq -r .id)

A_STREAM=$(curl -sf -X POST $BASE/api/admin/auctions \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"title\":\"1-on-1 Dev Commentary Session\",\"description\":\"30 minutes with a developer during Stream 2\",\"type\":\"CUSTOM\",\"custom_type_label\":\"Session topic\",\"starting_price_cents\":2000,\"min_increment_cents\":1000,\"ends_at\":\"$ENDS_AT\",\"is_active\":true,\"channel_id\":\"$C_BONUS\",\"image_url\":\"$IMG_AUCTION_STREAM\"}" | jq -r .id)

echo "   Auctions: $A_SHARED (shared) $A_STREAM (Stream 2)"

# --- Polls ---
# Shaped after the sheet's Poll rows: a language choice ("Language
# (EN/DE/FR/IT/SP)"), a colour or character choice ("Character Color Blue /
# Red / Pink / Green / Purple / Yellow"), and a naming bid whose votes are
# write-ins. The two choice polls close, as a real bid closes when its run
# starts; the naming bid stays open and a moderator approves each entry.
# P1 and P2 belong to their channel and appear once it is selected on /donate;
# P3 is shared, so it appears on both donate flows.
echo "==> Creating polls..."
CLOSES_AT=$(date -u -d '+3 days' '+%Y-%m-%dT%H:%M:%SZ' 2>/dev/null || date -u -v+3d '+%Y-%m-%dT%H:%M:%SZ')
P1_JSON=$(curl -sf -X POST $BASE/api/admin/polls \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"title\":\"Pick the Language\",\"description\":\"The language the run is played in. The leading language wins when this poll closes.\",\"is_active\":true,\"ends_at\":\"$CLOSES_AT\",\"channel_id\":\"$C_MAIN\",\"options\":[{\"label\":\"English\"},{\"label\":\"German\"},{\"label\":\"French\"},{\"label\":\"Italian\"},{\"label\":\"Spanish\"}]}")
P2_JSON=$(curl -sf -X POST $BASE/api/admin/polls \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"title\":\"Character Colour\",\"description\":\"The colour the runner picks at run start. The leading colour wins when this poll closes.\",\"is_active\":true,\"ends_at\":\"$CLOSES_AT\",\"channel_id\":\"$C_BONUS\",\"options\":[{\"label\":\"Blue\"},{\"label\":\"Red\"},{\"label\":\"Pink\"},{\"label\":\"Green\"},{\"label\":\"Purple\"},{\"label\":\"Yellow\"}]}")
P3_JSON=$(curl -sf -X POST $BASE/api/admin/polls \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d '{"title":"Name the Trainer","description":"Choose the name shown for the trainer. 10 characters, and a moderator approves an entry before it can be voted on.","is_active":true,"allow_custom_entries":true,"max_entry_chars":10,"auto_approve":false,"options":[{"label":"Plum"},{"label":"Growlithe"},{"label":"Ducknose"}]}')

P4_JSON=$(curl -sf -X POST $BASE/api/admin/polls \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"title\":\"Name the Base\",\"description\":\"The name shown on the base for the run. The leading name wins when this poll closes.\",\"is_active\":true,\"ends_at\":\"$CLOSES_AT\",\"channel_id\":\"$C_MAIN\",\"options\":[{\"label\":\"Ykw-I-die-hard\"},{\"label\":\"Skadoodle\"},{\"label\":\"Plum\"}]}")
P5_JSON=$(curl -sf -X POST $BASE/api/admin/polls \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d '{"title":"Name the Party","description":"Name the party member that joins for the run. Shared across both channels.","is_active":true,"options":[{"label":"Zidane"},{"label":"Vivi"},{"label":"Steiner"},{"label":"Garnet"}]}')

P1=$(echo $P1_JSON | jq -r .id)
P2=$(echo $P2_JSON | jq -r .id)
P3=$(echo $P3_JSON | jq -r .id)
P4=$(echo $P4_JSON | jq -r .id)
P5=$(echo $P5_JSON | jq -r .id)

OPT_EN=$(echo $P1_JSON | jq -r '.options[] | select(.label=="English") | .id')
OPT_DE=$(echo $P1_JSON | jq -r '.options[] | select(.label=="German") | .id')
OPT_FR=$(echo $P1_JSON | jq -r '.options[] | select(.label=="French") | .id')
OPT_IT=$(echo $P1_JSON | jq -r '.options[] | select(.label=="Italian") | .id')
OPT_SP=$(echo $P1_JSON | jq -r '.options[] | select(.label=="Spanish") | .id')
OPT_BLUE=$(echo $P2_JSON | jq -r '.options[] | select(.label=="Blue") | .id')
OPT_RED=$(echo $P2_JSON | jq -r '.options[] | select(.label=="Red") | .id')
OPT_PLUM=$(echo $P3_JSON | jq -r '.options[] | select(.label=="Plum") | .id')
OPT_BASE=$(echo $P4_JSON | jq -r '.options[] | select(.label=="Skadoodle") | .id')
OPT_PARTY=$(echo $P5_JSON | jq -r '.options[] | select(.label=="Garnet") | .id')

echo "   Polls: $P1 $P4 (Stream 1), $P2 (Stream 2), $P3 $P5 (shared)"

# --- Targets ---
# Shaped after the sheet's Target rows: the title is the showcase or the
# change that unlocks ("Practice Tool Showcase", "Softlock% Showcase", "All
# Secrets upgrade"), the description is the promise, and the goal is the
# sheet's price ($100–$500 here; the sheet runs to $1,500). G1 belongs to
# Stream 2; G2 is shared, so either Channel funds it; G3 and G4 belong to
# Stream 1, which therefore offers three targets (G2 + G3 + G4), as
# staging/incentive-test.py needs.
echo "==> Creating targets..."
G1=$(curl -sf -X POST $BASE/api/admin/targets \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"title\":\"Softlock% Showcase\",\"description\":\"If met, the runner shows the softlock route after the run.\",\"target_cents\":25000,\"is_active\":true,\"channel_id\":\"$C_BONUS\"}" | jq -r .id)

G2=$(curl -sf -X POST $BASE/api/admin/targets \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d '{"title":"Bonus Run","description":"If met, an extra run joins the final night schedule.","target_cents":100000,"is_active":true}' | jq -r .id)

G3=$(curl -sf -X POST $BASE/api/admin/targets \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"title\":\"Practice Tool Showcase\",\"description\":\"If met, the runner stays on after the run to show the practice tool.\",\"target_cents\":50000,\"is_active\":true,\"channel_id\":\"$C_MAIN\"}" | jq -er .id)

G4=$(curl -sf -X POST $BASE/api/admin/targets \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"title\":\"All Secrets Upgrade\",\"description\":\"If met, the category is upgraded to All Secrets for the second half.\",\"target_cents\":10000,\"is_active\":true,\"channel_id\":\"$C_MAIN\"}" | jq -er .id)

# One disabled item, for coverage of the inactive state: staff lists show it
# with its toggle off, the donate flow never offers it, and the simulator's
# discovery skips it (a closed incentive is not re-picked). It opens on the
# last day, so the toggle is what a real operator flips mid-event.
G_OFF=$(curl -sf -X POST $BASE/api/admin/targets \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"title\":\"1v1 Multiplayer Match\",\"description\":\"If met, the runners play one 1v1 multiplayer match on stream. Opens on the last day.\",\"target_cents\":100000,\"is_active\":false,\"channel_id\":\"$C_BONUS\"}" | jq -er .id)

echo "   Targets: $G1 (Stream 2) $G2 (shared) $G3 (Stream 1) $G4 (Stream 1)"
echo "   Disabled: $G_OFF 1v1 Multiplayer Match (Stream 2, is_active false)"

# Each Channel's Default target list, in the order the resolver walks it: the
# Channel's own challenge first, then the shared bonus game. Target-Pool money
# the donor did not direct follows this list (CONTEXT.md, "Default target list").
echo "==> Setting default target lists..."
curl -sf -X PUT "$BASE/api/admin/channels/$C_MAIN" \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"default_targets\":[\"$G3\",\"$G2\"]}" \
  | jq -e --arg a "$G3" --arg b "$G2" '.default_targets == [$a, $b]' > /dev/null
curl -sf -X PUT "$BASE/api/admin/channels/$C_BONUS" \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"default_targets\":[\"$G1\",\"$G2\"]}" \
  | jq -e --arg a "$G1" --arg b "$G2" '.default_targets == [$a, $b]' > /dev/null
echo "   Default target lists: Stream 1 [$G3, $G2], Stream 2 [$G1, $G2]"

# --- Milestones ---
# Event milestones (#499): reached when the Event's Money total reaches them.
# Not targets: they take no contributions. A real campaign shows a ladder of
# them, so the lowest rung is not the only marker on the page.
echo "==> Creating milestones..."
M1=$(curl -sf -X POST $BASE/api/admin/milestones \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"title\":\"Charity Milestone — \$5,000 Total\",\"amount_cents\":500000,\"event_id\":\"$EVENT\"}" | jq -er .id)
M2=$(curl -sf -X POST $BASE/api/admin/milestones \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"title\":\"Charity Milestone — \$10,000 Total\",\"amount_cents\":1000000,\"event_id\":\"$EVENT\"}" | jq -er .id)
M3=$(curl -sf -X POST $BASE/api/admin/milestones \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"title\":\"Charity Milestone — \$25,000 Total\",\"amount_cents\":2500000,\"event_id\":\"$EVENT\"}" | jq -er .id)
M4=$(curl -sf -X POST $BASE/api/admin/milestones \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"title\":\"Charity Milestone — \$100,000 Total\",\"amount_cents\":10000000,\"event_id\":\"$EVENT\"}" | jq -er .id)

echo "   Milestones: $M1 $M2 $M3 $M4 (Event)"

# --- Webhook destination (optional) ---
# Before the donations below, so they are published to it.
if [ -n "${SEED_RABBITMQ_URL:-}" ]; then
  echo "==> Creating RabbitMQ destination..."
  MQ_BODY=$(jq -n \
    --arg url "$SEED_RABBITMQ_URL" \
    --arg exchange "${SEED_RABBITMQ_EXCHANGE:-tiltify}" \
    --arg key "${SEED_RABBITMQ_ROUTING_KEY:-dono-platform.donation}" \
    --arg description "${SEED_RABBITMQ_DESCRIPTION:-MQ Server}" \
    '{destination_type:"RABBITMQ", url:"", amqp_url:$url, amqp_exchange:$exchange,
      amqp_routing_key:$key, description:$description,
      event_types:["donation.created","donation.moderated","incentive.created",
                   "incentive.enabled","incentive.disabled","incentive.value_changed"]}')
  D_MQ=$(curl -sf -X POST $BASE/api/admin/destinations \
    -H "Content-Type: application/json" -H "$AUTH" -d "$MQ_BODY" | jq -r .id)
  echo "   Destination: $D_MQ (${SEED_RABBITMQ_DESCRIPTION:-MQ Server} -> ${SEED_RABBITMQ_EXCHANGE:-tiltify} / ${SEED_RABBITMQ_ROUTING_KEY:-dono-platform.donation})"
fi

# --- Donations (creates donors) ---
# Uses /api/admin/simulate-donation (rather than a raw webhook payload) so
# each donation can carry a channel_id, giving the admin dashboard's
# per-channel totals something to show. Alice/Dave donate to Stream 1,
# Bob/Carol to Stream 2, Eve donates without a channel
# (simulating a legacy/direct donation not tied to either).
echo "==> Simulating donations..."
sim_donation() {
  local email=$1 name=$2 cents=$3 channel=$4
  local body
  if [ -n "$channel" ]; then
    body=$(printf '{"email":"%s","donor_name":"%s","amount_cents":%s,"channel_id":"%s"}' "$email" "$name" "$cents" "$channel")
  else
    body=$(printf '{"email":"%s","donor_name":"%s","amount_cents":%s}' "$email" "$name" "$cents")
  fi
  curl -sf -X POST $BASE/api/admin/simulate-donation \
    -H "Content-Type: application/json" -H "$AUTH" \
    -d "$body"
}

ALICE=$(sim_donation "alice@example.com" "Alice Speedrun" 10000 "$C_MAIN" | jq -r .token)
BOB=$(sim_donation "bob@example.com" "Bob Gamer" 6000 "$C_BONUS" | jq -r .token)
CAROL=$(sim_donation "carol@example.com" "Carol Plays" 3500 "$C_BONUS" | jq -r .token)
DAVE=$(sim_donation "dave@example.com" "Dave" 20000 "$C_MAIN" | jq -r .token)
EVE=$(sim_donation "eve@example.com" "Eve the Runner" 7500 "" | jq -r .token)
sim_donation "alice@example.com" "Alice Speedrun" 3000 "$C_MAIN" > /dev/null
echo "   6 donations created (Alice/Dave -> Stream 1, Bob/Carol -> Stream 2, Eve -> no channel)."

# --- Reward claims ---
# Donor spend routes authenticate via `Authorization: Bearer <magic-token>`
# (the legacy ?token= query param is gone). Each names one Channel and may fund
# only an incentive available on it (ADR-0012): its own Channel's, or a shared one.
echo "==> Claiming rewards..."
curl -sf -X POST "$BASE/api/rewards/$R_FROG/claim" -H "Content-Type: application/json" -H "Authorization: Bearer $ALICE" \
  -d "{\"channel_id\":\"$C_MAIN\",\"claim_data\":{}}" > /dev/null
curl -sf -X POST "$BASE/api/rewards/$R_DOG/claim" -H "Content-Type: application/json" -H "Authorization: Bearer $ALICE" \
  -d "{\"channel_id\":\"$C_MAIN\",\"claim_data\":{}}" > /dev/null
# Physical rewards cannot use Dave's existing Wallet. Confirm a cash-only
# pledge without donor authentication, then use the ADMIN simulated settled-
# intake boundary. This demo does NOT exercise Stripe or shipping collection.
# The line names the Large size variant: a reward that has variant rows sells
# only those units, so a variant-less line would be dropped from the plan.
SHIRT_BODY=$(jq -n --arg channel "$C_MAIN" --arg reward "$R_SHIRT" --arg variant "$V_SHIRT_L" \
  '{draft_id:("demo-physical-" + $reward),pledge_amount_cents:2500,
    email:"dave@example.com",display_name:"Dave",channel_id:$channel,plan:{},
    items:[{kind:"REWARD",target_id:$reward,variant_id:$variant,quantity:1,
      data:{name:"Dave Smith",address:"123 Main St",city:"Portland",country:"US"}}]}')
SHIRT_STATUS=$(curl -sS -o "$IMG_DIR/shirt-review.json" -w '%{http_code}' \
  -X POST "$BASE/api/pledge" -H "Content-Type: application/json" -d "$SHIRT_BODY")
[ "$SHIRT_STATUS" = 409 ] || { echo "Physical demo pledge did not return a corrected review (HTTP $SHIRT_STATUS)" >&2; cat "$IMG_DIR/shirt-review.json" >&2; echo >&2; exit 1; }
SHIRT_BODY=$(jq --slurpfile review "$IMG_DIR/shirt-review.json" \
  '.plan = $review[0].plan | .items = $review[0].items' <<< "$SHIRT_BODY")
SHIRT_PLEDGE=$(curl -sf -X POST "$BASE/api/pledge" \
  -H "Content-Type: application/json" -d "$SHIRT_BODY")
jq -e '.format == "POOLED" and .pledge_amount_cents == 2500 and
  .new_money_cents == 2500 and .wallet_applied_cents == 0 and
  .requires_shipping == true and (.pledge_token | type == "string")' \
  <<< "$SHIRT_PLEDGE" > /dev/null
SHIRT_PAYMENT=$(jq -n --argjson pledge "$SHIRT_PLEDGE" \
  '{email:"dave@example.com",donor_name:"Dave",amount_cents:$pledge.new_money_cents,
    pledge_token:$pledge.pledge_token,external_id:("demo-physical-" + $pledge.pledge_token)}')
curl -sf -X POST "$BASE/api/admin/simulate-donation" \
  -H "Content-Type: application/json" -H "$AUTH" -d "$SHIRT_PAYMENT" > /dev/null
# The name reward's answer uses the field key the client sends (`data`; see
# client/src/lib/rewardClaimFields.ts), so the claim reads like a real one.
curl -sf -X POST "$BASE/api/rewards/$R_COSTUME/claim" -H "Content-Type: application/json" -H "Authorization: Bearer $DAVE" \
  -d "{\"channel_id\":\"$C_MAIN\",\"claim_data\":{\"data\":\"Yellow\"}}" > /dev/null
curl -sf -X POST "$BASE/api/rewards/$R_DOG/claim" -H "Content-Type: application/json" -H "Authorization: Bearer $EVE" \
  -d "{\"channel_id\":\"$C_BONUS\",\"claim_data\":{}}" > /dev/null
# A variant claim (#67): the Gold finish is its own claim line, stamped with
# its variant (visible in My wallet and the staff claims lists).
curl -sf -X POST "$BASE/api/rewards/$R_BADGE/claim" -H "Content-Type: application/json" -H "Authorization: Bearer $ALICE" \
  -d "{\"channel_id\":\"$C_MAIN\",\"variant_id\":\"$V_BADGE_GOLD\",\"claim_data\":{}}" > /dev/null
echo "   6 claims created."

# --- Poll votes ---
echo "==> Voting on polls..."
curl -sf -X POST "$BASE/api/polls/$P1/vote" -H "Content-Type: application/json" -H "Authorization: Bearer $ALICE" -d "{\"channel_id\":\"$C_MAIN\",\"poll_option_id\":\"$OPT_EN\",\"amount_cents\":2000}" > /dev/null
curl -sf -X POST "$BASE/api/polls/$P1/vote" -H "Content-Type: application/json" -H "Authorization: Bearer $DAVE"  -d "{\"channel_id\":\"$C_MAIN\",\"poll_option_id\":\"$OPT_DE\",\"amount_cents\":3000}" > /dev/null
curl -sf -X POST "$BASE/api/polls/$P1/vote" -H "Content-Type: application/json" -H "Authorization: Bearer $BOB"   -d "{\"channel_id\":\"$C_MAIN\",\"poll_option_id\":\"$OPT_FR\",\"amount_cents\":1500}" > /dev/null
curl -sf -X POST "$BASE/api/polls/$P1/vote" -H "Content-Type: application/json" -H "Authorization: Bearer $CAROL" -d "{\"channel_id\":\"$C_MAIN\",\"poll_option_id\":\"$OPT_IT\",\"amount_cents\":1000}" > /dev/null
curl -sf -X POST "$BASE/api/polls/$P1/vote" -H "Content-Type: application/json" -H "Authorization: Bearer $EVE"   -d "{\"channel_id\":\"$C_MAIN\",\"poll_option_id\":\"$OPT_SP\",\"amount_cents\":2000}" > /dev/null
curl -sf -X POST "$BASE/api/polls/$P2/vote" -H "Content-Type: application/json" -H "Authorization: Bearer $DAVE"  -d "{\"channel_id\":\"$C_BONUS\",\"poll_option_id\":\"$OPT_BLUE\",\"amount_cents\":5000}" > /dev/null
curl -sf -X POST "$BASE/api/polls/$P2/vote" -H "Content-Type: application/json" -H "Authorization: Bearer $ALICE" -d "{\"channel_id\":\"$C_BONUS\",\"poll_option_id\":\"$OPT_RED\",\"amount_cents\":2000}" > /dev/null
curl -sf -X POST "$BASE/api/polls/$P2/vote" -H "Content-Type: application/json" -H "Authorization: Bearer $EVE"   -d "{\"channel_id\":\"$C_BONUS\",\"poll_option_id\":\"$OPT_BLUE\",\"amount_cents\":2500}" > /dev/null
curl -sf -X POST "$BASE/api/polls/$P4/vote" -H "Content-Type: application/json" -H "Authorization: Bearer $ALICE" -d "{\"channel_id\":\"$C_MAIN\",\"poll_option_id\":\"$OPT_BASE\",\"amount_cents\":1000}" > /dev/null
curl -sf -X POST "$BASE/api/polls/$P5/vote" -H "Content-Type: application/json" -H "Authorization: Bearer $BOB"   -d "{\"channel_id\":\"$C_BONUS\",\"poll_option_id\":\"$OPT_PARTY\",\"amount_cents\":800}" > /dev/null
curl -sf -X POST "$BASE/api/polls/$P3/vote" -H "Content-Type: application/json" -H "Authorization: Bearer $CAROL" -d "{\"channel_id\":\"$C_BONUS\",\"poll_option_id\":\"$OPT_PLUM\",\"amount_cents\":1000}" > /dev/null
# A write-in on the moderated naming bid: the money is held on the entry and a
# moderator approves it before it can be voted on (the queue shows it PENDING).
curl -sf -X POST "$BASE/api/polls/$P3/custom-entry" -H "Content-Type: application/json" -H "Authorization: Bearer $BOB" -d '{"channel_id":"'"$C_BONUS"'","label":"BobSquad","amount_cents":1500}' > /dev/null
echo "   11 votes cast (incl. 1 pending write-in on the shared naming bid)."

# --- Target contributions ---
echo "==> Contributing to targets..."
curl -sf -X POST "$BASE/api/targets/$G1/contribute" -H "Content-Type: application/json" -H "Authorization: Bearer $DAVE"  -d "{\"channel_id\":\"$C_BONUS\",\"amount_cents\":4000}" > /dev/null
curl -sf -X POST "$BASE/api/targets/$G1/contribute" -H "Content-Type: application/json" -H "Authorization: Bearer $ALICE" -d "{\"channel_id\":\"$C_BONUS\",\"amount_cents\":2000}" > /dev/null
curl -sf -X POST "$BASE/api/targets/$G1/contribute" -H "Content-Type: application/json" -H "Authorization: Bearer $EVE"   -d "{\"channel_id\":\"$C_BONUS\",\"amount_cents\":1500}" > /dev/null
curl -sf -X POST "$BASE/api/targets/$G2/contribute" -H "Content-Type: application/json" -H "Authorization: Bearer $BOB"   -d "{\"channel_id\":\"$C_BONUS\",\"amount_cents\":2000}" > /dev/null
curl -sf -X POST "$BASE/api/targets/$G2/contribute" -H "Content-Type: application/json" -H "Authorization: Bearer $CAROL" -d "{\"channel_id\":\"$C_BONUS\",\"amount_cents\":1000}" > /dev/null
echo "   5 contributions made."

# --- Summary ---
echo ""
echo "==> Done. Summary:"
curl -sf $BASE/api/admin/stats -H "$AUTH" | jq .
echo ""
echo "Channels:     Stream 1 ($C_MAIN), Stream 2 ($C_BONUS)"
echo "Rewards:      $R_FROG (shared, repeatable), $R_DOG (shared, repeatable), $R_BADGE (shared, 3 finishes), $R_SHIRT (Stream 1, 5 sizes), $R_HOODIE (shared, size x colour), $R_COSTUME (shared, custom label)"
echo "Auctions:     $A_SHARED (shared), $A_STREAM (Stream 2) — all with test images, no bids (needs verified-email donor)"
echo "Polls:        $P1 $P4 (Stream 1), $P2 (Stream 2), $P3 (shared, moderated write-ins), $P5 (shared, name choices)"
echo "Targets:      $G1 Softlock% Showcase (Stream 2), $G2 Bonus Run (shared), $G3 Practice Tool Showcase (Stream 1), $G4 All Secrets Upgrade (Stream 1)"
echo "Disabled:     $G_OFF 1v1 Multiplayer Match (Stream 2)"
echo "Default lists: Stream 1 [$G3, $G2], Stream 2 [$G1, $G2]"
echo "Milestones:   $M1 $M2 $M3 $M4 (Event ladder)"
if [ -n "${D_MQ:-}" ]; then echo "Destination:  $D_MQ (RabbitMQ)"; fi
# Magic links are session credentials: only show them to a person at a terminal.
if [ -t 1 ]; then
  echo "Alice wallet: $CLIENT/api/auth/magic?token=$ALICE"
  echo "Dave wallet:  $CLIENT/api/auth/magic?token=$DAVE"
else
  echo "Wallets:      Alice and Dave (magic links hidden: not a terminal)"
fi
echo "Admin panel:  $CLIENT/admin  (key: $(mask "$KEY"))"
