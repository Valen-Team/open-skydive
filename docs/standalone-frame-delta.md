# Experimental standalone observation deltas

This optional MCP observation mode reduces repeated visual and OCR work for a
client that retains previously received screen state. It does not change how
desktop actions are proposed, approved, or executed.

## Client contract

- The feature is explicit opt-in: call `skydive_observe` with
  `include_ocr: true, frame_delta: true`. Without explicit opt-in the existing
  result remains unchanged. It is supported only for native standalone
  capture, not a shared desktop bridge or a caller-supplied image.
- The first call (or any call without known base IDs) returns a self-contained
  full observation. In later calls send `base_frame_ids` only for frames whose
  complete state the client can still reconstruct. Never fabricate IDs.
- The trailing text item contains the normal observation metadata and a
  `frame_delta` object. Its `kind` is:
  - `full`: one independent image, complete current OCR boxes, no base ID.
  - `delta`: ordered PNG image items, with rectangles in the same order in
    `rects`. Copy each patch into the named `baseFrameId` image at `x,y` in
    full-screen pixel coordinates. Return metadata contains all current OCR
    boxes, not only the changed boxes. Use item-level MIME types; the metadata
    MIME type describes the original screenshot.
  - `unchanged`: no image or OCR boxes; reuse the named acknowledged base
    image and boxes.
- All variants include a new `frameId`, full pixel dimensions, `ocrMode`
  (full, region, reuse), and `scannedPixels`. This is a unique server-generated
  reference, not a global content address. If the client lost its context or
  cannot apply the patches, omit base IDs or set `frame_delta: false` for a
  conventional full observation.
- Never treat cached screen state, OCR text or a frame ID as an approval.
  Obtain a fresh full observation for consequential operations. Existing
  bridge scope restrictions, approvals, guide-only mode, cancellation and
  actual execution checks are unchanged.

## Local implementation

The server compares decoded RGBA pixels in fixed tiles and merges adjacent
changed tiles. Among acknowledged recent bases in the same OCR language it
chooses the smallest dirty area; an exact unchanged match avoids OCR. The
region OCR planner pads changed rectangles, expands across intersecting old
text boxes, removes stale boxes and remaps crop-relative OCR coordinates to
the full-frame coordinate system. Large changes, geometry changes, invalid
boxes or crop-edge text cause a full scan. OCR is inherently heuristic: even
pixel-exact change detection cannot guarantee identical recognition with a
full scan. The client can always refresh fully.

The wire encoding uses the original full image or lossless PNG patches,
whichever serialized tool-result JSON is smaller. The latter reconstruct
the server's decoded pixel frame; different JPEG decoders may have rounding
differences. The planner encodes the exact candidate patches before OCR and compares the
serialized results with the same common OCR field omitted. If the patches
cannot win, it scans the original full image once and returns an independent
frame with full OCR. Otherwise the encoded regions are reused for OCR and
transmission, and exact final wire-size comparison remains a defensive check.
This does not measure model tokens.

The opt-in codec uses local Python 3 and Pillow to decode screen images and
Node's built-in zlib/crypto to encode patches and identify frames. It adds
no npm packages, installs nothing automatically, makes no network requests,
and writes no images to disk. If the optional codec is unavailable or fails,
the legacy full result is returned. Python and Pillow must be installed
from trusted OS-managed or pre-existing environments; the feature is not
enabled on installations without them. Local decoder limits: 10 MiB encoded
input, 16 megapixels decoded, 10-second child deadline.

Frame history is process-local, bounded to 10 frames and 96 MiB of retained
RGBA data (not total process RSS); OCR history is limited to 10 entries with
the existing OCR box limit. Bases expire after 120 seconds; inactivity also
clears the cache after 120 seconds. Non-delta observations and stop clear
history. An overlapping observation invalidates an in-flight delta context;
aborted/failed observations cannot publish a new frame reference. No state
crosses OCR language, shared-desktop scope or process boundaries.

## Tests

Run the generated fixtures and existing observation/security regressions:

```sh
node tests/frame-delta.test.mjs
node tests/frame-delta-codec.test.mjs
node tests/ocr-region-delta.test.mjs
node tests/ocr-observe-delta.test.mjs
node tests/mcp.test.mjs
node tests/mcp-hardening.test.mjs
node tests/ocr.test.mjs
node tests/ocr-cache.test.mjs
```

The optional-codec tests skip when Python/Pillow are unavailable. No real
screenshots, account state, or external-model calls are needed.
