export type CallbackPageState = 'success' | 'error';

export interface CallbackPageContent {
    readonly state: CallbackPageState;
    readonly title: string;
    readonly text: string;
    /** Adds the fixed line telling the person to run the login again. */
    readonly retry?: boolean;
}

const HTML_ESCAPES: Readonly<Record<string, string>> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
};

export function escapeHtml(value: string): string {
    return value.replace(/[&<>"']/g, (character: string) => HTML_ESCAPES[character] ?? character);
}

/** Tokens of the Nexo Design System (nexu-fe src/index.css): navy ink, cool neutrals, light and dark by the system. */
const STYLE: string = `
:root{color-scheme:light dark;--bg:#f8f9fd;--surface:#ffffff;--line:#d7d8e2;--ink:#1f1848;--ink-2:#4c4e5e;--ink-3:#626574;--logo:#1f1848;--good:#0e6b5c;--good-soft:#ebfbf5;--crit:#97032e;--crit-soft:#fff2f3;--code:#ecedf5;--shadow:0 2px 4px rgba(31,24,72,.04),0 16px 40px -12px rgba(31,24,72,.18)}
@media (prefers-color-scheme:dark){:root{--bg:#19191b;--surface:#28282b;--line:#313134;--ink:#eeeef1;--ink-2:#bebfc4;--ink-3:#a2a2a9;--logo:#ffffff;--good:#7fd0bc;--good-soft:#132722;--crit:#ef9497;--crit-soft:#2f1d1e;--code:#202023;--shadow:0 2px 4px rgba(0,0,0,.3),0 20px 44px -12px rgba(0,0,0,.6)}}
*{box-sizing:border-box}
html{background:var(--bg)}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px 16px;background:var(--bg);color:var(--ink);font-family:Switzer,"Helvetica Neue",Arial,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-weight:390;line-height:1.55;-webkit-font-smoothing:antialiased}
main{width:100%;max-width:26rem;text-align:center;background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:40px 32px 36px;box-shadow:var(--shadow)}
.brand{display:inline-flex;align-items:center;gap:17px;margin:0 0 32px}
.brand svg{display:block;width:32px;height:32px}
.brand .name{width:auto;height:20.5px;fill:var(--logo)}
.brand .mark-solid{display:none;fill:var(--logo)}
@media (prefers-color-scheme:dark){.brand .mark-colour{display:none}.brand .mark-solid{display:block}}
.badge{display:grid;place-items:center;width:72px;height:72px;margin:0 auto 20px;border-radius:50%}
.badge svg{width:36px;height:36px;fill:none;stroke:currentColor;stroke-width:3;stroke-linecap:round;stroke-linejoin:round}
.success .badge{background:var(--good-soft);color:var(--good)}
.error .badge{background:var(--crit-soft);color:var(--crit)}
h1{margin:0 0 8px;font-size:1.75rem;line-height:1.2;font-weight:520;letter-spacing:-.02em;text-wrap:balance}
p{margin:0;color:var(--ink-2);font-size:1.0625rem;text-wrap:pretty}
.hint{margin-top:20px;padding-top:20px;border-top:1px solid var(--line);font-size:.9375rem;color:var(--ink-3)}
code{padding:2px 8px;border-radius:6px;background:var(--code);border:1px solid var(--line);color:var(--ink);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.9em}
@media (prefers-reduced-motion:no-preference){.badge{animation:pop .45s cubic-bezier(.2,.9,.3,1.2) both}@keyframes pop{from{transform:scale(.6);opacity:0}to{transform:scale(1);opacity:1}}}
@media (max-width:420px){main{padding:32px 20px 28px;border-radius:12px}}
`
    .trim()
    .replace(/\n/g, '');

/** The Nexo logo of the brand kit (brand/nexo-logo in the org's .github): the symbol in colour on a light ground and all white on a dark one, then the name. Copied from the kit, never redrawn. */
const LOGO: string =
    '<svg class="mark-colour" viewBox="0 0 384 384" aria-hidden="true" focusable="false"><defs><linearGradient id="nxc-right" gradientUnits="userSpaceOnUse" x1="278" y1="40" x2="384" y2="232"><stop offset="0" stop-color="#d41e45"/><stop offset="1" stop-color="#9a1736"/></linearGradient><linearGradient id="nxc-lower" gradientUnits="userSpaceOnUse" x1="150" y1="180" x2="316" y2="352"><stop offset="0" stop-color="#8d142e"/><stop offset="0.6" stop-color="#d41e45"/><stop offset="1" stop-color="#9f1837"/></linearGradient><linearGradient id="nxc-left" gradientUnits="userSpaceOnUse" x1="96" y1="150" x2="-8" y2="384"><stop offset="0" stop-color="#110d28"/><stop offset="0.4" stop-color="#19133a"/><stop offset="0.85" stop-color="#1f1848"/><stop offset="1" stop-color="#1f1848"/></linearGradient><linearGradient id="nxc-band" gradientUnits="userSpaceOnUse" x1="36" y1="62" x2="362" y2="300"><stop offset="0" stop-color="#1f1848"/><stop offset="0.3333" stop-color="#5b1a47"/><stop offset="0.6667" stop-color="#981c46"/><stop offset="1" stop-color="#d41e45"/></linearGradient></defs><path d="M256 89.9 A28 28 0 0 1 268.47 66.6 L365.34 2.02 A12 12 0 0 1 384 12 L384 260.34 L256 175.01 Z" fill="url(#nxc-right)"/><path d="M128 145.68 L350 293.68 L384 255.91 A88 88 0 0 1 247.19 329.14 L128 249.68 Z" fill="url(#nxc-lower)"/><path d="M0 122.5 A14 14 0 0 1 21.77 110.85 L128 145.68 L128 294.1 A28 28 0 0 1 115.53 317.4 L18.66 381.98 A12 12 0 0 1 0 372 Z" fill="url(#nxc-left)"/><path d="M0 122.5 A82.5 82.5 0 0 1 128.27 53.86 L366.19 212.47 A40 40 0 0 1 384 245.75 L384 255.18 A52 52 0 0 1 303.16 298.45 L21.77 110.85 A14 14 0 0 0 0 122.5 Z" fill="url(#nxc-band)"/></svg>' +
    '<svg class="mark-solid" viewBox="0 0 384 384" aria-hidden="true" focusable="false"><path d="M256 89.9 A28 28 0 0 1 268.47 66.6 L365.34 2.02 A12 12 0 0 1 384 12 L384 207.52 L256 122.19 Z M142 207.84 L295.39 310.1 A66 66 0 0 0 362.24 313.84 A88 88 0 0 1 247.19 329.14 L142 259.01 Z M0 118.78 A3 3 0 0 1 4.66 116.28 L128 198.5 L128 294.1 A28 28 0 0 1 115.53 317.4 L18.66 381.98 A12 12 0 0 1 0 372 Z M0 122.5 A82.5 82.5 0 0 1 128.27 53.86 L366.19 212.47 A40 40 0 0 1 384 245.75 L384 255.18 A52 52 0 0 1 303.16 298.45 L21.77 110.85 A14 14 0 0 0 0 122.5 Z"/></svg>' +
    '<svg class="name" viewBox="0 -1.2 399.73 102.4" aria-hidden="true" focusable="false"><path d="M0 0L70.58 67.47L70.58 13.18L84.16 0L84.16 100L13.58 32.53L13.58 86.82L0 100Z M105.16 0H170.87V13.58H105.16Z M105.16 43.21H162.71V56.79H105.16Z M105.16 86.42H170.87V100H105.16Z M186.87 0L205.3 0L235.1 38.19L264.9 0L283.33 0L244.32 50L283.33 100L264.9 100L235.1 61.81L205.3 100L186.87 100L225.88 50Z M297.33 50A51.2 51.2 0 1 1 399.73 50A51.2 51.2 0 1 1 297.33 50ZM311.19 50A37.34 37.75 0 1 0 385.88 50A37.34 37.75 0 1 0 311.19 50Z"/></svg>';

const ICONS: Readonly<Record<CallbackPageState, string>> = {
    success: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    error: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>'
};

const RETRY_HINT: string = 'Volte ao terminal e rode <code>nexo login</code> de novo.';

/** Escapes title and text, so a caller can pass text that came from the callback URL. No other caller text reaches the page. */
export function renderCallbackPage(content: CallbackPageContent): string {
    const title: string = escapeHtml(content.title);
    const hint: string = content.retry === true ? `<p class="hint">${RETRY_HINT}</p>` : '';
    return (
        `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">` +
        `<meta name="viewport" content="width=device-width,initial-scale=1">` +
        `<meta name="color-scheme" content="light dark"><title>${title} - Nexo</title><style>${STYLE}</style></head>` +
        `<body><main class="${content.state}"><div class="brand" role="img" aria-label="Nexo">${LOGO}</div>` +
        `<div class="badge">${ICONS[content.state]}</div><h1>${title}</h1><p>${escapeHtml(content.text)}</p>${hint}</main></body></html>`
    );
}
