const isObject = value => typeof value === 'object' && value !== null;

const isValidSeries = series =>
  isObject(series) &&
  Array.isArray(series.points) &&
  series.points.every(point => Array.isArray(point) && point.length >= 2);

export const isValidChartData = chartData =>
  isObject(chartData) &&
  isObject(chartData.axis) &&
  isObject(chartData.axis.x) &&
  isObject(chartData.axis.y) &&
  Array.isArray(chartData.series) &&
  chartData.series.every(isValidSeries);
