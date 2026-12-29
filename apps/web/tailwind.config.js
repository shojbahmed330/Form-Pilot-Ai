/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#101828",
        canvas: "#f6f7f9",
        accent: "#0f766e",
        navy: {
          50: "#f3f6fc",
          100: "#e4ebf7",
          200: "#c9d7ee",
          300: "#a3bbe0",
          400: "#7697ce",
          500: "#5578bb",
          600: "#425ea6",
          700: "#394d87",
          800: "#324270",
          900: "#1b2a4a",
          950: "#111c33",
        },
      },
      fontFamily: {
        sans: [
          "Inter",
          "Noto Sans Bengali",
          "Hind Siliguri",
          "ui-sans-serif",
          "system-ui",
          "-apple-system",
          "BlinkMacSystemFont",
          "Segoe UI",
          "sans-serif",
        ],
      },
      transitionTimingFunction: {
        "portal-out": "cubic-bezier(0.22, 1, 0.36, 1)",
      },
    },
  },
  plugins: [],
};
