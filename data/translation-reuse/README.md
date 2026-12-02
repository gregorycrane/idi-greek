# Translation reuse data

This directory preserves source material used to detect reuse of specific
translations. Translation reuse is kept separate from reuse of the Greek or
Latin source text because its query text, CTS edition, language, and reuse
statistics are distinct.

## Layout

```text
data/translation-reuse/
  tlg0012.tlg002/
    pope1726watson1858-eng2/
      README.md
      raw/
        matches_popefull.tsv.gz
        tlg0012.tlg002.pope1726watson1858-eng2.xml

docs/data/translation-reuse/
  tlg0012.tlg002/
    pope1726watson1858-eng2/
      manifest.json
      books/01.json ... books/24.json
```

The `data` tree is archival input. The `docs/data` tree is derived,
browser-readable data published by GitHub Pages.

`docs/data/translation-reuse/index.json` is the discovery registry a viewer
should load to find translations available for each CTS work.

Run `scripts/import_translation_reuse.py` to regenerate the public files.
