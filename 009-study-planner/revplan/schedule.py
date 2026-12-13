"""Turn a Syllabus into a day-by-day study plan with spaced-repetition reviews.

The plan is built by simulating every day from the start date to the last exam:

1. On the eve of an exam, that subject gets a recap sitting covering all its topics.
2. Reviews that are due (or overdue) come next. A review that does not fit today
   rolls to tomorrow, and the following interval is counted from the day it was
   actually done, exactly like a flashcard app.
3. Whatever time is left goes to new topics. Subjects are interleaved (one sitting
   each per round, the most loaded subject first) while there is slack; as soon as
   any subject's remaining work gets close to the time left before its exam, the
   planner switches to earliest-deadline-first, which is the order that meets
   deadlines whenever that is possible at all.

Nothing new is started on the exam eve (that is recap day), nor in the last
`buffer` days before the exam
unless it would otherwise not be covered (those sittings are marked "squeezed").
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime, timedelta

from .parse import Syllabus, SyllabusError, Topic

SCALE = {"easy": 1.4, "medium": 1.0, "hard": 0.7}   # interval multipliers
REVIEW_SHARE = [0.3, 0.2, 0.15, 0.15, 0.1]          # review length vs learning time
MIN_REVIEW, MIN_CHUNK, RECAP_PER_TOPIC = 15, 25, 10
PRACTICE_WINDOW, MIN_PRACTICE, MAX_PRACTICE = 10, 45, 120  # spare time before an exam -> past papers
PRESSED = 0.85        # need/available ratio at which we switch to deadline order
REVIEW_LOAD = 0.75    # share of a day assumed free for new topics when estimating


@dataclass
class Session:
    day: date
    kind: str                 # "learn" | "review" | "recap" | "practice"
    subject: str
    topic: str | None
    minutes: int
    part: int = 1
    parts: int = 1
    review_no: int = 0
    late: int = 0             # days a review slipped past its due date
    squeezed: bool = False    # new topic inside the exam buffer
    start: datetime | None = None

    @property
    def end(self) -> datetime:
        return self.start + timedelta(minutes=self.minutes)

    def label(self) -> str:
        if self.kind == "recap":
            return f"Exam-eve recap: {self.subject}"
        if self.kind == "practice":
            return f"Past paper / mixed questions: {self.subject}"
        if self.kind == "review":
            return f"Review #{self.review_no}: {self.topic}"
        part = f" ({self.part}/{self.parts})" if self.parts > 1 else ""
        return f"Learn: {self.topic}{part}"


@dataclass
class Day:
    day: date
    capacity: int
    sessions: list[Session] = field(default_factory=list)
    exams: list[str] = field(default_factory=list)
    off: bool = False

    @property
    def used(self) -> int:
        return sum(s.minutes for s in self.sessions)


@dataclass
class TopicPlan:
    topic: Topic
    learned_on: date | None = None
    reviews: list[date] = field(default_factory=list)


@dataclass
class SubjectPlan:
    name: str
    exam: date
    last_learn: date
    topics: int = 0
    learn_minutes: int = 0
    review_minutes: int = 0
    recap_minutes: int = 0
    practice_minutes: int = 0
    finished: date | None = None
    uncovered: list[str] = field(default_factory=list)
    uncovered_minutes: int = 0
    squeezed: int = 0

    @property
    def status(self) -> str:
        if self.uncovered:
            return "short"
        return "squeezed" if self.squeezed else "on track"


@dataclass
class Plan:
    syllabus: Syllabus
    start: date
    days: list[Day]
    subjects: dict[str, SubjectPlan]
    topics: list[TopicPlan]
    warnings: list[str]

    @property
    def available(self) -> int:
        return sum(d.capacity for d in self.days)

    @property
    def planned(self) -> int:
        return sum(d.used for d in self.days)

    def sessions(self):
        for d in self.days:
            yield from d.sessions


def interval(intervals: list[int], k: int, difficulty: str) -> int:
    """Days until review number k+1, for a topic of this difficulty."""
    base = intervals[min(k, len(intervals) - 1)]
    return max(1, round(base * SCALE[difficulty]))


def review_minutes(learn: int, k: int, session: int) -> int:
    share = REVIEW_SHARE[min(k, len(REVIEW_SHARE) - 1)]
    return min(session, max(MIN_REVIEW, 5 * round(learn * share / 5)))


def build_plan(syl: Syllabus, today: date) -> Plan:
    st = syl.settings
    start = st.start or today
    warnings: list[str] = []
    for subject in {t.subject for t in syl.topics}:
        if syl.exams[subject] <= start:
            raise SyllabusError(f"the {subject} exam ({syl.exams[subject]:%d %b %Y}) is not after the start date ({start:%d %b %Y})")
    used_subjects = list(dict.fromkeys(t.subject for t in syl.topics))
    for name in syl.exams:
        if name not in used_subjects:
            warnings.append(f"{name} has an exam date but no topics, so it is not planned.")
    subjects = {
        s: SubjectPlan(s, syl.exams[s], syl.exams[s] - timedelta(days=max(st.buffer + 1, 2))) for s in used_subjects
    }
    end = max(syl.exams[s] for s in used_subjects)

    days: list[Day] = []
    d = start
    while d <= end:  # through the last exam day, so the calendar shows it
        exams_today = [s for s in used_subjects if syl.exams[s] == d]
        cap = 0 if d in st.off else round(st.hours[d.weekday()] * 60)
        if exams_today:
            cap //= 2  # an exam day is not a full study day
        days.append(Day(d, cap, exams=exams_today, off=d in st.off or cap == 0))
        d += timedelta(days=1)
    cap_by_day = {x.day: x.capacity for x in days}

    plans = {id(t): TopicPlan(t) for t in syl.topics}
    pending: dict[str, list[list]] = {s: [] for s in used_subjects}  # [topic, minutes left, chunks]
    reviews: list[dict] = []

    dropped = [0]

    def schedule_review(t: Topic, done: date, k: int, into: list) -> None:
        due = done + timedelta(days=interval(st.intervals, k, t.difficulty))
        if due < syl.exams[t.subject] - timedelta(days=1):  # the recap covers the eve
            into.append({"topic": t, "due": due, "k": k, "min": review_minutes(t.minutes, k, st.session)})

    for t in syl.topics:
        subjects[t.subject].topics += 1
        if t.learned:
            plans[id(t)].learned_on = t.learned
            schedule_review(t, t.learned, 0, reviews)
        else:
            pending[t.subject].append([t, t.minutes, []])

    for day in days:
        d, left = day.day, day.capacity
        # 1. exam-eve recaps
        for s in used_subjects:
            if syl.exams[s] - timedelta(days=1) == d:
                want = min(180, max(30, RECAP_PER_TOPIC * subjects[s].topics))
                got = min(want, left)
                if got < want:
                    warnings.append(f"Only {fmt(got)} is free on {d:%a %d %b} for the {s} exam-eve recap (wanted {fmt(want)}).")
                if got >= MIN_REVIEW:
                    day.sessions.append(Session(d, "recap", s, None, got))
                    subjects[s].recap_minutes += got
                    left -= got
        # 2. due and overdue reviews, oldest first. If some topic would otherwise never be
        #    learned at all, reviews may only take half of the day and the rest roll over.
        open_subjects = [s for s in used_subjects if pending[s] and d < syl.exams[s] - timedelta(days=1)]
        at_risk = open_subjects and max(_pressure(d, open_subjects, pending, subjects, cap_by_day, 1.0)[1].values()) >= 1
        budget = left // 2 if at_risk else left
        reviews.sort(key=lambda r: (r["due"], syl.exams[r["topic"].subject]))
        kept, spawned = [], []
        for r in reviews:
            t = r["topic"]
            if r["due"] > d:
                kept.append(r)
            elif d >= syl.exams[t.subject] - timedelta(days=1):
                dropped[0] += 1  # kept slipping until the recap; the recap covers it
            elif r["min"] <= budget:
                budget -= r["min"]
                day.sessions.append(Session(d, "review", t.subject, t.name, r["min"], review_no=r["k"] + 1, late=(d - max(r["due"], start)).days))
                plans[id(t)].reviews.append(d)
                subjects[t.subject].review_minutes += r["min"]
                left -= r["min"]
                schedule_review(t, d, r["k"] + 1, spawned)
            else:
                kept.append(r)
        reviews = kept + spawned
        # 3. new topics
        if open_subjects and left >= MIN_CHUNK:
            left = _learn(d, left, day, open_subjects, pending, subjects, plans, syl, cap_by_day, schedule_review, reviews)
        # 4. spare time close to an exam whose topics are all learned: practise under exam conditions
        for s in sorted(used_subjects, key=lambda s: syl.exams[s]):
            gap = (syl.exams[s] - d).days
            cap = sum(t.minutes for t in syl.topics if t.subject == s) - subjects[s].practice_minutes
            if min(left, cap) >= MIN_PRACTICE and not pending[s] and 1 < gap <= PRACTICE_WINDOW:
                take = min(left, MAX_PRACTICE, cap) // 5 * 5  # at most one paper a day, and no more than the syllabus itself
                day.sessions.append(Session(d, "practice", s, None, take))
                subjects[s].practice_minutes += take
                left -= take

    # whatever is still pending was not covered before its exam
    for s, items in pending.items():
        for t, remaining, chunks in items:
            subjects[s].uncovered.append(t.name)
            subjects[s].uncovered_minutes += remaining
            for i, c in enumerate(chunks, 1):
                c.part, c.parts = i, len(chunks) + 1

    if dropped[0]:
        warnings.append(f"{dropped[0]} review(s) never found a free slot before their exam-eve recap; the days are too full.")
    _assign_clock(days, st, warnings)
    _summarise(syl, subjects, plans, days, warnings)
    return Plan(syl, start, days, subjects, [plans[id(t)] for t in syl.topics], warnings)


def _pressure(d, open_subjects, pending, subjects, cap_by_day, share):
    """Per subject: (own remaining / own time left, remaining of it and every earlier deadline / time left)."""
    own, cum = {}, {}
    for s in open_subjects:
        limit = subjects[s].last_learn
        avail = sum(c for x, c in cap_by_day.items() if d <= x <= limit) * share
        mine = sum(p[1] for p in pending[s])
        need = sum(p[1] for o in open_subjects if subjects[o].last_learn <= limit for p in pending[o])
        own[s] = mine / avail if avail else float("inf")
        cum[s] = need / avail if avail else float("inf")
    return own, cum


def _learn(d, left, day, open_subjects, pending, subjects, plans, syl, cap_by_day, schedule_review, reviews) -> int:
    """Fill `left` minutes of day `d` with new topics; returns the minutes still free."""
    st = syl.settings
    own, cum = _pressure(d, open_subjects, pending, subjects, cap_by_day, REVIEW_LOAD)
    pressed = sorted((s for s in open_subjects if cum[s] >= PRESSED), key=lambda s: (subjects[s].last_learn, syl.exams[s]))
    relaxed = sorted((s for s in open_subjects if cum[s] < PRESSED), key=lambda s: (-own[s], syl.exams[s]))
    order = pressed + relaxed
    progress = True
    while left >= MIN_CHUNK and progress:
        progress = False
        for s in order:
            if not pending[s] or left < MIN_CHUNK:
                continue
            item = pending[s][0]
            t, remaining = item[0], item[1]
            if remaining <= st.session and remaining > left and s not in pressed:
                continue  # a one-sitting topic waits for a day it fits in whole, unless time is short
            chunk = min(remaining, st.session, left)
            if 0 < remaining - chunk < MIN_CHUNK:  # never leave a 10-minute crumb for another day
                if remaining <= left and remaining <= st.session + MIN_CHUNK:
                    chunk = remaining
                else:
                    chunk -= MIN_CHUNK - (remaining - chunk)
            if chunk < min(MIN_CHUNK, remaining):
                continue
            squeezed = d > subjects[s].last_learn
            sess = Session(d, "learn", s, t.name, chunk, squeezed=squeezed)
            day.sessions.append(sess)
            item[2].append(sess)
            item[1] -= chunk
            left -= chunk
            subjects[s].learn_minutes += chunk
            progress = True
            if item[1] == 0:
                pending[s].pop(0)
                plans[id(t)].learned_on = d
                subjects[s].finished = d
                if squeezed:
                    subjects[s].squeezed += 1
                for i, c in enumerate(item[2], 1):
                    c.part, c.parts = i, len(item[2])
                schedule_review(t, d, 0, reviews)
            if s in pressed:
                break  # deadline order: give the most urgent subject the next sitting too
    return left


def _assign_clock(days: list[Day], st, warnings: list[str]) -> None:
    late_nights = []
    for day in days:
        t = datetime.combine(day.day, st.times[day.day.weekday()])
        for s in day.sessions:
            s.start = t
            t = s.end + timedelta(minutes=st.gap)
        if day.sessions and day.sessions[-1].end.date() > day.day:
            late_nights.append(day.day)
    if late_nights:
        warnings.append(
            f"On {len(late_nights)} day(s) (first {late_nights[0]:%a %d %b}) study runs past midnight; "
            f"set an earlier 'time:' for those days."
        )


def _summarise(syl, subjects, plans, days, warnings) -> None:
    short = [p for p in subjects.values() if p.uncovered]
    for p in short:
        study_days = sum(1 for d in days if d.capacity and d.day < p.exam - timedelta(days=1))
        extra = -(-p.uncovered_minutes // max(1, study_days) // 15) * 15 or 15
        warnings.append(
            f"{p.name}: {len(p.uncovered)} topic(s) ({fmt(p.uncovered_minutes)}) don't fit before the {p.exam:%d %b} exam: "
            f"{', '.join(p.uncovered)}. Add about {fmt(extra)} a day, start earlier, or mark topics you already know as 'learned <date>'."
        )
    for p in subjects.values():
        if p.squeezed and not p.uncovered:
            warnings.append(f"{p.name}: {p.squeezed} topic(s) had to be learned inside the {p.exam:%d %b} exam buffer, leaving little time to review them.")
    thin = [tp.topic.name for tp in plans.values() if tp.learned_on and not tp.reviews and not tp.topic.learned]
    if thin:
        warnings.append(f"{len(thin)} topic(s) get no spaced review before the exam, only the exam-eve recap: {', '.join(thin[:5])}{'…' if len(thin) > 5 else ''}.")


def fmt(minutes: int) -> str:
    h, m = divmod(int(minutes), 60)
    if h and m:
        return f"{h}h {m:02d}m"
    return f"{h}h" if h else f"{m}m"
