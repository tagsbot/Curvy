# Code signing for Curvy

Windows treats an unsigned installer as suspicious, and there is no way
to switch that off from inside the application. The only real fix is to
sign the installer. This document covers the free routes, what each one
actually achieves, and what it does not.

---

## The honest summary

| Route | Cost | Publisher shown as | Removes "Unknown publisher" | Removes SmartScreen |
|---|---|---|---|---|
| Nothing (today) | free | Unknown publisher | no | no |
| Your own certificate | free | your name, **after members install it once** | yes, for those members | not by itself |
| SignPath Foundation | free | *SignPath Foundation* | yes, for everyone | builds over time |
| Commercial OV certificate | ~€70-200/yr | your name | yes, for everyone | builds over time |
| Microsoft Store | free | Microsoft | yes | yes, but the app must be public |

Two things are worth understanding, because most guides blur them:

**The signature** says who built the file and proves it was not modified
afterwards. Any certificate Windows trusts will do this.

**SmartScreen** is a separate Microsoft reputation service. It asks "has
Microsoft seen this exact file, and this publisher, enough times to
consider them safe?" A brand new file from a new publisher has no
history, so it can warn even when the signature is perfectly valid.
Microsoft's own documentation is explicit that extended-validation
certificates no longer buy instant SmartScreen trust either. Reputation
is earned by signing every release with the *same* certificate over
time, so switching certificates resets it.

Nobody can make SmartScreen quiet on day one for free. Anyone who tells
you otherwise is selling something.

---

## Route A - your own certificate (recommended for a closed group)

This is the right fit while Curvy goes to a known set of people.

```powershell
# once, on your PC
powershell -ExecutionPolicy Bypass -File scripts\make-cert.ps1 -Publisher "Your Name"

# after each release
powershell -ExecutionPolicy Bypass -File scripts\sign.ps1 -Exe "C:\Downloads\Curvy-1.5.0-x64.exe"
```

Give members the signed `.exe` plus `curvy-public.cer`, and point them
at [MEMBER-INSTALL.md](MEMBER-INSTALL.md).

**Keep the private key on your own machine.** Do not commit it, do not
put it in GitHub Actions secrets, do not email it. Everyone who installs
your certificate is trusting that key; if it leaks, anything signed with
it runs on their PCs without a warning. Back it up offline.

Sign every release with the same certificate, and note the expiry date -
`make-cert.ps1` sets five years. Timestamping is already on, so
installers signed today keep verifying after the certificate expires.

---

## Route B - SignPath Foundation (free, for public open-source releases)

SignPath Foundation gives qualifying open-source projects a real
OV-level certificate at no cost. The key lives on their hardware and
signing happens inside your CI pipeline, so there is no file to leak.

Apply at <https://signpath.org/> ("Apply for Free Code Signing") with
the repository URL, the download page URL, and a description.

What they require, and how Curvy stands today:

| Requirement | Curvy |
|---|---|
| OSI-approved licence, no proprietary parts | MIT - met today |
| Public repository | met today |
| Already released, actively maintained | met today |
| Built from source by automated CI | met - GitHub Actions |
| Named author / reviewer / approver roles, same team as maintainers | you hold all three - state it |
| MFA on GitHub and SignPath for everyone | **turn GitHub MFA on before applying** |
| A published code signing policy | [CODE_SIGNING_POLICY.md](../CODE_SIGNING_POLICY.md), linked from the README |
| Each release approved by hand before signing | the policy says so |

Two things to weigh before applying:

1. **The certificate is issued to "SignPath Foundation".** That is the
   publisher name Windows will show, not yours.
2. **No proprietary components.** The planned licence-key and
   members-only system would need to be open source too, or live
   outside this repository. If Curvy is going to stay closed, Route A
   is the honest choice.

---

## Route C - what is not available

- **Azure Artifact Signing** (formerly Trusted Signing), about $10/month
  and Microsoft's own service, is limited to organisations in the USA,
  Canada, the EU and the UK. Pakistan is not eligible.
- **Microsoft Store** signing is free and avoids SmartScreen entirely,
  but the app has to be publicly listed and pass review - the opposite
  of members-only distribution.

---

## What Curvy already does without a certificate

Signing proves who shipped the file. It does not make the browser safe
by itself. Since 1.5.0 Curvy also:

- runs every page in a sandboxed process with no access to your files
  or to Windows;
- refuses any message from a web page to the browser's own internals;
- blocks web pages from navigating or embedding their way into Curvy's
  internal pages;
- rejects invalid HTTPS certificates outright, with no "continue
  anyway" button;
- tries HTTPS first and warns before loading an unencrypted page;
- asks before keeping or opening a downloaded file that Windows could
  execute;
- ships no free public proxy servers, which were removed in 1.5.0.
