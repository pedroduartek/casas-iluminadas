// When a house's lights are on. Same rules as src/hours.ts.

const halfHours = (from, to) => {
  const out = [];
  for (let m = from * 60; m <= to * 60; m += 30) {
    const t = m % (24 * 60);
    out.push(`${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`);
  }
  return out;
};

/** "18h30", "2h". */
export function hourLabel(value) {
  const [h, m] = value.split(':');
  return `${Number(h)}h${m === '00' ? '' : m}`;
}

export const ON_OPTIONS = [['', 'Não sei'], ['sunset', 'Ao pôr do sol'], ...halfHours(16, 22).map((t) => [t, hourLabel(t)])];
export const OFF_OPTIONS = [['', 'Não sei'], ...halfHours(20, 27).map((t) => [t, hourLabel(t)])];

/** "Luzes do pôr do sol às 23h30", or '' when no time was given. */
export function lightsText(on, off) {
  const start = on === 'sunset' ? 'do pôr do sol' : on ? `das ${hourLabel(on)}` : '';
  if (start && off) return `Luzes ${start} às ${hourLabel(off)}`;
  if (start) return `Luzes a partir ${start}`;
  if (off) return `Luzes até às ${hourLabel(off)}`;
  return '';
}
