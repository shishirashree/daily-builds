import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findInSentence } from '../src/match.js';

const names = (t) => findInSentence(t).map((f) => f.name);

test('word boundaries: Java is not JavaScript, C is not C++ or C#', () => {
  assert.deepEqual(names('JavaScript and Java'), ['JavaScript', 'Java']);
  assert.deepEqual(names('C++ and C# developers'), ['C++', 'C#']);
  assert.deepEqual(names('Embedded C, C/C++'), ['C', 'C', 'C++']);
});

test('ambiguous short words are not matched in ordinary prose', () => {
  assert.deepEqual(names('We raised our Series C and own the go-to-market plan'), []);
  assert.deepEqual(names('Go-to-market strategy for the rest of the year'), []);
  assert.deepEqual(names('Experience with Go and gRPC'), ['Go', 'gRPC']);
  assert.deepEqual(names('Please react quickly; R&D background'), []);
  assert.deepEqual(names('Statistical modelling in R and Python'), ['R', 'Python']);
});

test('longest match wins so related skills are not double counted', () => {
  assert.deepEqual(names('React Native apps'), ['React Native']);
  assert.deepEqual(names('SQL Server and PL/SQL'), ['SQL Server', 'SQL']);
  assert.deepEqual(names('Spring Boot services on Node.js'), ['Spring Boot', 'Node.js']);
  assert.deepEqual(names('ASP.NET Core and .NET'), ['.NET', '.NET']);
});

test('aliases, hyphens, plurals and slashes', () => {
  assert.deepEqual(names('k8s, Postgres, CI/CD'), ['Kubernetes', 'PostgreSQL', 'CI/CD']);
  assert.deepEqual(names('scikit learn and test driven development'), ['scikit-learn', 'Unit testing']);
  assert.deepEqual(names('AWS/GCP/Azure'), ['AWS', 'GCP', 'Azure']);
  assert.deepEqual(names('Python-based tooling'), ['Python']);
  assert.deepEqual(names('Built RESTful APIs'), ['REST APIs']);
});

test('surface form is kept for phrasing advice', () => {
  const [f] = findInSentence('Deployed on k8s');
  assert.equal(f.surface, 'k8s');
  assert.equal(f.name, 'Kubernetes');
});
