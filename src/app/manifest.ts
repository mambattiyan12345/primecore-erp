import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "PrimeCore ERP — Cloud Accounting & Business Suite",
    short_name: "PrimeCore ERP",
    description:
      "Unified Multi-Currency Double-Entry Cloud ERP combining TallyPrime keyboard workflows with modern SaaS Finance, Sales, Marketing & Commerce suites.",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    display_override: ["window-controls-overlay", "standalone"],
    background_color: "#f8fafc",
    theme_color: "#4f46e5",
    icons: [
      {
        src: "/icon",
        sizes: "192x192",
        type: "image/png",
      },
    ],
  };
}
