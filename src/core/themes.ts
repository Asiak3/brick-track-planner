// Kept apart from the generator so that the page does not load it; only the worker does.
/** 'pretty' favours loops and shortcuts; 'most' favours using every piece. */
export type Style = 'pretty' | 'most'
/** Family of outlines to start from in the pretty style. 'free' is a plain loop or one with crossings. */
export const THEMES = ['s', 'c', 'corner', 'free'] as const
export type Theme = (typeof THEMES)[number]
