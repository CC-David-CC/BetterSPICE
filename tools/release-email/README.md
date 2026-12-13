# tools/release-email

Sends the "BetterSPICE X is out" email to everyone who signed up on bspicesim.com. The GitHub Actions workflow
`.github/workflows/release-email.yml` runs it when a release is published (not drafts or pre-releases), or by hand.

How it works: it reads the release from GitHub, waits until `app.json` and `app.json.sig` are on it (so the app's
own update is really available), asks the signup Worker (signup.bspicesim.com) whether this version was already
mailed, gets the list, sends one email per person through Purelymail, and records the version so it is never sent twice.

The mail is `releases/<version>/email.html` when that folder exists, else `template.html`. Every mail is checked before
the first one goes: no `{{...}}` left, no relative link, a `releases/` mail's images all embedded, each person's unsubscribe link. One fails, none is sent.

A test (`TEST_TO`) or dry run of a version with a `releases/` folder works before the release exists. It does not wait.

| File | What it is |
|---|---|
| `send.mjs` | The sender. Env: `SIGNUP_ADMIN_TOKEN`, `SMTP_USER`, `SMTP_PASS`, optional `DRY_RUN=1` (render only) and `TEST_TO` (one address, records nothing). Its transport sets `disableFileAccess` and `disableUrlAccess`: nodemailer refuses to read a local file or fetch a URL for any mail field. |
| `notes.mjs` | Turns the release notes into the "What's new" bullets (first bullet list, at most 6, markdown stripped). |
| `releases/<version>/` | A version's own mail: `email.html`, `email.txt` (the text part) and `img/`. Images are `src="cid:<file>"` and go in the mail. Placeholders: `{{UNSUB_URL}}`, `{{RELEASE_URL}}`. |
| `template.html` | The mail for a version with no `releases/` folder: wordmark header, What's new, Download and Try it buttons, unsubscribe footer. |
| `package.json`, `package-lock.json` | One dependency, nodemailer 10 (needs Node.js 20 or newer), at one exact version. The workflow installs it with `npm ci --ignore-scripts` from the lock. Change the version with `npm install nodemailer@X --package-lock-only` and commit both files. |
| `preview.mjs` | Renders the email for a version and sends nothing: `node preview.mjs --version 1.2.0 --out email.html`. Images show from the local files. Add `--notes FILE` for `template.html`. |
| `test.mjs` | Parser and template tests: `node test.mjs`. |
| `test-e2e.mjs` | The whole run against local mock GitHub, signup and SMTP servers. The SMTP cases need `npm ci --ignore-scripts`. |
| `fixtures-releases.json` | Three real release bodies the tests use. |

`template.html` loads its logo from https://bspicesim.com/assets/email/wordmark-on-dark.png.
