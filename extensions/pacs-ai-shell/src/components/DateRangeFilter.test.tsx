import React, { useState } from 'react';
import moment from 'moment';
import i18n from 'i18next';
import 'react-dates/initialize';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { DateRangeFilter } from './DateRangeFilter';

jest.mock('react-i18next', () => ({
  useTranslation: () => {
    const { language } = jest.requireActual('i18next');
    const texts = jest.requireActual(
      `@pacs-ai/extension-core/src/locales/${language.startsWith('fr') ? 'fr' : 'en-US'}/StudyList.json`
    );
    return {
      t: (key: string, options: Record<string, unknown> = {}) =>
        String(texts[key]).replace(/\{\{(\w+)\}\}/g, (_match, name) => String(options[name])),
    };
  },
}));

const onInvalidChange = jest.fn();
const isInvalid = () => onInvalidChange.mock.calls.at(-1)?.[0];

const onDates = jest.fn();
const searched = () =>
  ['startDate', 'endDate'].map(
    name => onDates.mock.calls.at(-1)?.[0][name]?.format('YYYY-MM-DD') ?? null
  );
let restore: (start: string, end: string) => void;

function Filter({ showErrors = false }) {
  const [dates, setDates] = useState({
    startDate: moment('2026-12-01'),
    endDate: moment('2026-12-26'),
  });
  restore = (start, end) => setDates({ startDate: moment(start), endDate: moment(end) });
  return (
    <DateRangeFilter
      {...dates}
      onDatesChange={next => {
        onDates(next);
        setDates(next);
      }}
      onInvalidChange={onInvalidChange}
      showErrors={showErrors}
    />
  );
}

const field = (name: 'Start' | 'End') =>
  document.getElementById(`Filter${name}Date`) as HTMLInputElement;
const type = (name: 'Start' | 'End', value: string) => {
  act(() => field(name).focus());
  fireEvent.change(field(name), { target: { value } });
};
const invalid = (name: 'Start' | 'End') => field(name).getAttribute('aria-invalid') === 'true';

const { language } = i18n;
beforeEach(() => {
  i18n.language = 'en-US';
  onInvalidChange.mockClear();
  onDates.mockClear();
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

const values = () => [field('Start').value, field('End').value];
const leave = () => {
  act(() => (document.activeElement as HTMLElement).blur());
  fireEvent.mouseDown(document.body);
};

test.each(['fr', 'fr-CA', 'fr-FR'])('day and month are never swapped for %s', viewer => {
  i18n.language = viewer;
  render(<Filter />);
  expect(values()).toEqual(['01/12/2026', '26/12/2026']);
  type('Start', '05/12/2026');
  expect(searched()).toEqual(['2026-12-05', '2026-12-26']);
  onDates.mockClear();
  for (const text of ['12/25/2026', '02/28/2026']) {
    type('Start', text);
    expect(field('Start').value).toBe(text);
    expect(invalid('Start')).toBe(true);
    expect(isInvalid()).toBe(true);
    expect(screen.getByRole('alert').textContent).toContain('JJ/MM/AAAA');
  }
  expect(onDates).not.toHaveBeenCalled();
});

test.each([
  ['fr', '1/2/2026', '2026-02-01', '01/02/2026'],
  ['en-US', '1/2/2026', '2026-01-02', '01/02/2026'],
  ['en-US', '02/29/2024', '2024-02-29', '02/29/2024'],
])('a day or month of one digit (%s, %s)', (viewer, text, day, shown) => {
  i18n.language = viewer;
  render(<Filter />);
  type('Start', text);
  // Not rewritten under the hands of who types.
  expect(field('Start').value).toBe(text);
  expect(searched()).toEqual([day, '2026-12-26']);
  expect(isInvalid()).toBe(false);
  leave();
  expect(field('Start').value).toBe(shown);
});

test('the end may be typed before the start', () => {
  render(<Filter />);
  type('End', '11/15/2026');
  expect(isInvalid()).toBe(true);
  type('Start', '11/01/2026');
  expect(values()).toEqual(['11/01/2026', '11/15/2026']);
  expect(isInvalid()).toBe(false);
  expect(invalid('End')).toBe(false);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(searched()).toEqual(['2026-11-01', '2026-11-15']);
});

test('an end before the start is said once both fields are left', () => {
  render(<Filter />);
  type('End', '11/15/2026');
  expect(screen.queryByRole('alert')).toBeNull();
  leave();
  expect(invalid('End')).toBe(true);
  expect(values()).toEqual(['12/01/2026', '11/15/2026']);
});

test('a later start picked in the calendar empties the end without an error', () => {
  render(<Filter />);
  type('End', '12/15/2026');
  act(() => field('Start').focus());
  fireEvent.click(screen.getByRole('button', { name: /December 20, 2026/ }));
  expect(values()).toEqual(['12/20/2026', '']);
  expect(invalid('End')).toBe(false);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(isInvalid()).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /December 24, 2026/ }));
  expect(values()).toEqual(['12/20/2026', '12/24/2026']);
  expect(searched()).toEqual(['2026-12-20', '2026-12-24']);
  expect(isInvalid()).toBe(false);
  expect(document.querySelector('.DayPicker')).toBeNull();
  expect(document.activeElement).toBe(field('End'));
});

test('dates set by the page replace a text that was not valid', () => {
  render(<Filter />);
  type('Start', '02/31/2026');
  act(() => restore('2026-10-01', '2026-10-02'));
  expect(values()).toEqual(['10/01/2026', '10/02/2026']);
  expect(isInvalid()).toBe(false);
});

test('a change of language writes the same days in the new format', () => {
  const { rerender } = render(<Filter />);
  type('Start', '2/1/2026');
  i18n.language = 'fr';
  rerender(<Filter />);
  expect(values()).toEqual(['01/02/2026', '26/12/2026']);
  type('End', '3/2/2026');
  expect(searched()).toEqual(['2026-02-01', '2026-02-03']);
});

test('the calendar closes with Escape and opens again with a click or the down arrow', () => {
  render(<Filter />);
  const isOpen = () => document.querySelector('.DayPicker') !== null;
  act(() => field('Start').focus());
  expect(isOpen()).toBe(true);
  fireEvent.keyDown(field('Start'), { key: 'Escape' });
  expect(isOpen()).toBe(false);
  fireEvent.click(field('Start'));
  expect(isOpen()).toBe(true);
  fireEvent.keyDown(field('Start'), { key: 'Escape' });
  fireEvent.keyDown(field('Start'), { key: 'ArrowDown' });
  expect(isOpen()).toBe(true);
  fireEvent.mouseDown(document.body);
  expect(isOpen()).toBe(false);
});
