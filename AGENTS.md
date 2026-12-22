# sumai-log — instructions for agents

A record app for a housing search, used only by one married couple. **The repository is public**; the data exists only in D1 / R2.

## Rules that must never be broken

1. **Do not commit PII.** Do not write the two users' e-mails, display names, real data of visited
   places, addresses or coordinates into code / tests / seed / comments / documentation. Tests use
   fictional values such as `owner@example.com` `甲` `乙` `テスト市`. Run `npm run check:pii` before
   committing (the reference data is `.dev.vars`, which is gitignored).
   However, the only words `check:pii` knows are `ACCESS_ALLOWED_EMAILS`/`MEMBERS` in `.dev.vars`
   (e-mails and display names). Real data such as vendor names and addresses cannot be detected
   here, so check with human eyes before committing.
   Coordinates are detected by shape (`scripts/lib/pii.mjs`): a latitude and longitude inside
   Japan with 5 or more decimal places fails the check, in CI too. A sample coordinate must be
   made up or a public landmark, and listed in `ALLOWED_COORDINATES` with what it is. Coarser
   values pass the check, so do not write a real location at any precision (a real one stayed in
   a comment as a "sample" and the history had to be rewritten, 2026-09-27).
2. **Do not make the R2 bucket public.** Delivery must always be streamed through the Worker after
   authentication.
3. **Do not add a path that can bypass authentication.** The decision is centralised in
   `src/lib/access.ts` and applied to every request by the global middleware in `src/start.ts`.
   Fail closed. The same middleware rejects, before authentication, a mutation whose Origin
   is not this app and a read that another site makes as a subresource or in a frame
   (`isTrustedMutation` / `isSameSiteRead` in `src/lib/csrf.ts`, from `Origin` and the Fetch
   Metadata headers `Sec-Fetch-Site` / `-Mode` / `-Dest`): this app itself, the user (address
   bar, bookmark, home screen icon) and a top-level navigation (a link in a mail, the return
   from the Access login) are answered; `same-site` counts as another site, because every
   Worker of the account shares the workers.dev registrable domain; a request without the
   headers passes on to authentication.
   Exception: static assets (client bundle, favicon, manifest, robots.txt) are served by the
   Workers Assets layer and do not go through `src/start.ts`. They are behind Cloudflare Access,
   but they do not pass the app-side allowlist. Photo upload (`POST /api/photos`) and delivery
   (`GET /api/photos/<key>`) are not put on this exception; they are implemented as a TanStack
   Start server route in `src/routes/api.photos.$.tsx` (= a path that goes through the
   middleware). These 2 must not be split into `api.photos.tsx` (exact match) and
   `api.photos.$.tsx` (splat); always keep them in 1 file. This version of TanStack Router treats
   the splat `$` as something that "can also match 0 characters" and, when the match score is
   tied, prefers the child node (splat) over the parent exact-match node, so when they are split
   `POST /api/photos` turns into the GET handler on the splat side (no implementation), flows
   into the 200 HTML of the SSR fallback, and the upload fails silently (confirmed on a real
   device).
4. **Secrets live only in `.dev.vars` (local) and `wrangler secret` (production).** Do not write
   e-mails into `cloudflare.config.ts` or `vars` of `wrangler.jsonc`. For Keyway use
   `keyway pull -e development -f .dev.vars -y` (`keyway run` does not work with wrangler).
5. **`src/lib/` contains pure functions only.** It is the target of the 100% coverage gate.

## Design agreements

- Side effects go in `src/server/`, the DB in `src/db/`, the UI in `src/components/` and `src/routes/`
- D1 access is split per table into `src/server/repository/<domain>.ts` (candidates/places/events/
  visits/photos/comments/settings/geocode/videos/tags/feed). `src/server/repository.ts` is only a
  re-export, `export * from './repository/index'`, so existing import paths do not have to change
- The wrappers of mutating server functions (those that statically import `getRequest` etc. with
  `createServerFn`) depend on the virtual modules provided by the Vite plugin of TanStack Start,
  so importing them from the plain workers tests (`vitest.workers.config.ts`, without the
  TanStack Vite plugin) fails to resolve. Pure zod schemas that do not need D1 either are
  extracted into a separate file like `src/server/events.schema.ts`, and `*.worker-test.ts`
  imports that file directly and tests only the schema (`src/server/events.ts` only re-exports
  the same names, and the public import path does not change)
- The R2 cleanup when a photo upload fails midway is `cleanupFailedUpload` in
  `src/server/storage.ts`
- What reaches the browser is kept small on purpose (`src/lib/clientBundle.test.ts`,
  `src/lib/assetHeaders.test.ts`). `validateSearch` and `loader` of a route are not code-split:
  whatever they import lands in the entry chunk of every page. So: the enum arrays, label maps
  and their types live in `src/db/enums.ts` (no drizzle import; add a new one there), and code
  that reaches the browser (routes, components, lib, `*.schema.ts`, the top level of server
  function modules) imports them from `db/enums`, `db/schema` for types only; the glossary
  terms (`src/content/glossary.ts`, 160 KB) may be imported as a value only by the files on
  the allowlist of that test — the categories are in `src/content/glossaryCategories.ts`, the
  term page's loader uses a dynamic import, and the home roadmap gets the names of its related
  terms from `getRoadmap` (`relatedTerms`). `public/_headers` has exactly one rule,
  `/assets/*` → `Cache-Control: public, max-age=31536000, immutable` (the file names are
  content-hashed; rules for the same path are comma-joined, so do not add more, and security
  headers stay in the Worker). `youtubeThumbnailUrl(id, 'small')` is the 320×180 picture for
  list cards
- D1 refuses a statement with more than 100 bound parameters: look up or insert many rows in
  chunks (`LOOKUP_CHUNK` in `channelVideosFetcher.ts`, 30 rows per INSERT in `replaceTags`),
  and put writes that belong together into one `db.batch` (atomic, one round trip): the
  channel refresh writes each channel in batches of 50 and only the rows that changed;
  `deleteVendorCascade` first returns the vendor's imported mails to `unassigned`;
  `importMailAsNews` inserts the news row and updates the mail in one batch, reading the new
  id with a subselect
- Dates are TEXT in ISO-8601, amounts are integers in yen, areas are decimals, ids are text
  (`crypto.randomUUID()`)
- Mobile first. Bottom tabs + FAB + full-screen Drawer. Desktop uses a left navigation. The
  bottom tabs (`NAV_ITEMS` in `src/lib/nav.ts`) are 「ホーム」「予定」「記録」「候補」「動画」
  (/works; it replaced 「地図」 on 2026-10-06 because watching and marking the vendors'
  videos is the most frequent task). The mobile header has only 2 items, 「お知らせ」 (vendor
  news) and 「…（その他）」 (… (More)), and the remaining pages that are not in the bottom
  tabs (用語集, 情報収集, 地図, 区画, 分析, 設定) go into `MoreMenu` (with names) in
  `AppLayout.tsx` (do not line up unlabelled icons). Rows of filter chips use `ChipRow`
  (`src/components/ChipRow.tsx`): one row that scrolls sideways on a phone, so a list starts
  within the first screen. Detail pages pass `BackButton` to `back` of
  `PageShell` so that the user can return to the parent page (「候補」 (Candidates), 「記録」
  (Records), 「地図」 (Map), 「用語集」 (Glossary) = nouns). The wording of the add button (FAB) is
  unified as object + verb, like 「〜を追加」 (Add …) and 「記録を書く」 (Write a record). For a
  value that is not registered, do not show 「—」; remove the whole row
  (SHIG 6, 37, 47, 59, 60. The overall review of 2026-09-25)
- For a place that cannot be shown on the map, write "the reason it cannot be shown" on the screen
  (do not show an empty frame)
- Photos are downscaled on the device before being sent (JPEG, 1600px for display and 400px for
  the thumbnail). R2 is a private bucket, and delivery is streamed through the Worker after
  authentication. The only keys that may be handled are those that passed `isManagedPhotoKey` in
  `src/lib/photos.ts`
- The R2 keys of vendor images (the representative's portrait photo and the favicon) carry a
  version in the form `vendors/{id}/…-{stamp}` (`{stamp}` is a value that changes on every
  replacement). Unlike visit photos (`photos/{visitId}/{photoId}-…`), the vendor-side keys were
  originally deterministic from `vendorId` alone, so the same URL kept being cached for a long
  time with `cache-control: immutable` even after a replacement, and there was a bug where the
  old image kept being shown even after re-uploading (solved by giving the key a version)
- `vendors.favicon_source` (`'auto' | 'manual'`. Nullable for backward compatibility with existing
  rows; null is treated as `'auto'`) holds the origin of favicon_key. A manual upload
  (`uploadVendorFaviconCore`) from 「サイトのアイコン」 (Site icon) in the vendor form makes it
  `'manual'`, and from then on the non-force automatic fetch (the default call of
  `refreshAllVendorFavicons` and the inline fetch on save in `saveVendor`) skips this vendor and
  does not overwrite it (it is the alternative path for servers that uniformly reject access
  from Cloudflare, so it must not lose to the automatic fetch). 「取り直す」 (Fetch again) on the
  settings screen (`force: true`) is not bound by this and also includes vendors with a manual
  upload. Deletion (`deleteVendorFaviconObjects`) sets both `favicon_key`/`favicon_source` back
  to NULL
- The date and time of an event (`startsAt`) is `YYYY-MM-DD` when all-day and
  `YYYY-MM-DDTHH:MM:00+09:00` when it has a time (the offset of Japan time is stated
  explicitly). The date key is the first 10 characters (`src/lib/calendar.ts`). Do not convert to
  a Date object
- `normalizeAddress` (absorbs notation variants of addresses) and `normalizeSocialUrls`
  (normalisation of SNS URLs) have the same implementation in both `src/lib/` (`geocode.ts` /
  `social.ts`) and `scripts/lib/normalize.mjs` (imported and used by `seed.mjs`). Do not change
  only one of them (the seed side is plain `.mjs` and cannot import TS, so the duplication is
  deliberate). The match is pinned by `src/lib/normalize-parity.test.ts`, which runs the same
  cases through both implementations. When fixing, fix both and keep this test green
- The vendor research memo (`vendors.research`, JSON. The shape is `VendorResearch` in
  `src/lib/research.ts`) is written only by `saveVendorResearch` (`src/server/research.ts`). The
  vendor form (`vendorInput`) does not have this column, so saving other fields of the vendor
  does not erase the research memo (`upsertVendor` does not touch keys that are not passed). The
  comparison table `/candidates/compare` and 「計画に対する目安」 (Rough guide against the plan) in
  the vendor detail use the setting `buildPlan` (`BuildPlan` in `src/lib/research.ts`: number of
  floors, floor area range in tsubo, budget excluding land). It does not hold the location of the
  land or the breakdown of the funds (design.md §1). The research content itself is real data, so
  it is not written in the repository; the SQL is prepared in `seed.local/out/` and the owner
  runs it (same as "one-off writes to the production D1" below)
- Agreements on input comfort (2026-09-24): an unfinished form is kept in the localStorage of the
  device by `src/components/useFormDraft.ts` (the key is `draftKey` in `src/lib/drafts.ts`. For
  an existing row, the updatedAt at the time it was opened is put into the context, so that an
  old draft does not overwrite after the other person saved). No confirmation dialog is shown
  when closing. Concurrent editing is `src/server/repository/stale.ts`: saving a visit, video,
  event or vendor receives `expectedUpdatedAt` and returns `{ conflict: true }` when
  `WHERE updated_at = ?` matches 0 rows (it does not overwrite). The save button is wrapped in
  `.form-actions` (fixed to the bottom edge of the Drawer). Fields that confirm with Enter look at
  `e.nativeEvent.isComposing` and do not act on the conversion commit of Japanese input
- More on input (the audit of 2026-11-12, each pinned by a UI test):
  - The research memo is under the stale check too: `saveVendorResearch` takes the vendor's
    `updatedAt` as `expectedUpdatedAt`, and the stamp is in its draft key. Deleting the memo is
    not checked. The four free-text fields of a visit hold 4,000 characters (`VISIT_TEXT_MAX`
    in `src/server/visits.schema.ts`), the textareas carry `maxLength`, and a refusal names
    the field (`extractFormError`)
  - The to-do and event forms keep the `updatedAt` their save is based on themselves and move
    it to the reloaded row only after the conflict notice (a reload behind an open form must
    not move it, or the save would overwrite the other person without the notice). The row is
    looked up in loader data by id on every render, so saving again after the notice goes
    through and the draft is still there
  - A search box bound to `?q=` remembers the last value it sent and realigns only when `q`
    changed from elsewhere (works, records, glossary): the answer to an earlier search used to
    delete what was typed meanwhile
  - Text-entry components default to `size: 'md'` (16px) in `src/theme.ts`; under 16px iOS
    zooms the page on focus and stays zoomed. `src/theme.test.ts` reads the imports of `src/`
    and fails on a text-entry component without that default
  - Search params of a route always fall back with `.catch` (a hand-edited or old URL opens
    the page, not the error screen); an id in the URL is checked by `UUID_SHAPE`, not
    `.uuid()` (ids from the seed import are not RFC v4)
  - The calendar's loader depends on the visible range and `plan` only; the selected day,
    month and view are read from the current location, so a tap on a day does not reload.
    Today in the month grid is the server's `todayKey` marked with `aria-current="date"` and
    painted in styles.css (`highlightToday` follows the renderer's clock, UTC on the Worker)
- The aggregation for the analysis of records (`/analysis`) is `src/lib/analysis.ts` (pure
  functions). `src/server/analysis.ts` reads from D1 and finishes the aggregation, and returns
  only the result to the screen. Nothing is sent to an external API (LLM etc.) (the owner's
  choice, 2026-09-23). Word segmentation is `Intl.Segmenter('ja')`. The 2 colours of the monthly
  chart are `--sumai-series-*` in styles.css (validated with dataviz. Different values for light
  and dark)
- 「最後に使った日時」 (Last used) under 「利用者」 (Users) on the settings page is `lastSeen:<email>`
  in the settings table (ISO 8601. The key is `lastSeenKey` in `src/lib/usage.ts`). The
  authentication middleware in `src/start.ts` calls `recordSeen` (`src/server/activity.ts`) and
  writes with `waitUntil` of `cloudflare:workers` without making the response wait. The same
  person is recorded only once per `SEEN_INTERVAL_MS` (10 minutes) (thinned out with per-isolate
  memory). It is not the login time of Access (the session lasts about 1 month, and the moment of
  login is not visible from the app). The usage under 「環境」 (Environment) is
  `src/server/repository/usage.ts`: the size of D1 is `meta.size_after` of a query result
  (`PRAGMA page_count` cannot be used on D1), and R2 is `list` for at most 10 pages. The planned
  building site (`homeAreas`) is not changed from the screen (read-only. To change it, use SQL in
  `seed.local/out/`)
- Household to-dos (`/todos`, table `todos`, 2026-10-28) are not linked to vendors, places or
  events. `list` is `move | account | money | other`; `assignee` is a member e-mail or NULL for
  "both"; ticking writes `done_at`/`done_by` through `setTodoDone` without the stale check (two
  people ticking the same item is not a conflict), while the form save uses `expectedUpdatedAt`
  like events. Sections, filters and the countdown tag are pure functions in `src/lib/todos.ts`
  (today comes from the server). The home block shows overdue / today / this week only. The
  initial items are real household data and live in `seed.local/out/todos.sql` (owner-run,
  not committed). Design: `docs/superpowers/specs/2026-10-28-todos-design.md`
- The saved value of the site plan simulator (`/site`) is the setting `sitePlan` (`SitePlan` in
  `src/lib/sitePlan.ts`). It holds only the dimensions of the land approximated as a rectangle,
  the plots, the building and the numbers of the regulatory rough guides, and it does not hold
  the location, the lot number or coordinates (do not write them in code, tests or commit
  messages either). The regulatory numbers (building coverage ratio (建ぺい率), floor area ratio
  (容積率), setback from the boundary (境界からの離れ), road width (道路の幅員), whether it is a
  quasi-fire-prevention district (準防火), parcel boundary (筆界)) are all "rough guides" that can be
  changed on the screen, and are not treated as confirmed values. The premise of the judgment is
  a house in the area under the jurisdiction of Kanagawa Prefecture (the comment at the top of
  `src/lib/sitePlan.ts`). The flagpole portion (路地状部分) is only the 2m of Article 43 of the
  Building Standards Act (建築基準法), and the prefectural ordinance (県条例) has no additional
  requirement like "3m when longer than 20m" (do not confuse it with the Tokyo Metropolitan
  Building Safety Ordinance (東京都安全条例)). The actual dimensions of the land and the
  neighbouring lots (name, position, height) are run by the owner with SQL in `seed.local/out/`.
  「残りの土地」 (the remaining land) is judged per connected piece (`remainingPieces`): land
  behind the plot is linked to the road by the wider single gap beside the plot (the passage
  is one of those gaps; left and right are never summed), and under 2m is NG. A front road
  under 4m is treated as an Article 42-2 road: the retreat strip `(4 − width) / 2 ×` the
  frontage is excluded from the site area of the coverage and floor-area ratios, the cap uses
  a deemed width of 4m, and a check names the setback (a one-sided retreat is not modelled).
  A wall exactly on the fire-spread line is inside it (3m / 5m 以下). `normalizePlan` is
  idempotent and returns the keys in the order of the type; positions are fitted with
  `fitPosition` (never rounded across the end of their range: a plot pushed to the back keeps
  the exact position, so no 1–5cm sliver "remains" behind it), and two plans are compared with
  `samePlan`. Saving is under the stale check like the forms: the loader returns the setting
  row's `updated_at`, `saveSitePlan` takes `{ plan, expectedUpdatedAt }` and answers
  `{ conflict: true }`; the page keeps the user's changes and offers the other person's plan.
  That `updated_at` is always written by D1's `datetime('now')` (the page compares the stamps
  as strings), also in SQL the owner runs.
  The sunlight calculation (`src/lib/sun.ts`) uses true solar time (真太陽時) and does not include
  the equation of time (均時差), the longitude or atmospheric refraction (大気差).
  The 3D view is `src/lib/site3d.ts` (the content of the scene, pure functions) and
  `src/components/site/SiteView3D.tsx` (rendering with three.js; draws only when a value or the
  viewpoint changed). `site.tsx` does not load 3D when `import.meta.env.SSR` (do not put
  three.js into the Worker bundle. Putting it in adds +250KiB gzipped)
- Visual tokens are centralised in `src/theme.ts` (Mantine theme and colour scheme) and
  `src/styles.css` (the `--sumai-*` CSS variables). Contrast must satisfy 4.5:1 for body text and
  3:1 for UI parts (borders etc.)
- Vendor news fetching (`src/lib/news/`) is pure functions only: `rss.ts` (the items of RSS
  2.0, RSS 1.0 with `<dc:date>` and Atom `<entry>`; the written date is checked against the
  calendar, not against the UTC month of the instant), `htmlList.ts` (extraction of a `<li>`
  news list: the date from the text, or from the link when the text shows none —
  `index_20261114.php`, `20261212/`, `/2026/11/14/`; comments and scripts are not read; one
  candidate per link; a date in the text that runs on as a list or a range is the event's and
  stays in the title), `eventDate.ts` (extraction of the event date from the title/summary,
  after NFKC: a `D日` after `M月D日` is a day of that month only when a list / range mark joins
  it or it is later in the month, near, in the same sentence and no counter surrounds it —
  `1日3組限定`, `3日間`, `3日前までに` are counts; slash dates read a weekday note between the
  day and the mark, `11/14(土)・15(日)`; the work per match is bounded, so a long mail body is
  linear), `text.ts` (tag removal and length limit; `truncate` does not cut inside a number,
  because half a date is another date), and in
  addition `url.ts` (decides whether a URL may be fetched. https only; rejects user info and
  non-default ports; rejects local/internal hosts and literal IPs. `fetch` of Workers has no
  route to private networks in the first place, so this is one layer of defence in depth) and
  `charset.ts` (decides the character encoding in the order: `charset` of `Content-Type` → sniff
  of `<meta charset>` in the first 2KB of the body → default `utf-8`. Old html-list sites can
  return Shift_JIS etc.)
- Outbound fetch (4 paths: vendor news, the favicon / representative photo of the vendor site,
  and fetching the YouTube channel page of a source) all goes through
  `fetchWithGuardedRedirects` in `src/server/safeFetch.ts`. It resolves the `Location` of a 3xx
  received with `redirect: 'manual'` relative to "the current URL", and re-evaluates
  `isAllowedRemoteUrl` (`src/lib/news/url.ts`) for every hop before fetching the next hop (at
  most 3 hops. It does not fetch a hop destination that is not allowed).
  When adding a new outbound fetch, route it through here (do not call `fetch` directly yourself)
- What actually fetches is `src/server/newsFetcher.ts`. A 10 second timeout per source
  (`AbortSignal.timeout`) and a 1 MB limit (when `content-length` exists it is rejected up
  front; when it does not, the stream is counted and cut off at the moment it exceeds). At
  most 100 candidates per fetch go on to D1, the newest by date (`newestCandidates` in
  `src/lib/news/limit.ts`), so one oversized list cannot fill the daily Cron. Each
  vendor is made independent with try/catch, and the failure of 1 vendor (expected errors as well
  as unexpected exceptions) does not stop the fetch for other vendors. A 200 whose body gave
  no item at all is recorded as a failure too (`NOTHING_READ_ERROR`): a rebuilt site otherwise
  goes to 0 items while the settings page keeps showing a successful fetch. Recording the fetch result
  (`markNewsFetched` in `src/server/repository/news.ts`) updates only
  `vendors.news_fetched_at`/`news_fetch_error` on both success and failure, and **does not move
  `vendors.updated_at`** (moving it would make the vendor surface in the 「最近の更新」 (Recent
  updates) feed on the home screen on every automatic fetch each morning)
- The router keeps loader data fresh for 30 s (`defaultStaleTime` / `defaultPreloadStaleTime` in
  `src/router.tsx`): a tab tapped on the phone runs its loader once (touchstart preloads, the
  tap navigates), and going back shows the page at once. Every write must still call
  `router.invalidate()` (pull to refresh does the same), which is what makes the 30 s safe
- Failures leave their cause in the Workers log (`src/lib/errorLog.ts`): a loader that failed
  during the server render is written by the stream handler in `src/server.ts`
  (`render error path=… route=… …`), a server function that threw by the function middleware
  in `src/start.ts` (`server function error fn=…`), and anything else by the request
  middleware. A Response, `notFound()` and `redirect()` are answers, not failures, and are not
  logged. Never log request data: Drizzle's error for a failed statement carries every bound
  value in its message (`Failed query: … params: …`, repeated at the top of the stack), so
  `describeError` cuts the values and logs the reason from `cause` (D1's own message) instead
- A deploy renames the chunks under /assets/; a page left open gets 404 for the old names and
  Vite raises `vite:preloadError`. `AppLayout` reloads once per minute on that event
  (`src/lib/staleChunk.ts`) instead of showing the error screen
- The videos tab (`listChannelVideosPage`) gets its counts from one GROUP BY per channel with
  the three kinds inside (`channelSummaries`); the number of matches of the current filter is
  derived from it (`matchedFromSummaries` in `src/lib/channelVideos/summary.ts`) and only a
  title search runs `countChannelVideos`. The page of rows is chosen before the work join
  (`listChannelVideoRows`), and `channel_videos_order_idx` serves the list order. The tab opens
  on `kind = 'video'` (`videoKindOf` in `worksSearch.ts`: absent = videos, `all` = every kind;
  shorts and streams were never watched). Each row carries `memoId`, the memo (`videos`) of
  that video, looked up through `videos_video_idx`: the card links to it, or to
  `/records?tab=videos&video=<youtube id>`, which opens the memo form filled in from the
  channel video (`getChannelVideoForMemo`, `memoDefaultsOf` in `src/lib/videoMemo.ts`) and
  goes back to the videos tab after saving
- Rows read by D1 are pinned for the list queries that run on every open of a page
  (`src/server/repository/rowsRead.worker-test.ts`, from D1's own `meta.rows_read` on tables of
  a realistic size): the places list (`visits_place_idx` for its per-place visit count), the
  newest news (`vendor_news_published_idx`), the newest photos of the feed
  (`photos_created_idx`) and one channel of the videos tab (ordered by `sort_order` alone when
  a channel is chosen, so `channel_videos_channel_idx` serves it). A new list query over a
  table that grows belongs in that test: a scan per row of another table, or a sort of a
  whole table for its newest few, costs nothing while the tables are small and was how the
  read limit was hit on 2026-10-05
- Newsletters are the `vendor_news` rows whose `url` starts with `mail:` (the mail import,
  spec `docs/superpowers/specs/2026-09-19-mail-import-design.md`). `handleInboundMail`
  rejects, before parsing, mail whose envelope recipient is not the secret
  `MAIL_INBOX_ADDRESS` (`src/lib/mail/recipient.ts`; no check while it is unset), and
  `importMailAsNews` imports only `unassigned` rows (rejected and system rows never become
  news). `/news?tab=mail` lists them
  across every month (`listMailNews` / `summarizeMailNews` in `src/server/repository/news.ts`,
  `MailNewsList.tsx`), one vendor or all, with `?unread=true` and `?n=` for 「さらに表示」. The
  read flag is `vendor_news.read_at` / `read_by`, one flag shared by the two users like the
  watched flag of the works (`setNewsRead`). Opening a newsletter in the drawer marks it read
  (`useNewsRead` in `src/components/news/`, used by the newsletter list and by `NewsAgenda`
  on the home page and the monthly list), and 「未読に戻す」 in the drawer takes it back. The
  calendar's information layer does not touch the flag
- The videos tab of 「記録」 narrows the memos on the page by `?tag=`, `?vendor=` and `?q=`
  (`src/lib/videoFilter.ts`); an unknown tag or vendor counts as no filter
- Adding a video memo is the major task (counted 2026-11-13: 186 memos, one on most evenings,
  「学び」 filled in on none of them). 「コピーしたリンクから動画を追加」 (`QuickVideoAdd`,
  at the top of the home page and of the videos tab of 「記録」) reads the clipboard on the
  press, picks the YouTube link out of it (`findYouTubeUrl`) and saves in one request
  (`addVideoFromLink` → `quickAddVideo` in `src/server/quickVideo.ts`): a memo that exists is
  not written twice, an imported channel video gives title, channel and vendor without asking
  YouTube, anything else goes through oEmbed, and a video whose title cannot be read opens the
  form (`/records?tab=videos&video=<id>`) instead. The result is said under the button, not in
  a notification: notifications sit at the top of a phone screen, over the button on the home
  page. 「取り消す」 (`undoAddedVideo`) removes the memo and only the watched marks the add set
  (`markedWatched`). Where the clipboard cannot be read (permission refused, the iOS 「ペースト」
  bubble dismissed, no API) the button turns into a field that saves on paste. Do not move the
  clipboard read behind an `await`: browsers allow it only inside the press itself
- 「家づくりのロードマップ」 (House-building roadmap) at the top of the home page is
  `src/lib/roadmap.ts` (the 8 fixed stages, the setting `roadmap` = only the current stage
  id, and the SVG geometry of the road that winds in 2 rows) drawn by
  `src/components/home/HomeRoadmap.tsx`. 「現在地を変更」 (Move the current stage) writes
  through `saveRoadmap` (`src/server/roadmap.ts`); a missing or broken setting shows the first
  stage. It holds no dates or money (design.md §1). Tapping a stage in the drawing opens what
  that stage generally involves (`src/content/roadmap.ts`, data only and general, with glossary
  ids checked by `src/content/roadmap.test.ts`), and 「ここを現在地にする」 there moves the pin
- The home page reads only `getMembers()`; `getSettings()` measures the usage (count(\*) of
  every table and an R2 list) and belongs to the settings page alone
- Backup is `npm run backup` (`scripts/backup.mjs`: D1 export, the restore pieces, the R2
  objects the database points at, optional copy to a folder) and the restore check is
  `npm run db:restore:local -- <dump>` (`scripts/db-restore-local.mjs`). The export cannot be
  loaded as it is (parent tables are created after the INSERTs of their children fail), so
  `scripts/lib/dump.mjs` regroups it: tables, then rows parents first under
  `PRAGMA defer_foreign_keys`, then indexes. Production restores are run by the owner with the
  same files and `--remote`
- `src/server.ts` is the Worker's own entry (`entrypoint` in `cloudflare.config.ts` points here. It is not a
  configuration where the entry points directly at the TanStack Start default
  `@tanstack/react-start/server-entry`). The result of
  `createServerEntry({ fetch: createStartHandler(defaultStreamHandler) })` is spread, `fetch` is
  used as it is, and only `scheduled` is added, which runs `runDailyJob`
  (`src/server/dailyJob.ts`) from Cron (`triggers` in `cloudflare.config.ts` = `"0 21 * * *"` = 06:00 JST):
  `fetchAllVendorNews`, the inbound cleanup, `refreshChannelVideos`, and 5 minutes later one more
  try for the vendors and channels that failed with `retryable` (timeout, connection, 408 / 429 /
  5xx, D1; not a 404, a quota 403 or a page nothing could be read from). The second try stays in
  the same invocation, because the 5 Cron Triggers of the free plan are all in use across the
  account, and comes last with a count of the external requests (50 per invocation), so it never
  costs the first pass anything. No exception leaves the job (nobody would catch it)
- Script policy (CSP), report-only from 2026-10-14 and enforced since 2026-10-19:
  `src/lib/scriptNonce.ts`, applied to every response by `workerFetch` in `src/server.ts` (the
  dev server runs it too). The enforced CSP (`SECURITY_HEADERS` in
  `src/lib/securityHeaders.ts`) has no `script-src`. For each text/html response the Worker
  makes a nonce, HTMLRewriter stamps it on every inline JavaScript `<script>` (Mantine's colour
  scheme script, the zod setting, TanStack's hydration scripts; not `src`, SVG `href` or data
  blocks), and the policy
  `script-src 'self' 'nonce-…' 'wasm-unsafe-eval' https://maps.googleapis.com https://static.cloudflareinsights.com; worker-src blob:`
  is appended to that `content-security-policy` (`SCRIPT_POLICY_MODE = 'enforce'`). The other
  mode, `'report-only'`, sends it as `content-security-policy-report-only` beside the enforced
  CSP left as it was: the way back if a screen breaks, and the way to try a changed policy
  (the owner's DevTools console must show no `[Report Only]` message on every screen for a day
  or two before enforcing). Either way each kind of header appears once. The Maps loader copies the nonce of the first
  `script[nonce]` (Mantine's) onto everything it loads, so the Maps host is only a fallback; the
  Web Analytics beacon is injected by Cloudflare at the edge on sumai-log.app, after the
  Worker and without a nonce (a host, because its path carries a version). `'wasm-unsafe-eval'`
  and `worker-src blob:` are for the vector renderer of the Maps API (a vector Map ID in
  `GOOGLE_MAPS_MAP_ID`; DEMO_MAP_ID is raster and needs neither). **Never add
  `'strict-dynamic'`** (the beacon has no nonce), **`'unsafe-eval'`** or Google's wildcard hosts
  (they serve content anyone can upload). Zod probes `new Function` when it builds its first
  object schema, a violation on every page; `ZOD_JITLESS_SCRIPT` (`src/lib/zodJitless.ts`),
  written by `ScriptOnce` at the top of `<head>`, switches that off before any module runs
  (`z.config()` in a module runs too late: the shared chunks run before the entry). Do not put
  inline code in a route's `head().scripts`: its client effect looks for the script by its
  `nonce` attribute, which the browser blanks, and adds a second copy without a nonce. Trust
  boundary: every inline `<script>` that reaches the HTML gets the nonce, so data must never
  reach the page as markup. `src/lib/trustBoundary.test.ts` fails on a raw-HTML sink
  (`dangerouslySetInnerHTML`, `innerHTML`, `srcdoc`, `document.write`, …) anywhere in `src/`
  (its allowlist is empty) and on a `<script>` writer outside `SCRIPT_ALLOWED` (the two constant
  scripts of `__root.tsx`); imported mail bodies stay text (`src/routes/news.ui.test.tsx`)
- **`cloudflare.config.ts` is what `npm run dev`, `npm run build` and `cf deploy` read.** `wrangler.jsonc`
  is only for the wrangler CLI (D1 migrations) and the tests on real D1, so a change to a binding, a var or
  the compatibility date goes into both files (`src/cloudflareConfig.test.ts` compares them)
- `domains` in `cloudflare.config.ts` (the custom domain `sumai-log.app`) reflects, on the configuration
  file side as well, the entity that the owner attached in the dashboard (the operation in the
  dashboard comes first, and the configuration file follows afterwards to align the source of
  truth). When any of `entrypoint`, `triggers` or `domains` is changed, check in
  `.cloudflare/output/v1/workers/default/worker.config.json` after `npm run build` that it is reflected
- One-off writes to the production D1 (initial data load, setting a vendor's representative name
  or news URL, etc.) are not executed from Claude (production writes do not go through). Prepare
  the SQL file in `seed.local/out/` (gitignored. Do not commit it), and the owner executes it with
  `npx wrangler d1 execute sumai-log --remote --file <path> -y`
- Built examples (`/works`, the `works` table) come only from the SQL that
  `npm run import:works` (`scripts/import-works.ts`) writes to `seed.local/out/`; the owner runs
  it. Which sites are read is in `seed.local/works-sites.json` (gitignored), and the parsers are
  named `siteA`/`siteB`/`siteC` (`src/lib/works/`), never after a vendor: vendor names, site
  URLs and example names are real data and are not written in code, tests or commit messages.
  The upsert is keyed by `source_url` and never touches `watched_at`/`watched_by`, nor a video
  pasted by hand (`video_source = 'manual'`); a work whose detail page failed, or parsed to nothing (each parser returns `{}` for a page that is not a detail page), is left out of
  the SQL instead of being written half-empty, and works removed from a site are not deleted.
  The watched flag is one per work for both users. The tour video plays in a
  `youtube-nocookie.com` iframe without YouTube's script: the page reads the position from
  `postMessage` (`src/lib/works/watch.ts`) and marks the work watched at the end or at 90%. The
  iframe needs `referrerPolicy="strict-origin-when-cross-origin"` because the app-wide
  `referrer-policy: no-referrer` makes YouTube refuse the embed (player error 153), and
  `frame-src` in the CSP allows only that host (spec:
  `docs/superpowers/specs/2026-10-01-works-list-design.md`). `npm run generate-routes` (plain
  `tsr generate`) drops the `@tanstack/react-start` `Register` block at the end of
  `src/routeTree.gen.ts`; after adding a route, let `npm run dev` or `npm run build` regenerate
  the file, or restore that block
- Channel videos (`/works`, the default tab; the works are `/works?tab=works`. The `channel_videos` table) come only from the SQL that
  `npm run import:channel-videos` (`scripts/import-channel-videos.ts`, needs `yt-dlp` on PATH)
  writes to `seed.local/out/`; the owner runs it. Which channels are read is in
  `seed.local/channel-videos.json` (gitignored), and the yt-dlp output is cached in
  `seed.local/cache/channel-videos/` (`-- --refresh` asks YouTube again). yt-dlp is called with
  `youtube:lang=ja` and a Japanese `Accept-Language`, or YouTube returns machine-translated
  English titles. The upsert is keyed by `video_id` and never touches the watched columns. A
  channel video and a work with the same tour video share one watched flag: marking either
  updates both (`setChannelVideoWatched` / `setWorkWatched`), and a newly imported video starts
  watched when that work already was. The shorts tab gives no length, so a short shows none.
  The flat list has no dates either: the script reads `published_at` from each watch page
  (one at a time, 2 s apart, stopping at the first HTTP 429) and keeps them in `seed.local/cache/channel-videos/published.json` across runs
  and `--refresh`; a date that failed stays as it was in D1. A video in the video records
  (`videos`) counts as watched: a new record marks the channel video and the work
  (`markRecordedVideoWatched`, on create only, so a mark taken back stays back), and every
  import ends with `recordedWatchedBackfillSql` for rows imported before they were recorded.
  A work whose site page embeds no video is linked by name (`src/lib/channelVideos/match.ts`):
  the same vendor's non-short video whose title contains the work's name (「」 contents, or the
  title up to its reading), tour videos first, and only when exactly one video fits and no other
  work claims it; it is stored as `video_source = 'title'`, which `import:works` keeps while
  the site still has no video. A video shows a link to its work's page. The names cannot match
  for every vendor (some channels title videos differently from their works), so some stay
  unlinked. After that first import, the daily Cron keeps the channels up to date
  (`src/server/channelVideosFetcher.ts`, secret `YOUTUBE_API_KEY`; skipped without it): for each
  channel already in `channel_videos` it reads the newest 50 of the uploads playlists per kind
  (`UULF…` videos, `UULV…` live, `UUSH…` shorts, so shorts get a length too) and `videos.list`
  for length and views. A new video goes above the channel's current top (`MIN(sort_order) - 1`)
  and starts watched the same way as in the import; an existing one gets its title, length,
  views and date refreshed and keeps its watched flag and place. Then works without a video are
  linked by name again. About 25 quota units a day. A new channel still needs the import script
  once. Thousands of rows: the list is filtered and paged by the server (`loaderDeps` on the videos
  keys only), while the works stay filtered on the page

## When the schema changed

```bash
npm run db:generate
npm run db:migrate:local
npm run cf-typegen   # when bindings or vars were added
```

Production gets the migration from the deploy of `main` (Workers Builds runs
`wrangler d1 migrations apply sumai-log --remote` before `cf deploy`, README §8), so a PR
does not need to ask the owner to run it by hand.

## Language

- Code, comments, test titles, log messages and CLI output of scripts are written in English.
- Japanese is used only for text shown to the user in the app (UI strings, messages that reach the screen) and for content under `src/content/`.
- When a comment must name a UI label, quote the Japanese label and add an English gloss.
- Commit messages and PR descriptions follow the existing convention of this repository.

## UI tests

- `src/**/*.ui.test.tsx` run on jsdom with Testing Library (`npm run test:ui`,
  `vitest.ui.config.ts`, with its own coverage gate over `src/components` and `src/routes`).
  Assert what a person sees and does (roles, labels, text, the URL), not snapshots
- Routes are rendered with the real route tree in a memory history (`renderRoute` in
  `test/ui/render.tsx`). `test/ui/setup.ts` turns every `createServerFn` into a `vi.fn()`, so a
  test stubs the server functions its loader and forms call (`stub` in `test/ui/fixtures.ts`)
  and nothing touches D1/R2. The root route is swapped for `test/ui/root.tsx` (same layout,
  without the `<html>` shell)
- Fixtures are fictional (rule 1): `test/ui/fixtures.ts`. Detail routes need UUID-shaped ids
  (`uid(n)`)
- Not run in jsdom, excluded from the gate: `PlacesMap.tsx` (Google Maps), `SiteView3D.tsx`
  (WebGL) and `__root.tsx` (document shell). Pages that use the first two are tested with the
  stand-ins `test/ui/mapStub.tsx` and `test/ui/site3dStub.tsx`
- A delete waiting for its undo window is sent at once with `flushPendingDeletes()` (the same
  `pagehide` path the app uses when the tab closes)

## Completion criteria

`npm run format:check` `typecheck` `test:coverage` `test:server` `test:ui` `build` `check:pii` are all green.
When authentication was touched, confirm 403 on the rejecting side (no JWT / invalid signature / outside the allowlist / the dev path in production).

## References

Spec: `docs/superpowers/specs/2026-09-15-sumai-log-design.md`
Spec of vendor news fetching: `docs/superpowers/specs/2026-09-16-vendor-news-design.md`
