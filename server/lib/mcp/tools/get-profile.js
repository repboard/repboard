/**
 * MCP tool: get_profile
 *
 * The one profile field an assistant needs to read a WOD: which weight of a
 * pair such as "43/30 kg" (men's / women's) is the user's. Nothing else
 * from the account (name, email, birthday) is returned.
 */
import db from '../../../db.js';
import { toolResult } from '../_util.js';

/** 'male' or 'female' as set in Profile, else null. */
export function userGender(userId) {
  const gender = db.prepare('SELECT gender FROM users WHERE id = ?').get(userId)?.gender;
  return gender === 'male' || gender === 'female' ? gender : null;
}

export function getProfileCore(userId) {
  const gender = userGender(userId);
  return { gender, rx_weight: gender === 'male' ? 'first' : gender === 'female' ? 'second' : null };
}

export function registerGetProfile(server, { userId }) {
  server.registerTool(
    'get_profile',
    {
      title: 'Get Profile',
      description:
        "Read the user's gender from their profile, to pick their weight from " +
        'a WOD written with two, such as "43/30 kg" or "24/20 in": men\'s ' +
        'first, women\'s second. rx_weight says which is theirs, "first" or ' +
        '"second". Both are null when the profile doesn\'t say: ask which ' +
        'weight they used, never guess.',
      inputSchema: {},
    },
    async () => toolResult(getProfileCore(userId))
  );
}
