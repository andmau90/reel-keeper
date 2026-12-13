import type { ReactNode } from 'react';
import './PageHeading.css';

interface PageHeadingProps {
  eyebrow: string;
  title: string;
  description: string;
  /** Optional action area (e.g. a button) shown beside the heading. */
  children?: ReactNode;
}

/** Page title block with eyebrow, description and optional actions. */
export const PageHeading = ({
  eyebrow,
  title,
  description,
  children,
}: PageHeadingProps) => (
  <div className="page-heading">
    <div>
      <span className="page-eyebrow">{eyebrow}</span>
      <h1>{title}</h1>
      <p>{description}</p>
    </div>
    {children && <div className="page-heading-action">{children}</div>}
  </div>
);
