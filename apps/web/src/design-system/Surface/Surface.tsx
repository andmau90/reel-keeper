import type { HTMLAttributes } from 'react';
import './Surface.css';

interface SurfaceProps extends HTMLAttributes<HTMLElement> {
  as?: 'div' | 'section' | 'article' | 'aside';
  padding?: 'none' | 'md' | 'lg';
}

/** Padded container card; `as` selects the rendered element. */
export const Surface = ({
  as: Element = 'div',
  padding = 'lg',
  className = '',
  ...props
}: SurfaceProps) => (
  <Element
    {...props}
    className={`ds-surface ds-surface--${padding} ${className}`.trim()}
  />
);
