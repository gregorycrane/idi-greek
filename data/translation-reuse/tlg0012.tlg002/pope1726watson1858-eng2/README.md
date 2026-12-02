# Reuse of Pope's Odyssey

This dataset contains Passim matches between the English verse translation of
the *Odyssey* associated with Alexander Pope and books in Harvard's
Institutional Books 1.0 collection.

The CTS source is:

`urn:cts:greekLit:tlg0012.tlg002.pope1726watson1858-eng2`

## Understanding the Passim TSV

Each row is one aligned reuse span:

- `id` identifies one Pope query document (`pope_od_01` through
  `pope_od_24`).
- `begin` and `end` are character offsets in that query document.
- `query_passage` is the exact Pope-side substring at those offsets.
- `id2` identifies the quoting HathiTrust volume.
- `begin2` and `end2` are offsets in that volume's OCR stream.
- `book_passage` is the matched OCR string. It need not literally equal the
  Pope string because Passim normalizes and fuzzily aligns text.
- `matches` is retained as `passimMatches`; we do not reinterpret its exact
  scoring semantics.
- `title_src2`, `author_src2`, `date1_src2`, and `language_gen2` describe the
  quoting volume.
- `pages` is empty in this export, so the derived data links to a HathiTrust
  volume but cannot yet link to a page sequence.

The rows overlap enough to reconstruct all 24 query documents without gaps or
conflicting characters. The importer token-aligns each reconstructed document
to the lineated CTS XML. It then assigns a CTS line range to each reuse span.

## Derived browser format

Each `docs/data/.../books/NN.json` file contains:

- `queryText`: the reconstructed Pope text, stored once per book;
- `alignment`: audit statistics for the CTS token alignment;
- `matches`: reuse records with Pope offsets, a CTS range, target metadata,
  target OCR offsets, and the actual matched OCR string.

The manifest stores `quotationLineCounts` for every book. These compact arrays
drive a whole-work translation flicker chart without forcing the browser to
download all 24 detailed book files. Counts exclude records flagged as likely
whole-book reuse.

The source substring should be obtained with
`queryText.slice(match.source.begin, match.source.end)`. This avoids repeating
the same overlapping Pope text thousands of times.

One input row repeats its `query_passage` while retaining offsets for a single
copy. It is marked `flags.queryPassageLengthMismatch`; the reconstructed
`queryText` slice is authoritative, while the unchanged anomalous row remains
available in the compressed raw TSV.

Records covering at least half of a Pope book are marked
`flags.wholeBookReuseCandidate`. They remain in the data for auditability but
should be excluded by default when a viewer promises quotations rather than
editions or large-scale reproductions.

## Regenerate

From the repository root:

```sh
python3 scripts/import_translation_reuse.py \
  --matches /path/to/matches_popefull.tsv \
  --xml /path/to/tlg0012.tlg002.pope1726watson1858-eng2.xml \
  --source-root data/translation-reuse/tlg0012.tlg002/pope1726watson1858-eng2 \
  --public-root docs/data/translation-reuse/tlg0012.tlg002/pope1726watson1858-eng2 \
  --copy-raw
```
