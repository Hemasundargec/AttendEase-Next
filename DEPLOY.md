# Putting AttendEase online (so every student can use it)

Local development keeps data in memory, so it disappears on restart. For real students you need a **database (MongoDB Atlas, free)** and a **host (Render, free)**.

## 1. Database: MongoDB Atlas
1. Create a free account and a free **M0** cluster at https://www.mongodb.com/atlas.
2. Database Access: create a user with a strong password.
3. Network Access: allow `0.0.0.0/0` (Render's addresses change).
4. Connect, Drivers: copy the connection string (`mongodb+srv://...`), replace `<password>`, and add a database name: `.../attendease?retryWrites=true&w=majority`.
5. **Test the database code once from your laptop** (this checks every repository against real MongoDB):
   ```
   cd server
   set TEST_MONGODB_URI=mongodb+srv://...   (PowerShell: $env:TEST_MONGODB_URI="mongodb+srv://...")
   npm test
   ```
   The two "mongo" tests should now run instead of being skipped. They clean up after themselves; use a throwaway database name such as `attendease_test`.

## 2. Host: Render
1. Push is already done: the code is at https://github.com/Hemasundargec/AttendEase-Next.
2. On https://render.com choose **New, Blueprint**, pick the repo (it reads `render.yaml`).
3. Fill the prompted values: `MONGODB_URI`, and your site address for `VITE_SITE_URL`, `SITE_URL`, `CANONICAL_HOST` (you get the address after the first deploy; set these and redeploy).
4. `JWT_SECRET` and `FORM_SECRET` are generated for you.
5. When it is live, open `https://YOUR-SITE/api/health`. It should say `"storage":"mongodb"`.

## 3. First administrator
Students register themselves. The admin account is created on the server, never through the website:
```
cd server
set MONGODB_URI=mongodb+srv://...
node scripts/create-admin.js
```
(follow the prompts / see the script header). Then log in at `/login` and open **Admin**.

## 4. Things to know
- **Free Render sleeps** after ~15 minutes without visits. The first visit takes ~30 s to wake it, and **email reminders cannot go out while it sleeps**. For dependable reminders use a paid always-on instance, or ping `/api/health` every 10 minutes with a free uptime monitor.
- **Reminder emails** need either a Gmail App Password (`SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`; host `smtp.gmail.com`, port `465` are the defaults) or `RESEND_API_KEY` + `MAIL_FROM`. Without them the app says plainly that email was not sent. After deploying, open Admin, Emails, and press **Check SMTP login** and **Send test**.
- **Recommended hosting:** a small always-on paid instance (Render Starter or a similar $5-7/month VPS) plus MongoDB Atlas (free M0 is fine to start; use M10 once you rely on backups). A server that sleeps misses the 5/8/10 PM checks. All reminder times use India time regardless of the server's timezone.
- **Several server copies are safe:** the database allows only one copy to send each student's reminder slot, and retries are claimed atomically.
- **Monitoring:** point an uptime monitor at `/api/health` (200 = healthy, 503 = database down). Server logs show every reminder run.
- **Backups:** see BACKUP.md.
- **Old database?** The subjects collection now has a different unique index (it includes the owner). On a database created with an older version, drop the `subjects` collection's indexes once (Atlas, Collections, Indexes) and restart.
- Keep `NODE_ENV=production` only on the host, never in your laptop `.env`.

## 5. Environment variables
| Name | Needed | Meaning |
|---|---|---|
| `MONGODB_URI` | production | MongoDB connection string (secret) |
| `JWT_SECRET` | production | 32+ random characters, signs login cookies (secret) |
| `FORM_SECRET` | production | signs the waitlist form token (secret) |
| `NODE_ENV` | host only | `production` |
| `SITE_URL` | yes | public address, used for links in emails (unsubscribe, open page) |
| `ALLOWED_ORIGINS`, `CANONICAL_HOST` | optional | extra allowed origins, preferred host |
| `SMTP_HOST` / `SMTP_PORT` | optional | default `smtp.gmail.com` / `465` |
| `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | for email | Gmail address, **App Password**, sender label (secrets) |
| `RESEND_API_KEY` | alternative | use instead of SMTP |
| `REMINDERS_SCHEDULER` | optional | `off` disables the scheduler on this copy |
| `TEST_MONGODB_URI` | tests only | throwaway database for the MongoDB tests |

## 6. First administrator (secure provisioning)
There is no default admin and no public admin signup. Existing students never become admins. Create the first admin from a terminal that can reach the database:
```
cd server
MONGODB_URI="mongodb+srv://..." node scripts/create-admin.js
```
It asks for a name, a username and a password (hidden, 10+ characters, letters and numbers) and stores only a bcrypt hash. Log in at `/login` with that username, then open **Admin**. Admin logins and every important admin action are recorded in Admin, Activity log (append-only).

## 7. Reminder scheduler
Runs inside the server every minute (browser not needed). Slots 5:00, 8:00 and 10:00 PM India time, never on Sunday, each within a 30-minute grace window so a restart can catch up. One row per student, date and slot guarantees no duplicates, even after restarts or with several servers. A temporary mail failure is retried after 2, then 4, then 8 minutes (4 tries in total); a rejected address is never retried; a wrong App Password is not retried until you fix it and press **Retry failed emails**. Retries never run past midnight and stop if the student finishes or switches reminders off. If the server crashes in the instant between claiming and sending, that one reminder is skipped rather than risking a duplicate. Admins can pause and resume the scheduler on the Overview page.
