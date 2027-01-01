"use client";

import { createContext, type ReactNode, useContext } from "react";
import { type Lang, translator } from "@/lib/dictionary";

const LangContext = createContext<Lang>("gu");

export function I18nProvider({ lang, children }: { lang: Lang; children: ReactNode }) {
  return <LangContext value={lang}>{children}</LangContext>;
}

export const useLang = () => useContext(LangContext);
export const useT = () => translator(useLang());
