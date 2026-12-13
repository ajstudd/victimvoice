# SOS pilot setup — Bhopal, Tripura and Bhubaneswar

**10 November 2026 update:** after the base schemas and `journey-sharing.sql`, apply `safety-governance.sql`. Use `/team` for account-bound invitations, recorded reviews and MFA. Support and emergency approvals are distinct. An emergency acknowledgement does not release location: an MFA supervisor must issue a short-lived dispatch assignment. These requirements supersede the acceptance-only flow below. Firebase is not yet set up, and responder push remains disabled. See `docs/RESPONDER_OPERATIONS.md` for launch gates.

Software setup does not establish police or volunteer operational coverage. No real alert was sent during development.

Status on 13 December 2026: the Android 1.2.4 preview embeds Eusuf’s Supabase project `sjjlxuxqzcirvrquqbwa`. The deployed SOS endpoint reports Backup SMS enabled. An end-to-end test through the app with a consenting recipient is pending. Responder push remains disabled pending Firebase/Expo setup and approved receiving teams.

## 1. Add the backend tables and policies

For a fresh deployment, open the target Supabase project’s SQL Editor. Apply the contents of `sos.sql`. This is additive and repeatable, preserves existing support records, and respects the existing PostGIS extension schema.

It creates the three requested pilot regions with geographic matching and police dispatch disabled until reviewed boundaries and receiving teams exist. Tripura means the whole state; individual district/station onboarding remains visible as pending.

## 2. Deploy the two Edge Functions

Use a Supabase CLI account with access to Eusuf’s project. Both functions are already deployed there.

```sh
supabase login
supabase functions deploy sos --project-ref sjjlxuxqzcirvrquqbwa
supabase functions deploy sos-callback --project-ref sjjlxuxqzcirvrquqbwa
```

The config disables the legacy JWT gateway for these endpoints because the main endpoint explicitly authenticates every write through Supabase Auth, and the callback endpoint requires a validated Twilio signature. This does not disable authentication in the handler. The public GET returns non-sensitive feature availability only.

## 3. Configure provider secrets server-side

Use Supabase → Edge Functions → Secrets, or an ignored `supabase/functions/.env.local` with `supabase secrets set --env-file … --project-ref …`. Do not place any of these values in Expo/Next public variables or the APK.

- `TWILIO_ACCOUNT_SID`: AC… account SID.
- `TWILIO_AUTH_TOKEN`: matching account auth token.
- `TWILIO_MESSAGING_SERVICE_SID`: MG… Messaging Service, **or** `TWILIO_FROM_NUMBER`: an owned SMS-capable E.164 number. A VA… Verify service is not a Messaging Service. Supabase Auth's phone-provider configuration does not automatically configure this function.
- `VV_ENABLE_SMS_RELAY`: initially `false`; set `true` only for an agreed delivery test and operational pilot.
- `VV_ENABLE_RESPONDER_PUSH`: initially `false`; set `true` only after FCM/device credentials and approved recipients are ready.
- `VV_SOS_WORKER_SECRET`: at least 32 random characters for the durable outbox worker.
- `EXPO_ACCESS_TOKEN`: optional when Expo push access-token protection is enabled.
- `VV_WEB_ORIGINS`: comma-separated approved website origins. Local defaults support the existing localhost admin and mobile preview.

The service-role key is automatically provided to hosted functions by Supabase and remains server-only. Do not copy it into app configuration.

Twilio messages require an operational sender/destination route, sufficient provider balance and relevant sender setup. Trial restrictions and recipient verification still apply. The database caps relay attempts to 50 per day globally and incidents to 3 per account/day, with at most 5 selected recipients. These are attempt caps, not a currency guarantee: multipart/Unicode messages and destination prices vary. Keep provider spending controls in place and review a production budget before expansion.

## 4. Configure background dispatch recovery

The endpoint starts bounded background work after an incident/report. For process interruption recovery, create two secrets in Supabase Vault:

- `vv_sos_worker_url`: `https://sjjlxuxqzcirvrquqbwa.supabase.co/functions/v1/sos` for Eusuf’s project.
- `vv_sos_worker_secret`: the same value as `VV_SOS_WORKER_SECRET`.

For a fresh deployment, review and run `sos-worker.sql`. It schedules a once-per-minute outbox drain and hourly privacy cleanup. The cleanup removes SOS events and their contact and location snapshots after seven days and clears expired responder duty locations at the next hourly run. Support cases and evidence have a separate retention policy. The worker marks claimed requests with ambiguous delivery results as unknown and skips automatic retries. It skips jobs older than five minutes and jobs for closed incidents.

### Journey check-in texts

Apply `journey-checkins.sql` before deploying the updated `sos` Edge Function. Journey uses the same authenticated minute job and Twilio sender. Its opt-in requires a signed-in account and a successful worker run within the previous three minutes. To verify readiness, check `vv_journey_checkin_worker.last_ready_at` after a scheduled run, then test the app with a consenting recipient.

The worker can claim texts for five minutes after the deadline. Journey has its own limits of ten starts per account in 24 hours and fifty text attempts per UTC day across the service. Recipient phone numbers are cleared on claim, cancellation, or expiry. The remaining check-in records expire after two days. Completing or extending an armed timer requires a server response.

## 5. Configure Android push

The current APK contains expo-notifications but **does not yet contain Firebase client configuration**, so Android push registration is unavailable in this build. Register Android package `in.victimvoice.app` in Firebase, save its public client `google-services.json` under `mobile/`, set `expo.android.googleServicesFile` to `./google-services.json` in `mobile/app.json`, and rebuild/install the APK. This configuration changes the native runtime again. Separately configure the matching **private FCM v1 service-account key** on the existing Expo project `@junaid-appointy/victim-voice`; never ship that private key in the app. Only enable responder push after a real device registers and a consenting recipient receives a test.

Follow [Expo’s FCM setup instructions](https://docs.expo.dev/push-notifications/fcm-credentials/). Adding an Expo server credential alone does not initialize Firebase in an already-built APK.

In the app: Settings → Emergency responder → apply for a region. A supervisor approves the distinct emergency role in `/admin/emergency`. The approved responder registers their device for push and explicitly goes on duty. Availability lasts 15 minutes, and volunteer matching requires a location no older than five minutes, so refresh availability while on duty. No hidden continuous volunteer tracking is enabled.

## 6. Review regions, police jurisdictions and recipients

A supervisor opens `/admin/emergency`, imports a **GeoJSON Polygon/MultiPolygon geometry** with official HTTPS provenance, then deliberately enables a reviewed area. No guessed circles, ward/postcode assumptions or public directory numbers are used for automatic police dispatch.

Police receiving areas need a reviewed boundary and a verified, approved police account tied to that agency. That account must register a receiving device and go on duty. If no recipient is on duty, no monitored endpoint exists, the location is unusable, or jurisdiction is ambiguous, the user sees the actual unavailable state. Call 112 remains available.

Case-support volunteers do not automatically gain emergency roles. Responders see precise location only after accepting an authorized offer; suspension, off-duty status, closure and expiry revoke that access. Journals and support evidence are separate.

## 7. Install the new Android build

Install the signed `mobile/artifacts/VictimVoice-1.2.4-preview.apk` over the existing app. Keep the app installed during the upgrade to preserve device-bound private data. To send directly from the phone, allow Android SMS access and choose a default SMS SIM in the phone’s settings. Location is optional.

In Get help, choose or add a trusted contact. Use Safety message setup to enter the name the contact will see, check the sending method, and tap Save safety preferences. The setup screen shows whether the phone can send direct SMS and whether the backend offers Backup SMS. Contacts and preferences are stored on the phone for the current account or guest mode.

## Verification remaining before an operational pilot

Apply `sos-resolution.sql` after the scoped workforce SQL, and deploy the updated SOS Edge Function. When a safety request is marked resolved, pending dispatch stops. Alerted trusted contacts can receive a resolution text. Previously notified or assigned responders get an in-app status update and can receive push when configured. The emergency desk shows the new status and alerts open desks when an active request resolves. The app shows closure sync and follow-up delivery separately. SIM-only updates use the original phone. Calls to 112 and messages sent manually outside the app do not create a Victim Voice notification record.

Use consenting test recipients and agreed agency test channels. Verify physical single/dual-SIM devices, denied permission, radio/network failure, no SIM/data, background/process restarts, carrier callbacks, Twilio accepted/delivered/unknown outcomes, signed callbacks, push arrival and role-revocation tests on the hosted project. Never test by sending unsolicited live police/emergency messages. No operational response time is promised by the software setup.
