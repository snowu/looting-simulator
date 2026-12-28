// Validates the hand-curated src/data/patches.ts against git history.
// Usage: node scripts/check-patches.mjs  (or `npm run patches`)
//
// Patch notes are written deliberately, not generated: an entry appears here
// because someone decided players should read it, and several commits can
// share one entry (`also`). This script fails (exit 1) on:
// - an `n` sequence that is not 1..N, newest entry first,
// - a cited commit (hash or `also`) missing from history,
// - a hash that does not start with its short,
// - one commit cited by two entries.
// It warns (exit 0) about commits that are neither cited nor skipped — curate
// them into an entry or give them a skip reason below.
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const SRC = new URL('../src/data/patches.ts', import.meta.url);

// Commits that must never become patch notes. Short hash -> reason.
const SKIP = {
  '4cdf13b': 'link to the other games only',
  '2b2d109': 'PR preview image only',
  'bb30468': 'Patch 142 text only',
  '68a390e': 'PR preview image only',
  '4ea5a58': 'Patch 141 text only',
  '2cb8223': 'Patch 140 text only',
  '5e72c5e': 'Patch 139 text only',
  'd3abd3f': 'PR preview image only',
  'c9711b1': 'fix to unreleased flick to turn (Patch 138)',
  '1a0cb30': 'Patch 138 text only',
  '5398521': 'playtest bot only',
  'adf6395': 'PR preview images only',
  '3b603b7': 'Patch 137 text only',
  '51819f1': 'PR preview image only',
  'd7f02e7': 'Patch 136 text only',
  '626fc17': 'Patch 135 text only',
  '8747e64': 'PR preview image only',
  '34d7e11': 'Patch 132 to 134 text and patch numbers in the docs only',
  '8996d7b': 'Patch 131 text, a skip reason and NEXT.md only',
  '26e02fe': 'Patch 130 text, skip reasons and NEXT.md only',
  '80b5309': 'balance harness and MECHANICS only: the career bench identifies for gear contracts',
  'af0a578': 'Patch 129 text, a skip reason and NEXT.md only',
  '1329ff1': 'backlog design doc only (docs/NEXT.md)',
  '8eed0b3': 'MECHANICS only: records Patch 124',
  '68b015e': 'tests and tooling only: the simulation fuzzer (#126)',
  '7652193': 'docs and tests only: MECHANICS.md generated tables and pointer checks (#124)',
  '2df38ff': 'MECHANICS only: records Patch 123 (#123)',
  'bb08da8': 'refactor only: world.ts split tidy-up and noUnusedLocals (#127); no behaviour change',
  '3aee387': 'refactor only: world.ts split (#127); playtest, bench and table reports byte-identical',
  'd3b8e76': 'refactor only: world.ts split (#127); playtest, bench and table reports byte-identical',
  '20505cc': 'refactor only: world.ts split (#127); playtest, bench and table reports byte-identical',
  '1d35891': 'refactor only: world.ts split (#127); playtest, bench and table reports byte-identical',
  '4406873': 'refactor only: world.ts split (#127); playtest, bench and table reports byte-identical',
  '98e5d7a': 'refactor only: world.ts split (#127); playtest, bench and table reports byte-identical',
  '36d421c': 'refactor only: world.ts split (#127); playtest, bench and table reports byte-identical',
  'a953e8e': 'refactor only: world.ts split (#127); playtest, bench and table reports byte-identical',
  '93dee36': 'refactor only: local renames ahead of the world.ts split (#127)',
  'd9bfb4d': 'refactor only: world.ts split (#127); playtest, bench and table reports byte-identical',
  '34d8a2b': 'refactor only: world.ts split (#127); playtest, bench and table reports byte-identical',
  'fba32ef': 'refactor only: world.ts split (#127); playtest, bench and table reports byte-identical',
  'b5b2676': 'refactor only: world.ts split (#127); playtest, bench and table reports byte-identical',
  'b345dc1': 'refactor only: world.ts split (#127); playtest, bench and table reports byte-identical',
  '4b767bb': 'refactor only: world.ts split (#127); playtest, bench and table reports byte-identical',
  'c756b9f': 'tests only: shared harness and generation-free arenas (#125)',
  'f896de2': 'test speed only: the frame-rate flee test reuses one floor (#133 CI timeout)',
  '1352d12': 'MECHANICS only: records Patch 122 (#120, #122)',
  'f015c35': 'CI workflows only: tests and the patch check now gate PRs and deploy (#119)',
  '80ca5a9': 'docs cleanup only: finished-work docs, logs and PR preview images removed; no player-facing change',
  'b3613a7': 'Patch 116 text and PR screenshot only',
  'c51f649': 'balance harness and MECHANICS only: the career bench',
  '467c2d1': 'Patch 114 text and a skip reason only',
  '99c9854': 'Patch 113 text and a skip reason only',
  'aee12a8': 'Patch 112 text and a skip reason only',
  '30505eb': 'docs, .gitignore and patch-check skip reasons only; no player-facing change',
  '036576c': 'merge of master into the lone King branch; renumbers its patch to 111 only',
  '98cf858': 'Steam assessment doc only (docs/)',
  '692a31d': 'art layout doc only (integration-map.md)',
  'abab780': 'screenshot test harness only; no player-facing change',
  '8f55d77': 'title redesign docs and PR previews only',
  '01cf547': 'merge of master; keeps both title and battlemage patch notes',
  'ec084df': 'title redesign docs and browser screenshots only',
  '8aa1dae': 'merge of master into the Normal rebalance only',
  '4d6b68e': 'art handoff export only; no player-facing change',
  '064945e': 'Oath Stone help toggle and screenshot; a small help-text tidy covered by Patch 61\'s oaths',
  'b7697fb': 'oath offer text sync and Patch 68 curation only',
  '81c5381': 'tests only: the untested draughts',
  '022c790': 'README and CONTRIBUTING only',
  '61bd74a': 'compact forge UI, shipped 2026-09-16 beside Patch 52 before every commit was curated; a note now would read as news',
  'dc1f8af': 'controller support, shipped 2026-09-16 before every commit was curated; later notes (91, 108) already treat it as known',
  'b5370c9': 'reorderable quick bar, shipped 2026-09-16 before every commit was curated; a note now would read as news',
  '9a64d47': 'auto-reload on a new version, shipped 2026-09-16 before every commit was curated; Patch 83 covers updating mid-delve',
  'e6adaf5': 'PR preview screenshots only',
  '5919b9c': 'balance harness only: the King bench and the bot policies it needs',
  'a25c84e': 'PR preview screenshots and GIFs only',
  'b272c8a': 'PR preview screenshots only',
  '494b8ba': 'merge of master into the Meteor branch; renumbers its patch only',
  'ba69444': 'dev-only repeatable Meteor and carving controls in the scratch lab; previews and tests',
  '8dde823': 'documentation only: name the touch rite Cast control',
  '898bad4': 'PR preview screenshots only',
  '46be707': 'PR preview screenshots only',
  'bb229b8': 'PR preview screenshot only',
  'be2b7f2': 'art tooling (placeholder refresh, spritewright groups and alpha rule) and PNG-first shade/sprite-top reads; same pixels today, no player-facing change',
  '590ffd1': 'one-copy art restructure (public/art folders, art:status/alpha, spritewright config); same pixels, no player-facing change',
  '298e810': 'art handoff tooling (npm run art:handoff) and the repo rule for it; no player-facing change',
  '0824878': 'removes an unused art handoff icon',
  '47c916b': 'art handoff export and its tooling only; no player-facing change',
  'f00a6ff': 'rites design doc only (docs/NEXT.md)',
  '95309e2': 'removes an unused PR preview',
  '46c4978': 'PR preview screenshots only',
  '32ba822': 'PR preview screenshot only',
  '7cfa304': 'PR preview screenshot only',
  '76d402b': 'battlemage design doc only (docs/NEXT.md)',
  '386a4dc': 'battlemage design doc only (docs/NEXT.md)',
  e4b42cc: 'battlemage design doc only (docs/NEXT.md)',
  'edbf1d6': 'Patch 90 preview sheet, handoff note and patch_notes.md text; the fix is cited by Patch 90',
  'd0444f8': 'Patch 89 citation and skip reasons only',
  '951d408': 'Patch 89 docs, preview sheets and patch_notes.md text; the icons are cited by Patch 89',
  '7615fda': 'merge of master (#67) into the Patch 89 branch only',
  '44e7329': 'Patch 80 citation only',
  '3ae69b4': 'Patch 80 citation only',
  '7002394': 'Patch 80 citations and a skip reason only',
  '1bd6ae7': 'playtest report diagnostics only; no player-facing change',
  '1edbb8a': 'playtest harness fix only; no player-facing change',
  'b072943': 'Patch 80 citation only',
  '4481560': 'Patch 87 text for offline play (beefb60)',
  'e6157f0': 'Patch 86 text and art docs for the mine timber sets (d8a54b8)',
  '2768ec5': 'Patch 86 citation of the centipede legs (ae2c678) only',
  '84bad7a': 'Patch 86 citation of the shorter mimic legs (5e5df91) only',
  'c7711a1': 'Patch 86 text and art docs for the awake mimic (bb59e65)',
  '3e212a4': 'Patch 86 text and art docs for the chest and mimic (190d93f)',
  '0522c57': 'Patch 86 text and art docs for the Shade (5c38716)',
  '26eeebb': 'handoff doc note on the rejected Spore hunter only',
  'd4013dc': 'revert of the cute Spore hunter (86e0e12); restores the Patch 86 art as it was',
  '86e0e12': 'Spore hunter redraw, reverted in d4013dc; never shipped',
  'd8e3aa7': 'Spore hunter PR sheets, docs and patch_notes.md wording; the art is Patch 86',
  '5e9b602': 'Patch 86 citation of the Spore hunter only',
  '9a8f4a8': 'round-4 PR sheets, chest proposals round 2, docs and patch_notes.md wording; the art is Patch 86',
  'ddcd7e2': 'Patch 86 citation of the Seraph, bone and scroll fixes only',
  '1793a24': 'material colour PR sheet, docs and patch_notes.md wording; the art is Patch 86',
  '9483208': 'Patch 86 citation of the material colours only',
  '4ed5178': 'consumable icon PR sheets, docs and patch_notes.md wording; the art is Patch 86',
  'fa8413d': 'Patch 86 citation of the consumable icons only',
  '7100b45': 'material icon PR sheets, docs and patch_notes.md wording; the art is Patch 86',
  'd2fd458': 'Patch 86 citation of the material icons only',
  'e31a47d': 'mole PR sheet, 3D shot, docs and patch_notes.md wording; the art is Patch 86',
  '9cc8abc': 'Patch 86 citation of the mole claws only',
  '7c969c0': 'handoff doc note on PR image URLs only',
  '06d1fe7': 'handoff doc PR number only',
  'f3b03b5': 'Patch 86 citation of the floor contrast fix only',
  'da516da': 'round-4 3D lab screenshots, handoff doc and patch_notes.md wording; the art is Patch 86',
  'd87e2c8': 'round-4 art review notes, handoff doc, PR before/after sheets and proposal sheets, patch_notes.md text; the art is Patch 86',
  '76726ac': 'merge of #59 onto master; renumbers the art round to Patch 85',
  'cd4a45c': 'PR screenshots only',
  '1c5613a': 'PR screenshots only',
  'aa2418f': 'art handoff doc and pixel painter script; no player-facing change',
  '334f72d': 'handoff doc wording and a .gitignore line; no player-facing change',
  '1c3c74c': 'round-3 art review notes, PR before/after sheets and patch_notes.md text; the art is Patch 85',
  '3b18234': 'PR preview image only',
  '0160bb4': 'PR preview image only',
  '1a09092': 'README screenshots and a Patch 81 citation only',
  '71f65b6': 'Patch 81 citation and PR sheet only',
  '0acf1a9': 'Patch 81 citation and PR sheets only',
  '97dbe12': 'Patch 80 citation and PR screenshot only',
  'f11c809': 'Patch 79 citation and PR screenshot only',
  '0db1248': 'screenshots and the Patch 78 citation only',
  '84f1fe3': 'screenshots and the Patch 78 citation only',
  'e6f218c': 'README screenshot only',
  'e499abe': 'PR screenshots only',
  '908e303': 'Patch 78 citation and PR screenshots only',
  'b1eee2b': 'round-2 art review notes, PR before/after sheets and patch_notes.md text; the art is Patch 77',
  '79bbc2b': 'Patch 76 citation only',
  '5395848': 'art review doc, PR before/after sheets and patch_notes.md text; the art is Patch 76',
  '437f69b': 'refactor: shared tile hash, texture pickers, overlays and gear lookup; no player-facing change',
  '6616b25': 'refactor: loot context, quirk looks and spawn rules moved into data; no player-facing change',
  '06c69f2': 'refactor: blessings, curses, vessels and portals driven from data; no player-facing change',
  '55fd7ab': 'refactor: dead code removed, room and dev-room helpers shared; no player-facing change',
  '3baad71': 'review fixes inside the Patch 69/70 work, before it shipped',
  e791641: 'review fixes inside the Patch 69/70 work, before it shipped',
  c2de059: 'ODDITIES.md correction; no player-facing change',
  '4f1dc2f': 'CONTRIBUTING note for the lab selector; no player-facing change',
  '72986d9': 'dev lab only (forces a strange floor for tuning); the floors themselves are Patch 70',
  '8576acc': 'doc correction to Patch 70 wording; no behaviour change',
  e57d6bf: 'fixes elite preservation inside the Patch 70 work, before it shipped',
  '973e67c': 'save round-trip tests for the Patch 70 fields; no player-facing change',
  '0ea84d1': 'PR art sheets, dev art-sheet grouping and NEXT.md log; no player-facing change',
  d21092c: 'patch-note citation only; the work is cited by Patches 69 and 70',
  aba2f06: 'refactor: biome traits moved onto BiomeDef; no player-facing change',
  fff3442: 'Patch 72 citation and a skip reason only',
  '55e9f88': 'design doc for the run-identity plan; no player-facing change',
  '24754b2': 'refactor: Fight Milk handled as a flask ingredient rather than by id; no player-facing change',
  dfbb942: 'skip reasons and PR screenshots only',
  '8517c39': 'progress tracker update in NEXT.md; no player-facing change',
  'bc3ef6d': 'refactor: oath objectives written once in oathProgress; no player-facing change',
  '3541f56': 'skip reasons and PR screenshot only',
  '2b6c9de': 'PR preview image only',
  '0851582': 'refactor: shared monster-damage tail and a cheaper throne-boundary check; no player-facing change',
  db177c1: 'skip reasons and PR screenshot only',
  e99ce03: 'merge only; stacked branch sync, changes covered by Patches 58 and 59',
  aa2b693: 'PR preview image only',
  c6f02f3: 'skip reasons only',
  d245536: 'patch-note citation only; the fix is cited by Patch 57',
  d7b9416: 'Patch 71 citation for the minimap caching only',
  '9fb9d43': 'PR screenshot only',
  f25027a: 'merge only; stacked branch sync, changes covered by Patches 57 and 58',
  '540b97c': 'refactor: fill/mirror art helpers, art output byte-identical; no player-facing change',
  ba542a7: 'Patch 73 citation, skip reasons and PR screenshot only',
  '9f785e4': 'merge only; stacked branch sync, changes covered by Patches 57-59',
  'f6fc8dd': 'refactor: clamp and manhattan in core/math; no player-facing change',
  'b4474ac': 'skip reasons only',
  'f5d74d0': 'merge only; stacked branch sync, changes covered by Patches 57-59',
  '6825135': 'skip reasons only',
  '5a8faf2': 'Patch 74 citation only',
  c273d42: 'review fixes inside the Patch 74 work, before it shipped',
  a8894b0: 'patch-note skip reasons only',
  '409822a': 'Patch 71 citation, refactor skip reasons and PR previews; no player-facing change',
  '37bffed': 'patch-note citation only; the retune is cited by Patch 57',
  '43b8e65': 'merge only; stacked branch sync, changes covered by Patches 57 and 58',
  c72e04c: 'merge only; stacked branch sync, changes covered by Patches 57-59',
  '9541e89': 'merge only; stacked branch sync, changes covered by Patches 57-60',
  '1c24bdf': 'harness fix only (reproducible bot save id); no player-facing change',
  ed91fa2: 'merge only; stacked branch sync of the harness fix',
  '70da7ee': 'merge only; stacked branch sync of the harness fix',
  '77943fa': 'patch-note commit for Patch 64 that also filled in patch_notes.md; covered by Patch 64',
  a4347f6: 'merge only; healing rework changes covered by Patch 51',
  '1013973': 'merge only; the master forge layout arrives with its own commit',
  '080e186': 'dev art sheet grouping only; the food art is covered by Patch 52',
  'c5e5389': 'merge only; economy and altar changes covered by Patch 46',
  'a818fc6': 'merge only; original changes already curated',
  '53f1d86': 'merge only; original changes are already curated',
  '38727b0': 'dev art-sheet information only',
  '83affdc': 'settings access and fullscreen UI; no gameplay or balance change',
  '01b87d8': 'merge only; map expansion and fog gate covered by original commits',
  'ef582f5': 'preview file housekeeping only',
  'e09cdc1': 'PR preview only',
  'ea2f867': 'dev lab map controls and cosmetic lava visibility/audio; no gameplay or system changes',
  'ee5397d': 'cosmetic biome lighting, vent spacing and prop art; no gameplay or system changes',
  '64cff4f': 'cosmetic lava animation and enemy-art refinement; no gameplay or system changes',
  '03f006f': 'merge only; player-facing changes are covered by their original commits',
  a0df8e0: 'merge only; player-facing changes are covered by their original commits',
  ecd94ef: 'water footsteps and catacomb ambience, no gameplay or system change',
  '4c01267': 'volume and mute settings, outside gameplay/system patch notes',
  '30ecca9': 'item-icon material colors, visual fix only',
  caf74bb: 'PNG asset validation, internal tooling rather than gameplay',
  '425c867': 'exported PNG loading pipeline, no gameplay or system change',
  b469c89: 'prototype scaffolding before the game existed',
  '9aa976a': 'gitignore',
  b609499: 'pre-overhaul prototype mechanics',
  e6ed87f: 'pre-overhaul prototype',
  '2341a45': 'pre-overhaul prototype',
  '5c1831a': 'docs-only MECHANICS.md',
  3869137: 'docs-only boss floor write-up',
  '6c9732c': 'invisible save-migration plumbing',
  'c65c9a5': 'docs-only parked-work write-up',
  '5f0df3a': 'save-format refactor, no player-visible change',
  9481385: 'invisible XSS hardening',
  c78b0c4: 'auth code-box plumbing',
  cbab425: 'ops email template, not in the game',
  efd2933: 'invisible playthrough-identity plumbing',
  c844d0e: 'sync-internals fix, no outward feature',
  8569913: 'hash canonicalization plumbing',
  b85eb34: 'docs-only secret clarification',
  '81f5572': 'day-turn nuance no legit run ever notices',
  '195bbf9': 'cosmetic card restyle, changes nothing you can do',
  '428ced0': 'README and screenshots, not in the game',
  deeb6b6: 'patch-notes feature itself, not a game change',
  '3b4d337': 'docs clarification, not in the game',
  '52ec1ea': 'single study sound, not a note',
  '8daf200': 'app update plumbing, not gameplay',
  '35dbdbd': 'fullscreen toggle chrome, not gameplay',
  '783eee0': 'dev harness + NEXT.md write-up, not gameplay',
  b7a9ca6: 'sprite redraw, cosmetic only',
  cd0b5a3: 'sprite redraw, cosmetic only',
  bb37ebc: 'sprite redraw, cosmetic only',
  '8a78041': 'sprite redraw, cosmetic only',
  '7c530fc': 'sprite redraw, cosmetic only',
  dd95362: 'sprite redraw, cosmetic only',
  '5f67aa4': 'sprite redraw, cosmetic only',
  '2ab1f17': 'sprite redraw, cosmetic only',
  '157f359': 'sprite redraw, cosmetic only',
  b3665fa: 'sprite redraw, cosmetic only',
  '94991ca': 'art handoff export, not in the game',
  '0f2ff8c': 'dev art sheet, a build tool nobody playing can open',
  '0c2b95c': 'dev art sheet contents, not in the game',
  '99a717e': 'dev art sheet contents, not in the game',
  '4d1eb17': 'preview GIFs for a pull request, not in the game',
  '3ae9192': 'the preview GIF generator, not in the game',
  a6a3402: 'notes pipeline rebuild, not a game change',
  // The first difficulty branch, merged and then reverted whole. The feature
  // ships from the second one instead, so these describe nothing a player can
  // reach and the note for it cites 652132b.
  '11f0cb8': 'reverted first difficulty branch, superseded by 652132b',
  '846f204': 'reverted first difficulty branch',
  b73ccf5: 'reverted first difficulty branch',
  '0c3027b': 'merge of the reverted first difficulty branch',
  '5d91673': 'the revert itself, restoring the pre-difficulty game',
  // The cloud-save hardening of the same day, reverted whole after it broke
  // duplicate-save detection and new-save sync. The surviving forge-preview
  // escape is invisible hardening, so neither commit describes anything a
  // player can reach.
  '30b44ad': 'reverted cloud hardening, superseded by af5354d',
  af5354d: 'the revert itself, restoring pre-hardening sync',
  // Weapon-overhaul branch scaffolding: docs, tooling, previews and dev
  // rooms. The gameplay itself is curated as Patch 42 (hash 9c99288).
  '9be384c': 'docs-only MECHANICS write-up, not in the game',
  '8a2542c': 'README controls table, not in the game',
  '7ab99ec': 'balance harness numbers + docs, no game change',
  '70b0af3': 'patch_notes.md draft, not loaded by the game',
  '35142c1': 'preview PNGs for a pull request, not in the game',
  '3f2745a': 'dev combat rooms + tests, not in the game',
  '4b9df45': 'dev console unlock script, not in the game',
  '6f47e36': 'dev unlock script wiring behind DEV, not in the game',
  e044123: 'dev lab arena behind DEV, not in the game',
  f9c9e56: 'art-handoff staging + PR previews, not yet in the game',
  a029e9d: 'preview sheets + dev art-sheet tool for the PR, not in the game',
  '10ef6ff': 'art sync build tool, not in the game',
  a297375: 'test-only parry assumption fix + notes file, not gameplay',
  // This branch's own scaffolding: PR preview art and the master merge.
// The gameplay ships as Patch 44 (hash 4e0a343).
  '9e0f01b': 'preview PNGs for a pull request, not in the game',
  '51b33a9': 'merge of master into the branch; its commits are curated or warned individually',
  e09cdc1: 'preview PNG for a pull request, not in the game',
  ef582f5: 'preview PNG move for a pull request, not in the game',
  // This branch's own scaffolding: patch_notes.md section + Patch 48 entry
  // for Astra's crafting/progression work, and the dev materials helper.
  // The gameplay itself is curated as Patch 48 (hash e01892d).
  '1533b27': 'patch_notes.md section + Patch 48 entry, not loaded by the game',
  '0d7932b': 'dev materials helper behind DEV, not in the game',
  '86b47ff': 'lab mimic/honest chest buttons behind DEV, not in the game',
  '91926de': 'propAt skips wreckage; only reachable by stacking props with the dev lab',
  'cba57be': 'merge of master into the Patch 115 branch; the entry is curated, not the merge',
};

// Commits touching only these files maintain the notes themselves and never
// need a note of their own.
const NOTES_ONLY = new Set(['scripts/check-patches.mjs', 'scripts/generate-patches.mjs', 'src/data/patches.ts']);

const errors = [];
const warnings = [];

const src = readFileSync(SRC, 'utf8');
const entries = [...src.matchAll(/\{ n: (\d+), hash: "([0-9a-f]{40})", short: "([0-9a-f]{7})"(?:, date: "[^"]*", title: "(?:[^"\\]|\\.)*", summary: "(?:[^"\\]|\\.)*", tags: \[[^\]]*\])?(, also: \[([^\]]*)\])?/g)]
  .map((m) => ({
    n: Number(m[1]),
    hash: m[2],
    short: m[3],
    also: [...(m[5] ?? '').matchAll(/"([0-9a-f]{7})"/g)].map((a) => a[1]),
  }));

const N = entries.length;
entries.forEach((e, i) => {
  if (e.n !== N - i) errors.push(`entry ${i + 1} has n:${e.n}, expected ${N - i} (1..${N}, newest first)`);
  if (!e.hash.startsWith(e.short)) errors.push(`${e.short}: hash does not start with short`);
});

const seen = new Map();
for (const e of entries) {
  for (const c of [e.short, ...e.also]) {
    if (seen.has(c)) errors.push(`${c} cited by both ${seen.get(c)} and ${e.short}`);
    else seen.set(c, e.short);
  }
}

let git = true;
const exists = (h) => {
  try {
    execSync(`git cat-file -e ${h}^{commit}`, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};
try {
  execSync('git rev-parse --is-inside-work-tree', { stdio: 'ignore' });
} catch {
  git = false;
}

if (git) {
  for (const e of entries) {
    if (!exists(e.hash)) errors.push(`${e.short}: ${e.hash} not in history`);
    for (const a of e.also) {
      try {
        execSync(`git cat-file -e ${a}^{commit}`, { stdio: 'ignore' });
      } catch {
        errors.push(`${e.short}: also-cited ${a} not in history`);
      }
    }
  }
  // Coverage: every commit is cited, skipped, or notes-only — otherwise it
  // silently misses the scroll.
  const log = execSync('git log --pretty=format:%H%x1f%h', { encoding: 'utf8' }).trim().split('\n');
  const filesOf = (h) => {
    try {
      return execSync(`git show --pretty=format: --name-only ${h}`, { encoding: 'utf8' }).split('\n').filter(Boolean);
    } catch {
      return [];
    }
  };
  for (const line of log) {
    const [hash, short] = line.split('\x1f');
    if (!hash) continue;
    if (seen.has(short)) continue;
    if (short in SKIP) continue;
    if (filesOf(hash).every((f) => NOTES_ONLY.has(f))) continue;
    const subject = execSync(`git show -s --pretty=format:%s ${hash}`, { encoding: 'utf8' });
    warnings.push(`${short} ${subject}`);
  }
} else {
  warnings.push('not a git checkout — history checks skipped');
}

console.log(`${N} patches, ${seen.size} commits cited.`);
for (const w of warnings) console.log(`uncurated: ${w}`);
if (errors.length) {
  for (const e of errors) console.error(`error: ${e}`);
  process.exit(1);
}
console.log(warnings.length ? `${warnings.length} commit(s) need curating or a skip reason.` : 'every commit cited or skipped.');
