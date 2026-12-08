#!/usr/bin/env node
// Usage: node cli.js <job.txt> <resume.txt> [--json] [--min-score N]
import { readFileSync } from 'node:fs';
import { analyze } from './src/gap.js';
import { formatReport } from './src/report.js';

const USAGE = `Resume vs job description gap checker

Usage:
  node cli.js <job-description.txt> <resume.txt> [--json] [--min-score N] [--no-color]

  --json         print the full analysis as JSON
  --min-score N  exit with code 1 if the match score is below N (for scripting)
  --no-color     plain output

Use "-" for one of the files to read it from stdin.`;

function main(argv) {
  const args = argv.slice(2);
  if (args.includes('-h') || args.includes('--help')) { console.log(USAGE); return 0; }
  const files = [];
  let json = false, minScore = null, color = process.stdout.isTTY;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--json') json = true;
    else if (a === '--no-color') color = false;
    else if (a === '--min-score') {
      minScore = Number(args[++i]);
      if (!Number.isFinite(minScore)) { console.error('--min-score needs a number'); return 2; }
    } else if (a.startsWith('--')) { console.error(`Unknown option ${a}\n\n${USAGE}`); return 2; }
    else files.push(a);
  }
  if (files.length !== 2) { console.error(USAGE); return 2; }
  let jd, resume;
  try {
    [jd, resume] = files.map((f) => readFileSync(f === '-' ? 0 : f, 'utf8'));
  } catch (e) {
    console.error(`Could not read input: ${e.message}`);
    return 2;
  }
  let result;
  try {
    result = analyze(jd, resume);
  } catch (e) {
    console.error(`Error: ${e.message}`);
    return 2;
  }
  console.log(json ? JSON.stringify(result, null, 2) : formatReport(result, { color }));
  return minScore != null && result.score < minScore ? 1 : 0;
}

process.exitCode = main(process.argv);
