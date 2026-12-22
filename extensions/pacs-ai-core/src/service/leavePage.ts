/**
 * Every full page load that ends or replaces a session goes through here. From
 * then on nothing is sent with a session from this document (pageSession.ts).
 */
export const page = {
  leaving: false,
  replace: (url: string): void => window.location.replace(url),
  reload: (): void => window.location.reload(),
};

export function leavePage(navigate: () => void): void {
  // The first reason to leave wins; a second navigation would replace it.
  if (!page.leaving) {
    page.leaving = true;
    navigate();
  }
}

export const leaveTo = (url: string): void => leavePage(() => page.replace(url));
