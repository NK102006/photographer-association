import { cookies } from "next/headers";
import { type Lang, translator } from "./dictionary";

export const LANG_COOKIE = "lang";

export async function getLang(): Promise<Lang> {
  return (await cookies()).get(LANG_COOKIE)?.value === "en" ? "en" : "gu";
}

export async function getT() {
  return translator(await getLang());
}
