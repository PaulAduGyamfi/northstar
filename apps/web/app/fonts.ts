import localFont from "next/font/local";

// Bundled Inter variable font used seamlessly behind Apple's native SF Pro stack so CI builds
// completely offline (web.md) and every OS gets crisp, optical neo-grotesque typography.
export const inter = localFont({
  src: "./fonts/inter-latin-wght-normal.woff2",
  variable: "--font-inter",
  weight: "100 900",
  display: "swap",
});
