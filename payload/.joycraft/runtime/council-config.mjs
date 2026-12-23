import { isObject, requireValue } from './identity.mjs';

// The `council:` section of joycraft.yaml. A council is a panel of model CLIs
// that review a spec before implementation, review code after it, or judge a
// UI tournament. Everything is off by default: no members, every stage off.

/** A member that is whatever app runs the council: its own subagent, on its own model. */
export const native = 'native';
export const councilHosts = Object.freeze(['claude', 'codex', 'agy', 'opencode', 'pi', 'omp', 'copilot', native]);
/** The only hosts that may join from another host: their isolation is proven live. */
export const outsideHosts = Object.freeze(['claude', 'codex', 'agy']);
export const efforts = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']);
/** Joycraft's installer calls Antigravity `antigravity`; its CLI is `agy`. */
export const hostName = host => (host === 'antigravity' ? 'agy' : host);
export const stageNames = Object.freeze(['spec', 'code', 'ui']);
export const stageModes = Object.freeze(['off', 'high-risk', 'always']);
/** Who sits when nobody is named: every member, or only the app the agent is in. */
export const seatChoices = Object.freeze(['all', native]);
export const brackets = Object.freeze(['single', 'round-robin']);
export const judges = Object.freeze(['council-then-user', 'user', 'council']);

export const councilDefaults = Object.freeze({
  members: Object.freeze([]),
  stages: Object.freeze({ spec: 'off', code: 'off', ui: 'off' }),
  seats: Object.freeze({ spec: 'all', code: 'all', ui: 'all' }),
  escalateAfterFailures: 2,
  tournament: Object.freeze({ contestants: 3, bracket: 'single', judge: 'council-then-user' }),
  saved: Object.freeze({}),
  limits: Object.freeze({ maxMembers: 5, timeout: 900, packetKB: 1024 }),
});

const file = 'joycraft.yaml';
const keys = ['members', 'stages', 'seats', 'escalateAfterFailures', 'tournament', 'saved', 'limits'];
const savedKeys = ['about', 'stage', 'question', 'members', 'contestants', 'bracket', 'judge'];
const has = (object, key) => Object.hasOwn(object ?? {}, key);

function wholeNumber(value, label, min, max) {
  requireValue(Number.isInteger(value) && value >= min && value <= max, `${file}: ${label} must be a whole number from ${min} to ${max}, not ${JSON.stringify(value)}`);
  return value;
}

function oneOf(value, list, label) {
  requireValue(list.includes(value), `${file}: ${label} must be one of ${list.join(', ')}, not ${JSON.stringify(value)}`);
  return value;
}

/** A member's unique name: its host, or host-model when the same host sits twice. */
export const memberName = member => member.name ?? (member.model ? `${member.host}-${member.model}` : member.host).replace(/[^\w.-]+/g, '-');

/** A list of members. In a saved council a word can name a member of council.members. */
function readMembers(parsed, label, maxMembers, known = []) {
  requireValue(Array.isArray(parsed), `${file}: ${label} must be a list; each item has host and an optional model and effort`);
  const names = new Set();
  const members = parsed.map((entry, index) => {
    const item = `${label} item ${index + 1}`;
    const saved = typeof entry === 'string' && (known.find(member => memberName(member) === entry) ?? known.find(member => member.host === hostName(entry)));
    const member = saved || (typeof entry === 'string' ? { host: entry } : entry);
    requireValue(isObject(member), `${file}: ${item} must be a host name or a map with host and model`);
    for (const key of Object.keys(member)) requireValue(['host', 'model', 'effort', 'name'].includes(key), `${file}: unknown setting ${item}.${key}; use host, model, effort and name`);
    requireValue(typeof entry !== 'string' || !label.startsWith('council.saved') || councilHosts.includes(hostName(member.host)), `${file}: ${item} names ${JSON.stringify(entry)}, which is not in council.members (${known.map(memberName).join(', ') || 'none'}) and not a host (${councilHosts.join(', ')})`);
    const host = oneOf(hostName(member.host), councilHosts, `${item}.host`);
    if (member.effort != null) oneOf(member.effort, efforts, `${item}.effort`);
    requireValue(member.model == null || (typeof member.model === 'string' && /^\w[\w./:@-]*$/.test(member.model)), `${file}: ${item}.model must be a model id with no spaces, not ${JSON.stringify(member.model)}`);
    requireValue(member.name == null || (typeof member.name === 'string' && /^\w[\w.-]{0,39}$/.test(member.name)), `${file}: ${item}.name may use only letters, digits, dot, dash and underscore, and starts with a letter or digit`);
    const clean = { host, ...(member.model ? { model: member.model } : {}), ...(member.effort ? { effort: member.effort } : {}), ...(member.name ? { name: member.name } : {}) };
    const name = memberName(clean);
    // Two native members are two subagents; a run numbers them.
    requireValue(!names.has(name) || name === native, `${file}: ${label} has ${name} twice; give one a different model or a name`);
    names.add(name);
    return clean;
  });
  requireValue(members.length <= maxMembers, `${file}: ${label} has ${members.length} members; council.limits.maxMembers is ${maxMembers}`);
  return members;
}

/** council.saved: councils that the person starts again by name. */
function readSaved(parsed, council) {
  requireValue(isObject(parsed), `${file}: council.saved must be a map of names`);
  return Object.fromEntries(Object.entries(parsed).map(([name, entry]) => {
    const label = `council.saved.${name}`;
    requireValue(/^[a-z0-9][\w-]{0,39}$/i.test(name), `${file}: ${label}: a name starts with a letter or digit, and has at most 40 letters, digits, dashes and underscores`);
    requireValue(isObject(entry), `${file}: ${label} must be a map with stage`);
    for (const key of Object.keys(entry)) requireValue(savedKeys.includes(key), `${file}: unknown setting ${label}.${key}; use ${savedKeys.join(', ')}`);
    const saved = { stage: oneOf(entry.stage, [...stageNames, 'build'], `${label}.stage`) };
    for (const key of ['about', 'question']) if (entry[key] != null) {
      requireValue(typeof entry[key] === 'string' && entry[key].trim(), `${file}: ${label}.${key} must be text`);
      saved[key] = entry[key].trim();
    }
    if (entry.members != null) saved.members = readMembers(entry.members, `${label}.members`, council.limits.maxMembers, council.members);
    requireValue(saved.stage === 'build' || (saved.members ?? council.members).length > 0 || (!saved.members && council.seats[saved.stage] === native), saved.members && council.members.length ? `${file}: ${label}.members is empty; add members, or remove the line to use council.members` : `${file}: ${label} has no members; add them there or under council.members`);
    for (const key of ['contestants', 'bracket', 'judge']) requireValue(entry[key] == null || ['ui', 'build'].includes(saved.stage), `${file}: ${label}.${key} works only with stage ui or build`);
    if (entry.contestants != null) saved.contestants = wholeNumber(entry.contestants, `${label}.contestants`, 2, 8);
    if (entry.bracket != null) saved.bracket = oneOf(entry.bracket, brackets, `${label}.bracket`);
    if (entry.judge != null) saved.judge = oneOf(entry.judge, judges, `${label}.judge`);
    return [name, saved];
  }));
}

/** Validate the parsed `council:` map and fill defaults. Every error names the setting. */
export function readCouncil(parsed) {
  if (parsed == null) return structuredClone(councilDefaults);
  requireValue(isObject(parsed), `${file}: council must be a map`);
  for (const key of Object.keys(parsed)) requireValue(keys.includes(key), `${file}: unknown setting council.${key}; known settings are ${keys.join(', ')}`);
  const council = structuredClone(councilDefaults);

  if (parsed.limits != null) {
    requireValue(isObject(parsed.limits), `${file}: council.limits must be a map of maxMembers, timeout and packetKB`);
    for (const key of Object.keys(parsed.limits)) requireValue(has(councilDefaults.limits, key), `${file}: unknown setting council.limits.${key}`);
    if (has(parsed.limits, 'maxMembers')) council.limits.maxMembers = wholeNumber(parsed.limits.maxMembers, 'council.limits.maxMembers', 1, 9);
    if (has(parsed.limits, 'timeout')) council.limits.timeout = wholeNumber(parsed.limits.timeout, 'council.limits.timeout (seconds per member)', 30, 7200);
    if (has(parsed.limits, 'packetKB')) council.limits.packetKB = wholeNumber(parsed.limits.packetKB, 'council.limits.packetKB', 16, 16384);
  }

  if (parsed.members != null) council.members = readMembers(parsed.members, 'council.members', council.limits.maxMembers);

  if (parsed.stages != null) {
    requireValue(isObject(parsed.stages), `${file}: council.stages must be a map of spec, code and ui`);
    for (const [key, value] of Object.entries(parsed.stages)) {
      requireValue(stageNames.includes(key), `${file}: unknown stage council.stages.${key}; stages are ${stageNames.join(', ')}`);
      // YAML reads a bare `off` as the string "off"; false means off too.
      council.stages[key] = value === false ? 'off' : oneOf(value, stageModes, `council.stages.${key}`);
    }
  }

  if (parsed.seats != null) {
    const seats = typeof parsed.seats === 'string' ? Object.fromEntries(stageNames.map(stage => [stage, parsed.seats])) : parsed.seats;
    requireValue(isObject(seats), `${file}: council.seats must be all, native, or a map of spec, code and ui`);
    for (const [key, value] of Object.entries(seats)) {
      requireValue(stageNames.includes(key), `${file}: unknown stage council.seats.${key}; stages are ${stageNames.join(', ')}`);
      council.seats[key] = oneOf(value, seatChoices, `council.seats.${key}`);
    }
  }

  if (parsed.saved != null) council.saved = readSaved(parsed.saved, council);

  if (has(parsed, 'escalateAfterFailures')) {
    const value = parsed.escalateAfterFailures;
    council.escalateAfterFailures = value === 'off' || value === false ? 0 : wholeNumber(value, 'council.escalateAfterFailures (0 or off turns it off)', 0, 10);
  }

  if (parsed.tournament != null) {
    requireValue(isObject(parsed.tournament), `${file}: council.tournament must be a map of contestants, bracket and judge`);
    for (const key of Object.keys(parsed.tournament)) requireValue(has(councilDefaults.tournament, key), `${file}: unknown setting council.tournament.${key}`);
    if (has(parsed.tournament, 'contestants')) council.tournament.contestants = wholeNumber(parsed.tournament.contestants, 'council.tournament.contestants', 2, 8);
    if (has(parsed.tournament, 'bracket')) council.tournament.bracket = oneOf(parsed.tournament.bracket, brackets, 'council.tournament.bracket');
    if (has(parsed.tournament, 'judge')) council.tournament.judge = oneOf(parsed.tournament.judge, judges, 'council.tournament.judge');
  }

  const used = stageNames.filter(stage => council.stages[stage] !== 'off' && council.seats[stage] !== native && !(stage === 'ui' && council.tournament.judge === 'user'));
  requireValue(used.length === 0 || council.members.length > 0, `${file}: council.stages turns on ${used.join(', ')} but council.members is empty; add members, set council.seats to native, or set the stages to off`);
  return council;
}
