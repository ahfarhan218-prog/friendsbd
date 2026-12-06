/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./index.html",
    "./App.tsx",
    "./index.tsx",
    "./*.{js,ts,jsx,tsx}",
    "./components/**/*.{js,ts,jsx,tsx}",
    "./pages/**/*.{js,ts,jsx,tsx}",
    "./services/**/*.{js,ts,jsx,tsx}",
    "./utils/**/*.{js,ts,jsx,tsx}",
  ],
  // PageWrapper builds `max-w-${maxWidth}` at runtime (maxWidth: '7xl' |
  // '5xl' | 'full'), so those classes never appear literally in source.
  // Safelist them so the compiled CSS always includes them.
  safelist: [
    'max-w-7xl',
    'max-w-5xl',
    'max-w-full',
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
