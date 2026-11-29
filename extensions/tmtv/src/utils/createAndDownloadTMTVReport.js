import { utils } from '@ohif/core';

const { downloadCsv, formatCSVCell } = utils;

const toCSVRow = cells => cells.map(formatCSVCell).join(',');

export default function createAndDownloadTMTVReport(segReport, additionalReportRows, options = {}) {
  const firstReport = segReport[Object.keys(segReport)[0]];
  const columns = Object.keys(firstReport);
  const csv = [
    toCSVRow(
      columns.map(column =>
        column.toLowerCase().startsWith('namedstats_') ? column.substring(11) : column
      )
    ),
  ];

  Object.values(segReport).forEach(segmentation => {
    const row = [];
    columns.forEach(column => {
      // if it is array then we need to replace , with space to avoid csv parsing error
      row.push(
        segmentation[column] && typeof segmentation[column] === 'object'
          ? Array.isArray(segmentation[column])
            ? segmentation[column].join(' ')
            : segmentation[column].value && Array.isArray(segmentation[column].value)
              ? segmentation[column].value.join(' ')
              : (segmentation[column].value ?? segmentation[column])
          : segmentation[column]
      );
    });
    csv.push(toCSVRow(row));
  });

  csv.push('');
  csv.push('');
  csv.push('');

  csv.push(toCSVRow(['Patient ID', firstReport.PatientID]));
  csv.push(toCSVRow(['Study Date', firstReport.StudyDate]));
  csv.push('');
  additionalReportRows.forEach(({ key, value: values }) => {
    const temp = [];
    temp.push(`${key}`);
    Object.keys(values).forEach(k => {
      temp.push(`${k}`);
      temp.push(`${values[k]}`);
    });

    csv.push(toCSVRow(temp));
  });

  downloadCsv(csv.join('\n'), {
    filename: options.filename ?? `TMTV_Report_${new Date().toISOString().split('T')[0]}.csv`,
  });
}
