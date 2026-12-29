// MELTWATER — entry for make.fun's "Make the best curling game"
// bounty (Node 22, standard library only).
//
// Every stone melts a channel the next stone must ride or fight.
// Sliding stones carve meltwater channels (a melt grid with a flow
// direction per wet cell); later stones are carried and steered by
// channels they ride, dragged and deflected by channels they cross,
// and sweeping refreezes the water ahead of a stone, leaving a brush
// trail. Channels that feed a named crack open it, and an open crack
// swallows slow stones. The tour: 18 named lakes, 36 named ice
// features, 24 rival skips, 10 ends, hammer rule, free guard zone.
//
// The game lives in game/: plain static files a desktop browser loads
// offline. This program hands the entry in: it copies game/ and
// screenshots/ from beside this file to /output and writes
// /output/dossier.json with the vendored make.fun library. Outside
// the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
// Play it locally with `node serve.ts`, then open http://localhost:8080.

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
}

// The scorer's caps for this bounty: 3-4 screenshots of at most
// 256 KiB, a game/ tree of at most 993 entries and 48 MiB, paths of
// at most 1,000 bytes, and a dossier text of at most 160 KiB.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

try {
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
  console.log('dossier.json written to', out);
} catch (err) {
  if (err instanceof DossierError) {
    console.error('main.ts: no dossier.json written:', err.message);
    process.exitCode = 1;
  } else {
    throw err;
  }
}
