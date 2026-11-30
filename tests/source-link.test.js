var window = {};
load("docs/viewer/source-link.js");

function assertEqual(actual, expected, message) {
  if (actual !== expected) throw new Error(`${message}: expected ${expected}, got ${actual}`);
}

var bacchaeReader = {
  notes: [
    { start: 1206, stop: 1243, url: "hwshpk&seq=313" },
    { start: 7242, stop: 7336, url: "hwshpk&seq=305" },
    { start: 27056, stop: 27082, url: "hwshpk&seq=300" },
    { start: 27058, stop: 27181, url: "hwshpk&seq=103" },
    { start: 27179, stop: 28418, url: "hwshpk&seq=104" },
    { start: 28417, stop: 29637, url: "hwshpk&seq=105" },
    { start: 29637, stop: 30850, url: "hwshpk&seq=106" },
    { start: 29680, stop: 29772, url: "hwshpk&seq=304" },
    { start: 30886, stop: 31398, url: "hwshpk&seq=107" },
    { start: 42656, stop: 43900, url: "hwshpk&seq=108" },
    { start: 43901, stop: 45114, url: "hwshpk&seq=109" },
    { start: 45114, stop: 46319, url: "hwshpk&seq=110" },
    { start: 46351, stop: 47404, url: "hwshpk&seq=111" },
    { start: 46558, stop: 46585, url: "hwshpk&seq=314" }
  ]
};

assertEqual(
  window.PerseusSourceLinks.representativeSourceNote(bacchaeReader).url,
  "hwshpk&seq=103",
  "Bacchae reader should open at the continuous excerpt"
);

var fullEditionWithInterstitialLeaves = { notes: [] };
var targetStart = 0;
for (var firstPage = 17; firstPage <= 141; firstPage += 4) {
  var pageLength = firstPage >= 137 ? 1120 : 900;
  fullEditionWithInterstitialLeaves.notes.push({
    start: targetStart,
    stop: targetStart + pageLength - 1,
    url: `hw3q22&seq=${firstPage}`
  });
  targetStart += pageLength;
  fullEditionWithInterstitialLeaves.notes.push({
    start: targetStart,
    stop: targetStart + pageLength - 1,
    url: `hw3q22&seq=${firstPage + 1}`
  });
  targetStart += pageLength;
}
assertEqual(
  window.PerseusSourceLinks.representativeSourceNote(fullEditionWithInterstitialLeaves).url,
  "hw3q22&seq=17",
  "interstitial scan leaves should not split a continuous full edition"
);

assertEqual(
  window.PerseusSourceLinks.representativeSourceNote({ notes: [{ start: 10, stop: 20, url: "without-sequence" }] }).url,
  "without-sequence",
  "tracks without page sequences should retain their first-note fallback"
);
assertEqual(
  window.PerseusSourceLinks.representativeSourceNote({ notes: [] }),
  null,
  "empty tracks should not produce a link note"
);

print("source-link tests passed");
