import type { ZodError } from "zod";
import type { MessageKey } from "./dictionary";

/** What every form action returns. Messages are dictionary keys, translated in the browser. */
export type FormState = {
  ok?: boolean;
  message?: MessageKey;
  fields?: Record<string, MessageKey>;
  /** Only set for the admin who has just created a temporary password. */
  temporaryPassword?: string;
};

export const fail = (message: MessageKey, fields?: FormState["fields"]): FormState => ({
  ok: false, message, fields,
});

export const fieldError = (field: string, message: MessageKey) =>
  fail("err_form", { [field]: message });

export function zodFail(error: ZodError): FormState {
  const fields: Record<string, MessageKey> = {};
  for (const issue of error.issues) {
    fields[String(issue.path[0] ?? "form")] ??= issue.message as MessageKey;
  }
  return fail("err_form", fields);
}
