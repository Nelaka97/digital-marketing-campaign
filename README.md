# Digital marketing campaign: leads dashboard

Tracks small and mid-size Latvian businesses that have no website, or a broken or outdated one, from first find to signed client. It covers the categories in `config/categories.json` and the cities in `config/cities.json`.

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
| `python3 scripts/collect_overture.py <release> data` | Collects businesses from Overture Maps into one file per city, ready to import. |
| `npm run import -- data/riga.json ...` | Adds the new ones. A business that is already there keeps its stage, notes, website and verdict. |
| `npm run check-sites` | Opens each unchecked website, and looks for a website for each lead without one. Stop it at any time and run it again to carry on. |
| `npm run check-sites -- --retry` | Opens the failing sites again, an hour or more after their last check, and those whose check never finished. |
| `npm run check-sites -- --all --sector=pets` | Checks leads again that already have a result, after a change to the checker. Use `--city=Rīga` or `--ids=12,34` for another part, or neither for all of them. Verdicts you set by hand stay. |
| `npm run check-sites -- --search --before=2026-12-24T10:30` | Looks again for a website for each "Probably no website" lead that was not checked since that time. Run it again to carry on. |
| `npm run report -- data/leads.csv` | Counts leads by city, category and status. With a file name, also writes the ones worth a pitch, the strongest first. Confirmed leads and "Probably no website" are counted apart. |
| `npm run verdicts -- data/verdicts.json` | Records what a person found out. Automatic checks never replace these. |
| `python3 scripts/build_map.py <release>` | Draws the base maps that are missing in `public/maps`. |
| `npm test`, `npm run lint`, `npm run typecheck` | Checks. |

The Python scripts need `pip install pyarrow shapely`.

### Add a category or a city

Add it to `config/categories.json` (its paths in the [Overture category tree](https://docs.overturemaps.org/guides/places/)) or `config/cities.json` (its name and division type in Overture). Then run the collector, `build_map.py` for a new city, and the import. No code changes.

The database tests run only when `TEST_DATABASE_URL` points to a migrated test database. They add and remove their own rows.

After changing `db/schema.ts`, run `npm run db:generate` and `npm run db:migrate`.

## What each status means

| Status | Meaning |
| --- | --- |
| No website | Confirmed by a person, or the address only forwards to a social profile. |
| Website down | Failed on two or three checks at least an hour apart, or shows a parked page or a spam site. |
| Outdated | See the points below. |
| Probably no website | None in the open data, and none with the business's phone or email at its email domain or likely addresses. Branches of a business that has a website share the verdict of that website. |
| Probably closed | The website is dead and the map data also doubts the business is open, or a person found that it closed. |
| Can't confirm | The site refuses automatic checks, it mentions neither the business nor Latvia, or a person could not settle it. The reason is on the lead. |
| Website fine | Nothing to sell, as far as a check can tell. |

## How leads are ranked

The list starts with the strongest leads, and each one says why it ranks where it does. No website ranks highest, then sites with several signs of age. Many businesses with a dead website have closed, so those rank below until somebody saw that the business is active, for example on its Facebook page. Record that in the lead form, or with `active` and `activity` in the verdicts file. It moves the lead up or down and leaves the website result alone. A site whose only fault is the missing secure connection may still look modern, so it ranks lower. "Probably no website" is not confirmed: there, businesses that are surely open and have a phone and an email come first. Public bodies, churches and associations go last. The points are in `strength` in `lib/leads.ts`.

"Confirmed leads" are the first three statuses above.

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
| Only an "under construction" page | 2 |

The checker tries https, the www or non-www twin, http, and the front page when a listed subpage is gone. When the machine itself is offline it stops without saving anything.

## Data

- Lead files belong in `data/`, which git ignores. Never commit them: they hold phone numbers and email addresses.
- Places come from [Overture Maps](https://docs.overturemaps.org/attribution/) (CDLA-Permissive-2.0 and Apache-2.0). Each lead keeps its source and record id.
- The map is drawn from Overture data based on OpenStreetMap ([ODbL](https://www.openstreetmap.org/copyright)), so keep the credit in the footer.
- Google Maps content is not used, because Google's terms do not allow storing it.
