import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync('src/style.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** The names a button can be dressed in, read from every `btn(…, 'small danger')`. */
function buttonClasses(): Set<string> {
  const out = new Set<string>();
  for (const f of readdirSync('src/ui').filter((n) => n.endsWith('.ts'))) {
    for (const m of readFileSync(`src/ui/${f}`, 'utf8').matchAll(/\bbtn\([^\n]*,\s*'([a-z][a-z -]*)'\)/g)) m[1].split(' ').forEach((c) => out.add(c));
  }
  return out;
}

describe('button styles', () => {
  // The danger glow once shared its name with the Delete button, and hid it.
  it('are never hidden by a rule meant for something else', () => {
    const names = buttonClasses();
    expect([...names]).toEqual(expect.arrayContaining(['small', 'danger', 'primary']));
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/opacity:\s*0\s*(;|$)|display:\s*none|visibility:\s*hidden|pointer-events:\s*none/.test(m[2])) continue;
      for (const sel of m[1].split(',')) for (const n of names) expect(sel.trim(), `${sel.trim()} hides .${n}`).not.toBe(`.${n}`);
    }
  });
});
