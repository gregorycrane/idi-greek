(function () {
  "use strict";

  // One viewer for every work in the reuse corpus. Citation structures supply
  // sections by default; canonical Perseus cards take precedence when present.

  const config = window.universalViewerConfig;
  const BASE_URN = config.baseUrn;
  const AUTHOR_ID = config.authorId;
  const WORK_ID = config.workId;
  const SOURCE_LANGUAGE = config.sourceLanguage || "grc";
  const SOURCE_LANGUAGE_NAME = config.sourceLanguageName || "Greek";
  const PAGE_SIZE = 30;
  // Keep these thresholds together so partial-edition detection is explicit
  // and can be tuned as the corpus grows.
  const EDITION_HEURISTICS = Object.freeze({
    wholeWorkCoverage: 0.6,
    wholeWorkStart: 0.05,
    wholeWorkEnd: 0.95,
    densePartialCoverage: 0.1,
    densePartialNotes: 250,
    pageBlockCoverage: 0.05,
    pageBlockNotes: 50,
    pageBlockMedianCharacters: 500
  });
  const ANTHOLOGY_HEURISTICS = Object.freeze({
    mergeGapCharacters: 500,
    minimumCharacters: 250,
    minimumUnits: 6
  });
  const languageNames = window.PERSEUS_LANGUAGE_NAMES || {};
  const bookLanguageOverrides = window.PERSEUS_BOOK_LANGUAGE_OVERRIDES || {};

  const tracks = config.trackVariables.flatMap((name) => window[name] || []);
  const topUnits = structure[0].notes || [];

  function flattenUnits(nodes, ancestors = []) {
    return nodes.flatMap((node) => {
      const children = node.children || [];
      return children.length
        ? flattenUnits(children, [...ancestors, node])
        : [{ ...node, ancestors }];
    });
  }

  function collectHierarchy(nodes, ancestors = [], depth = 0, levels = []) {
    if (!levels[depth]) levels[depth] = [];
    nodes.forEach((node) => {
      levels[depth].push({ ...node, ancestors, depth });
      if ((node.children || []).length) collectHierarchy(node.children, [...ancestors, node], depth + 1, levels);
    });
    return levels;
  }

  const lines = flattenUnits(topUnits);
  const hierarchyLevels = collectHierarchy(topUnits);
  const averageUnitSize = lines.length
    ? lines.reduce((sum, line) => sum + line.stop - line.start + 1, 0) / lines.length
    : sequence.data.length;
  const hasNestedStructure = topUnits.some((unit) => (unit.children || []).length);
  const hasCards = Array.isArray(window.cardChunks) && window.cardChunks.length > 0;
  const hasProseHierarchy = !hasCards && hierarchyLevels.length > 1;
  const hierarchyTerms = hierarchyLevels.map((level, index) => {
    if (hierarchyLevels.length === 2 && index === 0 && config.parentTerm) return config.parentTerm;
    if (index === hierarchyLevels.length - 1 && config.chunkTerm) return config.chunkTerm;
    if (index === 0) return String(structure[0].name || structure[0].id || "division").replace(/s$/u, "");
    if (index === hierarchyLevels.length - 1) return "section";
    if (index === 1) return "chapter";
    return `level ${index + 1}`;
  });
  let selectedChunkLevel = hasProseHierarchy ? hierarchyLevels.length - 1 : null;
  let CHUNK_TERM = config.chunkTerm || (hasCards ? "card" : (hasNestedStructure && averageUnitSize >= 180 ? "section" : "passage"));
  let PARENT_TERM = config.parentTerm || (hasCards && hasNestedStructure ? "book" : "division");
  if (hasProseHierarchy) {
    CHUNK_TERM = hierarchyTerms[selectedChunkLevel];
    PARENT_TERM = selectedChunkLevel > 0 ? hierarchyTerms[selectedChunkLevel - 1] : "work";
  }
  const UNIT_TERM = config.unitTerm || (averageUnitSize < 180 ? "line" : "section");

  function makeChunk(selectedLines, label, parent = null, card = null) {
    if (!selectedLines.length) return null;
    return {
      id: String(selectedLines[0].id),
      label: String(label),
      card: String(card || label),
      parent,
      start: selectedLines[0].start,
      stop: selectedLines[selectedLines.length - 1].stop,
      lines: selectedLines
    };
  }

  function cardBasedChunks() {
    return window.cardChunks.map(([cardId, firstId, lastId]) => {
      if (hasNestedStructure && topUnits.some((unit) => String(unit.id) === String(cardId))) {
        const selected = lines.filter((line) => {
          const parent = line.ancestors[0];
          const value = Number(line.name);
          return parent && String(parent.id) === String(cardId)
            && value >= Number(firstId) && value <= Number(lastId);
        });
        return makeChunk(selected, `${cardId}.${firstId}`, String(cardId), String(firstId));
      }
      const first = lines.findIndex((line) => String(line.id) === String(firstId));
      const last = lines.findIndex((line) => String(line.id) === String(lastId));
      return makeChunk(lines.slice(first, last + 1), String(cardId), null, String(cardId));
    }).filter(Boolean);
  }

  function citationBasedChunks() {
    if (averageUnitSize >= 180 && lines.length <= 1200) {
      return lines.map((line) => makeChunk([line], line.id, line.ancestors[0] ? String(line.ancestors[0].id) : null));
    }
    const chunks = [];
    let selected = [];
    let size = 0;
    let parent = null;
    const flush = () => {
      if (!selected.length) return;
      const first = selected[0];
      const last = selected[selected.length - 1];
      chunks.push(makeChunk(selected, first.id === last.id ? first.id : `${first.id}–${last.id}`, parent));
      selected = [];
      size = 0;
    };
    lines.forEach((line) => {
      const nextParent = line.ancestors[0] ? String(line.ancestors[0].id) : null;
      const unitSize = line.stop - line.start + 1;
      if (selected.length && (size + unitSize > 1400 || selected.length >= 48 || nextParent !== parent)) flush();
      if (!selected.length) parent = nextParent;
      selected.push(line);
      size += unitSize;
    });
    flush();
    return chunks;
  }

  function hierarchyBasedChunks(level) {
    return hierarchyLevels[level].map((node) => {
      const selected = lines.filter((line) => line.start >= node.start && line.stop <= node.stop);
      const parent = node.ancestors.length ? String(node.ancestors[node.ancestors.length - 1].id) : null;
      return makeChunk(selected, node.id, parent);
    }).filter(Boolean);
  }

  function chunksForCurrentLevel() {
    if (hasCards) return cardBasedChunks();
    if (hasProseHierarchy) return hierarchyBasedChunks(selectedChunkLevel);
    return citationBasedChunks();
  }

  let cardChunks = chunksForCurrentLevel();

  function setChunkLevel(level, passage) {
    if (!hasProseHierarchy || !hierarchyLevels[level]) return;
    selectedChunkLevel = level;
    CHUNK_TERM = hierarchyTerms[level];
    PARENT_TERM = level > 0 ? hierarchyTerms[level - 1] : "work";
    cardChunks = chunksForCurrentLevel();
    const nextChunk = passage ? chunkIndexForPassage(passage) : -1;
    state.chunk = nextChunk >= 0 ? nextChunk : 0;
    if (elements.chunkLevel) elements.chunkLevel.value = String(level);
    populateChunkControls();
  }
  const sourceTokens = [...sequence.data.matchAll(/\S+/gu)].map((match) => ({
    text: match[0],
    start: match.index,
    stop: match.index + match[0].length - 1
  }));
  const sourceToken = SOURCE_LANGUAGE === "lat"
    ? /[A-Za-z\u00c0-\u024f\u1e00-\u1eff]/u
    : /[\u0370-\u03ff\u1f00-\u1fff]/u;
  const sourceTokenPrefix = new Uint32Array(sourceTokens.length + 1);
  sourceTokens.forEach((token, index) => {
    sourceTokenPrefix[index + 1] = sourceTokenPrefix[index] + Number(sourceToken.test(token.text));
  });
  const noteSourceWordCounts = new WeakMap();
  const phraseCache = new Map();
  const state = {
    chunk: 0, citation: null, language: "all", source: "quotations", query: "",
    sort: "text", word: null, phrase: null,
    phraseScope: hasProseHierarchy ? `level-${hierarchyLevels.length - 1}` : "chunk",
    phraseLength: 5, limit: PAGE_SIZE,
    editionListLimit: 15, anthologyListLimit: 15,
    commentaryListLimit: 15, lexiconListLimit: 15
  };

  const elements = {
    bookFilter: document.querySelector("#book-filter"),
    chunkLevel: document.querySelector("#chunk-level"),
    chunkKind: document.querySelector("#chunk-kind"),
    chunkSelect: document.querySelector("#chunk-select"),
    chunkSummary: document.querySelector("#chunk-summary"),
    chunkTitle: document.querySelector("#chunk-title"),
    clearWord: document.querySelector("#clear-word"),
    copyCitation: document.querySelector("#copy-citation"),
    greekText: document.querySelector("#greek-text"),
    hierarchyNavigation: document.querySelector("#hierarchy-navigation"),
    languageFilter: document.querySelector("#language-filter"),
    levelPicker: document.querySelector("#level-picker"),
    nextChunk: document.querySelector("#next-chunk"),
    anthologyCount: document.querySelector("#anthology-count"),
    anthologySourceBrowser: document.querySelector("#anthology-source-browser"),
    anthologySourceList: document.querySelector("#anthology-source-list"),
    anthologySourceMore: document.querySelector("#anthology-source-more"),
    anthologySourceToggle: document.querySelector("#anthology-source-toggle"),
    commentaryCount: document.querySelector("#commentary-count"),
    commentarySourceBrowser: document.querySelector("#commentary-source-browser"),
    commentarySourceList: document.querySelector("#commentary-source-list"),
    commentarySourceMore: document.querySelector("#commentary-source-more"),
    commentarySourceToggle: document.querySelector("#commentary-source-toggle"),
    editionCount: document.querySelector("#edition-count"),
    editionSourceBrowser: document.querySelector("#edition-source-browser"),
    editionSourceList: document.querySelector("#edition-source-list"),
    editionSourceMore: document.querySelector("#edition-source-more"),
    editionSourceToggle: document.querySelector("#edition-source-toggle"),
    lexiconCount: document.querySelector("#lexicon-count"),
    lexiconSourceBrowser: document.querySelector("#lexicon-source-browser"),
    lexiconSourceList: document.querySelector("#lexicon-source-list"),
    lexiconSourceMore: document.querySelector("#lexicon-source-more"),
    lexiconSourceToggle: document.querySelector("#lexicon-source-toggle"),
    overviewCharts: [...document.querySelectorAll(".reuse-overview")],
    overviewLanguage: document.querySelector("#overview-language"),
    overviewSelection: document.querySelector("#overview-selection"),
    quotationCount: document.querySelector("#quotation-count"),
    phraseList: document.querySelector("#phrase-list"),
    phraseLength: document.querySelector("#phrase-length"),
    phraseScope: document.querySelector("#phrase-scope"),
    phraseStatus: document.querySelector("#phrase-status"),
    previousChunk: document.querySelector("#previous-chunk"),
    quotationSort: document.querySelector("#quotation-sort"),
    reuseList: document.querySelector("#reuse-list"),
    sceneCount: document.querySelector("#scene-count"),
    selectionLabel: document.querySelector("#selection-label"),
    selectedWord: document.querySelector("#selected-word"),
    showMore: document.querySelector("#show-more"),
    sourceFilter: document.querySelector("#source-filter"),
    totalReuseCount: document.querySelector("#total-reuse-count"),
    visibleReuseCount: document.querySelector("#visible-reuse-count"),
    wordSelection: document.querySelector("#word-selection")
  };

  function chunkLines(chunk) {
    return chunk.lines;
  }

  function chunkBounds(chunk) {
    return { start: chunk.start, stop: chunk.stop };
  }

  function overlaps(aStart, aStop, bStart, bStop) {
    return aStart <= bStop && aStop >= bStart;
  }

  function displayGreek(value) {
    return value.replace(/^\p{M}+/u, "").normalize("NFC");
  }

  function tokenDisplayBounds(start, stop) {
    let displayStart = Math.max(0, start);
    let displayStop = Math.min(sequence.data.length - 1, stop);
    while (displayStart > 0 && !/\s/u.test(sequence.data[displayStart - 1])) displayStart -= 1;
    while (displayStop + 1 < sequence.data.length && !/\s/u.test(sequence.data[displayStop + 1])) displayStop += 1;
    return { start: displayStart, stop: displayStop };
  }

  function titleCase(value) {
    return value.charAt(0).toUpperCase() + value.slice(1);
  }

  function publicLanguage(language) {
    return language;
  }

  function trackLanguage(track) {
    return publicLanguage(bookLanguageOverrides[String(track.id || "").toUpperCase()] || track.lang || "und");
  }

  function languageMatches(track) {
    return state.language === "all" || trackLanguage(track) === state.language;
  }

  function chunkIndexForPassage(passage) {
    const requested = String(passage);
    const lineIndex = lines.findIndex((line) => String(line.id) === requested)
      >= 0
      ? lines.findIndex((line) => String(line.id) === requested)
      : lines.findIndex((line) => String(line.id).startsWith(`${requested}.`));
    if (lineIndex < 0) return -1;
    return cardChunks.findIndex((chunk) => chunk.lines.includes(lines[lineIndex]));
  }

  function normalizedBibliography(value) {
    return String(value || "").normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase().replace(/[^a-z0-9]+/gu, " ").trim();
  }

  function anthologySelections(track) {
    const spans = track.notes
      .map((note) => ({ start: Math.max(0, note.start), stop: Math.min(sequence.data.length - 1, note.stop) }))
      .sort((a, b) => a.start - b.start || a.stop - b.stop);
    const merged = [];
    spans.forEach((span) => {
      const previous = merged[merged.length - 1];
      if (previous && span.start <= previous.stop + ANTHOLOGY_HEURISTICS.mergeGapCharacters) {
        previous.stop = Math.max(previous.stop, span.stop);
      } else {
        merged.push({ ...span });
      }
    });
    return merged.map((span) => {
      const selectedUnits = lines.filter((line) => {
        const overlapCharacters = Math.min(line.stop, span.stop) - Math.max(line.start, span.start) + 1;
        return overlapCharacters >= 3;
      });
      if (!selectedUnits.length) return null;
      return {
        start: selectedUnits[0].start,
        stop: selectedUnits[selectedUnits.length - 1].stop,
        first: selectedUnits[0].id,
        last: selectedUnits[selectedUnits.length - 1].id,
        units: selectedUnits.length
      };
    }).filter((selection) => selection
      && selection.stop - selection.start + 1 >= ANTHOLOGY_HEURISTICS.minimumCharacters
      && selection.units >= ANTHOLOGY_HEURISTICS.minimumUnits);
  }

  function classifyTrack(track) {
    const spans = track.notes
      .map((note) => [Math.max(0, note.start), Math.min(sequence.data.length - 1, note.stop)])
      .sort((a, b) => a[0] - b[0]);
    let covered = 0;
    let currentStart = null;
    let currentStop = null;
    spans.forEach(([start, stop]) => {
      if (currentStart === null) {
        currentStart = start;
        currentStop = stop;
      } else if (start <= currentStop + 1) {
        currentStop = Math.max(currentStop, stop);
      } else {
        covered += currentStop - currentStart + 1;
        currentStart = start;
        currentStop = stop;
      }
    });
    if (currentStart !== null) covered += currentStop - currentStart + 1;

    const coverage = covered / sequence.data.length;
    const first = spans.length ? spans[0][0] / sequence.data.length : 1;
    const last = spans.length ? spans.reduce((maximum, span) => Math.max(maximum, span[1]), 0) / sequence.data.length : 0;
    const lengths = spans.map(([start, stop]) => stop - start + 1).sort((a, b) => a - b);
    const medianCharacters = lengths.length ? lengths[Math.floor(lengths.length / 2)] : 0;
    const wholeWork = coverage >= EDITION_HEURISTICS.wholeWorkCoverage
      && first <= EDITION_HEURISTICS.wholeWorkStart
      && last >= EDITION_HEURISTICS.wholeWorkEnd;
    const densePartialEdition = coverage >= EDITION_HEURISTICS.densePartialCoverage
      && spans.length >= EDITION_HEURISTICS.densePartialNotes;
    const pageBlockEdition = coverage >= EDITION_HEURISTICS.pageBlockCoverage
      && spans.length >= EDITION_HEURISTICS.pageBlockNotes
      && medianCharacters >= EDITION_HEURISTICS.pageBlockMedianCharacters;
    const title = normalizedBibliography(track.name);
    const authorStem = normalizedBibliography(config.authorName).split(" ").filter(Boolean).pop()?.slice(0, 5);
    const workStem = normalizedBibliography(config.workTitle).split(" ").filter(Boolean).pop()?.slice(0, 5);
    const candidateWorkStems = [authorStem, workStem].filter((stem) => stem && stem.length >= 4);
    const namedWorkEdition = Boolean(authorStem && workStem && title.includes(authorStem) && title.includes(workStem));
    const explicitPart = /\b(book|books|liber|libri|rhapsod|volume|vol)\b/u.test(title);
    const anthologyTitle = /\b(greek reader|latin reader|classical reader|school reader|chrestomath|greek selections?|selections? from various greek|golden treasury of (ancient )?greek|greek anthology|anthology of (ancient )?greek)\b/u.test(title)
      || Boolean(workStem && title.includes(workStem) && /\b(selections?|selected passages?|extracts?)\b/u.test(title));
    const anthologyCandidateTitle = /\b(reader|reading book|chrestomath|treasury|selections?|selected passages?|extracts?)\b/u.test(title)
      && (/\b(greek|classical)\b/u.test(title) || candidateWorkStems.some((stem) => title.includes(stem)));
    const selections = anthologyTitle ? anthologySelections(track) : [];
    track.coverage = coverage;
    track.medianSpanCharacters = medianCharacters;
    track.anthologySelections = selections;
    if (namedWorkEdition) {
      track.kind = wholeWork && !explicitPart ? "edition" : "partial-edition";
      track.classificationReason = explicitPart ? "named part of the work" : "named edition of the work";
    } else if (anthologyTitle && selections.length) {
      track.kind = "anthology";
      track.classificationReason = "anthology title with substantial continuous selections";
    } else if (wholeWork) {
      track.kind = "edition";
      track.classificationReason = "whole-work coverage";
    } else if (densePartialEdition || pageBlockEdition) {
      track.kind = "partial-edition";
      track.classificationReason = densePartialEdition ? "dense partial-work coverage" : "page-sized alignment blocks";
    } else {
      track.kind = "quotation";
      track.classificationReason = "isolated reuse passages";
    }
    track.editionReason = track.kind === "edition" || track.kind === "partial-edition" ? track.classificationReason : null;
    track.isEdition = Boolean(track.editionReason);
    track.isAnthology = track.kind === "anthology";
    track.isAnthologyCandidate = anthologyCandidateTitle && !track.isEdition && !track.isAnthology;
  }

  tracks.forEach(classifyTrack);

  function ordinalRanks(values) {
    const order = values.map((value, index) => ({ value, index })).sort((left, right) => left.value - right.value);
    const ranks = new Array(values.length);
    order.forEach((item, rank) => { ranks[item.index] = rank; });
    return ranks;
  }

  function rankCorrelation(leftValues, rightValues) {
    if (leftValues.length < 3 || leftValues.length !== rightValues.length) return 0;
    const left = ordinalRanks(leftValues);
    const right = ordinalRanks(rightValues);
    const leftMean = left.reduce((sum, value) => sum + value, 0) / left.length;
    const rightMean = right.reduce((sum, value) => sum + value, 0) / right.length;
    let numerator = 0;
    let leftSquares = 0;
    let rightSquares = 0;
    left.forEach((value, index) => {
      const leftDelta = value - leftMean;
      const rightDelta = right[index] - rightMean;
      numerator += leftDelta * rightDelta;
      leftSquares += leftDelta * leftDelta;
      rightSquares += rightDelta * rightDelta;
    });
    return leftSquares && rightSquares ? numerator / Math.sqrt(leftSquares * rightSquares) : 0;
  }

  function classifyReusePattern(track) {
    const positions = track.notes.map((note) => (note.start + note.stop) / 2);
    const orderedPositions = [];
    const sourcePages = [];
    track.notes.forEach((note, index) => {
      const match = String(note.url || "").match(/[?&]seq=(\d+)/u);
      if (match) {
        orderedPositions.push(positions[index]);
        sourcePages.push(Number(match[1]));
      }
    });
    const positionBounds = positions.reduce((bounds, position) => ({
      min: Math.min(bounds.min, position),
      max: Math.max(bounds.max, position),
    }), { min: Infinity, max: -Infinity });
    const breadth = positions.length > 1 ? (positionBounds.max - positionBounds.min) / sequence.data.length : 0;
    const divisions = new Set(positions.map((position) => topUnits.findIndex((unit) => position >= unit.start && position <= unit.stop)).filter((index) => index >= 0));
    const pageOrderCorrelation = rankCorrelation(orderedPositions, sourcePages);
    const distinctPages = new Set(sourcePages).size;
    const commentaryDivisions = Math.min(6, Math.max(2, Math.ceil(topUnits.length * 0.25)));
    const lexiconDivisions = Math.min(8, Math.max(2, Math.ceil(topUnits.length * 0.33)));
    const normalizedTitle = normalizedBibliography(track.name);
    const lexiconTitle = /\b(lexic[a-z]*|dictionary|glossar[a-z]*|thesaur[a-z]*|worterbuch|vocabular[a-z]*|concordan[a-z]*|etymolog[a-z]*)\b/u.test(normalizedTitle);
    const commentaryNotes = track.notes.filter((note) => sourceWordsInNote(note) >= 3);
    const commentaryPositions = commentaryNotes.map((note) => (note.start + note.stop) / 2);
    const commentaryOrderedPositions = [];
    const commentarySourcePages = [];
    commentaryNotes.forEach((note, index) => {
      const match = String(note.url || "").match(/[?&]seq=(\d+)/u);
      if (match) {
        commentaryOrderedPositions.push(commentaryPositions[index]);
        commentarySourcePages.push(Number(match[1]));
      }
    });
    const commentaryBounds = commentaryPositions.reduce((bounds, position) => ({
      min: Math.min(bounds.min, position),
      max: Math.max(bounds.max, position)
    }), { min: Infinity, max: -Infinity });
    const commentaryBreadth = commentaryPositions.length > 1
      ? (commentaryBounds.max - commentaryBounds.min) / sequence.data.length
      : 0;
    const commentaryDivisionsFound = new Set(commentaryPositions
      .map((position) => topUnits.findIndex((unit) => position >= unit.start && position <= unit.stop))
      .filter((index) => index >= 0));
    const commentaryPageOrderCorrelation = rankCorrelation(commentaryOrderedPositions, commentarySourcePages);
    const commentaryResult = window.PerseusCommentaryClassifier.classifyCommentaryEvidence({
      title: normalizedTitle,
      matches: commentaryNotes.length,
      breadth: commentaryBreadth,
      divisions: commentaryDivisionsFound.size,
      minimumDivisions: commentaryDivisions,
      pages: new Set(commentarySourcePages).size,
      pageOrderCorrelation: commentaryPageOrderCorrelation,
      coverage: track.coverage,
      medianSpanCharacters: track.medianSpanCharacters
    });
    track.reuseBreadth = breadth;
    track.reuseDivisionCount = divisions.size;
    track.sourcePageCount = distinctPages;
    track.pageOrderCorrelation = pageOrderCorrelation;
    track.commentaryMatchCount = commentaryNotes.length;
    track.commentaryBreadth = commentaryBreadth;
    track.commentaryDivisionCount = commentaryDivisionsFound.size;
    track.commentarySourcePageCount = new Set(commentarySourcePages).size;
    track.commentaryPageOrderCorrelation = commentaryPageOrderCorrelation;
    track.commentaryReason = commentaryResult.reason;
    track.isCommentaryLike = commentaryResult.matches;
    track.isLexicon = lexiconTitle
      && track.notes.length >= 8
      && breadth >= 0.35
      && divisions.size >= lexiconDivisions;
  }

  tracks.forEach(classifyReusePattern);

  function sourceMatches(track) {
    if (state.source === "all") return true;
    if (state.source === "editions") return track.isEdition;
    if (state.source === "anthologies") return track.isAnthology;
    if (state.source === "commentaries") return track.isCommentaryLike;
    if (state.source === "lexica") return track.isLexicon;
    return track.kind === "quotation";
  }

  function publicationYear(track) {
    const match = String(track.date || "").match(/\b(\d{4})\b/);
    return match ? Number(match[1]) : null;
  }

  function defaultMatchOrder(a, b) {
    const lineDelta = a.note.start - b.note.start;
    return lineDelta || Number(a.track.date || 0) - Number(b.track.date || 0);
  }

  function sortFilteredMatches(matches) {
    if (state.sort === "text") return matches;
    const direction = state.sort === "oldest" ? 1 : -1;
    return matches.sort((a, b) => {
      const aYear = publicationYear(a.track);
      const bYear = publicationYear(b.track);
      if (aYear === null && bYear !== null) return 1;
      if (aYear !== null && bYear === null) return -1;
      if (aYear !== bYear) return direction * (aYear - bYear);
      return defaultMatchOrder(a, b) || a.track.name.localeCompare(b.track.name);
    });
  }

  function updateLanguageOptions(matches) {
    const counts = new Map();
    [...elements.languageFilter.options].forEach((option) => {
      if (option.value !== "all") counts.set(option.value, 0);
    });
    matches.forEach(({ track }) => {
      if (!sourceMatches(track)) return;
      const language = trackLanguage(track);
      counts.set(language, (counts.get(language) || 0) + 1);
    });
    const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
    [...elements.languageFilter.options].forEach((option) => {
      const count = option.value === "all" ? total : (counts.get(option.value) || 0);
      option.textContent = `${option.dataset.label} (${count.toLocaleString()})`;
      option.disabled = option.value !== "all" && count === 0;
    });
  }

  function scopeLabel() {
    if (state.source === "editions") return "edition sources";
    if (state.source === "anthologies") return "anthologies";
    if (state.source === "commentaries") return "commentary-like sources";
    if (state.source === "lexica") return "lexica and concordances";
    if (state.source === "all") return "all books";
    return "quotation sources";
  }

  function phraseScopeDetails() {
    const chunk = cardChunks[state.chunk];
    if (state.phraseScope === "work") {
      return { start: 0, stop: sequence.data.length - 1, label: "the complete work" };
    }
    const levelMatch = state.phraseScope.match(/^level-(\d+)$/u);
    if (levelMatch) {
      const level = hierarchyLevels[Number(levelMatch[1])] || [];
      const node = level.find((item) => overlaps(item.start, item.stop, chunk.start, chunk.start));
      if (node) {
        return {
          start: node.start,
          stop: node.stop,
          label: `${titleCase(hierarchyTerms[Number(levelMatch[1])])} ${node.id}`
        };
      }
    }
    if (state.phraseScope === "parent" && chunk.parent) {
      const parentLines = lines.filter((line) => line.ancestors.some((ancestor) => String(ancestor.id) === chunk.parent));
      if (parentLines.length) {
        return {
          start: parentLines[0].start,
          stop: parentLines[parentLines.length - 1].stop,
          label: `${titleCase(PARENT_TERM)} ${chunk.parent}`
        };
      }
    }
    return { start: chunk.start, stop: chunk.stop, label: `${titleCase(CHUNK_TERM)} ${chunk.label}` };
  }

  function lowerBound(items, value, key) {
    let low = 0;
    let high = items.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (items[middle][key] < value) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  function sourceWordsInNote(note) {
    if (noteSourceWordCounts.has(note)) return noteSourceWordCounts.get(note);
    const first = lowerBound(sourceTokens, note.start, "start");
    const afterLast = lowerBound(sourceTokens, note.stop + 1, "stop");
    const count = sourceTokenPrefix[afterLast] - sourceTokenPrefix[first];
    noteSourceWordCounts.set(note, count);
    return count;
  }

  function sensitivityMatches(note) {
    return sourceWordsInNote(note) >= state.phraseLength;
  }

  function rankedPhrases() {
    const scope = phraseScopeDetails();
    const cacheKey = [state.phraseScope, scope.start, scope.stop, state.source, state.language, state.phraseLength].join(":");
    if (phraseCache.has(cacheKey)) return phraseCache.get(cacheKey);

    const tokens = sourceTokens.filter((token) => token.start >= scope.start && token.stop <= scope.stop);
    const notes = [];
    tracks.forEach((track) => {
      if (!sourceMatches(track) || !languageMatches(track)) return;
      track.notes.forEach((note) => {
        if (sensitivityMatches(note) && overlaps(note.start, note.stop, scope.start, scope.stop)) notes.push({ track, note });
      });
    });
    if (tokens.length < state.phraseLength || !notes.length) {
      const result = { scope, phrases: [], passageCount: notes.length };
      phraseCache.set(cacheKey, result);
      return result;
    }

    const changes = new Int32Array(tokens.length + 1);
    notes.forEach(({ note }) => {
      const first = lowerBound(tokens, note.start, "start");
      const afterLast = lowerBound(tokens, note.stop + 1, "stop");
      if (first < afterLast) {
        changes[first] += 1;
        changes[afterLast] -= 1;
      }
    });
    const coverage = new Uint32Array(tokens.length);
    let running = 0;
    for (let index = 0; index < tokens.length; index += 1) {
      running += changes[index];
      coverage[index] = running;
    }

    const candidates = [];
    [state.phraseLength].forEach((length) => {
      const strongest = [];
      for (let start = 0; start + length <= tokens.length; start += 1) {
        if (!tokens.slice(start, start + length).every((token) => sourceToken.test(token.text))) continue;
        let support = Infinity;
        for (let offset = 0; offset < length; offset += 1) {
          support = Math.min(support, coverage[start + offset]);
        }
        if (!support) continue;
        strongest.push({ start, length, support });
        if (strongest.length > 96) {
          strongest.sort((a, b) => b.support - a.support || b.length - a.length);
          strongest.length = 48;
        }
      }
      strongest.sort((a, b) => b.support - a.support || b.length - a.length);
      candidates.push(...strongest.slice(0, 48));
    });

    const exact = candidates.map((candidate) => {
      const first = tokens[candidate.start];
      const last = tokens[candidate.start + candidate.length - 1];
      const covering = notes.filter(({ note }) => note.start <= first.start && note.stop >= last.stop);
      return {
        start: first.start,
        stop: last.stop,
        text: displayGreek(sequence.data.slice(first.start, last.stop + 1)),
        passages: covering.length,
        sources: new Set(covering.map(({ track }) => track.id)).size,
        citation: lineRangeForNote({ start: first.start, stop: last.stop })
      };
    }).filter((phrase) => phrase.passages > 0)
      .sort((a, b) => b.passages - a.passages || (b.stop - b.start) - (a.stop - a.start));

    const phrases = [];
    exact.forEach((candidate) => {
      const duplicate = phrases.some((accepted) => {
        const intersection = Math.max(0, Math.min(candidate.stop, accepted.stop) - Math.max(candidate.start, accepted.start) + 1);
        const shorter = Math.min(candidate.stop - candidate.start + 1, accepted.stop - accepted.start + 1);
        return intersection / shorter >= 0.65;
      });
      if (!duplicate && phrases.length < 8) phrases.push(candidate);
    });
    const result = { scope, phrases, passageCount: notes.length };
    phraseCache.set(cacheKey, result);
    return result;
  }

  function renderPhrases() {
    const result = rankedPhrases();
    elements.phraseScope.value = state.phraseScope;
    elements.phraseStatus.textContent = `Ranked ${state.phraseLength}-word ${SOURCE_LANGUAGE_NAME} phrases by passages that contain the complete phrase in ${result.scope.label}; ${result.passageCount.toLocaleString()} filtered reuse passages considered.`;
    if (!result.phrases.length) {
      const empty = document.createElement("p");
      empty.className = "phrase-empty";
      empty.textContent = "No multiword quotation spans were found for this scope and filter.";
      elements.phraseList.replaceChildren(empty);
      return;
    }
    elements.phraseList.replaceChildren(...result.phrases.map((phrase) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "phrase-item";
      if (state.phrase && state.phrase.start === phrase.start && state.phrase.stop === phrase.stop) button.classList.add("is-selected");
      button.dataset.start = String(phrase.start);
      button.dataset.stop = String(phrase.stop);
      button.dataset.text = phrase.text;
      const text = document.createElement("span");
      text.className = "phrase-text";
      text.lang = SOURCE_LANGUAGE;
      text.textContent = phrase.text;
      const meta = document.createElement("span");
      meta.className = "phrase-meta";
      meta.textContent = `${phrase.passages.toLocaleString()} passages · ${phrase.sources.toLocaleString()} sources · ${phrase.citation}`;
      button.append(text, meta);
      return button;
    }));
  }

  function matchesForChunk(chunk) {
    const bounds = chunkBounds(chunk);
    const matches = [];
    tracks.forEach((track) => {
      track.notes.forEach((note) => {
        if (sensitivityMatches(note) && overlaps(note.start, note.stop, bounds.start, bounds.stop)) {
          matches.push({ track, note });
        }
      });
    });
    return matches.sort(defaultMatchOrder);
  }

  function lineMatchCount(line, matches) {
    return matches.reduce(
      (count, match) => count + (overlaps(line.start, line.stop, match.note.start, match.note.stop) ? 1 : 0),
      0
    );
  }

  function heatClass(count, thresholds) {
    if (!count) return "heat-0";
    if (count >= thresholds[2]) return "heat-4";
    if (count >= thresholds[1]) return "heat-3";
    if (count >= thresholds[0]) return "heat-2";
    return "heat-1";
  }

  function heatThresholds(tokenized) {
    const counts = tokenized
      .flatMap(({ tokens }) => tokens.map(({ count }) => count))
      .filter(Boolean)
      .sort((a, b) => a - b);
    if (!counts.length) return [1, 1, 1];
    return [0.25, 0.5, 0.75].map((quantile) =>
      counts[Math.min(counts.length - 1, Math.floor((counts.length - 1) * quantile))]
    );
  }

  function passageUrn() {
    return `${BASE_URN}:${state.citation || cardChunks[state.chunk].lines[0].id}`;
  }

  function renderText(chunk, matches) {
    const selected = chunkLines(chunk);
    const counts = selected.map((line) => lineMatchCount(line, matches));
    const tokenized = selected.map((line) => {
      const raw = sequence.data.slice(line.start, line.stop + 1);
      const tokens = [...raw.matchAll(/\S+/gu)].map((match) => {
        const start = line.start + match.index;
        const stop = start + match[0].length - 1;
        const count = matches.reduce(
          (total, item) => total + (overlaps(start, stop, item.note.start, item.note.stop) ? 1 : 0),
          0
        );
        return { text: match[0], start: match.index, stop: match.index + match[0].length, count };
      });
      return { raw, tokens };
    });
    const thresholds = heatThresholds(tokenized);

    elements.greekText.replaceChildren(
      ...selected.map((line, index) => {
        const item = document.createElement("li");
        item.dataset.line = line.id;
        item.dataset.matches = String(counts[index]);
        item.title = counts[index]
          ? `${counts[index]} reuse ${counts[index] === 1 ? "passage" : "passages"} overlap this line`
          : "No detected reuse overlaps this line";

        const number = document.createElement("span");
        number.className = "line-number";
        number.textContent = line.name;

        const text = document.createElement("span");
        text.className = "line-text";
        text.lang = SOURCE_LANGUAGE;
        let cursor = 0;
        tokenized[index].tokens.forEach((token) => {
          const wordStart = line.start + token.start;
          const wordStop = line.start + token.stop - 1;
          if (token.start > cursor) {
            text.append(document.createTextNode(tokenized[index].raw.slice(cursor, token.start)));
          }
          const word = document.createElement("button");
          word.type = "button";
          word.className = `word-heat ${heatClass(token.count, thresholds)}`;
          if (state.word && state.word.start === wordStart && state.word.stop === wordStop) {
            word.classList.add("is-selected");
          }
          word.textContent = displayGreek(token.text);
          word.title = token.count
            ? `${token.count} reuse ${token.count === 1 ? "passage overlaps" : "passages overlap"} this word; select to inspect`
            : "No detected reuse overlaps this word; select to confirm";
          word.dataset.matches = String(token.count);
          word.dataset.start = String(wordStart);
          word.dataset.stop = String(wordStop);
          word.dataset.line = line.id;
          word.setAttribute("aria-pressed", String(Boolean(state.word && state.word.start === wordStart && state.word.stop === wordStop)));
          word.setAttribute("aria-label", `${displayGreek(token.text)}, ${token.count} matching ${token.count === 1 ? "passage" : "passages"}; show passages`);
          text.append(word);
          cursor = token.stop;
        });
        if (cursor < tokenized[index].raw.length) {
          text.append(document.createTextNode(tokenized[index].raw.slice(cursor)));
        }

        const count = document.createElement("span");
        count.className = "line-count";
        count.textContent = counts[index] ? String(counts[index]) : "";
        count.setAttribute("aria-label", `${counts[index]} matching passages`);

        item.append(number, text, count);
        return item;
      })
    );
  }

  function matchesInScope(matches) {
    return matches.filter(({ track }) =>
      sourceMatches(track) && languageMatches(track)
    );
  }

  function renderOverviewChart(canvas, mode) {
    const width = Math.max(canvas.clientWidth, 320);
    const height = Math.max(canvas.clientHeight, 96);
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    const context = canvas.getContext("2d");
    context.scale(ratio, ratio);
    context.clearRect(0, 0, width, height);
    const textLength = sequence.data.length;
    const bandHeight = 21;
    const structureLabel = `${structure[0].id || ""} ${structure[0].name || ""}`.toLocaleLowerCase();
    const hasBookDivisions = /\bbooks?\b/u.test(structureLabel) && topUnits.length > 1;
    const overviewBands = hasBookDivisions
      ? topUnits.map((book) => ({
        label: String(book.name || book.id),
        start: book.start,
        stop: book.stop
      }))
      : cardChunks.map((chunk) => ({
        label: chunk.label,
        ...chunkBounds(chunk)
      }));
    overviewBands.forEach((band, index) => {
      const left = band.start / textLength * width;
      const right = (band.stop + 1) / textLength * width;
      context.fillStyle = index % 2 ? "#dce5e9" : "#c7d7dc";
      context.fillRect(left, 0, Math.max(1, right - left), bandHeight);
      const minimumLabelWidth = mode === "quotations" ? 34 : 14;
      if (right - left > minimumLabelWidth) {
        context.fillStyle = "#40515d";
        context.font = `700 ${mode === "quotations" ? 10 : 8}px system-ui`;
        context.textAlign = "center";
        context.fillText(band.label, (left + right) / 2, 14);
      }
    });
    const chartTop = 31;
    const chartBottom = height - 8;
    const chartHeight = chartBottom - chartTop;
    if (["quotations", "commentaries", "lexica"].includes(mode)) {
      const bins = Math.max(160, Math.floor(width / 3));
      const changes = new Int32Array(bins + 1);
      tracks.filter((track) => {
        if (!languageMatches(track)) return false;
        if (mode === "commentaries") return track.isCommentaryLike;
        if (mode === "lexica") return track.isLexicon;
        return track.kind === "quotation";
      }).forEach((track) => {
        track.notes.forEach((note) => {
          if (mode === "commentaries" && sourceWordsInNote(note) < 3) return;
          if (mode === "quotations" && !sensitivityMatches(note)) return;
          const start = Math.max(0, Math.min(bins - 1, Math.floor(note.start / textLength * bins)));
          const end = Math.max(start, Math.min(bins - 1, Math.floor(note.stop / textLength * bins)));
          changes[start] += 1;
          changes[end + 1] -= 1;
        });
      });
      const values = new Uint32Array(bins);
      let running = 0;
      let maximum = 1;
      for (let index = 0; index < bins; index += 1) {
        running += changes[index];
        values[index] = running;
        maximum = Math.max(maximum, running);
      }
      context.beginPath();
      context.moveTo(0, chartBottom);
      values.forEach((value, index) => {
        context.lineTo(index / (bins - 1) * width, chartBottom - value / maximum * chartHeight);
      });
      context.lineTo(width, chartBottom);
      context.closePath();
      const gradient = context.createLinearGradient(0, chartTop, 0, chartBottom);
      const colors = mode === "commentaries"
        ? ["#4c5f9b", "#8292c7", "#344477"]
        : (mode === "lexica" ? ["#a65f2d", "#d09564", "#7d431c"] : ["#14827a", "#55aaa1", "#0e625d"]);
      gradient.addColorStop(0, colors[0]);
      gradient.addColorStop(1, colors[1]);
      context.fillStyle = gradient;
      context.fill();
      context.strokeStyle = colors[2];
      context.lineWidth = 1;
      context.stroke();
    } else if (mode === "editions") {
      const counts = overviewBands.map((band) => ({
        full: tracks.filter((track) => track.kind === "edition" && languageMatches(track)
          && track.notes.some((note) => overlaps(note.start, note.stop, band.start, band.stop))).length,
        partial: tracks.filter((track) => track.kind === "partial-edition" && languageMatches(track)
          && track.notes.some((note) => overlaps(note.start, note.stop, band.start, band.stop))).length
      }));
      const maximum = Math.max(1, ...counts.map((count) => count.full + count.partial));
      overviewBands.forEach((band, index) => {
        const left = band.start / textLength * width + 1;
        const right = (band.stop + 1) / textLength * width - 1;
        const fullHeight = counts[index].full / maximum * chartHeight;
        const partialHeight = counts[index].partial / maximum * chartHeight;
        context.fillStyle = "#14827a";
        context.fillRect(left, chartBottom - fullHeight, Math.max(1, right - left), fullHeight);
        context.fillStyle = "#2f6f91";
        context.fillRect(left, chartBottom - fullHeight - partialHeight, Math.max(1, right - left), partialHeight);
      });
    } else {
      const anthologyTracks = tracks.filter((track) => track.kind === "anthology" && languageMatches(track));
      const counts = overviewBands.map((band) => new Set(anthologyTracks.filter((track) =>
        track.anthologySelections.some((selection) => overlaps(selection.start, selection.stop, band.start, band.stop))
      ).map((track) => track.id)).size);
      const maximum = Math.max(1, ...counts);
      overviewBands.forEach((band, index) => {
        const left = band.start / textLength * width + 1;
        const right = (band.stop + 1) / textLength * width - 1;
        const barHeight = counts[index] / maximum * (chartHeight - 8);
        context.fillStyle = "#b56a35";
        context.fillRect(left, chartBottom - barHeight, Math.max(1, right - left), barHeight);
      });
      anthologyTracks.forEach((track) => track.anthologySelections.forEach((selection) => {
        const left = selection.start / textLength * width;
        const right = (selection.stop + 1) / textLength * width;
        context.fillStyle = "rgba(116, 54, 17, 0.42)";
        context.fillRect(left, chartBottom + 2, Math.max(2, right - left), 5);
      }));
    }

    const selectedBounds = chunkBounds(cardChunks[state.chunk]);
    const selectionLeft = selectedBounds.start / textLength * width;
    const selectionRight = (selectedBounds.stop + 1) / textLength * width;
    context.fillStyle = "rgba(47, 111, 145, 0.16)";
    context.fillRect(selectionLeft, 0, Math.max(2, selectionRight - selectionLeft), height);
    context.strokeStyle = "#2f6f91";
    context.lineWidth = 2;
    context.strokeRect(selectionLeft, 1, Math.max(2, selectionRight - selectionLeft), height - 2);

  }

  function sourceDateOrder(left, right) {
    const leftYear = publicationYear(left);
    const rightYear = publicationYear(right);
    if (leftYear === null && rightYear !== null) return 1;
    if (leftYear !== null && rightYear === null) return -1;
    return (leftYear || 0) - (rightYear || 0) || left.name.localeCompare(right.name);
  }

  function overviewSourceItem(track, type) {
    const item = document.createElement("li");
    item.className = "overview-source-item";
    const link = document.createElement("a");
    const sourceNote = ["edition", "anthology"].includes(type)
      ? window.PerseusSourceLinks.representativeSourceNote(track)
      : track.notes[0];
    link.href = sourceNote ? `${track.base}${sourceNote.url}` : "#";
    link.target = "_blank";
    link.rel = "noreferrer";
    link.textContent = track.name;
    const status = document.createElement("span");
    status.className = "source-status";
    const details = document.createElement("span");
    if (type === "edition") {
      status.textContent = [track.kind === "edition" ? "Full edition" : "Partial edition", track.isCommentaryLike ? "Commentary-like" : null, track.isLexicon ? "Lexicon" : null].filter(Boolean).join(" · ");
      details.textContent = `${track.date || "Undated"} · ${(track.coverage * 100).toFixed(track.coverage < 0.1 ? 1 : 0)}% detected coverage`;
    } else if (type === "commentary") {
      status.textContent = ["Commentary-like", track.isEdition ? (track.kind === "edition" ? "Full edition" : "Partial edition") : null, track.isLexicon ? "Lexicon" : null].filter(Boolean).join(" · ");
      details.textContent = `${track.date || "Undated"} · ${track.commentaryMatchCount.toLocaleString()} 3+ word passages · ${(track.commentaryBreadth * 100).toFixed(0)}% span · ${(track.commentaryPageOrderCorrelation * 100).toFixed(0)}% order score · ${track.commentaryReason}`;
    } else if (type === "lexicon") {
      status.textContent = ["Lexicon", track.isEdition ? (track.kind === "edition" ? "Full edition" : "Partial edition") : null, track.isCommentaryLike ? "Commentary-like" : null].filter(Boolean).join(" · ");
      details.textContent = `${track.date || "Undated"} · ${track.notes.length.toLocaleString()} quotations · ${track.reuseDivisionCount.toLocaleString()} divisions · ${(track.pageOrderCorrelation * 100).toFixed(0)}% order score`;
    } else if (track.isAnthology) {
      status.textContent = ["Confirmed", track.isCommentaryLike ? "Commentary-like" : null, track.isLexicon ? "Lexicon" : null].filter(Boolean).join(" · ");
      const ranges = track.anthologySelections.slice(0, 3).map((selection) =>
        selection.first === selection.last ? selection.first : `${selection.first}–${selection.last}`
      );
      details.textContent = `${track.date || "Undated"} · ${config.workTitle} ${ranges.join(", ")}${track.anthologySelections.length > 3 ? "…" : ""}`;
    } else {
      status.textContent = "Candidate";
      details.textContent = `${track.date || "Undated"} · title match; detected overlap needs review`;
    }
    item.append(link, status, details);
    return item;
  }

  function renderOverviewSourceBrowsers(visibleTracks) {
    const editions = visibleTracks.filter((track) => track.isEdition).sort(sourceDateOrder);
    const anthologies = visibleTracks.filter((track) => track.isAnthology || track.isAnthologyCandidate)
      .sort((left, right) => Number(right.isAnthology) - Number(left.isAnthology) || sourceDateOrder(left, right));
    const commentaries = visibleTracks.filter((track) => track.isCommentaryLike).sort(sourceDateOrder);
    const lexica = visibleTracks.filter((track) => track.isLexicon).sort(sourceDateOrder);
    elements.editionSourceToggle.textContent = `Browse ${editions.length.toLocaleString()} editions`;
    elements.anthologySourceToggle.textContent = `Browse ${anthologies.length.toLocaleString()} confirmed and candidate anthologies`;
    elements.commentarySourceToggle.textContent = `Browse ${commentaries.length.toLocaleString()} commentary-like sources`;
    elements.lexiconSourceToggle.textContent = `Browse ${lexica.length.toLocaleString()} lexica and concordances`;
    elements.editionSourceList.replaceChildren(...editions.slice(0, state.editionListLimit).map((track) => overviewSourceItem(track, "edition")));
    elements.anthologySourceList.replaceChildren(...anthologies.slice(0, state.anthologyListLimit).map((track) => overviewSourceItem(track, "anthology")));
    elements.commentarySourceList.replaceChildren(...commentaries.slice(0, state.commentaryListLimit).map((track) => overviewSourceItem(track, "commentary")));
    elements.lexiconSourceList.replaceChildren(...lexica.slice(0, state.lexiconListLimit).map((track) => overviewSourceItem(track, "lexicon")));
    elements.editionSourceMore.hidden = editions.length <= state.editionListLimit;
    elements.anthologySourceMore.hidden = anthologies.length <= state.anthologyListLimit;
    elements.commentarySourceMore.hidden = commentaries.length <= state.commentaryListLimit;
    elements.lexiconSourceMore.hidden = lexica.length <= state.lexiconListLimit;
    elements.editionSourceMore.textContent = `Show ${Math.min(15, editions.length - state.editionListLimit)} more`;
    elements.anthologySourceMore.textContent = `Show ${Math.min(15, anthologies.length - state.anthologyListLimit)} more`;
    elements.commentarySourceMore.textContent = `Show ${Math.min(15, commentaries.length - state.commentaryListLimit)} more`;
    elements.lexiconSourceMore.textContent = `Show ${Math.min(15, lexica.length - state.lexiconListLimit)} more`;
  }

  function renderOverview() {
    const visibleTracks = tracks.filter(languageMatches);
    const quotationTracks = visibleTracks.filter((track) => track.kind === "quotation");
    const quotationSources = new Set(quotationTracks.map((track) => track.id)).size;
    const quotationInstances = quotationTracks.reduce((count, track) =>
      count + track.notes.filter(sensitivityMatches).length, 0);
    const allReuseInstances = visibleTracks.reduce((count, track) =>
      count + track.notes.filter(sensitivityMatches).length, 0);
    const fullEditions = new Set(visibleTracks.filter((track) => track.kind === "edition").map((track) => track.id)).size;
    const partialEditions = new Set(visibleTracks.filter((track) => track.kind === "partial-edition").map((track) => track.id)).size;
    const anthologySources = new Set(visibleTracks.filter((track) => track.kind === "anthology").map((track) => track.id)).size;
    const anthologyCandidates = new Set(visibleTracks.filter((track) => track.isAnthologyCandidate).map((track) => track.id)).size;
    const commentarySources = new Set(visibleTracks.filter((track) => track.isCommentaryLike).map((track) => track.id)).size;
    const lexiconSources = new Set(visibleTracks.filter((track) => track.isLexicon).map((track) => track.id)).size;
    const language = state.language === "all" ? "All languages" : (languageNames[state.language] || state.language);
    elements.overviewLanguage.textContent = `${language} · ${state.phraseLength}+ word quotation matches`;
    elements.quotationCount.textContent = `${quotationInstances.toLocaleString()} quotations of ${allReuseInstances.toLocaleString()} reuse instances · ${quotationSources.toLocaleString()} sources`;
    elements.editionCount.textContent = `${(fullEditions + partialEditions).toLocaleString()} editions · ${fullEditions.toLocaleString()} full + ${partialEditions.toLocaleString()} partial`;
    elements.anthologyCount.textContent = `${anthologySources.toLocaleString()} confirmed · ${anthologyCandidates.toLocaleString()} candidates`;
    elements.commentaryCount.textContent = `${commentarySources.toLocaleString()} provisional sources`;
    elements.lexiconCount.textContent = `${lexiconSources.toLocaleString()} title-confirmed volumes`;
    renderOverviewSourceBrowsers(visibleTracks);
    elements.overviewCharts.forEach((canvas) => renderOverviewChart(canvas, canvas.dataset.mode));
    document.querySelectorAll(".overview-chart").forEach((chart) => {
      chart.classList.toggle("is-active", chart.dataset.source === state.source);
    });
    const chunk = cardChunks[state.chunk];
    elements.overviewSelection.textContent = `Current ${CHUNK_TERM}: ${chunk.label}`;
  }

  function filteredMatches(matches) {
    const query = state.query.trim().toLocaleLowerCase();
    return matches.filter(({ track, note }) => {
      const trackLanguageMatches = languageMatches(track);
      const sourceTypeMatches = sourceMatches(track);
      const wordMatches = !state.word || overlaps(note.start, note.stop, state.word.start, state.word.stop);
      const phraseMatches = !state.phrase || (note.start <= state.phrase.start && note.stop >= state.phrase.stop);
      const queryMatches = !query || `${track.name} ${track.date}`.toLocaleLowerCase().includes(query);
      return sourceTypeMatches && trackLanguageMatches && wordMatches && phraseMatches && queryMatches;
    });
  }

  function lineRangeForNote(note) {
    const first = lines.find((line) => overlaps(line.start, line.stop, note.start, note.stop));
    const last = [...lines].reverse().find((line) => overlaps(line.start, line.stop, note.start, note.stop));
    if (!first) return "Passage";
    const label = titleCase(UNIT_TERM);
    return first.id === last.id ? `${label} ${first.id}` : `${label}s ${first.id}–${last.id}`;
  }

  function renderReuseQuote(note) {
    const quote = document.createElement("blockquote");
    quote.className = "reuse-quote";
    quote.lang = SOURCE_LANGUAGE;
    quote.setAttribute("aria-label", `Matched ${SOURCE_LANGUAGE_NAME} quotation`);

    const selection = state.phrase || state.word;
    const display = tokenDisplayBounds(note.start, note.stop);
    const passage = sequence.data.slice(display.start, display.stop + 1);
    if (!selection || !overlaps(note.start, note.stop, selection.start, selection.stop)) {
      quote.textContent = displayGreek(passage);
      return quote;
    }

    const highlightStart = Math.max(display.start, selection.start);
    const highlightStop = Math.min(display.stop, selection.stop);
    quote.append(document.createTextNode(displayGreek(sequence.data.slice(display.start, highlightStart))));
    const selected = document.createElement("mark");
    selected.textContent = displayGreek(sequence.data.slice(highlightStart, highlightStop + 1));
    quote.append(selected, document.createTextNode(displayGreek(sequence.data.slice(highlightStop + 1, display.stop + 1))));
    return quote;
  }

  function renderMatches(matches) {
    const filtered = sortFilteredMatches(filteredMatches(matches));
    const visible = filtered.slice(0, state.limit);
    elements.visibleReuseCount.textContent = filtered.length.toLocaleString();
    elements.wordSelection.hidden = !state.word && !state.phrase;
    if (state.phrase) {
      elements.selectionLabel.textContent = "Quotation passages containing the complete phrase";
      elements.selectedWord.textContent = `“${state.phrase.text}”`;
    } else if (state.word) {
      elements.selectionLabel.textContent = "Multiword quotations containing";
      elements.selectedWord.textContent = `“${state.word.text}” (line ${state.word.line})`;
    }

    if (!visible.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.innerHTML = "<strong>No matching books</strong><span>Try another source type, language, or search term.</span>";
      elements.reuseList.replaceChildren(empty);
    } else {
      elements.reuseList.replaceChildren(
        ...visible.map(({ track, note }) => {
          const card = document.createElement("article");
          card.className = "reuse-card";

          const meta = document.createElement("p");
          meta.className = "reuse-meta";
          const primarySourceType = {
            edition: "Full edition",
            "partial-edition": "Partial edition",
            anthology: "Anthology selection",
            quotation: "Quotation"
          }[track.kind];
          const sourceType = state.source === "commentaries"
            ? `Commentary-like · ${primarySourceType}`
            : (state.source === "lexica" ? `Lexicon · ${primarySourceType}` : primarySourceType);
          const language = trackLanguage(track);
          meta.textContent = `${lineRangeForNote(note)} · ${sourceType} · ${languageNames[language] || language} · ${track.date || "Undated"}`;

          const title = document.createElement("h3");
          title.textContent = track.name;

          const spanMeta = document.createElement("p");
          spanMeta.className = "reuse-span-meta";
          const wordCount = sequence.data.slice(note.start, note.stop + 1).trim().split(/\s+/u).filter(Boolean).length;
          spanMeta.textContent = `Matched ${track.kind === "anthology" ? "selection" : "passage"} · ${wordCount.toLocaleString()} ${wordCount === 1 ? "word" : "words"}`;

          const quote = renderReuseQuote(note);

          const link = document.createElement("a");
          link.href = `${track.base}${note.url}`;
          link.target = "_blank";
          link.rel = "noreferrer";
          link.textContent = `Open ${note.sloc || "page"} in HathiTrust`;

          card.append(meta, title, spanMeta, quote, link);
          return card;
        })
      );
    }

    elements.showMore.hidden = filtered.length <= state.limit;
    elements.showMore.textContent = `Show ${Math.min(PAGE_SIZE, filtered.length - state.limit)} more matches`;
  }

  function updateRoute() {
    const params = new URLSearchParams();
    params.set("work", `${AUTHOR_ID}.${WORK_ID}`);
    const passage = state.citation || cardChunks[state.chunk].lines[0].id;
    params.set("passage", passage);
    if (state.language !== "all") params.set("lang", state.language);
    if (state.source !== "quotations") params.set("source", state.source);
    if (state.sort !== "text") params.set("sort", state.sort);
    if (state.word) params.set("word", `${state.word.start}-${state.word.stop}`);
    if (state.phrase) params.set("phrase", `${state.phrase.start}-${state.phrase.stop}`);
    if (state.phraseScope !== "chunk") params.set("phraseScope", state.phraseScope);
    if (state.phraseLength !== 5) params.set("ngram", String(state.phraseLength));
    if (hasProseHierarchy && selectedChunkLevel !== hierarchyLevels.length - 1) {
      params.set("view", hierarchyTerms[selectedChunkLevel]);
    }
    history.replaceState(null, "", `${location.pathname}?${params.toString()}`);
    if (config.multitextBase) {
      const multitextUrl = new URL(config.multitextBase);
      multitextUrl.searchParams.set("w", `${AUTHOR_ID}.${WORK_ID}:${passage}`);
      const multitextLink = document.querySelector("#multitext-link");
      const shellWorkName = document.querySelector("#shell-work-name");
      if (multitextLink) multitextLink.href = multitextUrl.href;
      if (shellWorkName) shellWorkName.href = multitextUrl.href;
      const shellUrn = document.querySelector("#shell-work-urn");
      if (shellUrn) shellUrn.textContent = `${BASE_URN}:${passage}`;
    }
  }

  function render() {
    const chunk = cardChunks[state.chunk];
    const matches = matchesForChunk(chunk);
    updateLanguageOptions(matches);
    const heatMatches = matchesInScope(matches);
    const selectedLines = chunkLines(chunk);
    const firstLine = selectedLines[0] ? selectedLines[0].name : "1";
    const lastLine = selectedLines[selectedLines.length - 1] ? selectedLines[selectedLines.length - 1].name : "—";
    elements.chunkSelect.value = String(state.chunk);
    elements.chunkKind.textContent = chunk.parent ? `${titleCase(PARENT_TERM)} ${chunk.parent}` : titleCase(CHUNK_TERM);
    elements.chunkTitle.textContent = `${titleCase(CHUNK_TERM)} ${chunk.label}${firstLine === lastLine ? "" : ` · ${firstLine}–${lastLine}`}`;
    elements.chunkSummary.textContent = `${heatMatches.length.toLocaleString()} detected reuse passages in ${new Set(heatMatches.map(({ track }) => track.id)).size.toLocaleString()} ${scopeLabel()} overlap this ${CHUNK_TERM}${state.language === "all" ? "" : ` in ${languageNames[state.language] || state.language}`}.`;
    elements.totalReuseCount.textContent = tracks
      .filter((track) => sourceMatches(track) && languageMatches(track))
      .reduce((total, track) => total + track.notes.filter(sensitivityMatches).length, 0)
      .toLocaleString();
    elements.previousChunk.disabled = state.chunk === 0;
    elements.nextChunk.disabled = state.chunk === cardChunks.length - 1;
    renderHierarchyNavigation();
    renderOverview();
    renderPhrases();
    renderText(chunk, heatMatches);
    renderMatches(matches);
    updateRoute();
  }

  function populateChunkControls() {
    elements.sceneCount.textContent = cardChunks.length;
    document.querySelector("#chunk-count-label").textContent = `${titleCase(CHUNK_TERM)}s`;
    document.querySelector("#default-view").textContent = titleCase(CHUNK_TERM);
    elements.chunkSelect.replaceChildren(
      ...cardChunks.map((chunk, index) => {
        const option = document.createElement("option");
        option.value = String(index);
        const selectedLines = chunkLines(chunk);
        const range = selectedLines[0].name === selectedLines[selectedLines.length - 1].name
          ? selectedLines[0].name
          : `${selectedLines[0].name}–${selectedLines[selectedLines.length - 1].name}`;
        option.textContent = `${titleCase(CHUNK_TERM)} ${chunk.label}: ${range}`;
        return option;
      })
    );

    elements.previousChunk.textContent = `Previous ${CHUNK_TERM}`;
    elements.nextChunk.textContent = `Next ${CHUNK_TERM}`;
    renderHierarchyNavigation();
  }

  function activeHierarchyNodes(chunk) {
    return hierarchyLevels.map((level) => level.find((node) => overlaps(node.start, node.stop, chunk.start, chunk.start)) || null);
  }

  function hierarchyNodesForRow(level, activeNodes) {
    if (level === 0) return hierarchyLevels[0];
    const parent = activeNodes[level - 1];
    if (!parent) return [];
    return hierarchyLevels[level].filter((node) => {
      const ancestor = node.ancestors[level - 1];
      return ancestor && String(ancestor.id) === String(parent.id);
    });
  }

  function navigateHierarchy(level, node) {
    setChunkLevel(level, node.id);
    state.citation = String(node.id);
    state.word = null;
    state.phrase = null;
    state.limit = PAGE_SIZE;
    render();
    scrollTo({ top: document.querySelector("#passage-navigation").offsetTop - 12, behavior: "smooth" });
  }

  function renderHierarchyNavigation() {
    if (!elements.hierarchyNavigation) return;
    const legacy = document.querySelector("#legacy-chunk-navigation");
    if (!hasProseHierarchy) {
      elements.hierarchyNavigation.hidden = true;
      if (legacy) legacy.hidden = false;
      return;
    }
    if (legacy) legacy.hidden = true;
    elements.hierarchyNavigation.hidden = false;
    const chunk = cardChunks[state.chunk] || cardChunks[0];
    if (!chunk) return;
    const activeNodes = activeHierarchyNodes(chunk);
    elements.hierarchyNavigation.replaceChildren(...hierarchyLevels.map((_, level) => {
      const row = document.createElement("div");
      row.className = "hierarchy-row";
      const label = document.createElement("span");
      label.className = "hierarchy-label";
      const navigationTerm = hierarchyTerms[level] === "subsection" ? "section" : hierarchyTerms[level];
      label.textContent = `${titleCase(navigationTerm)}s:`;
      const items = document.createElement("div");
      items.className = "hierarchy-items";
      hierarchyNodesForRow(level, activeNodes).forEach((node) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "hierarchy-pill";
        button.textContent = String(node.name || node.id);
        button.title = `${titleCase(navigationTerm)} ${node.id}`;
        if (level <= selectedChunkLevel && activeNodes[level] && String(node.id) === String(activeNodes[level].id)) {
          button.classList.add("current");
          button.setAttribute("aria-current", level === selectedChunkLevel ? "page" : "true");
        }
        button.addEventListener("click", () => navigateHierarchy(level, node));
        items.append(button);
      });
      row.append(label, items);
      return row;
    }));
  }

  function populatePhraseScopes() {
    const phraseOptions = hasProseHierarchy
      ? [["work", "Work"], ...hierarchyTerms.map((term, index) => [`level-${index}`, titleCase(term)])]
      : [
        ["work", "Work"],
        ...(cardChunks.some((chunk) => chunk.parent) ? [["parent", titleCase(PARENT_TERM)]] : []),
        ["chunk", titleCase(CHUNK_TERM)]
      ];
    elements.phraseScope.replaceChildren(...phraseOptions.map(([value, label]) => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      if (value === state.phraseScope) option.selected = true;
      return option;
    }));
  }

  function populateControls() {
    populateChunkControls();
    if (hasProseHierarchy) {
      elements.levelPicker.hidden = false;
      elements.levelPicker.closest(".chunk-nav").classList.add("has-levels");
      elements.chunkLevel.replaceChildren(...hierarchyTerms.map((term, index) => {
        const option = document.createElement("option");
        option.value = String(index);
        option.textContent = titleCase(term);
        option.selected = index === selectedChunkLevel;
        return option;
      }));
    }
    populatePhraseScopes();

    const languages = [...new Set(tracks.map(trackLanguage).filter(Boolean))]
      .sort((left, right) => (languageNames[left] || left).localeCompare(languageNames[right] || right));
    const all = document.createElement("option");
    all.value = "all";
    all.textContent = "All languages";
    all.dataset.label = "All languages";
    elements.languageFilter.replaceChildren(
      all,
      ...languages.map((language) => {
        const option = document.createElement("option");
        option.value = language;
        option.textContent = languageNames[language] || `Unknown language (${language})`;
        option.dataset.label = languageNames[language] || `Unknown language (${language})`;
        return option;
      })
    );

  }

  function readRoute() {
    let params = new URLSearchParams(location.search);
    let requestedPassage = params.get("passage") || params.get("line");

    if (!requestedPassage) {
      const savedRoute = sessionStorage.getItem("idi-greek-route");
      if (savedRoute) {
        const saved = JSON.parse(savedRoute);
        if (saved.work === WORK_ID && (!saved.author || saved.author === AUTHOR_ID)) {
          requestedPassage = saved.passage;
          params = new URLSearchParams(saved.query || "");
          sessionStorage.removeItem("idi-greek-route");
        }
      }
    }

    const requestedLanguage = publicLanguage(params.get("lang"));
    const requestedSource = params.get("source");
    const requestedSort = params.get("sort");
    const requestedWord = params.get("word");
    const requestedPhrase = params.get("phrase");
    const requestedPhraseScope = params.get("phraseScope");
    const requestedPhraseLength = Number(params.get("ngram"));
    const requestedView = params.get("view");
    const requestedLevel = requestedView
      ? hierarchyTerms.findIndex((term) => term === requestedView.toLocaleLowerCase())
      : -1;
    if (requestedLevel >= 0 && requestedLevel !== selectedChunkLevel) {
      setChunkLevel(requestedLevel, requestedPassage);
    }
    const requestedChunk = requestedPassage ? chunkIndexForPassage(requestedPassage) : -1;
    if (requestedChunk >= 0) {
      state.chunk = requestedChunk;
      state.citation = String(requestedPassage);
    }
    if (requestedLanguage && (requestedLanguage === "all" || tracks.some((track) => trackLanguage(track) === requestedLanguage))) {
      state.language = requestedLanguage;
      elements.languageFilter.value = requestedLanguage;
    }
    if (["quotations", "anthologies", "commentaries", "lexica", "all", "editions"].includes(requestedSource)) {
      state.source = requestedSource;
      elements.sourceFilter.value = requestedSource;
    }
    if (["text", "oldest", "newest"].includes(requestedSort)) {
      state.sort = requestedSort;
      elements.quotationSort.value = requestedSort;
    }
    if (["work", "parent", "chunk"].includes(requestedPhraseScope) || /^level-\d+$/u.test(requestedPhraseScope || "")) {
      state.phraseScope = requestedPhraseScope;
    }
    if ([3, 5].includes(requestedPhraseLength)) state.phraseLength = requestedPhraseLength;
    elements.phraseLength.value = String(state.phraseLength);
    const wordBounds = requestedWord && requestedWord.match(/^(\d+)-(\d+)$/);
    if (wordBounds) {
      const start = Number(wordBounds[1]);
      const stop = Number(wordBounds[2]);
      const line = lines.find((item) => overlaps(item.start, item.stop, start, stop));
      if (line && start <= stop && stop < sequence.data.length) {
        state.word = { start, stop, text: displayGreek(sequence.data.slice(start, stop + 1)), line: line.id };
      }
    }
    const phraseBounds = requestedPhrase && requestedPhrase.match(/^(\d+)-(\d+)$/);
    if (phraseBounds) {
      const start = Number(phraseBounds[1]);
      const stop = Number(phraseBounds[2]);
      if (start <= stop && stop < sequence.data.length) {
        state.phrase = { start, stop, text: displayGreek(sequence.data.slice(start, stop + 1)) };
        state.word = null;
      }
    }
  }

  elements.previousChunk.addEventListener("click", () => {
    state.chunk = Math.max(0, state.chunk - 1);
    state.citation = cardChunks[state.chunk].lines[0].id;
    state.word = null;
    state.phrase = null;
    state.limit = PAGE_SIZE;
    render();
    scrollTo({ top: document.querySelector(".chunk-nav").offsetTop - 12, behavior: "smooth" });
  });

  elements.nextChunk.addEventListener("click", () => {
    state.chunk = Math.min(cardChunks.length - 1, state.chunk + 1);
    state.citation = cardChunks[state.chunk].lines[0].id;
    state.word = null;
    state.phrase = null;
    state.limit = PAGE_SIZE;
    render();
    scrollTo({ top: document.querySelector(".chunk-nav").offsetTop - 12, behavior: "smooth" });
  });

  elements.chunkSelect.addEventListener("change", (event) => {
    state.chunk = Number(event.target.value);
    state.citation = cardChunks[state.chunk].lines[0].id;
    state.word = null;
    state.phrase = null;
    state.limit = PAGE_SIZE;
    render();
  });

  elements.chunkLevel.addEventListener("change", (event) => {
    const passage = state.citation || cardChunks[state.chunk].lines[0].id;
    setChunkLevel(Number(event.target.value), passage);
    state.word = null;
    state.phrase = null;
    state.limit = PAGE_SIZE;
    render();
  });

  elements.languageFilter.addEventListener("change", (event) => {
    state.language = event.target.value;
    state.phrase = null;
    state.limit = PAGE_SIZE;
    render();
  });

  elements.sourceFilter.addEventListener("change", (event) => {
    state.source = event.target.value;
    state.phrase = null;
    state.limit = PAGE_SIZE;
    render();
  });

  function toggleOverviewSourceBrowser(button, browser) {
    browser.hidden = !browser.hidden;
    button.setAttribute("aria-expanded", String(!browser.hidden));
  }

  elements.editionSourceToggle.addEventListener("click", () => {
    toggleOverviewSourceBrowser(elements.editionSourceToggle, elements.editionSourceBrowser);
  });

  elements.anthologySourceToggle.addEventListener("click", () => {
    toggleOverviewSourceBrowser(elements.anthologySourceToggle, elements.anthologySourceBrowser);
  });

  elements.commentarySourceToggle.addEventListener("click", () => {
    toggleOverviewSourceBrowser(elements.commentarySourceToggle, elements.commentarySourceBrowser);
  });

  elements.lexiconSourceToggle.addEventListener("click", () => {
    toggleOverviewSourceBrowser(elements.lexiconSourceToggle, elements.lexiconSourceBrowser);
  });

  elements.editionSourceMore.addEventListener("click", () => {
    state.editionListLimit += 15;
    renderOverview();
  });

  elements.anthologySourceMore.addEventListener("click", () => {
    state.anthologyListLimit += 15;
    renderOverview();
  });

  elements.commentarySourceMore.addEventListener("click", () => {
    state.commentaryListLimit += 15;
    renderOverview();
  });

  elements.lexiconSourceMore.addEventListener("click", () => {
    state.lexiconListLimit += 15;
    renderOverview();
  });

  elements.quotationSort.addEventListener("change", (event) => {
    state.sort = event.target.value;
    state.limit = PAGE_SIZE;
    render();
  });

  elements.bookFilter.addEventListener("input", (event) => {
    state.query = event.target.value;
    state.limit = PAGE_SIZE;
    renderMatches(matchesForChunk(cardChunks[state.chunk]));
  });

  elements.showMore.addEventListener("click", () => {
    state.limit += PAGE_SIZE;
    renderMatches(matchesForChunk(cardChunks[state.chunk]));
  });

  elements.greekText.addEventListener("click", (event) => {
    const target = event.target.closest(".word-heat");
    if (!target) return;
    const start = Number(target.dataset.start);
    const stop = Number(target.dataset.stop);
    const alreadySelected = state.word && state.word.start === start && state.word.stop === stop;
    state.word = alreadySelected
      ? null
      : { start, stop, text: target.textContent, line: target.dataset.line };
    state.phrase = null;
    if (state.word) state.citation = target.dataset.line;
    state.limit = PAGE_SIZE;
    render();
  });

  elements.clearWord.addEventListener("click", () => {
    state.word = null;
    state.phrase = null;
    state.limit = PAGE_SIZE;
    render();
  });

  elements.overviewCharts.forEach((canvas) => canvas.addEventListener("click", (event) => {
    const rect = canvas.getBoundingClientRect();
    const character = Math.round((event.clientX - rect.left) / rect.width * sequence.data.length);
    const nextChunk = cardChunks.findIndex((chunk) => {
      const bounds = chunkBounds(chunk);
      return character >= bounds.start && character <= bounds.stop;
    });
    state.source = canvas.dataset.mode;
    elements.sourceFilter.value = state.source;
    if (nextChunk >= 0) {
      state.chunk = nextChunk;
      state.citation = cardChunks[state.chunk].lines[0].id;
    }
    state.word = null;
    state.phrase = null;
    state.limit = PAGE_SIZE;
    render();
  }));

  elements.phraseScope.addEventListener("change", (event) => {
    state.phraseScope = event.target.value;
    state.phrase = null;
    state.word = null;
    state.limit = PAGE_SIZE;
    render();
  });

  elements.phraseLength.addEventListener("change", (event) => {
    state.phraseLength = Number(event.target.value) === 3 ? 3 : 5;
    state.phrase = null;
    state.word = null;
    state.limit = PAGE_SIZE;
    render();
  });

  elements.phraseList.addEventListener("click", (event) => {
    const target = event.target.closest(".phrase-item");
    if (!target) return;
    const start = Number(target.dataset.start);
    const stop = Number(target.dataset.stop);
    const nextChunk = cardChunks.findIndex((chunk) => start >= chunk.start && start <= chunk.stop);
    if (nextChunk >= 0) {
      state.chunk = nextChunk;
      state.citation = cardChunks[nextChunk].lines[0].id;
    }
    state.word = null;
    state.phrase = { start, stop, text: target.dataset.text };
    state.limit = PAGE_SIZE;
    render();
    document.querySelector(".workspace").scrollIntoView({ behavior: "smooth", block: "start" });
  });

  elements.copyCitation.addEventListener("click", async () => {
    const citation = passageUrn();
    try {
      await navigator.clipboard.writeText(citation);
      elements.copyCitation.textContent = "Citation copied";
      window.setTimeout(() => { elements.copyCitation.textContent = "Copy citation"; }, 1600);
    } catch (_) {
      window.prompt("Copy this citation", citation);
    }
  });

  window.addEventListener("popstate", () => {
    readRoute();
    render();
  });

  const overviewResizeObserver = new ResizeObserver(() => renderOverview());
  elements.overviewCharts.forEach((canvas) => overviewResizeObserver.observe(canvas));

  populateControls();
  readRoute();
  if (!state.citation) state.citation = cardChunks[state.chunk].lines[0].id;
  render();
})();

