import React, { useEffect, useRef, useState } from 'react';
import { DateRangePicker } from 'react-dates';
import type { Moment } from 'moment';
import { useTranslation } from 'react-i18next';
import { viewerDateInputFormat } from '@pacs-ai/extension-core/src/utils/viewerDate';
import closeInactive from '../assets/pacs/icons/close-inactive.png';

interface Dates {
  startDate: Moment | null;
  endDate: Moment | null;
}

interface WorklistDateFilterProps extends Dates {
  onDatesChange: (dates: Dates) => void;
  onClear: () => void;
  /** True while the fields do not hold a range, or nothing at all: it must not be searched. */
  onInvalidChange: (invalid: boolean) => void;
  /** The user searched: also mark a date that is missing or not typed to its end. */
  showErrors: boolean;
  renderMonthElement?: React.ComponentProps<typeof DateRangePicker>['renderMonthElement'];
}

const START_ID = 'FilterStartDate';
const END_ID = 'FilterEndDate';
const ERROR_ID = 'FilterDateError';
// "12/25/2026"
const WHOLE_DATE_LENGTH = 10;

/** The study dates of the work list search. */
export function WorklistDateFilter({
  startDate,
  endDate,
  onDatesChange,
  onClear,
  onInvalidChange,
  showErrors,
  renderMonthElement,
}: WorklistDateFilterProps) {
  const { t } = useTranslation('StudyList');
  const [focusedInput, setFocusedInput] = useState<'startDate' | 'endDate' | null>(null);
  // react-dates keeps a text it cannot read in its field and only says that there is no date.
  const [typed, setTyped] = useState({ [START_ID]: '', [END_ID]: '' });
  // A new picker is the only way to empty a field with such a text.
  const [pickerKey, setPickerKey] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);

  const isUnread = {
    [START_ID]: !startDate && !!typed[START_ID],
    [END_ID]: !endDate && !!typed[END_ID],
  };
  const isInvalid = isUnread[START_ID] || isUnread[END_ID] || !startDate !== !endDate;
  const isMarked = (id: string, date: Moment | null, isFocused: boolean) =>
    (isUnread[id] && (!isFocused || typed[id].length >= WHOLE_DATE_LENGTH)) ||
    (showErrors && isInvalid && !date);
  const isStartMarked = isMarked(START_ID, startDate, focusedInput === 'startDate');
  const isEndMarked = isMarked(END_ID, endDate, focusedInput === 'endDate');

  useEffect(() => onInvalidChange(isInvalid), [isInvalid, onInvalidChange]);

  // react-dates has no property for these attributes.
  useEffect(() => {
    [[START_ID, isStartMarked] as const, [END_ID, isEndMarked] as const].forEach(
      ([id, isWrong]) => {
        const input = containerRef.current?.querySelector(`#${id}`);
        if (isWrong) {
          input?.setAttribute('aria-invalid', 'true');
          input?.setAttribute('aria-describedby', ERROR_ID);
        } else {
          input?.removeAttribute('aria-invalid');
          input?.removeAttribute('aria-describedby');
        }
      }
    );
  }, [isStartMarked, isEndMarked, pickerKey]);

  const clear = () => {
    setTyped({ [START_ID]: '', [END_ID]: '' });
    setPickerKey(key => key + 1);
    onClear();
  };

  return (
    <div className="w-full flex-1 sm:flex-none md:w-[300px]">
      <div
        ref={containerRef}
        className="pacs-date-range relative w-full"
        onChange={event => {
          const { id, value } = event.target as unknown as HTMLInputElement;
          if (id === START_ID || id === END_ID) {
            setTyped(current => ({ ...current, [id]: value.trim() }));
          }
        }}
      >
        <DateRangePicker
          key={pickerKey}
          displayFormat={viewerDateInputFormat()}
          startDate={startDate}
          startDateId={START_ID}
          startDatePlaceholderText={t('WorklistStartDatePlaceholder')}
          startDateAriaLabel={t('WorklistStartDate')}
          endDate={endDate}
          endDateId={END_ID}
          endDatePlaceholderText={t('WorklistEndDatePlaceholder')}
          endDateAriaLabel={t('WorklistEndDate')}
          onDatesChange={dates => {
            // A field that has a date shows it, and no longer what was typed.
            setTyped(current => ({
              [START_ID]: dates.startDate ? '' : current[START_ID],
              [END_ID]: dates.endDate ? '' : current[END_ID],
            }));
            onDatesChange(dates);
          }}
          focusedInput={focusedInput}
          onFocusChange={setFocusedInput}
          isOutsideRange={() => false}
          renderMonthElement={renderMonthElement}
          minimumNights={0}
        />
        {(startDate || endDate || isUnread[START_ID] || isUnread[END_ID]) && (
          <button
            type="button"
            onClick={clear}
            aria-label={t('WorklistClearDates')}
          >
            <img
              src={closeInactive}
              alt=""
              className="absolute right-[10px] top-1/2 w-4 -translate-y-1/2"
            />
          </button>
        )}
      </div>
      {(isStartMarked || isEndMarked) && (
        <p
          id={ERROR_ID}
          role="alert"
          className="mt-1 text-[13px] text-[#FFB199]"
        >
          {t('WorklistDateInvalid', {
            format: viewerDateInputFormat(),
            defaultValue:
              'Enter valid dates ({{format}}), the end not before the start, or clear both.',
          })}
        </p>
      )}
    </div>
  );
}

export default WorklistDateFilter;
