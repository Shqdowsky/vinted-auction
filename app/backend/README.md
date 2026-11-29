# Backend

## Seeding the database

`npm run seed` **wipes and re-creates** its target. To protect real data it targets the **test** database and Redis index by default (`DATABASE_URL_TEST`, `REDIS_URL_TEST`).

- `npm run seed` seeds the `*_TEST` database. A plain run can never touch your working data.
- `npm run seed -- --main` deliberately seeds the real `DATABASE_URL` / `REDIS_URL` (also wipes).

The Redis wipe only deletes `auction:*`, `ratelimit:bid:*` and `bull:auction-end:*` keys, never the whole database.
