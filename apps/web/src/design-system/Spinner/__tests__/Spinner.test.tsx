// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { render } from '@testing-library/react';
import { Spinner } from '../Spinner';

it('is decorative so the owning status or button supplies the announcement', () => {
  const { container } = render(<Spinner />);
  expect(container.firstChild).toHaveAttribute('aria-hidden', 'true');
});
