import { percent } from '../percent.ts';

const CHART = { width: 600, height: 120, margin: 8 };

export const escaped = (value: unknown) =>
  String(value).replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

export const table = (headings: readonly string[], rows: readonly (readonly unknown[])[]) =>
  rows.length === 0
    ? '<p>None.</p>'
    : `<table><tr>${headings.map((each) => `<th>${escaped(each)}</th>`).join('')}</tr>${rows
        .map((row) => `<tr>${row.map((cell) => `<td>${escaped(cell)}</td>`).join('')}</tr>`)
        .join('')}</table>`;

export function trend(rates: readonly number[]): string {
  const { width, height, margin } = CHART;
  const x = (index: number) => margin + (rates.length === 1 ? 0 : (index * (width - 2 * margin)) / (rates.length - 1));
  const y = (rate: number) => height - margin - rate * (height - 2 * margin);
  const points = rates.map((rate, index) => `${x(index).toFixed(1)},${y(rate).toFixed(1)}`);
  return `<svg viewBox="0 0 ${width} ${height}" width="${width}" role="img" aria-label="Pass rate trend, 0 to 100%">
<polyline fill="none" stroke="currentColor" stroke-width="2" points="${points.join(' ')}"/>
${points.map((point, index) => `<circle cx="${point.split(',')[0]}" cy="${point.split(',')[1]}" r="3"><title>${percent(rates[index]!)}</title></circle>`).join('')}
</svg>`;
}

