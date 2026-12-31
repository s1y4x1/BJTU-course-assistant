function formatLauncherCount(count) {
  if (count < 10000) return String(count);
  const [scale, suffix] = count >= 999950 ? [1e6, 'M'] : [1e3, 'K'];
  return Number((count / scale).toFixed(1)) + suffix;
}
