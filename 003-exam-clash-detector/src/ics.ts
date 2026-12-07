// Export the chosen exams as an iCalendar (.ics) file that Google Calendar,
// Outlook and phone calendars import, with a reminder the evening before.
import { Exam } from "./parse.js";

function esc(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/;/g, "\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

/** Fold lines longer than 75 characters as RFC 5545 requires. */
function fold(line: string): string {
  const parts: string[] = [];
  let rest = line;
  while (rest.length > 75) { parts.push(rest.slice(0, 75)); rest = " " + rest.slice(75); }
  parts.push(rest);
  return parts.join("\r\n");
}

function stamp(date: string, min: number): string {
  const hh = String(Math.floor(min / 60)).padStart(2, "0");
  const mm = String(min % 60).padStart(2, "0");
  return `${date.replace(/-/g, "")}T${hh}${mm}00`;
}

/**
 * Times are written as floating local times (no time zone), so an exam at 10:00
 * shows at 10:00 on whichever device imports it, which is what a printed timetable means.
 * `now` is injectable so tests are deterministic.
 */
export function toIcs(exams: Exam[], now: Date = new Date()): string {
  const dtstamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//daily-builds//exam-clash-detector//EN", "CALSCALE:GREGORIAN", "X-WR-CALNAME:Exams"];
  for (const e of exams) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${e.code}-${e.date}-${e.start}@exam-clash-detector`,
      `DTSTAMP:${dtstamp}`,
      `DTSTART:${stamp(e.date, e.start)}`,
      `DTEND:${stamp(e.date, e.end)}`,
      fold(`SUMMARY:${esc(`Exam: ${e.code} ${e.name}`)}`),
    );
    if (e.venue) lines.push(fold(`LOCATION:${esc(e.venue)}`));
    lines.push("BEGIN:VALARM", "ACTION:DISPLAY", fold(`DESCRIPTION:${esc(`Tomorrow: ${e.code} exam`)}`), "TRIGGER:-PT14H", "END:VALARM", "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}
