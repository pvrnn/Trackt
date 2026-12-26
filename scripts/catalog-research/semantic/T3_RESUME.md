# Resume Trackt semantic enrichment in T3 Code

You are the orchestrator. Resume the existing run now. Use a stronger model for coordination and review, and delegate independent batches to the configured Mistral Flash workers with web access. The goal is to enrich all six media types for recommendations. Keep the process simple.

## Find the live state

Use the original WSL Ubuntu checkout at `/home/paulv/src/Trackt` for every worker. The seeds and working files are Git-ignored or untracked. A fresh worktree will lack them. Use Node 22.22+ and run from the repo root.

```bash
P=scripts/catalog-research/semantic
D=apps/catalog/seed/enrichment/semantic
node "$P/status.mjs"
node "$P/validate.mjs" --allow-partial
```

At handoff, 13,229 of 108,292 UUIDs had saved results, all movies. Movie batches 0001–0032 were full, 0033–0101 partial, 0102–0107 untouched. Other types were untouched. No semantic changes had been applied to seeds. Trust the current manifest and validated results over these numbers. The 120-item checkpoint and pilot backup are historical. Never rebuild batches, reset results, or rerun the provider pass.

## Dispatch and resume

- Check for other active writers before claiming a batch. Keep one writer per batch, start with six parallel workers and increase if rate limits and quality allow. Refill free slots automatically. Finish partial movies first, then remaining movies, series, anime, manga, webtoons and games.
- Each batch has up to 300 works. Give workers up to 40 remaining works per session, then reassign the same batch until complete. Pass the worker brief below, the batch name, the repo path and both P and D paths explicitly to every child.
- Some files in D/tmp are unsubmitted drafts. Match by UUID and batch, ignore already saved IDs, and review outstanding drafts before reuse. Never bulk-append them. Use fresh temp filenames.
- Sample existing and new work early, especially entries without sources, ambiguous titles, season numbers, pacing and spoilers. Schema validation alone cannot verify meaning. Isolate uncertain cases and continue other batches. Keep existing copy conflicts separate from missing work.

## Worker brief

Work only on your assigned batch. Read D/WORKER_RULES.md and the relevant sections of P/AGENT_PROMPT.md. Use D/vocabulary.json (v14 at handoff). From the repository root, set P and D as above and B to your batch name.

1. Run `node "$P/next-works.mjs" "$B" 10`. Process each returned work individually, in order.
2. Verify identity, version, year and season. Use your own understanding of the work. For unfamiliar works or uncertain details, search the web using original titles, Wikipedia, reviews, interviews and specialist sites. Read actual pages and record only URLs you opened. Never invent sources or generate annotations using rules, genre mappings or keyword scripts.
3. Assess all five fields. Use tags for central themes, moods for the emotional experience, settings for time and place, universeTypes for the world's rules and pacing for narrative or gameplay rhythm. Use canonical English values. Pacing is one string, the rest are arrays. Avoid spoilers. Preserve valid values. Leave uncertain fields unchanged.
4. Save each result immediately as one JSON object in a unique D/tmp file. Example structure for an unchanged work:

```json
{
  "id": "<uuid>",
  "status": "ok",
  "metadata": {},
  "sources": [],
  "note": "Existing values fit the work."
}
```

Include only changed fields with their complete final values. Use review or blocked with empty metadata and a brief note when needed. Run `node "$P/append-result.mjs" "$B" --file "$FILE"` with FILE set to that temporary path. Correct invalid entries before moving on. Wait for the append before requesting more works. Report the batch, count, next pending UUID and any issues. Never edit seeds or other workers' files.

## Finish

Continue automatically. For corrections use fix-result.mjs. Once all UUIDs are accounted for, run full validation, use sample.mjs for fresh independent reviews and aggregate them with qa.mjs into D/reports/qa-final.json. Archive old pilot QA separately. Run merge.mjs in dry-run mode first. Only the orchestrator may back up and apply the seed merge after all existing validation and QA checks pass. Never bypass a failed check. Verify the resulting coverage and unchanged IDs. Leave the database, recommendation engine and unrelated code alone.

Report saved, reviewed, applied and remaining counts separately. If interrupted, give the next batch and exact resume command.
