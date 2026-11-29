import type { BusinessProfile, DayName, LanguageCode } from './types.js';
import { fuzzyMatchFromText, type FuzzyMatchResult } from './fuzzyMatch.js';

export type OwnerMutation =
  | { type: 'close_date'; date: string; label: string }
  | { type: 'set_day_hours'; dayName: DayName; open: string; close: string; closed: boolean; label: string }
  | { type: 'add_service'; service: string; label: string }
  | { type: 'add_area'; area: string; label: string };

export interface CallerNluResult {
  language: LanguageCode;
  dominantIndianLang: 'gu' | 'hi' | 'en';
  name?: string;
  phone?: string;
  problem?: string;
  areaMatch?: FuzzyMatchResult;
  outOfAreaMention?: string;
  day?: string;
  time?: string;
  affirmation?: 'yes' | 'no' | null;
  correctionField?: 'name' | 'phone' | 'problem' | 'area' | 'day' | 'time' | null;
  handoffReason?: string | null;
  conversationalReply?: string;
}

/**
 * Normalizes common Devanagari & Gujarati script terms/digits into canonical
 * phonetic equivalents so both Web Speech API (Latin/Unicode) and Whisper STT
 * work uniformly without duplicating regexes.
 */
export function normalizeIndicForNlu(input: string): string {
  // Convert Devanagari (0966-096F) & Gujarati (0AE6-0AEF) digits to ASCII
  let out = input
    .replace(/[\u0966-\u096F]/g, (c) => String(c.charCodeAt(0) - 0x0966))
    .replace(/[\u0AE6-\u0AEF]/g, (c) => String(c.charCodeAt(0) - 0x0AE6));

  if (!/[\u0900-\u097F\u0A80-\u0AFF]/.test(out)) return out;

  const map: Array<[RegExp, string]> = [
    // Places (Seeded + common Gujarat areas)
    [/मंजलपुर|મંજલપુર/g, ' manjalpur '],
    [/अलकापुरी|અલકાપુરી/g, ' alkapuri '],
    [/गोत्री|ગોત્રી/g, ' gotri '],
    [/नवरंगपुरा|નવરંગપુરા/g, ' navrangpura '],
    // Days & times
    [/आवती\s*काले|આવતી\s*કાલે|આવતીકાલે/g, ' aavti kale '],
    [/कल|કાલે|કાલ/g, ' kal '],
    [/आज|આજે|આજ/g, ' aaj '],
    [/परसों|પરમદિવસે/g, ' parso '],
    [/रविवार|રવિવાર/g, ' sunday '],
    [/सोमवार|સોમવાર/g, ' monday '],
    [/मंगलवार|મંગળવાર/g, ' tuesday '],
    [/बुधवार|બુધવાર/g, ' wednesday '],
    [/गुरुवार|ગુરુવાર/g, ' thursday '],
    [/शुक्रवार|શુક્રવાર/g, ' friday '],
    [/शनिवार|શનિવાર/g, ' saturday '],
    [/सुबह|સવારે/g, ' subah '],
    [/दोपहर|બપોરે/g, ' dopahar '],
    [/शाम|સાંજે/g, ' shaam '],
    [/बजे|વાગે|વાગ્યે/g, ' baje '],
    // Problems & services
    [/ए\.?सी\.?|एसी|એ\.?સી\.?|એસી/g, ' ac '],
    [/कूलिंग|ઠંડુ|ઠંડક/g, ' cooling '],
    [/पानी|પાણી/g, ' pani '],
    [/लीकेज|लीक|ટપકે|પડે/g, ' leak '],
    [/सर्विसिंग|सर्विस|સર્વિસ/g, ' servicing '],
    [/रिपेयर|रिपेर|રિપેર/g, ' repair '],
    [/गैस|ગેસ/g, ' gas '],
    [/गीजर|ગીઝર/g, ' geyser '],
    [/आवाज़|आवाज|અવાજ/g, ' noise '],
    // Affirmations & conversational
    [/हाँ|हां|હા|सही\s*है|સાચું\s*છે|ठीक\s*है|બરાબર/g, ' haan sahi '],
    [/नहीं|नही|ના|गलत|ખોટું/g, ' nahi '],
    [/मेरा\s*नाम/g, ' mera naam '],
    [/મારું\s*નામ/g, ' maru naam '],
    [/नाम|નામ/g, ' naam '],
    [/नंबर|मोबाइल|फोन|નંબર|મોબાઈલ/g, ' number '],
    [/मालिक|ओनर|માલિક/g, ' owner '],
    [/चार्ज|पैसा|बिल|પૈસા|ચાર્જ/g, ' charge '],
    [/बंद|બંધ/g, ' band '],
    [/खुला|ખુલ્લું/g, ' khula '],
    [/दुकान|દુકાન/g, ' dukaan '],
    [/बोल\s*रहा|बोल\s*रही|બોલું\s*છું/g, ' bol raha '],
  ];

  for (const [re, sub] of map) {
    out = out.replace(re, sub);
  }
  return out.replace(/\s+/g, ' ').trim();
}

export function formatLocalDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addDays(base: Date, days: number): Date {
  const next = new Date(base);
  next.setDate(next.getDate() + days);
  return next;
}

export function getDayName(dateStr: string): DayName {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  const names: DayName[] = [
    'sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday',
  ];
  return names[dt.getDay()];
}

export function formatTime12h(time24: string): string {
  const [hStr, mStr] = time24.split(':');
  const h = Number(hStr);
  const m = Number(mStr || 0);
  if (Number.isNaN(h)) return time24;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

const GUJARATI_MARKERS = new Set([
  'chhe', 'che', 'shu', 'tamne', 'tame', 'tamaro', 'tamari', 'hu', 'maru', 'mara',
  'aavti', 'avti', 'savare', 'sanje', 'bapore', 'kyare', 'vage', 'nathi', 'joiye',
  'karvu', 'bandh', 'khullu', 'navu', 'bolu', 'aapo', 'malse', 'thase', 'pade',
  'mathi', 'thi', 'kem', 'bhai', 'ben',
]);

const HINDI_MARKERS = new Set([
  'hai', 'hain', 'hoon', 'hun', 'aap', 'aapka', 'aapki', 'mera', 'meri', 'mere',
  'kal', 'aaj', 'parso', 'subah', 'shaam', 'dopahar', 'baje', 'nahi', 'haan',
  'kya', 'kab', 'kaise', 'raha', 'rahi', 'karo', 'dukaan', 'band', 'khula',
  'naya', 'rehta', 'rehti', 'sahi', 'suvidha', 'chahiye', 'bhejo', 'bhai',
  'kitne', 'kripya', 'dobara',
]);

const ENGLISH_MARKERS = new Set([
  'ac', 'cooling', 'repair', 'service', 'servicing', 'tomorrow', 'today',
  'morning', 'evening', 'afternoon', 'appointment', 'water', 'leaking',
  'please', 'hello', 'thanks', 'book', 'slot', 'name', 'number', 'area',
  'geyser', 'installation', 'gas', 'refill',
]);

const NUMBER_WORDS: Record<string, number> = {
  ek: 1, one: 1, do: 2, be: 2, two: 2, teen: 3, tran: 3, three: 3,
  chaar: 4, char: 4, four: 4, paanch: 5, panch: 5, five: 5,
  chhe: 6, cheh: 6, six: 6, saat: 7, sat: 7, seven: 7,
  aath: 8, ath: 8, eight: 8, nau: 9, nav: 9, nine: 9,
  das: 10, ten: 10, gyarah: 11, agiyar: 11, eleven: 11, barah: 12, baar: 12, twelve: 12,
};

const WEEKDAY_MAP: Array<{ keys: string[]; dayIndex: number; dayName: DayName }> = [
  { keys: ['sunday', 'ravivar', 'raviwar', 'itwar'], dayIndex: 0, dayName: 'sunday' },
  { keys: ['monday', 'somvar', 'somwar'], dayIndex: 1, dayName: 'monday' },
  { keys: ['tuesday', 'mangalvar', 'mangalwar'], dayIndex: 2, dayName: 'tuesday' },
  { keys: ['wednesday', 'budhvar', 'budhwar'], dayIndex: 3, dayName: 'wednesday' },
  { keys: ['thursday', 'guruvar', 'guruwar', 'brihaspatiwar'], dayIndex: 4, dayName: 'thursday' },
  { keys: ['friday', 'shukravar', 'shukrawar'], dayIndex: 5, dayName: 'friday' },
  { keys: ['saturday', 'shanivar', 'shaniwar'], dayIndex: 6, dayName: 'saturday' },
];

export function detectLanguage(text: string): {
  language: LanguageCode;
  dominantIndianLang: 'gu' | 'hi' | 'en';
} {
  const hasGujScript = /[\u0A80-\u0AFF]/.test(text);
  const hasDevaScript = /[\u0900-\u097F]/.test(text);
  const tokens = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

  let guScore = hasGujScript ? 4 : 0;
  let hiScore = hasDevaScript ? 4 : 0;
  let enScore = 0;

  for (const t of tokens) {
    if (GUJARATI_MARKERS.has(t)) guScore++;
    if (HINDI_MARKERS.has(t)) hiScore++;
    if (ENGLISH_MARKERS.has(t)) enScore++;
  }

  if (guScore === 0 && hiScore === 0 && tokens.length > 0 && /^[a-z0-9\s.,?!':-]+$/i.test(text)) {
    return { language: 'en', dominantIndianLang: 'en' };
  }

  const isMixed =
    (guScore > 0 && hiScore > 0) || ((guScore > 0 || hiScore > 0) && enScore > 0);
  const dominantIndianLang: 'gu' | 'hi' | 'en' =
    guScore > hiScore ? 'gu' : hiScore > 0 ? 'hi' : guScore > 0 ? 'gu' : 'en';

  if (isMixed) return { language: 'mixed', dominantIndianLang };
  if (guScore > 0) return { language: 'gu', dominantIndianLang: 'gu' };
  if (hiScore > 0) return { language: 'hi', dominantIndianLang: 'hi' };
  return { language: 'en', dominantIndianLang: 'en' };
}

export function extractPhone(text: string): string | undefined {
  const match = text.match(/(?:\+?91[\s-]*)?([6-9](?:[\s-]*\d){9})\b/);
  if (!match) return undefined;
  const clean = match[1].replace(/\D/g, '');
  return clean.length === 10 ? clean : undefined;
}

export function extractDay(text: string, now: Date = new Date()): string | undefined {
  const lc = text.toLowerCase();
  if (/\b(aaj|aaje|today)\b/.test(lc)) return formatLocalDate(now);
  if (/\b(parso|day after tomorrow)\b/.test(lc)) return formatLocalDate(addDays(now, 2));
  if (/\b(kal|kaal|kaale|kale|aavti\s+ka+l[ei]?|avti\s+ka+l[ei]?|tomorrow)\b/.test(lc)) {
    return formatLocalDate(addDays(now, 1));
  }

  for (const w of WEEKDAY_MAP) {
    if (w.keys.some((key) => new RegExp(`\\b${key}\\b`, 'i').test(lc))) {
      let diff = (w.dayIndex - now.getDay() + 7) % 7;
      if (diff === 0) diff = 7;
      return formatLocalDate(addDays(now, diff));
    }
  }
  return undefined;
}

export function extractTime(text: string): string | undefined {
  const lc = text.toLowerCase();

  const explicitMatch = lc.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/);
  if (explicitMatch) {
    let h = Number(explicitMatch[1]);
    const m = Number(explicitMatch[2] || 0);
    const mer = explicitMatch[3];
    if (mer === 'pm' && h < 12) h += 12;
    if (mer === 'am' && h === 12) h = 0;
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }
  }

  const hhmmMatch = lc.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (hhmmMatch) {
    return `${String(Number(hhmmMatch[1])).padStart(2, '0')}:${String(Number(hhmmMatch[2])).padStart(2, '0')}`;
  }

  const isMorning = /\b(subah|savare|morning|am)\b/.test(lc);
  const isEvening = /\b(shaam|sham|sanje|bapore|dopahar|afternoon|evening|pm)\b/.test(lc);

  const bajeMatch = lc.match(/\b(\d{1,2})\s*(?:baje|vage|vagey|bj)\b|\b(?:at|around)\s*(\d{1,2})\b/);
  let rawHour: number | undefined;
  if (bajeMatch) {
    rawHour = Number(bajeMatch[1] || bajeMatch[2]);
  } else {
    const wordMatch = lc.match(
      new RegExp(`\\b(${Object.keys(NUMBER_WORDS).join('|')})\\s*(?:baje|vage|vagey)\\b`)
    );
    if (wordMatch) rawHour = NUMBER_WORDS[wordMatch[1]];
  }

  if (rawHour !== undefined && rawHour >= 1 && rawHour <= 23) {
    let h = rawHour;
    if (h <= 12) {
      if (isEvening && h < 12) h += 12;
      else if (!isMorning && h >= 1 && h <= 7) h += 12;
    }
    return `${String(h).padStart(2, '0')}:00`;
  }

  return undefined;
}

export function extractProblem(text: string, business: BusinessProfile): string | undefined {
  const lc = text.toLowerCase();
  if (/\b(cooling\s+nahi|not\s+cooling|cool\s+nahi|thanda\s+nahi|thandu\s+nathi|cooling\s+issue|cooling\s+problem)\b/.test(lc)) {
    return 'AC cooling issue';
  }
  if (/\b(pani|water|leak|leakage|tapak|pade)\b/.test(lc)) return 'AC water leakage';
  if (/\b(gas|refill|low\s+gas)\b/.test(lc)) return 'AC gas refill';
  if (/\b(awaz|avaaj|noise|sound|vibrate)\b/.test(lc)) return 'AC noise issue';
  if (/\b(install|installation|lagwana|fit)\b/.test(lc)) return 'AC installation';
  if (/\b(geyser)\b/.test(lc)) return 'Geyser repair';
  if (/\b(service|servicing|cleaning|clean|dhona)\b/.test(lc)) return 'AC servicing';

  const serviceMatch = fuzzyMatchFromText(text, business.services);
  if (serviceMatch.matched && serviceMatch.score >= 0.75) return serviceMatch.matched;
  if (/\b(ac|a\.c\.|air\s*conditioner|fridge|cooler)\b/.test(lc)) return 'AC repair';
  return undefined;
}

const NAME_STOP_WORDS = new Set([
  'hai', 'chhe', 'che', 'hoon', 'hun', 'ji', 'sir', 'madam', 'ac', 'cooling',
  'kal', 'aaj', 'manjalpur', 'alkapuri', 'gotri', 'nahi', 'haan', 'ha', 'na',
  'yes', 'no', 'baje', 'vage', 'subah', 'shaam', 'savare', 'rehta', 'bolu',
  'patel', 'archana', 'assistant', 'bhai', 'problem', 'issue', 'water', 'repair',
]);

export function extractName(text: string, expectingName: boolean): string | undefined {
  const patterns = [
    /\b(?:mera\s+naam|maru\s+naam|my\s+name\s+is|naam\s+hai|naam\s+chhe|name\s+is|naam)\s+([a-zA-Z]{2,20}(?:\s+[a-zA-Z]{2,20})?)/i,
    /\b(?:myself|i\s+am|i'm|this\s+is|hu)\s+([a-zA-Z]{2,20}(?:\s+[a-zA-Z]{2,20})?)\b/i,
    /\b([A-Z][a-z]{2,18})\s+(?:bol\s+raha|bol\s+rahi|bolu\s+chhu|speaking)\b/i,
  ];

  for (const re of patterns) {
    const m = text.match(re);
    if (m && m[1]) {
      const words = m[1].trim().split(/\s+/).filter((w) => !NAME_STOP_WORDS.has(w.toLowerCase()));
      if (words.length > 0) {
        return words
          .slice(0, 2)
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
          .join(' ');
      }
    }
  }

  if (expectingName) {
    const cleaned = text
      .replace(/\b(mera|maru|naam|name|hai|chhe|ji|sir|please|my|is|i|am)\b/gi, ' ')
      .replace(/[^\p{L}\s]/gu, ' ')
      .trim();
    const parts = cleaned
      .split(/\s+/)
      .filter((w) => w.length >= 2 && !NAME_STOP_WORDS.has(w.toLowerCase()));
    if (parts.length >= 1 && parts.length <= 2) {
      return parts.map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
    }
  }

  return undefined;
}

export function detectOutOfAreaCandidate(
  text: string,
  business: BusinessProfile,
  expectingArea: boolean
): string | undefined {
  const patterns = [
    /\b([a-zA-Z]{4,22})\s+(?:mein\s+rehta|mein\s+rehti|me\s+rehta|ma\s+rahu|thi\s+bolu|se\s+bol)\b/i,
    /\b(?:from|in|at|area|location)\s+([a-zA-Z]{4,22})\b/i,
  ];
  const ignore = new Set([
    'ahmedabad', 'gujarat', 'india', 'cooling', 'repair', 'morning', 'evening', 'tomorrow',
  ]);
  for (const re of patterns) {
    const m = text.match(re);
    if (m && m[1]) {
      const cand = m[1].trim();
      if (ignore.has(cand.toLowerCase())) continue;
      if (!fuzzyMatchFromText(cand, business.serviceAreas).matched) {
        return cand.charAt(0).toUpperCase() + cand.slice(1).toLowerCase();
      }
    }
  }

  if (expectingArea) {
    const words = text
      .replace(/\b(main|hu|mein|ma|rehta|rehti|hoon|chhu|from|area|hai|chhe|ji)\b/gi, ' ')
      .replace(/[^\p{L}\s]/gu, ' ')
      .trim()
      .split(/\s+/)
      .filter((w) => w.length >= 4 && !ignore.has(w.toLowerCase()));
    if (words.length >= 1 && words.length <= 2) {
      const cand = words[0];
      if (!fuzzyMatchFromText(cand, business.serviceAreas).matched) {
        return cand.charAt(0).toUpperCase() + cand.slice(1).toLowerCase();
      }
    }
  }
  return undefined;
}

export function detectHandoffTrigger(text: string): string | null {
  const lc = text.toLowerCase();
  if (/\b(spark|short\s*circuit|aag|fire|smoke|dhua|shock|current|emergency|urgent)\b/.test(lc)) {
    return 'Emergency safety issue reported';
  }
  if (/\b(price|charge|cost|kitna\s+paisa|kitne\s+paise|bill|discount|expensive|mehenga|cheat|fraud|refund|complaint)\b/.test(lc)) {
    return 'Pricing / billing dispute or quote request';
  }
  if (/\b(angry|bakwas|useless|stupid|manager|owner\s+se\s+baat|connect\s+owner|talk\s+to\s+owner|malik)\b/.test(lc)) {
    return 'Caller requested owner / escalation';
  }
  return null;
}

export function extractCallerNlu(params: {
  text: string;
  business: BusinessProfile;
  expectedField?: 'name' | 'phone' | 'problem' | 'area' | 'day' | 'time' | 'confirm' | 'confirm_area' | 'choose_slot' | null;
  now?: Date;
}): CallerNluResult {
  const { text, business, expectedField = null, now = new Date() } = params;
  const { language, dominantIndianLang } = detectLanguage(text);
  const normText = normalizeIndicForNlu(text);
  const lc = normText.toLowerCase();

  let affirmation: 'yes' | 'no' | null = null;
  if (/\b(nahi|nai|na|galat|wrong|no|nope|change|badlo)\b/.test(lc)) {
    affirmation = 'no';
  } else if (/\b(haan|ha|haa|sahi|yes|yeah|ok|okay|thik|theek|barabar|correct|confirm|done)\b/.test(lc)) {
    affirmation = 'yes';
  }

  let correctionField: CallerNluResult['correctionField'] = null;
  if (/\b(naam|name)\b/.test(lc)) correctionField = 'name';
  else if (/\b(number|phone|mobile)\b/.test(lc)) correctionField = 'phone';
  else if (/\b(area|jagah|location|address)\b/.test(lc)) correctionField = 'area';
  else if (/\b(time|baje|vage|slot)\b/.test(lc)) correctionField = 'time';
  else if (/\b(din|day|date|kal|aaj)\b/.test(lc)) correctionField = 'day';
  else if (/\b(problem|kaam|issue|service)\b/.test(lc)) correctionField = 'problem';

  const phone = extractPhone(normText);
  const day = extractDay(normText, now);
  const time = extractTime(normText);
  const problem = extractProblem(normText, business);
  const areaMatch = fuzzyMatchFromText(normText, business.serviceAreas);
  const outOfAreaMention = !areaMatch.matched
    ? detectOutOfAreaCandidate(normText, business, expectedField === 'area')
    : undefined;
  const name = extractName(normText, expectedField === 'name');
  const handoffReason = detectHandoffTrigger(normText);

  return {
    language,
    dominantIndianLang,
    name,
    phone,
    problem,
    areaMatch: areaMatch.matched ? areaMatch : undefined,
    outOfAreaMention,
    day,
    time,
    affirmation,
    correctionField,
    handoffReason,
  };
}

export function parseOwnerCommand(
  text: string,
  now: Date = new Date()
): { mutation?: OwnerMutation; language: LanguageCode; dominantIndianLang: 'gu' | 'hi' | 'en' } {
  const { language, dominantIndianLang } = detectLanguage(text);
  const normText = normalizeIndicForNlu(text);
  const lc = normText.toLowerCase();

  if (/\b(band|bandh|closed|chhutti|holiday)\b/.test(lc)) {
    const targetDay = extractDay(normText, now) || formatLocalDate(addDays(now, 1));
    const isTomorrow = targetDay === formatLocalDate(addDays(now, 1));
    const isToday = targetDay === formatLocalDate(now);
    const dayText = isTomorrow ? 'Kal' : isToday ? 'Aaj' : targetDay;
    return {
      language,
      dominantIndianLang,
      mutation: {
        type: 'close_date',
        date: targetDay,
        label: `${dayText} (${targetDay}) dukaan band rahegi`,
      },
    };
  }

  const rangeMatch = lc.match(/\b(\d{1,2})\s*(?:se|to|-|thi)\s*(\d{1,2})\b/);
  let matchedDayName: DayName | undefined;
  for (const w of WEEKDAY_MAP) {
    if (w.keys.some((k) => new RegExp(`\\b${k}\\b`, 'i').test(lc))) {
      matchedDayName = w.dayName;
      break;
    }
  }
  if (matchedDayName && (rangeMatch || /\b(khula|khullu|open)\b/.test(lc))) {
    const openH = rangeMatch ? Number(rangeMatch[1]) : 9;
    let closeH = rangeMatch ? Number(rangeMatch[2]) : 19;
    if (closeH < openH && closeH <= 11) closeH += 12;
    const open = `${String(openH).padStart(2, '0')}:00`;
    const close = `${String(closeH).padStart(2, '0')}:00`;
    const capDay = matchedDayName.charAt(0).toUpperCase() + matchedDayName.slice(1);
    return {
      language,
      dominantIndianLang,
      mutation: {
        type: 'set_day_hours',
        dayName: matchedDayName,
        open,
        close,
        closed: false,
        label: `${capDay} ${openH}:00 se ${closeH > 12 ? closeH - 12 : closeH}:00 PM khula`,
      },
    };
  }

  const serviceMatch = text.match(
    /(?:service\s+add\s+karo|add\s+service|navi\s+service|naya\s+service)[\s:,-]+(.+)$/i
  );
  if (serviceMatch && serviceMatch[1]) {
    const svc = serviceMatch[1].trim().replace(/[.?!]+$/, '');
    const formatted = svc.charAt(0).toUpperCase() + svc.slice(1);
    return {
      language,
      dominantIndianLang,
      mutation: { type: 'add_service', service: formatted, label: `Naya service add: ${formatted}` },
    };
  }

  const areaMatch = text.match(
    /(?:area\s+add\s+karo|add\s+area|navo\s+area|naya\s+area)[\s:,-]+(.+)$/i
  );
  if (areaMatch && areaMatch[1]) {
    const area = areaMatch[1].trim().replace(/[.?!]+$/, '');
    const formatted = area.charAt(0).toUpperCase() + area.slice(1);
    return {
      language,
      dominantIndianLang,
      mutation: { type: 'add_area', area: formatted, label: `Naya area add: ${formatted}` },
    };
  }

  return { language, dominantIndianLang };
}
