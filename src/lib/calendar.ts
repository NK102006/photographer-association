import type { Lang } from "./dictionary";

/** Today in India as YYYY-MM-DD. Dates are compared as text in this format. */
export const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

/** The last day members can mark: the same day next year. */
export const lastDay = (from = today()) => `${Number(from.slice(0, 4)) + 1}${from.slice(4)}`;

export const isOpenDay = (day: string) => day >= today() && day <= lastDay();

// Written out rather than taken from Intl, whose Gujarati names differ between Node and browsers.
export const MONTHS: Record<Lang, string[]> = {
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  gu: ["જાન્યુઆરી", "ફેબ્રુઆરી", "માર્ચ", "એપ્રિલ", "મે", "જૂન", "જુલાઈ", "ઑગસ્ટ", "સપ્ટેમ્બર", "ઑક્ટોબર", "નવેમ્બર", "ડિસેમ્બર"],
};
/** Starting on Sunday, as on Indian wall calendars. */
export const WEEKDAYS: Record<Lang, string[]> = {
  en: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
  gu: ["રવિ", "સોમ", "મંગળ", "બુધ", "ગુરુ", "શુક્ર", "શનિ"],
};

export const WEEKDAYS_LONG: Record<Lang, string[]> = {
  en: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
  gu: ["રવિવાર", "સોમવાર", "મંગળવાર", "બુધવાર", "ગુરુવાર", "શુક્રવાર", "શનિવાર"],
};

export function formatDay(day: string, lang: Lang) {
  const [year, month, date] = day.split("-").map(Number);
  return `${date} ${MONTHS[lang][month - 1]} ${year}`;
}
