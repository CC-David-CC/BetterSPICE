# Security policy

## Reporting a vulnerability

Please report it privately, not in a public issue. Use GitHub's private vulnerability reporting: open the repository's
**Security** tab and choose **Report a vulnerability** (https://github.com/arwidcool/BetterSPICE/security/advisories/new).
Say what you found, the version (Help > About), how to reproduce it and what it lets an attacker do. You will get an answer
within a few days, and a fix or a decision within weeks; please keep it private until a fixed version is out.

## What is in scope

- The desktop app and its update path (signature checks, download and install of updates and patches).
- The local agent interface: the MCP server and control API listen on `127.0.0.1` only and require a token; browser mode
  (`betterspice --browser`) serves the app on the loopback address with a token.
- File parsing: `.bsc`, `.bspart`, `.bssym`, and the importers (LTspice, KiCad, EasyEDA, SPICE and vendor model files). A file
  that crashes, hangs or runs code is a bug worth reporting.
- The web app at app.bspicesim.com and its share Worker (short links, Connect Claude pairing).

## What is out of scope

- Wrong simulation results: report those as an ordinary issue (Help > Report a problem).
- Attacks that need an already-compromised PC or a stolen token file.
- Findings in third-party services (GitHub, Cloudflare) that are not caused by this project.

## Supported versions

The latest 1.x release gets fixes, through the same signed update path. See docs/PRIVACY.md for what the app sends.
