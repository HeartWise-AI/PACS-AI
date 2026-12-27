import React from 'react';
import type ReactMarkdown from 'react-markdown';
import { safeLink } from '../utils/citations';

/** Links and images of an answer: only safe addresses open, in a new tab, and no image is loaded. */
export const safeMarkdownComponents: React.ComponentProps<typeof ReactMarkdown>['components'] = {
  a: ({ node: _node, href, children, ...props }) => {
    const link = safeLink(href);
    return link ? (
      <a
        {...props}
        href={link}
        target="_blank"
        rel="noopener noreferrer"
      >
        {children}
      </a>
    ) : (
      <span>{children}</span>
    );
  },
  img: ({ node: _node, alt }) => <span>{alt ? `[Image: ${alt}]` : '[Image omitted]'}</span>,
};
