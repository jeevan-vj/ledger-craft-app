import type { ReactNode } from 'react';

type Props = { children: ReactNode };

/** iOS and web screens handle the keyboard themselves. See keyboardLayout.android.tsx. */
export function keyboardLayout({ children }: Props) {
  return <>{children}</>;
}
