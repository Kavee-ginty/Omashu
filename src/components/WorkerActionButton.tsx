import { useEffect, useRef, useState, type ButtonHTMLAttributes } from 'react';

/** Acknowledges activation without implying that the server saved the action. */
export function WorkerActionButton({ className = 'ops-primary', onClick, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  const [clicked, setClicked] = useState(false);
  const timeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timeout.current), []);
  return <button {...props} className={`${className} ops-worker-action`} data-clicked={clicked || undefined}
    onClick={event => {
      clearTimeout(timeout.current);
      setClicked(true);
      timeout.current = setTimeout(() => setClicked(false), 900);
      onClick?.(event);
    }} />;
}
