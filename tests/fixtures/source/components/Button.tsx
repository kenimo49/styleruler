import { cn } from '../lib/cn';

export function Button({ wide }: { wide?: boolean }) {
  return (
    <button className={cn('rounded-md bg-acc px-4 text-sm', wide && 'w-full')}>
      <span className="text-[length:var(--size-label)] leading-[1.4]">押す</span>
    </button>
  );
}
