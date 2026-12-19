/**
 * Donor-facing words for the incentive categories (CONTEXT.md § Donor-facing
 * display). The target category displays as "Targets" (#510); the code word stays
 * Target/FundGoal is code-only now; every screen shows "Targets". Surfaces take
 * the words from here, so a display-word change needs one edit, not five.
 */

/** Display word per pool category. */
export const CATEGORY_DISPLAY = { reward: 'Rewards', poll: 'Polls', goal: 'Targets' } as const;

/** Lowercase singular noun per pool category, for donor sentences. */
export const CATEGORY_NOUN = { reward: 'reward', poll: 'poll', goal: 'target' } as const;
