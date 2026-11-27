import { registerLocaleData } from '@angular/common';
import localeFr from '@angular/common/locales/fr';
import {
  fcfaSubtotal,
  formatFcfa,
  formatFcfaAmount,
  isFcfaPrice,
  toFcfaAmount,
  toFcfaCataloguePrice,
  toFcfaPrice,
} from './fcfa';

registerLocaleData(localeFr);

function normalizeSpaces(text: string): string {
  return text.replace(/[  ]/g, ' ');
}

describe('FCFA money helpers', () => {
  it('formats integer amounts without decimals and with French groups', () => {
    expect(normalizeSpaces(formatFcfa(67500))).toBe('67 500 FCFA');
    expect(normalizeSpaces(formatFcfa('1250.00'))).toBe('1 250 FCFA');
    expect(normalizeSpaces(formatFcfaAmount(1250))).toBe('1 250');
    expect(normalizeSpaces(formatFcfa('1 250'))).toBe('1 250 FCFA');
  });

  it('keeps signed differences displayable without rounding decimals', () => {
    expect(normalizeSpaces(formatFcfa(-7000))).toBe('-7 000 FCFA');
    expect(formatFcfa(0)).toBe('0 FCFA');
    expect(toFcfaAmount('-7 000')).toBe(-7000);
    expect(formatFcfa('250.49')).toBe('—');
    expect(formatFcfaAmount(1250.5)).toBe('—');
  });

  it('uses a single placeholder for missing or invalid amounts', () => {
    expect(formatFcfa(null)).toBe('—');
    expect(formatFcfa(undefined)).toBe('—');
    expect(formatFcfa('not-a-number')).toBe('—');
    expect(toFcfaAmount('')).toBeNull();
    expect(toFcfaAmount('250,50')).toBeNull();
    expect(toFcfaAmount('1e3')).toBeNull();
    expect(toFcfaAmount(1250.5)).toBeNull();
  });

  it('accepts only the backend integer price format', () => {
    expect(toFcfaPrice(1250)).toBe(1250);
    expect(toFcfaPrice(1251)).toBe(1251);
    expect(toFcfaPrice('1250')).toBe(1250);
    expect(toFcfaPrice('1251')).toBe(1251);
    expect(toFcfaPrice('+1250')).toBeNull();
    expect(toFcfaPrice('-100')).toBeNull();
    expect(toFcfaPrice(0)).toBeNull();
    expect(toFcfaPrice('0')).toBeNull();
    expect(toFcfaPrice('1250.50')).toBeNull();
    expect(toFcfaPrice('1250,50')).toBeNull();
    expect(toFcfaPrice('1250.00')).toBeNull();
    expect(toFcfaPrice('')).toBeNull();
    expect(toFcfaPrice('1 250')).toBeNull();
    expect(toFcfaPrice(' 1250 ')).toBeNull();
    expect(toFcfaPrice('12a50')).toBeNull();
    expect(toFcfaPrice('1e3')).toBeNull();
    expect(toFcfaPrice(null)).toBeNull();
    expect(toFcfaPrice(1250.5)).toBeNull();
    expect(isFcfaPrice('1250')).toBe(true);
    expect(isFcfaPrice('+1250')).toBe(false);
    expect(isFcfaPrice('1250.50')).toBe(false);
  });

  it('reads integral decimal prices returned by the catalogue without accepting fractions', () => {
    expect(toFcfaCataloguePrice('1250')).toBe(1250);
    expect(toFcfaCataloguePrice('1250.00')).toBe(1250);
    expect(toFcfaCataloguePrice('1251.00')).toBe(1251);
    expect(toFcfaCataloguePrice('1250.50')).toBeNull();
    expect(toFcfaCataloguePrice('+1250')).toBeNull();
    expect(toFcfaCataloguePrice('-100')).toBeNull();
    expect(toFcfaCataloguePrice('1 250')).toBeNull();
  });

  it('computes subtotals from positive integer prices without rounding', () => {
    expect(fcfaSubtotal(250, 3)).toBe(750);
    expect(fcfaSubtotal('250', 2)).toBe(500);
    expect(fcfaSubtotal('250.00', 2)).toBe(0);
    expect(fcfaSubtotal('250.50', 3)).toBe(0);
    expect(fcfaSubtotal(-250, 3)).toBe(0);
    expect(fcfaSubtotal(250, 0)).toBe(0);
  });
});
