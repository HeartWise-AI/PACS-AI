import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { setTestLocale } from '../ChatBox/testUtils/chatBoxTranslation';
import ChatButton from './ChatButton';

jest.mock('react-i18next', () => ({
  useTranslation: () =>
    jest.requireActual('../ChatBox/testUtils/chatBoxTranslation').useTranslationMock(),
}));
jest.mock('../ChatBox', () => ({
  __esModule: true,
  default: ({ isOpen }: { isOpen: boolean }) => <div data-testid="chat-box">{String(isOpen)}</div>,
}));

const grid = {
  EVENTS: { ACTIVE_VIEWPORT_ID_CHANGED: 'active' },
  subscribe: () => ({ unsubscribe: () => {} }),
};
const servicesManager = { services: { viewportGridService: grid } };

describe('ChatButton', () => {
  it.each([
    ['en-US', 'Toggle Chat (Ctrl+/)'],
    ['fr', 'Afficher ou masquer le clavardage (Ctrl+/)'],
  ])('is named in %s', (locale, name) => {
    setTestLocale(locale);
    render(<ChatButton servicesManager={servicesManager} />);
    expect(screen.getByRole('button', { name }).getAttribute('title')).toBe(name);
  });

  it('opens and closes the chat, by click and by Ctrl+/', () => {
    setTestLocale('en-US');
    render(<ChatButton servicesManager={servicesManager} />);
    const button = screen.getByRole('button');
    const expectOpen = (open: string) => {
      expect(button.getAttribute('aria-expanded')).toBe(open);
      expect(screen.getByTestId('chat-box').textContent).toBe(open);
    };
    expectOpen('false');
    fireEvent.click(button);
    expectOpen('true');
    fireEvent.keyDown(document, { key: '/', ctrlKey: true });
    expectOpen('false');
  });
});
