# Installing Curvy (for members)

Curvy is signed with its own certificate rather than one bought from a
commercial authority. That means Windows does not recognise the
signature until you tell it to, once. After that step every future
Curvy update installs normally and Windows shows the publisher name
instead of "Unknown publisher".

You only do steps 1 and 2 once, ever.

---

## 1. Install the Curvy certificate

You will have been given a file called **`curvy-public.cer`**. It
contains no secret - it is only the public half that lets Windows check
the signature.

1. Double-click `curvy-public.cer`.
2. Click **Install Certificate**.
3. Choose **Current User**, then **Next**.
4. Choose **Place all certificates in the following store** → **Browse**
   → **Trusted Root Certification Authorities** → **OK** → **Next** →
   **Finish**.
5. Windows warns you that it cannot verify where the certificate came
   from. That warning is expected: it is asking whether you trust the
   person who gave it to you. Click **Yes** only if you got this file
   directly from Nisar.

Then repeat steps 1-4 once more, but in step 4 choose **Trusted
Publishers** instead of Trusted Root Certification Authorities.

### What you are agreeing to

Be clear about this before you click Yes. Installing a certificate into
Trusted Root means your PC will from then on trust **any** program
signed with that certificate, not just Curvy. If that signing key were
ever stolen, software signed with it would run on your machine without a
warning. Install it only if you trust the person distributing Curvy, and
remove it (below) if you ever stop using Curvy.

### Removing it later

Press `Win+R`, type `certmgr.msc`, press Enter. Look under **Trusted
Root Certification Authorities → Certificates** and **Trusted Publishers
→ Certificates**, find the Curvy entry, right-click → **Delete**.

---

## 2. Install Curvy

Run `Curvy-x.y.z-x64.exe`.

Windows may still show a blue **"Windows protected your PC"** box the
first time. That box is Microsoft Defender SmartScreen, which is a
separate system from the signature: it checks whether Microsoft has seen
this exact file before, and a brand new file from a small publisher has
no history yet. Click **More info** → **Run anyway**.

SmartScreen stops asking as the same file becomes more widely seen. If
you would rather not see it at all, copy the installer from a USB stick
or a shared folder instead of downloading it in a browser - files that
did not arrive from the web are not marked for a SmartScreen check.

---

## 3. Check you got the real file

Before installing, you can confirm the file is the one that was built
and signed, and was not tampered with on the way:

1. Right-click `Curvy-x.y.z-x64.exe` → **Properties** → **Digital
   Signatures**. There should be one signature, and the signer name
   should be the publisher you were told to expect.
2. Open it and check **This digital signature is OK**.

If there is no Digital Signatures tab at all, the file is unsigned -
do not install it, and ask for the correct one.

---

## Why not just buy a normal certificate?

A commercial code signing certificate costs roughly €70-200 a year and
requires identity documents. For a browser handed to a known group of
people, the certificate above does the same job for free. If Curvy is
ever released publicly, a commercial certificate (or the free SignPath
Foundation programme for open-source projects) is the right next step -
see `docs/CODE-SIGNING.md`.
