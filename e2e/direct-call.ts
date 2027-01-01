import { readFileSync } from "node:fs";
import type { APIRequestContext, APIResponse } from "@playwright/test";

type Manifest = { node: Record<string, { exportedName: string; filename: string }> };

/** Posts straight to a server action, the way an attacker would, without any page or button. */
export async function callAction(request: APIRequestContext, name: string, fields: Record<string, string>, baseURL: string, page = "/admin/lists") {
  const manifest = JSON.parse(readFileSync(".next/server/server-reference-manifest.json", "utf8")) as Manifest;
  const id = Object.entries(manifest.node).find(([, action]) => action.exportedName === name)?.[0];
  if (!id) throw new Error(`Server action ${name} is not in the build`);
  const multipart = new FormData();
  for (const [key, value] of Object.entries(fields)) multipart.append(`_1_${key}`, value);
  // These take only the form; the others take the previous state first. React needs this part last.
  multipart.append("0", ["toggleListItemAction", "removeMemberEquipmentAction", "removeEquipmentAction", "addPhotoAction"].includes(name) ? '["$K1"]' : '[{},"$K1"]');
  return request.post(page, { headers: { "Next-Action": id, Origin: baseURL }, multipart, maxRedirects: 0 });
}

/** Next.js reports a redirect from an action in a header, as "<path>;<push or replace>". */
export const result = (response: APIResponse) =>
  response.headers()["x-action-redirect"]?.split(";")[0] ?? response.status();
