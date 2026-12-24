import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { setTestLocale } from '../testUtils/chatBoxTranslation';
import { SeriesCarousel } from './SeriesCarousel';

jest.mock('react-i18next', () => ({
  useTranslation: () => require('../testUtils/chatBoxTranslation').useTranslationMock(),
}));

const series = [
  { SeriesInstanceUID: '1.2', modality: 'XA', seriesNumber: 4, seriesDescription: 'Injection' },
] as any;

it('speaks French in a French viewer', () => {
  setTestLocale('fr');
  const remove = jest.fn();
  const { container } = render(
    <SeriesCarousel
      selectedSeries={['1.2']}
      selectedSeriesDetails={series}
      carouselPage={0}
      seriesPerPage={3}
      getCurrentPageItems={() => series}
      goToPrevPage={jest.fn()}
      goToNextPage={jest.fn()}
      onRemoveSeries={remove}
    />
  );
  expect(container.textContent).toContain('Séries choisies (1)');
  expect(container.textContent).toContain('Série 4');
  expect(screen.getByRole('button', { name: 'Séries précédentes' })).not.toBeNull();
  expect(screen.getByRole('button', { name: 'Séries suivantes' })).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Retirer la série 4' }));
  expect(remove).toHaveBeenCalledWith('1.2');
});
