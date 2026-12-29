# Save recovery

Open **Load game → This browser** to find the current autosave and two earlier snapshots, Backup 1 (newest backup) and Backup 2. These slots are shared across campaigns in this browser. Saving again on the same turn and seed refreshes the current save without rotating the backups. History is best effort when storage is limited. Export important positions to JSON before clearing site data.

Failed turn processing restores the state and selection from immediately before the turn, including orders and the random generator. A failed load leaves the active game intact. Manual saves and current-game export are blocked while resolving a turn.

## Compatibility and rollout

The game still exports plain v1 JSON. Unversioned JSON must pass v1 checks. Unknown versions are rejected. Keep a copy of browser exports and the server saves directory before upgrading. Deploy the client files together and reload open tabs. Older clients cannot read the new local storage records directly. Use JSON export for a downgrade.

Local slots now contain a MOO1 header with preview metadata, a newline and the JSON payload in one storage key. The reader also accepts the original raw JSON and rebuilds its preview, using the old metadata only for the timestamp. Each successful write replaces that slot in place.

The server API is unchanged. Each new server write atomically replaces one .slot file containing a UTF-8 JSON header line followed by the original bytes. Include .slot files in backups. The server can still read the original .json and .save pairs. When both exist the .slot wins. Legacy pairs remain on disk until deletion, so rolling back the server alone can expose stale saves. Export current saves first. Explicit slot deletion removes both formats.

## Verification

Run from the checkout root with Node 22 and Python 3.

```sh
node tools/check.js
node tools/rules-test.js
node --test tools/controller.test.js
python3 tools/save-server-test.py
node tools/balance/roundtrip.js
```

With the Playwright and Chromium paths configured in tools/qa/lib.js, run `node tools/qa/saves.js` for the login and save screen checks.
