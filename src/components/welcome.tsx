import type { ReactNode } from "react";

/** The frame around logging in and registering. */
export function Welcome({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  return (
    <main className="mx-auto grid w-full max-w-xl content-start gap-6 px-4 py-8 sm:px-6 lg:py-16">
      <div className="grid gap-2">
        <h1>{title}</h1>
        {intro && <p className="text-muted">{intro}</p>}
      </div>
      {children}
    </main>
  );
}
