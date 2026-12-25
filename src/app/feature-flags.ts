// Feature flags: switch parts of the page on or off without deleting their code.
// Flip a value to true to bring that part back.
export const FEATURE_FLAGS = {
  // The two "30 years from now" cards (100%: pledged investments chart; 80%: home
  // equity chart and 30-year totals). Off because they aren't needed anymore. Their
  // "Pledged investments by year" and "Amortization schedule" tables now live in the Net worth cards,
  // and their numbers are still calculated, since Net worth and those tables use them.
  thirtyYearCards: false,
} as const;

export type FeatureFlags = { -readonly [K in keyof typeof FEATURE_FLAGS]: boolean };
