// Turn raw pasted text (a job description or a resume) into sentences that know
// which section of the document they came from.

const JD_HEADINGS = [
  // order matters: the first matching kind wins, so specific phrases go first
  ['preferred', /^(nice[\s-]to[\s-]haves?|good[\s-]to[\s-]haves?|preferred( qualifications| skills)?|bonus( points)?|desired( skills| qualifications)?|pluses|it'?s a plus|added advantage|brownie points)\b/i],
  ['about', /^(about (us|the company|the team|company|[A-Z][\w&.-]*)$|who we are|our (company|story|mission)|company overview|the company)\b/i],
  ['responsibilities', /^(about the role|the role|role( overview| description| summary)?|job description|jd|key responsibilities|responsibilities|roles? (and|&) responsibilities|what you('| wi)ll do|what you will be doing|your (day|role|responsibilities)|duties|the job|in this role)\b/i],
  ['required', /^(requirements?|required( skills| qualifications)?|qualifications?|minimum qualifications|basic qualifications|must[\s-]haves?|what you('| wi)ll need|what we('| a)re looking for|who you are|you have|you bring|skills( required| and experience| & experience)?|key skills|technical skills|eligibility( criteria)?|desired profile|candidate profile|mandatory skills)\b/i],
  ['benefits', /^(benefits|perks( and benefits)?|what we offer|why (join|work)|compensation|salary|ctc|location|how to apply|equal opportunity)\b/i],
];

const RESUME_HEADINGS = [
  ['skills', /^((technical |key |core )?skills( summary| & tools| and tools)?|technologies|tech stack|tools( & technologies| and technologies)?|competencies|core competencies|expertise)\b/i],
  ['experience', /^((work |professional |relevant |industry )?experience|employment( history)?|work history|internships?|career history|positions? held)\b/i],
  ['projects', /^((academic |personal |key |selected )?projects?)\b/i],
  ['education', /^(education|academic (background|qualifications|details)|qualifications)\b/i],
  ['summary', /^(summary|professional summary|profile|career objective|objective|about me)\b/i],
  ['other', /^(certifications?|courses|achievements|awards|publications|extra[\s-]?curricular|activities|languages|interests|hobbies|positions of responsibility|volunteering|declaration)\b/i],
];

export const SECTION_WEIGHTS = {
  title: 3, required: 3, responsibilities: 2, general: 1.5, preferred: 1, about: 0.25, benefits: 0,
};

/** If `line` is a section heading, return { kind, rest } where rest is any text after "Heading:". */
export function detectHeading(line, kind) {
  const table = kind === 'resume' ? RESUME_HEADINGS : JD_HEADINGS;
  let t = line.trim().replace(/^[#*_=\s]+/, '').replace(/[*_=\s]+$/, '').trim();
  if (!t || t.length > 90) return null;
  const colon = t.match(/^([^:]{1,50}):\s*(.*)$/);
  const head = colon ? colon[1].trim() : t;
  const rest = colon ? colon[2].trim() : '';
  if (!colon) {
    // a bare heading line: short, no sentence punctuation
    if (head.split(/\s+/).length > 6 || /[.,;]$/.test(head)) return null;
  }
  const cleaned = head.replace(/[()]/g, '').replace(/\s+/g, ' ');
  for (const [k, re] of table) {
    if (re.test(cleaned)) return { kind: k, rest };
  }
  return null;
}

/**
 * Split a document into sentences tagged with their section.
 * @returns {{text:string, section:string, line:number}[]}
 */
export function segment(raw, kind = 'jd') {
  const lines = String(raw ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let section = kind === 'resume' ? 'header' : 'general';
  let sawText = false;
  lines.forEach((line, i) => {
    if (!line.trim()) return;
    const h = detectHeading(line, kind);
    let body = line;
    if (h) {
      section = h.kind;
      sawText = true;
      if (!h.rest) return;
      body = h.rest;
    }
    let sec = section;
    // The first line of a JD is usually the job title ("Senior Backend Engineer - Python").
    if (kind === 'jd' && !sawText && body.trim().length <= 90 && !/[.!?]$/.test(body.trim())) sec = 'title';
    sawText = true;
    for (const s of splitSentences(body)) out.push({ text: s, section: sec, line: i + 1 });
  });
  return out;
}

/** Split one line into sentence-ish chunks: bullets, semicolons and full stops followed by a capital. */
export function splitSentences(line) {
  return line
    .replace(/^\s*(?:[-*•●▪◦–]|\d+[.)])\s+/, '')
    .split(/(?<=[.!?])\s+(?=[A-Z(])|;\s+|\s+[•●▪|]\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const PREFERRED_CUE = /\b(nice[\s-]to[\s-]have|good[\s-]to[\s-]have|preferred|preferably|is a plus|are a plus|a plus|plus point|bonus|familiarity|exposure to|desirable|ideally|optional|would be great|added advantage|not required|not mandatory)\b/i;
const STRONG_CUE = /\b(must|required|requires|mandatory|essential|strong|expert|expertise|proficien\w*|deep|solid|hands[\s-]on|extensive|advanced|in[\s-]depth)\b|\d\s*\+?\s*(years?|yrs?)\b/i;

/** How strongly a sentence asks for what it mentions: 0.5 (nice to have), 1, or 1.5 (must). */
export function cueOf(sentence) {
  if (PREFERRED_CUE.test(sentence)) return { mult: 0.5, cue: 'preferred' };
  if (STRONG_CUE.test(sentence)) return { mult: 1.5, cue: 'strong' };
  return { mult: 1, cue: null };
}

/** "3+ years", "2-4 yrs", "5 years" → { years, index } (the minimum number of years), or null. */
export function yearsIn(sentence) {
  const m = sentence.match(/(\d{1,2}(?:\.\d)?)\s*(?:\+|plus)?\s*(?:(?:-|–|to)\s*\d{1,2}\s*)?\+?\s*(?:years?|yrs?)\b/i);
  return m ? { years: Number(m[1]), index: m.index } : null;
}

const STOP = new Set(`a about above across after again against all also am an and any are as at be because been before being below between both but by can could did do does doing down during each either etc few for from further had has have having he her here hers him his how i if in into is it its itself just like may me might more most must my no nor not of off on once only or other our ours out over own per same she should so some such than that the their them then there these they this those through to too under until up upon us very via was we were what when where which while who whom why will with within without would you your yours yourself
ability able across applicants apply benefits best build building candidate candidates closely company competitive culture day degree drive environment equivalent every excellent experience experienced familiar fast field good great growth help high highly ideal including join joining key knowledge least level looking love make new one opportunity order part passion passionate plus position preferred product products proven related relevant required requirements responsibilities responsible role salary similar skill skills solid strong successful support team teams the understanding use using various well work working world year years etc e.g i.e eg ie get set need needs want wants based ensure take others write writing own owning build engineer engineers junior senior review improve care comfort professional production`.split(/\s+/));

export function isStopword(w) { return STOP.has(w.toLowerCase()); }

/** Very light English stemmer, enough to make "deployments" find "deploying". */
export function stem(word) {
  let w = word.toLowerCase();
  if (w.length > 5 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  for (const suf of ['ments', 'ment', 'ings', 'ing', 'ers', 'er', 'ed', 'es', 's']) {
    if (w.length - suf.length >= 4 && w.endsWith(suf)) return w.slice(0, -suf.length);
  }
  return w;
}

/** Word tokens with their character offsets. Keeps tech punctuation like C++, C#, Node.js. */
export function words(text) {
  const out = [];
  const re = /[A-Za-z][A-Za-z0-9+#]*(?:[.'’-][A-Za-z0-9+#]+)*/g;
  let m;
  while ((m = re.exec(text))) out.push({ w: m[0], start: m.index, end: m.index + m[0].length });
  return out;
}
