(function (root) {
  "use strict";

  const COMMENTARY_TITLE = /\b(commentar[a-z]*|schol[a-z]*|notae|notes?|annotation[a-z]*|adversaria|conject[a-z]*|emend[a-z]*|apparatus|critic[a-z]*|kriti[a-z]*|studien|studies|quaest[a-z]*|philolog[a-z]*)\b/u;

  function titleSuggestsCommentary(title) {
    return COMMENTARY_TITLE.test(String(title || ""));
  }

  function classifyCommentaryEvidence(metrics) {
    const commonEvidence = metrics.breadth >= 0.25
      && metrics.divisions >= metrics.minimumDivisions
      && metrics.pages >= 8
      && metrics.coverage < 0.35
      && metrics.medianSpanCharacters < 250;
    const orderedSequence = commonEvidence
      && metrics.matches >= 20
      && metrics.pageOrderCorrelation >= 0.72;
    const highVolumeCriticalWork = commonEvidence
      && metrics.matches >= 40
      && titleSuggestsCommentary(metrics.title);

    return {
      matches: orderedSequence || highVolumeCriticalWork,
      reason: orderedSequence
        ? "ordered 3+ word lemma sequence"
        : (highVolumeCriticalWork ? "high-volume 3+ word critical-title evidence" : null),
      orderedSequence,
      highVolumeCriticalWork
    };
  }

  root.PerseusCommentaryClassifier = { classifyCommentaryEvidence, titleSuggestsCommentary };
}(typeof window !== "undefined" ? window : globalThis));
