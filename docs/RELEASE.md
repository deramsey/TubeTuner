# CouchWave release checklist

Derek owns Cloudflare configuration, production credentials, and any manual deploy. The PM owns releases through merged pull requests. Use Cloudflare Workers Builds for normal releases and the local Wrangler commands only for a Derek-operated manual release.

## Before release

Use Node 22 and run the checks from the repository root. Confirm the YouTube compliance review, public Terms and Privacy pages, and creator-removal contact are ready for launch. See [MVP acceptance criteria](../MVP.md#14-mvp-acceptance-criteria-definition-of-done) and the [YouTube compliance review](youtube-compliance.md).

```sh
npm ci
npm run lint
npm run typecheck
npm test
npm run test:scheduler:coverage
npm run build
npx playwright install chromium
npm run test:e2e
npx wrangler deploy --dry-run
```

### Branch protection for `main`

In GitHub, open **Settings → Branches → Branch protection rules** and apply these settings to `main`.

- Require a pull request, one approving review, and resolution of review conversations.
- Require the GitHub Actions `validate` check and require the branch to be up to date before merging.
- Apply the rules to administrators. Keep force pushes and branch deletion disabled.
- Restrict pushes to the designated PM/integrator account where the repository supports this setting. The PM merges through a pull request after CI and acceptance checks pass.

A push to `main` triggers a production release once Workers Builds is connected. [GitHub branch protection](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/managing-a-branch-protection-rule)

## Derek’s one-time setup

1. In Google Cloud Console, create the `couchwave` project, enable **YouTube Data API v3**, and create an API key under **APIs & Services → Credentials**. Restrict the key to **YouTube Data API v3**. Leave application restrictions unset for the Worker’s outbound calls. For local development, copy `.dev.vars.example` to the ignored `.dev.vars` and set `YOUTUBE_API_KEY` there. [Google Cloud API key restrictions](https://docs.cloud.google.com/docs/authentication/api-keys)
2. Run `npx wrangler login`, then `npx wrangler d1 create tubetuner` and `npx wrangler kv namespace create CACHE`. In `wrangler.jsonc`, replace `REPLACE_WITH_D1_ID` with the database ID and `REPLACE_WITH_KV_ID` with the namespace ID. Commit the resource IDs through the normal review process. [D1 setup](https://developers.cloudflare.com/d1/get-started/) · [KV setup](https://developers.cloudflare.com/kv/get-started/)
3. Choose the public Worker name before connecting the repository. The default is `tubetuner`. Derek may change the root `name` in `wrangler.jsonc` to `couchwave` for `https://couchwave.<account-subdomain>.workers.dev`. The Git repository, D1 database name, existing KV namespace ID, and binding names `DB` and `CACHE` can retain their existing values. Use the selected Worker name in the dashboard and check the final hostname before testing sign-in and playback. [workers.dev naming](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/)
4. Choose a deployment option below. In **Workers & Pages → selected Worker → Settings → Variables and Secrets**, add the runtime secrets `YOUTUBE_API_KEY`, `ADMIN_TOKEN`, and `SESSION_SECRET`. Use separate high-entropy values for the token and signing secret. If the Worker is created by the first deploy, add the secrets immediately afterward and before seeding. Store values in runtime secrets and local `.dev.vars` only. [Cloudflare Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)
5. After the first release has applied the D1 migrations, follow the approved seed runbook below.

## Option A · Cloudflare Workers Builds

In **Workers & Pages → Create**, import `deramsey/TubeTuner`. Select the Worker name chosen above. Under the Worker’s build settings, configure the following values.

| Setting | Value |
|---|---|
| Production branch | `main` |
| Root directory | `/` |
| Build command | `npm ci && npm run build` |
| Production deploy command | `npx wrangler d1 migrations apply tubetuner --remote && npx wrangler deploy` |
| Preview command, if enabled | `npx wrangler preview` for new Worker Previews, or `npx wrangler versions upload` for the legacy version-preview setup in MVP §10.3 |

Configure separate preview bindings and runtime secrets if previews need data. Keep production migrations in the production deploy command. GitHub Actions runs validation and the dry run, while Workers Builds is the production deploy path. [Build configuration](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) · [Preview builds](https://developers.cloudflare.com/workers/ci-cd/builds/build-branches/)

## Option B · Manual Wrangler release

Derek runs this from the reviewed release commit after the local checks above pass. Use the manual release in place of an automatic release for the same change. If Workers Builds is connected, coordinate the release timing with the PM before using this option.

```sh
npx wrangler login
npm ci
npm run build
npm run db:migrate:remote
npx wrangler deploy
```

Proceed with the deploy only after the migration command succeeds. D1 migrations must remain backward compatible with the currently deployed Worker because they run before the new version starts. [Wrangler Worker commands](https://developers.cloudflare.com/workers/wrangler/commands/workers/)

## Seed and ingest runbook

1. **Approve the lineup.** Gemini runs `npx tsx seed/verify-seed.ts` with the restricted local YouTube key to produce the candidate `seed/channels.json` and `docs/handoffs/TT-G2-seed-report.md`. Derek approves the final lineup and any replacements before the approved seed is applied to production. The verifier output alone is a candidate list.
2. **Rehearse locally.** With the approved seed JSON and `.dev.vars` in the local worktree, run `npm run db:migrate:local`, then `npm run seed:local`. The seed script regenerates `seed/seed.sql` from the JSON and adds missing rows. It preserves existing genre metadata, creator settings, and genre assignments. Review the generated SQL before a production run. Use `npm run dev` for the UI, or the scheduled-handler commands below to test one ingest tick, a refresh, and a schedule prewarm.
3. **Apply the production seed.** After the production migration and runtime secrets are in place, Derek runs `npm run seed:remote` from the approved release checkout. A normal rerun adds missing entries while preserving admin edits.
4. **Watch ingestion.** Sign in to `/admin` on the deployed hostname and check the Ingest panel for the quota meter, recent jobs, and flagged videos. Ingest runs every 10 minutes with one channel per tick by default. Allow at least 12.5 hours for the first pass across 75 channels, with extra time for resumable backfills. Channels become live at 25 eligible videos by default. Review `insufficient` channels and their exclusion summaries, and use ingest logs to investigate channels in `error`.
5. **Verify the live release.** Check that `/api/time` returns server time, `/api/lineup` lists live channels, and the guide shows a current and upcoming slot. Tune into an approved channel and confirm playback, Start Over, and Back to Live. Check the Worker’s scheduled logs for the nightly refresh and tomorrow’s schedule prewarm. The YouTube quota hard stop is 8,000 units per Pacific day. If it is reached, check the ledger and resume after the Pacific-day reset.

### Explicit seed reset

Derek may explicitly restore the seed configuration for seed-listed genres and creators. Reset mode overwrites their seed-managed metadata and replaces those creators' genre assignments with the seed assignments, including removing custom assignments. It leaves genre rows outside the seed list in place. Generate and review the reset SQL, then apply that exact file to the intended database.

```sh
npm run seed:build -- --reset
npx wrangler d1 execute tubetuner --local --file seed/seed.sql
```

Use `--remote` in place of `--local` only when Derek intends a production reset. The normal seed scripts regenerate the insert-only file before applying it.

### Admin-created genres and Mix visibility

Create a genre with an unused 100-number block. The block number belongs to its Mix. Creator channel numbers start one above it. A genre appears on the next lineup request after saving. It becomes a Mix when the flag is enabled, at least three enabled live creators are assigned by default, and the genre has at least 60 fresh, eligible videos. A creator may belong through either their primary or secondary genre.

Admin writes advance the D1 lineup revision in the same transaction, so subsequent requests bypass prior edge entries. Changes without a revision update may take up to 300 seconds to appear in the lineup API. A page that already loaded its lineup needs a new request or reload. Mix KV stores frozen slots, and genre name, color, and icon edits reuse those slots. Creator membership changes invalidate affected Mix snapshots for today and tomorrow UTC.

### Picks channels

Picks use numbers **9001–9099**. Number 9000 is reserved. Admin creation takes the first free number when one is omitted. An administrator can change the number within the range. Picks numbers cannot overlap creator channels or existing genre blocks.

An enabled Picks channel appears when it has at least one playable video and the current **UTC calendar date** falls within its optional start and end dates, inclusive. Clearing either date removes that limit. At UTC midnight, the public cache uses a new key, so an expired channel disappears without an admin action.

Paste up to 100 YouTube video links or IDs in playback order. The admin response identifies each rejected entry. Saving a replacement keeps the accepted entries in order and restarts the shared loop at the time of the save. A submission with only rejected entries preserves the existing loop. An empty list clears it. Long embeddable videos can play for their full duration. Successful edits change the public cache revision immediately. Normal edge TTLs range from 30 seconds for Now to five minutes for the lineup.

The nightly refresh begins rechecking Picks videos at 25 days using the shared YouTube quota. Unavailable videos leave the loop, and metadata that reaches 30 days without a successful recheck is excluded from playback. A channel with no playable videos stays available in admin.

### Local cron smoke

Build the Worker and start Wrangler on a loopback address. With the local seed present, an ingest tick can spend YouTube quota if `YOUTUBE_API_KEY` is configured.

```sh
npm run build
npx wrangler dev --local --test-scheduled --port 8787
```

In a second terminal, call the local handler for each cron expression. All production schedules are UTC.

```sh
curl.exe --fail "http://localhost:8787/cdn-cgi/handler/scheduled?cron=%2A%2F10+%2A+%2A+%2A+%2A"
curl.exe --fail "http://localhost:8787/cdn-cgi/handler/scheduled?cron=30+3+%2A+%2A+%2A"
curl.exe --fail "http://localhost:8787/cdn-cgi/handler/scheduled?cron=0+20+%2A+%2A+%2A"
```

Use the ingest log and quota ledger to check the first run. Verify expired data is removed by refresh and that an enabled live channel has tomorrow’s schedule after prewarm. [Testing Cron Triggers](https://developers.cloudflare.com/workers/examples/cron-trigger/)
