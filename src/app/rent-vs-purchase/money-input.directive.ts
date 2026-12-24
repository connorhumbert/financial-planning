import { Directive, ElementRef, HostListener, forwardRef } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';

// A dollar field that shows thousands commas as the user types ("1,250,000"),
// while ngModel holds a plain number (or null when empty). Put it on a
// type="text" input: number inputs can't display commas.
// Only digits and one decimal point (up to 2 places, for cents) are kept, so the
// value is never negative.
@Directive({
  selector: 'input[appMoneyInput]',
  standalone: true,
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => MoneyInputDirective), multi: true }],
})
export class MoneyInputDirective implements ControlValueAccessor {
  private onChange: (value: number | null) => void = () => {};
  private onTouched: () => void = () => {};

  constructor(private readonly el: ElementRef<HTMLInputElement>) {}

  writeValue(value: number | null | undefined): void {
    this.el.nativeElement.value = value == null || !Number.isFinite(value) ? '' : formatMoneyText(String(value));
  }

  registerOnChange(fn: (value: number | null) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(disabled: boolean): void {
    this.el.nativeElement.disabled = disabled;
  }

  @HostListener('input')
  onInput(): void {
    const input = this.el.nativeElement;
    const raw = input.value;
    const caret = input.selectionStart ?? raw.length;
    // How many digits / points sit left of the caret: the caret goes back after
    // the same count once commas are added or removed.
    const keptBeforeCaret = cleanMoneyText(raw.slice(0, caret)).length;

    const text = formatMoneyText(raw);
    input.value = text;
    if (document.activeElement === input) {
      const pos = caretAfter(text, keptBeforeCaret);
      input.setSelectionRange(pos, pos);
    }
    this.onChange(parseMoneyText(text));
  }

  @HostListener('blur')
  onBlur(): void {
    // Drop a trailing "." left while typing ("3,200." → "3,200").
    const input = this.el.nativeElement;
    input.value = input.value.replace(/\.$/, '');
    this.onTouched();
  }
}

// Keep only digits and the first decimal point, with at most 2 decimal places.
export function cleanMoneyText(text: string): string {
  const [whole, ...rest] = text.replace(/[^\d.]/g, '').split('.');
  return rest.length ? `${whole}.${rest.join('').slice(0, 2)}` : whole;
}

// "1250000.5" → "1,250,000.5". Leading zeros go ("007" → "7"); "" stays "".
export function formatMoneyText(text: string): string {
  const clean = cleanMoneyText(text);
  if (clean === '') return '';
  const [whole, decimals] = clean.split('.');
  const digits = whole.replace(/^0+(?=\d)/, '');
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return decimals === undefined ? grouped : `${grouped || '0'}.${decimals}`;
}

// "1,250,000.5" → 1250000.5; "" or "." → null.
export function parseMoneyText(text: string): number | null {
  const clean = cleanMoneyText(text);
  if (clean === '' || clean === '.') return null;
  return Number(clean);
}

// Position in `text` just after its `count`-th digit or point.
function caretAfter(text: string, count: number): number {
  if (count === 0) return 0;
  let seen = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== ',' && ++seen === count) return i + 1;
  }
  return text.length;
}
