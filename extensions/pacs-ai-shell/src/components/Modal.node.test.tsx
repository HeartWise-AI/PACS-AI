/** @jest-environment node */
import React from 'react';
import { renderToString } from 'react-dom/server';
import Modal from './Modal';

test('renders nothing, without an error, where there is no page', () => {
  expect(typeof document).toBe('undefined');
  expect(renderToString(<Modal isOpen={true}>Content</Modal>)).toBe('');
});
