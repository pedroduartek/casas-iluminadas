import { HttpError } from './http';
import { ID_PATTERN } from './util';

// Control characters, zero-width characters and bidi overrides (used to hide or disguise spam).
const INVISIBLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F​-‏‪-‮⁠-⁤﻿]/g;

interface TextRule {
  field: string;
  label: string;
  min: number;
  max: number;
  multiline?: boolean;
}

export function cleanText(input: unknown, rule: TextRule): string {
  const raw = input === undefined || input === null ? '' : input;
  if (typeof raw !== 'string') throw invalid(rule.field, `${rule.label}: valor inválido.`);
  let text = raw.normalize('NFC').replace(/\r\n?/g, '\n').replace(INVISIBLE, '').replace(/\t/g, ' ');
  if (rule.multiline) {
    text = text
      .split('\n')
      .map((line) => line.replace(/ {2,}/g, ' ').trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n');
  } else {
    text = text.replace(/\n+/g, ' ').replace(/ {2,}/g, ' ');
  }
  text = text.trim();
  const length = [...text].length;
  if (length < rule.min) {
    throw invalid(
      rule.field,
      rule.min === 1 ? `${rule.label}: campo obrigatório.` : `${rule.label}: escreve pelo menos ${rule.min} caracteres.`,
    );
  }
  if (length > rule.max) throw invalid(rule.field, `${rule.label}: máximo de ${rule.max} caracteres.`);
  return text;
}

const URL_LIKE = /(https?:\/\/|www\.|\b[a-z0-9-]{2,}\.(com|pt|net|org|io|ly|biz|xyz|shop|ru|cn)\b|\b[a-z0-9-]+\.[a-z]{2,}\/\w)/i;
const EMAIL_LIKE = /[^\s@]+@[^\s@]+\.[a-z]{2,}/i;
// Portuguese numbers (9 digits from 2, 3 or 9) or international ones (+ or 00), also spaced out ("9 1 2.34-56 78").
const PHONE_LIKE = /(?<!\d)(?:(?:\+|00)\s*\d{1,3}[\s.\-()]{0,3}\d(?:[\s.\-()]{0,2}\d){6,}|[239](?:[\s.\-_()]{0,2}\d){8})(?!\d)/;
// Real dates ("01/12/2026", "6.1") are removed first, so opening dates are not taken for phone numbers.
const DATES = /\b(?:0?[1-9]|[12]\d|3[01])[/.](?:0?[1-9]|1[0-2])(?:[/.](?:19|20)?\d{2})?\b/g;
// Disguised links ("loja ponto com", "loja . pt") and social handles ("@loja").
const DISGUISED_URL = /\b(ponto|dot)\s*(com|pt|net|org)\b(?!\s+\p{L})|\w\s+\.\s*(com|pt|net|org)\b(?!\s+\p{L})/iu;
const HANDLE = /(^|[\s(])@[\p{L}\p{N}_.]{3,}/u;
// Platforms and sales words that only show up in ads.
const AD_WORDS =
  /\b(insta(gram)?|whats ?app|telegram|tik ?tok|onlyfans|facebook|messenger|snapchat|promo(c|ç)(a|ã)o|promo|desconto|descontos|cup(a|ã)o|segue-me|sigam-me)\b/iu;

/** Links, contacts and ads are the usual payload of spam: not allowed in free text. */
export function assertNoContactSpam(text: string, field: string): void {
  if (
    URL_LIKE.test(text) ||
    EMAIL_LIKE.test(text) ||
    PHONE_LIKE.test(text.replace(DATES, ' ')) ||
    DISGUISED_URL.test(text) ||
    HANDLE.test(text) ||
    AD_WORDS.test(text)
  ) {
    throw invalid(field, 'Não são permitidos links, contactos, redes sociais ou publicidade.');
  }
}

/** Report details may carry an email or phone (an owner asking to be contacted), but no links. */
export function assertNoLinks(text: string, field: string): void {
  const withoutEmails = text.replace(new RegExp(EMAIL_LIKE.source, 'gi'), ' ');
  if (URL_LIKE.test(withoutEmails) || DISGUISED_URL.test(withoutEmails)) {
    throw invalid(field, 'Não são permitidos links.');
  }
}

export function parseCoordinate(input: unknown, kind: 'lat' | 'lng'): number {
  let value = NaN;
  if (typeof input === 'number') value = input;
  else if (typeof input === 'string' && input.trim() !== '') value = Number(input);
  const limit = kind === 'lat' ? 90 : 180;
  if (!Number.isFinite(value) || value < -limit || value > limit) {
    throw invalid(kind, 'Localização inválida.');
  }
  return Math.round(value * 1e6) / 1e6;
}

export function parseId(input: unknown): string {
  if (typeof input !== 'string' || !ID_PATTERN.test(input)) {
    throw new HttpError(404, 'not_found', 'Não encontrado.');
  }
  return input;
}

export function invalid(field: string, message: string): HttpError {
  return new HttpError(400, 'invalid', message, { field });
}

/** Honeypot: a field hidden from people. Bots that fill every field give themselves away. */
export function assertHoneypotEmpty(value: unknown): void {
  if (typeof value === 'string' && value.trim() !== '') {
    throw new HttpError(400, 'invalid', 'Pedido inválido.');
  }
}
