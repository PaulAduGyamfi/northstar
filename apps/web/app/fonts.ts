import localFont from "next/font/local";

// Inter (NS-366, ADR-0045): one variable weight axis, Latin only, kept in the repo beside its
// licence (app/fonts/OFL.txt). The file is inter-latin-wght-normal.woff2 from the npm package
// @fontsource-variable/inter 5.3.0 (Inter by The Inter Project Authors, SIL Open Font License
// 1.1). next/font/local bundles it at build time, so the build never downloads a font (web.md)
// and the browser never asks a font host. The page sets `--font-inter`, which the font tokens in
// globals.css list first.
export const inter = localFont({
  src: "./fonts/inter-latin-wght-normal.woff2",
  variable: "--font-inter",
  weight: "100 900",
  display: "swap",
});

export const jakarta = localFont({
  src: "./fonts/jakarta.woff2",
  variable: "--font-jakarta",
  weight: "200 800",
  display: "swap",
});
