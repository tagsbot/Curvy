# Curvy code signing policy

This page exists so that anyone installing Curvy, and the SignPath
Foundation, can see exactly how Curvy's released binaries are produced
and signed.

## What gets signed

Only the Windows installers produced by the public GitHub Actions
workflow in this repository
([`.github/workflows/build-windows.yml`](.github/workflows/build-windows.yml)),
from the tagged commit the release points at:

- `Curvy-<version>-x64.exe` - the installer
- `Curvy-<version>-portable.exe` - the portable build

Nothing is built on a personal machine and then uploaded. Every release
artifact can be rebuilt from the source in this repository at the
matching tag.

## Who is involved

This is a single-maintainer project. The author, reviewer and approver
roles are all held by the repository owner, who is also the only person
with write access.

- **Author** - writes the code and opens the changes.
- **Reviewer** - reviews changes that come from anyone else before they
  are merged.
- **Approver** - approves each signing request by hand. Signing is never
  automatic: a release is signed only after a human approves that
  specific build.

Multi-factor authentication is required on the GitHub account and on the
signing service account.

## How a release happens

1. Changes land on `main` in the public repository.
2. The version in `package.json` is raised.
3. GitHub Actions builds the installers on a clean `windows-latest`
   runner from that commit.
4. The build is approved by hand, and only then signed.
5. The signed installers are published on the GitHub releases page.

## Reporting a problem

Security issues can be reported privately through GitHub's security
advisory form on this repository, or by email to the address on the
project website. Please do not open a public issue for a vulnerability.

## Privacy

Curvy sends no telemetry, no analytics and no usage data anywhere. It
has no account system and no server of its own. Browsing history,
bookmarks, downloads and settings are stored only on the user's own
computer, and are never transmitted. Network requests are made only to
the sites the user visits, plus - if the user turns these on - the
filter-list URL in settings, the add-on catalogue, and add-on downloads
from their own release pages.

## Attribution

Free code signing provided by [SignPath.io](https://signpath.io),
certificate by [SignPath Foundation](https://signpath.org).

*(This attribution line is required by the SignPath Foundation
programme, and applies once that application is accepted. Until then,
releases are signed with the project's own certificate - see
[docs/CODE-SIGNING.md](docs/CODE-SIGNING.md).)*
