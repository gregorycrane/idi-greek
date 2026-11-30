(function (root) {
  "use strict";

  const SOURCE_RUN_MAX_GAP = 4;

  function sourceSequence(note) {
    const match = String(note.url || "").match(/[?&]seq=(\d+)/u);
    return match ? Number(match[1]) : null;
  }

  function intervalCoverage(spans) {
    const ordered = spans
      .map(([start, stop]) => [Math.min(start, stop), Math.max(start, stop)])
      .sort((left, right) => left[0] - right[0] || left[1] - right[1]);
    let coverage = 0;
    let current = null;
    ordered.forEach(([start, stop]) => {
      if (!current || start > current[1] + 1) {
        if (current) coverage += current[1] - current[0] + 1;
        current = [start, stop];
      } else {
        current[1] = Math.max(current[1], stop);
      }
    });
    if (current) coverage += current[1] - current[0] + 1;
    return coverage;
  }

  // Track notes are ordered by position in the classical source text, not by
  // page in the quoting volume. For edition/anthology title links, find the
  // strongest near-consecutive run of source pages and open its first page.
  // Small gaps accommodate scans with blank/interstitial leaves between
  // numbered text pages (for example 17, 18, 21, 22, 25, 26...). This
  // avoids landing on an isolated commentary or index citation merely because
  // it quotes an earlier passage of the source work.
  function representativeSourceNote(track) {
    const notes = Array.isArray(track && track.notes) ? track.notes : [];
    if (!notes.length) return null;

    const pages = new Map();
    notes.forEach((note, index) => {
      const sequence = sourceSequence(note);
      if (sequence === null) return;
      if (!pages.has(sequence)) pages.set(sequence, { sequence, notes: [], spans: [], firstIndex: index });
      const page = pages.get(sequence);
      page.notes.push({ note, index });
      page.spans.push([Number(note.start) || 0, Number(note.stop) || Number(note.start) || 0]);
      page.firstIndex = Math.min(page.firstIndex, index);
    });
    if (!pages.size) return notes[0];

    const orderedPages = [...pages.values()]
      .map((page) => ({ ...page, coverage: intervalCoverage(page.spans) }))
      .sort((left, right) => left.sequence - right.sequence);
    const runs = [];
    orderedPages.forEach((page) => {
      const run = runs[runs.length - 1];
      if (run && page.sequence <= run.pages[run.pages.length - 1].sequence + SOURCE_RUN_MAX_GAP) {
        run.pages.push(page);
        run.coverage += page.coverage;
      } else {
        runs.push({ pages: [page], coverage: page.coverage });
      }
    });
    runs.sort((left, right) =>
      right.coverage - left.coverage
      || right.pages.length - left.pages.length
      || left.pages[0].firstIndex - right.pages[0].firstIndex
    );

    const firstPage = runs[0].pages[0];
    return firstPage.notes.sort((left, right) => {
      const leftLength = Math.max(1, Number(left.note.stop) - Number(left.note.start) + 1);
      const rightLength = Math.max(1, Number(right.note.stop) - Number(right.note.start) + 1);
      return rightLength - leftLength || left.index - right.index;
    })[0].note;
  }

  root.PerseusSourceLinks = { representativeSourceNote };
}(typeof window !== "undefined" ? window : globalThis));
