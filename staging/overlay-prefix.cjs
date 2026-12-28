// Deployment-only adaptation for the pinned NodeCG 2.8 image. Its HTTP router
// stays unchanged; the gateway strips /overlay, while socket metadata must
// advertise the browser-facing graphic/asset URLs for registration to match.
const fs = require('node:fs');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const path = '/opt/nodecg/dist/server/bootstrap.js';
const originalChecksum = '00fc8801036154f275ea7a0ab91d9912d5f13620588f73a35f0c266a87f27ce3';
const replacements = [
  ['url: `/assets/${parts[0]}/${parts[1]}/${encodeURIComponent(parsedPath.base)}`',
   'url: `/overlay/assets/${parts[0]}/${parts[1]}/${encodeURIComponent(parsedPath.base)}`'],
  ['url: `/bundles/${manifest.name}/graphics/${graphic.file}`',
   'url: `/overlay/bundles/${manifest.name}/graphics/${graphic.file}`'],
];
const checksum = source => crypto.createHash('sha256').update(source).digest('hex');
let source = fs.readFileSync(path, 'utf8');
// A restart reuses its writable image layer. Reverse our two exact edits to
// validate that the underlying pinned runtime has not otherwise changed.
let unpatched = source;
for (const [before, after] of replacements) unpatched = unpatched.replace(after, before);
assert.equal(checksum(unpatched), originalChecksum, 'Unexpected NodeCG bootstrap; refusing URL-prefix adaptation');
for (const [before, after] of replacements) {
  assert.equal(unpatched.split(before).length, 2, 'Expected exactly one matching NodeCG URL');
  unpatched = unpatched.replace(before, after);
}
if (source !== unpatched) fs.writeFileSync(path, unpatched);
require('/opt/nodecg/index.js');
