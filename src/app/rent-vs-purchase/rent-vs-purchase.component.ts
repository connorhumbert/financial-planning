import { Component, ElementRef, HostListener } from '@angular/core';
import { DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';

import { FEATURE_FLAGS, FeatureFlags } from '../feature-flags';
import { MoneyInputDirective } from './money-input.directive';

// Mortgage interest deduction applies to interest on up to this much mortgage debt
// (limit for loans taken out after Dec 15, 2017).
const MAX_DEDUCTIBLE_MORTGAGE = 750_000;
// Lowest interest rate (%) allowed. The rate starts empty, and the results wait
// until one is entered.
const MIN_INTEREST_RATE = 1;
// 100% financing pledge: the pledge account is 39% of the purchase price, and the
// buyer earns a yearly return on 20% of the purchase price (the down payment they
// didn't have to make). That return is split in two separate slices:
//   - paid toward the monthly cost (editable, default empty = 0%): lowers the cost, and
//     so feeds the max-price solve;
//   - left invested to grow (editable, default empty): compounds monthly in the
//     30-year look-ahead and Net worth only, and never changes the price or the
//     monthly cost.
const PLEDGE_ACCOUNT_SHARE = 0.39;
const PLEDGE_INVESTED_SHARE = 0.20;

// A yearly housing cost shown as both a % of purchase price and a $ amount.
// Whichever field the user edited last (`mode`) holds the real value; the other
// is derived from the current purchase price.
interface CostInput {
  mode: 'percent' | 'dollar';
  value: number | null; // % of purchase price per year, or $ per year
}

// An info bubble beside a field label: a short bulleted list and a note.
interface InfoTip {
  id: 'utilities' | 'other' | 'ownerUtilities' | 'ownerOther';
  title: string;
  items: string[];
  note: string;
  // At ≤800px, 'end' opens leftward (for a field in the right column of the
  // 2-column rent grid) and 'start' opens rightward (for a field whose label is
  // near the left of the screen). Wider, it's centered.
  narrowAlign: 'start' | 'end';
}

// One line of a "How this is calculated" breakdown (display only).
export interface BreakdownLine {
  label: string;
  detail: string;
  amount: number; // negative for savings and income
}

// One year of the 100% look-ahead (end-of-year values), years 0 to LOAN_TERM_YEARS.
export interface LookAheadRow {
  year: number;            // 0 = today
  investments: number;     // 100%: pledged investments (20% of price, compounding, plus monthly additions)
  added: number;           // monthly additions put in during this year (12 × monthlyPledgeAddition)
  investmentGrowth: number; // market growth during this year, not counting what was added
}

// One year of the renter's investments (end-of-year values), years 0 to LOAN_TERM_YEARS.
export interface RenterRow {
  year: number; // 0 = today
  investments: number;
  growth: number; // during this year
}

// One year's bar in the look-ahead chart; height is % of the y-axis top.
export interface LookAheadBar {
  year: number;
  investmentsHeight: number;
}

// One year of the 80% loan's amortization schedule (end-of-year values).
export interface AmortizationRow {
  year: number;          // 0 = today
  interest: number;      // interest paid during this year
  principal: number;     // principal paid during this year
  balance: number;       // loan balance left at year end
  principalPaid: number; // principal paid since the start
  equity: number;        // down payment + principal paid (no change in home value)
}

// One year's stacked bar in the equity chart; heights are % of the y-axis top.
export interface EquityBar {
  year: number;
  downPaymentHeight: number;
  principalHeight: number;
}

// One year of mortgage interest tax savings, both scenarios (display only).
export interface TaxSavingsRow {
  year: number;             // 1 to LOAN_TERM_YEARS
  interestOnly: number;     // 100%: the same every year, since the loan is never paid down
  amortizing: number;       // 80%: shrinks with the loan balance
  extraInvested: number;    // put into the 100% buyer's investments during this year
  extraInvestments: number; // those additions plus their growth, at year end
}

// One line of a "Net worth" table (display only), in whole dollars.
export interface NetWorthLine {
  label: string;
  detail: string;
  amount: number; // negative for the loan still owed
}

const LOAN_TERM_YEARS = 30;
// 80% financing: 20% of the price is paid down, the rest is the loan.
const DOWN_PAYMENT_SHARE = 0.20;

// Which calculator is showing:
//   'rent'  — enter monthly rent, get the max purchase price
//   'price' — enter a purchase price, get the monthly cost to own
export type CalculatorMode = 'rent' | 'price';

// The boxes to fill in, in page order. Names match the inputs' ids, except that
// property tax and home insurance each have a % and a $ box (`...Pct` / `...Dollar`)
// that count as one.
const LOAN_AND_PROPERTY_BOXES = [
  'rate', 'taxBracket', 'realEstateTax', 'homeOwnerIns', 'maintenance', 'hoaDues',
  'ownerUtilities', 'ownerOther', 'homeGrowthRate', 'pledgeReturn', 'pledgeGrowthReturn',
] as const;
type PromptBox = 'homePrice' | 'rentBase' | 'rentUtilities' | 'rentOther' | (typeof LOAN_AND_PROPERTY_BOXES)[number];
const PROMPT_BOXES: Record<CalculatorMode, PromptBox[]> = {
  rent: ['rentBase', 'rentUtilities', 'rentOther', ...LOAN_AND_PROPERTY_BOXES],
  price: ['homePrice', ...LOAN_AND_PROPERTY_BOXES],
};
// The results need these, so moving on without filling them in doesn't skip them.
const REQUIRED_BOXES: PromptBox[] = ['homePrice', 'rentBase', 'rate'];

@Component({
  selector: 'app-rent-vs-purchase',
  standalone: true,
  templateUrl: './rent-vs-purchase.component.html',
  styleUrl: './rent-vs-purchase.component.scss',
  imports: [DecimalPipe, NgTemplateOutlet, FormsModule, MoneyInputDirective],
})
export class RentVsPurchaseComponent {
  constructor(private readonly host: ElementRef<HTMLElement>) {}

  // A copy, so a test can turn a flag on for one component.
  features: FeatureFlags = { ...FEATURE_FLAGS };

  mode: CalculatorMode = 'rent';
  // Purchase price entered on the "Start with a home price" tab
  homePrice: number | null = null;

  purchasePrice: number = 0;
  downPayment: number = 0;
  rate: number | null = null; // %, empty until entered
  readonly minInterestRate = MIN_INTEREST_RATE;
  incomeFromPledge: number = 0;
  pledgeAmount: number = 0;
  taxSavings: number = 0;
  monthlyInterestOnly: number = 0; // 100% column's bank payment: price × rate ÷ 12

  // Property costs, shared by both purchase columns (it's the same property).
  // For % / $ costs, the field not last edited is derived from each column's own price.
  // They start empty (0%), like the other assumptions.
  realEstateTax: CostInput = { mode: 'percent', value: null };
  homeOwnerIns: CostInput = { mode: 'percent', value: null };
  maintenance: number | null = null; // $ per month
  hoaDues: number | null = null;     // $ per month
  ownerUtilities: number | null = null; // $ per month, paid as the owner
  ownerOther: number | null = null;     // $ per month, paid as the owner

  // Yearly return (%) on the pledged 20% of the price, paid toward the monthly cost
  pledgeReturn: number | null = null;
  // Yearly return (%) on the pledged 20% of the price, left invested to grow
  pledgeGrowthReturn: number | null = null;

  // Yearly change (%) in the home's value; used only for Net worth (display only)
  homeGrowthRate: number | null = null;

  // "30 years from now" look-ahead, rebuilt on every recalculation (display only)
  lookAheadRows: LookAheadRow[] = [];
  // Price tab only: when 100% costs less per month than 80%, the difference is
  // added to the pledged investments every month, automatically. It's the
  // difference of the two monthly costs as shown (to the cent); $0 when 100% costs
  // the same or more, and always $0 on the rent tab (both costs equal the rent).
  monthlyPledgeAddition = 0;
  lookAheadBars: LookAheadBar[] = [];
  lookAheadTicks: number[] = []; // y-axis values, bottom to top
  lookAheadTop = 0;              // y-axis maximum
  hoveredYear: number | null = null;

  // "30 years from now" for the 80% scenario: the loan's amortization schedule and
  // the home equity it builds (display only).
  readonly loanTermYears = LOAN_TERM_YEARS;
  amortizationRows: AmortizationRow[] = []; // years 0 to LOAN_TERM_YEARS
  equityBars: EquityBar[] = [];
  equityTicks: number[] = [];
  equityTop = 0;
  totalInterest = 0;                        // interest paid over the whole loan
  hoveredEquityYear: number | null = null;

  // Tax savings year by year, and what the 100% buyer invests as the 80% side's
  // tax break shrinks (display only; the prices and monthly costs are first-year).
  taxSavingsRows: TaxSavingsRow[] = []; // years 1 to LOAN_TERM_YEARS

  // "Net worth" in LOAN_TERM_YEARS years, per scenario (display only). Each line is
  // whole dollars and the total is their sum, so the table adds up on screen.
  ioHomeValue = 0;    // 100% home value in LOAN_TERM_YEARS years
  amortHomeValue = 0; // 80% home value in LOAN_TERM_YEARS years
  ioNetWorthLines: NetWorthLine[] = [];
  ioNetWorth = 0;
  amortNetWorthLines: NetWorthLine[] = [];
  amortNetWorth = 0;
  // Rent tab only: the "Keep renting" card
  renterRows: RenterRow[] = [];
  renterNetWorthLines: NetWorthLine[] = [];
  renterNetWorth = 0;
  // True when pledge income would cover all price-based costs (no maximum price)
  pledgeReturnTooHigh = false;
  // Highest pledge return (%) that still gives a maximum price at current settings
  maxPledgeReturn = 0;

  // Rent tab: true when costs that don't depend on the price (tax and insurance
  // entered in $, maintenance, HOA, utilities, other) already reach the rent, so no price fits.
  fixedCostsExceedRent = false;
  fixedCostsPerYear = 0;
  fixedCostItems: { label: string; amount: number }[] = []; // nonzero items, $ per year

  rentPurchasePrice: number = 0;
  rentMonthlyPayment: number = 0; // total of the rent cost fields below; drives all calculations

  // Monthly rent cost breakdown
  rentBase: number | null = null;
  rentUtilities: number | null = null;
  rentOther: number | null = null;

  // Info bubbles beside the Utilities and Other labels (rent tab). They show on
  // hover or keyboard focus through CSS; a click or tap pins one open (openTip),
  // and Escape or a second click hides it (dismissedTip) until the pointer or
  // focus leaves.
  readonly utilitiesTip: InfoTip = {
    id: 'utilities',
    title: 'Common utilities',
    items: ['Electricity', 'Gas', 'Water & sewer', 'Heating oil or propane', 'Internet', 'Trash & recycling'],
    note: 'Count only the ones you pay yourself, not ones your rent already covers.',
    narrowAlign: 'end',
  };
  readonly otherTip: InfoTip = {
    id: 'other',
    title: 'Other monthly costs',
    items: ["Renter's insurance", 'Parking', 'Pet rent'],
    note: 'Enter monthly amounts. For a yearly cost, like renter\'s insurance, divide by 12.',
    narrowAlign: 'start',
  };
  // Info bubbles beside Utilities and Other in Loan & property (both tabs). Their
  // titles differ from the rent tab's, since both cards show on the rent tab. They
  // open rightward on narrow screens: from 560 to 800px they fit from the right
  // column, and below 560px the grid is one column, so both labels are at the left.
  readonly ownerUtilitiesTip: InfoTip = {
    id: 'ownerUtilities',
    title: "Utilities you'd pay as an owner",
    items: ['Electricity', 'Gas', 'Water & sewer', 'Heating oil or propane', 'Internet', 'Trash & recycling'],
    note: 'Enter a monthly amount. For a yearly bill, divide by 12. Skip any your HOA dues already cover.',
    narrowAlign: 'start',
  };
  readonly ownerOtherTip: InfoTip = {
    id: 'ownerOther',
    title: 'Other monthly costs of owning',
    items: ['Flood or earthquake insurance', 'Pest control', 'Lawn care & landscaping', 'Snow removal', 'Security monitoring'],
    note: 'Enter a monthly amount. For a yearly cost, divide by 12. Skip anything you counted under Maintenance.',
    narrowAlign: 'start',
  };
  // Optional boxes the user left as they were and moved past.
  private readonly skippedBoxes = new Set<PromptBox>();

  openTip: InfoTip['id'] | null = null;
  dismissedTip: InfoTip['id'] | null = null;

  downPaymentPurchasePrice: number = 0;
  // Unrounded prices (headline prices above are whole dollars). The breakdowns use
  // these so each one totals exactly 12 × rent instead of drifting by a few cents.
  purchasePriceExact = 0;
  downPaymentPurchasePriceExact = 0;
  downPaymentTaxSavings: number = 0;
  mortgageAmountDownPayment: number = 0;
  monthlyPrincipalAndInterest: number = 0; // 80% column's bank payment

  // "How this is calculated" breakdowns, rebuilt on every recalculation
  interestOnlyBreakdown: BreakdownLine[] = []; // yearly amounts
  interestOnlyYearlyTotal = 0;
  amortizedBreakdown: BreakdownLine[] = [];    // yearly amounts
  amortizedYearlyTotal = 0;
  amortizedMonthlyTotal = 0;                   // yearly total ÷ 12

  taxBracket: number = 0; // %, chosen from incrementOptions
  readonly incrementOptions: number[] = Array.from({ length: 11 }, (_, i) => i * 5); // [0, 5, 10, ..., 50]

  // Switch calculators. Step 2 (loan & property) is shared, so only Step 1 changes.
  setMode(mode: CalculatorMode): void {
    this.mode = mode;
    this.recalculate();
  }

  // The box to fill in next, shown in red: the first empty one that wasn't
  // skipped, or null when there's none left. A typed 0 counts as filled in.
  get nextBox(): PromptBox | null {
    return PROMPT_BOXES[this.mode].find(box => !this.isFilledIn(box) && !this.skippedBoxes.has(box)) ?? null;
  }

  private isFilledIn(box: PromptBox): boolean {
    // The tax bracket always has a value; 0% is where it starts.
    if (box === 'taxBracket') return this.taxBracket !== 0;
    const value = box === 'realEstateTax' || box === 'homeOwnerIns' ? this[box].value : this[box];
    return value != null;
  }

  // A box holding a number above zero is green, so the user sees their entry took.
  isAboveZero(value: number | null): boolean {
    return value != null && value > 0;
  }

  private promptBoxOf(event: FocusEvent): PromptBox | undefined {
    const name = (event.target as HTMLElement).id.replace(/(Pct|Dollar)$/, '');
    return PROMPT_BOXES[this.mode].find(box => box === name);
  }

  // Moving to a later box skips the optional ones before it. Opening the tax
  // bracket is enough for that one: picking the 0% it starts on changes nothing,
  // so the browser wouldn't report it.
  @HostListener('focusin', ['$event'])
  onFocusIn(event: FocusEvent): void {
    const current = this.promptBoxOf(event);
    if (!current) return;
    const boxes = PROMPT_BOXES[this.mode];
    const passed = boxes.slice(0, boxes.indexOf(current) + (current === 'taxBracket' ? 1 : 0));
    for (const box of passed) {
      if (!REQUIRED_BOXES.includes(box)) this.skippedBoxes.add(box);
    }
  }

  // Nothing comes after the last box, so leaving it skips it.
  @HostListener('focusout', ['$event'])
  onFocusOut(event: FocusEvent): void {
    const box = this.promptBoxOf(event);
    if (box && box === PROMPT_BOXES[this.mode].at(-1)) this.skippedBoxes.add(box);
  }

  // Recalculate the results for whichever calculator is showing.
  recalculate(): void {
    if (this.mode === 'price') {
      this.calculateFromPrice();
    } else {
      this.onRentMonthlyPaymentChange();
    }
  }

  // True once Step 1 has a value.
  get hasStepOneInput(): boolean {
    return this.mode === 'price'
      ? (Number(this.homePrice) || 0) > 0
      : this.rentMonthlyPayment > 0;
  }

  // True until an interest rate is entered; the results wait for one.
  get needsRate(): boolean {
    return this.rate == null || String(this.rate) === '';
  }

  // The results show once Step 1 and the interest rate are both filled in.
  get hasInput(): boolean {
    return this.hasStepOneInput && !this.needsRate;
  }

  // Monthly cost to own, per scenario: the breakdown totals at the current prices.
  get ioMonthlyCost(): number {
    return this.interestOnlyYearlyTotal / 12;
  }

  get amortMonthlyCost(): number {
    return this.amortizedMonthlyTotal;
  }

  // The price tab never shows this: there, any price simply has a cost.
  get showFixedCostsNotice(): boolean {
    return this.mode === 'rent' && this.fixedCostsExceedRent;
  }

  // "Start with a home price": both scenarios use the entered price, and the
  // breakdown totals give the monthly cost of each.
  calculateFromPrice(): void {
    const price = Math.max(Number(this.homePrice) || 0, 0);
    this.pledgeReturnTooHigh = false;
    this.purchasePrice = this.purchasePriceExact = price;
    this.downPaymentPurchasePrice = this.downPaymentPurchasePriceExact = price;
    this.setScenarioStats(
      this.effectiveRate() / 100,
      this.taxBracket / 100,
      (Number(this.pledgeReturn) || 0) / 100,
    );
  }

  toggleTip(id: InfoTip['id']): void {
    // Closing by click also hides a bubble that hover alone would keep showing.
    const wasOpen = this.openTip === id;
    this.openTip = wasOpen ? null : id;
    this.dismissedTip = wasOpen ? id : null;
  }

  dismissTip(id: InfoTip['id']): void {
    if (this.openTip === id) this.openTip = null;
    this.dismissedTip = id;
  }

  closeTip(id: InfoTip['id']): void {
    if (this.openTip === id) this.openTip = null;
    this.clearTipDismissal(id);
  }

  clearTipDismissal(id: InfoTip['id']): void {
    if (this.dismissedTip === id) this.dismissedTip = null;
  }

  // A click or tap anywhere outside the pinned bubble closes it. Touch browsers
  // don't always focus a tapped button, so focusout alone isn't enough.
  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    if (!this.openTip) return;
    const tip = this.host.nativeElement.querySelector(`[data-tip="${this.openTip}"]`);
    if (!tip || !tip.contains(event.target as Node)) this.closeTip(this.openTip);
  }

  onRentCostChange(): void {
    this.rentMonthlyPayment =
      (Number(this.rentBase) || 0) +
      (Number(this.rentUtilities) || 0) +
      (Number(this.rentOther) || 0);
    this.onRentMonthlyPaymentChange();
  }

  // The user typed in the % or $ field: that field becomes the source of truth.
  onCostInput(cost: CostInput, mode: CostInput['mode'], value: number | null): void {
    cost.mode = mode;
    cost.value = value;
    this.recalculate();
  }

  costPercentDisplay(cost: CostInput, purchasePrice: number): number | null {
    if (cost.mode === 'percent') return cost.value;
    if (cost.value == null || purchasePrice <= 0) return null;
    return Math.round(((Number(cost.value) || 0) / purchasePrice) * 100 * 100) / 100;
  }

  costDollarDisplay(cost: CostInput, purchasePrice: number): number | null {
    if (cost.mode === 'dollar') return cost.value;
    if (cost.value == null || purchasePrice <= 0) return null;
    return Math.round(((Number(cost.value) || 0) / 100) * purchasePrice);
  }

  costRatePercent(cost: CostInput): number {
    return cost.mode === 'percent' ? Number(cost.value) || 0 : 0;
  }

  costFixedDollars(cost: CostInput): number {
    return cost.mode === 'dollar' ? Number(cost.value) || 0 : 0;
  }

  // Headline numbers: whole dollars, e.g. "$953,488"
  formatWholeDollars(value: number | undefined | null): string {
    if (value == null) return '';
    // Anything that rounds to zero shows "$0", never "-$0" (e.g. −0.0000001 left
    // over from floating-point subtraction).
    const shown = Math.abs(value) < 0.5 ? 0 : value;
    return shown.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  }

  // Prices in breakdown notes: cents only when there are any, e.g. "$953,488.37"
  // but "$750,000". Rounded to the cent first so "$500,000.004" shows "$500,000".
  formatPrice(value: number): string {
    const cents = Math.round(value * 100);
    return cents % 100 === 0 ? this.formatWholeDollars(cents / 100) : this.formatNumberWithCommas(cents / 100);
  }

  // Breakdown amounts: cents, with a true minus sign for savings and income
  formatSignedCurrency(value: number): string {
    const formatted = this.formatNumberWithCommas(Math.abs(value));
    return value < 0 ? `−${formatted}` : formatted;
  }

  // Whether a breakdown total matches the rent (to the cent, after rounding)
  matchesRent(monthlyTotal: number): boolean {
    return Math.abs(monthlyTotal - this.rentMonthlyPayment) < 0.5;
  }

  // Shared % / $ inputs: only the box the user typed in last shows a value. The
  // other is blank ("Varies by price"), since each scenario has its own price.
  activeCostValue(cost: CostInput, mode: CostInput['mode']): number | null {
    return cost.mode === mode ? cost.value : null;
  }

  formatNumberWithCommas(value: number | undefined | null): string {
    if (value == null) return '';
    return value.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
  }

  onRentMonthlyPaymentChange(): void {
    const rate = this.effectiveRate() / 100;
    const bracket = this.taxBracket / 100;
    const annualBudget = this.rentMonthlyPayment * 12;

    // --- 100% financing, interest-only column ---
    // Max price is where the yearly cost equals the yearly rent:
    //   interest + real estate tax + insurance + maintenance + HOA + utilities + other
    //     − tax savings − pledge income = 12 × rent
    // Costs that grow with price, per $ of price: interest, % tax and insurance.
    const pledgeReturn = (Number(this.pledgeReturn) || 0) / 100;
    const priceBasedCosts = rate
      + this.costRatePercent(this.realEstateTax) / 100
      + this.costRatePercent(this.homeOwnerIns) / 100;
    // ...minus the pledge income (return on 20% of price).
    const costPerDollar = priceBasedCosts - PLEDGE_INVESTED_SHARE * pledgeReturn;
    // If pledge income covers all price-based costs, every price "fits": no maximum.
    this.maxPledgeReturn = (priceBasedCosts / PLEDGE_INVESTED_SHARE) * 100;
    this.pledgeReturnTooHigh = costPerDollar <= 0;
    // Flat $ costs per year: tax and insurance entered as $, maintenance, HOA dues,
    // utilities and other costs.
    const fixedCosts = this.costFixedDollars(this.realEstateTax)
      + this.costFixedDollars(this.homeOwnerIns)
      + this.yearlyFlatCosts();
    this.fixedCostsPerYear = fixedCosts;
    this.fixedCostsExceedRent = this.rentMonthlyPayment > 0 && fixedCosts >= annualBudget;
    this.fixedCostItems = [
      { label: 'Property tax', amount: this.costFixedDollars(this.realEstateTax) },
      { label: 'Home insurance', amount: this.costFixedDollars(this.homeOwnerIns) },
      { label: 'Maintenance', amount: this.yearlyFromMonthly(this.maintenance) },
      { label: 'HOA dues', amount: this.yearlyFromMonthly(this.hoaDues) },
      { label: 'Utilities', amount: this.yearlyFromMonthly(this.ownerUtilities) },
      { label: 'Other costs', amount: this.yearlyFromMonthly(this.ownerOther) },
    ].filter(item => item.amount !== 0);
    this.purchasePriceExact = this.pledgeReturnTooHigh ? 0
      : this.maxInterestOnlyPrice(annualBudget - fixedCosts, costPerDollar, rate * bracket);
    this.purchasePrice = Math.round(this.purchasePriceExact);

    // --- 80% financing, amortizing column ---
    this.downPaymentPurchasePriceExact = this.calculateAmortizedMaxPurchasePrice({
      monthlyBudget: this.rentMonthlyPayment,
      interestRateAnnual: rate * 100,
      loanTermYears: LOAN_TERM_YEARS,
      downPaymentPercent: DOWN_PAYMENT_SHARE * 100,
      propertyTaxRateAnnual: this.costRatePercent(this.realEstateTax),
      insuranceRateAnnual: this.costRatePercent(this.homeOwnerIns),
      fixedAnnualCosts:
        this.costFixedDollars(this.realEstateTax)
        + this.costFixedDollars(this.homeOwnerIns)
        + this.yearlyFlatCosts(),
      taxBracket: this.taxBracket,
      deductibleLoanCap: MAX_DEDUCTIBLE_MORTGAGE
    });
    // Round down so the whole-dollar price shown never goes over the budget.
    this.downPaymentPurchasePrice = Math.floor(this.downPaymentPurchasePriceExact);

    this.setScenarioStats(rate, bracket, pledgeReturn);
  }

  // Everything shown under each scenario's price (pledge, tax savings, loan, P&I,
  // breakdowns). Both calculators use this; they differ only in how the prices are set.
  // The summary figures are whole dollars from the whole-dollar prices; P&I and the
  // breakdowns use the unrounded prices.
  private setScenarioStats(rate: number, bracket: number, pledgeReturn: number): void {
    // 100% financing, interest-only
    this.taxSavings = Math.round(Math.min(this.purchasePrice, MAX_DEDUCTIBLE_MORTGAGE) * rate * bracket);
    this.pledgeAmount = Math.round(this.purchasePrice * PLEDGE_ACCOUNT_SHARE);
    this.incomeFromPledge = Math.round(this.purchasePrice * PLEDGE_INVESTED_SHARE * pledgeReturn);
    // Unrounded price, like P&I, so this matches the breakdown's interest line ÷ 12.
    this.monthlyInterestOnly = this.purchasePriceExact * rate / 12;

    // 80% financing, amortizing
    this.mortgageAmountDownPayment = Math.round(this.downPaymentPurchasePrice * (1 - DOWN_PAYMENT_SHARE));
    this.downPayment = Math.round(this.downPaymentPurchasePrice * DOWN_PAYMENT_SHARE);
    this.downPaymentTaxSavings = Math.round(Math.min(this.mortgageAmountDownPayment, MAX_DEDUCTIBLE_MORTGAGE) * rate * bracket);
    this.monthlyPrincipalAndInterest = this.amortizedMonthlyPayment(
      this.downPaymentPurchasePriceExact * (1 - DOWN_PAYMENT_SHARE), rate * 100, LOAN_TERM_YEARS);

    this.buildBreakdowns(rate, bracket, pledgeReturn);
    this.monthlyPledgeAddition = this.monthlySavingsInvested();
    this.buildLookAhead();
    this.buildAmortization(rate);
    this.buildTaxSavings(rate, bracket);
    this.buildNetWorth();
    this.buildRenter();
  }

  // Total yearly return on the pledged 20%: both slices together.
  get totalPledgeReturn(): number {
    return (Number(this.pledgeReturn) || 0) + (Number(this.pledgeGrowthReturn) || 0);
  }

  get hasGrowthReturn(): boolean {
    return (Number(this.pledgeGrowthReturn) || 0) !== 0;
  }

  get hasHomeGrowth(): boolean {
    return (Number(this.homeGrowthRate) || 0) !== 0;
  }

  // The look-ahead shows once the 100% scenario has a real price.
  get showLookAhead(): boolean {
    return this.hasInput && !this.pledgeReturnTooHigh && this.lookAheadTop > 0;
  }

  get lookAheadStart(): LookAheadRow | undefined {
    return this.lookAheadRows[0];
  }

  get lookAheadEnd(): LookAheadRow | undefined {
    return this.lookAheadRows[LOAN_TERM_YEARS];
  }

  get hoveredRow(): LookAheadRow | undefined {
    return this.hoveredYear == null ? undefined : this.lookAheadRows[this.hoveredYear];
  }

  // A change in whole dollars with its sign, e.g. "+$34,392" or "−$5,000"
  formatSignedWholeDollars(value: number): string {
    const rounded = Math.round(value);
    return `${rounded < 0 ? '−' : '+'}${this.formatWholeDollars(Math.abs(rounded))}`;
  }

  // Whole dollars with a true minus sign when negative, e.g. "$5,000" or "−$5,000"
  formatWholeDollarsSigned(value: number): string {
    const rounded = Math.round(value);
    return `${rounded < 0 ? '−' : ''}${this.formatWholeDollars(Math.abs(rounded))}`;
  }

  // A yearly rate with a true minus sign when negative, e.g. "3%" or "−2.5%"
  formatRate(value: number | null): string {
    return `${Number((Number(value) || 0).toFixed(2))}%`.replace('-', '−');
  }

  // Charts have one bar per year from 0 to LOAN_TERM_YEARS: label every 5th year
  // so the labels don't run together, and keep the other slots empty.
  xAxisLabel(year: number): string {
    return year % 5 === 0 ? String(year) : '';
  }

  // Keep a chart tooltip inside the plot: near either edge, anchor it to that edge.
  tooltipAlignStart(year: number): boolean {
    return (year + 0.5) / (LOAN_TERM_YEARS + 1) < 0.2;
  }

  tooltipAlignEnd(year: number): boolean {
    return (year + 0.5) / (LOAN_TERM_YEARS + 1) > 0.8;
  }

  // Compact axis labels: "$0", "$50K", "$1.2M"
  formatCompactDollars(value: number): string {
    return value.toLocaleString('en-US', {
      style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1,
    });
  }

  // 80% monthly cost − 100% monthly cost, each rounded to the cent as shown, when
  // 100% is cheaper on the price tab; otherwise $0.
  private monthlySavingsInvested(): number {
    return Math.max(this.monthlyCostGap(), 0);
  }

  // 80% monthly cost − 100% monthly cost in the first year, to the cent; negative
  // when 100% costs more. $0 on the rent tab, where both costs equal the rent.
  private monthlyCostGap(): number {
    if (this.mode !== 'price') return 0;
    const cents = (v: number) => Math.round(v * 100);
    return (cents(this.amortMonthlyCost) - cents(this.ioMonthlyCost)) / 100;
  }

  // "30 years from now": the 100% buyer's pledged investments (20% of the price,
  // compounding monthly at the growth return ÷ 12), years 0 to the loan term. Display only.
  private buildLookAhead(): void {
    const growth = (Number(this.pledgeGrowthReturn) || 0) / 100;
    const startInvestments = this.purchasePriceExact * PLEDGE_INVESTED_SHARE;
    // Compounds monthly at the yearly rate ÷ 12, the same way the mortgage charges
    // interest (so 5% a year earns 5% ÷ 12 each month, about 5.116% over a year).
    const monthlyGrowth = growth / 12;
    const monthlyAddition = this.monthlyPledgeAddition;

    // The starting 20% and the monthly additions compound together. Additions go
    // in at the end of each month and grow from then on.
    let additions = 0; // the additions plus their growth so far
    const rows: LookAheadRow[] = [];
    for (let year = 0; year <= LOAN_TERM_YEARS; year++) {
      if (year > 0) {
        for (let month = 0; month < 12; month++) additions = additions * (1 + monthlyGrowth) + monthlyAddition;
      }
      const investments = startInvestments * Math.pow(1 + monthlyGrowth, 12 * year) + additions;
      const previous = rows[year - 1];
      const added = previous ? monthlyAddition * 12 : 0;
      rows.push({
        year,
        investments,
        added,
        investmentGrowth: previous ? investments - previous.investments - added : 0,
      });
    }
    this.lookAheadRows = rows;

    const axis = this.axisFor(Math.max(...rows.map(r => r.investments)));
    this.lookAheadTop = axis.top;
    this.lookAheadTicks = axis.ticks;
    this.lookAheadBars = axis.top > 0
      ? rows.map(r => ({
        year: r.year,
        investmentsHeight: (Math.max(r.investments, 0) / axis.top) * 100,
      }))
      : [];
  }

  // The 80% card shows once the 80% scenario has a real price.
  get showEquity(): boolean {
    return this.hasInput && this.downPaymentPurchasePriceExact > 0 && this.equityTop > 0;
  }

  // The "30 years from now" and "Net worth" rows show when either side has something to show.
  get showLookAheadRow(): boolean {
    return this.showLookAhead || this.showEquity;
  }

  get equityStart(): AmortizationRow | undefined {
    return this.amortizationRows[0];
  }

  get equityEnd(): AmortizationRow | undefined {
    return this.amortizationRows[LOAN_TERM_YEARS];
  }

  get hoveredEquityRow(): AmortizationRow | undefined {
    return this.hoveredEquityYear == null ? undefined : this.amortizationRows[this.hoveredEquityYear];
  }

  // Interest and principal added up over the whole loan.
  get scheduleTotals(): { interest: number; principal: number } {
    return this.amortizationRows.reduce(
      (sum, row) => ({ interest: sum.interest + row.interest, principal: sum.principal + row.principal }),
      { interest: 0, principal: 0 },
    );
  }

  // "30 years from now" for the 80% scenario: the loan paid month by month
  // (interest = balance × rate ÷ 12, the rest of the payment is principal), added
  // up into years. Equity = down payment + principal paid; it doesn't count any
  // change in the home's value. Display only.
  private buildAmortization(rate: number): void {
    const price = this.downPaymentPurchasePriceExact;
    const loan = price * (1 - DOWN_PAYMENT_SHARE);
    const downPayment = price * DOWN_PAYMENT_SHARE;
    const monthlyRate = rate / 12;
    const payment = this.monthlyPrincipalAndInterest;

    const rows: AmortizationRow[] = [
      { year: 0, interest: 0, principal: 0, balance: loan, principalPaid: 0, equity: downPayment },
    ];
    let balance = loan;
    for (let year = 1; year <= LOAN_TERM_YEARS; year++) {
      let interest = 0;
      let principal = 0;
      for (let month = 0; month < 12; month++) {
        const monthInterest = balance * monthlyRate;
        interest += monthInterest;
        principal += payment - monthInterest;
        balance -= payment - monthInterest;
      }
      // The last payment can leave a fraction of a cent either way; show it as $0.
      const shownBalance = Math.abs(balance) < 0.005 ? 0 : balance;
      rows.push({
        year,
        interest,
        principal,
        balance: shownBalance,
        principalPaid: loan - shownBalance,
        equity: downPayment + loan - shownBalance,
      });
    }
    this.amortizationRows = rows;
    this.totalInterest = rows.reduce((sum, row) => sum + row.interest, 0);

    const axis = this.axisFor(Math.max(...rows.map(r => r.equity)));
    this.equityTop = axis.top;
    this.equityTicks = axis.ticks;
    this.equityBars = axis.top > 0
      ? rows.map(r => ({
        year: r.year,
        downPaymentHeight: (downPayment / axis.top) * 100,
        principalHeight: (Math.max(r.principalPaid, 0) / axis.top) * 100,
      }))
      : [];
  }

  // Tax savings year by year. The 100% loan is never paid down, so its tax savings
  // stay the same. The 80% loan's shrink with its balance, so that side costs more
  // each month than it did at the start. To keep both buyers' spending equal, the
  // 100% buyer invests that extra amount at the end of each month, at the "Left
  // invested to grow" return ÷ 12.
  //
  // On the price tab the first-year cost gap is already invested (monthlyPledgeAddition),
  // so only the amount beyond it counts here. If 100% starts out costing more, nothing
  // is invested until the 80% side's lost tax savings outgrow that gap.
  private buildTaxSavings(rate: number, bracket: number): void {
    const monthlyRate = rate / 12;
    const monthlyGrowth = (Number(this.pledgeGrowthReturn) || 0) / 100 / 12;
    const monthlySavings = (balance: number) =>
      Math.min(Math.max(balance, 0), MAX_DEDUCTIBLE_MORTGAGE) * monthlyRate * bracket;
    const interestOnly = monthlySavings(this.purchasePriceExact) * 12;
    const gap = this.monthlyCostGap();

    let balance = this.downPaymentPurchasePriceExact * (1 - DOWN_PAYMENT_SHARE);
    const savingsAtStart = monthlySavings(balance);
    let extraInvestments = 0;
    const rows: TaxSavingsRow[] = [];
    for (let year = 1; year <= LOAN_TERM_YEARS; year++) {
      let amortizing = 0;
      let extraInvested = 0;
      for (let month = 0; month < 12; month++) {
        const savings = monthlySavings(balance);
        const extra = Math.max(gap + savingsAtStart - savings, 0) - this.monthlyPledgeAddition;
        amortizing += savings;
        extraInvested += extra;
        extraInvestments = extraInvestments * (1 + monthlyGrowth) + extra;
        balance -= this.monthlyPrincipalAndInterest - balance * monthlyRate;
      }
      rows.push({ year, interestOnly, amortizing, extraInvested, extraInvestments });
    }
    this.taxSavingsRows = rows;
  }

  // Tax savings and extra investments added up over the whole loan.
  get taxSavingsTotals(): { interestOnly: number; amortizing: number; extraInvested: number } {
    return this.taxSavingsRows.reduce(
      (sum, row) => ({
        interestOnly: sum.interestOnly + row.interestOnly,
        amortizing: sum.amortizing + row.amortizing,
        extraInvested: sum.extraInvested + row.extraInvested,
      }),
      { interestOnly: 0, amortizing: 0, extraInvested: 0 },
    );
  }

  // What the 100% buyer's extra monthly investments grow to by the end.
  get extraTaxSavingsInvested(): number {
    return this.taxSavingsRows.at(-1)?.extraInvestments ?? 0;
  }

  // The renter doesn't invest that extra money, so the renter card says so. Not needed
  // when it's $0 or when there's no 100% card to compare with.
  get showRenterNote(): boolean {
    return this.showLookAhead && Math.round(this.extraTaxSavingsInvested) > 0;
  }

  // "Net worth" in LOAN_TERM_YEARS years. Display only: never changes a price or cost.
  //   100%: home value + pledged investments + extra tax savings invested − the loan (interest-only, never paid down)
  //   80%:  home value − the loan balance left (paid off by then, so $0)
  // Home value = price × (1 + home value growth)^years.
  // Both cards list the same lines in the same order, so they compare line by line:
  // the 80% side shows $0 for pledged investments and extra tax savings. The extra tax
  // savings line only shows with a tax bracket above 0%.
  private buildNetWorth(): void {
    const growth = (Number(this.homeGrowthRate) || 0) / 100;
    const grow = (price: number) => price * Math.pow(1 + growth, LOAN_TERM_YEARS);
    const homeDetail = this.hasHomeGrowth ? `${this.formatRate(this.homeGrowthRate)} a year` : 'purchase price, no growth';
    const total = (lines: NetWorthLine[]) => lines.reduce((sum, line) => sum + line.amount, 0);

    const extraTaxLine = (detail: string, amount: number): NetWorthLine[] =>
      this.taxBracket > 0 ? [{ label: 'Extra tax savings invested', detail, amount: Math.round(amount) }] : [];

    const P = this.purchasePriceExact;
    this.ioHomeValue = grow(P);
    this.ioNetWorthLines = [
      { label: 'Home value', detail: homeDetail, amount: Math.round(this.ioHomeValue) },
      {
        label: 'Pledged investments',
        detail: `20% of price at ${this.formatRate(this.pledgeGrowthReturn)} a year`
          + (this.monthlyPledgeAddition > 0
            ? ` + ${this.formatNumberWithCommas(this.monthlyPledgeAddition)}/mo added` : ''),
        amount: Math.round(this.lookAheadEnd?.investments ?? 0),
      },
      ...extraTaxLine(
        `matches what the 80% side loses as its tax break shrinks, at ${this.formatRate(this.pledgeGrowthReturn)} a year`,
        this.extraTaxSavingsInvested),
      { label: 'Loan balance', detail: `assumes interest-only payments for all ${LOAN_TERM_YEARS} years`, amount: -Math.round(P) },
    ];
    this.ioNetWorth = total(this.ioNetWorthLines);

    const Q = this.downPaymentPurchasePriceExact;
    this.amortHomeValue = grow(Q);
    this.amortNetWorthLines = [
      { label: 'Home value', detail: homeDetail, amount: Math.round(this.amortHomeValue) },
      { label: 'Pledged investments', detail: 'none: the 20% went to the down payment', amount: 0 },
      ...extraTaxLine('none: its tax break shrinks each year', 0),
      {
        label: 'Loan balance',
        detail: `paid off in year ${LOAN_TERM_YEARS}`,
        amount: -Math.round(this.equityEnd?.balance ?? 0) || 0, // `|| 0`: $0, not −$0
      },
    ];
    this.amortNetWorth = total(this.amortNetWorthLines);
  }

  // "Keep renting" (rent tab, display only): the renter pays the same cost to rent for
  // LOAN_TERM_YEARS years and keeps 20% of the price invested instead of buying. The
  // price is the 100% side's, or the 80% side's when the 100% side has no maximum.
  // The 100% buyer spends the "Paid toward monthly cost" slice of the return on the
  // home. The renter doesn't need to, so both slices stay invested and compound monthly.
  private buildRenter(): void {
    const start = PLEDGE_INVESTED_SHARE
      * (this.pledgeReturnTooHigh ? this.downPaymentPurchasePriceExact : this.purchasePriceExact);
    const monthlyGrowth = this.totalPledgeReturn / 100 / 12;
    const valueAt = (year: number) => start * Math.pow(1 + monthlyGrowth, 12 * year);
    this.renterRows = Array.from({ length: LOAN_TERM_YEARS + 1 }, (_, year) => ({
      year,
      investments: valueAt(year),
      growth: year > 0 ? valueAt(year) - valueAt(year - 1) : 0,
    }));

    // Same lines, in the same order, as the two buying cards.
    this.renterNetWorthLines = [
      { label: 'Home value', detail: "none: you don't own a home", amount: 0 },
      {
        label: 'Investments',
        detail: `20% of ${this.pledgeReturnTooHigh ? 'the 80% side\'s' : 'the 100% side\'s'} price at ${this.formatRate(this.totalPledgeReturn)} a year`,
        amount: Math.round(valueAt(LOAN_TERM_YEARS)),
      },
      ...(this.taxBracket > 0
        ? [{ label: 'Extra tax savings invested', detail: 'none: no mortgage, so no tax break', amount: 0 }] : []),
      { label: 'Loan balance', detail: 'none: no loan', amount: 0 },
    ];
    this.renterNetWorth = this.renterNetWorthLines.reduce((sum, line) => sum + line.amount, 0);
  }

  // Y-axis: 4 clean steps from $0 up past the largest value (top 0 if nothing to show).
  private axisFor(max: number): { top: number; ticks: number[] } {
    if (!(max > 0)) return { top: 0, ticks: [] };
    const step = this.niceStep(max / 4);
    const top = Math.ceil(max / step) * step;
    return { top, ticks: Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step) };
  }

  // Smallest of 1, 2, 2.5, 5 × 10^n that is at least `raw`.
  private niceStep(raw: number): number {
    const magnitude = Math.pow(10, Math.floor(Math.log10(raw)));
    const multiple = [1, 2, 2.5, 5, 10].find(m => m * magnitude >= raw) ?? 10;
    return multiple * magnitude;
  }

  // Line items for each scenario's "How this is calculated" table. Display
  // only: the prices are already solved. Every line uses the unrounded price (shown
  // with cents in the line's note), so the lines can be checked by hand and the
  // total is exactly 12 × rent.
  private buildBreakdowns(rate: number, bracket: number, pledgeReturn: number): void {
    const pct = (v: number) => `${Number((v * 100).toFixed(2))}%`;
    const yearlyCost = (cost: CostInput, price: number) =>
      cost.mode === 'percent' ? ((Number(cost.value) || 0) / 100) * price : Number(cost.value) || 0;
    const shareOfPrice = (amount: number, price: number) => (price > 0 ? pct(amount / price) : '');
    const maintenance = this.yearlyFromMonthly(this.maintenance);
    const hoa = this.yearlyFromMonthly(this.hoaDues);
    const utilities = this.yearlyFromMonthly(this.ownerUtilities);
    const other = this.yearlyFromMonthly(this.ownerOther);

    // 100% financing: yearly lines, total ÷ 12 = monthly
    const P = this.purchasePriceExact;
    const ioTax = yearlyCost(this.realEstateTax, P);
    const ioIns = yearlyCost(this.homeOwnerIns, P);
    const ioDeductible = Math.min(P, MAX_DEDUCTIBLE_MORTGAGE);
    this.interestOnlyBreakdown = [
      { label: 'Interest', detail: `${this.formatPrice(P)} × ${pct(rate)}`, amount: P * rate },
      { label: 'Property tax', detail: `${shareOfPrice(ioTax, P)} of price`, amount: ioTax },
      { label: 'Home insurance', detail: `${shareOfPrice(ioIns, P)} of price`, amount: ioIns },
      { label: 'Maintenance', detail: 'per year', amount: maintenance },
      { label: 'HOA dues', detail: 'per year', amount: hoa },
      { label: 'Utilities', detail: 'per year', amount: utilities },
      { label: 'Other costs', detail: 'per year', amount: other },
      {
        label: 'Tax savings',
        detail: `${this.formatPrice(ioDeductible)} × ${pct(rate)} × ${pct(bracket)}`,
        amount: -(ioDeductible * rate * bracket),
      },
      {
        label: 'Pledge income',
        detail: `20% of price × ${pct(pledgeReturn)}`,
        amount: -(P * PLEDGE_INVESTED_SHARE * pledgeReturn),
      },
    ].filter(line => line.label === 'Interest' || line.amount !== 0);
    this.interestOnlyYearlyTotal = this.interestOnlyBreakdown.reduce((sum, line) => sum + line.amount, 0);

    // 80% financing: yearly lines, total ÷ 12 = monthly (same layout as 100%)
    const Q = this.downPaymentPurchasePriceExact;
    const L = Q * (1 - DOWN_PAYMENT_SHARE);
    const amortTax = yearlyCost(this.realEstateTax, Q);
    const amortIns = yearlyCost(this.homeOwnerIns, Q);
    const amortDeductible = Math.min(L, MAX_DEDUCTIBLE_MORTGAGE);
    this.amortizedBreakdown = [
      {
        label: 'Principal & interest',
        detail: `${this.formatPrice(L)} at ${pct(rate)}, ${LOAN_TERM_YEARS} yrs · `
          + `${this.formatNumberWithCommas(this.monthlyPrincipalAndInterest)}/mo × 12`,
        amount: this.monthlyPrincipalAndInterest * 12,
      },
      { label: 'Property tax', detail: `${shareOfPrice(amortTax, Q)} of price`, amount: amortTax },
      { label: 'Home insurance', detail: `${shareOfPrice(amortIns, Q)} of price`, amount: amortIns },
      { label: 'Maintenance', detail: 'per year', amount: maintenance },
      { label: 'HOA dues', detail: 'per year', amount: hoa },
      { label: 'Utilities', detail: 'per year', amount: utilities },
      { label: 'Other costs', detail: 'per year', amount: other },
      {
        label: 'Tax savings',
        detail: `${this.formatPrice(amortDeductible)} × ${pct(rate)} × ${pct(bracket)}`,
        amount: -(amortDeductible * rate * bracket),
      },
    ].filter(line => line.label === 'Principal & interest' || line.amount !== 0);
    this.amortizedYearlyTotal = this.amortizedBreakdown.reduce((sum, line) => sum + line.amount, 0);
    this.amortizedMonthlyTotal = this.amortizedYearlyTotal / 12;
  }

  // Standard fixed-rate loan payment per month.
  private amortizedMonthlyPayment(loan: number, annualRatePercent: number, years: number): number {
    const monthlyRate = annualRatePercent / 100 / 12;
    const totalMonths = years * 12;
    return monthlyRate === 0
      ? loan / totalMonths
      : loan * (monthlyRate / (1 - Math.pow(1 + monthlyRate, -totalMonths)));
  }

  // The boxes for maintenance, HOA dues, utilities and other costs are $ per month;
  // the calculations work in $ per year.
  private yearlyFromMonthly(monthly: number | null): number {
    return (Number(monthly) || 0) * 12;
  }

  // Flat costs per year that don't depend on the price: maintenance, HOA dues,
  // utilities and other costs (all entered per month).
  yearlyFlatCosts(): number {
    return this.yearlyFromMonthly(this.maintenance) + this.yearlyFromMonthly(this.hoaDues)
      + this.yearlyFromMonthly(this.ownerUtilities) + this.yearlyFromMonthly(this.ownerOther);
  }

  // Highest price P where  P × costPerDollar − deductionPerDollar × min(P, cap) ≤ budget,
  // i.e. yearly cost after pledge income, minus mortgage interest tax savings, fits the budget.
  // Tax savings only grow up to MAX_DEDUCTIBLE_MORTGAGE, so the net cost is a line
  // with one slope below the cap and a steeper one above it.
  private maxInterestOnlyPrice(budget: number, costPerDollar: number, deductionPerDollar: number): number {
    if (budget <= 0) return 0;
    const cap = MAX_DEDUCTIBLE_MORTGAGE;
    const slopeBelowCap = costPerDollar - deductionPerDollar;
    if (slopeBelowCap * cap <= budget) {
      // Budget reaches past the cap, so tax savings are maxed out.
      return (budget + deductionPerDollar * cap) / costPerDollar;
    }
    return budget / slopeBelowCap;
  }

  // Rate used in calculations; never below MIN_INTEREST_RATE (%).
  effectiveRate(): number {
    return Math.max(Number(this.rate) || 0, MIN_INTEREST_RATE);
  }

  get rateBelowMinimum(): boolean {
    return this.rate != null && Number(this.rate) < MIN_INTEREST_RATE;
  }

  // Snap a too-low rate up to the minimum when the user leaves the field. An empty
  // rate stays empty, so the results keep waiting for one.
  onRateBlur(): void {
    if (!this.needsRate && Number(this.rate) < MIN_INTEREST_RATE) {
      this.rate = MIN_INTEREST_RATE;
      this.recalculate();
    }
  }

  calculateAmortizedMaxPurchasePrice({
    monthlyBudget,
    interestRateAnnual,
    loanTermYears,
    downPaymentPercent,
    propertyTaxRateAnnual,
    insuranceRateAnnual,
    fixedAnnualCosts,
    taxBracket,
    deductibleLoanCap
  }: {
    monthlyBudget: number;
    interestRateAnnual: number;
    loanTermYears: number;
    downPaymentPercent: number;
    propertyTaxRateAnnual: number; // % of price per year (0 if entered as $)
    insuranceRateAnnual: number;   // % of price per year (0 if entered as $)
    fixedAnnualCosts: number;      // $ per year for costs entered as flat amounts
    taxBracket: number;
    deductibleLoanCap: number;     // interest is tax-deductible on loan amounts up to this
  }): number {
    // Max price is where the monthly cost equals the rent:
    //   P&I at the full rate + real estate tax + insurance + flat yearly costs ÷ 12
    //     − tax savings ÷ 12 = rent
    // Tax savings = loan (up to `deductibleLoanCap`) × rate × tax bracket — the same
    // number shown in the Tax Savings field.
    //
    const monthlyCost = (price: number): number => {
      const loanAmount = price * (1 - downPaymentPercent / 100);
      const monthlyLoanPayment = this.amortizedMonthlyPayment(loanAmount, interestRateAnnual, loanTermYears);
      const monthlyPropertyTax = (propertyTaxRateAnnual / 100 / 12) * price;
      const monthlyInsurance = (insuranceRateAnnual / 100 / 12) * price;
      const monthlyFixedCosts = fixedAnnualCosts / 12;
      const monthlyTaxSavings =
        (Math.min(loanAmount, deductibleLoanCap) * (interestRateAnnual / 100) * (taxBracket / 100)) / 12;
      return monthlyLoanPayment + monthlyPropertyTax + monthlyInsurance + monthlyFixedCosts - monthlyTaxSavings;
    };

    // Binary search for the highest price whose monthly cost fits the budget.
    // `lower` always fits; `upper` never does. Start at $10M and double until the
    // cost goes over budget, so there's no ceiling on the price. Cost always keeps
    // rising with price (the rate is at least 1%, so P&I outgrows the tax savings);
    // the 60-doubling limit is only a safety net.
    let lower = 0;
    let upper = 10_000_000;
    for (let i = 0; i < 60 && monthlyCost(upper) <= monthlyBudget; i++) {
      upper *= 2;
    }

    // 100 halvings narrow even a huge range to well under a cent, so no early exit is needed.
    const maxIterations = 100;
    for (let i = 0; i < maxIterations; i++) {
      const guess = (lower + upper) / 2;

      if (monthlyCost(guess) > monthlyBudget) {
        upper = guess;
      } else {
        lower = guess;
      }
    }

    // Unrounded; the caller rounds down for the whole-dollar headline price.
    return lower;
  }
  
}
