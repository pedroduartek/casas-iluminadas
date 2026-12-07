import { invalid } from './validation';

const TIME = /^([01]\d|2[0-3]):([03]0)$/;

/** Start of the lights: 'sunset', 'HH:MM' on the half hour, or null when not given. */
export function parseLightsOn(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (value === 'sunset' || (typeof value === 'string' && TIME.test(value))) return value;
  throw invalid('lightsOn', 'Hora de ligar inválida.');
}

/** End of the lights: 'HH:MM' on the half hour, or null when not given. */
export function parseLightsOff(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'string' && TIME.test(value)) return value;
  throw invalid('lightsOff', 'Hora de desligar inválida.');
}

/** "18h30", "2h". */
function hour(value: string): string {
  const [h, m] = value.split(':');
  return `${Number(h)}h${m === '00' ? '' : m}`;
}

/** "Luzes do pôr do sol às 23h30", or '' when no time was given. */
export function lightsText(on: string | null, off: string | null): string {
  const start = on === 'sunset' ? 'do pôr do sol' : on ? `das ${hour(on)}` : '';
  if (start && off) return `Luzes ${start} às ${hour(off)}`;
  if (start) return `Luzes a partir ${on === 'sunset' ? 'do pôr do sol' : `das ${hour(on!)}`}`;
  if (off) return `Luzes até às ${hour(off)}`;
  return '';
}
