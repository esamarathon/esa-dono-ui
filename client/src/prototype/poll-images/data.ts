/**
 * PROTOTYPE — throwaway, answers one question, not production code.
 *
 * Question: what should the staff poll-option picture step look like?
 * Three structurally different variants, switchable with `?variant=`, on the
 * throwaway route `/prototype/poll-images`. Run it with
 * `npm run prototype:poll-images`.
 *
 * No fetching and no mutations: fake polls live in `data.ts`, "saving" a crop
 * just puts one of these sample pictures on the option so the result is visible.
 */

const picture = (width: number, height: number, label: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 800 600">
      <rect width="800" height="600" fill="cadetblue"/>
      <circle cx="400" cy="210" r="86" fill="peachpuff"/>
      <path d="M300 560 Q300 320 400 320 Q500 320 500 560 Z" fill="crimson"/>
      <text x="400" y="80" font-family="monospace" font-size="48" fill="gold" text-anchor="middle">${label}</text>
      <text x="400" y="580" font-family="monospace" font-size="40" fill="white" text-anchor="middle">bottom</text>
    </svg>`,
  )}`;

/** Wide and tall samples, so a crop visibly keeps a different square. */
export const PHOTO_WIDE = picture(800, 600, 'top');
export const PHOTO_TALL = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900" viewBox="0 0 600 900">
    <rect width="600" height="900" fill="darkolivegreen"/>
    <circle cx="300" cy="260" r="96" fill="peachpuff"/>
    <path d="M180 880 Q180 380 300 380 Q420 380 420 880 Z" fill="dodgerblue"/>
    <text x="300" y="90" font-family="monospace" font-size="52" fill="gold" text-anchor="middle">tall</text>
  </svg>`,
)}`;

export interface ProtoOption {
  id: string;
  label: string;
  votes_cents: number;
  image_url: string | null;
}

export interface ProtoPoll {
  id: string;
  title: string;
  options: ProtoOption[];
}

export const POLLS: ProtoPoll[] = [
  {
    id: 'p1',
    title: 'Best runner',
    options: [
      { id: 'o1', label: 'Runner A', votes_cents: 1250, image_url: PHOTO_WIDE },
      { id: 'o2', label: 'Runner B', votes_cents: 900, image_url: null },
      { id: 'o3', label: 'Runner C', votes_cents: 450, image_url: PHOTO_TALL },
      { id: 'o4', label: 'Runner D', votes_cents: 100, image_url: null },
    ],
  },
  {
    id: 'p2',
    title: 'Best costume',
    options: [
      { id: 'o5', label: 'Knight', votes_cents: 700, image_url: null },
      { id: 'o6', label: 'Wizard', votes_cents: 250, image_url: null },
    ],
  },
];

/** The picture an option shows: the staged crop wins over the saved one. */
export function imageFor(
  option: ProtoOption,
  staged: Record<string, string | null>,
): string | null {
  return option.id in staged ? (staged[option.id] ?? null) : option.image_url;
}

export function money(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}
