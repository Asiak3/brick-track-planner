import { expect, it } from 'vitest'
import { SETS } from './catalog'

it('knows which sets come with a level crossing', () =>
  expect(SETS.filter(s => s.parts.crossing).map(s => s.id).sort()).toEqual(['60051', '60098', '60198', '60335', '60508', '7898', '7936']))
