import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormsModule } from '@angular/forms';

import { MoneyInputDirective, cleanMoneyText, formatMoneyText, parseMoneyText } from './money-input.directive';

describe('money input text', () => {
  it('adds thousands commas', () => {
    expect(formatMoneyText('0')).toBe('0');
    expect(formatMoneyText('999')).toBe('999');
    expect(formatMoneyText('1000')).toBe('1,000');
    expect(formatMoneyText('1250000')).toBe('1,250,000');
    expect(formatMoneyText('3200.5')).toBe('3,200.5');
    expect(formatMoneyText('3200.')).toBe('3,200.'); // mid-typing
    expect(formatMoneyText('.5')).toBe('0.5');
    expect(formatMoneyText('')).toBe('');
  });

  it('re-groups commas the user typed or left behind', () => {
    expect(formatMoneyText('1,0000')).toBe('10,000');
    expect(formatMoneyText('12,34')).toBe('1,234');
  });

  it('keeps only digits, one point and 2 decimal places', () => {
    expect(cleanMoneyText('$-1a2b3')).toBe('123');
    expect(cleanMoneyText('1.2.3')).toBe('1.23');
    expect(cleanMoneyText('10.999')).toBe('10.99');
    expect(formatMoneyText('007')).toBe('7');
  });

  it('parses back to a number, or null when empty', () => {
    expect(parseMoneyText('1,250,000')).toBe(1_250_000);
    expect(parseMoneyText('3,200.50')).toBe(3200.5);
    expect(parseMoneyText('0')).toBe(0);
    expect(parseMoneyText('')).toBeNull();
    expect(parseMoneyText('.')).toBeNull();
  });
});

@Component({
  standalone: true,
  imports: [FormsModule, MoneyInputDirective],
  template: `<input name="amount" type="text" appMoneyInput [(ngModel)]="amount" />`,
})
class HostComponent {
  amount: number | null = null;
}

describe('MoneyInputDirective', () => {
  let fixture: ComponentFixture<HostComponent>;
  let input: HTMLInputElement;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [HostComponent] }).compileComponents();
    fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    input = fixture.nativeElement.querySelector('input');
    document.body.appendChild(fixture.nativeElement);
  });

  afterEach(() => fixture.nativeElement.remove());

  function type(value: string, caret = value.length): void {
    input.focus();
    input.value = value;
    input.setSelectionRange(caret, caret);
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  it('shows commas while the model holds a plain number', () => {
    type('1250000');
    expect(input.value).toBe('1,250,000');
    expect(fixture.componentInstance.amount).toBe(1_250_000);
  });

  it('sets the model to null when cleared', () => {
    type('500');
    type('');
    expect(input.value).toBe('');
    expect(fixture.componentInstance.amount).toBeNull();
  });

  it('formats a value set from code', async () => {
    fixture.componentInstance.amount = 4000;
    fixture.detectChanges();
    await fixture.whenStable();
    expect(input.value).toBe('4,000');
  });

  it('keeps the caret after the same digit when a comma is added', () => {
    // "100|0" → typing "5" there gives "1005|0" → "10,05|0"
    type('10050', 4);
    expect(input.value).toBe('10,050');
    expect(input.selectionStart).toBe(5);
  });

  it('drops a trailing point on blur', () => {
    type('3200.');
    input.dispatchEvent(new Event('blur'));
    expect(input.value).toBe('3,200');
    expect(fixture.componentInstance.amount).toBe(3200);
  });
});
