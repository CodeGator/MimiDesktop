# Building and releasing

## Building here

`Build.bat` (or `npm run dist`) puts the installer and `win-unpacked\Mimi Desktop.exe` in `dist`.
If it fails for lack of the right to make symbolic links, turn on Windows' Developer Mode.

The builds are not code-signed.

The app is packaged from `src`, `package.json`, `LICENSE` and `CONTRIBUTORS.md` only
(`build.files`); the About box shows the last two. `assets` and
`build/nd0021` are copied beside it, whole, so keep nothing private in them. A file the app needs
from anywhere else must be added to the list.

## Branches

- `main` holds the last release.
- Work happens on a branch named after the version being made, such as `1.0.3`.
- `release` is only ever pushed from `main`. Pushing it starts the release workflow.

## What GitHub does

- `check.yml` checks syntax and builds the app on pull requests and on pushes to `main` and the
  version branches. Its `Dependencies` job runs `npm audit`, also weekly: it fails on any
  advisory in what ships with the app, and on high or critical ones in the build tools.
- `release.yml` builds the installer, the portable zip and `SHA256SUMS.txt`, then drafts the
  release `v<version>`, the version being the one in `package.json`. Run by hand from another
  branch, it only builds.
- Both workflows check `CONTRIBUTORS.md` against GitHub's contributors and the commits'
  co-authors: a warning in `check.yml`, a failure in `release.yml`. GitHub counts contributors
  from `main` only.
- Node is pinned, in both workflows. Actions are pinned to a commit.
- `package.json` overrides `tar` to 8, as electron-builder asks for a version with high
  advisories. Remove the override once it asks for 8 itself.
- Electron is held at 44: 45.6.1's page process crashed on Windows build 26300 (December 2026). Try
  a newer one on purpose, and check that the app opens before taking it.

## Rules on GitHub

- **Changes come by pull request:** `main` and the version branches need a pull request and a
  passing `Checks`. Admins can push directly, which Git reports.
- **No force push or deletion:** `main`, `release` and the version branches. No exceptions.
- **Only admins update release.**
- **Release tags are permanent:** `v*` tags can't be moved or deleted.

## Releasing

"Release to GitHub", asked by the maintainer, means all of these, without stopping to ask between
them. Stop and say so if a check fails or someone is missing from the contributors list.

1. Run `npm run check:contributors`, and ask anyone missing whether and how to be listed in
   `CONTRIBUTORS.md`. The release build fails until each is listed or on its "Not listed:" line.
   Then merge the version branch into `main` and push `main`.
2. Push `main:release`, and wait for the workflow to draft the release.
3. Check the draft's files and checksums, and write its notes: what changed, for users.
4. Publish it: `gh release edit v<version> --draft=false --latest`, or on the Releases page.
5. Branch the next version (next minor number unless decided otherwise) from `main`, raise the
   version with `npm version <version> --no-git-tag-version`, commit and push the branch.
6. Move open pull requests to it (`gh pr edit <number> --base <version>`).
7. Delete the old version branch, here and on GitHub, only if no open pull request targets it and
   all its commits are in `main`.
   The rule "No force push or deletion" blocks this for everyone: add that one branch to the
   rule's exclusions, delete it, and remove the exclusion again, even if deleting failed.

Pushing to `main`, `release` or a version branch uses the admin bypass of GitHub's rules, which
Git reports; that is expected. A published release's files and tag are never changed: raise the
version instead.

## Checking a download

Compare the file's `Get-FileHash` value with its line in the release's `SHA256SUMS.txt`.
`npm run release:hashes` prints hashes of the main source files.
