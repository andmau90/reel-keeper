import type { HTMLAttributes } from 'react';
import './Badge.css';

interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: 'neutral' | 'info' | 'success' | 'warning' | 'danger';
}

/** Small inline label whose colour is chosen by `tone`. */
export const Badge = ({
  tone = 'neutral',
  className = '',
  ...props
}: BadgeProps) => (
  <span
    {...props}
    className={`ds-badge ds-badge--${tone} ${className}`.trim()}
  />
);
