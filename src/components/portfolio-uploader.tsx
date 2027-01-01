"use client";

import { unstable_rethrow } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { addPhotoAction } from "@/actions/portfolio";
import type { FormState } from "@/lib/form-state";
import { shrink } from "@/lib/shrink";
import { useT } from "./i18n-provider";

/** Sends the chosen photos one after the other and says which ones did not make it. */
export function PortfolioUploader({ room }: { room: number }) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState("");
  const [result, setResult] = useState<{ saved: number; problems: string[] }>();
  const [pending, startTransition] = useTransition();

  const send = async (file: File): Promise<FormState> => {
    const photo = await shrink(file, 2000);
    if (photo.size > 4 * 1024 * 1024 - 10_000) return { ok: false, message: "err_photo" };
    const form = new FormData();
    form.set("photo", photo, "photo");
    return addPhotoAction(form);
  };

  const upload = (files: File[]) => {
    setResult(undefined);
    startTransition(async () => {
      let saved = 0;
      const problems: string[] = [];
      for (const [i, file] of files.entries()) {
        setProgress(`${i + 1} / ${files.length}`);
        try {
          const state = await send(file);
          if (state.ok) saved++;
          else {
            problems.push(`${file.name}: ${t(state.message ?? "err_generic")}`);
            // The rest would be refused for the same reason.
            if (state.message === "err_photos_full" || state.message === "err_rate") break;
          }
        } catch (error) {
          unstable_rethrow(error);
          problems.push(`${file.name}: ${t("err_generic")}`);
        }
      }
      setProgress("");
      setResult({ saved, problems });
    });
  };

  return (
    <div className="grid justify-items-start gap-2">
      <input
        ref={input} type="file" multiple accept="image/jpeg,image/png,image/webp" className="hidden"
        aria-label={t("pf_add_photos")}
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          if (files.length) upload(files);
        }}
      />
      <button type="button" className="btn" disabled={pending || room <= 0} onClick={() => input.current?.click()}>
        {pending ? `${t("photo_uploading")} ${progress}` : t("pf_add_photos")}
      </button>
      <div role="status" className="grid gap-1">
        {result && !pending && (
          <>
            {result.saved > 0 && <p className="font-medium text-good">{t("pf_saved")}: {result.saved}</p>}
            {result.problems.map((text, i) => <p key={i} className="error">{text}</p>)}
          </>
        )}
      </div>
    </div>
  );
}
