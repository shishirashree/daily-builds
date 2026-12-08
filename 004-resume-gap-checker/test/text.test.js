import { test } from 'node:test';
import assert from 'node:assert/strict';
import { segment, detectHeading, cueOf, yearsIn, splitSentences, stem } from '../src/text.js';

test('JD headings set the section, including inline "Heading: content"', () => {
  const s = segment(`Data Analyst
About us
We are a startup.
Requirements: SQL and Excel
- Tableau dashboards
Nice to have
- Python`, 'jd');
  assert.deepEqual(s.map((x) => [x.text, x.section]), [
    ['Data Analyst', 'title'],
    ['We are a startup.', 'about'],
    ['SQL and Excel', 'required'],
    ['Tableau dashboards', 'required'],
    ['Python', 'preferred'],
  ]);
});

test('heading detection ignores ordinary sentences and handles markdown', () => {
  assert.equal(detectHeading('## Preferred Qualifications', 'jd').kind, 'preferred');
  assert.equal(detectHeading("**What you'll do**", 'jd').kind, 'responsibilities');
  assert.equal(detectHeading('About the role', 'jd').kind, 'responsibilities');
  assert.equal(detectHeading('Requirements of the project were gathered from users and documented.', 'jd'), null);
  assert.equal(detectHeading('WORK EXPERIENCE', 'resume').kind, 'experience');
  assert.equal(detectHeading('Technical Skills:', 'resume').kind, 'skills');
});

test('cues: nice-to-have beats strong; years count as strong', () => {
  assert.equal(cueOf('Strong Kafka experience is a plus').cue, 'preferred');
  assert.equal(cueOf('Must know SQL').cue, 'strong');
  assert.equal(cueOf('2+ yrs with React').cue, 'strong');
  assert.equal(cueOf('Work with designers').cue, null);
});

test('years parsing', () => {
  assert.equal(yearsIn('3+ years of Python').years, 3);
  assert.equal(yearsIn('2-4 yrs experience').years, 2);
  assert.equal(yearsIn('minimum 5 years in Java').years, 5);
  assert.equal(yearsIn('Python 3.11'), null);
});

test('sentence splitting and stemming', () => {
  assert.deepEqual(splitSentences('• Built APIs. Wrote tests; deployed'), ['Built APIs.', 'Wrote tests', 'deployed']);
  assert.deepEqual(splitSentences('Used Node.js and Vue.js daily'), ['Used Node.js and Vue.js daily']);
  assert.equal(stem('deployments'), stem('deploying'));
  assert.equal(stem('settlements'), stem('settlement'));
});
