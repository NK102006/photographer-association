"use client";

import { type ReactNode, useRef, useState } from "react";
import type { FormState } from "@/lib/form-state";
import type { Portfolio } from "@/services/portfolio";
import { ActionForm, FormMessage, SubmitButton } from "./form";
import { useT } from "./i18n-provider";

type Remove = { action: (state: FormState, form: FormData) => Promise<FormState>; memberId?: string };

function RemoveForm({ remove, id, name }: { remove: Remove; id: string; name: string }) {
  return (
    <ActionForm action={remove.action} className="grid gap-2">
      {remove.memberId && <input type="hidden" name="memberId" value={remove.memberId} />}
      <input type="hidden" name="id" value={id} />
      <SubmitButton label="remove" className="btn btn-quiet" detail={name} />
      <FormMessage />
    </ActionForm>
  );
}

const source = (id: string, large?: boolean) => `/api/portfolio/${id}${large ? "?size=large" : ""}`;

/** Rows of uncropped photos; a photo opens on the full screen. With `remove`, each gets a button. */
export function PhotoGrid({ photos, owner, remove }: { photos: Portfolio["photos"]; owner: string; remove?: Remove }) {
  const t = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState<number | null>(null);
  const name = (i: number) => `${t("pf_photo")} ${i + 1} / ${photos.length}, ${owner}`;
  // A photo can disappear while it is open.
  const shown = open === null ? undefined : photos[Math.min(open, photos.length - 1)];
  const step = (by: number) => setOpen((i) => (i === null ? i : (i + by + photos.length) % photos.length));

  const round = "grid size-12 cursor-pointer place-items-center rounded-full bg-ink/70 text-2xl leading-none text-white hover:bg-teal";
  const arrow = (by: number, label: string, side: string, d: string): ReactNode => (
    <button type="button" aria-label={label} onClick={() => step(by)} className={`${round} absolute top-1/2 -translate-y-1/2 ${side}`}>
      <svg aria-hidden viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
    </button>
  );
  return (
    <>
      {/* Each photo grows with its shape, so all in a row are equally high. The last row stays small. */}
      <ul className={`flex flex-wrap gap-3 after:grow-[99] after:content-[''] sm:[--row:11rem] ${remove ? "[--row:9rem]" : "[--row:7rem]"}`}>
        {photos.map((photo, i) => {
          const ratio = Math.min(3, Math.max(0.5, photo.width / photo.height));
          return (
            <li key={photo.id} className={`grid content-start gap-2 ${remove ? "min-w-30" : "min-w-0"}`}
              style={{ flex: `${ratio} 1 calc(${ratio} * var(--row))` }}>
              <button type="button" aria-label={name(i)} className="block w-full cursor-zoom-in overflow-hidden rounded-lg bg-line"
                style={{ aspectRatio: ratio }}
                onClick={() => { setOpen(i); dialog.current?.showModal(); }}>
                {/* Needs the session cookie, so the image optimiser cannot fetch it. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={source(photo.id)} alt="" width={photo.width} height={photo.height} loading="lazy" decoding="async" className="size-full object-cover" />
              </button>
              {remove && <RemoveForm remove={remove} id={photo.id} name={name(i)} />}
            </li>
          );
        })}
      </ul>
      <dialog ref={dialog} aria-label={t("pf_title")} onClose={() => setOpen(null)}
        className="m-0 h-dvh max-h-none w-screen max-w-none bg-ink text-white backdrop:bg-ink"
        onKeyDown={(event) => {
          if (event.key === "ArrowRight") step(1);
          if (event.key === "ArrowLeft") step(-1);
        }}>
        {shown && (
          <div className="relative grid size-full place-items-center">
            {/* The small version is already there and fills the time until the large one has arrived. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img key={shown.id} src={source(shown.id, true)} alt={name(photos.indexOf(shown))} width={shown.width} height={shown.height}
              className="max-h-dvh w-auto max-w-full bg-contain bg-center bg-no-repeat object-contain" style={{ backgroundImage: `url(${source(shown.id)})` }} />
            {photos.length > 1 && (
              <>
                {arrow(-1, t("pf_previous"), "left-2", "M15 5l-7 7 7 7")}
                {arrow(1, t("pf_next"), "right-2", "M9 5l7 7-7 7")}
                <p className="absolute bottom-3 rounded-full bg-ink/70 px-3 tabular-nums">{photos.indexOf(shown) + 1} / {photos.length}</p>
              </>
            )}
            <button type="button" aria-label={t("pf_close")} onClick={() => dialog.current?.close()} className={`${round} absolute top-2 right-2`}>
              <svg aria-hidden viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
            </button>
          </div>
        )}
      </dialog>
    </>
  );
}

/** Links only: nothing is loaded from YouTube or Instagram until somebody opens one. */
export function VideoList({ videos, remove }: { videos: Portfolio["videos"]; remove?: Remove }) {
  const t = useT();
  return (
    <ul className="divide-y divide-line">
      {videos.map(({ id, title, link }) => (
        <li key={id} className="flex items-center justify-between gap-3 py-2">
          <a href={link} target="_blank" rel="noopener noreferrer" className="flex min-h-11 min-w-0 items-center gap-3 no-underline">
            <svg aria-hidden viewBox="0 0 24 24" className="size-9 shrink-0"><circle cx="12" cy="12" r="12" fill="var(--color-teal)" /><path d="M9.5 7.5v9l7-4.5z" fill="#fff" /></svg>
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <strong className="block leading-snug underline underline-offset-4">{title}</strong>
              <span className="hint">{link.includes("youtube.com") ? "YouTube" : "Instagram"}<span className="sr-only"> ({t("pf_new_tab")})</span></span>
            </span>
          </a>
          {remove && <RemoveForm remove={remove} id={id} name={title} />}
        </li>
      ))}
    </ul>
  );
}
