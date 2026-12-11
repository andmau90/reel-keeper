// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { createRef } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { Button } from '../Button';

describe('Button', () => {
  it('defaults to a non-submitting button and forwards native props and refs', () => {
    const ref = createRef<HTMLButtonElement>();
    const onClick = vi.fn();
    render(
      <Button
        ref={ref}
        onClick={onClick}
        aria-label="Aggiorna elenco"
        className="layout"
      >
        Aggiorna
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Aggiorna elenco' });
    expect(button).toHaveAttribute('type', 'button');
    expect(button).toHaveClass(
      'ds-button--secondary',
      'ds-button--md',
      'layout',
    );
    expect(ref.current).toBe(button);
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it.each(['primary', 'secondary', 'ghost', 'danger', 'link'] as const)(
    'supports the %s variant and explicit form submission',
    (variant) => {
      render(
        <Button variant={variant} type="submit">
          Salva
        </Button>,
      );
      expect(screen.getByRole('button')).toHaveClass(`ds-button--${variant}`);
      expect(screen.getByRole('button')).toHaveAttribute('type', 'submit');
    },
  );

  it('blocks activation while loading or disabled without losing its accessible label', () => {
    const onClick = vi.fn();
    const { rerender } = render(
      <Button isLoading onClick={onClick}>
        Salvataggio
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Salvataggio' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button.querySelector('.ds-spinner')).toHaveAttribute(
      'aria-hidden',
      'true',
    );
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
    rerender(
      <Button disabled onClick={onClick}>
        Salva
      </Button>,
    );
    fireEvent.click(screen.getByRole('button'));
    expect(onClick).not.toHaveBeenCalled();
    expect(screen.getByRole('button')).not.toHaveAttribute('aria-busy');
  });

  it('supports labelled icon-only actions', () => {
    render(
      <Button size="icon" aria-label="Apri film">
        ›
      </Button>,
    );
    expect(screen.getByRole('button', { name: 'Apri film' })).toHaveClass(
      'ds-button--icon',
    );
  });
});
