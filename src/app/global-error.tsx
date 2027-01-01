"use client";

import "./globals.css";

/** Replaces the whole page when even the layout fails, for example while the database is down. */
export default function GlobalError() {
  return (
    <html lang="gu">
      <body>
        <main className="mx-auto grid max-w-xl justify-items-start gap-5 px-4 py-12">
          <h1>કંઈક ખોટું થયું. ફરી પ્રયત્ન કરો.</h1>
          <p lang="en">Something went wrong. Please try again.</p>
          <button type="button" className="btn" onClick={() => window.location.reload()}>
            ફરી પ્રયત્ન કરો / Try again
          </button>
        </main>
      </body>
    </html>
  );
}
