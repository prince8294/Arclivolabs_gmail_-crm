# ArclivoLabs Mail CRM

Private, single-owner Gmail CRM, deployed on the existing ArclivoLabs Mail CRM Vercel project. Features include inbox and conversation views, leads, follow-up reminders, Gmail drafts and manually triggered email campaigns.

## Deploying

Use the existing Vercel project and its current deployment protection. The allowed domains and private Vercel sign-in handoff are configured in `lib/gateway.mjs`. Keep the Google OAuth callback on the established Vercel alias. Do not deploy this private mail app publicly or bypass its login.

Set secrets only in the Vercel project. The app uses `MAILCRM_MONGODB_URI` (or `MONGODB_URI`) and `CRM_CONFIG_KEY`. Configure `MAILCRM_GMAIL_ACCOUNT` with the only Gmail account the workspace is allowed to connect. Gmail OAuth credentials are normally saved via the app's private setup; server-side `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are supported as a fallback. `OPENAI_API_KEY` and `OPENAI_MODEL` are optional for AI Draft. Do not commit environment files, service credentials, or mailbox data.

Node.js 22. Installing dependencies does not read Gmail or send mail.
