# Riffs landing page

This is a static Next.js export. Run `npm ci` from this directory, then `npm run dev` to preview it on port 3005. Run `npm run build` for the production output in `site/out`. Run `npm start` to preview the export on port 3005. Serve that directory at the site origin.

Set these public variables at build time.

- `NEXT_PUBLIC_SITE_URL` is the full HTTPS landing page origin used by social previews.
- `NEXT_PUBLIC_WEB_APP_URL` is the separate Expo web app origin used by the app, create, clubs, discovery, trivia, legal and feedback links.
- `NEXT_PUBLIC_IOS_URL` and `NEXT_PUBLIC_ANDROID_URL` are optional published listings. Unconfigured stores stay hidden.

The sample round runs entirely in the browser. It works even without a configured API. This page bundles Inter locally with its license, an original turntable illustration and the Riffs wordmark. Album covers load from the catalog URLs in `app/covers.ts`. The page honors reduced motion.

## Existing Riffs alpha

The Vercel project uses the site directory. Its production build runs build-alpha.mjs and serves the landing page at / and Expo Router at /app. Enable access to repository files outside the root directory. Production links use https://riffs-mu.vercel.app/app and the API is https://spotlight-68sx.onrender.com. Keep the Render browser origin at https://riffs-mu.vercel.app without a path. The local npm run build still builds the landing page alone.
