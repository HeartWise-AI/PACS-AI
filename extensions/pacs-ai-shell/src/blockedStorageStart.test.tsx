import React from 'react';
import { act, render, screen } from '@testing-library/react';

// Patches 0008 and 0009 of the upstream ledger: both run before the first page. Their packages do
// not export the files.
const { default: migrateOldHotkeyDefinitions } = jest.requireActual(
  '../../../platform/core/src/utils/hotkeys/migrateHotkeys'
);
const { ActiveThemeProvider, useActiveTheme } = jest.requireActual(
  '../../../platform/ui-next/src/contextProviders/ActiveThemeProvider'
);

let theme: { activeTheme: string } & Record<string, (value?: string) => unknown>;
function Page() {
  theme = useActiveTheme();
  return <p>{theme.activeTheme}</p>;
}
const open = () =>
  render(
    <ActiveThemeProvider>
      <Page />
    </ActiveThemeProvider>
  );

afterEach(() => {
  jest.restoreAllMocks();
  localStorage.clear();
});

test('keeps the chosen theme for the next page', () => {
  const { unmount } = open();
  act(() => void theme.setActiveTheme('arctic'));
  unmount();
  open();
  expect(screen.getByText('arctic')).toBeTruthy();
});

test('shows the page and changes the theme in a browser that blocks storage', () => {
  jest.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
    throw new DOMException('blocked', 'SecurityError');
  });
  open();
  expect(screen.getByText('default')).toBeTruthy();
  act(() => void theme.setActiveTheme('arctic'));
  expect(screen.getByText('arctic')).toBeTruthy();
  act(() => void theme.applyCustomTheme('--primary: 10 20% 30%;'));
  expect(screen.getByText('custom')).toBeTruthy();
  act(() => void theme.clearCustomTheme());
  expect(screen.getByText('default')).toBeTruthy();
});

test('the hotkey migration does not stop the start in a browser that blocks storage', () => {
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  jest.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
    throw new DOMException('blocked', 'SecurityError');
  });
  expect(() => migrateOldHotkeyDefinitions({ generateHash: () => '' })).not.toThrow();
});
