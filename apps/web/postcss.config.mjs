// Tailwind CSS (NS-366, ADR-0045): its PostCSS plugin builds app/tailwind.css at `next build`.
// It reads only this app's own files; nothing is downloaded.
export default {
  plugins: { "@tailwindcss/postcss": {} },
};
