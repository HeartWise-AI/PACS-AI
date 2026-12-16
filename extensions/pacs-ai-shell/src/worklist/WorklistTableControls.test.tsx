import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { WorklistColumnVisibilityMenu, WorklistSortableHeader } from './WorklistTableControls';

test('sortable header exposes direction and requests the selected column', () => {
  const onSort = jest.fn();
  render(
    <table>
      <thead>
        <tr>
          <WorklistSortableHeader
            column="studyDate"
            label="Study date"
            sort={{ key: 'studyDate', direction: 'desc' }}
            onSort={onSort}
          />
        </tr>
      </thead>
    </table>
  );

  expect(screen.getByRole('columnheader').getAttribute('aria-sort')).toBe('descending');
  fireEvent.click(screen.getByRole('button', { name: /Study date/ }));
  expect(onSort).toHaveBeenCalledWith('studyDate');
});

test('column menu keeps patient visible and toggles optional columns', () => {
  const onToggle = jest.fn();
  render(
    <WorklistColumnVisibilityMenu
      availableColumns={['patientName', 'studyDate']}
      labels={{
        patientName: 'Patient',
        patientId: 'MRN',
        studyDate: 'Study date',
        studyDescription: 'Description',
        modalitiesInStudy: 'Modality',
        accessionNumber: 'Accession',
        numberOfStudyRelatedSeries: 'Instances',
        processingStatus: 'Processing',
        processingUpdated: 'Updated',
      }}
      visibleColumns={['patientName', 'studyDate']}
      onToggle={onToggle}
      buttonLabel="Columns"
    />
  );

  expect((screen.getByRole('checkbox', { name: 'Patient' }) as HTMLInputElement).disabled).toBe(
    true
  );
  fireEvent.click(screen.getByRole('checkbox', { name: 'Study date' }));
  expect(onToggle).toHaveBeenCalledWith('studyDate');
});
