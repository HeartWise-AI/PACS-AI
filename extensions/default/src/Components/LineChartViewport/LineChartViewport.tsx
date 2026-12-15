import React from 'react';
import { LineChart } from '@ohif/ui-next';
import { isValidChartData } from '../../utils/isValidChartData';

const LineChartViewport = ({ displaySets }) => {
  const chartData = displaySets?.[0]?.instance?.chartData;

  if (!isValidChartData(chartData)) {
    return null;
  }

  const { axis: chartAxis, series: chartSeries } = chartData;

  return (
    <LineChart
      showLegend={true}
      legendWidth={150}
      axis={{
        x: {
          label: chartAxis.x.label,
          indexRef: 0,
          type: 'x',
          range: {
            min: 0,
          },
        },
        y: {
          label: chartAxis.y.label,
          indexRef: 1,
          type: 'y',
        },
      }}
      series={chartSeries}
    />
  );
};

export { LineChartViewport as default };
