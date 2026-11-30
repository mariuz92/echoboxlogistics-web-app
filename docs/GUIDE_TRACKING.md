# Guide tracking

The guide (who books the radios) follows their order from their own page, **with no account**: how far it has got, and who the rider is
(with **Call** and **WhatsApp**). There is no map and no position of the rider: nothing about where the rider is stored or shown.

| Where | What |
|---|---|
| `/book/<company>` (the booking page) | after booking, the guide lands on their order; on later visits the page lists "I tuoi ordini" remembered on that device |
| `/track/<token>` | the guide's page for one order, from its private link (shareable, bookmarkable) |
| Order details (admin) | **Link per la guida**: copy it, send it to the guide on WhatsApp, open the page, or make a new link if it was shared by mistake |
| Settings → Azienda (admin) | a switch, *La guida vede il rider* (name and phone) |

## What the guide sees

- **Progress:** request received → rider assigned → radios on the way → delivered → pickup → radios picked up, with the time of each step
  (from the order's history) and the planned time of what is ahead. A cancelled order says so. The page refreshes by itself every 15 seconds.
- **The rider** of the current leg (delivery, then pickup), from the moment one is assigned until that leg ends: **first name and phone**
  (the guide can call or message them on WhatsApp; the message is ready-made). Nothing else about the rider.
- The order's own details (radios, channel, delivery and pickup times and addresses) and nothing about other orders or other guides.

## How it is protected

- Every order has a random **link token** (32 hex characters, `orders.tracking_token`). Whoever has the link sees *that order*; nothing is
  readable without it (`get_order_tracking` is the only door, and answers `null` for an unknown token, for an order closed more than 14 days ago,
  and for a suspended company). The token comes back from the public booking; an admin can send it or replace it (`admin_regenerate_tracking_token`:
  the old link stops working at once).
- The company chooses whether guides see the rider (the switch). With it off, the guide sees only the progress.
- The rider's phone number is shown to the guide while that rider is assigned to the current leg, and not afterwards. It is fetched from the server
  while the page is open; it is not in the link.

## Data

Migration `supabase/migrations/20261203000000_order_tracking.sql`; tests `supabase/tests/order_tracking.test.sql`.

| Object | What |
|---|---|
| `orders.tracking_token` | the link token (unique, generated for every order, also the existing ones) |
| `tenants.guide_sees_rider` | whether the company lets guides see the rider (on by default) |
| `get_order_tracking(p_token)` → jsonb | callable **without signing in**; the guide's view (below) |
| `admin_regenerate_tracking_token(p_order_id)` → text | a new link; the old one stops working |
| `create_public_order(...)` → text | now returns the tracking token (it returned the order id) |

`get_order_tracking` returns `{company, slug, timezone, status, guide_name, radios_count, radio_channel, delivery_at, delivery_address, delivered_at, pickup_at,
pickup_address, picked_up_at, rider: {name, phone, leg} | null, events: [{status, at}]}`.

## Mobile

The guide's page needs **nothing in the Flutter app**: it is a web page reached from a link. The app is not involved.

## Deployment

Apply the migration and rebuild the web app container ([DEPLOYMENT.md](DEPLOYMENT.md#6d-guide-tracking)). Nothing else.

## Privacy

The only personal data of riders shown is their first name and phone number, to the guide of the order they are serving, while they are assigned
to it, and only if the company leaves the switch on. Mention it in the privacy policy and tell your riders ([TODO.md](TODO.md#14-guide-tracking-follow-ups)).
The page and its texts are not legal advice.
