# Digital marketing campaign: leads dashboard

Tracks small and mid-size Latvian businesses that have no website, or a broken or outdated one, from first find to signed client. The first category is restaurants in Riga.

```
collect places  ->  check websites  ->  review and shortlist  ->  contact  ->  replied / won / lost
scripts/            lib/site-check.ts    the dashboard             (not built yet)
```

## Run it

You need Node 22.12 or newer, and Postgres 16 (`docker compose up -d` starts one).

```sh
cp .env.example .env
npm install
npm run db:migrate
npm run dev            # http://localhost:3000
```

The app has one shared password (`DASHBOARD_PASSWORD`, user name `leads`). It is optional in development. In production the app refuses to run without it, because the database holds contact details.

## Commands

| Command | What it does |
| --- | --- |
| `npm run import -- data/leads.json` | Adds leads from a file. Leads that were already imported are left alone. |
| `npm run check-sites` | Opens each unchecked website and records what is wrong with it. `-- --all` checks every one again. |
| `python3 scripts/collect_overture.py <release> data/leads.json` | Collects Riga restaurants and cafes from Overture Maps, ready to import. |
| `python3 scripts/build_map.py <release>` | Redraws the Riga base map in `lib/riga-map.json`. |
| `npm test`, `npm run lint`, `npm run typecheck` | Checks. |

The database tests run only when `TEST_DATABASE_URL` points to a migrated test database. They add and remove their own rows.

After changing `db/schema.ts`, run `npm run db:generate` and `npm run db:migrate`.

## How a website is judged

Two points or more marks it **outdated** (`analyse` in `lib/site-check.ts`).

| Sign | Points |
| --- | --- |
| No HTTPS | 2 |
| Not set up for phones (no viewport tag) | 2 |
| Uses Flash | 2 |
| Retired HTML tags | 1 |
| Copyright line three or more years old | 1 |
| Old CMS version | 1 |
| jQuery 1.x | 1 |
| Almost empty page | 1 |

A dead domain, server error, parked or for-sale page, or certificate warning marks it **down**. An address that only forwards to a social profile counts as **no website**. If the check itself could not finish, the lead keeps its last result.

## Data

- Lead files belong in `data/`, which git ignores. Never commit them: they hold phone numbers and email addresses.
- Places come from [Overture Maps](https://docs.overturemaps.org/attribution/) (CDLA-Permissive-2.0 and Apache-2.0). Each lead keeps its source and record id.
- The map is drawn from Overture data based on OpenStreetMap ([ODbL](https://www.openstreetmap.org/copyright)), so keep the credit in the footer.
- Google Maps content is not used, because Google's terms do not allow storing it.
