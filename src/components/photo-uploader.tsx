"use client";

import { unstable_rethrow } from "next/navigation";
import { type ReactNode, useRef, useState, useTransition } from "react";
import { removePhotoAction, uploadPhotoAction } from "@/actions/profile";
import type { FormState } from "@/lib/form-state";
import { shrink } from "@/lib/shrink";
import { useT } from "./i18n-provider";

export function PhotoUploader({ avatar, hasPhoto }: { avatar: ReactNode; hasPhoto: boolean }) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<FormState>({});
  const [pending, startTransition] = useTransition();

  const run = (work: () => Promise<FormState>) =>
    startTransition(async () => {
      try {
        setState(await work());
      } catch (error) {
        unstable_rethrow(error);
        setState({ ok: false, message: "err_generic" });
      }
    });

  const upload = (file: File) =>
    run(async () => {
      const photo = await shrink(file, 1200);
      if (photo.size > 4 * 1024 * 1024 - 10_000) return { ok: false, message: "err_photo" };
      const form = new FormData();
      form.set("photo", photo, "photo");
      return uploadPhotoAction({}, form);
    });

  return (
    <div className="flex flex-wrap items-center gap-5">
      {avatar}
      <div className="grid min-w-56 flex-1 gap-2">
        <h2>{t("photo_title")}</h2>
        <p className="hint">{t("photo_hint")}</p>
        <input
          ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
          aria-label={t("photo_choose")}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) upload(file);
          }}
        />
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" disabled={pending} onClick={() => input.current?.click()}>
            {pending ? t("photo_uploading") : t("photo_choose")}
          </button>
          {hasPhoto && (
            <button type="button" className="btn btn-quiet" disabled={pending} onClick={() => run(removePhotoAction)}>
              {t("photo_remove")}
            </button>
          )}
        </div>
        <p role="status" className={state.ok ? "font-medium text-good" : "error"}>
          {state.message && !pending ? t(state.message) : ""}
        </p>
      </div>
    </div>
  );
}
