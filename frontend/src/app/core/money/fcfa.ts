import { formatNumber } from '@angular/common';

export const FCFA_DIGITS_INFO = '1.0-0';

export function toFcfaAmount(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) ? value : null;
  }

  if (typeof value !== 'string') {
    return null;
  }

  const normalized = value.replace(/[\s  ]/g, '').replace(',', '.');

  if (!/^[+-]?\d+(?:\.0+)?$/.test(normalized)) {
    return null;
  }

  const amount = Number(normalized);

  return Number.isSafeInteger(amount) ? amount : null;
}

export function toFcfaPrice(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }

  if (typeof value !== 'string' || !/^[0-9]+$/.test(value)) {
    return null;
  }

  const amount = Number(value);

  return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
}

export function toFcfaCataloguePrice(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }

  if (typeof value !== 'string' || !/^[0-9]+(?:\.0+)?$/.test(value)) {
    return null;
  }

  const amount = Number(value);

  return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
}

export function isFcfaPrice(value: unknown): boolean {
  return toFcfaPrice(value) !== null;
}

export function fcfaSubtotal(unitPrice: unknown, quantity: number): number {
  const safeQuantity = Number.isInteger(quantity) && quantity > 0 ? quantity : 0;
  const amount = toFcfaPrice(unitPrice);

  return amount === null ? 0 : amount * safeQuantity;
}

export function formatFcfaAmount(value: unknown, locale = 'fr-FR'): string {
  const amount = toFcfaAmount(value);

  return amount === null ? '—' : formatNumber(amount, locale, FCFA_DIGITS_INFO);
}

export function formatFcfa(value: unknown, locale = 'fr-FR'): string {
  const amount = formatFcfaAmount(value, locale);

  return amount === '—' ? amount : `${amount} FCFA`;
}
