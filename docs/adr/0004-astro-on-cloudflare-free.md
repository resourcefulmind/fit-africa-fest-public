# Astro on Cloudflare's free plan

The Organising Committee will not pay for hosting. Vercel's free Hobby plan forbids commercial use, and its fair use guidelines name "any method of requesting or processing payment from visitors of the site" as commercial, so selling Tickets there risks the site being paused mid-sale; Vercel Pro costs $20 a month. Cloudflare Workers' free plan allows it, so Fit Africa Fest runs on Cloudflare Workers Free, built with Astro, and `fitafricafest.com` is registered at Cloudflare. Free Workers allow 10 ms of CPU per request, which Next.js through OpenNext does not reliably fit; Astro prerenders the public pages as static assets and keeps server work to short routes, and Cloudflare has stewarded Astro since acquiring its team in January 2026.

## Considered Options

- Next.js on Vercel Pro: the stack Opeyemi already runs, rejected on cost (about $60 to the event).
- Next.js on Cloudflare through OpenNext: familiar code, but likely to exceed the free plan's per-request CPU limit.

Sources: https://vercel.com/docs/limits/fair-use-guidelines , https://developers.cloudflare.com/workers/platform/limits/ , https://secure.businesswire.com/news/home/20260116386991/en/Cloudflare-Acquires-Astro-to-Accelerate-the-Future-of-High-Performance-Web-Development
