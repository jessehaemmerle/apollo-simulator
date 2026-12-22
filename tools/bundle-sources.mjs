#!/usr/bin/env node
// Packs the listing files of each program into one JSON file, roms/<Program>.sources.json,
// for hosts that cannot serve the two hundred single .agc files. The page asks for the
// single files first and falls back to the bundle. The bundles are not kept in the repository.
import { readFileSync, writeFileSync } from 'node:fs';

const root = new URL('..', import.meta.url);
for (const program of ['Luminary099', 'Comanche055']) {
  const { files: names } = JSON.parse(readFileSync(new URL(`roms/${program}.symbols.json`, root), 'utf8'));
  const files = Object.fromEntries(names.map((name) => [name, readFileSync(new URL(`third_party/Apollo-11/${program}/${name}`, root), 'utf8')]));
  writeFileSync(new URL(`roms/${program}.sources.json`, root), JSON.stringify({ program, files }));
  console.log(`roms/${program}.sources.json: ${names.length} files`);
}
