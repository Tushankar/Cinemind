import { ThinkingOrb, type ThinkingOrbProps } from 'thinking-orbs';

/** The orb paints on a canvas and reads hex only, so this repeats --accent. Change both together. */
const AMBER = '#eeb15b';

/** Shown while something is being worked out. Always beside words that say what. */
export const Orb = ({ state, small = false }: { state: NonNullable<ThinkingOrbProps['state']>; small?: boolean }) => (
  <span aria-hidden className={small ? 'grid size-10 shrink-0 place-content-center overflow-hidden [&>canvas]:max-w-none [&>canvas]:scale-[0.625]' : 'grid place-items-center'}>
    <ThinkingOrb state={state} size={64} theme="dark" color={AMBER} dotSize={small ? 1.5 : 1.1} />
  </span>
);
