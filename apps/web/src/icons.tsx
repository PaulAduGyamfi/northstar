// A small icon set (NS-340, issue 661): inline SVG drawn for Northstar, in the text's own color
// (`currentColor`), hidden from screen readers because the words next to each one say the same.
// No icon font and no dependency: each is a few strokes on a 24-unit grid.

const PATHS = {
  search: "M10.5 3.5a7 7 0 1 0 0 14a7 7 0 1 0 0-14 M16 16l4.5 4.5",
  activity: "M3 12h4l3-7 4 14 3-7h4",
  grid: "M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h6v6h-6z",
  check: "M5 12.5l4.5 4.5L19 7.5",
  clock: "M12 7v5l3 2 M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18",
  alert:
    "M12 8v5 M12 16.5v.5 M10.3 4.2L2.6 18a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0",
  arrow: "M5 12h14 M13 6l6 6-6 6",
  send: "M4 12l16-8-6 16-2.5-6.5L4 12 M11.5 13.5L20 4",
  hand: "M8 13V6.5a1.5 1.5 0 0 1 3 0V12 M11 11V5a1.5 1.5 0 0 1 3 0v6 M14 11V6.5a1.5 1.5 0 0 1 3 0V14a7 7 0 0 1-7 7h-.5a6 6 0 0 1-4.7-2.3L3 16a1.6 1.6 0 0 1 2.4-2.1L8 16",
  inbox: "M3 13h5l1.5 3h5l1.5-3h5 M5.5 5h13L21 13v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5z",
  calendar:
    "M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z M4 10h16 M8 3v4 M16 3v4",
  briefcase:
    "M4 8h16v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z M9 8V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V8 M4 13h16",
  sparkle:
    "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z M19 16l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z",
  user: "M12 12a4 4 0 1 0 0-8a4 4 0 1 0 0 8 M4.5 20a7.5 7.5 0 0 1 15 0",
  gear: "M9.5 3h5l.5 2 2 1.2 2-.5 2.5 4.3L20 11.5v2l1.5 1.5-2.5 4.3-2-.5-2 1.2-.5 2h-5L9 20l-2-1.2-2 .5L2.5 15 4 13.5v-2L2.5 10 5 5.7l2 .5L9 5z M12 8.5a4 4 0 1 0 0 8a4 4 0 1 0 0-8",
  chevron: "M9 6l6 6-6 6",
} as const;

export type IconName = keyof typeof PATHS;
export const ICON_NAMES = Object.keys(PATHS) as IconName[];

export function Icon({ name }: { name: IconName }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
