import { ComponentFixture, TestBed } from '@angular/core/testing';

import { FEATURE_FLAGS } from '../feature-flags';
import { RentVsPurchaseComponent } from './rent-vs-purchase.component';

// Standard amortized loan payment, computed independently of the component.
function monthlyPayment(loan: number, annualRatePercent: number, years = 30): number {
  const r = annualRatePercent / 100 / 12;
  const n = years * 12;
  return r === 0 ? loan / n : (loan * r) / (1 - Math.pow(1 + r, -n));
}

function expectWithin(actual: number, expected: number, tolerance: number): void {
  expect(Math.abs(actual - expected))
    .withContext(`expected ${actual} to be within ${tolerance} of ${expected}`)
    .toBeLessThanOrEqual(tolerance);
}

describe('RentVsPurchaseComponent', () => {
  let component: RentVsPurchaseComponent;
  let fixture: ComponentFixture<RentVsPurchaseComponent>;

  // Enter a monthly rent through the Rent column's first field.
  function setRent(amount: number): void {
    component.rentBase = amount;
    component.onRentCostChange();
  }

  // A 0% tax bracket and no pledge income make 100% cost more per month than 80%
  // on the price tab, so no monthly savings go into the pledged investments.
  function noMonthlySavings(): void {
    component.taxBracket = 0;
    component.pledgeReturn = 0;
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [RentVsPurchaseComponent]
    })
    .compileComponents();

    fixture = TestBed.createComponent(RentVsPurchaseComponent);
    component = fixture.componentInstance;
    // The page starts with every rate at 0% (see "starting values"). The math tests
    // below are written for these typical values, so each one starts from them.
    component.rate = 6;
    component.pledgeReturn = 4;
    component.realEstateTax = { mode: 'percent', value: 1 };
    component.homeOwnerIns = { mode: 'percent', value: 0.25 };
    component.taxBracket = 30;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('test helper matches an external amortization calculator', () => {
    // $817,871 at 6% for 30 years → $4,903.55 (from an outside calculator)
    expect(monthlyPayment(817_871, 6)).toBeCloseTo(4903.55, 2);
  });

  describe('starting values', () => {
    let fresh: RentVsPurchaseComponent;
    let freshFixture: ComponentFixture<RentVsPurchaseComponent>;

    beforeEach(() => {
      freshFixture = TestBed.createComponent(RentVsPurchaseComponent);
      fresh = freshFixture.componentInstance;
      freshFixture.detectChanges();
    });

    const freshText = (selector: string) =>
      (freshFixture.nativeElement as HTMLElement).querySelector(selector)?.textContent?.trim();

    it('starts every rate at 0%: empty boxes and a 0% tax bracket', async () => {
      await freshFixture.whenStable();
      const el: HTMLElement = freshFixture.nativeElement;

      expect(fresh.rate).toBeNull();
      expect(fresh.pledgeReturn).toBeNull();
      expect(fresh.pledgeGrowthReturn).toBeNull();
      expect(fresh.realEstateTax).toEqual({ mode: 'percent', value: null });
      expect(fresh.homeOwnerIns).toEqual({ mode: 'percent', value: null });
      expect(fresh.taxBracket).toBe(0);
      expect(fresh.ownerUtilities).toBeNull();
      expect(fresh.ownerOther).toBeNull();

      for (const id of ['rate', 'pledgeReturn', 'realEstateTaxPct', 'homeOwnerInsPct']) {
        const input = el.querySelector<HTMLInputElement>(`#${id}`)!;
        expect(input.value).withContext(id).toBe('');
        expect(input.placeholder).withContext(id).toBe('0');
      }
      const bracket = el.querySelector<HTMLSelectElement>('#taxBracket')!;
      expect(bracket.options[bracket.selectedIndex].textContent!.trim()).toBe('0%');
      expect(el.querySelector('.field-error')).toBeNull();
    });

    it('waits for an interest rate before showing results', () => {
      fresh.rentBase = 4000;
      fresh.onRentCostChange();
      freshFixture.detectChanges();

      expect(fresh.hasInput).toBeFalse();
      expect(freshText('#purchasePrice')).toBeUndefined();
      expect(freshText('.results')).toContain('Enter an interest rate');
      expect(freshText('.results')).not.toContain('Enter your rent above');

      fresh.rate = 6;
      fresh.recalculate();
      freshFixture.detectChanges();

      expect(fresh.hasInput).toBeTrue();
      expect(freshText('.results')).not.toContain('Enter an interest rate');
    });

    it('longhand: $4,000 rent at 6% with every other rate at 0%', () => {
      fresh.rate = 6;
      fresh.rentBase = 4000;
      fresh.onRentCostChange();
      freshFixture.detectChanges();

      // 100%: interest only, nothing else → 48,000 / 6% = $800,000
      expect(fresh.purchasePrice).toBe(800_000);
      // 80%: P&I on 80% of the price = $4,000/mo
      expectWithin(monthlyPayment(fresh.downPaymentPurchasePriceExact * 0.8, 6), 4000, 0.01);
      expect(freshText('#purchasePrice')).toBe('$800,000');
    });

    it('still asks for rent first when both are missing', () => {
      expect(freshText('.results')).toContain('Enter your rent above');
    });
  });

  describe('Rent column', () => {
    it('totals rent, utilities and other', () => {
      component.rentBase = 3000;
      component.rentUtilities = 250;
      component.rentOther = 150;
      component.onRentCostChange();

      expect(component.rentMonthlyPayment).toBe(3400);
    });

    it('treats empty fields as $0', () => {
      component.rentBase = 2000;
      component.rentUtilities = null;
      component.rentOther = 100;
      component.onRentCostChange();

      expect(component.rentMonthlyPayment).toBe(2100);
    });

    it('recalculates both purchase prices when a cost changes', () => {
      setRent(3000);

      expect(component.purchasePrice).toBeGreaterThan(0);
      expect(component.downPaymentPurchasePrice).toBeGreaterThan(0);
    });
  });

  describe('80% financing, amortizing column', () => {
    // The longhand check, using only the numbers shown on the page:
    //   P&I at the full rate + real estate tax + insurance + maintenance + HOA
    //     − Tax Savings ÷ 12 = rent
    function longhandMonthlyCost(
      rate: number, { taxRate = 0, insRate = 0, maintenancePerYear = 0, hoaPerYear = 0 } = {}
    ): number {
      const price = component.downPaymentPurchasePrice;
      return monthlyPayment(component.mortgageAmountDownPayment, rate)
        + (price * taxRate) / 12
        + (price * insRate) / 12
        + maintenancePerYear / 12
        + hoaPerYear / 12
        - component.downPaymentTaxSavings / 12;
    }

    beforeEach(() => {
      component.taxBracket = 0;
      component.realEstateTax = { mode: 'percent', value: 0 };
      component.homeOwnerIns = { mode: 'percent', value: 0 };
    });

    it('shows $0 when rent is $0', () => {
      setRent(0);

      expect(component.downPaymentPurchasePrice).toBe(0);
      expect(component.mortgageAmountDownPayment).toBe(0);
      expect(component.downPayment).toBe(0);
    });

    it('finds the mortgage whose payment equals the rent (no taxes or insurance)', () => {
      setRent(4000);

      expectWithin(component.downPaymentPurchasePrice, 833_958, 1);
      expectWithin(component.mortgageAmountDownPayment, 667_166, 1);
      expectWithin(monthlyPayment(component.mortgageAmountDownPayment, 6), 4000, 0.01);
    });

    it('splits the price into a 20% down payment and an 80% mortgage', () => {
      setRent(4000);
      const price = component.downPaymentPurchasePrice;

      expect(component.downPayment).toBe(Math.round(price * 0.2));
      expect(component.mortgageAmountDownPayment).toBe(Math.round(price * 0.8));
    });

    it('never goes over the monthly budget', () => {
      setRent(4000);
      const price = component.downPaymentPurchasePrice;

      expect(monthlyPayment(price * 0.8, 6)).toBeLessThanOrEqual(4000);
      // ...and $1 more would not fit
      expect(monthlyPayment((price + 1) * 0.8, 6)).toBeGreaterThan(4000);
    });

    it('includes real estate tax and insurance entered as a % of price', () => {
      component.realEstateTax = { mode: 'percent', value: 1 };
      component.homeOwnerIns = { mode: 'percent', value: 0.25 };
      setRent(4000);
      const price = component.downPaymentPurchasePrice;

      const total = monthlyPayment(price * 0.8, 6) + (price * 0.0125) / 12;
      expectWithin(total, 4000, 0.01);
    });

    it('subtracts real estate tax and insurance entered as yearly $ amounts', () => {
      component.realEstateTax = { mode: 'dollar', value: 9000 };
      component.homeOwnerIns = { mode: 'dollar', value: 3000 };
      setRent(4000);
      const withFixedCosts = component.downPaymentPurchasePrice;

      // $12,000/yr of fixed costs leaves $3,000/month for the loan
      component.realEstateTax = { mode: 'dollar', value: 0 };
      component.homeOwnerIns = { mode: 'dollar', value: 0 };
      setRent(3000);

      expectWithin(withFixedCosts, component.downPaymentPurchasePrice, 1);
    });

    it('shows $0 when fixed costs are more than the rent', () => {
      component.realEstateTax = { mode: 'dollar', value: 60_000 };
      setRent(4000);

      expect(component.downPaymentPurchasePrice).toBe(0);
    });

    it('matches the longhand example: $4,000 rent with maintenance and HOA', () => {
      component.taxBracket = 30;
      component.realEstateTax = { mode: 'percent', value: 1 };
      component.homeOwnerIns = { mode: 'percent', value: 0.25 };
      component.maintenance = 250;
      component.hoaDues = 200;
      setRent(4000);

      expectWithin(component.downPaymentPurchasePrice, 765_404, 1);
      expectWithin(component.mortgageAmountDownPayment, 612_323, 1);
      expect(component.downPaymentTaxSavings).toBe(11_022); // $612,323 × 6% × 30%
      expectWithin(monthlyPayment(component.mortgageAmountDownPayment, 6), 3671.19, 0.01);
      expectWithin(
        longhandMonthlyCost(6, { taxRate: 0.01, insRate: 0.0025, maintenancePerYear: 3000, hoaPerYear: 2400 }),
        4000, 0.1
      );
    });

    it('subtracts the Tax Savings shown (loan under the $750k cap)', () => {
      component.taxBracket = 30;
      setRent(3000);

      expect(component.mortgageAmountDownPayment).toBeLessThan(750_000);
      expect(component.downPaymentTaxSavings).toBe(Math.round(component.mortgageAmountDownPayment * 0.06 * 0.3));
      expectWithin(longhandMonthlyCost(6), 3000, 0.1);
    });

    it('caps tax savings at the $750k deductible mortgage limit', () => {
      component.taxBracket = 30;
      setRent(10_000);

      expect(component.mortgageAmountDownPayment).toBeGreaterThan(750_000);
      expect(component.downPaymentTaxSavings).toBe(Math.round(750_000 * 0.06 * 0.3));
      expectWithin(longhandMonthlyCost(6), 10_000, 0.1);
    });

    it('balances at the 1% minimum interest rate', () => {
      component.rate = 1;
      component.taxBracket = 30;
      setRent(4000);

      expectWithin(longhandMonthlyCost(1), 4000, 0.1);
    });

    it('balances with $ costs in every field', () => {
      component.taxBracket = 15;
      component.realEstateTax = { mode: 'dollar', value: 7000 };
      component.homeOwnerIns = { mode: 'dollar', value: 1800 };
      component.maintenance = 5000 / 12;
      component.hoaDues = 350;
      setRent(4000);

      // $7,000 + $1,800 + $5,000 + $4,200 a year
      expectWithin(longhandMonthlyCost(6, { maintenancePerYear: 7000 + 1800 + 5000, hoaPerYear: 4200 }), 4000, 0.1);
    });

    it('matches the longhand example: $4,000 rent with utilities and other costs', () => {
      component.taxBracket = 30;
      setRent(4000);
      const without = component.downPaymentPurchasePrice;

      component.ownerUtilities = 300;
      component.ownerOther = 100;
      component.recalculate();

      expect(component.downPaymentPurchasePrice).toBeLessThan(without);
      // $3,600 + $1,200 = $4,800 a year of flat costs
      expectWithin(longhandMonthlyCost(6, { maintenancePerYear: 3600, hoaPerYear: 1200 }), 4000, 0.1);
    });

    it('includes utilities and other costs (both $ per month)', () => {
      component.ownerUtilities = 300;
      component.ownerOther = 100;
      setRent(4000);
      const withCosts = component.downPaymentPurchasePrice;

      // $300 + $100 a month leaves $3,600 for everything else
      component.ownerUtilities = null;
      component.ownerOther = null;
      setRent(3600);

      expectWithin(withCosts, component.downPaymentPurchasePrice, 1);
    });

    it('includes maintenance and HOA dues (both $ per month)', () => {
      component.maintenance = 500;
      component.hoaDues = 250;
      setRent(4000);
      const withCosts = component.downPaymentPurchasePrice;

      // $500 + $250 a month leaves $3,250 for everything else
      component.maintenance = null;
      component.hoaDues = null;
      setRent(3250);

      expectWithin(withCosts, component.downPaymentPurchasePrice, 1);
    });
  });

  describe('real estate tax and insurance (% and $ fields)', () => {
    it('shows the $ amount for a % value at the current price', () => {
      const cost = { mode: 'percent' as const, value: 1 };

      expect(component.costDollarDisplay(cost, 400_000)).toBe(4000);
      expect(component.costPercentDisplay(cost, 400_000)).toBe(1);
    });

    it('shows the % for a $ value at the current price', () => {
      const cost = { mode: 'dollar' as const, value: 5000 };

      expect(component.costPercentDisplay(cost, 400_000)).toBe(1.25);
      expect(component.costDollarDisplay(cost, 400_000)).toBe(5000);
    });

    it('leaves the derived field blank when there is no price yet', () => {
      expect(component.costDollarDisplay({ mode: 'percent', value: 1 }, 0)).toBeNull();
      expect(component.costPercentDisplay({ mode: 'dollar', value: 4000 }, 0)).toBeNull();
    });

    it('uses whichever field was edited last', () => {
      setRent(4000);
      component.onCostInput(component.realEstateTax, 'dollar', 6000);

      expect(component.realEstateTax).toEqual({ mode: 'dollar', value: 6000 });

      component.onCostInput(component.realEstateTax, 'percent', 1.5);

      expect(component.realEstateTax).toEqual({ mode: 'percent', value: 1.5 });
    });

    it('recalculates the price when a cost is edited', () => {
      setRent(4000);
      const before = component.downPaymentPurchasePrice;

      component.onCostInput(component.realEstateTax, 'percent', 2);

      expect(component.downPaymentPurchasePrice).toBeLessThan(before);
    });
  });

  describe('100% financing, interest-only column', () => {
    // The longhand check: yearly cost at the shown price, divided by 12, should equal the rent.
    //   interest + real estate tax + insurance + flat yearly costs (maintenance, HOA)
    //     − tax savings − (pledge return on 20% of price)
    // Defaults: 1% real estate tax, 0.25% insurance, 4% pledge return.
    function longhandMonthlyCost(
      P: number, rate: number, bracket: number,
      { taxRate = 0.01, insRate = 0.0025, pledgeReturn = 0.04, flatYearly = 0 } = {}
    ): number {
      const interest = P * rate;
      const realEstateTax = P * taxRate;
      const insurance = P * insRate;
      const taxSavings = Math.min(P, 750_000) * rate * bracket;
      const pledgeIncome = P * 0.2 * pledgeReturn;
      return (interest + realEstateTax + insurance + flatYearly - taxSavings - pledgeIncome) / 12;
    }

    it('shows $0 when rent is $0', () => {
      setRent(0);

      expect(component.purchasePrice).toBe(0);
      expect(component.taxSavings).toBe(0);
      expect(component.pledgeAmount).toBe(0);
      expect(component.incomeFromPledge).toBe(0);
    });

    it('matches the longhand example: $4,000 rent, 6%, 15% bracket', () => {
      component.taxBracket = 15;
      setRent(4000);
      const P = component.purchasePrice;

      expectWithin(P, 848_837, 1);
      expect(component.taxSavings).toBe(6750);         // $750k cap × 6% × 15%
      expect(component.incomeFromPledge).toBe(6791);   // 4% on 20% of price
      expect(component.pledgeAmount).toBe(331_046);    // 39% of price
      expectWithin(longhandMonthlyCost(P, 0.06, 0.15), 4000, 0.1);
    });

    it('balances using the numbers shown on the page', () => {
      component.taxBracket = 15;
      setRent(4000);
      const P = component.purchasePrice;

      // Exactly the longhand a user would do from the displayed fields
      const yearly = P * 0.06 + P * 0.01 + P * 0.0025 - component.taxSavings - component.incomeFromPledge;
      expectWithin(yearly / 12, 4000, 0.1);
    });

    it('balances with no tax savings (0% bracket)', () => {
      component.taxBracket = 0;
      setRent(4000);

      // $48,000 ÷ (6% + 1% + 0.25% − 0.8%)
      expectWithin(component.purchasePrice, 744_186, 1);
      expectWithin(longhandMonthlyCost(component.purchasePrice, 0.06, 0), 4000, 0.1);
    });

    it('balances below the deduction cap', () => {
      component.taxBracket = 30;
      setRent(2000);
      const P = component.purchasePrice;

      expect(P).toBeLessThan(750_000);
      expect(component.taxSavings).toBe(Math.round(P * 0.06 * 0.3));
      expectWithin(longhandMonthlyCost(P, 0.06, 0.3), 2000, 0.1);
    });

    it('balances above the deduction cap (default 30% bracket)', () => {
      component.taxBracket = 30;
      setRent(4000);
      const P = component.purchasePrice;

      expect(P).toBeGreaterThan(750_000);
      expectWithin(P, 953_488, 1);
      expectWithin(longhandMonthlyCost(P, 0.06, 0.3), 4000, 0.1);
    });

    it('balances at the 1% minimum interest rate', () => {
      component.rate = 1;
      component.taxBracket = 30;
      setRent(4000);

      expect(Number.isFinite(component.purchasePrice)).toBeTrue();
      expectWithin(longhandMonthlyCost(component.purchasePrice, 0.01, 0.3), 4000, 0.1);
    });

    it('caps tax savings at the $750k deductible mortgage limit', () => {
      component.taxBracket = 30;
      setRent(8000);

      expect(component.taxSavings).toBe(13_500); // 750,000 × 6% × 30%
    });

    it('uses the same tax savings for the price and the display', () => {
      component.taxBracket = 30;
      setRent(4000);

      // Tax savings shown must be the tax savings on the price shown
      const P = component.purchasePrice;
      expect(component.taxSavings).toBe(Math.round(Math.min(P, 750_000) * 0.06 * 0.3));
    });

    it('computes pledge amount (39%) and income from pledge (20% at 4%)', () => {
      setRent(4000);
      const P = component.purchasePrice;

      expect(component.pledgeAmount).toBe(Math.round(P * 0.39));
      expect(component.incomeFromPledge).toBe(Math.round(P * 0.2 * 0.04));
    });

    it('rises with rent', () => {
      setRent(3000);
      const lower = component.purchasePrice;
      setRent(3500);

      expect(component.purchasePrice).toBeGreaterThan(lower);
    });

    describe('real estate tax and insurance', () => {
      it('defaults to 1% tax and 0.25% insurance', () => {
        expect(component.realEstateTax).toEqual({ mode: 'percent', value: 1 });
        expect(component.homeOwnerIns).toEqual({ mode: 'percent', value: 0.25 });
      });

      it('uses edited % values in the price', () => {
        component.taxBracket = 0;
        component.onCostInput(component.realEstateTax, 'percent', 2);
        component.onCostInput(component.homeOwnerIns, 'percent', 0.5);
        setRent(4000);

        expectWithin(longhandMonthlyCost(component.purchasePrice, 0.06, 0, { taxRate: 0.02, insRate: 0.005 }), 4000, 0.1);
      });

      it('gives the same price for a cost entered in $ as for the equivalent %', () => {
        component.taxBracket = 30;
        setRent(4000);
        const priceWithPercent = component.purchasePrice;
        const taxDollars = component.costDollarDisplay(component.realEstateTax, priceWithPercent)!;
        const insDollars = component.costDollarDisplay(component.homeOwnerIns, priceWithPercent)!;

        component.onCostInput(component.realEstateTax, 'dollar', taxDollars);
        component.onCostInput(component.homeOwnerIns, 'dollar', insDollars);

        // Whole-dollar rounding of the $ amounts moves the price by only a few dollars
        expectWithin(component.purchasePrice, priceWithPercent, 25);
      });

      it('lowers the price as a fixed $ cost goes up', () => {
        setRent(4000);
        component.onCostInput(component.realEstateTax, 'dollar', 5000);
        const lowerTax = component.purchasePrice;

        component.onCostInput(component.realEstateTax, 'dollar', 10_000);

        expect(component.purchasePrice).toBeLessThan(lowerTax);
      });

      it('shows $0 when fixed costs are more than the rent', () => {
        component.onCostInput(component.realEstateTax, 'dollar', 60_000);
        setRent(4000);

        expect(component.purchasePrice).toBe(0);
      });

      it('includes maintenance and HOA dues (both $ per month)', () => {
        component.taxBracket = 30;
        component.maintenance = 500;
        component.hoaDues = 250;
        setRent(4000);

        // $6,000 + $3,000 = $9,000 a year of flat costs
        expectWithin(longhandMonthlyCost(component.purchasePrice, 0.06, 0.3, { flatYearly: 9000 }), 4000, 0.1);
      });

      it('balances with $ costs in every field', () => {
        component.taxBracket = 15;
        component.realEstateTax = { mode: 'dollar', value: 7000 };
        component.homeOwnerIns = { mode: 'dollar', value: 1800 };
        component.maintenance = 5000 / 12;
        component.hoaDues = 350;
        setRent(4000);

        // $7,000 + $1,800 + $5,000 + $4,200 = $18,000 a year of flat costs
        expectWithin(
          longhandMonthlyCost(component.purchasePrice, 0.06, 0.15, { taxRate: 0, insRate: 0, flatYearly: 18_000 }),
          4000, 0.1
        );
      });

      it('matches the longhand example: $4,000 rent with utilities and other costs', () => {
        component.taxBracket = 30;
        setRent(4000);
        const without = component.purchasePrice;

        component.ownerUtilities = 300;
        component.ownerOther = 100;
        component.recalculate();

        expect(component.purchasePrice).toBeLessThan(without);
        // Closed form above the $750k cap, where tax savings are maxed at $750k × 6% × 30%:
        //   (12 × rent − flat costs + $13,500) ÷ cost per $ of price
        //   cost per $ = 6% + 1% + 0.25% − 20% × 4% = 6.45%
        const expected = (48_000 - 4800 + 13_500) / (0.06 + 0.01 + 0.0025 - 0.2 * 0.04); // $879,069.77
        expect(component.purchasePriceExact).toBeGreaterThan(750_000);
        expectWithin(component.purchasePriceExact, expected, 0.000001);
        expectWithin(longhandMonthlyCost(component.purchasePrice, 0.06, 0.3, { flatYearly: 4800 }), 4000, 0.1);
      });

      it('lowers the price when maintenance or HOA dues are added', () => {
        setRent(4000);
        const without = component.purchasePrice;

        component.hoaDues = 300;
        component.onRentMonthlyPaymentChange();

        expect(component.purchasePrice).toBeLessThan(without);
      });

      it('are shared with the 80% financing column (same property)', () => {
        setRent(4000);
        const before = [component.purchasePrice, component.downPaymentPurchasePrice];

        component.onCostInput(component.realEstateTax, 'percent', 3);

        expect(component.purchasePrice).toBeLessThan(before[0]);
        expect(component.downPaymentPurchasePrice).toBeLessThan(before[1]);
      });

      it('applies the same flat $ amounts to both columns', () => {
        component.onCostInput(component.realEstateTax, 'dollar', 4000);
        component.hoaDues = 200;
        setRent(4000);

        // Same $4,000 tax in both columns; each column shows its own % of price
        expect(component.costDollarDisplay(component.realEstateTax, component.purchasePrice)).toBe(4000);
        expect(component.costDollarDisplay(component.realEstateTax, component.downPaymentPurchasePrice)).toBe(4000);
        expect(component.costPercentDisplay(component.realEstateTax, component.purchasePrice))
          .not.toBe(component.costPercentDisplay(component.realEstateTax, component.downPaymentPurchasePrice));
      });
    });
  });

  describe('pledge return (100% financing)', () => {
    it('uses the edited return in income from pledge and the price', () => {
      component.taxBracket = 30;
      component.pledgeReturn = 6;
      setRent(4000);
      const P = component.purchasePrice;

      expect(component.incomeFromPledge).toBe(Math.round(P * 0.2 * 0.06));
      const yearly = P * 0.06 + P * 0.0125 - component.taxSavings - P * 0.2 * 0.06;
      expectWithin(yearly / 12, 4000, 0.1);
    });

    it('raises the price as the return goes up', () => {
      setRent(4000);
      const atFour = component.purchasePrice;

      component.pledgeReturn = 5;
      component.onRentMonthlyPaymentChange();

      expect(component.purchasePrice).toBeGreaterThan(atFour);
    });

    it('gives no pledge income at 0% (or empty)', () => {
      component.pledgeReturn = null;
      setRent(4000);

      expect(component.incomeFromPledge).toBe(0);
      expect(component.pledgeReturnTooHigh).toBeFalse();
    });

    it('flags a return so high that every price fits', () => {
      // 6% + 1% + 0.25% = 7.25% of price per year; 20% × 36.25% covers all of it
      component.pledgeReturn = 40;
      setRent(4000);

      expect(component.pledgeReturnTooHigh).toBeTrue();
      expect(component.maxPledgeReturn).toBeCloseTo(36.25, 6);
      expect(component.purchasePrice).toBe(0);

      component.pledgeReturn = 30;
      component.onRentMonthlyPaymentChange();

      expect(component.pledgeReturnTooHigh).toBeFalse();
      expect(component.purchasePrice).toBeGreaterThan(0);
    });
  });

  describe('interest rate minimum', () => {
    it('flags rates below 1%', () => {
      component.rate = 0.5;
      expect(component.rateBelowMinimum).toBeTrue();

      component.rate = 1;
      expect(component.rateBelowMinimum).toBeFalse();
    });

    it('calculates with 1% while a lower rate is typed', () => {
      component.rate = 1;
      setRent(4000);
      const atOnePercent = [component.purchasePrice, component.downPaymentPurchasePrice];

      component.rate = 0.5;
      setRent(4000);

      expect([component.purchasePrice, component.downPaymentPurchasePrice]).toEqual(atOnePercent);
      expect(Number.isFinite(component.purchasePrice)).toBeTrue();
    });

    it('snaps a too-low rate to 1% when leaving the field', () => {
      component.rate = 0.25;
      component.onRateBlur();
      expect(component.rate).toBe(1);
    });

    it('leaves an empty rate empty when leaving the field', () => {
      component.rate = null;
      component.onRateBlur();
      expect(component.rate).toBeNull();
      expect(component.rateBelowMinimum).toBeFalse();
    });

    it('leaves a valid rate alone when leaving the field', () => {
      component.rate = 6.5;
      component.onRateBlur();

      expect(component.rate).toBe(6.5);
    });
  });

  describe('tax bracket', () => {
    it('offers 0% to 50% in steps of 5', () => {
      expect(component.incrementOptions).toEqual([0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50]);
    });

    it('updates from the dropdown and recalculates', async () => {
      await fixture.whenStable();
      setRent(4000);
      const before = component.taxSavings;

      const select = (fixture.nativeElement as HTMLElement).querySelector<HTMLSelectElement>('#taxBracket')!;
      expect(select.selectedOptions[0].textContent?.trim()).toBe('30%'); // default shows as selected

      select.selectedIndex = 0; // 0%
      select.dispatchEvent(new Event('change'));

      expect(component.taxBracket).toBe(0);
      expect(component.taxSavings).toBe(0);
      expect(before).toBeGreaterThan(0);
    });
  });

  describe('breakdowns ("How this is calculated")', () => {
    beforeEach(() => {
      component.maintenance = 250;
      component.hoaDues = 200;
      component.ownerUtilities = 300;
      component.ownerOther = 100;
      setRent(4000);
    });

    it('100% financing: yearly lines total 12 × rent', () => {
      expectWithin(component.interestOnlyYearlyTotal / 12, 4000, 0.05);
      expect(component.interestOnlyBreakdown.map(line => line.label)).toEqual([
        'Interest', 'Property tax', 'Home insurance', 'Maintenance', 'HOA dues', 'Utilities', 'Other costs',
        'Tax savings', 'Pledge income',
      ]);
    });

    it('80% financing: yearly lines total 12 × rent', () => {
      expectWithin(component.amortizedYearlyTotal / 12, 4000, 0.05);
      expect(component.amortizedMonthlyTotal).toBe(component.amortizedYearlyTotal / 12);
      expect(component.amortizedBreakdown.map(line => line.label)).toEqual([
        'Principal & interest', 'Property tax', 'Home insurance', 'Maintenance', 'HOA dues', 'Utilities', 'Other costs',
        'Tax savings',
      ]);
    });

    it('80% financing: P&I line is the monthly payment × 12', () => {
      const pAndI = component.amortizedBreakdown.find(line => line.label === 'Principal & interest')!;
      expect(pAndI.amount).toBe(component.monthlyPrincipalAndInterest * 12);
      expectWithin(
        component.monthlyPrincipalAndInterest,
        monthlyPayment(component.downPaymentPurchasePriceExact * 0.8, 6),
        0.000001
      );
      expect(pAndI.detail).toContain(`${component.formatNumberWithCommas(component.monthlyPrincipalAndInterest)}/mo × 12`);
    });

    it('80% financing: other lines are yearly amounts', () => {
      const amount = (label: string) => component.amortizedBreakdown.find(line => line.label === label)!.amount;
      const price = component.downPaymentPurchasePriceExact;
      const loan = price * 0.8;

      expectWithin(amount('Property tax'), price * 0.01, 0.000001);
      expectWithin(amount('Home insurance'), price * 0.0025, 0.000001);
      expect(amount('Maintenance')).toBe(3000);
      expect(amount('HOA dues')).toBe(2400);
      expect(amount('Utilities')).toBe(3600);
      expect(amount('Other costs')).toBe(1200);
      expectWithin(amount('Tax savings'), -(loan * 0.06 * 0.3), 0.000001);
      // ...which the whole-dollar Tax savings figure above the breakdown rounds
      expectWithin(component.downPaymentTaxSavings, loan * 0.06 * 0.3, 1);
    });

    it('shows utilities and other costs as yearly amounts in both breakdowns', () => {
      for (const breakdown of [component.interestOnlyBreakdown, component.amortizedBreakdown]) {
        const line = (label: string) => breakdown.find(l => l.label === label)!;
        expect(line('Utilities')).toEqual({ label: 'Utilities', detail: 'per year', amount: 3600 });
        expect(line('Other costs')).toEqual({ label: 'Other costs', detail: 'per year', amount: 1200 });
      }
    });

    it('80% financing: tax savings is the only negative line', () => {
      const credits = component.amortizedBreakdown.filter(line => line.amount < 0).map(line => line.label);

      expect(credits).toEqual(['Tax savings']);
    });

    it('shows savings and income as negative amounts', () => {
      const credits = component.interestOnlyBreakdown.filter(line => line.amount < 0).map(line => line.label);

      expect(credits).toEqual(['Tax savings', 'Pledge income']);
    });

    it('leaves out $0 optional lines', () => {
      component.maintenance = null;
      component.hoaDues = null;
      component.ownerUtilities = null;
      component.ownerOther = null;
      component.onRentMonthlyPaymentChange();

      for (const label of ['HOA dues', 'Maintenance', 'Utilities', 'Other costs']) {
        expect(component.amortizedBreakdown.map(line => line.label)).withContext(label).not.toContain(label);
        expect(component.interestOnlyBreakdown.map(line => line.label)).withContext(label).not.toContain(label);
      }
    });
  });

  describe('breakdown totals are exact (no rounding drift)', () => {
    const money = (v: number) => component.formatSignedCurrency(v);

    const inputSets: { name: string; apply: () => void }[] = [
      { name: 'defaults', apply: () => {} },
      { name: 'maintenance + HOA', apply: () => { component.maintenance = 250; component.hoaDues = 200; } },
      { name: 'utilities + other', apply: () => { component.ownerUtilities = 300; component.ownerOther = 95.88; } },
      {
        name: 'costs entered in $',
        apply: () => {
          component.realEstateTax = { mode: 'dollar', value: 7000 };
          component.homeOwnerIns = { mode: 'dollar', value: 1800 };
          component.maintenance = 5000 / 12;
          component.hoaDues = 350;
        },
      },
      { name: '15% bracket, 6.875% rate', apply: () => { component.taxBracket = 15; component.rate = 6.875; } },
    ];

    for (const inputs of inputSets) {
      for (const rent of [2500, 3333, 4000, 7777.77, 10_000]) {
        it(`totals exactly 12 × $${rent} rent on both sides (${inputs.name})`, () => {
          inputs.apply();
          setRent(rent);

          expect(money(component.interestOnlyYearlyTotal)).toBe(money(rent * 12));
          expect(money(component.ioMonthlyCost)).toBe(money(rent));
          expect(money(component.amortizedYearlyTotal)).toBe(money(rent * 12));
          expect(money(component.amortMonthlyCost)).toBe(money(rent));
        });
      }
    }

    it('keeps the headline price and summary figures in whole dollars', () => {
      component.taxBracket = 30;
      setRent(4000);

      expect(component.purchasePrice).toBe(953_488);
      expect(component.downPaymentPurchasePrice).toBe(862_427);
      expect(component.purchasePriceExact).toBeCloseTo(953_488.37, 2);
      expect(component.downPaymentPurchasePriceExact).toBeCloseTo(862_427.53, 2);
      for (const figure of [component.taxSavings, component.incomeFromPledge, component.pledgeAmount,
        component.downPayment, component.mortgageAmountDownPayment, component.downPaymentTaxSavings]) {
        expect(Number.isInteger(figure)).withContext(`${figure}`).toBeTrue();
      }
    });

    it('builds each line from the unrounded price shown in its note', () => {
      component.taxBracket = 30;
      setRent(4000);
      const interest = component.interestOnlyBreakdown.find(line => line.label === 'Interest')!;
      const pledge = component.interestOnlyBreakdown.find(line => line.label === 'Pledge income')!;

      expect(interest.detail).toBe('$953,488.37 × 6%');
      expectWithin(interest.amount, component.purchasePriceExact * 0.06, 0.000001);
      expectWithin(pledge.amount, -component.purchasePriceExact * 0.2 * 0.04, 0.000001);
      // The $750k tax deduction cap shows without cents
      expect(component.interestOnlyBreakdown.find(line => line.label === 'Tax savings')!.detail)
        .toBe('$750,000 × 6% × 30%');
    });

    it('shows whole entered prices without cents on the price tab', () => {
      component.setMode('price');
      component.homePrice = 500_000;
      component.recalculate();

      expect(component.interestOnlyBreakdown[0].detail).toBe('$500,000 × 6%');
      expect(component.amortizedBreakdown[0].detail).toContain('$400,000 at 6%, 30 yrs');
    });

    it('formats prices with cents only when there are any', () => {
      expect(component.formatPrice(953_488.37)).toBe('$953,488.37');
      expect(component.formatPrice(750_000)).toBe('$750,000');
      expect(component.formatPrice(500_000.004)).toBe('$500,000');
      expect(component.formatPrice(689_942.4)).toBe('$689,942.40');
    });
  });

  describe('page', () => {
    function typeInto(input: HTMLInputElement, value: string): void {
      input.value = value;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    }

    const text = (selector: string) =>
      (fixture.nativeElement as HTMLElement).querySelector(selector)?.textContent?.trim();

    it('shows the page title and the text under it on both tabs', () => {
      for (const mode of ['rent', 'price'] as const) {
        component.setMode(mode);
        fixture.detectChanges();
        expect(text('.page-title')?.replace(/\s+/g, ' ')).withContext(mode).toBe(
          'When it comes to mortgage financing, trust your common sense: keeping 100% of your money invested for your future is the fastest way to an early retirement.');
        const intro = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.page-intro p'), (p) => p.textContent);
        expect(intro).withContext(mode).toEqual([
          'They tell you to borrow 80% of the purchase price of your home but not the remaining 20%. They are telling you not to trust your common sense.',
          'If they are agreeing that you can grow your portfolio at a greater rate of return on the first 80% of the purchase price of your home, then why not the other 20%?',
          "If you don't believe you can grow your portfolio at a rate of return above the interest rate on the mortgage, you should pay cash. If you believe you can grow the portfolio at a greater rate of return, borrow 100%. Common sense.",
        ]);
      }
    });

    it('shows the rent total as the user types', async () => {
      await fixture.whenStable();
      const el: HTMLElement = fixture.nativeElement;

      typeInto(el.querySelector<HTMLInputElement>('#rentBase')!, '3000');
      typeInto(el.querySelector<HTMLInputElement>('#rentUtilities')!, '200');

      expect(text('#rentMonthlyPayment')).toBe('$3,200.00');
    });

    it('describes the 80% loan as amortized on both tabs', () => {
      for (const mode of ['rent', 'price'] as const) {
        component.setMode(mode);
        fixture.detectChanges();
        expect((fixture.nativeElement as HTMLElement).querySelectorAll('.result-card .card-subtitle')[1].textContent!.trim())
          .withContext(mode).toBe('30-year amortized loan · 20% down payment');
      }
    });

    it('asks the rent question with the total cost to rent at the end, once there is one', () => {
      const question = () => text('#rentQuestion')?.replace(/\s+/g, ' ');
      const start = 'How much house could you buy assuming the same monthly cost as your current rental expense';
      expect(question()).toBe(`${start}?`);

      component.rentUtilities = 200;
      component.rentOther = 100;
      setRent(3600);
      fixture.detectChanges();
      expect(question()).toBe(`${start} of $3,900?`);

      setRent(3600.5);
      fixture.detectChanges();
      expect(question()).toBe(`${start} of $3,900.50?`);
    });

    it('has Rent, Utilities and Other boxes, and no renter\'s insurance box', () => {
      const el: HTMLElement = fixture.nativeElement;
      const labels = Array.from(el.querySelectorAll('.rent-grid .field-label'), l => l.textContent!.trim());

      expect(labels).toEqual(['Rent', 'Utilities', 'Other']);
      expect(el.querySelector('#rentInsurance')).toBeNull();
      expect(el.querySelector('#rentMonthlyPayment')!.getAttribute('for')).toBe('rentBase rentUtilities rentOther');
    });

    describe('info bubbles', () => {
      const root = () => fixture.nativeElement as HTMLElement;
      const tip = (id: string) => root().querySelector<HTMLElement>(`[data-tip="${id}"]`)!;
      const button = (id: string) => tip(id).querySelector<HTMLButtonElement>(`#${id}TipButton`)!;
      const items = (id: string) => Array.from(tip(id).querySelectorAll(`#${id}Tip li`), li => li.textContent!.trim());

      it('lists common utilities beside Utilities', () => {
        expect(items('utilities')).toEqual([
          'Electricity', 'Gas', 'Water & sewer', 'Heating oil or propane', 'Internet', 'Trash & recycling',
        ]);
        expect(button('utilities').getAttribute('aria-label')).toBe('Common utilities');
      });

      it('lists other monthly costs beside Other', () => {
        expect(items('other')).toEqual(["Renter's insurance", 'Parking', 'Pet rent']);
        expect(button('other').getAttribute('aria-label')).toBe('Other monthly costs');
        expect(tip('other').querySelector('.info-tip-note')!.textContent).toContain('divide by 12');
      });

      it('sits in each field\'s label row, as a described, non-submitting button', () => {
        for (const id of ['utilities', 'other']) {
          const field = tip(id).closest('.field')!;
          const input = id === 'utilities' ? '#rentUtilities' : '#rentOther';
          expect(field.querySelector(input)).withContext(id).not.toBeNull();
          expect(button(id).type).withContext(id).toBe('button');
          expect(button(id).getAttribute('aria-describedby')).withContext(id).toBe(`${id}Tip`);
          expect(tip(id).querySelector(`#${id}Tip`)!.getAttribute('role')).withContext(id).toBe('tooltip');
        }
      });

      it('lists owner utilities and other costs beside Utilities and Other in Loan & property', () => {
        expect(items('ownerUtilities')).toEqual([
          'Electricity', 'Gas', 'Water & sewer', 'Heating oil or propane', 'Internet', 'Trash & recycling',
        ]);
        expect(button('ownerUtilities').getAttribute('aria-label')).toBe("Utilities you'd pay as an owner");
        expect(tip('ownerUtilities').querySelector('.info-tip-note')!.textContent).toContain('divide by 12');
        expect(items('ownerOther')).toEqual([
          'Flood or earthquake insurance', 'Pest control', 'Lawn care & landscaping', 'Snow removal', 'Security monitoring',
        ]);
        expect(button('ownerOther').getAttribute('aria-label')).toBe('Other monthly costs of owning');
        expect(tip('ownerOther').querySelector('.info-tip-note')!.textContent).toContain('divide by 12');
      });

      it('gives the owner bubbles labels of their own, in the Loan & property fields', () => {
        for (const id of ['ownerUtilities', 'ownerOther']) {
          const field = tip(id).closest('.field')!;
          expect(field.querySelector(`#${id}`)).withContext(id).not.toBeNull();
          expect(field.closest('.assumptions-grid')).withContext(id).not.toBeNull();
          expect(field.querySelector('.field-hint')!.textContent!.trim()).withContext(id).toBe('Per month, if you buy');
          expect(button(id).type).withContext(id).toBe('button');
          expect(button(id).getAttribute('aria-describedby')).withContext(id).toBe(`${id}Tip`);
          expect(tip(id).querySelector(`#${id}Tip`)!.getAttribute('role')).withContext(id).toBe('tooltip');
          expect(tip(id).classList).withContext(id).toContain('info-tip--start-narrow'); // label near the left
        }
        const labels = Array.from(root().querySelectorAll('.info-tip-button'), b => b.getAttribute('aria-label'));
        expect(new Set(labels).size).toBe(labels.length);
      });

      it('opens away from the screen edge on narrow screens', () => {
        expect(tip('utilities').classList).toContain('info-tip--end-narrow');  // right column
        expect(tip('other').classList).toContain('info-tip--start-narrow');    // left column
      });

      it('is hidden until hovered, focused or clicked', () => {
        expect(getComputedStyle(tip('other').querySelector('#otherTip')!).visibility).toBe('hidden');

        button('other').click();
        fixture.detectChanges();
        expect(tip('other').classList).toContain('is-open');
      });

      it('pins open on click, and a second click closes it', () => {
        button('utilities').click();
        fixture.detectChanges();
        expect(component.openTip).toBe('utilities');

        button('utilities').click();
        fixture.detectChanges();
        expect(component.openTip).toBeNull();
        expect(tip('utilities').classList).toContain('is-dismissed'); // hidden even while still hovered
      });

      it('shows one pinned bubble at a time', () => {
        button('utilities').click();
        fixture.detectChanges();
        button('other').click();
        fixture.detectChanges();

        expect(tip('other').classList).toContain('is-open');
        expect(tip('utilities').classList).not.toContain('is-open');
      });

      it('closes on Escape, and shows again once the pointer leaves', () => {
        button('other').click();
        fixture.detectChanges();

        button('other').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        fixture.detectChanges();
        expect(component.openTip).toBeNull();
        expect(tip('other').classList).toContain('is-dismissed');

        tip('other').dispatchEvent(new MouseEvent('mouseleave'));
        fixture.detectChanges();
        expect(tip('other').classList).not.toContain('is-dismissed');
      });

      it('closes when clicking anywhere else', () => {
        button('other').click();
        fixture.detectChanges();

        root().querySelector<HTMLElement>('#rentHeading')!.click();
        fixture.detectChanges();
        expect(component.openTip).toBeNull();
        expect(tip('other').classList).not.toContain('is-open');
      });
    });

    it('shows commas in the rent boxes', async () => {
      await fixture.whenStable();
      const el: HTMLElement = fixture.nativeElement;
      for (const id of ['rentBase', 'rentUtilities', 'rentOther']) {
        const input = el.querySelector<HTMLInputElement>(`#${id}`)!;
        typeInto(input, '1234.5');
        expect(input.value).withContext(id).toBe('1,234.5');
      }

      expect(component.rentBase).toBe(1234.5);
      expect(text('#rentMonthlyPayment')).toBe('$3,703.50');
    });

    it('shows an empty state until rent is entered', () => {
      expect(text('.results')).toContain('Enter your rent above');
      expect(text('#purchasePrice')).toBeUndefined();

      setRent(4000);
      fixture.detectChanges();

      expect(text('#purchasePrice')).toBe('$953,488');
      expect(text('#downPaymentPurchasePrice')).toBe('$862,427');
    });

    it('lists the same six rows on both cards, in the same order', () => {
      setRent(4000);
      fixture.detectChanges();
      const el: HTMLElement = fixture.nativeElement;
      const labels = (card: number) => Array.from(
        el.querySelectorAll('.result-card')[card].querySelectorAll('.stat-list dt'),
        dt => dt.textContent!.trim());

      expect(labels(0)).toEqual([
        'Loan amount (100%)', 'Monthly interest-only payment', 'Tax savings per year',
        'Down payment (0%)', 'Pledge account (39% of price)', 'Pledge income per year',
      ]);
      expect(labels(1)).toEqual([
        'Loan amount (80%)', 'Monthly principal & interest', 'Tax savings per year',
        'Down payment (20%)', 'Pledge account', 'Pledge income per year',
      ]);

      expect(text('#ioDownPayment')).toBe('$0');
      expect(text('#ioLoanAmount')).toBe(component.formatWholeDollars(component.purchasePrice));
      expect(text('#amortPledgeAmount')).toBe('$0');
      expect(text('#amortIncomeFromPledge')).toBe('$0');
    });

    it('shows the interest-only payment as the breakdown interest ÷ 12', () => {
      setRent(4000);
      fixture.detectChanges();
      const interest = component.interestOnlyBreakdown.find(line => line.label === 'Interest')!;

      expectWithin(component.monthlyInterestOnly, interest.amount / 12, 1e-9);
      expectWithin(component.monthlyInterestOnly, component.purchasePriceExact * 0.06 / 12, 1e-9);
      expect(text('#monthlyInterestOnly')).toBe(component.formatNumberWithCommas(component.monthlyInterestOnly));
    });

    it('shows both breakdowns equal to the rent', () => {
      component.maintenance = 250;
      component.hoaDues = 200;
      setRent(4000);
      fixture.detectChanges();
      const el: HTMLElement = fixture.nativeElement;

      expect(el.querySelectorAll('.match-badge').length).toBe(2);
      expect(text('#amortMonthlyTotal')).toBe(component.formatSignedCurrency(component.amortizedMonthlyTotal));
      expect(el.querySelectorAll('.breakdown-table tr').length).toBeGreaterThan(10);
    });

    it('says the breakdowns equal the cost to rent, which includes utilities', () => {
      component.rentUtilities = 200;
      setRent(3000);
      fixture.detectChanges();
      const badges = Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll('.match-badge'), b => b.textContent!.trim());

      expect(badges).toEqual(['✓ Equals your monthly cost to rent', '✓ Equals your monthly cost to rent']);
      expect(text('#ioMonthlyTotal')).toBe('$3,200.00');
      expect(text('#amortMonthlyTotal')).toBe('$3,200.00');
    });

    it('lays out both breakdowns the same: yearly total, then ÷ 12', () => {
      setRent(4000);
      fixture.detectChanges();
      const el: HTMLElement = fixture.nativeElement;
      const tables = Array.from(el.querySelectorAll('.result-card .breakdown-table'));
      const totalLabels = (table: Element) =>
        Array.from(table.querySelectorAll('.total-row td:first-child, .grand-total td:first-child'))
          .map(td => td.textContent?.trim());

      expect(tables.length).toBe(2);
      expect(totalLabels(tables[0])).toEqual(['Total per year', 'Total per month (÷ 12)']);
      expect(totalLabels(tables[1])).toEqual(['Total per year', 'Total per month (÷ 12)']);
      expect(text('#amortYearlyTotal')).toBe(component.formatSignedCurrency(component.amortizedYearlyTotal));
    });

    it('shows both breakdowns totalling exactly $48,000.00 / $4,000.00 for $4,000 rent', () => {
      component.maintenance = 250;
      component.hoaDues = 200;
      setRent(4000);
      fixture.detectChanges();
      const el: HTMLElement = fixture.nativeElement;
      const yearlyTotals = Array.from(el.querySelectorAll('.result-card .breakdown-table .total-row .line-amount'))
        .map(td => td.textContent?.trim());

      expect(yearlyTotals).toEqual(['$48,000.00', '$48,000.00']);
      expect(text('#ioMonthlyTotal')).toBe('$4,000.00');
      expect(text('#amortMonthlyTotal')).toBe('$4,000.00');
    });

    it('shows "Varies by price" in the % / $ box that was not typed in', async () => {
      await fixture.whenStable();
      const el: HTMLElement = fixture.nativeElement;
      const pct = el.querySelector<HTMLInputElement>('#realEstateTaxPct')!;
      const dollar = el.querySelector<HTMLInputElement>('#realEstateTaxDollar')!;

      expect(pct.value).toBe('1');
      expect(dollar.value).toBe('');
      expect(dollar.placeholder).toBe('Varies by price');

      typeInto(dollar, '5000');
      await fixture.whenStable();
      fixture.detectChanges();

      expect(component.realEstateTax).toEqual({ mode: 'dollar', value: 5000 });
      expect(dollar.value).toBe('5,000');
      expect(pct.value).toBe('');
      expect(pct.placeholder).toBe('Varies by price');
    });

    it('shows commas in the Loan & property dollar boxes', async () => {
      await fixture.whenStable();
      const el: HTMLElement = fixture.nativeElement;
      const box = (id: string) => el.querySelector<HTMLInputElement>(`#${id}`)!;

      typeInto(box('realEstateTaxDollar'), '12000');
      typeInto(box('homeOwnerInsDollar'), '2500');
      typeInto(box('maintenance'), '10000');
      typeInto(box('hoaDues'), '3600.5');
      typeInto(box('ownerUtilities'), '4800');
      typeInto(box('ownerOther'), '1200');

      expect(box('realEstateTaxDollar').value).toBe('12,000');
      expect(box('homeOwnerInsDollar').value).toBe('2,500');
      expect(box('maintenance').value).toBe('10,000');
      expect(box('hoaDues').value).toBe('3,600.5');
      expect(component.realEstateTax).toEqual({ mode: 'dollar', value: 12_000 });
      expect(component.homeOwnerIns).toEqual({ mode: 'dollar', value: 2500 });
      expect(component.maintenance).toBe(10_000);
      expect(component.hoaDues).toBe(3600.5);
      expect(box('ownerUtilities').value).toBe('4,800');
      expect(box('ownerOther').value).toBe('1,200');
      expect(component.ownerUtilities).toBe(4800);
      expect(component.ownerOther).toBe(1200);
    });

    it('shows "No maximum" and a warning when the pledge return is too high', async () => {
      setRent(4000);
      fixture.detectChanges();
      await fixture.whenStable();
      const el: HTMLElement = fixture.nativeElement;

      typeInto(el.querySelector<HTMLInputElement>('#pledgeReturn')!, '40');

      expect(text('#purchasePrice')).toBe('No maximum');
      expect(el.textContent).toContain('Use less than 36.25%');
    });

    it('warns about, then corrects, an interest rate below 1%', async () => {
      await fixture.whenStable();
      const el: HTMLElement = fixture.nativeElement;
      const rateInput = el.querySelector<HTMLInputElement>('#rate')!;

      typeInto(rateInput, '0.5');
      expect(el.querySelector('.field-error')?.textContent).toContain('at least 1%');

      rateInput.dispatchEvent(new Event('blur'));
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(component.rate).toBe(1);
      expect(el.querySelector('.field-error')).toBeNull();
    });
  });

  describe('purchase price calculator (price tab)', () => {
    // Enter a purchase price on the price tab.
    function setPrice(amount: number | null): void {
      component.homePrice = amount;
      component.recalculate();
    }

    beforeEach(() => {
      component.setMode('price');
    });

    it('starts on the rent calculator', () => {
      const fresh = TestBed.createComponent(RentVsPurchaseComponent).componentInstance;
      expect(fresh.mode).toBe('rent');
    });

    it('shows nothing until a price is entered', () => {
      setPrice(null);

      expect(component.hasInput).toBeFalse();
      expect(component.ioMonthlyCost).toBe(0);
      expect(component.amortMonthlyCost).toBe(0);
      expect(component.downPayment).toBe(0);
    });

    it('longhand: $800k at 6% is a $4,000.00 interest-only payment', () => {
      setPrice(800_000);

      expectWithin(component.monthlyInterestOnly, 800_000 * 0.06 / 12, 1e-9);
      expect(component.formatNumberWithCommas(component.monthlyInterestOnly)).toBe('$4,000.00');
    });

    it('uses the entered price for both financing options', () => {
      setPrice(500_000);

      expect(component.purchasePrice).toBe(500_000);
      expect(component.downPaymentPurchasePrice).toBe(500_000);
      expect(component.pledgeAmount).toBe(195_000);            // 39%
      expect(component.downPayment).toBe(100_000);             // 20%
      expect(component.mortgageAmountDownPayment).toBe(400_000); // 80%
    });

    it('100% financing: matches the longhand monthly cost', () => {
      component.taxBracket = 30;
      setPrice(500_000);

      // interest 30,000 + tax 5,000 + insurance 1,250 − tax savings 9,000 − pledge income 4,000
      expect(component.taxSavings).toBe(9000);
      expect(component.incomeFromPledge).toBe(4000);
      expect(component.ioMonthlyCost).toBeCloseTo(23_250 / 12, 6); // $1,937.50
    });

    it('80% financing: matches the longhand monthly cost', () => {
      component.taxBracket = 30;
      setPrice(500_000);

      // P&I on $400k + tax and insurance ÷ 12 − ($400k × 6% × 30%) ÷ 12
      const expected = monthlyPayment(400_000, 6) + 5000 / 12 + 1250 / 12 - 7200 / 12;
      expect(component.downPaymentTaxSavings).toBe(7200);
      expectWithin(component.monthlyPrincipalAndInterest, monthlyPayment(400_000, 6), 0.001);
      expectWithin(component.amortMonthlyCost, expected, 0.001);
      expectWithin(component.amortizedYearlyTotal, expected * 12, 0.001);
    });

    it('is the reverse of the rent calculator', () => {
      component.taxBracket = 30;
      component.maintenance = 250;
      component.hoaDues = 200;
      component.setMode('rent');
      setRent(4000);
      const [ioPrice, amortPrice] = [component.purchasePrice, component.downPaymentPurchasePrice];

      component.setMode('price');
      setPrice(ioPrice);
      expectWithin(component.ioMonthlyCost, 4000, 0.1);

      setPrice(amortPrice);
      expectWithin(component.amortMonthlyCost, 4000, 0.1);
    });

    it('caps tax savings at the $750k deductible mortgage limit', () => {
      component.taxBracket = 30;
      setPrice(1_000_000);

      expect(component.taxSavings).toBe(13_500);              // $750k × 6% × 30%
      expect(component.downPaymentTaxSavings).toBe(13_500);   // $800k loan, capped
      // 60,000 + 10,000 + 2,500 − 13,500 − 8,000
      expect(component.ioMonthlyCost).toBeCloseTo(51_000 / 12, 6);
    });

    it('includes $ costs, maintenance and HOA dues', () => {
      component.taxBracket = 15;
      component.realEstateTax = { mode: 'dollar', value: 7000 };
      component.homeOwnerIns = { mode: 'dollar', value: 1800 };
      component.maintenance = 5000 / 12;
      component.hoaDues = 350;
      setPrice(600_000);

      // 36,000 interest + 18,000 flat costs − 5,400 tax savings − 4,800 pledge income
      expect(component.ioMonthlyCost).toBeCloseTo(43_800 / 12, 6);
      const amortExpected = monthlyPayment(480_000, 6) + 18_000 / 12 - (480_000 * 0.06 * 0.15) / 12;
      expectWithin(component.amortMonthlyCost, amortExpected, 0.001);
    });

    it('adds utilities and other costs (per month) to the monthly cost', () => {
      setPrice(600_000);
      const before = [component.ioMonthlyCost, component.amortMonthlyCost];

      component.ownerUtilities = 300;
      component.ownerOther = 100;
      component.recalculate();

      // $4,800 a year = $400 a month, on both sides
      expect(component.ioMonthlyCost - before[0]).toBeCloseTo(400, 6);
      expect(component.amortMonthlyCost - before[1]).toBeCloseTo(400, 6);
    });

    it('can go negative when pledge income is more than the costs, with no warning', () => {
      component.taxBracket = 30;
      component.pledgeReturn = 40;
      setPrice(500_000);

      // 30,000 + 5,000 + 1,250 − 9,000 − 40,000
      expect(component.ioMonthlyCost).toBeCloseTo(-12_750 / 12, 6);
      expect(component.pledgeReturnTooHigh).toBeFalse();
    });

    it('recalculates when a loan & property input changes', () => {
      setPrice(500_000);
      const before = component.amortMonthlyCost;

      component.onCostInput(component.realEstateTax, 'percent', 2);
      expect(component.amortMonthlyCost).toBeGreaterThan(before);

      component.taxBracket = 0;
      component.recalculate(); // what the tax bracket dropdown's (ngModelChange) calls
      expect(component.taxSavings).toBe(0);
    });

    it('shares loan & property inputs with the rent calculator', () => {
      component.rate = 7;
      component.onCostInput(component.homeOwnerIns, 'dollar', 2000);
      setPrice(500_000);

      component.setMode('rent');

      expect(component.rate).toBe(7);
      expect(component.homeOwnerIns).toEqual({ mode: 'dollar', value: 2000 });
    });

    it('recalculates when switching tabs, keeping each tab\'s Step 1', () => {
      component.setMode('rent');
      setRent(4000);
      const rentModePrice = component.purchasePrice;

      component.setMode('price');
      setPrice(500_000);
      expect(component.purchasePrice).toBe(500_000);

      component.setMode('rent');
      expect(component.rentMonthlyPayment).toBe(4000);
      expect(component.purchasePrice).toBe(rentModePrice);

      component.setMode('price');
      expect(component.homePrice).toBe(500_000);
      expect(component.purchasePrice).toBe(500_000);
    });

    describe('page', () => {
      const text = (selector: string) =>
        (fixture.nativeElement as HTMLElement).querySelector(selector)?.textContent?.trim();

      function typeInto(input: HTMLInputElement, value: string): void {
        input.value = value;
        input.dispatchEvent(new Event('input'));
        fixture.detectChanges();
      }

      // Start each page test from the rent tab and switch by clicking, like a user.
      async function clickPriceTab(): Promise<HTMLElement> {
        component.setMode('rent');
        fixture.detectChanges();
        const el: HTMLElement = fixture.nativeElement;
        el.querySelector<HTMLButtonElement>('#priceTab')!.click();
        fixture.detectChanges();
        await fixture.whenStable();
        return el;
      }

      it('names each calculator on its button', () => {
        fixture.detectChanges();
        const label = (tab: string) => text(tab)?.replace(/\s+/g, ' ');
        expect(label('#rentTab')).toBe(
          'I am currently renting and would like to own ' +
            'Compare how much house I can buy for the same monthly cost ' +
            'with 100% financing vs 80% financing',
        );
        expect(label('#priceTab')).toBe(
          'I am currently in the market to purchase a home ' +
            'Show me why I should finance 100% of the purchase price ' +
            'and only pay the interest cost vs financing 80% of the purchase price and amortize ' +
            'the payment',
        );
      });

      it('swaps Step 1 to a purchase price field', async () => {
        const el = await clickPriceTab();

        expect(component.mode).toBe('price');
        expect(el.querySelector('#homePrice')).not.toBeNull();
        expect(el.querySelector('#rentBase')).toBeNull();
        expect(el.querySelector('#priceTab')!.getAttribute('aria-selected')).toBe('true');
        expect(el.querySelector('#rentTab')!.getAttribute('aria-selected')).toBe('false');
        expect(text('.results')).toContain('Enter a purchase price above');
      });

      it('shows the monthly cost of each option as the user types a price', async () => {
        component.taxBracket = 30;
        const el = await clickPriceTab();

        const price = el.querySelector<HTMLInputElement>('#homePrice')!;
        typeInto(price, '500000');

        expect(price.value).toBe('500,000');
        expect(component.homePrice).toBe(500_000);
        expect(text('#ioMonthlyCost')).toBe('$1,937.50');
        expect(text('#amortMonthlyCost')).toBe(component.formatSignedCurrency(component.amortMonthlyCost));
        expect(text('#purchasePrice')).toBeUndefined();
        expect(text('.results-heading')).toBe('Your monthly cost to own');
        expect(text('.breakdown summary')).toBe('How this is calculated (tap here)');
        expect(el.querySelectorAll('.match-badge').length).toBe(0);
      });

      it('shows a negative cost, not the "too high" warning, for a large pledge return', async () => {
        const el = await clickPriceTab();
        typeInto(el.querySelector<HTMLInputElement>('#homePrice')!, '500000');
        typeInto(el.querySelector<HTMLInputElement>('#pledgeReturn')!, '40');

        expect(text('#ioMonthlyCost')).toBe('−$1,062.50');
        expect(el.textContent).not.toContain('Use less than');
      });

      it('goes back to the rent calculator with its numbers intact', async () => {
        component.setMode('rent');
        setRent(4000);
        const el = await clickPriceTab();

        el.querySelector<HTMLButtonElement>('#rentTab')!.click();
        fixture.detectChanges();

        expect(el.querySelector('#rentBase')).not.toBeNull();
        expect(text('#purchasePrice')).toBe('$953,488');
        expect(text('#downPaymentPurchasePrice')).toBe('$862,427');
      });
    });
  });

  describe('red box for the next entry', () => {
    let page: ComponentFixture<RentVsPurchaseComponent>;

    // A fresh page, with every box still at its starting value.
    beforeEach(async () => {
      page = TestBed.createComponent(RentVsPurchaseComponent);
      page.detectChanges();
      await page.whenStable();
    });

    const redBoxes = () =>
      Array.from((page.nativeElement as HTMLElement).querySelectorAll('.is-next')).map(box => box.id);

    function box(id: string): HTMLInputElement {
      return (page.nativeElement as HTMLElement).querySelector(`#${id}`)!;
    }

    function type(id: string, text: string): void {
      box(id).value = text;
      box(id).dispatchEvent(new Event('input'));
      page.detectChanges();
    }

    function send(id: string, event: 'focusin' | 'focusout'): void {
      box(id).dispatchEvent(new FocusEvent(event, { bubbles: true }));
      page.detectChanges();
    }

    async function pick(tab: 'rentTab' | 'priceTab'): Promise<void> {
      box(tab).click();
      page.detectChanges();
      await page.whenStable(); // the new boxes' ngModels connect a moment later
    }

    // Loan & property, from the interest rate to the last box.
    function expectRedThroughLoanAndProperty(): void {
      expect(redBoxes()).toEqual(['rate']);
      type('rate', '6');
      expect(redBoxes()).toEqual(['taxBracket']);
      (page.nativeElement as HTMLElement).querySelector<HTMLSelectElement>('#taxBracket')!.selectedIndex = 6;
      box('taxBracket').dispatchEvent(new Event('change'));
      page.detectChanges();
      expect(redBoxes()).toEqual(['realEstateTaxPct', 'realEstateTaxDollar']);
      type('realEstateTaxDollar', '5000');
      expect(redBoxes()).toEqual(['homeOwnerInsPct', 'homeOwnerInsDollar']);
      type('homeOwnerInsPct', '0.25');
      const rest = ['maintenance', 'hoaDues', 'ownerUtilities', 'ownerOther', 'homeGrowthRate', 'pledgeReturn', 'pledgeGrowthReturn'];
      for (const id of rest) {
        expect(redBoxes()).toEqual([id]);
        type(id, '0');
      }
      expect(redBoxes()).toEqual([]);
    }

    it('goes through every box on the rent tab, then goes away', () => {
      for (const id of ['rentBase', 'rentUtilities', 'rentOther']) {
        expect(redBoxes()).toEqual([id]);
        type(id, id === 'rentBase' ? '3000' : '0');
      }
      expectRedThroughLoanAndProperty();
    });

    it('goes through every box on the price tab, then goes away', async () => {
      await pick('priceTab');
      expect(redBoxes()).toEqual(['homePrice']);
      type('homePrice', '500000');
      expectRedThroughLoanAndProperty();
    });

    describe('green once filled in', () => {
      const greenBoxes = () =>
        Array.from((page.nativeElement as HTMLElement).querySelectorAll('.is-filled')).map(box => box.id);

      it('starts with no green boxes, and turns each one green above zero', () => {
        expect(greenBoxes()).toEqual([]);
        const ids = [
          'rentBase', 'rentUtilities', 'rentOther', 'rate', 'realEstateTaxPct', 'homeOwnerInsDollar', 'maintenance',
          'hoaDues', 'ownerUtilities', 'ownerOther', 'homeGrowthRate', 'pledgeReturn', 'pledgeGrowthReturn',
        ];
        ids.forEach((id, i) => {
          type(id, '2');
          expect(greenBoxes()).toEqual(ids.slice(0, i + 1));
        });
      });

      it('turns the purchase price and tax bracket green', async () => {
        await pick('priceTab');
        type('homePrice', '500000');
        (page.nativeElement as HTMLElement).querySelector<HTMLSelectElement>('#taxBracket')!.selectedIndex = 6;
        box('taxBracket').dispatchEvent(new Event('change'));
        page.detectChanges();
        expect(greenBoxes()).toEqual(['homePrice', 'taxBracket']);
      });

      it('goes back when a box is set to 0, cleared or negative', () => {
        type('rentBase', '3000');
        type('rentBase', '0');
        expect(greenBoxes()).toEqual([]);
        type('rentBase', '3000');
        type('rentBase', '');
        expect(greenBoxes()).toEqual([]);
        type('homeGrowthRate', '-2');
        expect(greenBoxes()).toEqual([]);
      });

      it('is only on the % or $ box that holds the number', async () => {
        type('realEstateTaxPct', '1');
        expect(greenBoxes()).toEqual(['realEstateTaxPct']);
        type('realEstateTaxDollar', '5000');
        await page.whenStable();
        expect(greenBoxes()).toEqual(['realEstateTaxDollar']);
      });

      it('waits while an error message is showing', () => {
        type('rentBase', '3000');
        type('rate', '0.5');
        expect(greenBoxes()).toEqual(['rentBase']);
        type('rate', '6');
        type('pledgeReturn', '90');
        expect(page.componentInstance.pledgeReturnTooHigh).toBeTrue();
        expect(greenBoxes()).toEqual(['rentBase', 'rate']);
      });
    });

    it('comes back when a box is emptied', () => {
      type('rentBase', '3000');
      type('rentBase', '');
      expect(redBoxes()).toEqual(['rentBase']);
    });

    it('skips blank optional boxes when a later one is focused', () => {
      type('rentBase', '3000');
      send('rentUtilities', 'focusin');
      expect(redBoxes()).toEqual(['rentUtilities']);
      send('rentOther', 'focusin');
      expect(redBoxes()).toEqual(['rentOther']);
      type('rate', '6');
      send('homeOwnerInsDollar', 'focusin');
      expect(redBoxes()).toEqual(['homeOwnerInsPct', 'homeOwnerInsDollar']);
    });

    it('moves on once the tax bracket is opened, even if it stays on 0%', () => {
      type('rentBase', '3000');
      type('rate', '6');
      send('taxBracket', 'focusin');
      expect(redBoxes()).toEqual(['realEstateTaxPct', 'realEstateTaxDollar']);
    });

    it('goes away when the last box is left blank', () => {
      type('rentBase', '3000');
      type('rate', '6');
      send('pledgeGrowthReturn', 'focusin');
      expect(redBoxes()).toEqual(['pledgeGrowthReturn']);
      send('pledgeGrowthReturn', 'focusout');
      expect(redBoxes()).toEqual([]);
    });

    it('never skips the boxes the results need', () => {
      send('pledgeGrowthReturn', 'focusin');
      expect(redBoxes()).toEqual(['rentBase']);
      type('rentBase', '3000');
      expect(redBoxes()).toEqual(['rate']);
      type('rate', '6');
      expect(redBoxes()).toEqual(['pledgeGrowthReturn']);
    });

    it('keeps skipped boxes skipped after switching tabs', async () => {
      type('rentBase', '3000');
      type('rate', '6');
      send('hoaDues', 'focusin');
      await pick('priceTab');
      expect(redBoxes()).toEqual(['homePrice']);
      type('homePrice', '500000');
      expect(redBoxes()).toEqual(['hoaDues']);
    });
  });

  describe('very high rent (no $10M ceiling on the 80% price)', () => {
    const money = (v: number) => component.formatSignedCurrency(v);

    for (const rent of [60_000, 250_000]) {
      it(`finds the full 80% price and exact totals for $${rent}/mo rent`, () => {
        setRent(rent);

        expect(component.downPaymentPurchasePrice).toBeGreaterThan(10_000_000);
        expect(Number.isFinite(component.downPaymentPurchasePrice)).toBeTrue();
        expect(money(component.amortizedYearlyTotal)).toBe(money(rent * 12));
        expect(money(component.amortMonthlyCost)).toBe(money(rent));
        expect(money(component.ioMonthlyCost)).toBe(money(rent));
        expect(component.matchesRent(component.amortMonthlyCost)).toBeTrue();
      });
    }

    it('leaves everyday results unchanged', () => {
      setRent(4000);

      expect(component.downPaymentPurchasePrice).toBe(862_427);
    });
  });

  describe('fixed costs that use up the whole rent', () => {
    const text = (selector: string) =>
      (fixture.nativeElement as HTMLElement).querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim();

    it('flags property tax in $ that is more than the rent, and lists what adds up', () => {
      component.realEstateTax = { mode: 'dollar', value: 60_000 };
      component.maintenance = 250;
      setRent(4000);

      expect(component.fixedCostsExceedRent).toBeTrue();
      expect(component.showFixedCostsNotice).toBeTrue();
      expect(component.fixedCostsPerYear).toBe(63_000);
      expect(component.fixedCostItems).toEqual([
        { label: 'Property tax', amount: 60_000 },
        { label: 'Maintenance', amount: 3000 },
      ]);
    });

    it('flags utilities and other costs that use up the rent, and lists them', () => {
      component.ownerUtilities = 3300;
      component.ownerOther = 700;
      setRent(4000);

      expect(component.fixedCostsExceedRent).toBeTrue();
      expect(component.fixedCostsPerYear).toBe(48_000);
      expect(component.fixedCostItems).toEqual([
        { label: 'Utilities', amount: 39_600 },
        { label: 'Other costs', amount: 8400 },
      ]);
    });

    it('flags fixed costs exactly equal to the rent', () => {
      component.hoaDues = 4000;
      setRent(4000);

      expect(component.showFixedCostsNotice).toBeTrue();
    });

    it('does not flag fixed costs just under the rent, and finds a price', () => {
      component.hoaDues = 3999.99;
      setRent(4000);

      expect(component.showFixedCostsNotice).toBeFalse();
      expect(component.purchasePrice).toBeGreaterThan(0);
      expect(component.downPaymentPurchasePriceExact).toBeGreaterThan(0);
    });

    it('does not flag anything before rent is entered', () => {
      component.hoaDues = 800;
      setRent(0);

      expect(component.showFixedCostsNotice).toBeFalse();
    });

    it('never shows the notice on the price tab', () => {
      component.realEstateTax = { mode: 'dollar', value: 60_000 };
      setRent(4000);
      component.setMode('price');
      component.homePrice = 500_000;
      component.recalculate();

      expect(component.showFixedCostsNotice).toBeFalse();
    });

    it('shows one notice in place of the results, then brings them back once fixed', () => {
      component.realEstateTax = { mode: 'dollar', value: 60_000 };
      component.maintenance = 250;
      setRent(4000);
      fixture.detectChanges();
      const el: HTMLElement = fixture.nativeElement;

      expect(text('#fixedCostsNotice')).toBe(
        "No price fits this rent. Costs that don't depend on the price already add up to $63,000/yr " +
        '($5,250.00/mo). Your cost to rent is $4,000.00/mo, so nothing is left for a loan. ' +
        'Yearly costs: Property tax $60,000 · Maintenance $3,000. ' +
        'Lower these in Loan & property to see a price.'
      );
      expect(el.querySelector('.result-price')).toBeNull();
      expect(el.querySelector('.breakdown')).toBeNull();

      component.onCostInput(component.realEstateTax, 'percent', 1);
      fixture.detectChanges();

      expect(el.querySelector('#fixedCostsNotice')).toBeNull();
      expect(el.querySelectorAll('.result-price').length).toBe(2);
    });
  });

  describe('30 years from now (look-ahead)', () => {
    function usePrice(price: number): void {
      component.setMode('price');
      component.homePrice = price;
      component.recalculate();
    }

    it('leaves "left invested to grow" empty by default, so the investments stay flat', () => {
      expect(component.pledgeGrowthReturn).toBeNull();
      noMonthlySavings();
      usePrice(500_000);
      expect(component.monthlyPledgeAddition).toBe(0);

      expect(component.hasGrowthReturn).toBeFalse();
      expect(component.showLookAhead).toBeTrue();
      expect(component.lookAheadRows.length).toBe(31);
      component.lookAheadRows.forEach(row => expect(row.investments).toBeCloseTo(100_000, 6));
    });

    it('compounds 20% of the price monthly at the growth return ÷ 12', () => {
      component.pledgeGrowthReturn = 3;
      noMonthlySavings();
      usePrice(500_000);
      const rows = component.lookAheadRows;
      expect(component.monthlyPledgeAddition).toBe(0);

      expect(rows[0].investments).toBeCloseTo(100_000, 6);
      expect(rows[10].investments).toBeCloseTo(134_935.35, 2); // 100,000 × (1 + 0.03/12)^120
      expect(rows[30].investments).toBeCloseTo(245_684.22, 2); // 100,000 × (1 + 0.03/12)^360
      const yearly = Math.pow(1 + 0.03 / 12, 12) - 1;           // ≈ 3.042% a year
      for (let i = 1; i < rows.length; i++) {
        expect(rows[i].investmentGrowth).toBeCloseTo(rows[i - 1].investments * yearly, 6);
      }
    });

    it('compounds the way the mortgage charges interest: 5% earns 5% ÷ 12 a month', () => {
      component.pledgeGrowthReturn = 5;
      noMonthlySavings();
      usePrice(500_000);
      const [today, year1] = component.lookAheadRows;

      expect(year1.investments / today.investments).toBeCloseTo(Math.pow(1 + 0.05 / 12, 12), 12);
      expect(year1.investments / today.investments - 1).toBeCloseTo(0.051162, 6); // more than 5%
    });

    it("starts from 20% of the 100% scenario's solved price in rent mode", () => {
      setRent(4000);
      const [today] = component.lookAheadRows;

      expect(today.investments).toBeCloseTo(component.purchasePriceExact * 0.2, 6);
    });

    it('raising the return paid toward the monthly cost raises the starting investments (rent mode)', () => {
      setRent(4000);
      const before = component.lookAheadRows[0].investments;

      component.pledgeReturn = 5;
      component.recalculate();

      expect(component.lookAheadRows[0].investments).toBeGreaterThan(before);
    });

    it('never changes the prices, monthly costs or breakdowns', () => {
      setRent(4000);
      const rentMode = () => [component.purchasePrice, component.downPaymentPurchasePrice,
        component.interestOnlyBreakdown, component.amortizedBreakdown];
      const rentBefore = rentMode();
      component.pledgeGrowthReturn = 7;
      component.recalculate();
      expect(rentMode()).toEqual(rentBefore);

      component.pledgeGrowthReturn = null;
      usePrice(500_000);
      const priceBefore = [component.ioMonthlyCost, component.amortMonthlyCost];
      component.pledgeGrowthReturn = 7;
      component.recalculate();
      expect([component.ioMonthlyCost, component.amortMonthlyCost]).toEqual(priceBefore);
    });

    it('adds both slices into the total return', () => {
      expect(component.totalPledgeReturn).toBe(4);
      component.pledgeGrowthReturn = 3;
      expect(component.totalPledgeReturn).toBe(7);
    });

    it('is hidden before any input and when the pledge return is too high', () => {
      expect(component.showLookAhead).toBeFalse();
      setRent(4000);
      expect(component.showLookAhead).toBeTrue();

      component.pledgeReturn = 40;
      component.recalculate();
      expect(component.showLookAhead).toBeFalse();
    });

    it('uses clean y-axis steps that reach past the largest value', () => {
      component.pledgeGrowthReturn = 3;
      usePrice(500_000);
      const max = Math.max(...component.lookAheadRows.map(r => r.investments));

      expect(component.lookAheadBars.length).toBe(31);
      expect(component.lookAheadTicks[0]).toBe(0);
      expect(component.lookAheadTop).toBeGreaterThanOrEqual(max);
      expect(component.lookAheadTicks[component.lookAheadTicks.length - 1]).toBe(component.lookAheadTop);
      component.lookAheadBars.forEach(bar => {
        expect(bar.investmentsHeight).toBeLessThanOrEqual(100);
      });
    });

    // The card is behind the thirtyYearCards feature flag, off on the page. These
    // tests turn it on, so its code stays tested for when the flag comes back.
    describe('page (thirtyYearCards flag on)', () => {
      const el = () => fixture.nativeElement as HTMLElement;
      const text = (selector: string) => el().querySelector(selector)?.textContent?.trim();

      beforeEach(() => {
        component.features.thirtyYearCards = true;
      });

      function typeInto(input: HTMLInputElement, value: string): void {
        input.value = value;
        input.dispatchEvent(new Event('input'));
        fixture.detectChanges();
      }

      it('is not shown until there is input', () => {
        expect(el().querySelector('.look-ahead')).toBeNull();
      });

      it('shows only the 100% pledged investments, with no 80% comparison', () => {
        setRent(4000);
        fixture.detectChanges();

        expect(el().querySelector('#homeEquityYear30')?.closest('.look-ahead')).toBeFalsy();
        expect(text('.look-ahead')).not.toContain('equity');
      });

      it('charts today plus all 30 years; its Pledged investments by year table is in Net worth', () => {
        setRent(4000);
        fixture.detectChanges();

        expect(el().querySelectorAll('.la-bar').length).toBe(31);
        expect(text('#lookAheadHeading')).toBe('30 years from now');
        expect(el().querySelector('.look-ahead .look-ahead-table')).toBeNull();
        expect(el().querySelector('.look-ahead .link-button')).toBeNull();
      });

      it('labels the x-axis every 5 years', () => {
        setRent(4000);
        fixture.detectChanges();
        const labels = Array.from(el().querySelectorAll('.look-ahead .la-x-axis span'))
          .map(span => span.textContent?.trim()).filter(label => label);

        expect(el().querySelectorAll('.look-ahead .la-x-axis span').length).toBe(31);
        expect(labels).toEqual(['0', '5', '10', '15', '20', '25', '30']);
      });

      it('shows a prompt until a growth return is entered, then the year-30 value', async () => {
        await fixture.whenStable();
        setRent(4000);
        fixture.detectChanges();

        expect(text('#growthPrompt')).toContain('Left invested to grow');
        expect(el().querySelectorAll('.la-bar').length).toBe(31);

        typeInto(el().querySelector<HTMLInputElement>('#pledgeGrowthReturn')!, '3');

        expect(el().querySelector('#growthPrompt')).toBeNull();
        expect(text('#investmentsYear30'))
          .toBe(component.formatWholeDollars(component.purchasePriceExact * 0.2 * Math.pow(1 + 0.03 / 12, 360)));
        expect(text('#pledgeTotal')).toContain('Total: 7% a year');
        expect(text('#pledgeTotal')).toContain('counts toward Net worth below');

        typeInto(el().querySelector<HTMLInputElement>('#pledgeGrowthReturn')!, '');
        expect(el().querySelector('#growthPrompt')).not.toBeNull();
      });

      it('shows a tooltip for the year under the pointer or keyboard focus', () => {
        setRent(4000);
        fixture.detectChanges();
        const years = el().querySelectorAll<HTMLElement>('.la-year');

        years[30].dispatchEvent(new Event('mouseenter'));
        fixture.detectChanges();
        expect(text('.la-tooltip-title')).toBe('Year 30');
        expect(el().querySelector('.la-tooltip')!.classList).toContain('align-end');

        years[30].dispatchEvent(new Event('mouseleave'));
        years[15].dispatchEvent(new Event('mouseenter'));
        fixture.detectChanges();
        expect(el().querySelector('.la-tooltip')!.classList).not.toContain('align-start');
        expect(el().querySelector('.la-tooltip')!.classList).not.toContain('align-end');

        years[15].dispatchEvent(new Event('mouseleave'));
        years[0].dispatchEvent(new Event('focus'));
        fixture.detectChanges();
        expect(text('.la-tooltip-title')).toBe('Today');
        expect(el().querySelector('.la-tooltip')!.classList).toContain('align-start');
      });

      it('is hidden along with the results when fixed costs use up the rent', () => {
        component.maintenance = 5000;
        setRent(4000);
        fixture.detectChanges();

        expect(el().querySelector('#fixedCostsNotice')).not.toBeNull();
        expect(el().querySelector('.look-ahead')).toBeNull();
      });
    });
  });

  describe('30 years from now, 80% side (amortization and equity)', () => {
    function usePrice(price: number): void {
      component.setMode('price');
      component.homePrice = price;
      component.recalculate();
    }

    it('matches an external amortization calculator: $800,000 at 6% for 30 years', () => {
      // $1,000,000 price → $800,000 loan. Figures from calculator.net's annual schedule.
      usePrice(1_000_000);
      const rows = component.amortizationRows;

      expect(rows.length).toBe(31);
      expect(rows[0].balance).toBeCloseTo(800_000, 6);
      expect(rows[1].interest).toBeCloseTo(47_732.76, 2);
      expect(rows[1].principal).toBeCloseTo(9_824.09, 2);
      expect(rows[1].balance).toBeCloseTo(790_175.91, 2);
      expect(rows[2].interest).toBeCloseTo(47_126.83, 2);
      expect(rows[10].interest).toBeCloseTo(40_721.31, 2);
      expect(rows[10].principal).toBeCloseTo(16_835.54, 2);
      expect(rows[10].balance).toBeCloseTo(669_485.80, 2);
      expect(rows[30].balance).toBe(0);
    });

    it('equity = down payment + principal paid, and builds every year', () => {
      usePrice(1_000_000);
      const rows = component.amortizationRows;

      expect(rows[0].equity).toBeCloseTo(200_000, 6);
      expect(rows[10].equity).toBeCloseTo(200_000 + 800_000 - 669_485.80, 2);
      expect(component.equityEnd!.equity).toBeCloseTo(1_000_000, 6);
      for (let i = 1; i < rows.length; i++) {
        expect(rows[i].equity).toBeGreaterThan(rows[i - 1].equity);
        expect(rows[i].principalPaid).toBeCloseTo(800_000 - rows[i].balance, 6);
      }
      expect(rows[30].equity).toBeCloseTo(1_000_000, 6);
    });

    it('each year: interest + principal = 12 payments, and the balance falls by the principal', () => {
      usePrice(750_000);
      const rows = component.amortizationRows;
      const payment = monthlyPayment(600_000, 6);

      for (let i = 1; i < rows.length; i++) {
        expect(rows[i].interest + rows[i].principal).toBeCloseTo(payment * 12, 6);
        expect(rows[i - 1].balance - rows[i].balance).toBeCloseTo(rows[i].principal, 4);
      }
    });

    it('adds up 30 years of interest and principal: 360 payments, the whole loan repaid', () => {
      usePrice(1_000_000);
      const allPayments = monthlyPayment(800_000, 6) * 360;

      expect(component.totalInterest).toBeCloseTo(allPayments - 800_000, 4);
      expect(component.scheduleTotals.interest).toBeCloseTo(component.totalInterest, 6);
      expect(component.scheduleTotals.principal).toBeCloseTo(800_000, 4);
      expect(component.equityEnd!.principalPaid).toBeCloseTo(800_000, 6);
    });

    it("uses the 80% scenario's unrounded price in rent mode", () => {
      setRent(4000);

      expect(component.amortizationRows[0].balance).toBeCloseTo(component.downPaymentPurchasePriceExact * 0.8, 6);
      expect(component.equityStart!.equity).toBeCloseTo(component.downPaymentPurchasePriceExact * 0.2, 6);
    });

    it('rebuilds when the rate changes', () => {
      usePrice(1_000_000);
      const before = component.amortizationRows[10].equity;

      component.rate = 7;
      component.recalculate();

      expect(component.amortizationRows[10].equity).toBeLessThan(before);
      expect(component.amortizationRows[1].interest).toBeGreaterThan(47_732.76);
    });

    it('never changes the prices, monthly costs or breakdowns', () => {
      setRent(4000);
      const before = [component.purchasePrice, component.downPaymentPurchasePrice,
        component.interestOnlyBreakdown, component.amortizedBreakdown];
      component.homeGrowthRate = 3;
      component.recalculate();
      expect([component.purchasePrice, component.downPaymentPurchasePrice,
        component.interestOnlyBreakdown, component.amortizedBreakdown]).toEqual(before);
    });

    it('shows even when the 100% side has no maximum', () => {
      setRent(4000);
      component.pledgeReturn = 40;
      component.recalculate();

      expect(component.showLookAhead).toBeFalse();
      expect(component.showEquity).toBeTrue();
      expect(component.showLookAheadRow).toBeTrue();
    });

    it('stacks the bars to the equity on clean y-axis steps', () => {
      usePrice(1_000_000);
      const top = component.equityTop;

      expect(component.equityTicks[0]).toBe(0);
      expect(component.equityTicks[component.equityTicks.length - 1]).toBe(top);
      expect(top).toBeGreaterThanOrEqual(component.equityEnd!.equity);
      expect(component.equityBars.length).toBe(31);
      component.equityBars.forEach(bar => {
        const row = component.amortizationRows[bar.year];
        expect(bar.downPaymentHeight + bar.principalHeight).toBeCloseTo((row.equity / top) * 100, 6);
      });
    });

    // Behind the thirtyYearCards feature flag, like the 100% card above.
    describe('page (thirtyYearCards flag on)', () => {
      const el = () => fixture.nativeElement as HTMLElement;
      const text = (selector: string) => el().querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim();

      beforeEach(() => {
        component.features.thirtyYearCards = true;
      });

      it('is not shown until there is input', () => {
        expect(el().querySelector('.equity')).toBeNull();
        expect(el().querySelector('.future-row')).toBeNull();
      });

      it('sits beside the 100% card, under the 80% column', () => {
        usePrice(1_000_000);
        fixture.detectChanges();
        const cards = el().querySelector('.future-row')!.querySelectorAll(':scope > .future-card');

        expect(cards.length).toBe(2);
        expect(cards[0].classList).toContain('look-ahead');
        expect(cards[1].classList).toContain('equity');
      });

      it('shows the year-30 equity, how it adds up, and the 30-year totals', () => {
        usePrice(1_000_000);
        fixture.detectChanges();

        expect(text('#equityHeading')).toBe('30 years from now');
        expect(text('#homeEquityYear30')).toBe('$1,000,000');
        expect(text('#homeEquityParts')).toBe('= $200,000 down payment + $800,000 principal paid');
        expect(text('#principalPaid30')).toBe('$800,000');
        expect(text('#loanBalance30')).toBe('$0');
        expect(text('#interestPaid30')).toBe(component.formatWholeDollars(component.totalInterest));
        expect(el().querySelectorAll('.equity .la-stack').length).toBe(31);
      });

      it('has no schedule table of its own: the Amortization schedule is in Net worth', () => {
        usePrice(1_000_000);
        fixture.detectChanges();

        expect(el().querySelector('.equity .schedule-table')).toBeNull();
        expect(el().querySelectorAll('.schedule-table').length).toBe(1);
        expect(el().querySelector('.equity .link-button')).toBeNull();
      });

      it('sits above the Net worth row when the flag is on', () => {
        usePrice(1_000_000);
        fixture.detectChanges();
        const rows = el().querySelectorAll('.future-row');

        expect(rows.length).toBe(2);
        expect(rows[0].querySelector('.equity')).not.toBeNull();
        expect(rows[1].id).toBe('netWorthRow');
      });

      it('never says "10 years" anywhere on the page', () => {
        usePrice(1_000_000);
        fixture.detectChanges();

        expect(el().textContent).not.toMatch(/10 years/i);
      });

      it('keeps the left slot when the 100% side has no maximum', () => {
        setRent(4000);
        component.pledgeReturn = 40;
        component.recalculate();
        fixture.detectChanges();

        expect(el().querySelector('.look-ahead')).toBeNull();
        expect(el().querySelector('#lookAheadUnavailable')).not.toBeNull();
        expect(el().querySelector('.equity')).not.toBeNull();
      });

      it('shows a tooltip for the year under the pointer or keyboard focus', () => {
        usePrice(1_000_000);
        fixture.detectChanges();
        const years = el().querySelectorAll<HTMLElement>('.equity .la-year');

        years[10].dispatchEvent(new Event('mouseenter'));
        fixture.detectChanges();
        expect(text('.equity .la-tooltip-title')).toBe('Year 10');
        expect(text('.equity .la-tooltip')).toContain('$669,486 loan balance');

        years[10].dispatchEvent(new Event('mouseleave'));
        years[30].dispatchEvent(new Event('mouseenter'));
        fixture.detectChanges();
        expect(text('.equity .la-tooltip')).toContain('$0 loan balance');

        years[30].dispatchEvent(new Event('mouseleave'));
        years[0].dispatchEvent(new Event('focus'));
        fixture.detectChanges();
        expect(text('.equity .la-tooltip-title')).toBe('Today');
      });

      it('is hidden along with the results when fixed costs use up the rent', () => {
        component.maintenance = 5000;
        setRent(4000);
        fixture.detectChanges();

        expect(el().querySelector('.equity')).toBeNull();
      });
    });
  });
  describe('monthly savings invested (price tab)', () => {
    function usePrice(price: number): void {
      component.setMode('price');
      component.homePrice = price;
      component.recalculate();
    }
    const cents = (v: number) => Math.round(v * 100) / 100;

    // $500,000 at 6%, 1% tax, 0.25% insurance, 30% bracket, 4% pledge return:
    //   100%: (30,000 + 6,250 − 9,000 tax savings − 4,000 pledge income) ÷ 12 = $1,937.50
    //   80%:  P&I on $400,000 + (6,250 − 7,200 tax savings) ÷ 12
    function expected500k(): number {
      const io = (30_000 + 6_250 - 9_000 - 4_000) / 12;
      const amort = monthlyPayment(400_000, 6) + (6_250 - 400_000 * 0.06 * 0.3) / 12;
      return Math.round((cents(amort) - cents(io)) * 100) / 100;
    }

    it('never shows "-$0" for a value that rounds to zero', () => {
      expect(component.formatWholeDollars(-0.0000001)).toBe('$0');
      expect(component.formatWholeDollars(-0.4)).toBe('$0');
      expect(component.formatWholeDollars(-0.6)).toBe('-$1');
      expect(component.formatWholeDollars(0.4)).toBe('$0');
    });

    it('longhand: $500,000 adds $381.54 a month, the difference of the two monthly costs', () => {
      usePrice(500_000);

      expect(component.ioMonthlyCost).toBeCloseTo(1937.5, 6);
      expect(component.monthlyPledgeAddition).toBe(expected500k());
      expect(component.monthlyPledgeAddition).toBe(381.54);
      expect(component.monthlyPledgeAddition)
        .toBeCloseTo(cents(component.amortMonthlyCost) - cents(component.ioMonthlyCost), 9);
    });

    it('with no growth return, the additions just add up: 12 × $381.54 a year', () => {
      usePrice(500_000);
      const rows = component.lookAheadRows;

      expect(rows[0].added).toBe(0);
      expect(rows[0].investments).toBeCloseTo(100_000, 6);
      for (let year = 1; year <= 30; year++) {
        expect(rows[year].added).toBeCloseTo(12 * 381.54, 6);
        expect(rows[year].investmentGrowth).toBeCloseTo(0, 6);
        expect(rows[year].investments).toBeCloseTo(100_000 + 381.54 * 12 * year, 6);
      }
      expect(rows[30].investments).toBeCloseTo(237_354.40, 2); // 100,000 + 381.54 × 360
    });

    it('grows the additions monthly at the growth return ÷ 12, like the starting 20%', () => {
      component.pledgeGrowthReturn = 3;
      usePrice(500_000);
      const rows = component.lookAheadRows;
      const d = 381.54;
      const r = 0.03 / 12;
      const futureValue = (months: number) => d * (Math.pow(1 + r, months) - 1) / r;

      expect(rows[10].investments).toBeCloseTo(100_000 * (1 + r) ** 120 + futureValue(120), 6);
      expect(rows[30].investments).toBeCloseTo(100_000 * (1 + r) ** 360 + futureValue(360), 6);
    });

    it('longhand: $1,000,000 at 5% with 5% growth (0% bracket, no pledge income) ends at $1,000,003', () => {
      component.rate = 5;
      component.taxBracket = 0;
      component.pledgeReturn = null;
      component.pledgeGrowthReturn = 5;
      usePrice(1_000_000);
      // 100%: (50,000 + 12,500) ÷ 12 = $5,208.33; 80%: P&I on $800,000 at 5% + $1,041.67 = $5,336.24
      const r = 0.05 / 12;
      const investments = 200_000 * (1 + r) ** 360 + 127.91 * ((1 + r) ** 360 - 1) / r;

      expect(component.monthlyPledgeAddition).toBe(127.91);
      expect(component.lookAheadRows[30].investments).toBeCloseTo(investments, 6);
      // Home and loan cancel on the 100% side; $3 over the 80% side's $1,000,000 is
      // the $127.91 being rounded to the cent.
      expect(component.ioNetWorth).toBe(1_000_003);
      expect(component.amortNetWorth).toBe(1_000_000);
    });

    it('each year adds up: last year + added + growth = this year', () => {
      component.pledgeGrowthReturn = 4.5;
      usePrice(750_000);

      const rows = component.lookAheadRows;
      expect(component.monthlyPledgeAddition).toBeGreaterThan(0);
      for (let year = 1; year <= 30; year++) {
        expect(rows[year - 1].investments + rows[year].added + rows[year].investmentGrowth)
          .toBeCloseTo(rows[year].investments, 6);
      }
    });

    it('feeds the Net worth Pledged investments line, and says so', () => {
      component.pledgeGrowthReturn = 3;
      usePrice(500_000);
      const line = component.ioNetWorthLines.find(l => l.label === 'Pledged investments')!;

      expect(line.amount).toBe(Math.round(component.lookAheadRows[30].investments));
      expect(line.detail).toBe('20% of price growing at 3% per year + $381.54/mo added');
      expect(component.ioNetWorth)
        .toBe(500_000 + line.amount + Math.round(component.taxSavingsRows[29].extraInvestments) - 500_000);
    });

    it('adds nothing when 100% costs more per month', () => {
      noMonthlySavings();
      usePrice(500_000);

      expect(component.ioMonthlyCost).toBeGreaterThan(component.amortMonthlyCost);
      expect(component.monthlyPledgeAddition).toBe(0);
      component.lookAheadRows.forEach(row => expect(row.added).toBe(0));
      expect(component.ioNetWorthLines[1].detail).toBe('20% of price growing at 0% per year');
    });

    it('adds nothing on the rent tab, where both monthly costs equal the rent', () => {
      setRent(4000);

      expect(component.monthlyPledgeAddition).toBe(0);
      component.lookAheadRows.forEach(row => expect(row.added).toBe(0));
    });

    it('goes back to $0 when switching from the price tab to the rent tab', () => {
      usePrice(500_000);
      expect(component.monthlyPledgeAddition).toBe(381.54);

      component.setMode('rent');
      setRent(4000);
      expect(component.monthlyPledgeAddition).toBe(0);
    });

    describe('page', () => {
      const el = () => fixture.nativeElement as HTMLElement;
      const text = (selector: string) => el().querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim();
      const headings = () => Array.from(el().querySelectorAll('#eachYearTable th'), th => th.textContent?.trim());
      const cells = (year: number) =>
        Array.from(el().querySelectorAll('#eachYearTable tbody tr')[year].querySelectorAll('td'), td => td.textContent?.trim());

      it('adds an Added column to the Pledged investments by year table, with each year\'s total', () => {
        usePrice(500_000);
        fixture.detectChanges();

        expect(headings()).toEqual(['Year', 'Pledged investments', 'Added ($381.54/mo)', 'Growth']);
        expect(text('#addedHeading .th-sub')).toBe('($381.54/mo)'); // on its own line, so the table fits
        expect(cells(0)).toEqual(['Today', '$100,000', '—', '—']);
        expect(cells(1)).toEqual(['1', '$104,578', '$4,578', '$0']);
        expect(cells(30)[2]).toBe('$4,578');
        expect(el().querySelector('#eachYearTable')!.closest('.table-scroll')).not.toBeNull();
      });

      it('shows a $0 Added column when 100% costs more per month', () => {
        noMonthlySavings();
        usePrice(500_000);
        fixture.detectChanges();

        expect(headings()).toEqual(['Year', 'Pledged investments', 'Added ($0.00/mo)', 'Growth']);
        expect(cells(1)[2]).toBe('$0');
        expect(cells(30)[2]).toBe('$0');
      });

      it('has no Added column on the rent tab', () => {
        setRent(4000);
        fixture.detectChanges();

        expect(headings()).toEqual(['Year', 'Pledged investments', 'Growth']);
        expect(el().querySelector('#addedHeading')).toBeNull();
      });

      it('shows "Monthly cost savings invested" on both cards: the savings on 100%, $0.00 on 80%', () => {
        usePrice(500_000);
        fixture.detectChanges();
        const labels = (card: number) => Array.from(
          el().querySelectorAll('.result-card')[card].querySelectorAll('.stat-list dt'), dt => dt.textContent!.trim());

        expect(labels(0).length).toBe(7);
        expect(labels(1).length).toBe(7);
        expect(labels(0)[6]).toBe('Monthly cost savings invested');
        expect(labels(1)[6]).toBe('Monthly cost savings invested');
        expect(text('#ioSavingsInvested')).toBe('$381.54');
        expect(text('#amortSavingsInvested')).toBe('$0.00');
      });

      it('shows $0.00 on both cards when 100% costs more per month', () => {
        noMonthlySavings();
        usePrice(500_000);
        fixture.detectChanges();

        expect(text('#ioSavingsInvested')).toBe('$0.00');
        expect(text('#amortSavingsInvested')).toBe('$0.00');
      });

      it('has no savings row on the rent tab', () => {
        setRent(4000);
        fixture.detectChanges();

        expect(el().querySelector('#ioSavingsInvested')).toBeNull();
        expect(el().querySelector('#amortSavingsInvested')).toBeNull();
      });

      it('says "+ $381.54/mo added" on the Net worth Pledged investments line', () => {
        usePrice(500_000);
        fixture.detectChanges();

        expect(el().querySelector('#netWorthRow .net-worth')!.textContent).toContain('20% of price growing at 0% per year + $381.54/mo added');
      });
    });
  });

  describe('tax savings year by year', () => {
    function usePrice(price: number): void {
      component.setMode('price');
      component.homePrice = price;
      component.recalculate();
    }

    // The 80% loan paid month by month, recomputed here: tax savings each month at a
    // 6% rate and 30% bracket, on up to $750,000 of the balance.
    function monthlyTaxSavings(loan: number): number[] {
      const payment = monthlyPayment(loan, 6);
      const savings: number[] = [];
      for (let balance = loan; savings.length < 360; balance -= payment - balance * 0.005) {
        savings.push(Math.min(balance, 750_000) * 0.005 * 0.3);
      }
      return savings;
    }
    const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
    // Each amount goes in at the end of its month and grows from then on.
    const futureValue = (amounts: number[], yearlyRate: number) =>
      sum(amounts.map((amount, i) => amount * (1 + yearlyRate / 12) ** (359 - i)));

    it('longhand: $3,900 a month to rent, 6% growth, matches a separate calculation', () => {
      component.pledgeReturn = null;
      component.pledgeGrowthReturn = 6;
      component.ownerUtilities = 200;
      component.ownerOther = 100;
      component.rentUtilities = 200;
      component.rentOther = 100;
      setRent(3600);
      const savings = monthlyTaxSavings(component.downPaymentPurchasePriceExact * 0.8);
      const extra = futureValue(savings.map(s => savings[0] - s), 0.06);

      // 100%: $750,000 × 6% × 30% = $13,500, every year
      component.taxSavingsRows.forEach(row => expect(row.interestOnly).toBeCloseTo(13_500, 6));
      expect(component.taxSavingsTotals.interestOnly).toBeCloseTo(405_000, 4);
      expect(component.taxSavingsTotals.amortizing).toBeCloseTo(sum(savings), 4);
      expectWithin(component.taxSavingsTotals.amortizing, 215_788.41, 0.01);
      expectWithin(component.taxSavingsTotals.extraInvested, 119_523.41, 0.01);
      expect(component.taxSavingsRows[29].extraInvestments).toBeCloseTo(extra, 4);
      expect(component.ioNetWorthLines.map(line => line.amount)).toEqual([782_069, 942_014, 213_788, -782_069]);
      expect(component.ioNetWorth).toBe(1_155_802);
      expect(component.amortNetWorth).toBe(776_185);
    });

    it('80% tax savings are the interest paid × the bracket, and shrink every year', () => {
      usePrice(500_000);
      const rows = component.taxSavingsRows;

      expect(rows.length).toBe(30);
      rows.forEach((row, i) => {
        expect(row.amortizing).toBeCloseTo(component.amortizationRows[i + 1].interest * 0.3, 6);
        if (i > 0) expect(row.amortizing).toBeLessThan(rows[i - 1].amortizing);
      });
    });

    it('keeps the full 80% tax break until the balance drops below $750,000', () => {
      usePrice(1_250_000); // $1,000,000 loan
      const rows = component.taxSavingsRows;
      const firstYearBelow = component.amortizationRows.findIndex(row => row.balance < 750_000);

      expect(firstYearBelow).toBeGreaterThan(1);
      for (const row of rows.slice(0, firstYearBelow - 1)) {
        expect(row.amortizing).toBeCloseTo(13_500, 6);
        expect(row.extraInvested).toBeCloseTo(0, 6);
      }
      expect(rows[firstYearBelow].amortizing).toBeLessThan(13_500);
      expect(rows[firstYearBelow].extraInvested).toBeGreaterThan(0);
    });

    it('price tab: adds only what goes beyond the first-year savings already invested', () => {
      component.pledgeGrowthReturn = 3;
      usePrice(500_000);
      const savings = monthlyTaxSavings(400_000);

      expect(component.monthlyPledgeAddition).toBe(381.54);
      expect(component.taxSavingsRows[29].extraInvestments)
        .toBeCloseTo(futureValue(savings.map(s => savings[0] - s), 0.03), 4);
    });

    it('price tab: when 100% starts out costing more, waits until the lost tax break outgrows the gap', () => {
      component.pledgeReturn = null;
      component.pledgeGrowthReturn = 3;
      component.rate = 6;
      component.taxBracket = 10;
      usePrice(500_000);
      const gap = Math.round(component.amortMonthlyCost * 100) / 100 - Math.round(component.ioMonthlyCost * 100) / 100;
      const savings = monthlyTaxSavings(400_000).map(s => s / 3); // 10% bracket

      expect(gap).toBeLessThan(0);
      expect(component.monthlyPledgeAddition).toBe(0);
      expect(component.taxSavingsRows[0].extraInvested).toBe(0);
      expect(component.taxSavingsRows[29].extraInvestments).toBeGreaterThan(0);
      expect(component.taxSavingsRows[29].extraInvestments)
        .toBeCloseTo(futureValue(savings.map(s => Math.max(gap + savings[0] - s, 0)), 0.03), 4);
    });

    it('never changes the prices or monthly costs, which use first-year tax savings', () => {
      setRent(4000);

      expect(component.ioMonthlyCost).toBeCloseTo(4000, 6);
      expect(component.amortMonthlyCost).toBeCloseTo(4000, 6);
      expect(component.downPaymentTaxSavings).toBe(Math.round(component.mortgageAmountDownPayment * 0.06 * 0.3));
    });

    it('explains "Extra invested" in the same words on both tabs, whichever side costs more at first', () => {
      const note = () => (fixture.nativeElement as HTMLElement)
        .querySelector('#extraInvestedNote')?.textContent?.replace(/\s+/g, ' ').trim();
      const wording = 'Extra invested is the added tax advantage of the 100% loan as the years go by. ' +
        'The interest on an 80% amortized loan decreases each year, so its tax savings shrink, while the ' +
        "100% side's stay the same. The calculator assumes the 100% side invests this growing difference.";
      setRent(4000);
      fixture.detectChanges();
      expect(note()).toBe(wording);

      component.setMode('price');
      component.homePrice = 500_000;
      component.recalculate();
      fixture.detectChanges();
      expect(component.ioMonthlyCost).toBeLessThan(component.amortMonthlyCost);
      expect(note()).toBe(wording);

      component.pledgeReturn = 0;
      component.taxBracket = 10;
      component.recalculate();
      fixture.detectChanges();
      expect(component.ioMonthlyCost).toBeGreaterThan(component.amortMonthlyCost);
      expect(note()).toBe(wording);
    });

    it('says what the pledged investments and extra tax savings grow at, on both tabs', () => {
      const details = () => component.ioNetWorthLines.slice(1, 3).map(line => line.detail);
      component.pledgeGrowthReturn = 6;
      setRent(4000);
      const growing = [
        '20% of price growing at 6% per year',
        'matches what the 80% side loses as its tax break shrinks, growing at 6% per year',
      ];
      expect(details()).toEqual(growing);

      component.setMode('price');
      component.homePrice = 500_000;
      component.recalculate();
      expect(details()[0]).toContain(growing[0]);
      expect(details()[1]).toBe(growing[1]);

      component.pledgeGrowthReturn = -2;
      component.recalculate();
      expect(details()[1]).toContain('changing at −2% per year');
    });

    it('hides the line and the table at a 0% bracket', () => {
      component.taxBracket = 0;
      setRent(4000);
      fixture.detectChanges();

      for (const lines of [component.ioNetWorthLines, component.amortNetWorthLines]) {
        expect(lines.map(line => line.label)).not.toContain('Extra invested tax savings');
      }
      expect((fixture.nativeElement as HTMLElement).querySelector('#taxSavingsTable')).toBeNull();
    });

    it('shows 30 years and the totals in the 100% Net worth card', () => {
      setRent(4000);
      fixture.detectChanges();
      const table = (fixture.nativeElement as HTMLElement).querySelector('#taxSavingsTable')!;
      const totals = Array.from(table.querySelectorAll('#taxSavingsTotal td'), td => td.textContent?.trim());

      expect(table.closest('.net-worth')?.querySelector('#netWorth100')).not.toBeNull();
      expect(table.closest('details')?.querySelector('summary')?.textContent?.trim()).toBe('Extra invested tax savings by year (tap here)');
      expect(table.querySelectorAll('tbody tr:not(.total-row)').length).toBe(30);
      expect(totals.slice(1, 3)).toEqual([
        component.formatWholeDollars(component.taxSavingsTotals.interestOnly),
        component.formatWholeDollars(component.taxSavingsTotals.amortizing),
      ]);
    });
  });

  describe('Net worth in 30 years', () => {
    function usePrice(price: number): void {
      component.setMode('price');
      component.homePrice = price;
      component.recalculate();
    }

    it('leaves "Home value growth" empty by default, so the home keeps its price', () => {
      expect(component.homeGrowthRate).toBeNull();
      noMonthlySavings();
      usePrice(1_000_000);
      expect(component.monthlyPledgeAddition).toBe(0);

      expect(component.hasHomeGrowth).toBeFalse();
      // 100%: $1,000,000 home + $200,000 pledged investments − $1,000,000 loan
      expect(component.ioNetWorth).toBe(200_000);
      // 80%: $1,000,000 home, loan paid off
      expect(component.amortNetWorth).toBe(1_000_000);
    });

    it('longhand: $1,000,000 at 5% pledge growth and 3% home growth', () => {
      component.pledgeGrowthReturn = 5;
      component.homeGrowthRate = 3;
      noMonthlySavings();
      usePrice(1_000_000);
      expect(component.monthlyPledgeAddition).toBe(0);
      const home = 1_000_000 * Math.pow(1.03, 30);          // $2,427,262.47
      const investments = 200_000 * Math.pow(1 + 0.05 / 12, 360); // $893,548.86, monthly

      expect(component.ioNetWorthLines.map(line => line.amount))
        .toEqual([Math.round(home), Math.round(investments), -1_000_000]);
      expect(component.ioNetWorth).toBe(Math.round(home) + Math.round(investments) - 1_000_000);
      expect(component.ioNetWorth).toBe(2_320_811);
      expect(component.amortNetWorthLines.map(line => line.amount)).toEqual([Math.round(home), 0, 0]);
      expect(component.amortNetWorth).toBe(2_427_262);
    });

    it("uses each scenario's own unrounded price in rent mode, and the lines add up", () => {
      component.pledgeGrowthReturn = 4;
      component.homeGrowthRate = 2.5;
      setRent(4000);
      const P = component.purchasePriceExact;
      const Q = component.downPaymentPurchasePriceExact;

      expect(component.ioNetWorth)
        .toBe(Math.round(P * 1.025 ** 30) + Math.round(P * 0.2 * (1 + 0.04 / 12) ** 360)
          + Math.round(component.taxSavingsRows[29].extraInvestments) - Math.round(P));
      expect(component.amortNetWorth).toBe(Math.round(Q * 1.025 ** 30));
      for (const [lines, total] of [
        [component.ioNetWorthLines, component.ioNetWorth],
        [component.amortNetWorthLines, component.amortNetWorth],
      ] as const) {
        expect(lines.reduce((sum, line) => sum + line.amount, 0)).toBe(total);
      }
    });

    it('can go negative when home values fall', () => {
      component.homeGrowthRate = -3;
      usePrice(1_000_000);

      expect(component.ioNetWorth).toBeLessThan(0);
      expect(component.formatWholeDollarsSigned(component.ioNetWorth)).toMatch(/^−\$/);
      expect(component.formatWholeDollarsSigned(component.amortNetWorth)).toMatch(/^\$/);
    });

    it('never changes the prices, monthly costs or breakdowns', () => {
      setRent(4000);
      const rentMode = () => [component.purchasePrice, component.downPaymentPurchasePrice,
        component.interestOnlyBreakdown, component.amortizedBreakdown];
      const rentBefore = rentMode();
      component.homeGrowthRate = 6;
      component.recalculate();
      expect(rentMode()).toEqual(rentBefore);

      component.homeGrowthRate = null;
      usePrice(500_000);
      const priceBefore = [component.ioMonthlyCost, component.amortMonthlyCost];
      component.homeGrowthRate = 6;
      component.recalculate();
      expect([component.ioMonthlyCost, component.amortMonthlyCost]).toEqual(priceBefore);
    });

    describe('page', () => {
      const el = () => fixture.nativeElement as HTMLElement;
      const text = (selector: string) => el().querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim();
      const netWorthRow = () => el().querySelector<HTMLElement>('#netWorthRow') ?? undefined;

      function typeInto(input: HTMLInputElement, value: string): void {
        input.value = value;
        input.dispatchEvent(new Event('input'));
        fixture.detectChanges();
      }

      it('is not shown until there is input', () => {
        expect(el().querySelector('.net-worth')).toBeNull();
      });

      it('hides the "30 years from now" cards by default, behind a feature flag', () => {
        expect(FEATURE_FLAGS.thirtyYearCards).toBeFalse();
        expect(component.features.thirtyYearCards).toBeFalse();
        usePrice(1_000_000);
        fixture.detectChanges();

        expect(el().querySelector('.look-ahead')).toBeNull();
        expect(el().querySelector('.equity')).toBeNull();
        expect(el().querySelector('#lookAheadHeading')).toBeNull();
        expect(el().querySelector('#equityHeading')).toBeNull();
        expect(el().textContent).not.toContain('years from now');
        expect(el().querySelectorAll('.future-row').length).toBe(1);
        expect(netWorthRow()!.querySelectorAll(':scope > .net-worth').length).toBe(2);
      });

      it('hides the 100% "30 years from now" placeholder too, but keeps the Net worth one', () => {
        setRent(4000);
        component.pledgeReturn = 40;
        component.recalculate();
        fixture.detectChanges();

        expect(el().querySelector('#lookAheadUnavailable')).toBeNull();
        expect(netWorthRow()!.firstElementChild?.id).toBe('netWorthUnavailable');
      });

      it('puts the Pledged investments by year table in the 100% card', () => {
        component.pledgeGrowthReturn = 3;
        usePrice(1_000_000);
        fixture.detectChanges();
        const [io, amort] = Array.from(netWorthRow()!.querySelectorAll('.net-worth'));
        const table = io.querySelector('.look-ahead-table')!;
        const bodyRows = table.querySelectorAll('tbody tr');

        expect(io.querySelector('details > summary')?.textContent?.trim()).toBe('Pledged investments by year (tap here)');
        expect(Array.from(table.querySelectorAll('th'), th => th.textContent?.trim()))
          .toEqual(['Year', 'Pledged investments', `Added (${component.formatNumberWithCommas(component.monthlyPledgeAddition)}/mo)`, 'Growth']);
        expect(bodyRows.length).toBe(31);
        expect(bodyRows[0].querySelector('td')?.textContent).toBe('Today');
        expect(table.querySelector('.is-highlight td')?.textContent).toBe('30');
        expect(bodyRows[30].querySelectorAll('td')[1].textContent?.trim())
          .toBe(component.formatWholeDollars(component.lookAheadRows[30].investments));
        expect(io.querySelector('.schedule-table')).toBeNull();
        expect(amort.textContent).not.toContain('Pledged investments by year');
      });

      it('puts the Amortization schedule in the 80% card', () => {
        usePrice(1_000_000);
        fixture.detectChanges();
        const [io, amort] = Array.from(netWorthRow()!.querySelectorAll('.net-worth'));
        const bodyRows = amort.querySelectorAll('.schedule-table tbody tr:not(.total-row)');

        expect(amort.querySelector('details > summary')?.textContent?.trim()).toBe('Amortization schedule (tap here)');
        expect(Array.from(amort.querySelectorAll('.schedule-table th'), th => th.textContent?.trim()))
          .toEqual(['Year', 'Interest', 'Principal', 'Loan balance', 'Equity']);
        expect(bodyRows.length).toBe(31);
        expect(amort.querySelector('.schedule-table .is-highlight td')?.textContent).toBe('30');
        expect(text('#scheduleTotal')).toContain('Years 1–30');
        expect(amort.querySelector('#scheduleTotal')).not.toBeNull();
        expect(amort.querySelector('.link-button')).toBeNull();
        expect(io.querySelector('.schedule-table')).toBeNull();
      });

      it('shows each table once, collapsed, as the last part of its card', () => {
        usePrice(1_000_000);
        fixture.detectChanges();

        for (const card of Array.from(netWorthRow()!.querySelectorAll('.net-worth'))) {
          const details = card.querySelectorAll('details');
          // The 100% card also has "Extra invested tax savings by year"
          expect(details.length).toBe(card.querySelector('#netWorth100') ? 2 : 1);
          details.forEach(table => {
            expect(table.open).toBeFalse();
            expect(table.parentElement).toBe(card.lastElementChild as HTMLElement);
          });
          // header, summary, lines, table: one per shared subgrid row, so the cards line up
          expect(card.children.length).toBe(4);
        }
        expect(el().querySelectorAll('.schedule-table').length).toBe(1);
        expect(el().querySelectorAll('#eachYearTable').length).toBe(1);
        expect(el().querySelectorAll('#taxSavingsTable').length).toBe(1);
      });

      it('keeps each table once when the 30-year cards are turned back on', () => {
        component.features.thirtyYearCards = true;
        usePrice(1_000_000);
        fixture.detectChanges();

        expect(el().querySelector('.look-ahead')).not.toBeNull();
        expect(el().querySelector('.equity')).not.toBeNull();
        expect(el().querySelectorAll('.schedule-table').length).toBe(1);
        expect(el().querySelectorAll('#eachYearTable').length).toBe(1);
        expect(el().querySelectorAll('#taxSavingsTable').length).toBe(1);
      });

      it('never says "10 years" anywhere on the page', () => {
        usePrice(1_000_000);
        fixture.detectChanges();

        expect(el().textContent).not.toMatch(/10 years/i);
      });

      it('puts one card under each column, 100% on the left', () => {
        usePrice(1_000_000);
        fixture.detectChanges();
        const cards = netWorthRow()!.querySelectorAll(':scope > .net-worth');

        expect(cards.length).toBe(2);
        expect(cards[0].querySelector('#netWorth100')).not.toBeNull();
        expect(cards[1].querySelector('#netWorth80')).not.toBeNull();
        expect(cards[0].querySelector('.card-title')?.textContent?.trim()).toBe('Net worth');
      });

      it('shows a prompt until a home growth rate is entered, then the grown value', async () => {
        await fixture.whenStable();
        noMonthlySavings();
        usePrice(1_000_000);
        fixture.detectChanges();

        expect(text('#netWorth100')).toBe('$200,000');
        expect(text('#netWorth80')).toBe('$1,000,000');
        expect(el().querySelectorAll('.home-growth-prompt').length).toBe(2);

        typeInto(el().querySelector<HTMLInputElement>('#homeGrowthRate')!, '3');

        expect(el().querySelector('.home-growth-prompt')).toBeNull();
        expect(text('#netWorth80')).toBe('$2,427,262');
        expect(el().querySelector('#netWorth80Total .line-amount')?.textContent?.trim()).toBe('$2,427,262');
        expect(text('.net-worth .look-ahead-detail')).toBe('At 3% a year, the home value goes from $1,000,000 to $2,427,262.');
      });

      it('words a falling home value correctly, with a true minus sign', () => {
        component.homeGrowthRate = -3;
        usePrice(1_000_000);
        fixture.detectChanges();

        const value = component.formatWholeDollars(1_000_000 * 0.97 ** 30);
        expect(text('.net-worth .look-ahead-detail')).toBe(`At −3% a year, the home value goes from $1,000,000 to ${value}.`);
        expect(component.ioNetWorthLines[0].detail).toBe('−3% a year');
      });

      it('lists the lines: 100% subtracts the loan, 80% shows it paid off', () => {
        usePrice(1_000_000);
        fixture.detectChanges();
        const [io, amort] = Array.from(netWorthRow()!.querySelectorAll('.net-worth'));
        const labels = (card: Element) => Array.from(card.querySelectorAll('.line-label')).map(l => l.textContent);

        expect(labels(io)).toEqual(['Home value', 'Pledged investments', 'Extra invested tax savings', 'Loan balance']);
        expect(io.textContent).toContain('−$1,000,000');
        expect(io.textContent).toContain('assumes interest-only payments for all 30 years');
        expect(labels(amort)).toEqual(labels(io));
        expect(amort.textContent).toContain('paid off in year 30');

        const pledged = amort.querySelectorAll('.net-worth-box tbody tr')[1];
        expect(pledged.querySelector('.line-label')?.textContent).toBe('Pledged investments');
        expect(pledged.querySelector('.line-detail')?.textContent).toBe('none: the 20% went to the down payment');
        expect(pledged.querySelector('.line-amount')?.textContent?.trim()).toBe('$0');
      });

      it('lists the same lines on both cards on the rent tab too', () => {
        setRent(4000);
        fixture.detectChanges();
        const [io, amort] = Array.from(netWorthRow()!.querySelectorAll('.net-worth'));
        const labels = (card: Element) => Array.from(card.querySelectorAll('.line-label')).map(l => l.textContent);

        expect(labels(io)).toEqual(['Home value', 'Pledged investments', 'Extra invested tax savings', 'Loan balance']);
        expect(labels(amort)).toEqual(labels(io));
      });

      it('keeps the left slot when the 100% side has no maximum', () => {
        setRent(4000);
        component.pledgeReturn = 40;
        component.recalculate();
        fixture.detectChanges();

        expect(el().querySelector('#netWorth100')).toBeNull();
        expect(netWorthRow()!.firstElementChild?.id).toBe('netWorthUnavailable');
        expect(el().querySelector('#netWorth80')).not.toBeNull();
      });
    });
  });

  describe('answer panel and answer bar', () => {
    const el = () => fixture.nativeElement as HTMLElement;
    const text = (selector: string) => el().querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim();
    const barWidths = () => Array.from(el().querySelectorAll<HTMLElement>('#answerPanel .answer-bar-fill'), bar => parseFloat(bar.style.width));

    function usePrice(price: number): void {
      component.setMode('price');
      component.homePrice = price;
      component.recalculate();
      fixture.detectChanges();
    }

    it('waits for input: no panel, and the bar says where the answer will be', () => {
      expect(el().querySelector('#answerPanel')).toBeNull();
      expect(text('#dockTitle')).toBe('Your answer appears here as you type');
      expect(text('#dock100')).toBe('–');
      expect(text('#dock80')).toBe('–');
    });

    it('asks for "Left invested to grow" instead of naming a winner while it is blank', () => {
      setRent(4000);
      fixture.detectChanges();

      expect(text('#answerPrompt')).toContain('Left invested to grow');
      expect(el().querySelector('#answerAmount')).toBeNull();

      component.pledgeGrowthReturn = 0;
      component.recalculate();
      fixture.detectChanges();
      expect(el().querySelector('#answerPrompt')).toBeNull();
      expect(el().querySelector('#answerAmount')).not.toBeNull();
    });

    it('leads with the difference between the two Net worth cards, and draws the bars to scale', () => {
      component.pledgeGrowthReturn = 8;
      setRent(4000);
      fixture.detectChanges();
      const difference = component.ioNetWorth - component.amortNetWorth;

      expect(difference).toBeGreaterThan(0);
      expect(text('#answerHeading')).toBe('After 30 years, 100% financing leaves you with');
      expect(text('#answerAmount')).toBe(`${component.formatWholeDollars(difference)} more`);
      expect(text('#answerNote')).toBe('than 80% financing, using your numbers.');
      expect(text('#answer100')).toBe(text('#netWorth100'));
      expect(text('#answer80')).toBe(text('#netWorth80'));
      expect(barWidths()[0]).toBe(100);
      expect(barWidths()[1]).toBeCloseTo(component.amortNetWorth / component.ioNetWorth * 100, 2);
    });

    it('is the last box on the page, below the Net worth cards, on both tabs', () => {
      component.pledgeGrowthReturn = 5;
      for (const show of [() => { setRent(4000); fixture.detectChanges(); }, () => usePrice(500_000)]) {
        show();
        const boxes = el().querySelectorAll('.card, .answer-panel');
        expect(boxes[boxes.length - 1].id).withContext(component.mode).toBe('answerPanel');
      }
    });

    it('says so when 80% financing ends up with more', () => {
      component.pledgeGrowthReturn = 0;
      usePrice(500_000);

      expect(component.ioNetWorth).toBeLessThan(component.amortNetWorth);
      expect(text('#answerHeading')).toBe('After 30 years, 80% financing leaves you with');
      expect(text('#answerAmount'))
        .toBe(`${component.formatWholeDollars(component.amortNetWorth - component.ioNetWorth)} more`);
      expect(text('#answerNote')).toBe('than 100% financing, using your numbers.');
      expect(barWidths()[1]).toBe(100);
    });

    it('reads well when both sides tie, and gives a negative net worth no bar', () => {
      component.pledgeGrowthReturn = 5;
      usePrice(500_000);
      component.ioNetWorth = component.amortNetWorth = 500_000;
      fixture.detectChanges();
      expect(text('#answerAmount')).toBe('The same');
      expect(text('#answerNote')).toBe('with 100% or 80% financing, using your numbers.');

      component.ioNetWorth = -20_000;
      fixture.detectChanges();
      expect(text('#answer100')).toBe('−$20,000');
      expect(barWidths()).toEqual([0, 100]);
    });

    it('draws the result cards\' bars to scale: price on the rent tab, monthly cost on the price tab', () => {
      const cardBars = () =>
        Array.from(el().querySelectorAll<HTMLElement>('.result-card .answer-bar-fill'), bar => parseFloat(bar.style.width));
      setRent(4000);
      fixture.detectChanges();
      const prices = [component.purchasePrice, component.downPaymentPurchasePrice];
      expect(cardBars().length).toBe(2);
      cardBars().forEach((width, i) => expect(width).toBeCloseTo(prices[i] / Math.max(...prices) * 100, 2));

      usePrice(500_000);
      const costs = [component.ioMonthlyCost, component.amortMonthlyCost];
      expect(cardBars().length).toBe(2);
      cardBars().forEach((width, i) => expect(width).toBeCloseTo(costs[i] / Math.max(...costs) * 100, 2));
    });

    it('has no bars in the result cards when 100% financing has no maximum price', () => {
      component.pledgeReturn = 40;
      setRent(4000);
      fixture.detectChanges();

      expect(el().querySelectorAll('.result-card .answer-bar-fill').length).toBe(0);
    });

    it('shows the same prices in the bar as in the result cards on the rent tab', () => {
      setRent(4000);
      fixture.detectChanges();

      expect(text('#dockTitle')).toBe('Highest price for $4,000.00 a month');
      expect(text('#dock100')).toBe(text('#purchasePrice'));
      expect(text('#dock80')).toBe(text('#downPaymentPurchasePrice'));
    });

    it('shows the monthly costs in the bar on the price tab', () => {
      usePrice(500_000);

      expect(text('#dockTitle')).toBe('Monthly cost for a $500,000 home');
      expect(text('#dock100')).toBe(text('#ioMonthlyCost'));
      expect(text('#dock80')).toBe(text('#amortMonthlyCost'));
    });

    it('has no panel when 100% financing has no maximum price', () => {
      component.pledgeReturn = 40;
      setRent(4000);
      fixture.detectChanges();

      expect(el().querySelector('#answerPanel')).toBeNull();
      expect(text('#dock100')).toBe('No maximum');
    });

    it('has no panel or prices when fixed costs use up the rent', () => {
      component.maintenance = 5000;
      setRent(4000);
      fixture.detectChanges();

      expect(el().querySelector('#answerPanel')).toBeNull();
      expect(text('#dockTitle')).toContain('No price fits this rent');
      expect(text('#dock100')).toBe('–');
      expect(text('#dock80')).toBe('–');
    });

    it('keeps each cost list closed behind a tap', () => {
      setRent(4000);
      fixture.detectChanges();
      const lists = Array.from(el().querySelectorAll<HTMLDetailsElement>('.result-card .stat-details'));

      expect(lists.length).toBe(2);
      lists.forEach(list => {
        expect(list.open).toBeFalse();
        expect(list.querySelector('summary')!.textContent!.trim()).toBe('See loan amount, tax savings and more (tap here)');
        expect(list.querySelectorAll('dt').length).toBe(6);
      });
    });
  });
});
