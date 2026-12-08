# Contributing to Mimi Desktop

Bug reports, ideas and pull requests are welcome.

## Reporting a problem

Use the [Issues page](https://github.com/CodeGator/MimiDesktop/issues). Never attach your vault,
a backup or a password.

## Making a pull request

1. Fork the repository.
2. Start your branch from the **current version branch**: the one named after the highest version
   number, such as `1.0.3`. Not from `main`, which holds the last release.
3. Make your change. If it changes what the help describes, change the help too
   (`src/renderer/help.html`).
4. Run `npm ci`, then `npm start` and try the change.
5. Open the pull request **against that version branch**. GitHub suggests `main`, so change the
   base branch before you create it.

Keep each pull request to one subject, and leave the version number alone.

## Credit

If you would like to be listed in `CONTRIBUTORS.md`, which the app shows in its About box, add your
line in your pull request, under the name you want to be shown by. If you would rather not be
listed, say so there.
