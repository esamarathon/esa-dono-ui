/**
 * Donor-facing words for the incentive categories (CONTEXT.md § Donor-facing
 * display). The target category displays as "Targets" (#510); the code word stays
 * Target/FundTarget is code-only now; every screen shows "Targets". Surfaces take
 * the words from here, so a display-word change needs one edit, not five.
 *
 * This file is also the ONE category mapping of the donate page (#576 e): the
 * category switcher, the column headings and the bottom bar all walk
 * CATEGORY_TABS, so the order and the words exist once.
 */
import type { PoolCategory } from '@dono/shared';

/** Display word per pool category. */
export const CATEGORY_DISPLAY = { reward: 'Rewards', poll: 'Polls', target: 'Targets' } as const;

/** Lowercase singular noun per pool category, for donor sentences. */
export const CATEGORY_NOUN = { reward: 'reward', poll: 'poll', target: 'target' } as const;

/** Heading word per pool category (the copy pass words, kept per #576 decision 13). */
export const CATEGORY_TITLE = {
  poll: 'Vote in polls',
  target: 'Support targets',
  reward: 'Rewards',
} as const;

/** How the donation counts in one category: the heading's info tooltip (#575, kept). */
export const CATEGORY_TIP = {
  poll: "Your full donation counts toward polls. If you vote with less, the rest is added to your votes in proportion. If you don't vote, a moderator may assign the amount to a poll.",
  target:
    "Your full donation counts toward targets. If you choose less, the rest is added to your picks in proportion. If you pick none, it goes to this stream's current targets.",
  reward:
    "Your full donation counts toward rewards. Each reward has a fixed price. Any amount you don't use doesn't carry over.",
} as const;

/**
 * The categories in donor-page order — rewards, polls, targets — each with the
 * tab state its links and the resumable draft carry (?tab=rewards|polls|targets).
 * The one mapping: the switcher, the headings, the bottom bar and the review read
 * their order and words from here, and a new draft opens on the first one.
 */
export const CATEGORY_TABS: readonly {
  category: PoolCategory;
  tab: 'rewards' | 'polls' | 'targets';
}[] = [
  { category: 'reward', tab: 'rewards' },
  { category: 'poll', tab: 'polls' },
  { category: 'target', tab: 'targets' },
];
