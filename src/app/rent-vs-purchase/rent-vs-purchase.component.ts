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

  rentPurchasePrice: number = 0;
  rentMonthlyPayment: number = 0; // total of the rent cost fields below; drives all calculations

  // Monthly rent cost breakdown
  rentBase: number | null = null;
  rentUtilities: number | null = null;
  rentInsurance: number | null = null;
  rentOther: number | null = null;

  downPaymentPurchasePrice: number = 0;
  downPaymentTaxSavings: number = 0;
  mortgageAmountDownPayment: number = 0;


  showAdvanced = false;

  taxBracket: number = 30; // Default selection
  incrementOptions: number[] = [];
  
  ngOnInit() {
    // Populate dropdown options dynamically
    this.incrementOptions = Array.from({ length: 11 }, (_, i) => i * 5); // [0, 5, 10, ..., 50]
  }
  
  onIncrementChange(event: Event): void {
    const selectElement = event.target as HTMLSelectElement; // Cast to HTMLSelectElement
    this.taxBracket = parseInt(selectElement.value, 10); // Update selected increment
    this.onRentMonthlyPaymentChange("");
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
    this.onRentMonthlyPaymentChange("");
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
    this.purchasePrice = this.pledgeReturnTooHigh ? 0 : Math.round(
      this.maxInterestOnlyPrice(annualBudget - fixedCosts, costPerDollar, rate * bracket)
    );
    this.taxSavings = Math.round(Math.min(this.purchasePrice, MAX_DEDUCTIBLE_MORTGAGE) * rate * bracket);
    this.pledgeAmount = Math.round(this.purchasePrice * PLEDGE_ACCOUNT_SHARE);
    this.incomeFromPledge = Math.round(this.purchasePrice * PLEDGE_INVESTED_SHARE * pledgeReturn);

    // --- 80% financing, amortizing column ---
    this.downPaymentPurchasePrice = this.calculateAmortizedMaxPurchasePrice({
      monthlyBudget: this.rentMonthlyPayment,
      interestRateAnnual: rate * 100,
      loanTermYears: 30,
      downPaymentPercent: 20,
      propertyTaxRateAnnual: this.costRatePercent(this.realEstateTax),
      insuranceRateAnnual: this.costRatePercent(this.homeOwnerIns),
      fixedAnnualCosts:
        this.costFixedDollars(this.realEstateTax)
        + this.costFixedDollars(this.homeOwnerIns)
        + this.yearlyMaintenanceAndHoa(this.maintenance, this.hoaDues),
      taxBracket: this.taxBracket,
      deductibleLoanCap: MAX_DEDUCTIBLE_MORTGAGE
    });
    this.mortgageAmountDownPayment = Math.round(this.downPaymentPurchasePrice * .80);  // set .8 to a const
    this.downPayment = Math.round(this.downPaymentPurchasePrice * .20);
    this.downPaymentTaxSavings = Math.round(Math.min(this.mortgageAmountDownPayment, MAX_DEDUCTIBLE_MORTGAGE) * rate * bracket);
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
      this.onRentMonthlyPaymentChange("");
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
    // Binary search for the highest price whose monthly cost fits the budget.
    // `lower` always fits; `upper` never does. 100 halvings of $10M narrows the
    // range to well under a cent, so no early exit is needed.
    const maxIterations = 100;
    let lower = 0;
    let upper = 10_000_000;

    const totalMonths = loanTermYears * 12;
    const monthlyRate = interestRateAnnual / 100 / 12;
    const amortizedPayment = (loan: number): number =>
      monthlyRate === 0
        ? loan / totalMonths
        : loan * (monthlyRate / (1 - Math.pow(1 + monthlyRate, -totalMonths)));

    for (let i = 0; i < maxIterations; i++) {
      const guess = (lower + upper) / 2;
      const loanAmount = guess * (1 - downPaymentPercent / 100);

      const monthlyLoanPayment = amortizedPayment(loanAmount);
      const monthlyPropertyTax = (propertyTaxRateAnnual / 100 / 12) * guess;
      const monthlyInsurance = (insuranceRateAnnual / 100 / 12) * guess;
      const monthlyFixedCosts = fixedAnnualCosts / 12;
      const monthlyTaxSavings =
        (Math.min(loanAmount, deductibleLoanCap) * (interestRateAnnual / 100) * (taxBracket / 100)) / 12;

      const totalMonthlyCost = monthlyLoanPayment + monthlyPropertyTax + monthlyInsurance
        + monthlyFixedCosts - monthlyTaxSavings;

      if (totalMonthlyCost > monthlyBudget) {
        upper = guess;
      } else {
        lower = guess;
      }
    }

    return Math.floor(lower);
  }
  
}
