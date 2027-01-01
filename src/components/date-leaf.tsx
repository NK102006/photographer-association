import { formatDay, MONTHS, WEEKDAYS_LONG } from "@/lib/calendar";
import type { Lang } from "@/lib/dictionary";

/** The date as a page of a tear-off wall calendar. Screen readers get it as one plain date. */
export function DateLeaf({ day, lang, className = "" }: {
  day: string; lang: Lang; className?: string;
}) {
  const [year, month, date] = day.split("-").map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, date)).getUTCDay();
  return (
    <div className={`leaf ${className}`} data-sunday={weekday === 0 || undefined}>
      <span aria-hidden className="leaf-month">{MONTHS[lang][month - 1]} {year}</span>
      <span aria-hidden className="leaf-number">{date}</span>
      <span aria-hidden className="leaf-weekday">{WEEKDAYS_LONG[lang][weekday]}</span>
      <span className="sr-only">{WEEKDAYS_LONG[lang][weekday]}, {formatDay(day, lang)}</span>
    </div>
  );
}
