"use client";

import { unstable_rethrow } from "next/navigation";
import {
  createContext, type InputHTMLAttributes, type ReactNode, startTransition, useActionState,
  useContext, useEffect, useId, useRef,
} from "react";
import type { MessageKey } from "@/lib/dictionary";
import type { FormState } from "@/lib/form-state";
import { limitMobileInput } from "@/lib/mobile";
import { useT } from "./i18n-provider";

type Action = (state: FormState, form: FormData) => Promise<FormState>;

/** Turns a lost connection or server failure into a message, so nothing typed is lost. */
const withErrorMessage = (action: Action): Action => async (state, form) => {
  try {
    return await action(state, form);
  } catch (error) {
    unstable_rethrow(error); // Redirects are also delivered as errors.
    return { ok: false, message: "err_generic" };
  }
};

const FormContext = createContext<{ state: FormState; pending: boolean }>({ state: {}, pending: false });
export const useFormState = () => useContext(FormContext);

export function ActionForm({ action, children, className = "grid gap-5", resetOnSuccess }: {
  action: Action; children: ReactNode; className?: string; resetOnSuccess?: boolean;
}) {
  const [state, formAction, pending] = useActionState(withErrorMessage(action), {});
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.fields) ref.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
    if (state.ok && resetOnSuccess) ref.current?.reset();
  }, [state, resetOnSuccess]);
  return (
    <form
      ref={ref}
      action={formAction}
      className={className}
      noValidate
      onSubmit={(event) => {
        // React empties a form after its action runs. Submitting by hand keeps what was typed.
        event.preventDefault();
        if (pending) return;
        const data = new FormData(event.currentTarget);
        startTransition(() => formAction(data));
      }}
    >
      <FormContext value={{ state, pending }}>{children}</FormContext>
    </form>
  );
}

export function FormMessage() {
  const t = useT();
  const { state } = useFormState();
  return (
    <div role="status" className="empty:hidden">
      {state.message && (
        <p className={`rounded-lg px-4 py-3 font-medium ${
          state.ok ? "bg-good-soft text-good" : "bg-bad-soft text-bad"}`}>
          {t(state.message)}
          {state.temporaryPassword && (
            <code className="mt-1 block text-xl font-bold tracking-wider text-ink select-all">
              {state.temporaryPassword}
            </code>
          )}
        </p>
      )}
    </div>
  );
}

/** `detail` tells screen readers which one, where several buttons have the same label. */
export function SubmitButton({ label, className = "btn", detail }: { label: MessageKey; className?: string; detail?: string }) {
  const t = useT();
  const { pending } = useFormState();
  return (
    <button type="submit" className={className} disabled={pending} aria-label={detail && `${t(label)}: ${detail}`}>
      {pending ? t("saving") : t(label)}
    </button>
  );
}

type FieldProps = { name: string; label: MessageKey; hint?: MessageKey; optional?: boolean };

/** Connects label, hint and error to the control for screen readers. */
function useField({ name, hint }: Pick<FieldProps, "name" | "hint">) {
  const id = useId();
  const error = useFormState().state.fields?.[name];
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
  return { id, error, control: { id, name, "aria-invalid": !!error, "aria-describedby": describedBy } };
}

function FieldFrame({ id, label, hint, optional, error, children }: FieldProps & {
  id: string; error?: MessageKey; children: ReactNode;
}) {
  const t = useT();
  return (
    <div className="grid content-start gap-1">
      <label htmlFor={id} className="font-semibold">
        {t(label)}{optional && <span className="font-normal text-muted"> ({t("optional")})</span>}
      </label>
      {children}
      {hint && <p id={`${id}-hint`} className="hint">{t(hint)}</p>}
      {error && <p id={`${id}-error`} className="error">{t(error)}</p>}
    </div>
  );
}

export function TextField({ label, hint, optional, name, ...input }: FieldProps & InputHTMLAttributes<HTMLInputElement>) {
  const { id, error, control } = useField({ name, hint });
  return (
    <FieldFrame {...{ id, name, label, hint, optional, error }}>
      <input type="text" {...input} {...control} required={!optional} className="input" />
    </FieldFrame>
  );
}

/** Shows a fixed +91 and never holds more than ten digits, also after pasting. */
export function MobileField({ label, hint, optional, name, ...input }: FieldProps & {
  defaultValue?: string; autoComplete?: string;
}) {
  const previous = useRef(input.defaultValue ?? "");
  const { id, error, control } = useField({ name, hint });
  return (
    <FieldFrame {...{ id, name, label, hint, optional, error }}>
      <div className="flex items-center gap-2">
        <span aria-hidden className="font-semibold text-muted">+91</span>
        <input type="tel" inputMode="numeric" {...input} {...control} required={!optional} className="input"
          onInput={(event) => {
            const field = event.currentTarget;
            const limited = limitMobileInput(field.value, previous.current);
            if (limited !== field.value) field.value = limited;
            previous.current = limited;
          }} />
      </div>
    </FieldFrame>
  );
}

export function TextArea({ label, hint, optional, name, ...input }: FieldProps & { defaultValue?: string; maxLength?: number }) {
  const { id, error, control } = useField({ name, hint });
  return (
    <FieldFrame {...{ id, name, label, hint, optional, error }}>
      <textarea rows={4} {...input} {...control} className="input" />
    </FieldFrame>
  );
}

export function SelectField({ label, hint, name, defaultValue, placeholder, options }: FieldProps & {
  defaultValue?: number | null; placeholder: MessageKey; options: { value: string | number; label: string }[];
}) {
  const t = useT();
  const { id, error, control } = useField({ name, hint });
  return (
    <FieldFrame {...{ id, name, label, hint, error }}>
      <select {...control} defaultValue={defaultValue ?? ""} required className="input">
        <option value="" disabled>{t(placeholder)}</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </FieldFrame>
  );
}

export function CheckboxGroup({ label, hint, name, options, selected = [] }: FieldProps & {
  options: { value: string | number; label: string }[]; selected?: (string | number)[];
}) {
  const t = useT();
  const { id, error, control } = useField({ name, hint });
  return (
    <fieldset aria-describedby={control["aria-describedby"]}>
      <legend className="font-semibold">{t(label)}</legend>
      {hint && <p id={`${id}-hint`} className="hint">{t(hint)}</p>}
      <div className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-2">
        {options.map((o) => (
          <label key={o.value} className="choice">
            <input type="checkbox" name={name} value={o.value} aria-invalid={!!error}
              defaultChecked={selected.includes(o.value)} />
            {o.label}
          </label>
        ))}
      </div>
      {error && <p id={`${id}-error`} className="error mt-1">{t(error)}</p>}
    </fieldset>
  );
}

export function Checkbox({ name, label }: { name: string; label: MessageKey }) {
  const t = useT();
  const { id, error, control } = useField({ name });
  return (
    <div>
      <label className="flex cursor-pointer items-start gap-3">
        <input type="checkbox" {...control} required className="mt-1 size-5 shrink-0 accent-teal" />
        <span>{t(label)}</span>
      </label>
      {error && <p id={`${id}-error`} className="error mt-1">{t(error)}</p>}
    </div>
  );
}
