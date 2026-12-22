// Portable event signatures shared by OpenSimulator and Second Life.
// Unknown names are left to the configured compiler (extensions vary by grid).
const signatures = new Map<string, string[]>();
for (const [names, types] of [
  ['state_entry state_exit timer no_sensor moving_start moving_end', ''],
  ['touch_start touch touch_end collision_start collision collision_end changed on_rez run_time_permissions sensor', 'integer'],
  ['listen', 'integer string key string'],
  ['link_message', 'integer integer string key'],
  ['dataserver', 'key string'],
  ['http_response', 'key integer list string'],
  ['http_request', 'key string string'],
  ['attach object_rez', 'key'],
  ['control', 'key integer integer'],
  ['money', 'key integer'],
  ['land_collision_start land_collision land_collision_end', 'vector'],
]) {
  for (const name of names.split(' ')) signatures.set(name, types ? types.split(' ') : []);
}

export function lslEventErrors(code: string): string[] {
  const clean = code.replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    value => value.replace(/[^\n]/g, ' '));
  const errors: string[] = [];
  for (const match of clean.matchAll(/\b(\w+)\s*\(([^(){};]*)\)\s*\{/g)) {
    const expected = signatures.get(match[1]);
    if (!expected) continue;
    const params = match[2].trim() ? match[2].split(',').map(s => s.trim().split(/\s+/)) : [];
    if (params.length !== expected.length || params.some(([type, name, extra], i) =>
      type !== expected[i] || !name || extra)) {
      const line = clean.slice(0, match.index).split('\n').length;
      errors.push(`Line ${line}: ${match[1]} expects (${expected.join(', ')}) with named parameters`);
      if (errors.length === 12) break;
    }
  }
  return errors;
}
