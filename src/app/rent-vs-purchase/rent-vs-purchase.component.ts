import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { NgxEchartsDirective, provideEcharts } from 'ngx-echarts';

// Mortgage interest deduction applies to interest on up to this much mortgage debt
// (limit for loans taken out after Dec 15, 2017).
const MAX_DEDUCTIBLE_MORTGAGE = 750_000;
// Lowest interest rate (%) allowed.
const MIN_INTEREST_RATE = 1;
// 100% financing pledge: the pledge account is 39% of the purchase price, and the
// buyer earns a yearly return (editable, default 4%) on 20% of the purchase price
// (the down payment they didn't have to make).
const PLEDGE_ACCOUNT_SHARE = 0.39;
const PLEDGE_INVESTED_SHARE = 0.20;
const DEFAULT_PLEDGE_RETURN = 4; // % per year

// A yearly housing cost shown as both a % of purchase price and a $ amount.
// Whichever field the user edited last (`mode`) holds the real value; the other
// is derived from the current purchase price.
interface CostInput {
  mode: 'percent' | 'dollar';
  value: number | null; // % of purchase price per year, or $ per year
}

// One line of a "How this adds up to your rent" breakdown (display only).
export interface BreakdownLine {
  label: string;
  detail: string;
  amount: number; // negative for savings and income
}

const LOAN_TERM_YEARS = 30;
// 80% financing: 20% of the price is paid down, the rest is the loan.
const DOWN_PAYMENT_SHARE = 0.20;

// Which calculator is showing:
//   'rent'  — enter monthly rent, get the max purchase price
//   'price' — enter a purchase price, get the monthly cost to own
export type CalculatorMode = 'rent' | 'price';

@Component({
  selector: 'app-rent-vs-purchase',
  standalone: true,
  templateUrl: './rent-vs-purchase.component.html',
  styleUrl: './rent-vs-purchase.component.scss',
  imports: [CommonModule, FormsModule, NgxEchartsDirective],
  providers: [
    provideEcharts(), 
  ],
})
export class RentVsPurchaseComponent implements OnInit {

  mode: CalculatorMode = 'rent';
  // Purchase price entered on the "Start with a home price" tab
  homePrice: number | null = null;

  purchasePrice: number = 0;
  downPayment: number = 0;
  rate: number = 6;
  readonly minInterestRate = MIN_INTEREST_RATE;
  incomeFromPledge: number = 0;
  pledgeAmount: number = 0;
  taxSavings: number = 0;

  // Property costs, shared by both purchase columns (it's the same property).
  // For % / $ costs, the field not last edited is derived from each column's own price.
  realEstateTax: CostInput = { mode: 'percent', value: 1 };
  homeOwnerIns: CostInput = { mode: 'percent', value: 0.25 };
  maintenance: number | null = null; // $ per year
  hoaDues: number | null = null;     // $ per year

  // Yearly return (%) on the pledged 20% of the price
  pledgeReturn: number | null = DEFAULT_PLEDGE_RETURN;
  // True when pledge income would cover all price-based costs (no maximum price)
  pledgeReturnTooHigh = false;
  // Highest pledge return (%) that still gives a maximum price at current settings
  maxPledgeReturn = 0;

  // Rent tab: true when costs that don't depend on the price (tax and insurance
  // entered in $, maintenance, HOA) already reach the rent, so no price fits.
  fixedCostsExceedRent = false;
  fixedCostsPerYear = 0;
  fixedCostItems: { label: string; amount: number }[] = []; // nonzero items, $ per year

  rentPurchasePrice: number = 0;
  rentMonthlyPayment: number = 0; // total of the rent cost fields below; drives all calculations

  // Monthly rent cost breakdown
  rentBase: number | null = null;
  rentUtilities: number | null = null;
  rentInsurance: number | null = null;
  rentOther: number | null = null;

  downPaymentPurchasePrice: number = 0;
  // Unrounded prices (headline prices above are whole dollars). The breakdowns use
  // these so each one totals exactly 12 × rent instead of drifting by a few cents.
  purchasePriceExact = 0;
  downPaymentPurchasePriceExact = 0;
  downPaymentTaxSavings: number = 0;
  mortgageAmountDownPayment: number = 0;
  monthlyPrincipalAndInterest: number = 0; // 80% column's bank payment

  // "How this adds up to your rent" breakdowns, rebuilt on every recalculation
  interestOnlyBreakdown: BreakdownLine[] = []; // yearly amounts
  interestOnlyYearlyTotal = 0;
  amortizedBreakdown: BreakdownLine[] = [];    // yearly amounts
  amortizedYearlyTotal = 0;
  amortizedMonthlyTotal = 0;                   // yearly total ÷ 12

  taxBracket: number = 30; // Default selection
  incrementOptions: number[] = [];
  
  ngOnInit() {
    // Populate dropdown options dynamically
    this.incrementOptions = Array.from({ length: 11 }, (_, i) => i * 5); // [0, 5, 10, ..., 50]
  }
  
  onIncrementChange(event: Event): void {
    const selectElement = event.target as HTMLSelectElement; // Cast to HTMLSelectElement
    this.taxBracket = parseInt(selectElement.value, 10); // Update selected increment
    this.recalculate();
  }

  // Switch calculators. Step 2 (loan & property) is shared, so only Step 1 changes.
  setMode(mode: CalculatorMode): void {
    this.mode = mode;
    this.recalculate();
  }

  // Recalculate the results for whichever calculator is showing.
  recalculate(): void {
    if (this.mode === 'price') {
      this.calculateFromPrice();
    } else {
      this.onRentMonthlyPaymentChange('');
    }
  }

  // True once Step 1 has a value, so the results can show.
  get hasInput(): boolean {
    return this.mode === 'price'
      ? (Number(this.homePrice) || 0) > 0
      : this.rentMonthlyPayment > 0;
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

  get breakdownSummary(): string {
    return this.mode === 'rent' ? 'How this adds up to your rent' : 'How this is calculated';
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

  onRentCostChange(): void {
    this.rentMonthlyPayment =
      (Number(this.rentBase) || 0) +
      (Number(this.rentUtilities) || 0) +
      (Number(this.rentInsurance) || 0) +
      (Number(this.rentOther) || 0);
    this.onRentMonthlyPaymentChange("");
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
    return value.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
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

  onRentMonthlyPaymentChange(value: String): void {
    const rate = this.effectiveRate() / 100;
    const bracket = this.taxBracket / 100;
    const annualBudget = this.rentMonthlyPayment * 12;

    // --- 100% financing, interest-only column ---
    // Max price is where the yearly cost equals the yearly rent:
    //   interest + real estate tax + insurance + maintenance + HOA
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
    // Flat $ costs per year: tax and insurance entered as $, maintenance, HOA dues.
    const fixedCosts = this.costFixedDollars(this.realEstateTax)
      + this.costFixedDollars(this.homeOwnerIns)
      + this.yearlyMaintenanceAndHoa(this.maintenance, this.hoaDues);
    this.fixedCostsPerYear = fixedCosts;
    this.fixedCostsExceedRent = this.rentMonthlyPayment > 0 && fixedCosts >= annualBudget;
    this.fixedCostItems = [
      { label: 'Property tax', amount: this.costFixedDollars(this.realEstateTax) },
      { label: 'Home insurance', amount: this.costFixedDollars(this.homeOwnerIns) },
      { label: 'Maintenance', amount: Number(this.maintenance) || 0 },
      { label: 'HOA dues', amount: Number(this.hoaDues) || 0 },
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
        + this.yearlyMaintenanceAndHoa(this.maintenance, this.hoaDues),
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

    // 80% financing, amortizing
    this.mortgageAmountDownPayment = Math.round(this.downPaymentPurchasePrice * (1 - DOWN_PAYMENT_SHARE));
    this.downPayment = Math.round(this.downPaymentPurchasePrice * DOWN_PAYMENT_SHARE);
    this.downPaymentTaxSavings = Math.round(Math.min(this.mortgageAmountDownPayment, MAX_DEDUCTIBLE_MORTGAGE) * rate * bracket);
    this.monthlyPrincipalAndInterest = this.amortizedMonthlyPayment(
      this.downPaymentPurchasePriceExact * (1 - DOWN_PAYMENT_SHARE), rate * 100, LOAN_TERM_YEARS);

    this.buildBreakdowns(rate, bracket, pledgeReturn);
  }

  // Line items for each scenario's "How this adds up to your rent" table. Display
  // only: the prices are already solved. Every line uses the unrounded price (shown
  // with cents in the line's note), so the lines can be checked by hand and the
  // total is exactly 12 × rent.
  private buildBreakdowns(rate: number, bracket: number, pledgeReturn: number): void {
    const pct = (v: number) => `${Number((v * 100).toFixed(2))}%`;
    const yearlyCost = (cost: CostInput, price: number) =>
      cost.mode === 'percent' ? ((Number(cost.value) || 0) / 100) * price : Number(cost.value) || 0;
    const shareOfPrice = (amount: number, price: number) => (price > 0 ? pct(amount / price) : '');
    const maintenance = Number(this.maintenance) || 0;
    const hoa = Number(this.hoaDues) || 0;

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

  // Maintenance and HOA dues are both entered per year; returns their yearly total.
  yearlyMaintenanceAndHoa(maintenancePerYear: number | null, hoaPerYear: number | null): number {
    return (Number(maintenancePerYear) || 0) + (Number(hoaPerYear) || 0);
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

  // Snap an empty or too-low rate up to the minimum when the user leaves the field.
  onRateBlur(): void {
    if (this.rate == null || Number(this.rate) < MIN_INTEREST_RATE) {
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
    //   P&I at the full rate + real estate tax + insurance + maintenance + HOA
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
