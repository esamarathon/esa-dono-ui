#!/usr/bin/env bash
# Seed a running esa-dono-ui backend with demo data: an Event, Channels, rewards,
# auctions, polls, goals, a milestone, donations, claims, votes, and contributions.
#
# Every incentive type (rewards, auctions, polls, goals) is seeded with at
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
echo "   6 test images uploaded."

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
# The 'thank-you card' and the Discord role are left shared (no channel_id)
# — available from either channel's donate flow. The t-shirt and game pick
# are scoped to Stream 1, to demonstrate a channel-specific
# incentive. All four carry a real uploaded test image.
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
# day of scheduled runs in practice.
echo "==> Creating rewards..."
R_THANKS=$(curl -sf -X POST $BASE/api/admin/rewards \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"title\":\"Digital Thank-You Card\",\"description\":\"A personalized digital thank-you card, emailed after the event\",\"type\":\"DIGITAL\",\"cost_cents\":500,\"is_active\":true,\"image_url\":\"$IMG_REWARD_THANKS\"}" | jq -r .id)

R_DISC=$(curl -sf -X POST $BASE/api/admin/rewards \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"title\":\"Exclusive Discord Role\",\"description\":\"Permanent donor role in the ESA Discord\",\"type\":\"DIGITAL\",\"cost_cents\":1000,\"quantity_total\":2000,\"is_active\":true,\"image_url\":\"$IMG_REWARD_DISCORD\"}" | jq -r .id)

R_SHIRT=$(curl -sf -X POST $BASE/api/admin/rewards \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"title\":\"ESA T-Shirt\",\"description\":\"Official ESA charity event t-shirt, shipped to you\",\"type\":\"PHYSICAL\",\"cost_cents\":2500,\"quantity_total\":500,\"is_active\":true,\"channel_id\":\"$C_MAIN\",\"image_url\":\"$IMG_REWARD_SHIRT\"}" | jq -r .id)

R_GAME=$(curl -sf -X POST $BASE/api/admin/rewards \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"title\":\"Pick the Next Game\",\"description\":\"Choose the next game the runners play\",\"type\":\"CUSTOM\",\"cost_cents\":5000,\"quantity_total\":200,\"is_active\":true,\"custom_type_label\":\"Your game pick\",\"channel_id\":\"$C_MAIN\",\"image_url\":\"$IMG_REWARD_GAME\"}" | jq -r .id)

# Extra variety, all shared and reusing existing test images so no new
# uploads are needed — gives CLAIM_REWARD/PLEDGE_CHECKOUT a richer,
# longer-lived pool (esp. non-PHYSICAL: PLEDGE_CHECKOUT never picks a
# PHYSICAL reward, since that always requires a real Stripe checkout).
R_CHEATSHEET=$(curl -sf -X POST $BASE/api/admin/rewards \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"title\":\"Speedrun Route Cheat Sheet\",\"description\":\"PDF route notes for this event's featured game\",\"type\":\"DIGITAL\",\"cost_cents\":750,\"is_active\":true,\"image_url\":\"$IMG_REWARD_DISCORD\"}" | jq -r .id)

R_ARTPRINT=$(curl -sf -X POST $BASE/api/admin/rewards \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"title\":\"Signed Digital Art Print\",\"description\":\"High-res signed artwork from this event's poster\",\"type\":\"DIGITAL\",\"cost_cents\":1500,\"quantity_total\":1000,\"is_active\":true,\"image_url\":\"$IMG_AUCTION_SHARED\"}" | jq -r .id)

R_COSTUME=$(curl -sf -X POST $BASE/api/admin/rewards \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"title\":\"Choose the Runner's Costume\",\"description\":\"Pick a themed costume for the next runner\",\"type\":\"CUSTOM\",\"cost_cents\":3000,\"quantity_total\":300,\"is_active\":true,\"custom_type_label\":\"Costume idea\",\"image_url\":\"$IMG_AUCTION_STREAM\"}" | jq -r .id)

# The #67 variant demo: three finishes as distinct cart lines (each its own
# claim line and quantity), Gold with its own stock sub-cap on top of the
# shared pool, plus both quantity caps. DIGITAL, so the simulator's
# CLAIM_REWARD/PLEDGE_CHECKOUT pool claims it and exercises the caps.
BADGE=$(curl -sf -X POST $BASE/api/admin/rewards \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"title\":\"Commemorative Badge\",\"description\":\"A digital collector badge in three finishes\",\"type\":\"DIGITAL\",\"cost_cents\":750,\"quantity_total\":5000,\"max_per_donation\":2,\"max_per_account\":10,\"is_active\":true,\"image_url\":\"$IMG_REWARD_THANKS\",\"option_sets\":[{\"name\":\"finish\",\"values\":[\"Gold\",\"Silver\",\"Bronze\"]}],\"variants\":[{\"options\":{\"finish\":\"Gold\"},\"quantity_total\":1000},{\"options\":{\"finish\":\"Silver\"}},{\"options\":{\"finish\":\"Bronze\"}}]}")
R_BADGE=$(jq -r .id <<< "$BADGE")
V_BADGE_GOLD=$(jq -r '.variants[] | select(.options_key == "finish=Gold") | .id' <<< "$BADGE")

echo "   Rewards: $R_THANKS $R_DISC $R_SHIRT $R_GAME $R_CHEATSHEET $R_ARTPRINT $R_COSTUME $R_BADGE"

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
# P1 (pick the finale game) belongs to Stream 1; P2 (bonus
# challenge) belongs to Stream 2 — each only shows up once its
# channel is selected on /donate. P3 (overall event vibe) is left shared, so
# it shows up regardless of channel, alongside the two stream-scoped polls.
echo "==> Creating polls..."
P1_JSON=$(curl -sf -X POST $BASE/api/admin/polls \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"title\":\"Which game should be the finale run?\",\"description\":\"Vote with your donor balance — \$1 = 1 vote\",\"is_active\":true,\"channel_id\":\"$C_MAIN\",\"options\":[{\"label\":\"Celeste\"},{\"label\":\"Hollow Knight\"},{\"label\":\"Hades\"},{\"label\":\"Disco Elysium\"}]}")
P2_JSON=$(curl -sf -X POST $BASE/api/admin/polls \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"title\":\"Bonus challenge for the speedrun?\",\"description\":\"Pick what happens during the bonus block\",\"is_active\":true,\"channel_id\":\"$C_BONUS\",\"options\":[{\"label\":\"Blindfolded segment\"},{\"label\":\"Developers commentary\"},{\"label\":\"Donation war: blinds vs. no blinds\"},{\"label\":\"Community race\"}]}")
P3_JSON=$(curl -sf -X POST $BASE/api/admin/polls \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d '{"title":"Best moment of the event so far?","description":"Shared across both channels — vote from either donate flow","is_active":true,"allow_custom_entries":true,"max_entry_chars":80,"options":[{"label":"The Celeste no-death run"},{"label":"The bonus couch stream reveal"}]}')

P1=$(echo $P1_JSON | jq -r .id)
P2=$(echo $P2_JSON | jq -r .id)
P3=$(echo $P3_JSON | jq -r .id)

OPT_CELESTE=$(echo $P1_JSON | jq -r '.options[] | select(.label=="Celeste") | .id')
OPT_HOLLOW=$(echo $P1_JSON | jq -r '.options[] | select(.label=="Hollow Knight") | .id')
OPT_HADES=$(echo $P1_JSON | jq -r '.options[] | select(.label=="Hades") | .id')
OPT_DISCO=$(echo $P1_JSON | jq -r '.options[] | select(.label=="Disco Elysium") | .id')
OPT_BLIND=$(echo $P2_JSON | jq -r '.options[] | select(.label=="Blindfolded segment") | .id')
OPT_DEV=$(echo $P2_JSON | jq -r '.options[] | select(.label=="Developers commentary") | .id')
OPT_RACE=$(echo $P2_JSON | jq -r '.options[] | select(.label=="Community race") | .id')
OPT_NODEATH=$(echo $P3_JSON | jq -r '.options[] | select(.label=="The Celeste no-death run") | .id')

echo "   Polls: $P1 (Stream 1) $P2 (Stream 2) $P3 (shared)"

# --- Goals ---
# G1 (bonus couch stream) belongs to Stream 2; G2 is left shared (fed by
# donations to either channel); G3 belongs to Stream 1, so Stream 1 offers two
# targets (G2 + G3), as staging/incentive-test.py needs.
echo "==> Creating goals..."
G1=$(curl -sf -X POST $BASE/api/admin/targets \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"title\":\"Unlock Bonus Couch Stream\",\"description\":\"Hit this goal and the team does an extra 2-hour couch commentary stream\",\"target_cents\":100000,\"is_active\":true,\"channel_id\":\"$C_BONUS\"}" | jq -r .id)

G2=$(curl -sf -X POST $BASE/api/admin/targets \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d '{"title":"Runner Pizza Fund","description":"Keep the runners fed throughout the event","target_cents":250000,"is_active":true}' | jq -r .id)

G3=$(curl -sf -X POST $BASE/api/admin/targets \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"title\":\"Blindfolded Bonus Run\",\"description\":\"Hit this target and a runner does one level blindfolded\",\"target_cents\":50000,\"is_active\":true,\"channel_id\":\"$C_MAIN\"}" | jq -er .id)

echo "   Goals: $G1 $G2 $G3"

# --- Milestones ---
# An Event milestone (#499): reached when the Event's Money total reaches it.
# Not a goal: it takes no contributions.
echo "==> Creating milestones..."
M1=$(curl -sf -X POST $BASE/api/admin/milestones \
  -H "Content-Type: application/json" -H "$AUTH" \
  -d "{\"title\":\"Charity Milestone — \$5,000 Total\",\"amount_cents\":500000,\"event_id\":\"$EVENT\"}" | jq -er .id)

echo "   Milestones: $M1 (Event)"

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
curl -sf -X POST "$BASE/api/rewards/$R_THANKS/claim" -H "Content-Type: application/json" -H "Authorization: Bearer $ALICE" \
  -d "{\"channel_id\":\"$C_MAIN\",\"claim_data\":{}}" > /dev/null
curl -sf -X POST "$BASE/api/rewards/$R_DISC/claim" -H "Content-Type: application/json" -H "Authorization: Bearer $ALICE" \
  -d "{\"channel_id\":\"$C_MAIN\",\"claim_data\":{}}" > /dev/null
# Physical rewards cannot use Dave's existing Wallet. Confirm a cash-only
# pledge without donor authentication, then use the ADMIN simulated settled-
# intake boundary. This demo does NOT exercise Stripe or shipping collection.
SHIRT_BODY=$(jq -n --arg channel "$C_MAIN" --arg reward "$R_SHIRT" \
  '{draft_id:("demo-physical-" + $reward),pledge_amount_cents:2500,
    email:"dave@example.com",display_name:"Dave",channel_id:$channel,plan:{},
    items:[{kind:"REWARD",target_id:$reward,quantity:1,
      data:{name:"Dave Smith",address:"123 Main St",city:"Portland",country:"US"}}]}')
SHIRT_STATUS=$(curl -sS -o "$IMG_DIR/shirt-review.json" -w '%{http_code}' \
  -X POST "$BASE/api/pledge" -H "Content-Type: application/json" -d "$SHIRT_BODY")
[ "$SHIRT_STATUS" = 409 ] || { echo "Physical demo pledge did not return a corrected review" >&2; exit 1; }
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
curl -sf -X POST "$BASE/api/rewards/$R_GAME/claim" -H "Content-Type: application/json" -H "Authorization: Bearer $DAVE" \
  -d "{\"channel_id\":\"$C_MAIN\",\"claim_data\":{\"your_game_pick\":\"Outer Wilds\"}}" > /dev/null
curl -sf -X POST "$BASE/api/rewards/$R_THANKS/claim" -H "Content-Type: application/json" -H "Authorization: Bearer $BOB" \
  -d "{\"channel_id\":\"$C_BONUS\",\"claim_data\":{}}" > /dev/null
# A variant claim (#67): the Gold finish is its own claim line, stamped with
# its variant (visible in My wallet and the staff claims lists).
curl -sf -X POST "$BASE/api/rewards/$R_BADGE/claim" -H "Content-Type: application/json" -H "Authorization: Bearer $ALICE" \
  -d "{\"channel_id\":\"$C_MAIN\",\"variant_id\":\"$V_BADGE_GOLD\",\"claim_data\":{}}" > /dev/null
echo "   6 claims created."

# --- Poll votes ---
echo "==> Voting on polls..."
curl -sf -X POST "$BASE/api/polls/$P1/vote" -H "Content-Type: application/json" -H "Authorization: Bearer $ALICE" -d "{\"channel_id\":\"$C_MAIN\",\"poll_option_id\":\"$OPT_CELESTE\",\"amount_cents\":2000}" > /dev/null
curl -sf -X POST "$BASE/api/polls/$P1/vote" -H "Content-Type: application/json" -H "Authorization: Bearer $DAVE"  -d "{\"channel_id\":\"$C_MAIN\",\"poll_option_id\":\"$OPT_HOLLOW\",\"amount_cents\":3000}" > /dev/null
curl -sf -X POST "$BASE/api/polls/$P1/vote" -H "Content-Type: application/json" -H "Authorization: Bearer $BOB"   -d "{\"channel_id\":\"$C_MAIN\",\"poll_option_id\":\"$OPT_HADES\",\"amount_cents\":1500}" > /dev/null
curl -sf -X POST "$BASE/api/polls/$P1/vote" -H "Content-Type: application/json" -H "Authorization: Bearer $CAROL" -d "{\"channel_id\":\"$C_MAIN\",\"poll_option_id\":\"$OPT_CELESTE\",\"amount_cents\":1000}" > /dev/null
curl -sf -X POST "$BASE/api/polls/$P1/vote" -H "Content-Type: application/json" -H "Authorization: Bearer $EVE"   -d "{\"channel_id\":\"$C_MAIN\",\"poll_option_id\":\"$OPT_DISCO\",\"amount_cents\":2000}" > /dev/null
curl -sf -X POST "$BASE/api/polls/$P2/vote" -H "Content-Type: application/json" -H "Authorization: Bearer $DAVE"  -d "{\"channel_id\":\"$C_BONUS\",\"poll_option_id\":\"$OPT_BLIND\",\"amount_cents\":5000}" > /dev/null
curl -sf -X POST "$BASE/api/polls/$P2/vote" -H "Content-Type: application/json" -H "Authorization: Bearer $ALICE" -d "{\"channel_id\":\"$C_BONUS\",\"poll_option_id\":\"$OPT_DEV\",\"amount_cents\":2000}" > /dev/null
curl -sf -X POST "$BASE/api/polls/$P2/vote" -H "Content-Type: application/json" -H "Authorization: Bearer $EVE"   -d "{\"channel_id\":\"$C_BONUS\",\"poll_option_id\":\"$OPT_RACE\",\"amount_cents\":2500}" > /dev/null
curl -sf -X POST "$BASE/api/polls/$P3/vote" -H "Content-Type: application/json" -H "Authorization: Bearer $CAROL" -d "{\"channel_id\":\"$C_BONUS\",\"poll_option_id\":\"$OPT_NODEATH\",\"amount_cents\":1000}" > /dev/null
curl -sf -X POST "$BASE/api/polls/$P3/custom-entry" -H "Content-Type: application/json" -H "Authorization: Bearer $BOB" -d '{"channel_id":"'"$C_BONUS"'","label":"Bob'"'"'s underdog comeback moment","amount_cents":1500}' > /dev/null
echo "   9 votes cast (incl. 1 custom write-in on the shared poll)."

# --- Goal contributions ---
echo "==> Contributing to goals..."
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
echo "Rewards:      $R_THANKS (shared), $R_DISC (shared), $R_SHIRT (Stream 1), $R_GAME (Stream 1), $R_CHEATSHEET (shared), $R_ARTPRINT (shared), $R_COSTUME (shared), $R_BADGE (shared, 3 finishes as variant lines) — all with test images or reused images"
echo "Auctions:     $A_SHARED (shared), $A_STREAM (Stream 2) — all with test images, no bids (needs verified-email donor)"
echo "Polls:        $P1 (Stream 1), $P2 (Stream 2), $P3 (shared)"
echo "Goals:        $G1 (Stream 2), $G2 (shared), $G3 (Stream 1)"
echo "Milestones:   $M1 (Event)"
if [ -n "${D_MQ:-}" ]; then echo "Destination:  $D_MQ (RabbitMQ)"; fi
# Magic links are session credentials: only show them to a person at a terminal.
if [ -t 1 ]; then
  echo "Alice wallet: $CLIENT/api/auth/magic?token=$ALICE"
  echo "Dave wallet:  $CLIENT/api/auth/magic?token=$DAVE"
else
  echo "Wallets:      Alice and Dave (magic links hidden: not a terminal)"
fi
echo "Admin panel:  $CLIENT/admin  (key: $(mask "$KEY"))"
