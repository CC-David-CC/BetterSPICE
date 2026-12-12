# tools/release-email

Sends the "BetterSPICE X is out" email to everyone who signed up on bspicesim.com. The GitHub Actions workflow
`.github/workflows/release-email.yml` runs it when a release is published (not drafts or pre-releases), or by hand.

How it works: it reads the release from GitHub, waits until `app.json` and `app.json.sig` are on it (so the app's
own update is really available), asks the signup Worker (signup.bspicesim.com) whether this version was already
mailed, gets the list, sends one email per person through Purelymail, and records the version so it is never sent twice.

| File | What it is |
|---|---|
| `send.mjs` | The sender. Env: `SIGNUP_ADMIN_TOKEN`, `SMTP_USER`, `SMTP_PASS`, optional `DRY_RUN=1` (render only) and `TEST_TO` (one address, records nothing). Its transport sets `disableFileAccess` and `disableUrlAccess`: nodemailer refuses to read a local file or fetch a URL for any mail field. |
| `notes.mjs` | Turns the release notes into the "What's new" bullets (first bullet list, at most 6, markdown stripped). |
| `template.html` | The email design: wordmark header, What's new, Download and Try it buttons, unsubscribe footer. |
| `package.json`, `package-lock.json` | One dependency, nodemailer 10 (needs Node.js 20 or newer), at one exact version. The workflow installs it with `npm ci --ignore-scripts` from the lock. Change the version with `npm install nodemailer@X --package-lock-only` and commit both files. |
| `preview.mjs` | Renders the email for a version from a notes file, as the sender will, and sends nothing: `node preview.mjs --version 1.2.0 --notes ../../docs/release/1.2.0-notes.txt --out email.html`. |
| `test.mjs` | Parser and template tests: `node test.mjs`. |
| `test-e2e.mjs` | The whole run against local mock GitHub, signup and SMTP servers. |
| `fixtures-releases.json` | Three real release bodies the tests use. |

The logo image the email loads is hosted at https://bspicesim.com/assets/email/wordmark-on-dark.png.
