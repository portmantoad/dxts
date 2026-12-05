// Apple's Vision framework through JavaScript for Automation: nothing compiled or downloaded. Prints JSON: image size
// and each line's words and boxes, in image pixels from the top left.
// Run: osascript -l JavaScript src/calibrate/ocr.js <image>
ObjC.import('Vision');
ObjC.import('Foundation');
ObjC.import('AppKit');

function run(argv) {
  const url = $.NSURL.fileURLWithPath(argv[0]);
  const rep = $.NSBitmapImageRep.imageRepWithContentsOfFile(argv[0]);
  const width = rep.pixelsWide, height = rep.pixelsHigh;
  const request = $.VNRecognizeTextRequest.alloc.init;
  request.recognitionLevel = 0;                 // accurate
  request.usesLanguageCorrection = false;
  const handler = $.VNImageRequestHandler.alloc.initWithURLOptions(url, $({}));
  handler.performRequestsError($([request]), null);
  const box = (r) => ({ x: r.origin.x * width, y: (1 - r.origin.y - r.size.height) * height, width: r.size.width * width, height: r.size.height * height });
  const lines = [];
  const results = request.results;
  for (let i = 0; i < results.count; i++) {
    const obs = results.objectAtIndex(i);
    const cand = obs.topCandidates(1).objectAtIndex(0);
    const text = cand.string.js;
    const words = [];
    const re = /[^\s]+/g;
    let m;
    while ((m = re.exec(text))) {
      const rect = cand.boundingBoxForRangeError($.NSMakeRange(m.index, m[0].length), null);
      if (rect && !rect.isNil()) words.push({ text: m[0], box: box(rect.boundingBox) });
    }
    lines.push({ text, confidence: cand.confidence, box: box(obs.boundingBox), words });
  }
  return JSON.stringify({ width, height, lines });
}
