#!/usr/bin/env node
// Targeted, idempotent patch for the tiktokstalk Worker wrapper block that is
// appended to src/commands/stalk/stalk.js after the tiktokstalk-worker-v1 marker.
// Only text after that marker is ever touched.

import { readFileSync, writeFileSync } from 'node:fs';

const FILE = 'src/commands/stalk/stalk.js';
const MARKER = '/* tiktokstalk-worker-v1 */';

const OLD_CANDS = "const cands = [...new Set([raw, raw.replace(/\\s+/g, ''), raw.replace(/\\s+/g, '_')].filter(Boolean))];";
const NEW_CANDS = "const cands = [...new Set([raw, raw.replace(/\\s+/g, ''), raw.replace(/\\s+/g, '_')].filter((c) => c && !/\\s/.test(c)))];";

const OLD_OK = "if (j && j.ok === true) {";
const NEW_OK = "if (j && j.ok === true && (j.nickname || j.followers || j.videosCount)) {";

function countOccurrences(hay, needle) {
  let count = 0;
  let from = 0;
  for (;;) {
    const at = hay.indexOf(needle, from);
    if (at === -1) break;
    count += 1;
    from = at + needle.length;
  }
  return count;
}

const src = readFileSync(FILE, 'utf8');
const markerAt = src.indexOf(MARKER);
if (markerAt === -1) {
  console.error('[patch] marker not found in ' + FILE);
  process.exit(1);
}

const head = src.slice(0, markerAt);
let tail = src.slice(markerAt);

function patchLine(oldLine, newLine, label) {
  const oldCount = countOccurrences(tail, oldLine);
  const newCount = countOccurrences(tail, newLine);
  if (oldCount === 1 && newCount === 0) {
    tail = tail.replace(oldLine, () => newLine);
    console.log('[patch] ' + label + ': replaced 1 occurrence');
    return;
  }
  if (oldCount === 0 && newCount === 1) {
    console.log('[patch] ' + label + ': already patched');
    return;
  }
  console.error('[patch] ' + label + ': unexpected state old=' + oldCount + ' new=' + newCount);
  process.exit(1);
}

patchLine(OLD_CANDS, NEW_CANDS, 'candidates-filter');
patchLine(OLD_OK, NEW_OK, 'worker-hit-acceptance');

const next = head + tail;
if (next === src) {
  console.log('[patch] no changes needed; file already in desired state');
} else {
  writeFileSync(FILE, next, 'utf8');
  console.log('[patch] wrote ' + FILE);
}

const finalText = readFileSync(FILE, 'utf8');
if (!finalText.includes(MARKER)) { console.error('[patch] marker missing after patch'); process.exit(1); }
if (!finalText.includes(NEW_CANDS)) { console.error('[patch] patched candidates line missing'); process.exit(1); }
if (!finalText.includes(NEW_OK)) { console.error('[patch] patched ok-guard line missing'); process.exit(1); }
if (finalText.includes(OLD_OK)) { console.error('[patch] old ok-guard line still present'); process.exit(1); }

finalText.split('\n').forEach((line, i) => {
  if (line.includes('const cands = [...new Set([raw') || line.includes('j.ok === true')) {
    console.log('[patch] line ' + (i + 1) + ': ' + line);
  }
});
console.log('[patch] OK: marker present, both new lines present, old ok-guard gone');
