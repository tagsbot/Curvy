# Curvy member portal

The site that lives at **curvy.nisar.me**. Members register with an
invite code, sign in, download Curvy, and are given one licence key
each. You get an admin panel for codes, members, keys and downloads.

Plain PHP 8 and MySQL. No Composer, no Node, no build step — upload
the files and run one page.

---

## What goes where

```
curvy.nisar.me/          <- upload everything here
  index.php              landing page
  register.php           invite-code registration
  login.php  logout.php
  dashboard.php          member's download + licence key
  download.php           serves the installer, signed-in members only
  install.php            run once, then DELETE IT
  admin/                 your panel
  inc/                   code + config (blocked from the web)
  storage/releases/      the .exe files (blocked from the web)
  assets/
```

---

## Setting it up on Hostinger

1. **Make the subdomain.** hPanel → Domains → Subdomains → `curvy`.
   Note the folder it creates, usually `public_html/curvy`.

2. **Make a database.** hPanel → Databases → MySQL Databases. Create a
   database and a user, and keep the name, user and password.

3. **Upload.** Put the contents of this folder into the subdomain's
   folder, with File Manager or FTP. `index.php` must sit at the top of
   that folder, not inside another folder.

4. **Run the installer.** Open `https://curvy.nisar.me/install.php`,
   fill in the database details and your admin account, submit.

5. **Delete `install.php`.** It is the only page that writes
   configuration — do not leave it on the server.

6. **Force HTTPS.** hPanel → Advanced → SSL. Passwords must not travel
   unencrypted.

---

## Day to day

**Invite someone**
Admin → Invite codes → Create code. Send them the code. Nobody can
register without one. A code can be single-use or shared by several
people, and can expire.

**Keep keys in stock**
Admin → Licence keys shows how many are spare. To add more: open
Curvy → `curvy://admin` → load your signing key → **Generate a batch**
→ save the file → upload it here. Your private signing key never
touches this server, so breaking into the site does not let anyone
forge a key.

**Publish a build**
Admin → Downloads. If the installer is larger than the upload limit
shown on that page — it usually is, Curvy is about 124 MB — put the
.exe into `storage/releases/` with File Manager, then use *Register a
file already on the server*. The file is renamed to something
unguessable and can only be fetched through `download.php` by a
signed-in member.

**Remove someone**
Suspend them under Admin → Members. That stops them signing in and
downloading. It does **not** stop a copy of Curvy that is already
activated — for that, add their member id to the withdraw list in
`curvy://admin`, sign the policy, and upload `policy.json` to the URL
in their keys. Both steps, every time.

---

## What is protected, and how

- Passwords are stored with `password_hash`, never in plain text.
- Every form carries a CSRF token; a POST without it is refused.
- Five failed sign-ins from one address and that address waits fifteen
  minutes.
- All queries use prepared statements.
- Session cookies are HttpOnly, SameSite=Lax, and Secure over HTTPS.
  The session id is regenerated on sign-in.
- `inc/` and `storage/` are blocked by `.htaccess`, and release files
  are additionally stored under random names, so even if those rules
  were ignored the installer is not reachable by guessing a URL.
- `robots.txt` keeps the portal out of search results.

---

## Known limits, so they are not a surprise

- **No password reset email.** Shared hosting mail is unreliable and
  silently lands in spam, so there is no self-service reset. A member
  asks you, and you reset it under Admin → Members, which shows the new
  password once. Adding proper email later means an SMTP service.
- **Bandwidth.** Every download is about 124 MB from your hosting. A
  hundred downloads is roughly 12 GB. Watch your plan's limit.
- **One key per member, forever.** A member keeps the key they were
  given. If they need a second machine, give them another key by hand
  from `curvy://admin`.
- **Suspending is not revoking.** Explained above. Two different
  systems: this portal controls access to the download, the policy file
  controls the browser.
- **No payments.** Registration is free and invite-only. If you sell
  later, that is a payment provider and an orders table on top of this.
