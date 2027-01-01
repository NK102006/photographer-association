"use client";

import { unstable_rethrow } from "next/navigation";
import { useState, useTransition } from "react";
import { markDaysAction } from "@/actions/work";
import { formatDay, lastDay, MONTHS, WEEKDAYS } from "@/lib/calendar";
import type { FormState } from "@/lib/form-state";
import type { Calendar as Marks } from "@/services/calendar";
import { useLang, useT } from "./i18n-provider";

const key = "grid size-6 place-items-center rounded text-sm";
const pad = (n: number) => String(n).padStart(2, "0");

/** One month at a time, from this month to the same month next year. `today` comes from the server. */
export function Calendar({ marks, today, editable }: { marks: Marks; today: string; editable?: boolean }) {
  const t = useT();
  const lang = useLang();
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [state, setState] = useState<FormState>({});
  const [pending, startTransition] = useTransition();

  const first = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 + offset, 1));
  const year = first.getUTCFullYear();
  const month = first.getUTCMonth();
  const length = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const days = Array.from({ length }, (_, i) => `${year}-${pad(month + 1)}-${pad(i + 1)}`);
  const last = lastDay(today);

  const toggle = (day: string) => {
    const next = new Set(selected);
    if (!next.delete(day)) next.add(day);
    setSelected(next);
    setState({});
  };

  const mark = (status: "available" | "booked" | "clear") =>
    startTransition(async () => {
      try {
        const result = await markDaysAction([...selected], status);
        setState(result);
        if (result.ok) setSelected(new Set());
      } catch (error) {
        unstable_rethrow(error);
        setState({ ok: false, message: "err_generic" });
      }
    });

  const describe = (day: string) => `${formatDay(day, lang)}: ${t(marks[day] ? `cal_${marks[day]}` : "cal_unmarked")}`;
  const face = (day: string) => (
    <>
      <span className="text-xl font-bold tabular-nums">{Number(day.slice(8))}</span>
      <span aria-hidden className="h-4 text-sm">{marks[day] === "available" ? "✓" : marks[day] === "booked" ? "✕" : ""}</span>
    </>
  );

  return (
    <div className={editable ? "grid items-start gap-x-10 gap-y-5 xl:grid-cols-[minmax(0,1fr)_16rem]" : ""}>
      <div className="grid gap-4">
      <div className="flex items-center justify-between gap-2">
        <button type="button" className="btn btn-quiet px-4 text-xl leading-none" aria-label={t("cal_prev")} disabled={offset === 0}
          onClick={() => setOffset(offset - 1)}>‹</button>
        <h2 aria-live="polite">{MONTHS[lang][month]} {year}</h2>
        <button type="button" className="btn btn-quiet px-4 text-xl leading-none" aria-label={t("cal_next")} disabled={offset === 12}
          onClick={() => setOffset(offset + 1)}>›</button>
      </div>
      <div className="grid grid-cols-7 gap-1">
        {WEEKDAYS[lang].map((name, i) => <span key={name} aria-hidden className={`text-center text-sm font-semibold ${i ? "text-muted" : "text-rani"}`}>{name}</span>)}
        {days.map((day, i) => {
          const style = i === 0 ? { gridColumnStart: first.getUTCDay() + 1 } : undefined;
          const open = day >= today && day <= last;
          const look = {
            style, "data-status": marks[day], "data-today": day === today || undefined,
            "data-sunday": (first.getUTCDay() + i) % 7 === 0 || undefined, "aria-label": describe(day),
          };
          return editable ? (
            <button key={day} type="button" className="day" {...look} aria-pressed={selected.has(day)} disabled={!open || pending}
              onClick={() => toggle(day)}>{face(day)}</button>
          ) : (
            <span key={day} role="img" className={`day ${open ? "" : "opacity-50"}`} {...look}>{face(day)}</span>
          );
        })}
      </div>
      <ul className="hint flex flex-wrap gap-x-5 gap-y-1.5">
        <li className="flex items-center gap-2"><span aria-hidden className={`${key} bg-good-soft text-good`}>✓</span> {t("cal_available")}</li>
        <li className="flex items-center gap-2"><span aria-hidden className={`${key} bg-ink text-white`}>✕</span> {t("cal_booked")}</li>
        <li className="flex items-center gap-2"><span aria-hidden className={`${key} bg-[#e6eeee]`} /> {t("cal_unmarked")}</li>
      </ul>
      </div>
      {editable && (
        // While dates are chosen, the buttons stay in view above the tab bar on small screens.
        <div className={`grid gap-2 rounded-lg bg-mist p-3 sm:gap-3 sm:p-4 max-lg:bottom-19 ${selected.size ? "max-lg:sticky max-lg:shadow-[0_0_0_1px_var(--color-teal),0_6px_20px_rgb(8_52_61/0.25)]" : ""}`}>
          <p>{t("cal_selected")} <strong className="tabular-nums">{selected.size}</strong></p>
          <div className="flex gap-1.5 sm:flex-wrap sm:gap-2 xl:grid">
            {(["available", "booked", "clear"] as const).map((status) => (
              <button key={status} type="button" className={`btn max-sm:flex-auto max-sm:px-1.5 max-sm:text-[0.9375rem] max-sm:leading-tight ${status === "clear" ? "btn-quiet" : ""}`}
                disabled={pending || selected.size === 0} onClick={() => mark(status)}>{t(`cal_${status}`)}</button>
            ))}
          </div>
          <p role="status" className={`empty:hidden ${state.ok ? "font-medium text-good" : "error"}`}>
            {pending ? t("saving") : state.message ? t(state.message) : ""}
          </p>
        </div>
      )}
    </div>
  );
}
