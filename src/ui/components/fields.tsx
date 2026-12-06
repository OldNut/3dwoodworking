import { useEffect, useState } from 'react';
import { formatInches, parseLength } from '../../core/units.js';

function parseSigned(text: string): number {
  const t = text.trim();
  if (t.startsWith('-')) return -parseLength(t.slice(1));
  return parseLength(t);
}

/**
 * A length input that shows fractions (2-1/2") and accepts any format parseLength understands.
 * Commits on Enter or when it loses focus. Empty means "use the default" when `optional`.
 */
export function LengthField({
  value,
  onCommit,
  placeholder,
  optional = false,
  allowNegative = false,
  title,
}: {
  value: number | undefined;
  onCommit: (value: number | undefined) => void;
  placeholder?: string;
  optional?: boolean;
  allowNegative?: boolean;
  title?: string;
}) {
  const shown = value === undefined ? '' : formatInches(value);
  const [text, setText] = useState(shown);
  const [error, setError] = useState(false);
  useEffect(() => {
    setText(shown);
    setError(false);
  }, [shown]);

  const commit = () => {
    if (text.trim() === '') {
      if (optional) {
        if (value !== undefined) onCommit(undefined);
        setError(false);
      } else {
        setText(shown);
      }
      return;
    }
    try {
      const v = allowNegative ? parseSigned(text) : parseLength(text);
      if (!allowNegative && v <= 0) throw new Error('must be positive');
      setError(false);
      if (value === undefined || Math.abs(v - value) > 1e-9) onCommit(v);
      else setText(shown);
    } catch {
      setError(true);
    }
  };

  return (
    <input
      className={`field${error ? ' field-error' : ''}`}
      value={text}
      placeholder={placeholder}
      title={error ? 'Try 2-1/2, 2 1/2, 2.5, 30", or 2\'6"' : title}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          setText(shown);
          setError(false);
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

/** A text input that commits on Enter or blur. */
export function TextField({
  value,
  onCommit,
  placeholder,
}: {
  value: string;
  onCommit: (value: string) => void;
  placeholder?: string;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <input
      className="field"
      value={text}
      placeholder={placeholder}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => text !== value && onCommit(text)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          setText(value);
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

export function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="row">
      <span className="row-label">{label}</span>
      <span className="row-value">{children}</span>
    </label>
  );
}
