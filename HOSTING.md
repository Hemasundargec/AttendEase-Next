# Hosting AttendEase online: step by step (about 30 minutes)

You need: a GitHub account (you have it), a free MongoDB Atlas account, a Render account, and the Gmail sender account with its App Password. Nothing secret goes into GitHub; you paste secrets into the Render dashboard only.

## Step 1. Database (MongoDB Atlas)
1. Sign up at https://www.mongodb.com/cloud/atlas and create a free **M0** cluster (region: Mumbai if offered).
2. **Database Access** -> Add user (username + a long password). Keep the password.
3. **Network Access** -> Add IP address -> **Allow access from anywhere** (0.0.0.0/0). Render's addresses change, so this is needed; the password protects it.
4. **Connect** -> Drivers -> copy the connection string. Replace `<password>` with your password and add the database name before the `?`, e.g. `...mongodb.net/attendease?retryWrites=true&w=majority`.

## Step 2. Gmail App Password (if you do not have it yet)
Google Account of the sender -> Security -> turn on 2-Step Verification -> App passwords -> create one. It is 16 letters. Use it as `SMTP_PASS`, never your normal password.

## Step 3. Website (Render)
1. Sign up at https://render.com with GitHub.
2. **New -> Blueprint**, choose the repository **AttendEase-Next**. Render reads `render.yaml`.
3. Fill the prompted values:
   - `MONGODB_URI`: the string from Step 1
   - `SMTP_USER`: sender Gmail address; `SMTP_PASS`: the App Password; `MAIL_FROM`: `AttendEase <sender@gmail.com>`
   - `VITE_SITE_URL`, `SITE_URL`: your Render address, e.g. `https://attendease-xxxx.onrender.com` (shown after creation; if unknown now, put anything, then fix it and redeploy)
   - `CANONICAL_HOST`: the same without `https://`
4. Wait for the deploy. Open `https://YOUR-SITE/api/health`. It must show `"storage":"mongodb"`.

## Step 4. First administrator
In Render, open your service -> **Shell** and follow section 3/6 of `DEPLOY.md` (`node server/scripts/create-admin.js`). Then log in at `/login` and open **Admin**.

## Step 5. Check email works
Admin -> Emails -> **Check SMTP login**, then **Send test** to yourself. If the check fails, the App Password or sender address is wrong.

## Step 6. Keep it awake (important)
Render's free plan **sleeps after 15 minutes**, and reminders at 5, 8 and 10 PM are not sent while it sleeps. Pick one:
- **Free:** create a monitor at https://uptimerobot.com for `https://YOUR-SITE/api/health` every 5 minutes. This usually keeps the service awake. Free instances also have monthly hour limits, so it is not guaranteed.
- **Dependable:** switch the service to the paid **Starter** plan (about $7/month). Recommended before real students depend on reminders.

## Step 7. Backups and updates
- Backups: see `BACKUP.md` (Atlas free M0 has no automatic backups; run the backup script or upgrade).
- Updates: push to the `main` branch of AttendEase-Next; Render redeploys automatically.

## Common problems
- Health says `"storage":"memory"` -> `MONGODB_URI` is missing; accounts would be lost on restart. Fix before letting anyone register.
- Health returns 503 -> database unreachable: check the Atlas password and Network Access.
- Login works but no emails -> repeat Step 5.
