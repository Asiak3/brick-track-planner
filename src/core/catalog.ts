// All lengths are in studs (1 stud = 8 mm). Screen axes: +x right, +y DOWN,
// so a positive angle turns clockwise (to the right when travelling along +x).

export const CM_PER_STUD = 0.8
export const CURVE_RADIUS = 40
export const CURVE_ANGLE = 22.5
export const FLEX_LENGTH = 4
/**
 * Largest bend of one flex segment in degrees: 4 studs on the radius of a curve (4 / 40 rad). LEGO gives no
 * figure; macfreek.nl (5.73°), trackplanner.io (5.625°) and transponderings.blog agree on a radius of 40 studs.
 */
export const FLEX_BEND = 5.7
/** Sleeper half-width: every track is 8 studs wide. */
export const HALF_WIDTH = 4

export const PIECE_TYPES = ['straight', 'curve', 'flex', 'switchL', 'switchR', 'crossing', 'ramp', 'cross', 'dcross'] as const
export type PieceType = (typeof PIECE_TYPES)[number]
export type Counts = Record<PieceType, number>

export const emptyCounts = (): Counts =>
  ({ straight: 0, curve: 0, flex: 0, switchL: 0, switchR: 0, crossing: 0, ramp: 0, cross: 0, dcross: 0 })

/** Physical parts used by one placed piece. The crossing is a road built around a normal straight. */
export const CONSUMES: Record<PieceType, Partial<Counts>> = {
  straight: { straight: 1 },
  curve: { curve: 1 },
  flex: { flex: 1 },
  switchL: { switchL: 1 },
  switchR: { switchR: 1 },
  crossing: { crossing: 1, straight: 1 },
  ramp: { ramp: 1 },
  cross: { cross: 1 },
  dcross: { dcross: 1 },
}

export type ToolId = 'straight' | 'curveL' | 'curveR' | 'switchL' | 'switchR' | 'flex' | 'crossing' | 'ramp' | 'cross' | 'dcross'
export interface Tool {
  id: ToolId
  type: PieceType
  /** Port that joins the active end, and the port that becomes the next active end. */
  entry: number
  exit: number | null
  key: string
}

// Left and right curves are the same physical part, entered from opposite ends.
export const TOOLS: Tool[] = [
  { id: 'straight', type: 'straight', entry: 0, exit: 1, key: 'w' },
  { id: 'curveL', type: 'curve', entry: 1, exit: 0, key: 'a' },
  { id: 'curveR', type: 'curve', entry: 0, exit: 1, key: 'd' },
  { id: 'switchL', type: 'switchL', entry: 0, exit: 1, key: 'q' },
  { id: 'switchR', type: 'switchR', entry: 0, exit: 1, key: 'e' },
  { id: 'flex', type: 'flex', entry: 0, exit: 1, key: 'f' },
  { id: 'crossing', type: 'crossing', entry: 0, exit: 1, key: 'c' },
  { id: 'ramp', type: 'ramp', entry: 0, exit: null, key: 'x' },
  { id: 'cross', type: 'cross', entry: 0, exit: 1, key: 't' },
  { id: 'dcross', type: 'dcross', entry: 0, exit: 1, key: 'b' },
]

export interface LegoSet {
  id: string
  name: string
  year: number
  /** Theme, when it is not City. */
  theme?: string
  parts: Partial<Counts>
}

// Track contents from the Rebrickable catalogue (downloaded 2026-12-30).
// The 2025+ straight/curve moulds (7389, 2827) count as ordinary straights/curves, and so do
// the special straights with a lever (7442) or re-railer (2824).
// A level crossing is built from ordinary bricks, so parts lists do not show it: these come from
// set descriptions and reviews (looked up 2027-01-01). Some are only ramps, without barriers.
export const SETS: LegoSet[] = [
  { id: '60205', name: 'Tracks', year: 2018, parts: { straight: 8, curve: 4, flex: 8 } },
  { id: '60238', name: 'Switch Tracks', year: 2018, parts: { curve: 4, switchL: 1, switchR: 1 } },
  { id: '60335', name: 'Train Station', year: 2022, parts: { straight: 4, crossing: 1, ramp: 2 } },
  { id: '60336', name: 'Freight Train', year: 2022, parts: { straight: 16, curve: 16, switchR: 1 } },
  { id: '60337', name: 'Express Passenger Train', year: 2022, parts: { straight: 8, curve: 16 } },
  { id: '60423', name: 'Downtown Streetcar and Station', year: 2024, parts: { straight: 4, ramp: 2 } },
  { id: '60469', name: 'Central Train Station', year: 2025, parts: { straight: 2, ramp: 2 } },
  { id: '60470', name: 'Explorer Train', year: 2025, parts: { straight: 6, curve: 16 } },
  { id: '60473', name: 'The City Tower', year: 2025, parts: { straight: 2, ramp: 2 } },
  { id: '60506', name: 'Classic Beach Tram', year: 2026, parts: { straight: 2, ramp: 1 } },
  { id: '60508', name: 'Police Train Heist', year: 2026, parts: { straight: 6, curve: 16, crossing: 1 } },
  { id: '60509', name: 'Harbor Freight Train', year: 2026, parts: { straight: 4, ramp: 1 } },
  { id: '60511', name: 'Vintage Steam Train', year: 2026, parts: { straight: 4, ramp: 1 } },
  { id: '60197', name: 'Passenger Train', year: 2018, parts: { straight: 4, curve: 16 } },
  { id: '60198', name: 'Cargo Train', year: 2018, parts: { straight: 16, curve: 16, switchL: 1, crossing: 1 } },
  { id: '60098', name: 'Heavy-Haul Train', year: 2015, parts: { straight: 12, curve: 16, crossing: 1 } },
  { id: '60050', name: 'Train Station', year: 2014, parts: { straight: 4 } },
  { id: '60051', name: 'High-Speed Passenger Train', year: 2014, parts: { straight: 4, curve: 16, crossing: 1 } },
  { id: '60052', name: 'Cargo Train', year: 2014, parts: { straight: 8, curve: 20, switchL: 1, switchR: 1 } },
  { id: '7499', name: 'Flexible and Straight Tracks', year: 2011, parts: { straight: 8, flex: 16 } },
  { id: '3677', name: 'Red Cargo Train', year: 2011, parts: { straight: 8, curve: 16, flex: 16 } },
  { id: '7936', name: 'Level Crossing', year: 2010, parts: { straight: 4, crossing: 1 } },
  { id: '7937', name: 'Train Station', year: 2010, parts: { straight: 4 } },
  { id: '7938', name: 'Passenger Train', year: 2010, parts: { curve: 16, flex: 16 } },
  { id: '7939', name: 'Cargo Train', year: 2010, parts: { straight: 8, curve: 16, flex: 16, switchL: 1, switchR: 1 } },
  { id: '8867', name: 'Flexible Train Track', year: 2009, parts: { flex: 64 } },
  { id: '7997', name: 'Train Station', year: 2007, parts: { straight: 4 } },
  { id: '7996', name: 'Double Crossover Track', year: 2007, parts: { dcross: 1 } },
  { id: '7895', name: 'Switching Tracks', year: 2006, parts: { curve: 4, switchL: 1, switchR: 1 } },
  { id: '7896', name: 'Straight and Curved Rails', year: 2006, parts: { straight: 8, curve: 8 } },
  { id: '7897', name: 'Passenger Train', year: 2006, parts: { straight: 4, curve: 16 } },
  { id: '7898', name: 'Cargo Train Deluxe', year: 2006, parts: { straight: 8, curve: 20, switchL: 1, switchR: 1, crossing: 1 } },
  { id: '10254', name: 'Winter Holiday Train', year: 2016, theme: 'Christmas', parts: { curve: 16 } },
  { id: '10259', name: 'Winter Village Station', year: 2017, theme: 'Christmas', parts: { straight: 4 } },
  { id: '10361', name: 'Holiday Express Train', year: 2025, theme: 'Christmas', parts: { curve: 16 } },
  { id: '71044', name: 'Disney Train and Station', year: 2019, theme: 'Disney', parts: { straight: 4, curve: 16 } },
  { id: '76423', name: 'Hogwarts Express & Hogsmeade Station', year: 2023, theme: 'Harry Potter', parts: { straight: 4, ramp: 2 } },
  { id: '70424', name: 'Ghost Train Express', year: 2019, theme: 'Hidden Side', parts: { straight: 4, ramp: 1 } },
  { id: '79111', name: 'Constitution Train Chase', year: 2013, theme: 'The Lone Ranger', parts: { straight: 4, curve: 16 } },
  { id: '79110', name: 'Silver Mine Shootout', year: 2013, theme: 'The Lone Ranger', parts: { straight: 2 } },
  { id: '910002', name: 'Studgate Train Station', year: 2023, theme: 'BrickLink Designer Program', parts: { straight: 6 } },
  { id: '910034', name: 'Brick Cross', year: 2024, theme: 'BrickLink Designer Program', parts: { straight: 3 } },
  { id: '910044', name: 'Wild West Train', year: 2025, theme: 'BrickLink Designer Program', parts: { straight: 8 } },
  { id: '910066', name: 'Brick Railroad Locomotive', year: 2026, theme: 'BrickLink Designer Program', parts: { straight: 4 } },
  { id: '4519', name: 'Rail Crossing (9V)', year: 1999, parts: { cross: 1 } },
]
