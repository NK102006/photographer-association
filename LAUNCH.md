# Launch guide

What has to happen before members can use the portal, in this order. Nothing here is done
automatically.

## 1. Decide and prepare

- [ ] **Accounts belong to the association**, not to one person: domain, hosting, database, photo storage.
      Two people should be able to log in to each, with two-step login switched on.
- [ ] **A Gujarati speaker has read every page**, including error messages.
- [ ] **A committee member is responsible** for approving members and for requests to correct or delete data.
- [ ] **Members know what is shared**: approved members see each other's name, number, work and portfolio.
- [ ] **Admins choose strong passwords.** The portal accepts any password of 8 characters for admins, and
      an admin can see, change and delete everything. Use at least 12 characters that are used nowhere else.

## 2. Create the services

| What | For Vercel | On your own server |
|---|---|---|
| Website | Vercel project | Node.js 22+ behind nginx or Caddy with HTTPS |
| Database | Hosted PostgreSQL 15+, close to the website's region | PostgreSQL 15+ on the server |
| Portfolio photos | A **private** Cloudflare R2 or Amazon S3 bucket | A folder outside the project, or a bucket |

Members' photos need about 0.35 MB each. 500 members with 20 photos each need roughly 3.5 GB.

For a bucket, create an access key that can only read, write and delete objects in this one bucket.
Do not switch on public access: the website checks who may see a photo.

## 3. Settings

Enter these in the hosting settings, never in a file that is shared. `.env.example` explains each one.

| Setting | When |
|---|---|
| `DATABASE_URL` | Always, with `sslmode=verify-full` if the database is on another computer |
| `S3_BUCKET`, `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REGION` | With a bucket. Required on Vercel |
| `STORAGE_DIR` | Own server without a bucket |
| `TRUST_PROXY=true` | Own server. Without it, a stranger can block everybody's login |

Do not copy the `.env` file or the `.localdb`, `.uploads` and `backups` folders to the hosting, and do
not put them or any list of members or passwords in the project's code storage.

## 4. Go live

1. Create the tables: `npm run db:migrate`, with `DATABASE_URL` of the new database.
2. Create the first admin: `npm run admin:create -- <WhatsApp number> "<name>"`.
3. Publish the website and open it over `https://`.
4. Log in as the admin and set the final password.

## 5. Check on the live website

- [ ] Register a test member from a phone, approve it, and log in with it.
- [ ] Upload a profile photo and three portfolio photos from an Android phone and from an iPhone.
- [ ] The copied address of a portfolio photo shows nothing in a private window.
- [ ] Post a requirement, accept it with a second account, and see the date booked in the calendar.
- [ ] Call and WhatsApp open with the right number.
- [ ] Make a backup, and restore it once into an empty database (see below).
- [ ] Delete the test members.

Then invite 10 to 20 members first, and everybody a week later.

## Backups

```
npm run backup
```

This writes the database to `backups/database-<time>.dump` and copies new portfolio photos to
`backups/photos/`. It needs the PostgreSQL programs on this computer, at least as new as the server.

- Make one **every day**, and switch on the hosting's own database backups as well.
- Keep a copy somewhere other than the website's server, encrypted, for example with BitLocker.
- Delete old copies after 30 days. They contain the data of members who have since been deleted, and
  `backups/photos/` keeps their photos too: empty that folder once a month and make a new backup.

### Restore

Restore into a **new, empty** database, never over the one in use:

```
pg_restore --no-owner --no-privileges --exit-on-error --dbname "<address of the empty database>" backups/database-<time>.dump
```

Point `DATABASE_URL` at the restored database, then:

```
npm run backup -- restore-photos
```

Run `ANALYZE;` once in the database. Everybody has to log in again. Delete members again who were
deleted after the backup was made.

## Every month

- Look at the admin log for highlighted warnings.
- Run `npm audit` and install security updates, then run the tests before publishing.
- Check that the last backup exists and is not empty.
- Remove admins who have left the committee.
