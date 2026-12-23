import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import ToolbarAccentButton from './ToolbarAccentButton';

describe('ToolbarAccentButton', () => {
  it('gives every button the same look, whatever its icon and content', () => {
    render(
      <>
        <ToolbarAccentButton
          label="AI models"
          icon={<path d="M4 4h16" />}
          isOpen={false}
        >
          2
        </ToolbarAccentButton>
        <ToolbarAccentButton
          label="Chat"
          icon={<path d="M8 10h.01" />}
          isOpen
        />
      </>
    );
    const [first, second] = screen.getAllByRole('button');
    expect(first.className).toBe(second.className);
    // The toolbar is a flex row: neither the button nor its icon may shrink.
    expect(first.className).toContain('h-10');
    expect(first.className).toContain('shrink-0');
    expect(first.className).toContain('rounded-lg');
    const [firstIcon, secondIcon] = [first, second].map(button => button.querySelector('svg')!);
    expect(firstIcon.getAttribute('class')).toBe(secondIcon.getAttribute('class'));
    expect(firstIcon.getAttribute('class')).toContain('shrink-0');
    expect(firstIcon.getAttribute('stroke-width')).toBe(secondIcon.getAttribute('stroke-width'));
  });

  it('is named by its label, also as tooltip, and says whether it is open', () => {
    const props = { label: 'Chat', icon: <path d="M8 10h.01" /> };
    const { rerender } = render(
      <ToolbarAccentButton
        {...props}
        isOpen={false}
      />
    );
    const button = screen.getByRole('button', { name: 'Chat' });
    expect(button.getAttribute('title')).toBe('Chat');
    expect(button.getAttribute('type')).toBe('button');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(button.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');

    rerender(
      <ToolbarAccentButton
        {...props}
        isOpen
      />
    );
    expect(button.getAttribute('aria-expanded')).toBe('true');
  });

  it('calls onClick only when enabled', () => {
    const onClick = jest.fn();
    const props = { label: 'Chat', icon: <path d="M8 10h.01" />, isOpen: false, onClick };
    const { rerender } = render(<ToolbarAccentButton {...props} />);
    fireEvent.click(screen.getByRole('button'));
    rerender(
      <ToolbarAccentButton
        {...props}
        disabled
      />
    );
    fireEvent.click(screen.getByRole('button'));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
