# Ayush Chandekar - Support Page

A Next.js creator-support page using Cashfree for payments and Supabase for the supporter feed.

## Features

- One-time coffee support at ₹470 per coffee, with preset and custom quantities.
- Optional supporter name and public message, with a private-message option.
- Cashfree-hosted checkout, return-time order verification, and a webhook-backed supporter feed.
- A database ledger of Cashfree payment attempts, safe for repeated webhook deliveries and payment retries.
- Creator bio, YouTube link, and share action.

## Local setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env.local`, then set your Cashfree and Supabase values. Do not commit `.env.local` or share the Cashfree secret key.
3. Run the current `schema.sql` in the Supabase SQL Editor. It is safe to rerun on an existing installation; it adds payment-attempt tracking, update timestamps, and a service-role-only payment update function.
4. Start the app:

   ```bash
   npm run dev
   ```

5. Test payments with Cashfree sandbox credentials. For production, use the live Cashfree credentials and set:
   - `CASHFREE_ENV=production`
   - `NEXT_PUBLIC_SITE_URL=https://your-domain.example`
6. Configure the Cashfree payment webhook to call `https://your-domain.example/api/webhook`.

The database stores each support order, its lifecycle timestamps, and one row per Cashfree payment attempt. Only verified successful payments transition an order to `PAID`; failed individual attempts remain recorded while the supporter can retry. Private supporter names are anonymized by the server before the public feed response. The Supabase service-role key must remain server-side.

## Hosting and costs

The site can fit within free hosting/database tiers at low traffic, but “100% free” is not guaranteed:

- Your domain registration/renewal is separate from hosting.
- Cashfree may charge payment processing fees and applicable taxes; eligibility for promotional rates depends on your Cashfree account.
- Supabase Free projects have quotas and may pause after inactivity.
- The app uses server-side API routes, so a static-only host is not sufficient.

## Cloudflare Workers deployment

This project is configured for Cloudflare Workers using vinext. Cloudflare currently recommends vinext for Next.js on Workers, but vinext is in beta; re-run the compatibility check after major changes.

1. Create/sign in to a Cloudflare account, then run:

   ```bash
   npx vinext check
   npm run build:vinext
   npm run deploy:vinext
   ```

2. Deploy first to the free `workers.dev` address. In the Worker's Variables and Secrets settings, configure:
   - `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SITE_URL` as variables.
   - `SUPABASE_SERVICE_ROLE_KEY`, `CASHFREE_APP_ID`, and `CASHFREE_SECRET_KEY` as secrets.
   - `CASHFREE_ENV=sandbox` as a variable while testing.
3. Set `NEXT_PUBLIC_SITE_URL` to the deployed HTTPS `workers.dev` URL, then deploy again. Configure Cashfree's webhook URL as `<site-url>/api/webhook`.
4. After end-to-end sandbox testing, switch to production Cashfree credentials and `CASHFREE_ENV=production`.
5. When you buy a domain, attach it to the Worker and update `NEXT_PUBLIC_SITE_URL` to that HTTPS domain.

Cloudflare Workers Free currently includes up to 100,000 Worker requests per day, with a 10 ms CPU limit per invocation. See the [official Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) and [Next.js deployment guide](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/). Supabase quotas and inactivity pausing are described on its [pricing page](https://supabase.com/pricing). Vercel Hobby is limited to personal or non-commercial use in its [terms](https://vercel.com/legal/terms), so confirm eligibility before using it for a payment-enabled page.
