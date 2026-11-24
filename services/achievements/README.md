# Achievements

The singular `/achievement` command is still paused: its `environments` array is
empty, both singular/plural disabled names remain configured, and direct command
execution checks the shared pause before inspecting options or loading services.
There is no registration, bot restart, or automatic activation in this change.

## Modules

- `presentation.js`: pure collection, catalogue, detail, picker, confirmation,
  and announcement payloads. Five entries per viewer page; 25 per admin picker.
- `runtime.js`: private replies, message/user-scoped collectors, expiry,
  authorization, and dispatch. Its internal `execute(interaction, dependencies)`
  accepts an injected store, environment, logger, and download fetcher for tests.
  Production callers enter through the guarded command module.
- `store.js`: lazy Sequelize model construction, ownership dates, and mutations.
  Achievement writes share a per-connection queue across store instances. Wallet
  credits/removals continue through the existing wallet service and its queue.
- `csv.js`: bounded attachment download, CSV parsing, and input validation.

## Browsing

`/achievement view [user]` defaults to the invoking member's collection.
Collection contains earned achievements; Catalogue includes visible unearned
achievements. All/Earned/Locked filters apply within the selected view. Selecting
an entry opens its details; Back returns to the previous page and filter.

Only the owner of an earned secret or the configured bot admin sees its details.
Admins may also inspect unearned secrets. Other members' secret entries are
omitted before pagination, totals, and pickers. Visibility is recomputed on every
interaction. No criteria, task counters, tracking, or unlock automation are added.
The sample achievement preview and Winter achievement system remain separate.

Details use an existing HTTP(S) thumbnail or the supplied local lock/unlock icon.
Descriptions too long for an embed include a full UTF-8 text attachment. Text is
escaped, mentions are suppressed, and absent descriptions/dates have fallbacks.

## Administration and compatibility

Create/delete/award/remove/upload retain the configured bot-admin owner guard.
Management permits the existing environment channels plus the exact guild's
standing bot-tests channel. Mutation clicks recheck authorization and records.
All replies are private except the existing public successful-award announcement,
which continues to identify secret awards as before.

Selection/view sessions expire after 60 seconds. Selecting an admin action starts
a 30-second confirmation period. Confirm is green on the left, Cancel red on the
right; existing action IDs remain intact. Collectors bind to the returned reply
message and user. Failed acknowledgements never advance state or write data.
Completed/cancelled/expired screens remove their controls. In-flight confirmations
cannot execute twice within a session; the wallet also rejects duplicate awards.

Normal/secret awards remain 10/20 Bank, capped through the existing atomic wallet
operation. Existing balances over 100 remain intact. Removal does not debit Bank.
Deleting an achievement retains historical deletion semantics; this refactor does
not rewrite old ownership rows or repair existing data. IDs, dates, and schema are
unchanged. A failed public announcement reports that the award already committed.

CSV headers are `name,description,secret` in any order, with surrounding whitespace
trimmed. Secret must be true/false (case insensitive); name is 1–255 characters;
description must be nonempty. Downloads use HTTPS Discord attachment hosts, reject
redirects, and enforce 1 MiB, 10 seconds, and 500 rows. Validate the entire batch
before inserting; errors identify logical CSV row numbers (header = row 1).
Imports commit in a single transaction and skip duplicate trimmed names using the
existing database name equality. No new uniqueness index or dependency is added.

## Offline verification

Run with `NODE_ENV=test`:

```text
node --test --test-concurrency=1 tests/achievements.test.js tests/achievements-store.test.js tests/confirmation-controls.test.js tests/bot-admin.test.js tests/command-channels.test.js
node --test --test-name-pattern="paused commands|stale paused|startup cleanup" tests/disabled-commands.test.js
node scripts/achievement-layout-preview.js
```

New storage tests use isolated in-memory SQLite models, including the actual
wallet service. Runtime tests inject storage and Discord interactions. The preview
script uses sample data and writes JSON plus an approximate Discord-style PNG/SVG
to `artifacts/achievements-refresh/`. It does not read a database or send messages.
Live Discord visual acceptance remains a later activation check.
