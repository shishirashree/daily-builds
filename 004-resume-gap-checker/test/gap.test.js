import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { analyze, extractRequirements, alternativeGroups, otherKeywords } from '../src/gap.js';
import { findInSentence } from '../src/match.js';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

test('requirements are tiered by section and wording', () => {
  const reqs = extractRequirements(`Frontend Developer
About us
We run on AWS.
Requirements
- React and TypeScript
- Good communication
Nice to have
- Strong GraphQL skills
Responsibilities
- Work with Figma designs`);
  assert.equal(reqs.get('React').tier, 'must');
  assert.equal(reqs.get('TypeScript').tier, 'must');
  assert.equal(reqs.get('GraphQL').tier, 'nice');
  assert.equal(reqs.get('Figma').tier, 'should');
  assert.equal(reqs.get('Communication').tier, 'nice');
  assert.ok(!reqs.has('AWS'), 'a skill only name-dropped in About us is not a requirement');
  assert.ok(reqs.get('React').importance > reqs.get('Figma').importance);
});

test('the job title counts as a must-have', () => {
  const reqs = extractRequirements('Senior Java Developer\nYou will build services.');
  assert.equal(reqs.get('Java').tier, 'must');
});

test('years attach to the skill they describe', () => {
  const reqs = extractRequirements('Requirements\n4+ years of Python (Django or FastAPI)');
  assert.equal(reqs.get('Python').years, 4);
  assert.equal(reqs.get('Django').years, null);
});

test('alternative groups: "or", slashes, and comma lists ending in or', () => {
  const g = (t) => alternativeGroups(t, findInSentence(t));
  assert.deepEqual(g('Django or FastAPI'), [['Django', 'FastAPI']]);
  assert.deepEqual(g('AWS/GCP/Azure'), [['AWS', 'GCP', 'Azure']]);
  assert.deepEqual(g('React, Vue or Angular'), [['React', 'Vue.js', 'Angular']]);
  assert.deepEqual(g('Python, SQL and Excel'), []);
  assert.deepEqual(g('Python (Django or Flask)'), [['Django', 'Flask']]);
});

test('analyze: missing, phrasing, listed-only and alternatives', () => {
  const jd = `Requirements
- Kubernetes and Kafka in production
- Django or FastAPI
- PostgreSQL`;
  const resume = `Skills
Python, Django, k8s, Postgres
Experience
- Built Django apps on Postgres`;
  const r = analyze(jd, resume);
  assert.deepEqual(r.missing.map((m) => m.name), ['Kafka']);
  const byName = Object.fromEntries(r.matched.map((m) => [m.name, m]));
  assert.equal(byName.FastAPI.coveredBy, 'Django');
  assert.deepEqual(byName.Kubernetes.phrasing, { jd: 'Kubernetes', resume: ['k8s'] });
  assert.equal(byName.Kubernetes.listedOnly, true);
  assert.equal(byName.PostgreSQL.listedOnly, undefined);
  assert.ok(r.score > 0 && r.score < 100);
  assert.deepEqual(r.coverage.must, { matched: 4, total: 5 });
});

test('analyze: perfect match scores 100, empty input is an error', () => {
  assert.equal(analyze('Requirements\nPython and SQL', 'Experience\nPython and SQL every day').score, 100);
  assert.throws(() => analyze('  ', 'resume'), /job description is empty/);
  assert.throws(() => analyze('Python', ''), /resume is empty/);
});

test('analyze warns when the resume has no standard headings', () => {
  const r = analyze('Requirements\nPython', 'I know Python');
  assert.ok(r.warnings.some((w) => /Experience/.test(w)));
});

test('other keywords: repeated domain terms outside the lexicon', () => {
  const jd = `Requirements
- Experience with loan underwriting and credit risk models.
- Build underwriting rules for credit risk.
- Python`;
  const k = otherKeywords(jd, 'Worked on credit risk scorecards in Python');
  const byTerm = Object.fromEntries(k.map((x) => [x.term, x.inResume]));
  assert.equal(byTerm['credit risk'], true);
  assert.equal(byTerm['underwriting'], false);
  assert.ok(!('python' in byTerm), 'lexicon skills are not repeated here');
  assert.ok(!('credit' in byTerm), 'single words covered by a repeated phrase are folded in');
});

test('sample files run end to end', () => {
  const jd = readFileSync(here('../samples/job-backend-engineer.txt'), 'utf8');
  const cv = readFileSync(here('../samples/resume-priya.txt'), 'utf8');
  const r = analyze(jd, cv);
  assert.ok(r.missing.some((m) => m.name === 'Kafka'));
  assert.ok(r.matched.some((m) => m.name === 'Kubernetes' && m.phrasing));
  assert.ok(r.keywords.some((k) => k.term === 'payments' && !k.inResume));
});

test('CLI: report, JSON, --min-score exit code, bad input', () => {
  const cli = here('../cli.js');
  const jd = here('../samples/job-backend-engineer.txt');
  const cv = here('../samples/resume-priya.txt');
  const run = (...a) => spawnSync(process.execPath, [cli, ...a], { encoding: 'utf8' });
  let p = run(jd, cv, '--no-color');
  assert.equal(p.status, 0);
  assert.match(p.stdout, /Match score: \d+%/);
  p = run(jd, cv, '--json');
  assert.equal(typeof JSON.parse(p.stdout).score, 'number');
  assert.equal(run(jd, cv, '--min-score', '99').status, 1);
  assert.equal(run(jd, 'nope.txt').status, 2);
  assert.equal(run(jd).status, 2);
});
