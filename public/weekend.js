export function weekend(date) {
  const day = new Date(date + 'T00:00:00Z').getUTCDay();
  return day === 6 ? 'Sat' : day === 0 ? 'Sun' : '';
}

export function samePrices(a, b) {
  return [5, 10, 20, 50, 100].every(weight => {
    const left = a?.bars?.find(bar => bar.weight === weight);
    const right = b?.bars?.find(bar => bar.weight === weight);
    return left && right && ['selling', 'buybackIntact', 'buybackDamaged']
      .every(key => Number.isFinite(left[key]) && left[key] === right[key]);
  });
}

export function weekendNote(row, history) {
  const day = weekend(row.date);
  if (!day || !row.bars?.length) return '';
  const friday = new Date(row.date + 'T00:00:00Z');
  friday.setUTCDate(friday.getUTCDate() - (day === 'Sat' ? 1 : 2));
  const date = friday.toISOString().slice(0, 10);
  const reference = history.find(item => item.date === date);
  if (!reference?.bars?.length) return 'Friday unavailable';
  if (!samePrices(row, reference)) return 'Changed since Friday';
  return row.sourceDate === date ? 'Friday’s prices' : 'Same as Friday';
}
