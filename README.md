# KPA photographers' portal

Members-only website for the association, in Gujarati and English. Built so far: registration,
login, admin approval, profiles, admin panel (stage 1); equipment, availability calendar, member
search and member pages (stage 2); work requirements, booking confirmation and on-site notifications
(stage 3); portfolio photos and videos (stage 4).

Built with Next.js, PostgreSQL (Drizzle ORM) and Tailwind CSS.

## First run

You need Node.js 22+ and PostgreSQL 15+ installed. Setup creates its own private database in
`.localdb/` on port 5434 and does not touch any PostgreSQL service you already run.

```
npm install
npm run setup
npm run admin:create -- 98XXXXXXXX "Your Name"
npm run dev
```

Open http://localhost:3000 and log in with the number and the temporary password that
`admin:create` printed.

After restarting the computer, run `npm run db:start` before `npm run dev`.

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Start the site for development |
| `npm run build`, then `npm start` | Production build |
| `npm test` | Automated tests (they use the separate `kpa_test` database) |
| `npm run test:e2e` | Browser tests (they need Microsoft Edge) |
| `npm run typecheck`, `npm run lint` | Code checks |
| `npm run db:start`, `npm run db:stop` | Start or stop the local database |
| `npm run db:generate`, `npm run db:migrate` | Create and apply database changes |
| `npm run backup` | Copy the database and the portfolio photos to `backups/` |
| `npm run admin:create -- <WhatsApp number> "<name>"` | Add an admin, or reset an admin's password |

## Who can do what

| Account | Access |
|---|---|
| Waiting for approval, or not approved | Own status, profile, equipment and calendar |
| Approved member | The same, plus an own portfolio, work posts, and approved members with their contact details and portfolio |
| Suspended | Cannot log in |
| Admin | Everything an approved member can do; approve, reject, suspend, edit and delete members; reset passwords; remove their photos and videos; manage categories and cities |

Admins cannot change other admins in the website. Use `admin:create` for that.

Members' numbers are not checked by SMS. Before approving, an admin must call the number and
confirm who it belongs to, because approval opens every member's contact details.

## Going live

[LAUNCH.md](LAUNCH.md) has the steps, the backups and the checks. `.env.example` explains the settings.

- Portfolio photos are kept in the `.uploads` folder during development. Vercel cannot keep files, so it
  needs a private S3-compatible bucket. The folder or bucket must never be public.

- Use HTTPS. The login cookie is only sent over HTTPS. If the site runs on the association's main
  domain, all its subdomains need HTTPS too.
- On your own server, put the site behind a reverse proxy, set `TRUST_PROXY=true`, and do not let
  visitors reach the Node.js port directly. Vercel needs none of this.
- Keep `sslmode=verify-full` in `DATABASE_URL`, and give the site a database user that can only
  read and write its tables. Run migrations with a separate, more powerful user.
- After importing many members at once or restoring a backup, run `ANALYZE;` once in the database.
  Until PostgreSQL has fresh statistics, member search can be slow.
