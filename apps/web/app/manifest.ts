import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Northstar",
    short_name: "Northstar",
    start_url: "/",
    display: "standalone",
    icons: [{ src: "/northstar.svg", type: "image/svg+xml", sizes: "any" }],
    background_color: "#f4f8ff",
    theme_color: "#f4f8ff",
  };
}
