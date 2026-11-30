var window = {};
load("docs/viewer/commentary-classifier.js");

function assertEqual(actual, expected, message) {
  if (actual !== expected) throw new Error(`${message}: expected ${expected}, got ${actual}`);
}

var common = {
  breadth: 0.8,
  divisions: 20,
  minimumDivisions: 6,
  pages: 12,
  coverage: 0.08,
  medianSpanCharacters: 70
};

var ordered = window.PerseusCommentaryClassifier.classifyCommentaryEvidence({
  ...common,
  title: "miscellaneous volume",
  matches: 22,
  pageOrderCorrelation: 0.8
});
assertEqual(ordered.matches, true, "ordered lemma sequences should qualify");
assertEqual(ordered.orderedSequence, true, "ordered route should be recorded");

var critical = window.PerseusCommentaryClassifier.classifyCommentaryEvidence({
  ...common,
  title: "conjectanea in aliquot locos baccharum",
  matches: 49,
  pageOrderCorrelation: 0.2
});
assertEqual(critical.matches, true, "high-volume critical titles should qualify without page order");
assertEqual(critical.highVolumeCriticalWork, true, "critical-title route should be recorded");

var lowVolumeCritical = window.PerseusCommentaryClassifier.classifyCommentaryEvidence({
  ...common,
  title: "adversaria critica in euripidem",
  matches: 39,
  pageOrderCorrelation: 0.2
});
assertEqual(lowVolumeCritical.matches, false, "critical titles still need at least 40 matches");

var highVolumeGeneric = window.PerseusCommentaryClassifier.classifyCommentaryEvidence({
  ...common,
  title: "collected essays",
  matches: 100,
  pageOrderCorrelation: 0.2
});
assertEqual(highVolumeGeneric.matches, false, "high volume without ordering or title evidence should not qualify");

print("commentary-classifier tests passed");
