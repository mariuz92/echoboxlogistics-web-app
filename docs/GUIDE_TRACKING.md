# Guide tracking

The guide (who books the radios) follows their order from their own page, **with no account**: how far it has got, who the rider is
(with **Call** and **WhatsApp**), and where the rider is while on the way.

| Where | What |
|---|---|
| `/book/<company>` (the booking page) | after booking, the guide lands on their order; on later visits the page lists "I tuoi ordini" remembered on that device |
| `/track/<token>` | the guide's page for one order, from its private link (shareable, bookmarkable) |
| Order details (admin) | **Link per la guida**: copy it, send it to the guide on WhatsApp, open the page, or make a new link if it was shared by mistake |
| Settings → Azienda (admin) | two switches: *La guida vede il rider* (name and phone) and *La guida vede dove si trova il rider* |
| Rider page | a switch **Condividi la mia posizione con la guida** (off by default, the rider's choice) |

## What the guide sees

- **Progress:** request received → rider assigned → radios on the way → delivered → pickup → radios picked up, with the time of each step
  (from the order's history) and the planned time of what is ahead. A cancelled order says so. The page refreshes by itself every 15 seconds.
- **The rider** of the current leg (delivery, then pickup), from the moment one is assigned until that leg ends: **first name and phone**
  (the guide can call or message them on WhatsApp; the message is ready-made). Nothing else about the rider.
- **Where they are:** only while the rider is **on the way** (out for delivery or pickup), only if the rider shares it and the company allows it,
  and only if the position is under 10 minutes old. It shows on an OpenStreetMap map (no key needed) with a link to open it in the phone's maps.
- The order's own details (radios, channel, delivery and pickup times and addresses) and nothing about other orders or other guides.

## How it is protected

- Every order has a random **link token** (32 hex characters, `orders.tracking_token`). Whoever has the link sees *that order*; nothing is
  readable without it (`get_order_tracking` is the only door, and answers `null` for an unknown token, for an order closed more than 14 days ago,
  and for a suspended company). The token comes back from the public booking; an admin can send it or replace it (`admin_regenerate_tracking_token`:
  the old link stops working at once).
- **Rider position:** stored in a private table, **one row per rider, only the last position**, and **only while the rider has an order on the way**:
  a report outside a trip is refused and deletes the stored row, and finishing or reassigning the trip deletes it (database trigger). Nothing is kept
  as a history. The browser cannot track in the background, so sharing works only while the rider's page is open; it is off by default,
  remembered on the device, visible on screen ("Posizione condivisa") and the rider can stop at any time.
- The company chooses what guides may see (the two switches). With the first off, the guide sees only the progress.
- The phone number and the position are not in any link or message; they are fetched from the server while the page is open.

## Data

Migration `supabase/migrations/20261203000000_order_tracking.sql`; tests `supabase/tests/order_tracking.test.sql`.

| Object | What |
|---|---|
| `orders.tracking_token` | the link token (unique, generated for every order, also the existing ones) |
| `tenants.guide_sees_rider`, `tenants.guide_sees_location` | what the company lets guides see (both on by default) |
| `private.rider_locations` | the rider's last position (`lat`, `lng`, `accuracy_m`, `recorded_at`); no access for app users |
| `get_order_tracking(p_token)` → jsonb | callable **without signing in**; the guide's view (below) |
| `report_rider_location(p_lat, p_lng, p_accuracy?)` → boolean | a rider's phone reports its position; stored only on a trip; returns whether it was stored |
| `admin_regenerate_tracking_token(p_order_id)` → text | a new link; the old one stops working |
| `create_public_order(...)` → text | now returns the tracking token (it returned the order id) |

`get_order_tracking` returns `{company, slug, timezone, status, guide_name, radios_count, radio_channel, delivery_at, delivery_address, delivered_at, pickup_at,
pickup_address, picked_up_at, rider: {name, phone, leg} | null, location: {lat, lng, accuracy_m, at} | null, events: [{status, at}]}`.

## Web, mobile

The rider's **web** page reports the position every 20 seconds while a trip is on and the page is open (browser geolocation; the web server's
`Permissions-Policy` header now allows it for the app itself). The Flutter app can do the same in the background, which is the better experience:
see [MOBILE_UPDATES.md](MOBILE_UPDATES.md) (planned for later). The mobile app does not need changes for the guide's page.

## Deployment

Apply the migration and rebuild the web app container ([DEPLOYMENT.md](DEPLOYMENT.md#6d-guide-tracking)). The new web image also sends
`Permissions-Policy: geolocation=(self)`; if your reverse proxy adds its own `Permissions-Policy` header, it must not forbid geolocation either.

## Privacy and labour law: before going live

Position data is personal data of riders, and tracking workers is regulated (in Italy, art. 4 of the Statuto dei lavoratori and the GDPR
principles of necessity, transparency and minimisation). The design is conservative (opt-in by the rider, only on a trip, last position only,
deleted at the end, company switch), but **update the privacy policy** (`/privacy`: new data: position of riders on a trip, shown to the guide
of the order being served) and tell your riders, and check with your advisor whether your agreements with riders need anything more. The page
and its texts are not legal advice. See [TODO.md](TODO.md#14-guide-tracking-follow-ups).
