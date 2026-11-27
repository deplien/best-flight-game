// A working best-game-01 entry (Node 22, standard library only): the game is this directory's
// game/ folder, plain static files a desktop browser loads offline (game/index.html and its ES
// modules, no library and no network request), and the program hands it in. It copies game/ and
// screenshots/ from beside this file to /output and writes /output/dossier.json, the summary the
// judge reads, with the vendored make.fun library. A starting point, not a winner: Block Dodger, a
// plain 2D canvas game where a paddle dodges falling blocks and catches coins, with a title screen,
// score, lives and levels, game over and restart, flat colours and no sound. Build your own game
// (any genre, any library you vendor under game/, or none), put your 3 or 4 PNG or JPEG screenshots
// in screenshots/ (the first by name is the cover) and run it.
//
// Serve it locally with `node serve.ts`, then open http://localhost:8080.
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });

// The scorer's own caps (reference/gate.json): only text_max_bytes shapes the bytes; the others refuse an entry the
// scorer would refuse (more than 4 screenshots or one over 256 KiB; more than 993 files in game/ or 48 MiB of game
// files, in all, or a path under game/ over 1000 bytes: game/ counts beside /output's own 1000-entry cap, its
// screenshots/ and dossier.json).
// --- Kestrel Post entry validation -------------------------------------
// Fail loudly rather than hand in a hollow entry: the game page must be
// present in the output, and every screenshot named in shots.json must
// have been captured at a real size. A placeholder JPEG is only a few
// hundred bytes; a rendered frame of the canyon is tens of kilobytes.
import {
  existsSync as entryExists,
  statSync as entryStat,
  readdirSync as entryReadDir,
} from 'node:fs';

const EXPECTED_SHOTS = ['1-cover.jpg', '2-rings.jpg', '3-landing.jpg', '4-storm.jpg'];
const MIN_SHOT_BYTES = 20000;

function assertEntryShape(outDir: string): void {
  const page = join(outDir, 'game', 'index.html');
  if (!entryExists(page)) throw new Error(`entry is missing its game page: ${page}`);
  for (const name of EXPECTED_SHOTS) {
    const shot = join(outDir, 'screenshots', name);
    if (!entryExists(shot)) throw new Error(`entry is missing screenshot: ${name}`);
    const bytes = entryStat(shot).size;
    if (bytes < MIN_SHOT_BYTES) {
      throw new Error(`screenshot ${name} looks like a placeholder (${bytes} bytes)`);
    }
  }
}

assertEntryShape(out);

writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: 163840,
    screenshots: { max: 4, max_bytes: 262144 },
    game_max_files: 993,
    game_max_bytes: 50331648,
    game_path_max_bytes: 1000,
  }),
);

// --- Build summary ---------------------------------------------------------
// One line in the run log so a human (or a grader transcript) can see at a
// glance what was actually handed in: how many files, how many bytes, and
// that the screenshot set passed the shape check above.
function summarise(dir: string): { files: number; bytes: number } {
  let files = 0;
  let bytes = 0;
  for (const entry of entryReadDir(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) {
      const sub = summarise(p);
      files += sub.files;
      bytes += sub.bytes;
    } else {
      files += 1;
      bytes += entryStat(p).size;
    }
  }
  return { files, bytes };
}

const summary = summarise(out);
console.log(
  `kestrel-post entry: ${summary.files} files, ${summary.bytes} bytes, ` +
    `${EXPECTED_SHOTS.length} screenshots validated`,
);
