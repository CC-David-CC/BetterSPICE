// Share-preview tags of the web app (https://app.bspicesim.com), one source for two users:
//   ui/vite-web.ts      puts shareTags() into the head of the built index.html (the web build only)
//   web/worker.js       answers a GET of /s/<id> from a link-preview bot with sharePage() (bots run no JavaScript)
// The card image is web/og-app.png (1200x630), copied into the web build's root by vite-web.ts: served as /og-app.png.
// Nothing private goes in here: the page for a /s/ link never reads the stored circuit, only the id from the address.

export const ORIGIN = 'https://app.bspicesim.com';
export const SITE_TITLE = 'BetterSPICE: the full circuit simulator in your browser';
export const SHARE_TITLE = 'A circuit shared in BetterSPICE';
export const DESCRIPTION = 'BetterSPICE in your browser: a free circuit simulator that runs while you draw. Nothing to install. Here every part runs on its generic model. Vendor SPICE models need the desktop app, the full experience.';
export const CARD_DESCRIPTION = 'Free. Runs while you draw. Nothing to install.';
export const IMAGE = ORIGIN + '/og-app.png';
export const IMAGE_ALT = 'BetterSPICE running in a browser: the schematic, scope and measurements';

const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The head tags. `title` is the og/twitter title, `url` the og:url (and the canonical address of the page). */
export function shareTags({ title = SITE_TITLE, url = ORIGIN + '/', canonical = true } = {}) {
  return [
    `<meta name="description" content="${esc(DESCRIPTION)}">`,
    `<meta name="theme-color" content="#0D0D0D">`,
    ...(canonical ? [`<link rel="canonical" href="${esc(url)}">`] : []),
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="BetterSPICE">`,
    `<meta property="og:url" content="${esc(url)}">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(CARD_DESCRIPTION)}">`,
    `<meta property="og:image" content="${IMAGE}">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta property="og:image:alt" content="${esc(IMAGE_ALT)}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${esc(title)}">`,
    `<meta name="twitter:description" content="${esc(CARD_DESCRIPTION)}">`,
    `<meta name="twitter:image" content="${IMAGE}">`,
  ].join('\n  ');
}

/** The user agents of link-preview and search crawlers (they fetch a shared address once and run no scripts). */
export const BOT_RE = /Slackbot|Slack-ImgProxy|Twitterbot|facebookexternalhit|Facebot|LinkedInBot|Discordbot|WhatsApp|TelegramBot|Googlebot|Google-InspectionTool|bingbot|Applebot|Pinterest|redditbot|SkypeUriPreview|Mastodon|Embedly|Iframely|vkShare|Viber|Bluesky|Cardyb|SignalBot|Signal-Desktop|Mattermost|Rocket\.Chat|MicrosoftPreview/i;
export const isPreviewBot = ua => typeof ua === 'string' && ua.length > 0 && BOT_RE.test(ua);

/** The page a preview bot gets for /s/<id>: the same tags, the shared-circuit title, og:url the /s/ address. */
export function sharePage(id) {
  const url = `${ORIGIN}/s/${id}`;
  return `<!doctype html>
<html lang="en"><head>
  <meta charset="utf-8">
  <title>${esc(SHARE_TITLE)}</title>
  ${shareTags({ title: SHARE_TITLE, url })}
</head><body>
<p><a href="${ORIGIN}/#s=${id}">Open this circuit in BetterSPICE</a></p>
</body></html>
`;
}
