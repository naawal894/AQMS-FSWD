# Lazy loading and delivery report

## Result

A cold sign-in requested one JavaScript file of **259,462 bytes**. The final Nginx origin transferred **81,115 bytes** of gzip-compressed JavaScript. CSS, images, fonts, HTML and subsequent API calls are separate from these measurements. No live production release was changed.

## What the browser found

The initial code used React lazy imports for maps and charts. The first portal-splitting build still preloaded the shared map and chart bundles at sign-in. Inspecting the emitted HTML and recording actual Chrome requests exposed that behavior. Removing the manual Rollup chunk rules allowed the bundler to keep shared runtime dependencies out of feature bundles. Citizen and staff portals now load separately after authentication. The super-admin Operations view loads independently too.

| Build checkpoint | JavaScript requested by sign-in | Uncompressed size |
| --- | --- | ---: |
| Intermediate portal split with manual bundles | Entry, map, charts | About 840.9 kB |
| Final production build | Entry only | 259.5 kB |
| Final Nginx transfer with gzip | Entry only | 81.1 kB on the wire |

The measured reduction in raw requested JavaScript against the intermediate build is **69.1%**. The intermediate bundle sizes were 246.82, 149.58 and 444.49 decimal kB. This comparison uses measured build checkpoints and does not claim a corresponding reduction in page load time.

## Browser evidence

| Action | Observed result |
| --- | --- |
| Visit sign-in in Chrome | Only the entry script was requested |
| Open staff accounts | Staff code loaded, with map and chart modules absent |
| Open the staff map | The map and Leaflet module loaded on demand, about 231.5 kB raw |
| Open comparison | The Recharts and analytics module loaded on demand, about 460.4 kB raw |
| Simulate a missing map module | A recovery message and Reload AQMS button appeared |
| Simulate throttled authentication | The submit button counted down, then re-enabled |
| Open super-admin Operations | A separate 3.68 kB script and 1.46 kB stylesheet rendered the page |
| Test 360 and 1440 pixel layouts | 78 route checks passed, including forbidden routes |
| Scan selected WCAG rules | 29 role and page checks reported no automated violations |

## HTTP behavior

- The HTML shell revalidates. Hashed assets allow one year of immutable public caching. The web proxy sends private, no-store for API responses. A missing script returned 404 instead of HTML.
- The local static-only edge returned MISS then HIT for the same fingerprinted JavaScript. The edge sent 94,135 compressed bytes using its own compression setting. A request to its API path returned 404.
- An independent Vite build with a reserved example HTTPS domain produced absolute asset URLs. No third-party CDN account or DNS record was changed.

## Reproduce

Build the frontend, start Compose and open Chrome DevTools. Clear the Network log, disable caching and load /sign-in. Filter to JS and inspect the requests. Sign in, visit /map and /compare and inspect the initiators. Turn browser caching back on before measuring repeat visits. Compare decoded bytes with bytes transferred. Use the same browser, device and network for timing comparisons. The included browser smoke test checks the initial script count, cache headers, compression, missing resources and dynamic map request.

The tests used desktop Chrome with viewport emulation. They do not measure physical mobile devices, a geographical CDN, full-page paint performance or a production capacity guarantee. Next, record LCP and interaction latency on a representative campus connection.
