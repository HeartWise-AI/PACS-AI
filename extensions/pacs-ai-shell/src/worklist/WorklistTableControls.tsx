import React from 'react';
import type { WorklistSort, WorklistSortKey } from './sortStudies';
import type { WorklistColumnKey } from './worklistViewPreferences';

export function WorklistSortableHeader({
  column,
  label,
  sort,
  onSort,
  className = '',
}: {
  column: WorklistSortKey;
  label: string;
  sort: WorklistSort;
  onSort: (column: WorklistSortKey) => void;
  className?: string;
}) {
  const active = sort.key === column;
  return (
    <th
      scope="col"
      aria-sort={active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={`px-4 py-3 text-left text-sm font-normal tracking-wider text-white/70 ${className}`}
    >
      <button
        type="button"
        className="hover:text-primary focus-visible:ring-primary inline-flex max-w-full items-center gap-1 rounded text-left focus:outline-none focus-visible:ring-2"
        onClick={() => onSort(column)}
        title={label}
      >
        <span className="truncate">{label}</span>
        <span
          className={active ? 'text-primary' : 'text-white/30'}
          aria-hidden="true"
        >
          {active ? (sort.direction === 'asc' ? '↑' : '↓') : '↕'}
        </span>
      </button>
    </th>
  );
}

export function WorklistColumnVisibilityMenu({
  availableColumns,
  labels,
  visibleColumns,
  onToggle,
  buttonLabel,
  buttonClassName = 'hover:border-primary focus-visible:ring-primary border-white/15 flex h-10 cursor-pointer list-none items-center rounded-lg border bg-white/5 px-3 text-sm text-white focus:outline-none focus-visible:ring-2',
  panelClassName = 'right-0',
  sorting,
  children,
}: {
  availableColumns: readonly WorklistColumnKey[];
  labels: Record<WorklistColumnKey, string>;
  visibleColumns: readonly WorklistColumnKey[];
  onToggle: (column: WorklistColumnKey) => void;
  buttonLabel: string;
  buttonClassName?: string;
  panelClassName?: string;
  /** Sorts by any column from here: those that share one header have no other place. */
  sorting?: {
    sort: WorklistSort;
    onSort: (column: WorklistSortKey) => void;
    label: (column: string) => string;
  };
  /** More lines, under the columns. */
  children?: React.ReactNode;
}) {
  return (
    <details className="relative">
      <summary className={buttonClassName}>{buttonLabel}</summary>
      <div
        className={`border-white/15 absolute z-40 mt-2 min-w-[230px] rounded-lg border bg-[#202420] p-2 shadow-2xl ${panelClassName}`}
      >
        {availableColumns.map(column => {
          const visible = visibleColumns.includes(column);
          const toggle = (
            <label
              key={column}
              className="flex grow cursor-pointer items-center gap-2 rounded px-2 py-2 text-sm text-white hover:bg-white/5"
            >
              <input
                type="checkbox"
                className="accent-primary h-4 w-4"
                checked={visible}
                disabled={column === 'patientName'}
                onChange={() => onToggle(column)}
              />
              <span>{labels[column]}</span>
            </label>
          );
          if (!sorting) {
            return toggle;
          }
          const active = sorting.sort.key === column;
          return (
            <div
              key={column}
              className="flex items-center"
            >
              {toggle}
              <button
                type="button"
                className={`focus-visible:ring-primary h-8 w-8 rounded hover:bg-white/5 focus:outline-none focus-visible:ring-2 disabled:opacity-30 ${active ? 'text-primary' : 'text-white/60'}`}
                disabled={!visible}
                aria-pressed={active}
                aria-label={sorting.label(labels[column])}
                title={sorting.label(labels[column])}
                onClick={() => sorting.onSort(column)}
              >
                {active ? (sorting.sort.direction === 'asc' ? '↑' : '↓') : '↕'}
              </button>
            </div>
          );
        })}
        {children}
      </div>
    </details>
  );
}
