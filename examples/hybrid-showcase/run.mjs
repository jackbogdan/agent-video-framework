#!/usr/bin/env node

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runWalkthrough, renderKeynote, validateFilm } from '../../dist/index.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(HERE, 'out');
const CLIPS_DIR = path.join(OUT_DIR, 'clips');
const FILM_OUT = path.join(OUT_DIR, 'film');

const args = new Set(process.argv.slice(2));
const preview = args.has('--preview');
const narrate = args.has('--narrate');

function startFixtureServer(port) {
  const html = fs.readFileSync(path.join(HERE, 'demo-app.html'), 'utf8');
  const server = http.createServer((req, res) => {
    const pathname = (req.url || '/').split('?')[0];
    if (pathname === '/' || pathname === '/demo-app.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

async function main() {
  console.log('1/3 Starting local demo app server on http://127.0.0.1:4179 ...');
  const server = await startFixtureServer(4179);

  try {
    console.log('2/3 Recording real product walkthrough clips (with cursor & action telemetry)...');
    for (const flow of ['deploy', 'rollback']) {
      const scriptPath = path.join(HERE, 'scripts', `${flow}-flow.json`);
      const flowOut = path.join(CLIPS_DIR, flow);
      console.log(`  - Recording ${flow}-flow.json -> ${path.relative(HERE, flowOut)}/demo.mp4`);
      const res = await runWalkthrough(scriptPath, flowOut, {
        narrate: false,
        subtitles: false,
        log: (line) => console.log(`    ${line}`),
      });
      if (res.status !== 'done') {
        throw new Error(`Walkthrough "${flow}" failed with status: ${res.status}`);
      }
    }

    console.log(`3/3 Rendering hybrid showcase film (${preview ? 'preview 960x540@15fps' : 'full 1920x1080@30fps'}${narrate ? ', narrated' : ', silent'})...`);
    const filmPath = path.join(HERE, 'film.json');
    const filmJson = JSON.parse(fs.readFileSync(filmPath, 'utf8'));
    const lint = validateFilm(filmJson);
    for (const issue of lint.issues) {
      console.log(`  ${issue.level.toUpperCase()} ${issue.path}: ${issue.message}`);
    }
    if (!lint.ok) {
      throw new Error('film.json failed validation');
    }

    const rendered = await renderKeynote(filmPath, FILM_OUT, {
      preview,
      narrate,
      subtitles: !args.has('--no-subtitles'),
      log: (line) => console.log(`  ${line}`),
    });
    if (rendered.status !== 'done') {
      throw new Error(`Hybrid film render failed: ${rendered.status}`);
    }

    console.log('\nHybrid showcase complete:');
    console.log(`  Video:         ${rendered.output}`);
    if (rendered.sheet) console.log(`  Contact sheet: ${rendered.sheet}`);
    if (rendered.captions) console.log(`  Captions:      ${rendered.captions}`);
    console.log(`  Duration:      ${rendered.plan?.duration.toFixed(1)}s`);
  } finally {
    server.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
