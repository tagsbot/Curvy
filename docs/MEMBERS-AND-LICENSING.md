# Running Curvy as a members-only browser

Curvy ships with licensing switched **off**. Out of the box it is an
ordinary browser: no activation screen, no keys, nothing contacted.
Everything below is opt-in, and you turn it on by building Curvy with
your own publisher key inside it.

---

## What this system actually does

A licence key is a short line of text that carries a member's name and
an expiry date, signed with a private key only you have. Curvy checks
that signature against the public key built into the app. Because the
maths is done locally, activation works with no server, with no account
and with nothing sent anywhere.

**It will not stop a determined, technical person.** The whole program
sits on their computer, so the check can be edited out of their own
copy. No downloadable app escapes that — not Curvy, not anything else.
What this gives you is real control over *who you hand Curvy to*, *how
long their access lasts*, *what settings they are allowed to change*,
and *who keeps getting updates*. Treat it as that, not as a lock.

---

## One-time setup

### 1. Create your signing key

Open Curvy and go to **`curvy://admin`** (or Menu → type the address).
Click **Create one**.

You get two halves:

- **Private key** — save it with the button provided, keep it on your
  own PC, back it up offline. Never commit it, never email it, never
  put it in GitHub secrets. If you lose it you cannot issue or withdraw
  anything again.
- **Public key** — harmless to publish.

### 2. Put the public key into the build

Open `src/main/config.js` and fill in:

```js
const PUBLISHER = {
  name: 'Your Name',
  key: 'MCowBQYDK2Vw…'      // the public key you just copied
};
```

Commit, push, and let GitHub Actions build. **That** installer is the
members-only one. Any build where `key` is empty stays unlocked.

---

## Giving someone access

1. `curvy://admin` → **Load signing key** → pick your private key file.
2. Fill in the member's name, an id, and an expiry date if you want one.
3. **Issue and add to list** → **Copy key**.
4. Send them the key and the installer. They paste the key into the
   activation screen on first run.

The member list is only your own record. Save it with **Save list to a
file** so you still have it next time.

### Expiry

A key with an expiry stops working on that date, with no server
involved. This is the simplest way to run access yearly: issue keys
that expire, and reissue to whoever should continue.

---

## Controlling settings, and withdrawing access

Both are done with a **policy file** — one signed JSON file that you
host anywhere (the raw file in this repository works, and costs
nothing).

In `curvy://admin`, under **Policy**:

- tick the settings you want fixed for everyone (theme, ad blocker,
  add-ons, HTTPS-first). Members see them as "Set by the publisher" and
  cannot change them;
- put the ids of anyone whose access should end in the withdraw box;
- set a minimum version if you want to push everyone past an old build;
- raise the **policy version** by one each time;
- **Sign policy** → **Save policy.json**.

Upload `policy.json` to a URL, and put that URL in the **Policy URL**
field when you issue keys. Each copy of Curvy fetches it at startup,
checks the signature, and applies it.

A few deliberate details:

- Curvy refuses a policy whose signature does not match the build, so
  nobody can forge one.
- It refuses a policy **older** than the one already installed, so an
  old file cannot be replayed to undo a withdrawal.
- If a member's key has no policy URL, their copy never contacts
  anything at all. Forced settings and withdrawal only reach members
  whose keys carry the URL.
- Withdrawal takes effect the next time that copy fetches the policy.
  It is not instant, and a member who stays offline keeps working until
  their key expires. Expiry dates are the backstop.

---

## Updates

Curvy checks the GitHub releases page and tells you when a newer
version exists. Nothing downloads or installs by itself — an update
that replaces the browser silently looks exactly like an attack, so it
always asks. Members see it under **Settings → Updates**.

If a policy sets `minVersion` above what they are running, the update
is marked as required by the publisher.

Updates only work in an installed copy, not in a development run.

---

## Honest limits, in one place

- **A technical member can bypass the check.** Covered above.
- **Device limits are not enforced.** A key is tied to the computer it
  was first activated on, and Curvy refuses it on a second machine —
  but a member can always deactivate and reactivate elsewhere, and
  Curvy has no server to count installs. If you need real device
  counting you need a server, which is a different project.
- **The repository is public, so the installer is public.** Anyone can
  download it; only members can activate it. If you want the binary
  itself private, GitHub releases is the wrong place for it.
- **Withdrawal needs the policy URL.** Without it there is no way to
  reach an installed copy.
- **Signing is separate.** Licensing says who may use Curvy; code
  signing says the installer is genuinely yours. See
  [CODE-SIGNING.md](CODE-SIGNING.md).
