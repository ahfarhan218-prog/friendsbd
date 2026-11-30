/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./index.html",
    "./App.tsx",
    "./index.tsx",
    "./components/**/*.{js,ts,jsx,tsx}",
    "./pages/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        'custom-bg': '#f0f7ff',          // GLOBAL_BACKGROUND
        'custom-surface': '#ffffff',     // SURFACE_CARDS
        'custom-border': '#cfe0f5',      // MUTED_BORDER
        'custom-text-primary': '#0f172a', // TEXT_PRIMARY
        'custom-text-muted': '#64748b',   // TEXT_MUTED
        'custom-purple': '#2563eb',      // PRIMARY_ACTION (blue)
        'custom-blue': '#2563eb',        // SECONDARY_ACTION
        'custom-teal': '#0f766e',        // ACCENT_SUCCESS
        'custom-crimson': '#dc2626',     // ACCENT_DANGER
        'custom-amber': '#b45309',       // ACCENT_WARNING
        'custom-navy': '#1e3a8a',        // BRAND_NAVY
      },
    },
  },
  plugins: [],
}
