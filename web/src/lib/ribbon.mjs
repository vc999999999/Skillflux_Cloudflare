// A single continuous family of cubic curves shared by the homepage and the social card.
export const ribbon = Array.from({ length: 58 }, (_, i) => {
  const t = i / 57;
  const bend = Math.sin(Math.PI * t);
  const points = [
    [-100, 315 + 135 * t], [120, 368 + 210 * t], [204, 570 + 52 * t], [510, 464 + 80 * t],
    [912, 320 + 95 * t], [947 + bend * 60, 149 - 126 * t], [1162, 202 - 80 * t],
    [1336, 245 + 20 * t], [1400, 405 - 86 * t], [1550, 276 - 205 * t],
  ].map(point => point.map(value => value.toFixed(1)).join(' '));
  return { d: 'M' + points[0] + ' C' + points.slice(1).join(' '), opacity: (.36 + .62 * bend).toFixed(3) };
});
