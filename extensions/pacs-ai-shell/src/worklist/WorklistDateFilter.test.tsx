import React, { useState } from 'react';
import moment from 'moment';
import i18n from 'i18next';
import 'react-dates/initialize';
import { fireEvent, render, screen } from '@testing-library/react';
import { WorklistDateFilter } from './WorklistDateFilter';

jest.mock('react-i18next', () => ({
  useTranslation: () => {
    const { language } = jest.requireActual('i18next');
    const texts = jest.requireActual(
      `@pacs-ai/extension-core/src/locales/${language}/StudyList.json`
    );
    return {
      t: (key: string, options: Record<string, unknown> = {}) =>
        String(texts[key]).replace(/\{\{(\w+)\}\}/g, (_match, name) => String(options[name])),
    };
  },
}));

const onInvalidChange = jest.fn();
const isInvalid = () => onInvalidChange.mock.calls.at(-1)?.[0];

function Filter({ showErrors = false }) {
  const [dates, setDates] = useState({
    startDate: moment('2026-12-01'),
    endDate: moment('2026-12-26'),
  });
  return (
    <WorklistDateFilter
      {...dates}
      onDatesChange={setDates}
      onClear={() => setDates({ startDate: null, endDate: null })}
      onInvalidChange={onInvalidChange}
      showErrors={showErrors}
    />
  );
}

const field = (name: 'Start' | 'End') =>
  document.getElementById(`Filter${name}Date`) as HTMLInputElement;
const type = (name: 'Start' | 'End', value: string) => {
  fireEvent.focus(field(name));
  fireEvent.change(field(name), { target: { value } });
};
const invalid = (name: 'Start' | 'End') => field(name).getAttribute('aria-invalid') === 'true';

const { language } = i18n;
beforeEach(() => {
  i18n.language = 'en-US';
  onInvalidChange.mockClear();
});
afterAll(() => {
  i18n.language = language;
});

test('an impossible date is marked as invalid until it is corrected', () => {
  render(<Filter />);
  expect(field('Start').value).toBe('12/01/2026');
  expect(invalid('Start')).toBe(false);

  type('Start', '02/31/2026');
  expect(field('Start').value).toBe('02/31/2026');
  expect(invalid('Start')).toBe(true);
  expect(invalid('End')).toBe(false);
  expect(isInvalid()).toBe(true);
  const error = screen.getByRole('alert');
  expect(error.textContent).toContain('MM/DD/YYYY');
  expect(field('Start').getAttribute('aria-describedby')).toBe(error.id);

  type('Start', '02/28/2026');
  expect(invalid('Start')).toBe(false);
  expect(field('Start').getAttribute('aria-describedby')).toBeNull();
  expect(isInvalid()).toBe(false);
  expect(screen.queryByRole('alert')).toBeNull();
});

test('a date that is still being typed cannot be searched, but is not called an error', () => {
  const { rerender } = render(<Filter />);
  type('Start', '02/2');
  expect(invalid('Start')).toBe(false);
  expect(isInvalid()).toBe(true);
  // The user searched.
  rerender(<Filter showErrors />);
  expect(invalid('Start')).toBe(true);
});

test('an end date before the start date, or one empty field, is not a range', () => {
  render(<Filter showErrors />);
  type('End', '11/01/2026');
  expect(invalid('End')).toBe(true);
  type('End', '');
  expect(invalid('End')).toBe(true);
  expect(isInvalid()).toBe(true);
});

test('clearing the dates clears a date that was not valid too', () => {
  render(<Filter />);
  type('End', '13/45/2026');
  fireEvent.click(screen.getByRole('button', { name: 'Clear dates' }));
  expect(field('Start').value).toBe('');
  expect(field('End').value).toBe('');
  expect(isInvalid()).toBe(false);
  expect(screen.queryByRole('alert')).toBeNull();
});

test.each([
  ['fr', 'JJ/MM/AAAA', 'Date de début', 'Date de fin'],
  ['en-US', 'Start Date', 'Start Date', 'End Date'],
])('the empty fields of a %s viewer', (viewer, placeholder, start, end) => {
  i18n.language = viewer;
  render(<Filter />);
  type('Start', '');
  type('End', '');
  expect(field('Start').placeholder).toBe(placeholder);
  expect(field('Start').getAttribute('aria-label')).toBe(start);
  expect(field('End').getAttribute('aria-label')).toBe(end);
  expect(isInvalid()).toBe(false);
});
