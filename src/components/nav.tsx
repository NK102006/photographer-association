"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode, useRef } from "react";
import type { MessageKey } from "@/lib/dictionary";
import { useT } from "./i18n-provider";
import { Icon, type IconName } from "./icon";

export type NavItem = { href: string; label: MessageKey; icon: IconName; short?: MessageKey; count?: number };
export type NavGroup = { title: MessageKey; items: NavItem[] };

/** The most specific link that contains this page: /admin/lists wins over /admin. */
function useCurrent(items: NavItem[]) {
  const path = usePathname();
  return items.filter((i) => path === i.href || path.startsWith(`${i.href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
}

const shown = (count: number) => (count > 99 ? "99+" : count);

export function NavGroups({ groups, onNavigate }: { groups: NavGroup[]; onNavigate?: () => void }) {
  const t = useT();
  const current = useCurrent(groups.flatMap((g) => g.items));
  return groups.map((group) => (
    <div key={group.title}>
      <p className="px-3 pb-1 text-[0.9375rem] text-[#a9c6cb]">{t(group.title)}</p>
      <ul>
        {group.items.map(({ href, label, icon, count }) => (
          <li key={href}>
            {/* Notifications are marked as read once shown, so that page is never loaded ahead. */}
            <Link href={href} prefetch={count === undefined ? undefined : false} onClick={onNavigate}
              aria-current={href === current ? "page" : undefined}
              aria-label={count === undefined ? undefined : `${t(label)}: ${count}`}
              className="flex min-h-11 items-center gap-3 rounded-lg px-3 py-1.5 leading-tight font-medium text-white no-underline hover:bg-white/10 aria-[current=page]:bg-white aria-[current=page]:font-semibold aria-[current=page]:text-teal-deep">
              <Icon name={icon} className="size-5.5" />
              <span className="min-w-0 flex-1">{t(label)}</span>
              {!!count && <span className="min-w-6 rounded-full bg-marigold px-1.5 text-center text-sm leading-6 font-bold text-ink">{shown(count)}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  ));
}

export function BellLink({ count }: { count: number }) {
  const t = useT();
  return (
    <Link href="/notifications" prefetch={false} aria-label={`${t("nav_notifications")}: ${count}`}
      className="relative grid size-11 shrink-0 place-items-center text-white">
      <Icon name="bell" />
      {count > 0 && (
        <span className="absolute top-0.5 right-0 min-w-5 rounded-full bg-marigold px-1 text-center text-xs leading-5 font-bold text-ink">
          {shown(count)}
        </span>
      )}
    </Link>
  );
}

const tab = "relative grid min-h-16 w-full content-center justify-items-center gap-0.5 px-0.5 text-center text-[0.8125rem] leading-tight font-semibold text-muted no-underline";

/** Small screens: the most used pages within reach of the thumb, and everything else in a menu. */
export function TabBar({ tabs, groups, children }: { tabs: NavItem[]; groups: NavGroup[]; children: ReactNode }) {
  const t = useT();
  const current = useCurrent(groups.flatMap((g) => g.items));
  const menu = useRef<HTMLDivElement>(null);
  const inMenu = !!current && !tabs.some((i) => i.href === current);
  return (
    <>
      <nav aria-label={t("nav_main")} className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-white pb-[env(safe-area-inset-bottom)] lg:hidden">
        <ul className="mx-auto grid max-w-xl grid-cols-5">
          {tabs.map(({ href, label, short, icon }) => (
            <li key={href} className="min-w-0">
              <Link href={href} aria-current={href === current ? "page" : undefined}
                className={`${tab} -outline-offset-3 aria-[current=page]:text-teal aria-[current=page]:shadow-[inset_0_3px_0_var(--color-teal)]`}>
                <Icon name={icon} />{t(short ?? label)}
              </Link>
            </li>
          ))}
          <li className={`relative min-w-0 ${inMenu ? "text-teal shadow-[inset_0_3px_0_var(--color-teal)]" : "text-muted"}`}>
            <Icon name="menu" className="pointer-events-none absolute top-2.5 left-1/2 z-10 size-6 -translate-x-1/2" />
            <button type="button" popoverTarget="menu" className={`${tab} cursor-pointer pt-6.5 -outline-offset-3`}>{t("nav_menu")}</button>
          </li>
        </ul>
      </nav>
      <div ref={menu} id="menu" popover="auto"
        className="inset-x-0 top-auto bottom-[calc(4.0625rem+env(safe-area-inset-bottom))] m-0 max-h-[75dvh] w-full max-w-none overflow-y-auto rounded-t-2xl bg-teal-deep text-white backdrop:bg-ink/50 lg:hidden">
        <div className="mx-auto grid max-w-xl gap-4 p-4">
          <NavGroups groups={groups} onNavigate={() => menu.current?.hidePopover()} />
          {children}
        </div>
      </div>
    </>
  );
}
