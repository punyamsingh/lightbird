import type {Config} from 'tailwindcss';

const sans = ['var(--font-geist)', 'system-ui', 'sans-serif'];
const mono = ['var(--font-geist-mono)', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'];

export default {
  darkMode: ['class'],
  content: [
    './src/**/*.{ts,tsx}',
    '../../packages/ui/src/**/*.{ts,tsx}',          // dev (workspace)
    './node_modules/@lightbird/player-react/dist/**/*.js',     // production
  ],
  theme: {
    extend: {
      fontFamily: {
        sans,
        mono,
        // Only the LIGHTBIRD wordmark.
        wordmark: ['var(--font-orbitron)', ...sans],
        // Older names still used across the pages and the player.
        body: sans,
        headline: sans,
        code: mono,
      },
      colors: {
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        card: {
          DEFAULT: 'hsl(var(--card))',
          foreground: 'hsl(var(--card-foreground))',
        },
        popover: {
          DEFAULT: 'hsl(var(--popover))',
          foreground: 'hsl(var(--popover-foreground))',
        },
        primary: {
          DEFAULT: 'hsl(var(--primary))',
          foreground: 'hsl(var(--primary-foreground))',
        },
        secondary: {
          DEFAULT: 'hsl(var(--secondary))',
          foreground: 'hsl(var(--secondary-foreground))',
        },
        muted: {
          DEFAULT: 'hsl(var(--muted))',
          foreground: 'hsl(var(--muted-foreground))',
        },
        accent: {
          DEFAULT: 'hsl(var(--accent))',
          foreground: 'hsl(var(--accent-foreground))',
        },
        destructive: {
          DEFAULT: 'hsl(var(--destructive))',
          foreground: 'hsl(var(--destructive-foreground))',
        },
        border: 'hsl(var(--border))',
        input: 'hsl(var(--input))',
        ring: 'hsl(var(--ring))',
        // Site palette. The tokens above belong to the player.
        ground: 'hsl(var(--ground))',
        // The ground at 80%, for sections that let the background scene shimmer through.
        veil: 'hsl(var(--ground) / 0.8)',
        surface: {
          '1': 'hsl(var(--surface-1))',
          '2': 'hsl(var(--surface-2))',
        },
        hairline: {
          DEFAULT: 'var(--hairline)',
          strong: 'var(--hairline-strong)',
        },
        brand: 'hsl(var(--brand))',
        link: {
          DEFAULT: 'hsl(var(--link))',
          hover: 'hsl(var(--link-hover))',
        },
        subtle: 'hsl(var(--subtle))',
        dim: 'hsl(var(--dim))',
      },
      spacing: {
        // Top padding of a solid band the island rests on, such as the bar above the player.
        'island-band': 'calc(var(--island-bottom) + 0.5rem)',
        // Bottom edge of the island plus breathing room: sticky offsets and scroll margins.
        island: 'var(--island-clearance)',
        // Top padding for a page that starts under the island.
        'page-top': 'var(--page-top)',
      },
      borderRadius: {
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)',
      },
      transitionTimingFunction: {
        brand: 'var(--ease)',
      },
      keyframes: {
        'accordion-down': {
          from: { height: '0' },
          to: { height: 'var(--radix-accordion-content-height)' },
        },
        'accordion-up': {
          from: { height: 'var(--radix-accordion-content-height)' },
          to: { height: '0' },
        },
      },
      animation: {
        'accordion-down': 'accordion-down 0.2s ease-out',
        'accordion-up': 'accordion-up 0.2s ease-out',
      },
    },
  },
  plugins: [require('tailwindcss-animate')],
} satisfies Config;
