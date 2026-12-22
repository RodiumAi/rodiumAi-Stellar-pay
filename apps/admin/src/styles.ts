/**
 * The dashboard stylesheet, served at `<base>/admin.css` (CSP allows styles from 'self' only,
 * no inline styles). Same design language as the StelPay docs and hosted checkout (RodiumAi
 * brand, see apps/docs/src/docs.css): neutral black/white surfaces, black primary buttons (white
 * in dark mode), RodiumAi orange only as the accent, Open Sauce Sans, 8px radius.
 *
 * Dark mode follows the system unless the theme cookie pins `data-theme` on <html>; the toggle
 * is two plain links (no scripts), and CSS shows the one that switches away from the current look.
 */

const DARK = `--bg:#0d0d0d;--fg:#f5f5f5;--muted:#1f1f1f;--muted-fg:#8a8a8a;--soft-fg:#c4c4c4;
--card:#141414;--border:#292929;--border-strong:#363636;--primary:#f5f5f5;--primary-fg:#0d0d0d;
--accent-text:#f28a4f;--accent-soft:#2a1a10;--ok:#4ade80;--ok-bg:#0d1f14;--warn:#fbbf24;
--warn-bg:#221a0b;--bad:#fb923c;--bad-bg:#24140b;
--shadow:0 1px 2px rgba(0,0,0,.4),0 8px 24px rgba(0,0,0,.4);
--logo:var(--logo-dark);--to-dark:none;--to-light:inline-grid;color-scheme:dark`;

export function adminCss(basePath: string, brand: boolean): string {
  const asset = (name: string): string => `${basePath}/assets/${name}`;
  const fonts = brand
    ? [400, 500, 600]
        .map(
          (w) =>
            `@font-face{font-family:'Open Sauce Sans';src:url('${asset(`open-sauce-sans-${String(w)}.woff`)}') format('woff');font-weight:${String(w)};font-display:swap}`,
        )
        .join('\n')
    : '';
  const logos = brand
    ? `--logo-light:url('${asset('rodiumai-logo-light.svg')}');--logo-dark:url('${asset('rodiumai-logo-dark.svg')}');`
    : '--logo-light:none;--logo-dark:none;';
  return `${fonts}
:root{--bg:#fff;--fg:#0a0a0a;--muted:#f5f5f5;--muted-fg:#707070;--soft-fg:#3d3d3d;--card:#fff;
--border:#e8e8e8;--border-strong:#d6d6d6;--primary:#0f0f0f;--primary-fg:#fff;
--accent:#eb6118;--accent-text:#b8460b;--accent-soft:#fdf0e8;
--ok:#16a34a;--ok-bg:#effaf3;--warn:#b45309;--warn-bg:#fff8eb;--bad:#c2410c;--bad-bg:#fff1ea;
--radius:8px;--top:64px;--shadow:0 1px 2px rgba(0,0,0,.04),0 6px 20px rgba(0,0,0,.05);
--font:'Open Sauce Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;
--mono:'JetBrains Mono',ui-monospace,SFMono-Regular,'SF Mono',Menlo,Consolas,monospace;
${logos}--logo:var(--logo-light);--to-dark:inline-grid;--to-light:none;color-scheme:light}
:root[data-theme='dark']{${DARK}}
@media (prefers-color-scheme:dark){:root:not([data-theme='light']){${DARK}}}

*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--fg);font:14.5px/1.6 var(--font);-webkit-font-smoothing:antialiased}
a{color:var(--accent-text);text-decoration:none}
a:hover{text-decoration:underline;text-underline-offset:3px}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:4px}
svg.i{width:16px;height:16px;flex:none;stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.skip{position:absolute;left:-999px}
.skip:focus{left:12px;top:12px;z-index:100;background:var(--card);padding:8px 12px;border-radius:var(--radius)}

/* top bar */
.topbar{position:sticky;top:0;z-index:40;height:var(--top);display:flex;align-items:center;gap:14px;
padding:0 24px;background:color-mix(in srgb,var(--bg) 92%,transparent);
backdrop-filter:saturate(180%) blur(10px);border-bottom:1px solid var(--border)}
.brand{display:flex;align-items:center;gap:12px;color:var(--fg)}
.brand:hover{text-decoration:none}
.logo{display:inline-block;width:104px;height:26px;background:var(--logo) left center/contain no-repeat}
.logo.small{width:96px;height:24px}
.wordmark{font-weight:600;font-size:16px;letter-spacing:-.01em}
.brand .divider{width:1px;height:20px;background:var(--border-strong)}
.brand .product{font-weight:500;font-size:15px}
.tag{display:inline-flex;align-items:center;gap:6px;font-size:11.5px;font-weight:500;line-height:1.6;
border:1px solid var(--border);border-radius:6px;padding:1px 8px;color:var(--fg);background:var(--card);white-space:nowrap}
.tag.testnet{color:var(--warn);border-color:color-mix(in srgb,var(--warn) 35%,transparent);background:var(--warn-bg)}
.tag.mainnet{color:var(--accent-text);border-color:color-mix(in srgb,var(--accent) 40%,transparent);background:var(--accent-soft)}
.tag.mainnet::before{content:'';width:6px;height:6px;border-radius:50%;background:var(--accent)}
.top-actions{display:flex;align-items:center;gap:10px;margin-left:auto}
.icon-btn{display:inline-grid;place-items:center;width:36px;height:36px;border-radius:var(--radius);color:var(--muted-fg)}
.icon-btn:hover{background:var(--muted);color:var(--fg);text-decoration:none}
.icon-btn svg.i{width:18px;height:18px}
.icon-btn.to-dark{display:var(--to-dark)}.icon-btn.to-light{display:var(--to-light)}
.who{display:flex;align-items:center;gap:8px;font-size:13px;color:var(--soft-fg)}
.avatar{display:inline-grid;place-items:center;width:28px;height:28px;border-radius:50%;
background:var(--accent-soft);color:var(--accent-text);font-weight:600;font-size:12px;text-transform:uppercase}
.btn{display:inline-flex;align-items:center;gap:6px;height:36px;padding:0 14px;border-radius:var(--radius);
border:1px solid var(--border-strong);background:var(--card);color:var(--fg);font:500 13.5px/1 var(--font);
cursor:pointer;white-space:nowrap}
.btn:hover{text-decoration:none;background:var(--muted)}
.btn.primary{background:var(--primary);border-color:var(--primary);color:var(--primary-fg)}
.btn.primary:hover{opacity:.88}
.btn.sm{height:32px;padding:0 12px;font-size:13px}

/* shell: sidebar + content */
.shell{display:grid;grid-template-columns:248px minmax(0,1fr);min-height:calc(100vh - var(--top))}
.shell>*{min-width:0}
.sidebar{position:sticky;top:var(--top);align-self:start;height:calc(100vh - var(--top));overflow-y:auto;
display:flex;flex-direction:column;padding:22px 14px 20px 18px;border-right:1px solid var(--border);font-size:13.5px}
.side-title{margin:0 0 8px 8px;font-size:10.5px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--muted-fg)}
.side-title~.side-title{margin-top:18px}
.nav-item{display:flex;align-items:center;gap:10px;padding:7px 8px;margin-bottom:2px;border-radius:6px;color:var(--muted-fg);font-weight:500}
.nav-item:hover{background:var(--muted);color:var(--fg);text-decoration:none}
.nav-item[aria-current='page']{background:var(--muted);color:var(--fg)}
.nav-item[aria-current='page'] svg.i{color:var(--accent)}
.side-foot{margin-top:auto;padding:14px 8px 0;border-top:1px solid var(--border);font-size:12.5px;color:var(--muted-fg)}
.side-foot p{margin:0 0 4px}

.page{width:100%;max-width:1280px;margin:0 auto;padding:32px 40px 56px}
.page-head{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:24px}
.page-head .tag{margin-bottom:10px}
h1{font-size:28px;font-weight:600;line-height:1.2;letter-spacing:-.02em;margin:0}
h2{font-size:18px;font-weight:600;letter-spacing:-.01em;line-height:1.3;margin:36px 0 6px}
h2+.muted{margin-top:0}
.section-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin:36px 0 10px}
.page-head+.section-head,.page-head+.banner+.section-head{margin-top:4px}
.section-head h2{margin:0}
.section-head a{font-size:13.5px;font-weight:500}
.muted{color:var(--muted-fg);margin:0 0 14px;max-width:820px}
.empty{color:var(--muted-fg);margin:0;padding:28px 16px;text-align:center;border:1px dashed var(--border-strong);border-radius:12px}

/* stat cards */
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:14px;margin-bottom:14px}
.stat{display:flex;flex-direction:column;gap:6px;padding:16px 18px;border:1px solid var(--border);border-radius:12px;background:var(--card)}
.stat span{color:var(--muted-fg);font-size:12.5px;font-weight:500}
.stat strong{display:flex;align-items:center;gap:8px;font-size:18px;font-weight:600;letter-spacing:-.01em;line-height:1.35}
.stat small{color:var(--muted-fg);font-size:12.5px}
.stat.ok strong::before,.stat.warn strong::before,.stat.bad strong::before{content:'';flex:none;width:8px;height:8px;border-radius:50%;background:currentColor}
.stat.ok strong{color:var(--ok)}.stat.ok strong::before{box-shadow:0 0 0 3px color-mix(in srgb,var(--ok) 22%,transparent)}
.stat.warn strong{color:var(--warn)}.stat.bad strong{color:var(--bad)}
.stat.bad{border-color:color-mix(in srgb,var(--bad) 35%,transparent)}

/* tables */
.scroll{overflow-x:auto;border:1px solid var(--border);border-radius:12px;background:var(--card)}
table{border-collapse:collapse;width:100%;font-size:13.5px}
th,td{text-align:left;padding:10px 14px;border-bottom:1px solid var(--border);white-space:nowrap;vertical-align:top}
th{color:var(--muted-fg);font-weight:500;font-size:12.5px;background:var(--muted)}
td{color:var(--soft-fg)}
tbody tr:hover td{background:color-mix(in srgb,var(--muted) 55%,transparent)}
tr:last-child td{border-bottom:0}
.num{text-align:right;font-variant-numeric:tabular-nums}
.mono{font-family:var(--mono);font-size:12.5px}
.err{white-space:normal;max-width:380px;word-break:break-word;color:var(--muted-fg)}

/* status badges */
.badge{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:500;line-height:1.6;padding:0 8px;
border-radius:6px;border:1px solid var(--border);background:var(--muted);color:var(--soft-fg);white-space:nowrap}
.badge::before{content:'';width:6px;height:6px;border-radius:50%;background:currentColor}
.s-confirmed,.s-delivered,.s-matched,.s-up{color:var(--ok);background:var(--ok-bg);border-color:color-mix(in srgb,var(--ok) 28%,transparent)}
.s-pending,.s-underpaid,.s-unmatched{color:var(--warn);background:var(--warn-bg);border-color:color-mix(in srgb,var(--warn) 30%,transparent)}
.s-expired,.s-ignored{color:var(--muted-fg)}
.s-late_paid,.s-dead,.s-refunded,.s-down{color:var(--bad);background:var(--bad-bg);border-color:color-mix(in srgb,var(--bad) 30%,transparent)}

/* banners (docs callouts) */
.banner{display:flex;gap:10px;align-items:flex-start;margin:0 0 16px;padding:12px 16px;border-radius:var(--radius);
border:1px solid var(--border);background:var(--muted);color:var(--fg)}
.banner p{margin:0}.banner svg.i{margin-top:3px}
.banner.warn{background:var(--warn-bg);border-color:color-mix(in srgb,var(--warn) 30%,transparent)}
.banner.warn svg.i{color:var(--warn)}
.banner.bad{background:var(--bad-bg);border-color:color-mix(in srgb,var(--bad) 35%,transparent)}
.banner.bad svg.i{color:var(--bad)}
.banner a{font-weight:500}

/* key/value facts */
.facts{display:grid;grid-template-columns:minmax(140px,200px) minmax(0,1fr);margin:0;border:1px solid var(--border);
border-radius:12px;background:var(--card);overflow:hidden;font-size:13.5px}
.facts dt,.facts dd{margin:0;padding:10px 16px;border-bottom:1px solid var(--border)}
.facts dt{color:var(--muted-fg);background:color-mix(in srgb,var(--muted) 60%,transparent)}
.facts dd{color:var(--fg);word-break:break-all}
.facts dt:last-of-type,.facts dd:last-of-type{border-bottom:0}

/* filters, tabs, pager */
.filters{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:16px}
.field{display:flex;align-items:center;gap:8px;flex:1;min-width:240px;height:36px;padding:0 10px 0 12px;
border:1px solid var(--border);border-radius:var(--radius);background:var(--card);color:var(--muted-fg)}
.field:focus-within{border-color:var(--border-strong);box-shadow:0 0 0 3px color-mix(in srgb,var(--fg) 8%,transparent)}
.field input{flex:1;min-width:0;border:0;outline:0;background:transparent;color:var(--fg);font:13.5px var(--font)}
.filters select{height:36px;padding:0 10px;border:1px solid var(--border);border-radius:var(--radius);
background:var(--card);color:var(--fg);font:13.5px var(--font)}
.tabs{display:inline-flex;gap:2px;padding:3px;margin-bottom:16px;border:1px solid var(--border);border-radius:var(--radius);background:var(--muted)}
.tabs a{padding:4px 12px;border-radius:6px;color:var(--muted-fg);font-size:13.5px;font-weight:500;text-transform:capitalize}
.tabs a:hover{color:var(--fg);text-decoration:none}
.tabs a[aria-current='page']{background:var(--card);color:var(--fg);box-shadow:var(--shadow)}
.pager{display:flex;justify-content:flex-end;margin:14px 0 0}

/* footer */
.site-foot{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:16px;
margin-top:56px;padding-top:20px;border-top:1px solid var(--border);font-size:12.5px;color:var(--muted-fg)}
.by-rodiumai{display:inline-flex;align-items:center;gap:10px}

/* responsive: the sidebar becomes a scrolling row under the top bar (no scripts needed) */
@media (max-width:960px){
.shell{grid-template-columns:minmax(0,1fr);align-content:start}
.sidebar{position:sticky;top:var(--top);z-index:30;height:auto;flex-direction:row;align-items:center;gap:4px;
overflow-x:auto;padding:8px 14px;border-right:0;border-bottom:1px solid var(--border);background:var(--bg)}
.side-title,.side-foot{display:none}
.nav-item{flex:none;margin:0}
.page{padding:24px 20px 48px}
}
@media (max-width:640px){
.topbar{gap:10px;padding:0 14px}
.brand .divider,.brand .product,.brand .tag,.who{display:none}
.top-actions{gap:4px}.top-actions .btn{padding:0 10px}.top-actions .btn .label{display:none}
.facts{grid-template-columns:minmax(0,1fr)}
.facts dt{border-bottom:0;padding-bottom:2px}.facts dd{padding-top:2px}
h1{font-size:24px}
}
`;
}
