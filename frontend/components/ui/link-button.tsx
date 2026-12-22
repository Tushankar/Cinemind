import Link from 'next/link';
import type { ComponentProps } from 'react';
import styles from '@/components/arc/button/button.module.css';
import { GlassPane } from '@/components/glass/pane';
import { cn } from '@/lib/cn';

interface LinkButtonProps extends ComponentProps<typeof Link> {
  variant?: 'primary' | 'secondary' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
}
/** A link that looks and presses exactly like the main button, for going somewhere rather than doing something. */
export const LinkButton = ({ variant = 'primary', size = 'md', className, children, ...props }: LinkButtonProps) => (
  <Link {...props} className={cn(styles.button, styles[variant], styles[size], 'press w-fit', className)}>
    {variant === 'secondary' && <GlassPane />}
    {children}
  </Link>
);
