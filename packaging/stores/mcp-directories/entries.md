# Entries for the other MCP directories

Names and text are the same everywhere: server name BetterSPICE, author Arwid, contact info@bspicesim.com.

## Short description (all forms)

A SPICE circuit simulator that runs while you draw. Free and open source. An agent builds, simulates and measures circuits through MCP.

## Long description (forms that take one)

BetterSPICE is a free and open source circuit simulator for Windows, macOS (Apple Silicon) and Linux. Through MCP an agent can open or build a circuit, add parts and wires, run transient, AC, DC, noise and other analyses, read waveforms and measurements, import KiCad, EasyEDA Pro and LTspice files, and check a circuit against ngspice. The desktop app and its `bspice mcp` command (stdio) have all 48 tools and the vendor model library. The hosted connector at https://app.bspicesim.com/mcp (Streamable HTTP, OAuth sign-in through Claude) drives the browser app with 35 tools; vendor models need the desktop app.

## Connection

- Remote (browser app, 35 tools, no vendor models): `https://app.bspicesim.com/mcp`, Streamable HTTP
- Local (desktop app, 48 tools): `bspice mcp` (stdio), Claude Code: `claude mcp add bspice -- bspice mcp`
- Repository: https://github.com/arwidcool/BetterSPICE
- Home: https://bspicesim.com/ai-agent-circuit-simulation
- Licence: GNU AGPL v3.0 with the Commons Clause

## awesome-mcp-servers (punkpeye) line

Section: Developer Tools (or Other Tools and Integrations). Local server with a public GitHub repository, so it belongs in the main list, not in awesome-remote-mcp-servers. The PR must link a Glama listing (see SUBMISSIONS.md).

    - [arwidcool/BetterSPICE](https://github.com/arwidcool/BetterSPICE) <legend icons: Rust, local, cloud, macOS, Windows, Linux> - Build, simulate and measure electronic circuits in a free SPICE simulator that runs while you draw; the browser app needs the desktop app for vendor models.

## Glama (glama.ai/mcp/servers)

Indexes public GitHub repositories on its own. The owner signs in with GitHub and claims the listing for arwidcool/BetterSPICE, then adds the score badge to the README. Glama may ask for a Dockerfile or a start command: `bspice mcp`.

## PulseMCP (pulsemcp.com)

Reads the official MCP Registry, so the registry entry is enough; the form at https://www.pulsemcp.com/submit takes the repository URL if it is not found after a week.

## mcp.so

Submit form at https://mcp.so (Submit): type "Server", name BetterSPICE, URL https://github.com/arwidcool/BetterSPICE, the connection lines above.
