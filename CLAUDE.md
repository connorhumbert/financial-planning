# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A static Angular 18 site, the "Rent vs. Buy Calculator". It has two modes, picked with tabs at the top of the page:

- **Start with my rent** (`mode = 'rent'`): the user enters monthly rent costs, and the site solves for the **highest purchase price** whose monthly cost to own equals that rent.
- **Start with a home price** (`mode = 'price'`): the user enters a price, and the site shows the **monthly cost to own** it.

Each mode compares two financing scenarios side by side:

1. **100% financing, interest-only**: models Merrill Lynch / Bank of America **Mortgage 100**. The buyer finances the full price and pledges securities held in a Merrill account as collateral instead of selling them for a cash down payment. The model uses a pledge account of 39% of the price (`PLEDGE_ACCOUNT_SHARE`). The buyer keeps earning a yearly return on the 20% of the price they didn't pay down (`PLEDGE_INVESTED_SHARE`). The UI splits that return into two separate slices:
   - **Paid toward monthly cost** (`pledgeReturn`, default empty = 0%): this "pledge income" is subtracted from the cost, so it feeds the max-price solve.
   - **Left invested to grow** (`pledgeGrowthReturn`, default empty): this compounds yearly in the "30 years from now" look-ahead and Net worth only. It never changes a price or a monthly cost.
2. **80% financing, amortizing**: a conventional 20% down payment with a 30-year fixed principal-and-interest loan on the other 80%.

## Commands

```bash
npm install
npm start                      # ng serve, dev server at http://localhost:4200
npm run build                  # production build into dist/financial-planning/
npm test                       # Karma + Jasmine in Chrome, watch mode
npx ng test --watch=false --browsers=ChromeHeadless   # single headless run (CI-style)
npx ng test --include src/app/rent-vs-purchase/rent-vs-purchase.component.spec.ts  # one spec file
```

To run a single test or group of tests, temporarily change `it` to `fit` or `describe` to `fdescribe`. Revert it before committing. No linter or e2e runner is configured.

The production build sets a 4 kB error budget for each component's styles (`angular.json`). Keep shared styles in `src/styles.scss` so `rent-vs-purchase.component.scss` stays under it.

## Architecture

Nearly all of the app lives in one standalone component, `src/app/rent-vs-purchase/`. `AppComponent` only renders `<app-rent-vs-purchase>`. `main.ts` bootstraps with `appConfig` from `app.config.ts`. There is no router, because there is just one page.

Templates use the built-in control flow (`@if` / `@for` with a `track` expression), not `*ngIf` / `*ngFor`, and components import only the specific directives and pipes they need (e.g. `DecimalPipe`, `NgTemplateOutlet`) rather than `CommonModule`.

The dollar boxes (rent, purchase price, and the $ boxes in Loan & property: property tax, home insurance, maintenance, HOA dues) use `MoneyInputDirective` (`money-input.directive.ts`): a `type="text"` input that shows thousands commas as you type and keeps the caret in place, while `ngModel` holds a plain number (or `null` when empty). Number inputs can't show commas. The % boxes stay number inputs: they never reach 1,000, and home value growth can be negative.

### Calculation flow (`rent-vs-purchase.component.ts`)

Every input change calls `recalculate()`, which sends the work to one of two paths:

- **Rent mode**: `onRentCostChange()` adds the three rent fields (Rent, Utilities, Other) into `rentMonthlyPayment`. There is no renter's insurance field: the user asked for it to go under Other, then `onRentMonthlyPaymentChange()` solves for both prices:
  - **100%**: a closed-form solution in `maxInterestOnlyPrice()`. Yearly cost is linear in price, with a kink at the $750k mortgage-interest deduction cap (`MAX_DEDUCTIBLE_MORTGAGE`).
  - **80%**: a binary search in `calculateAmortizedMaxPurchasePrice()`. It doubles from $10M until the cost exceeds the budget (so there's no price ceiling), then bisects 100 times.
- **Price mode**: `calculateFromPrice()` sets both scenario prices to the entered price.

Both paths then run `setScenarioStats()`, which computes the pledge, tax savings, loan amount, P&I and the 100% side's monthly interest-only payment (`monthlyInterestOnly`, from the unrounded price). Both cards list the same six rows in the same order; the 80% card shows $0 for the pledge rows. That calls `buildBreakdowns()`, which builds the "How this adds up to your rent" line items. In price mode, the breakdown totals ÷ 12 are the monthly costs shown.

Last, `setScenarioStats()` calls `buildLookAhead()`, which builds the display-only "30 years from now" card. It shows only the 100% buyer's pledged investments: 20% × `purchasePriceExact` × (1 + growth)ⁿ, for years 0–30 (`LOAN_TERM_YEARS`). The chart, headline and "Each year" table all cover the full 30 years, with no show-more toggle. The user asked for no "10 years" anywhere. The user explicitly asked not to include an 80% home-equity comparison there, so don't add one back.

Then it calls `buildAmortization()`, which builds the 80% side's "30 years from now" card (display only). It pays the 80% loan month by month (interest = balance × rate ÷ 12, the rest of the P&I payment goes to principal) and adds each 12 months into a row in `amortizationRows`, covering years 0–30. Equity = down payment + principal paid. It doesn't count any change in the home's value. The card shows a stacked equity chart for years 0–30, the 30-year totals (`totalInterest`), and an "Amortization schedule" table of all 30 years. Year 1 for $800k at 6% matches calculator.net to the cent.

Then it calls `buildNetWorth()`, which builds the "Net worth" cards (display only). Home value in 30 years = price × (1 + `homeGrowthRate`)³⁰, where `homeGrowthRate` is the "Home value growth" input in Loan & property (default empty).
- **100% net worth** = home value + pledged investments in year 30 − the original loan (interest-only, so the full price).
- **80% net worth** = home value − loan balance left (the loan is paid off by year 30, so $0).

Each line is rounded to whole dollars, and the total is the sum of the rounded lines.

The two "30 years from now" cards sit side by side in a `.future-row`, which reuses the `.results` grid: 100% on the left, 80% on the right, each under its own column. The two Net worth cards sit in a second `.future-row` below them, rendered from the `#netWorthCard` template. The `.future-card`s share row heights through CSS subgrid, so their charts line up. When the 100% side has no maximum, placeholder cards (`#lookAheadUnavailable`, `#netWorthUnavailable`) keep the left slots, so the 80% cards stay in their column.

The 31-bar charts label the x-axis every 5 years (`xAxisLabel()`). Tooltips anchor to the plot edge near either end (`tooltipAlignStart()` / `tooltipAlignEnd()`).

The bar charts are plain HTML/CSS (`.la-*` classes in `styles.scss`), not SVG or a chart library, so their text stays full size on phones. Each has a hover/focus tooltip per year and a table that holds every value.

### Rules the code and tests depend on

- **Exact vs. rounded prices.** The headline prices (`purchasePrice`, `downPaymentPurchasePrice`) are whole dollars. The 80% price is rounded *down* so it never goes over the budget. The breakdowns and P&I use the unrounded `*Exact` prices, so in rent mode each breakdown totals **exactly** 12 × rent. Tests check this to the cent.
- **The `CostInput` % / $ duality.** Property tax and insurance can each be entered as a % of price or as $ per year. Whichever field the user edited last (`mode`) holds the real value. A % cost scales with price, so it counts toward the cost per dollar of price. A $ cost counts as a fixed cost, along with maintenance and HOA dues (both $ per year). These property costs are shared by both scenarios, since it's the same property.
- **Edge-case flags:**
  - `pledgeReturnTooHigh`: pledge income covers every cost that scales with price, so there is no maximum price.
  - `fixedCostsExceedRent`: flat costs alone use up the rent.
  - `rateBelowMinimum` / `onRateBlur`: the rate is clamped to at least 1% (`MIN_INTEREST_RATE`). This also guarantees the 80% binary search finds an upper bound. An empty rate stays empty on blur.
  - `needsRate` / `hasInput`: the interest rate starts empty, and the results wait for it. `hasInput` is true only when Step 1 (`hasStepOneInput`) and the rate are both filled in; until then the result cards say "Enter an interest rate".
- **Starting values.** Every rate starts at 0%: interest rate, property tax, home insurance and both pledge returns start as empty boxes with a "0" placeholder, and the tax bracket starts on 0%. The user asked for this. The spec's top-level `beforeEach` sets typical values (6% rate, 4% pledge return, 1% property tax, 0.25% insurance, 30% bracket) because the longhand tests are written for them; the "starting values" block checks the real defaults.
- **Tax savings** = min(loan, $750k) × rate × tax bracket, in both scenarios. The loan is the full price for the 100% scenario and 80% of the price for the 80% scenario. The same number is used for the solve and for the display.

### Tests

`rent-vs-purchase.component.spec.ts` is the spec for the math. Many tests are "longhand" examples, such as $4,000 rent at 6%. They recompute the result independently using a local `monthlyPayment()` helper, and they assert that the breakdown balances back to the rent. Tests drive the component through its public handlers (`setRent()` → `onRentCostChange()`, `onCostInput()`, `setMode()`) rather than by setting results directly. A `page` describe block checks the rendered DOM. When you change a formula, update the matching longhand test and keep the "balances" / "exact totals" tests passing.

## Styling

`src/styles.scss` holds the global design tokens (CSS custom properties on `:root`) and the shared controls. The component stylesheet only handles page layout. The info bubbles next to Utilities and Other come from one `#infoTip` template, fed by `utilitiesTip` / `otherTip` (`.info-tip-*` in `styles.scss`). They show on hover or keyboard focus through CSS. A click or tap pins one open (`openTip`, one at a time), and Escape or a second click hides it (`dismissedTip`) until the pointer or focus leaves. A click elsewhere closes it, since touch browsers don't always focus a tapped button. At ≤800px the rent grid has 2 columns, so `narrowAlign` opens each bubble away from the screen edge: Utilities (right column) opens leftward, and Other (left column) opens rightward. The font is Inter Variable, loaded via `@fontsource-variable/inter` in `angular.json`.

## Conventions

- The version lives in `package.json`. User-facing releases bump it and mention it in the commit message, e.g. `...; v0.3.0`.
- Commit messages are short, lowercase summaries, with clauses separated by `;`.
