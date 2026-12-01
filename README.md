# AIO Agents

A rider app for delivery parcel scanning and proof, built with Expo Router for Android and web.

## Local development

Install dependencies and start Expo:

```sh
npm ci
npm run start
```

This new app starts with no backend configured. Set `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` from its new Supabase project before using rider login. Previous project values were removed from the local environment.

## Web and PWA

The project targets Android and the web from the same Expo Router source. To build the installable PWA:

```bash
npm run web:build
```

This exports the static website to `dist/`. Serve or deploy that folder over HTTPS. For example, after linking the project to EAS, deploy it with:

```bash
npx eas-cli@latest deploy --prod
```

To release Android from the same code changes, build it separately:

```bash
npx eas-cli@latest build --platform android --profile production
```

The web deployment and Android app release are separate channels, so publish both from the same source revision when shipping an update. PWA camera access requires browser permission and HTTPS.

## Mobile updates

This app does not include Expo OTA updates or a link to an Expo project. Mobile
changes require building and distributing a new native app version. The EAS
build profiles are only local configuration; using EAS cloud builds requires
creating and linking a new, separate EAS project first.

## Delivery proof Telegram setup

The Ways screen requires a camera or signature proof before completing delivery. Riders can optionally add a remark of up to 1000 characters before confirming; it is saved to `orders.remark` when non-empty. The `deliver-with-proof` Supabase Edge Function checks the signed-in rider's `branch`: riders in `YGN` send proof to `TELEGRAM_CHANNEL_YGN`, while riders in every other branch use `TELEGRAM_CHAT_ID`. The caption includes the order's item ID and barcode. The order is marked Delivered only after Telegram accepts the proof.

1. Create a Telegram bot and add it as an administrator to the intended delivery-proof and YGN channels, with permission to post messages.
2. Set the bot token and channel IDs as secrets in this app's new Supabase project; do not copy previous project values, add the bot token to the mobile app, or commit it:

   ```sh
   npx supabase secrets set TELEGRAM_BOT_TOKEN=your-bot-token TELEGRAM_CHAT_ID=default-channel-id TELEGRAM_CHANNEL_YGN=ygn-channel-id
   ```

3. Link the Supabase CLI to this app's new project, then apply the migrations:

   ```sh
   npx supabase link --project-ref your-new-project-ref
   npx supabase db push
   ```

4. Deploy the function to the linked Supabase project:

   ```sh
   npx supabase functions deploy deliver-with-proof
   ```

The function also requires Supabase's standard `SUPABASE_URL` and `SUPABASE_ANON_KEY` runtime variables. A Telegram delivery failure leaves the order On Way and is shown in the proof screen.

## Checks

Run `npx expo lint` and `npx tsc --noEmit` before shipping changes.
