# Resume vs Job Description Gap Checker

**Live demo:** https://shishirashree.github.io/daily-builds/004-resume-gap-checker/

Paste a job post and your resume. See which skills the post asks for that your resume doesn't show, ranked by how hard the post asks for them, plus the wording fixes that literal keyword filters (ATS) trip on.

## The problem

Most applications to mid-size and large companies go through an applicant tracking system before a person reads them. Recruiters search and filter those systems by keyword. So a resume that says `k8s`, `Postgres` and `RESTful services` can lose to one that copies the post's `Kubernetes`, `PostgreSQL` and `REST APIs`, even with the same experience behind it.

Job seekers know they should tailor each resume, but comparing a 40-line job post against a 2-page resume by eye is slow and unreliable:

- Which of the 25 things in the post actually matter? "Must have 3+ years of Python" and "exposure to Terraform is a plus" are not equal.
- Is "Django or FastAPI" satisfied by Django? (Yes.)
- You listed Docker under Skills, but no bullet shows you using it. A recruiter notices.

Free online "resume scanners" exist, but most want your resume uploaded to their servers, gate the useful parts behind sign-ups, and don't show their reasoning.

## How this solves it

1. **Reads the job post's structure.** It finds sections (Requirements, What you'll do, Nice to have, About us, Benefits…) and wording cues ("must", "strong", "3+ years" vs "a plus", "familiarity with", "exposure to") and weights each mention. The job title counts as a must-have. Skills only name-dropped in "About us" are ignored.
2. **Recognises ~170 skills in many spellings** (`k8s` → Kubernetes, `Postgres` → PostgreSQL, `CI/CD` ↔ `continuous integration`, `ReactJS`, `sklearn`…) across software, data, design, marketing, finance and Indian business tools like Tally and GST. Matching is word-boundary aware: `Java` ≠ `JavaScript`, `Series C funding` is not the C language, `go-to-market` is not Go, "the rest of the team" is not REST, and `React Native` isn't also counted as `React`.
3. **Ranks the gaps** into Must have / Important / Nice to have, each with the sentence from the post that asked for it, how many years it asked for, and how much adding it would raise your score.
4. **Flags quick wins on skills you do have:**
   - *wording*: the post says `Kubernetes`, you wrote `k8s` → use the post's term;
   - *listed only*: the skill is in your Skills block but no Experience/Project bullet shows it;
   - *alternatives*: "Django or FastAPI", "AWS/GCP/Azure", "React, Vue or Angular" are satisfied by any one.
5. **Finds other words the post repeats** that aren't in the skill list ("payments", "settlement", "credit risk") and tells you if your resume echoes them.

The score is the share of the post's *weighted* asks your resume covers, not a count, so missing one must-have costs more than missing three nice-to-haves.

## Features

- Vanilla JavaScript ES modules with **zero dependencies**; the same `src/` modules power the CLI and the web page
- Web page: live results as you type, a marked-up copy of the job post (have / missing / worded differently), upload `.txt` or `.pdf` (PDF text extracted in your browser with pdf.js, loaded only when you upload one)
- CLI: readable report, `--json` for scripting, `--min-score N` exit code to gate a batch of tailored resumes
- Nothing leaves your machine: no server, no account, no tracking
- Warnings when the resume has no standard Experience/Projects headings (ATS parsers rely on them) or looks truncated from a PDF copy-paste

## Run it

Requires Node 18+. No `npm install` needed.

```bash
cd 004-resume-gap-checker
npm test                    # 20 tests: matching, section/cue parsing, scoring, CLI

# Compare the sample job post and resume
node cli.js samples/job-backend-engineer.txt samples/resume-priya.txt

# Your own files; JSON output; fail (exit 1) if the score is under 70
node cli.js job.txt my-resume.txt --json
node cli.js job.txt my-resume.txt --min-score 70

# Pipe a resume in from another tool (e.g. pdftotext)
pdftotext my-resume.pdf - | node cli.js job.txt -
```

Web version: open the live demo, or serve this folder (`python3 -m http.server`) and open `index.html`. ES modules don't load from `file://`.

The sample job post (Ledgerly) and resume (Priya Sharma) in `samples/` are made up.

## Example output

```
$ node cli.js samples/job-backend-engineer.txt samples/resume-priya.txt
Match score: 65%  (share of the job's weighted asks your resume covers)
Must-haves 9/12 · Important 2/4 · Nice-to-haves 2/7

MISSING (10) — ranked by how much the job asks for them
  MUST HAVE
  ✗ schema design [Databases, weight 4.5]
      "Strong SQL skills and hands-on experience with PostgreSQL: schema design, indexing, query tuning."
  ✗ distributed systems [Backend, weight 4.5]
      "Solid understanding of distributed systems, idempotency and message queues."
  ✗ integration tests [Testing & quality, weight 3]
      "Experience writing unit tests and integration tests"
  IMPORTANT
  ✗ reconciliation [Business & finance, weight 4.75]
  ✗ Kafka [Messaging, weight 2]
  ...

MATCHED (13)
  ✓ Python [must have]
  ✓ Django [must have]
  ✓ FastAPI [must have]  covered: the job accepts Django instead
  ✓ PostgreSQL [must have]  write "PostgreSQL" (you wrote "postgres")
  ✓ SQL [must have]  only listed, not shown in experience/projects
  ✓ CI/CD [must have]  write "CI/CD" (you wrote "continuous integration")
  ✓ Docker [must have]  only listed, not shown in experience/projects
  ✓ Kubernetes [must have]  write "Kubernetes" (you wrote "k8s"); only listed, not shown in experience/projects
  ...

OTHER RECURRING TERMS IN THE JOB POST — domain words worth echoing if true
  ✗ payments ×5
  ✗ settlement ×3
  ✗ upi ×2
```

## How it works

| File | What it does |
|---|---|
| `src/lexicon.js` | Skill list: canonical name, category, aliases. `"=Go"` means case-sensitive; a RegExp handles the truly awkward ones (C, R). |
| `src/match.js` | Compiles aliases to boundary-aware regexes; finds mentions in a sentence, longest match first, no overlaps. |
| `src/text.js` | Splits a document into sentences tagged with their section; heading detection for job posts and resumes; wording cues; "N+ years"; a tiny stemmer. |
| `src/gap.js` | `extractRequirements` (weights + tiers), `indexResume`, `analyze`, alternative groups, other recurring terms. |
| `src/report.js`, `cli.js` | Terminal report and argument handling. |
| `index.html` | The web page; imports the same modules. |

**Weighting.** Each mention scores `section weight × cue multiplier`: title 3, Requirements 3, Responsibilities 2, untitled text 1.5, Nice to have 1, About us 0.25, Benefits 0; "strong/must/3+ years" ×1.5, "a plus/familiarity/exposure" ×0.5 (a "nice to have" cue wins if both appear). One sentence can add at most 4.5. Soft skills are multiplied by 0.4, because every post lists them and filters rarely rank on them. A skill is a **must have** if it appears in the title or Requirements, or with a strong cue, or its total weight reaches 6; **nice to have** if every mention is in a nice-to-have section or sentence.

## Limitations

- It only knows the skills in its lexicon (about 170 skills, 500+ spellings). Anything else shows up only through "other recurring terms", and only if the post repeats it.
- It matches words, not meaning. "Built the payment ledger" won't count as "accounting". Synonyms that aren't in the lexicon are missed.
- Heading detection expects common headings. Unusual ones ("The good stuff") fall back to a neutral weight.
- PDF extraction depends on the PDF having real text. Scanned resumes need OCR first, and two-column layouts can come out in a jumbled order (the matching still works, but section detection may not).
- A high score is not a verdict on fit. Don't add skills you can't defend in an interview; the route view says so too.

## Ideas to extend this

1. **Bullet rewriter hints**: for each "listed only" skill, suggest where in your Experience section it could go by finding bullets that mention related skills (Docker next to "deployed", "Jenkins").
2. **Compare many posts**: paste 10 job posts for the same role and aggregate the gaps, to see which missing skill is worth learning first across the market.
3. **Custom lexicon**: let users add their own field's terms (nursing, civil engineering, law) as a small JSON file, and merge it with the built-in list.
