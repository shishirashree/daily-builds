# Ideas

The backlog of upcoming projects. The daily run builds the top unchecked item, ticks it off, and adds new ideas whenever fewer than 10 remain. Feel free to reorder, delete, or add your own.

## Wanted

- [x] **Bill splitter with minimal settle-up** (Python CLI) — trips and flatmates end up with a tangle of who-owes-whom; compute the fewest transfers to settle everything from a simple expenses CSV. → [001-bill-splitter](001-bill-splitter/)
- [x] **Bank/UPI statement categorizer** (Python) — statements are long and unreadable; auto-categorize transactions with editable rules and print a monthly spend summary + chart. → [002-statement-categorizer](002-statement-categorizer/)
- [x] **Exam timetable clash detector** (TypeScript web app) — students picking electives can't easily see overlapping exams; upload a timetable CSV, pick courses, see clashes and back-to-back days. → [003-exam-clash-detector](003-exam-clash-detector/)
- [x] **Resume vs job description gap checker** (static web app) — job seekers miss keywords that ATS filters look for; paste both texts and see missing skills, ranked by importance. → [004-resume-gap-checker](004-resume-gap-checker/)
- [x] **Downloads folder organizer** (Go CLI) — Downloads becomes chaos; sort files by type/date, detect exact duplicates by hash, with a dry-run preview and undo log. → [005-downloads-organizer](005-downloads-organizer/)
- [x] **Medicine reminder calendar generator** (Python) — tracking doses for elderly family members is error-prone; turn a simple prescription description into an .ics calendar with reminders. → [006-medicine-calendar](006-medicine-calendar/)
- [x] **Broken link checker for Markdown docs** (Node CLI) — docs rot silently; scan a folder of .md files for dead external links, missing local files and bad anchors, with CI-friendly exit codes. → [007-md-link-checker](007-md-link-checker/)
- [x] **Offline expense tracker PWA** (vanilla JS PWA) — most expense apps need accounts and internet; a private installable app that stores data on-device and exports CSV. → [008-offline-expense-tracker](008-offline-expense-tracker/)
- [x] **Study planner with spaced repetition** (Python) — students cram; generate a revision schedule from syllabus topics and exam date using spaced-repetition intervals. → [009-study-planner](009-study-planner/)
- [x] **Water/electricity meter reading tracker** (static web app) — households only notice spikes when the bill arrives; log readings, see daily usage trends and get leak/spike alerts. → [010-meter-tracker](010-meter-tracker/)
- [x] **Library due-date & fine tracker** (Python CLI + SQLite) — small school/community libraries still use registers; track issues, returns, overdue fines and print reminder lists. → [011-library-tracker](011-library-tracker/)
- [x] **Photo EXIF privacy scrubber** (Rust CLI) — photos shared online leak GPS location; strip location and device metadata from a whole folder in one command. → [012-exif-scrubber](012-exif-scrubber/)
- [x] **Recipe scaler & shopping list builder** (static web app) — scaling recipes for different headcounts and merging ingredients is tedious; scale servings, convert units, merge into one list. → [013-recipe-scaler](013-recipe-scaler/)
- [x] **Git commit message linter** (Python, pre-commit hook) — messy commit history is hard to read; enforce Conventional Commits with helpful fix suggestions. → [014-commit-linter](014-commit-linter/)
- [x] **Attendance percentage calculator** (TypeScript web app) — college students need 75% attendance; enter attended/total per subject and see how many classes you can skip or must attend. → [015-attendance-planner](015-attendance-planner/)
- [ ] **Invoice generator for freelancers** (Python → PDF) — small freelancers make invoices by hand in Word; generate clean GST-ready PDF invoices from a YAML file.
- [ ] **CSV data cleaner** (Python CLI) — real-world spreadsheets have trimmed spaces, mixed date formats and duplicates; profile a CSV and auto-fix common problems with a report.
- [ ] **Password policy & breach-pattern checker** (static web app, fully offline) — explain why a password is weak (patterns, dictionary words, keyboard walks) without sending it anywhere.
- [ ] **Job application tracker** (Flask + SQLite) — job seekers lose track of where they applied; track applications, stages, follow-up dates and see a funnel summary.
- [ ] **Readable PDF/Markdown changelog from git** (Node CLI) — writing release notes is a chore; generate grouped release notes from git history between two tags.
- [ ] **Screen-time / focus timer with reports** (browser extension) — Pomodoro with a daily report of focused vs distracted time on configurable sites.
- [ ] **Room/lab booking conflict checker** (Python + FastAPI) — departments double-book shared rooms; simple API + page to book slots with conflict detection.
- [ ] **Subscription tracker** (static web app) — forgotten auto-renewals waste money; list subscriptions, see monthly/yearly totals and upcoming renewal dates.
- [ ] **Log file analyzer** (Go CLI) — finding errors in large server logs is slow; summarize status codes, top error messages, slow endpoints and traffic per hour.
- [ ] **Bus/route fare & time comparison** (Python) — compare multi-leg routes from a timetable dataset to find the fastest or cheapest journey (graph shortest path).
- [ ] **Accessible color contrast checker** (static web app) — many sites fail WCAG contrast; check color pairs, suggest the nearest accessible alternatives, check a whole palette.
- [ ] **Duplicate contact merger** (Python) — phone contact exports are full of duplicates; merge vCard/CSV contacts by normalized phone numbers and fuzzy names.
- [ ] **Loan EMI & prepayment planner** (TypeScript web app) — borrowers don't see how prepayments change total interest; amortization table with prepayment scenarios compared side by side.
- [ ] **Markdown to slide deck converter** (Node CLI) — quickly turn notes into a self-contained HTML presentation with keyboard navigation.
- [ ] **Website uptime & SSL expiry monitor** (Python, GitHub Actions) — small sites go down or let certificates expire unnoticed; scheduled checks that open an issue on failure.
