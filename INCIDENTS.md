# Incidents

## Incident log

### 1. Late-night leads missing from the daily summary
- **How it was found**: Reported that leads submitted between 00:00 and 05:30 IST were missing from the daily 9:00 AM IST email digest in production (AWS Lambda).
- **Cause**: `digestWindow` in `server/lib/digest.js` constructed `start` as `new Date(\`\${ymd}T00:00:00\`)` without a timezone offset, while `end` included `+05:30`. On a developer laptop in IST, `T00:00:00` parsed as IST midnight; on AWS Lambda (default `UTC`), it parsed as `00:00:00Z` (`05:30:00+05:30`), skipping the first 5.5 hours of the IST day.
- **Fix**: Added `+05:30` to `start` (later consolidated into `istMidnight` in `server/lib/digest.js`).
- **Test**: `test/digest.test.js` sets `process.env.TZ = 'UTC'` and verifies a lead at `00:30+05:30` yesterday is included while a lead at `23:59+05:30` the day before is excluded.

### 2. "Leads today" counter drops to zero
- **How it was found**: Dashboard `Leads today` count reset to 0 unexpectedly and differed between requests in production.
- **Cause**: `leadsToday` and `counterDay` were stored in process memory in `server/app.js` and compared against `clock().toDateString()` (local timezone). Each Lambda copy had its own counter, which was lost when a copy shut down.
- **Fix**: Removed the in-memory counter from `server/app.js`, added `istMidnight(now)` in `server/lib/digest.js` (independent of server timezone), and updated `GET /api/stats` to query `SELECT COUNT(*) AS count FROM leads WHERE created_at >= ?`.
- **Test**: `test/stats.test.js` (with `process.env.TZ = 'UTC'`) tests two app instances sharing one DB (`POST /api/leads` on A, `GET /api/stats` on B returns `1`) and verifies yesterday's IST leads are excluded.

### 3. Slow leads list (`GET /api/leads`)
- **How it was found**: Admin requests to `GET /api/leads` took several seconds against the hosted SQLite database (~10 ms per query round trip).
- **Cause**: `GET /api/leads` in `server/app.js` ran N+1 queries inside `leads.map(...)` to look up `owner_name` and `notes_count` per lead.
  - **Query count before**: `4` queries for 1 lead, `78` queries for 50 leads (in `test/leads.test.js`; ~670 queries for the 400-lead seed dataset).
  - **Query count after**: `2` queries for 1 lead, `2` queries for 50 leads (1 auth query + 1 `SELECT` with `LEFT JOIN`).
- **Fix**: Replaced the per-lead queries in `server/app.js` with a single query using `LEFT JOIN users` and a grouped `LEFT JOIN` subquery on `notes(lead_id)`. Added `server/migrations/004_notes_lead_index.sql` to index `notes(lead_id)`.
- **Test**: `test/leads.test.js` wraps `get`/`all`/`run` on prepared statements and asserts the query count for `GET /api/leads` is identical for 1 lead and 50 leads.

### 4. Manager sees another team's leads (and members can open colleagues' leads)
- **How it was found**: An accounts manager could view and comment on sales leads, and users could access out-of-scope leads by ID.
- **Cause**: `leadScope` in `server/lib/access.js` returned `1 = 1` for both `admin` and `manager`. Additionally, `GET /api/leads/:id` and `POST /api/leads/:id/notes` in `server/app.js` did not apply `leadScope` at all.
- **Fix**: Updated `leadScope` in `server/lib/access.js` so `admin` sees all (`1 = 1`) and `manager` is restricted to `leads.team = ?`. Applied `leadScope(req.user)` to both `GET /api/leads/:id` and `POST /api/leads/:id/notes`, returning `404` when out of scope.
- **Test**: `test/access.test.js` verifies an accounts manager cannot list, open (`404`), or add a note (`404`) to a sales lead, a member cannot open or add a note to a colleague's lead by ID (`404`), and an admin still sees everything.

### 5. Notes appear empty after migration and seeding
- **How it was found**: Existing notes and freshly seeded notes showed blank text when opening a lead.
- **Cause**: `server/migrations/003_notes_content.sql` ran `UPDATE notes SET content = body WHERE content IS NOT NULL;`, which updated zero rows because the newly added `content` column was `NULL` everywhere. `server/seed.js` also inserted only `body`, leaving `content` as `NULL`.
- **Fix**: Added `server/migrations/005_backfill_notes_content.sql` (`UPDATE notes SET content = body WHERE content IS NULL;`) without editing `003_notes_content.sql`, and updated `server/seed.js` to write both `body` and `content`.
- **Test**: `test/migrations.test.js` migrates a temp directory with only `001` and `002`, inserts a note with `body`, runs the remaining migrations, and asserts `content === body`.

### 6. Duplicate leads and thank-you emails on repeat submissions
- **How it was found**: Mobile users tapping Send multiple times on slow connections created duplicate lead rows and duplicate thank-you emails.
- **Cause**: `POST /api/leads` in `server/app.js` sent the email before saving and ignored `submission_id` uniqueness. `web/src/EnquiryForm.jsx` also left the Send button enabled while submitting.
- **Fix**:
  - Added `server/migrations/006_unique_submission.sql` to clear `submission_id` to `NULL` on later duplicate rows (keeping existing rows) and create a unique index `idx_leads_submission_id` on `leads(submission_id)`.
  - Updated `POST /api/leads` to normalize empty `submission_id` to `NULL`, insert with `ON CONFLICT(submission_id) DO NOTHING`, return `200` with the existing `id` without sending another email on conflict, and send the email after saving (logging errors and still returning `201` if sending fails).
  - Updated `web/src/EnquiryForm.jsx` to disable the Send button while a submission is in flight.
- **Test**: `test/submissions.test.js` tests concurrent `POST /api/leads` requests with the same `submission_id` (1 lead, 1 email, `200` + `201` with the same `id`), empty `submission_id` treated as `NULL`, and email failure after save still returning `201`. `test/migrations.test.js` tests `006_unique_submission.sql` on a database with pre-existing duplicates.

## Where AI helped
- Used Antigravity (Gemini) step-by-step per `docs/IMPLEMENTATION_PLAN.md` to verify each root cause in code, write failing `node:test` reproductions before each fix, implement minimal targeted fixes and SQL migrations, and run the test suite after each change.
- All code, migrations, and test outputs were reviewed and verified locally via `npm test` and `npm run migrate`.

## Noticed, not fixed
- `x-user-id` can be faked, since there is no real login.
- `/api/internal/digest` is open to anyone and returns lead names and emails.
- Existing duplicate leads are left in place.
- A form that sends no `submission_id` is not protected from duplicates.
- A failed thank-you email is not retried.
