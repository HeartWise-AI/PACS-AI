import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import StudyRowDisclosure from './StudyRowDisclosure';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: () => 'Détails de l’examen' }) }));

test('offers a localized native disclosure with expanded state and independent row click', () => {
  const toggle = jest.fn();
  const rowClick = jest.fn();
  const { rerender } = render(
    <div onClick={rowClick}>
      <StudyRowDisclosure
        expanded={false}
        controls="synthetic-details"
        onToggle={toggle}
      >
        Synthetic patient
      </StudyRowDisclosure>
    </div>
  );
  const button = screen.getByRole('button', { name: /Synthetic patient.*Détails de l’examen/ });
  expect(button.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(button);
  expect(toggle).toHaveBeenCalledTimes(1);
  expect(rowClick).not.toHaveBeenCalled();
  rerender(
    <StudyRowDisclosure
      expanded
      controls="synthetic-details"
      onToggle={toggle}
    >
      Synthetic patient
    </StudyRowDisclosure>
  );
  expect(button.isConnected).toBe(false);
  expect(screen.getByRole('button').getAttribute('aria-controls')).toBe('synthetic-details');
  expect(screen.getByRole('button').getAttribute('aria-expanded')).toBe('true');
});
