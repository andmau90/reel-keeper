import { useRef } from 'react';
import type { ReactNode } from 'react';
import { Button } from '../Button/Button';

interface FileButtonProps {
  children: ReactNode;
  /** Receives the selected files; the picker is reset so the same file can be chosen again. */
  onSelect: (files: File[]) => void;
  disabled?: boolean;
  isLoading?: boolean;
  variant?: 'primary' | 'secondary' | 'ghost';
  /** Allows choosing several files at once. */
  multiple?: boolean;
}

/** Button that opens the native file picker. */
export const FileButton = ({
  children,
  onSelect,
  disabled = false,
  isLoading = false,
  variant = 'secondary',
  multiple = false,
}: FileButtonProps) => {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button
        variant={variant}
        disabled={disabled}
        isLoading={isLoading}
        onClick={() => input.current?.click()}
      >
        {children}
      </Button>
      <input
        ref={input}
        type="file"
        multiple={multiple}
        hidden
        data-testid="file-button-input"
        tabIndex={-1}
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = '';
          if (files.length > 0) onSelect(files);
        }}
      />
    </>
  );
};
