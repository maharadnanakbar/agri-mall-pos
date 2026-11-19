/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./src/**/*.{html,js}"],
  corePlugins: { preflight: false }, // v30 ka apna CSS untouched rahe
  theme: {
    extend: {
      colors: {
        base: "#EDF2ED",
        brand: { DEFAULT: "#15803D", dark: "#166534", deep: "#0E5C3F", darker: "#0B3D2E", light: "#DCFCE7" },
        gold: { DEFAULT: "#D97706", dark: "#B45309", light: "#FEF3C7" },
        ink: "#10231A", body: "#334155", muted: "#64748B",
      },
      fontFamily: {
        urdu: ["'Noto Nastaliq Urdu'", "'Noto Naskh Arabic'", "serif"],
        ui: ["'Noto Naskh Arabic'", "'Segoe UI'", "Tahoma", "sans-serif"],
      },
      borderRadius: { card: "16px" },
      boxShadow: {
        card: "0 1px 2px rgba(16,35,26,.06), 0 8px 24px -12px rgba(16,35,26,.18)",
        "glow-green": "0 8px 20px -6px rgba(21,128,61,.55)",
        "glow-gold": "0 8px 20px -6px rgba(217,119,6,.45)",
      },
    },
  },
  plugins: [],
};
