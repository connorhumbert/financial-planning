# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A static Angular 18 site, titled "When it comes to mortgage financing, trust your common sense: keeping 100% of your money invested for your future is the fastest way to an early retirement." (a rent vs. buy calculator), with three paragraphs under the title (`.page-intro`). The title and paragraphs are the user's own words, so don't reword them. The "can" in "If you believe you can grow" is bold and white because the user asked for emphasis on it. On a computer the title is two lines, broken after "common sense:"; the user asked for the first part to have one look and sit on one line. The browser tab shows only "Trust your common sense". It has two modes, picked with tabs at the top of the page:

- **I am currently renting and would like to own** (`mode = 'rent'`, the "rent tab"; the user chose this title and the smaller text under it, "Compare how much house I can buy for the same monthly cost with 100% financing vs 80% financing"): the user enters monthly rent costs, and the site solves for the **highest purchase price** whose monthly cost to own equals that rent.
- **I am currently in the market to purchase a home** (`mode = 'price'`, the "price tab"; the user's title, with the smaller text under it, "Show me why I should finance 100% of the purchase price and only pay the interest cost vs financing 80% of the purchase price and amortize the payment"): the user enters a price, and the site shows the **monthly cost to own** it.

Each mode compares two financing scenarios side by side:

1. **100% financing, interest-only**: models Merrill Lynch / Bank of America **Mortgage 100**. The buyer finances the full price and pledges securities held in a Merrill account as collateral instead of selling them for a cash down payment. The model uses a pledge account of 39% of the price (`PLEDGE_ACCOUNT_SHARE`). The buyer keeps earning a yearly return on the 20% of the price they didn't pay down (`PLEDGE_INVESTED_SHARE`). The UI splits that return into two separate slices:
   - **Paid toward monthly cost** (`pledgeReturn`, default empty = 0%): this "pledge income" is subtracted from the cost, so it feeds the max-price solve.
   - **Left invested to grow** (`pledgeGrowthReturn`, default empty): this compounds monthly (yearly rate ÷ 12) in the pledged investments: the Net worth card and its Pledged investments by year table, plus the flagged-off "30 years from now" card. It never changes a price or a monthly cost.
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

The dollar boxes (rent, purchase price, and the $ boxes in Loan & property: property tax, home insurance, maintenance, HOA dues, utilities, other) use `MoneyInputDirective` (`money-input.directive.ts`): a `type="text"` input that shows thousands commas as you type and keeps the caret in place, while `ngModel` holds a plain number (or `null` when empty). Number inputs can't show commas. The % boxes stay number inputs: they never reach 1,000, and home value growth can be negative.

### Calculation flow (`rent-vs-purchase.component.ts`)

Every input change calls `recalculate()`, which sends the work to one of two paths:

- **Rent mode**: `onRentCostChange()` adds the three rent fields (Rent, Utilities, Other) into `rentMonthlyPayment`. There is no renter's insurance field: the user asked for it to go under Other, then `onRentMonthlyPaymentChange()` solves for both prices:
  - **100%**: a closed-form solution in `maxInterestOnlyPrice()`. Yearly cost is linear in price, with a kink at the $750k mortgage-interest deduction cap (`MAX_DEDUCTIBLE_MORTGAGE`).
  - **80%**: a binary search in `calculateAmortizedMaxPurchasePrice()`. It doubles from $10M until the cost exceeds the budget (so there's no price ceiling), then bisects 100 times.
- **Price mode**: `calculateFromPrice()` sets both scenario prices to the entered price.

Both paths then run `setScenarioStats()`, which computes the pledge, tax savings, loan amount, P&I and the 100% side's monthly interest-only payment (`monthlyInterestOnly`, from the unrounded price). Both cards list the same six rows in the same order, inside a closed "See loan amount, tax savings and more" disclosure (`.stat-details`). The user chose the order: loan amount, monthly payment, tax savings, down payment, pledge account, pledge income; the 80% card shows $0 for the pledge rows. That calls `buildBreakdowns()`, which builds the "How this is calculated" line items. In price mode, the breakdown totals ÷ 12 are the monthly costs shown.

**Feature flag: `thirtyYearCards` (off).** `src/app/feature-flags.ts` holds `FEATURE_FLAGS`; the component copies it into `features` (a test can turn a flag on for one component). The two "30 years from now" cards are hidden behind `features.thirtyYearCards`. The user said they aren't needed anymore but asked to keep the code, so don't delete it. Their numbers are still calculated (`buildLookAhead()` / `buildAmortization()` always run), because Net worth and the two tables use them. The "Pledged investments by year" and "Amortization schedule" tables moved out of those cards into the Net worth cards: they're the `#eachYearTable` / `#scheduleTable` templates, passed to `#netWorthCard` as `table`, so each exists once whether the flag is on or off. The cards' tests turn the flag on so their code stays tested.

Last, `setScenarioStats()` calls `buildLookAhead()`, which builds the display-only "30 years from now" card (flagged off). It shows only the 100% buyer's pledged investments: 20% × `purchasePriceExact` × (1 + growth ÷ 12)^(12n), for years 0–30 (`LOAN_TERM_YEARS`). "Left invested to grow" compounds **monthly** at the yearly rate ÷ 12, the same way the mortgage charges interest. The user asked for this, so don't switch it back to yearly. The chart, headline and "Pledged investments by year" table (now in the 100% Net worth card) all cover the full 30 years, with no show-more toggle. The user asked for no "10 years" anywhere. The user explicitly asked not to include an 80% home-equity comparison there, so don't add one back.

**Monthly savings invested (price tab only).** Before `buildLookAhead()`, `setScenarioStats()` sets `monthlyPledgeAddition` = 80% monthly cost − 100% monthly cost, each rounded to the cent as shown, when 100% is cheaper; otherwise $0. It's always $0 on the rent tab, where both costs equal the rent. The user asked for this to be applied automatically, with no toggle. `buildLookAhead()` adds it to the pledged investments at the end of every month, and it grows at "Left invested to grow" ÷ 12 a month, like the starting 20%. Each `LookAheadRow` has `added` (12 × the monthly amount) and `investmentGrowth` (market growth only), so last year + added + growth = this year. On the price tab, the Pledged investments by year table gets an "Added ($X/mo)" column (it shows $0 when 100% isn't cheaper, as the user chose), and both result cards get a 7th row, "Monthly cost savings invested" ($X on 100%, always $0.00 on 80%), so the two lists still match. The Net worth Pledged investments line says "+ $X/mo added".

Then it calls `buildAmortization()`, which builds the 80% side's "30 years from now" card (display only, flagged off). It pays the 80% loan month by month (interest = balance × rate ÷ 12, the rest of the P&I payment goes to principal) and adds each 12 months into a row in `amortizationRows`, covering years 0–30. Equity = down payment + principal paid. It doesn't count any change in the home's value. The card shows a stacked equity chart for years 0–30 and the 30-year totals (`totalInterest`). Its "Amortization schedule" table of all 30 years is now in the 80% Net worth card. Year 1 for $800k at 6% matches calculator.net to the cent.

**Tax savings year by year.** Then it calls `buildTaxSavings()` (display only), which fills `taxSavingsRows` for years 1–30. The 100% side's tax savings never change, because its loan is never paid down. The 80% side's shrink with the balance (each month: min(balance, $750k) × rate ÷ 12 × bracket), so that side costs more each month than at the start. To keep both buyers' spending equal, the 100% buyer invests that extra amount at the end of each month at "Left invested to grow" ÷ 12; the 80% net worth isn't reduced. On the price tab only the amount beyond `monthlyPledgeAddition` counts, so nothing is counted twice; if 100% starts out costing more, nothing is invested until the lost tax savings outgrow that gap (`monthlyCostGap()`). Prices, monthly costs and the "Tax savings per year" rows still use the first-year number. The result is the "Extra invested tax savings" line in Net worth and the "Extra invested tax savings by year" table in the 100% card; both are hidden at a 0% bracket.

Then it calls `buildNetWorth()`, which builds the "Net worth" cards (display only). Home value in 30 years = price × (1 + `homeGrowthRate`)³⁰, where `homeGrowthRate` is the "Home value growth" input in Loan & property (default empty).
- **100% net worth** = home value + pledged investments in year 30 + extra invested tax savings − the original loan (interest-only, so the full price).
- **80% net worth** = home value − loan balance left (the loan is paid off by year 30, so $0).

Both cards list the same lines in the same order (Home value, Pledged investments, Extra invested tax savings, Loan balance); the 80% card shows $0 for the middle two. The user asked for this, so a line added to one card goes on both.

The rent tab briefly had a third "Keep renting" card (v0.10.0 and v0.10.1). The user didn't like it and asked to take it out, so don't add it back.

Each line is rounded to whole dollars, and the total is the sum of the rounded lines.

When the flag is on, the two "30 years from now" cards sit side by side in a `.future-row`, which reuses the `.results` grid: 100% on the left, 80% on the right, each under its own column. The two Net worth cards sit in their own `.future-row` (`#netWorthRow`) below, rendered from the `#netWorthCard` template, each ending with its collapsed table. The `.future-card`s share row heights through CSS subgrid (4 rows: header, summary, chart or lines, rest), so their charts and tables line up. When the 100% side has no maximum, placeholder cards (`#lookAheadUnavailable`, `#netWorthUnavailable`) keep the left slots, so the 80% cards stay in their column.

The 31-bar charts label the x-axis every 5 years (`xAxisLabel()`). Tooltips anchor to the plot edge near either end (`tooltipAlignStart()` / `tooltipAlignEnd()`).

**Answer first (the look the user chose).** The page has a dark header band, a net worth answer panel and an answer bar:
- `#answerPanel` is the last box on the page on both tabs, below the Net worth cards (the user moved it there from above the result cards), and shows the difference between the two Net worth totals (`netWorthDifference`), then both totals as bars. Either side can win, and the wording follows. While "Left invested to grow" is blank it asks for that box instead of naming a winner, because the 100% side's investments wouldn't be growing yet; a typed 0 counts. It needs both net worths (`showAnswer`), so it's hidden when there's no maximum price.
- The 100% and 80% result cards match that panel (the user asked for this), on both tabs: dark blue, a big number and a bar to scale (`resultBarWidth()`) of the highest price or the monthly cost. `.result-card` in `styles.scss` overrides the color tokens, so anything put inside those cards should use tokens, not fixed colors.
- Every card that isn't dark blue has a light blue background (`.card`), including the Net worth cards; the user asked for the white sections to match sections 1 and 2. Boxes inside a card (inputs, totals, tables) stay white or near white, so the red and green prompts stand out and the numbers are easy to read.
- Both numbered sections (section 1 on either tab, and Loan & property) also have a dark blue heading band (`.color-card`).
- Every bar that opens to show more (each `summary`, such as "How this is calculated") is light purple with dark purple text (`--color-opener*`), the same on dark and light cards. The user asked for these to have a color of their own, so don't use purple for anything else. Each ends in "(tap here)" (`.tap-hint`, the user's words), hidden while the bar is open.
- `#answerDock` sticks to the bottom of the window with both sides' highest price (rent tab) or monthly cost (price tab). In a window under 480px tall it doesn't stick.
- Each side has one color wherever the two are compared: `--color-side-100` (blue) and `--color-side-80` (orange), applied with `.is-100` / `.is-80`.

The bar charts are plain HTML/CSS (`.la-*` classes in `styles.scss`), not SVG or a chart library, so their text stays full size on phones. Each has a hover/focus tooltip per year and a table that holds every value.

### Rules the code and tests depend on

- **Exact vs. rounded prices.** The headline prices (`purchasePrice`, `downPaymentPurchasePrice`) are whole dollars. The 80% price is rounded *down* so it never goes over the budget. The breakdowns and P&I use the unrounded `*Exact` prices, so in rent mode each breakdown totals **exactly** 12 × rent. Tests check this to the cent.
- **The `CostInput` % / $ duality.** Property tax and insurance can each be entered as a % of price or as $ per year. Whichever field the user edited last (`mode`) holds the real value. A % cost scales with price, so it counts toward the cost per dollar of price. A $ cost counts as a fixed cost, along with maintenance, HOA dues, and the owner's **Utilities** and **Other** costs (`ownerUtilities` / `ownerOther`). All four are entered as $ per **month** (the user asked for this), and `yearlyFlatCosts()` multiplies them by 12, since the calculations, the breakdown lines and the fixed-costs notice stay yearly. Property tax and insurance are still entered per year. Each shows as its own breakdown line ("Utilities", "Other costs") and in the fixed-costs notice. These property costs are shared by both scenarios, since it's the same property.
- **Edge-case flags:**
  - `pledgeReturnTooHigh`: pledge income covers every cost that scales with price, so there is no maximum price.
  - `fixedCostsExceedRent`: flat costs alone use up the rent.
  - `rateBelowMinimum` / `onRateBlur`: the rate is clamped to at least 1% (`MIN_INTEREST_RATE`). This also guarantees the 80% binary search finds an upper bound. An empty rate stays empty on blur.
  - `needsRate` / `hasInput`: the interest rate starts empty, and the results wait for it. `hasInput` is true only when Step 1 (`hasStepOneInput`) and the rate are both filled in; until then the result cards say "Enter an interest rate".
- **Starting values.** Every rate starts at 0%: interest rate, property tax, home insurance and both pledge returns start as empty boxes with a "0" placeholder, and the tax bracket starts on 0%. The user asked for this. The spec's top-level `beforeEach` sets typical values (6% rate, 4% pledge return, 1% property tax, 0.25% insurance, 30% bracket) because the longhand tests are written for them; the "starting values" block checks the real defaults.
- **Tax savings** = min(loan, $750k) × rate × tax bracket, in both scenarios. The loan is the full price for the 100% scenario and 80% of the price for the 80% scenario. The same first-year number is used for the solve and for the display; only `buildTaxSavings()` follows it over time.

### Tests

`rent-vs-purchase.component.spec.ts` is the spec for the math. Many tests are "longhand" examples, such as $4,000 rent at 6%. They recompute the result independently using a local `monthlyPayment()` helper, and they assert that the breakdown balances back to the rent. Tests drive the component through its public handlers (`setRent()` → `onRentCostChange()`, `onCostInput()`, `setMode()`) rather than by setting results directly. A `page` describe block checks the rendered DOM. When you change a formula, update the matching longhand test and keep the "balances" / "exact totals" tests passing.

## Styling

`src/styles.scss` holds the global design tokens (CSS custom properties on `:root`) and the shared controls. The component stylesheet only handles page layout. Whichever calculator tab is selected is green (the user asked for this on both tabs). Each tab's top line (`.mode-tab-title`) is large and extra bold because the user asked for "I am currently renting and would like to own" to be more prominent. Both titles fit on one line on a computer. The box to fill in next is red (`nextBox` → `.is-next`), as a prompt the user asked for through every section: the Step 1 boxes, then every Loan & property box in page order (`PROMPT_BOXES`). The % and $ boxes of property tax and home insurance turn red together, since either one will do. It moves on as soon as a box has a value (a typed 0 counts). Focusing a later box skips the blank ones before it (`skippedBoxes`), except Rent, Purchase price and Interest rate, which the results need. The tax bracket always has a value, so opening it is enough, and leaving the last box ends the prompts. A box holding a number above zero is green (`isAboveZero()` → `.is-filled`), which the user asked for to show an entry was made; 0, blank and negative boxes stay white, and so does a box whose error message is showing (rate too low, pledge return too high). Of a % / $ pair, only the box with the number is green. The info bubbles next to Utilities and Other come from one `#infoTip` template, fed by `utilitiesTip` / `otherTip` (`.info-tip-*` in `styles.scss`). The Utilities and Other boxes in Loan & property have their own bubbles, `ownerUtilitiesTip` / `ownerOtherTip`. Their titles are different because both cards show on the rent tab, so every button needs a unique aria-label. They show on hover or keyboard focus through CSS. A click or tap pins one open (`openTip`, one at a time), and Escape or a second click hides it (`dismissedTip`) until the pointer or focus leaves. A click elsewhere closes it, since touch browsers don't always focus a tapped button. At ≤800px the rent grid has 2 columns, so `narrowAlign` opens each bubble away from the screen edge: Utilities (right column) opens leftward, and Other (left column) opens rightward. Both owner bubbles open rightward (`'start'`): from 560 to 800px they fit from the right column, and below 560px the assumptions grid is a single column. The font is Figtree Variable, loaded via `@fontsource-variable/figtree` in `angular.json`.

## Wording

- **"Rent" vs. "cost to rent".** The rent tab's total includes utilities and other costs, so call it the "monthly cost to rent". "Rent" alone means only the Rent box.
- The sentence under "What your rent could buy" (`#rentQuestion`) is the user's wording: "How much house could you buy assuming the same monthly cost as your current rental expense of $X?", where $X is the total monthly cost to rent. Before any rent is entered it ends at "expense?".
- The 80% result card says "30-year amortized loan · 20% down payment"; the user chose "amortized" over "fixed".
- The "Extra invested" note under "Extra invested tax savings by year" (`#extraInvestedNote`) is wording the user approved. The user asked for nothing more in it, even when 100% starts out costing more on the price tab and invests only what's left after that gap.
- In the 100% Net worth card, the Pledged investments and Extra invested tax savings lines end in "growing at X% per year" (the user's wording; "changing at" when the rate is negative).
- In the note under Pledge account return (`#pledgeTotal`), "Only 20% of the purchase price is used in the pledge account return calculation" is the user's wording.
- Text that states an assumption says so (e.g. itemized deductions, interest-only payments for all 30 years).
- `formatRate()` shows a yearly rate with a true minus sign, and wording around a rate has to read well when it's negative.

## Conventions

- The version lives in `package.json`. User-facing releases bump it and mention it in the commit message, e.g. `...; v0.3.0`.
- Commit messages are short, lowercase summaries, with clauses separated by `;`.
